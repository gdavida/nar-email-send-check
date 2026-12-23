// NAR Email Send Check — Cloudflare Worker
// Serves the static front end (web/) and POST /api/check.
// Secrets: ITERABLE_API_KEY (required), ACCESS_CODE (optional shared passcode).

import { CONFIG } from './config.js';
import { cleanEmail, evaluate } from './checks.js';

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

      const results = await mapLimit(emails, CONFIG.concurrency, e => checkOne(e, env.ITERABLE_API_KEY));
      return cors(json({ results, checkedAt: Date.now(), count: results.length }), request, env);
    }

    if (url.pathname === '/api/health') return json({ ok: true, hasKey: Boolean(env.ITERABLE_API_KEY), gated: Boolean(env.ACCESS_CODE) });

    if (url.pathname === '/api/verify') {
      if (!env.ACCESS_CODE) return json({ ok: true });
      const given = request.headers.get('x-access-code') || '';
      return given && timingSafeEqual(given, env.ACCESS_CODE) ? json({ ok: true }) : json({ error: 'Wrong access code' }, 401);
    }

    // Everything else: static assets from web/
    return env.ASSETS.fetch(request);
  },
};

async function checkOne(email, key) {
  try {
    const user = await getUser(email, key);
    if (!user) return evaluate(email, null, []);
    const events = await getEvents(email, key);
    return evaluate(email, user, events);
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

async function getEvents(email, key) {
  const body = await iterable('/events/' + encodeURIComponent(email) + '?limit=' + CONFIG.bounces.eventsToFetch, key);
  return body.events || [];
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
