// NAR Email Send Check — Cloudflare Worker
// Serves the static front end (web/) and POST /api/check.
// Secrets: ITERABLE_API_KEY (required), ACCESS_CODE (optional shared passcode).

import { CONFIG } from './config.js';
import { cleanEmail, evaluate, historyLooksTruncated } from './checks.js';

const ITERABLE = 'https://api.iterable.com/api';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/check') {
      if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204 }), request, env);
      if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
      if (!env.ITERABLE_API_KEY) return json({ error: 'ITERABLE_API_KEY is not set on the Worker' }, 500);
      if (env.ACCESS_CODE && !timingSafeEqual(request.headers.get('x-access-code') || '', env.ACCESS_CODE)) {
        return cors(json({ error: 'Access code required' }, 401), request, env);
      }
      let body;
      try { body = await request.json(); } catch { return json({ error: 'Body must be JSON' }, 400); }
      const raw = Array.isArray(body.emails) ? body.emails : [body.email];
      const emails = [...new Set(raw.map(cleanEmail).filter(Boolean))].slice(0, CONFIG.maxEmailsPerRequest);
      if (!emails.length) return json({ error: 'No emails given' }, 400);

      let campaign = null;
      if (body.campaignId) {
        try { campaign = await getCampaign(Number(body.campaignId), env.ITERABLE_API_KEY); }
        catch (e) { return cors(json({ error: 'Couldn’t load campaign ' + body.campaignId + ': ' + String(e.message || e) }, 502), request, env); }
      }
      const results = await mapLimit(emails, CONFIG.concurrency, e => checkOne(e, env.ITERABLE_API_KEY, campaign));
      return cors(json({ results, checkedAt: Date.now(), count: results.length, campaign: campaign && { id: campaign.id, name: campaign.name, startAt: campaign.startAt } }), request, env);
    }

    if (url.pathname === '/api/campaigns') {
      if (env.ACCESS_CODE && !timingSafeEqual(request.headers.get('x-access-code') || '', env.ACCESS_CODE)) return json({ error: 'Access code required' }, 401);
      if (!env.ITERABLE_API_KEY) return json({ error: 'ITERABLE_API_KEY is not set on the Worker' }, 500);
      try {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const all = await listCampaigns(env.ITERABLE_API_KEY);
        const hits = (q ? all.filter(c => (c.name || '').toLowerCase().includes(q) || String(c.id) === q) : all).slice(0, 25);
        return json({ campaigns: hits, total: all.length });
      } catch (e) { return json({ error: String(e.message || e) }, 502); }
    }

    if (url.pathname === '/api/health') return json({ ok: true, hasKey: Boolean(env.ITERABLE_API_KEY), gated: Boolean(env.ACCESS_CODE) });

    if (url.pathname === '/api/verify') {
      if (!env.ACCESS_CODE) return json({ ok: true });
      const given = request.headers.get('x-access-code') || '';
      return given && timingSafeEqual(given, env.ACCESS_CODE) ? json({ ok: true }) : json({ error: 'Wrong access code' }, 401);
    }

    // Everything else: static assets from web/, served no-cache so updates land immediately
    const res = await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    out.headers.set('cache-control', 'no-cache, must-revalidate');
    return out;
  },
};

async function checkOne(email, key, campaign) {
  try {
    const user = await getUser(email, key);
    if (!user) return evaluate(email, null, [], Date.now(), campaign);
    let events = await getEvents(email, key);
    let source = 'recent';
    const needBefore = campaign?.startAt ? campaign.startAt - 86400000 : null;
    if (historyLooksTruncated(events, CONFIG.bounces.eventsToFetch, needBefore)) {
      try { events = await exportEvents(email, key); source = 'export'; } catch (e) { source = 'recent (export failed: ' + String(e.message || e).slice(0, 80) + ')'; }
    }
    const r = evaluate(email, user, events, Date.now(), campaign);
    if (r.meta) r.meta.source = source;
    return r;
  } catch (e) {
    if (e.code === 'InvalidEmailAddressError') {
      return { email, exists: false, status: 'Invalid email', checks: [], activity: [], checkedAt: Date.now(),
        nextSteps: ['Retype the address by hand', 'Check the source it was copied from for stray characters'] };
    }
    return { email, exists: null, status: 'Error', checks: [], activity: [], checkedAt: Date.now(), error: String(e.message || e), nextSteps: ['Try again in a minute', 'If it keeps failing, check the Worker logs'] };
  }
}

async function iterable(path, key) {
  const res = await fetch(ITERABLE + path, { headers: { 'Api-Key': key } });
  const text = await res.text();
  if (!res.ok) {
    let code = '';
    try { code = JSON.parse(text).code || ''; } catch {}
    const err = new Error('Iterable ' + res.status + ': ' + text.slice(0, 200));
    err.code = code;
    throw err;
  }
  return text ? JSON.parse(text) : {};
}

async function getUser(email, key) {
  const body = await iterable('/users/getByEmail?email=' + encodeURIComponent(email), key);
  if (!body.user) return null;
  return body.user.dataFields ? { ...body.user, ...body.user.dataFields } : body.user;
}

// Full history for one user, newline-delimited JSON. Used only when the recent window looks truncated.
async function exportEvents(email, key) {
  const res = await fetch(ITERABLE + '/export/userEvents?email=' + encodeURIComponent(email) + '&includeCustomEvents=false', { headers: { 'Api-Key': key } });
  const text = await res.text();
  if (!res.ok) throw new Error('Iterable ' + res.status + ': ' + text.slice(0, 200));
  const out = [];
  for (const line of text.split('\n')) {
    const t = line.trim(); if (!t) continue;
    try { out.push(JSON.parse(t)); } catch {}
  }
  return out;
}

async function getEvents(email, key) {
  const body = await iterable('/events/' + encodeURIComponent(email) + '?limit=' + CONFIG.bounces.eventsToFetch, key);
  return body.events || [];
}

// ---- campaigns (cached in the isolate for 10 minutes) ----
let campaignCache = { at: 0, list: [] };
const CAMPAIGN_TTL = 10 * 60 * 1000;
const CAMPAIGN_PAGES = 5; // 5 × 100 = the 500 most recent campaigns

async function listCampaigns(key) {
  if (Date.now() - campaignCache.at < CAMPAIGN_TTL && campaignCache.list.length) return campaignCache.list;
  const out = [];
  for (let page = 1; page <= CAMPAIGN_PAGES; page++) {
    const body = await iterable('/campaigns?page=' + page + '&pageSize=100&sort=-startAt', key);
    const items = body.campaigns || [];
    for (const c of items) out.push(slimCampaign(c));
    if (items.length < 100) break;
  }
  campaignCache = { at: Date.now(), list: out };
  return out;
}

async function getCampaign(id, key) {
  const cached = campaignCache.list.find(c => c.id === id);
  if (cached) return cached;
  const body = await iterable('/campaigns/' + id, key);
  return slimCampaign(body.campaign || body);
}

function slimCampaign(c) {
  return { id: c.id, name: c.name, messageTypeId: c.messageTypeId || null, startAt: c.startAt || null, campaignState: c.campaignState || null, type: c.type || null, templateId: c.templateId || null };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx]); }
  }));
  return out;
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

function cors(res, request, env) {
  // Same-origin by default (front end is served by this Worker). Allow extra origins via ALLOWED_ORIGINS.
  const origin = request.headers.get('origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    res.headers.set('access-control-allow-origin', origin);
    res.headers.set('access-control-allow-headers', 'content-type, x-access-code');
    res.headers.set('access-control-allow-methods', 'POST, OPTIONS');
  }
  return res;
}
