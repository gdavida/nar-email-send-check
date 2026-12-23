// Pure logic: given an Iterable user object and its events, produce the check results.
// No network here, so it can be unit-tested with fixtures.

import { CONFIG } from './config.js';
import { CHANNELS, MESSAGE_TYPES } from './ids.js';

const MS_DAY = 86400000;

// Iterable labels the kind of event "eventName" in some responses and "eventType" in others.
// Normalize once so every check can rely on ev.eventName.
export function normalizeEvents(events) {
  return (events || []).map(ev => {
    const name = ev.eventName || ev.eventType || ev.type || '';
    return name === ev.eventName ? ev : { ...ev, eventName: name };
  });
}

export function cleanEmail(v) {
  return String(v || '')
    .replace(/[\u200B-\u200D\uFEFF\u00A0\u2000-\u200A\u202F\u3000]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

export function monthsAgo(months, now = Date.now()) {
  const d = new Date(now);
  d.setMonth(d.getMonth() - months);
  return d.getTime();
}

// ---------------------------------------------------------------------------
// Individual checks. Each returns { id, label, pass, blocks, summary, detail }
//   pass   = true when nothing found
//   blocks = 'all' | 'some' | null   -> drives the overall status
// ---------------------------------------------------------------------------

export function checkSuppressionLists(user) {
  const listIds = user.emailListIds || [];
  const hits = CONFIG.suppressionLists.filter(l => listIds.includes(Number(l.id)));
  return {
    id: 'lists', label: 'Suppression lists',
    pass: hits.length === 0,
    blocks: hits.length ? 'all' : null,
    summary: hits.length ? 'On ' + hits.map(h => h.name).join(', ') : 'Not on ' + CONFIG.suppressionLists.map(l => l.name).join(', '),
    detail: hits.map(h => ({ list: h.name, id: h.id })),
  };
}

export function checkTypo(email) {
  const T = CONFIG.typo;
  const e = email.toLowerCase();
  const at = e.lastIndexOf('@');
  const fail = (why) => ({ id: 'typo', label: 'Typo / fake domain', pass: false, blocks: 'all', summary: why, detail: [] });
  if (at === -1) return fail('No @ in address');
  const domain = e.slice(at + 1);
  for (const pat of T.domainRegex) {
    if (new RegExp('^(?:' + pat + ')$', 'i').test(domain)) return fail('Domain ' + domain + ' matches the Typo/Fake Emails list');
  }
  for (const p of T.emailStartsWith) if (e.startsWith(p.toLowerCase())) return fail('Email starts with "' + p + '"');
  for (const p of T.emailContains) if (e.includes(p.toLowerCase())) return fail('Email contains "' + p + '"');
  return { id: 'typo', label: 'Typo / fake domain', pass: true, blocks: null, summary: domain + ' looks like a real domain', detail: [] };
}

export function checkBounces(events, now = Date.now()) {
  const B = CONFIG.bounces;
  let hard = null;
  const soft = [];
  let lastOpen = 0, lastClick = 0;

  for (const ev of events) {
    const when = new Date(ev.createdAt).getTime();
    if (isNaN(when)) continue;
    if (ev.eventName === 'emailOpen') { lastOpen = Math.max(lastOpen, when); continue; }
    if (ev.eventName === 'emailClick') { lastClick = Math.max(lastClick, when); continue; }
    if (ev.eventName !== 'emailBounce') continue;
    const state = String(ev.recipientState || '');
    const rec = { when, state, campaignId: ev.campaignId, campaignName: ev.campaignName || null };
    if (B.hardStates.includes(state)) { if (!hard || when > hard.when) hard = rec; }
    else if (B.softStates.includes(state) || (B.softPrefix && state.startsWith(B.softPrefix))) soft.push(rec);
  }

  const base = { id: 'bounces', label: 'Bounces', detail: { hard, softCount: soft.length, lastOpen: lastOpen || null, lastClick: lastClick || null } };
  const engaged = lastOpen >= monthsAgo(B.excludeIfOpenedMonths, now) || lastClick >= monthsAgo(B.excludeIfClickedMonths, now);

  if (hard) {
    if (engaged) return { ...base, pass: true, blocks: null, summary: 'Hard bounce on ' + fmt(hard.when) + ' but opened or clicked since — not suppressed' };
    return { ...base, pass: false, blocks: 'all', summary: 'Hard bounce on ' + fmt(hard.when) + ' (' + hard.state + ')' + (hard.campaignName ? ' from ' + hard.campaignName : '') + '. No open or click in ' + B.excludeIfOpenedMonths + ' months.' };
  }
  for (const tier of B.softTiers) {
    const cutoff = monthsAgo(tier.months, now);
    const n = soft.filter(s => s.when >= cutoff).length;
    if (n >= tier.min) {
      if (engaged) return { ...base, pass: true, blocks: null, summary: n + ' soft bounces in ' + tier.months + ' months but opened or clicked recently — not suppressed' };
      return { ...base, pass: false, blocks: 'all', summary: n + ' soft bounces in the last ' + tier.months + ' months (tier ' + tier.min + '+). No open or click in ' + B.excludeIfOpenedMonths + ' months.' };
    }
  }
  return { ...base, pass: true, blocks: null, summary: soft.length ? soft.length + ' soft bounce' + (soft.length > 1 ? 's' : '') + ' on record, under the suppression tiers' : 'No bounces on record' };
}

export function checkOptOuts(user) {
  const chanIds = (user.unsubscribedChannelIds || []).map(Number);
  const mtIds = (user.unsubscribedMessageTypeIds || []).map(Number);
  const channels = chanIds.map(id => ({ id, name: CHANNELS[id]?.name || 'Channel ' + id, kind: CHANNELS[id]?.kind || 'unknown' }));
  const subscribedChannels = Object.entries(CHANNELS).filter(([id]) => !chanIds.includes(Number(id))).map(([id, c]) => ({ id: Number(id), name: c.name, kind: c.kind }));
  const messageTypes = mtIds.map(id => ({ id, name: MESSAGE_TYPES[id]?.name || 'Message type ' + id, channel: CHANNELS[MESSAGE_TYPES[id]?.channel]?.name || null }));
  const total = channels.length + messageTypes.length;
  const transactional = channels.filter(c => c.kind === 'transactional');
  const allChannels = Object.keys(CHANNELS).length;
  let summary;
  if (!total) summary = 'Subscribed to every channel and message type';
  else if (channels.length >= allChannels) summary = 'Unsubscribed from every channel';
  else summary = 'Opted out of ' + channels.length + ' of ' + allChannels + ' channels' + (messageTypes.length ? ' and ' + messageTypes.length + ' message type' + (messageTypes.length === 1 ? '' : 's') : '') + (transactional.length ? ' — including transactional: ' + transactional.map(t => t.name).join(', ') : '');
  return {
    id: 'optouts', label: 'Channel & message type opt-outs',
    pass: total === 0,
    blocks: total === 0 ? null : (channels.length >= allChannels ? 'all' : 'some'),
    summary,
    detail: { channels, messageTypes, subscribedChannels, totalChannels: allChannels },
  };
}

export function checkSendSkips(events, now = Date.now()) {
  const since = monthsAgo(CONFIG.skips.months, now);
  const skips = events
    .filter(ev => ev.eventName === 'emailSendSkip')
    .map(ev => ({ when: new Date(ev.createdAt).getTime(), reason: ev.reason || ev.skipReason || 'Unknown', campaignId: ev.campaignId, campaignName: ev.campaignName || null, messageTypeId: ev.messageTypeId || null }))
    .filter(s => !isNaN(s.when) && s.when >= since)
    .sort((a, b) => b.when - a.when);
  const reasons = {};
  for (const s of skips) reasons[s.reason] = (reasons[s.reason] || 0) + 1;
  const freq = skips.filter(s => /frequency/i.test(s.reason)).length;
  let summary;
  if (!skips.length) summary = 'No skipped sends in the last ' + CONFIG.skips.months + ' months';
  else summary = skips.length + ' skipped send' + (skips.length > 1 ? 's' : '') + ' in the last ' + CONFIG.skips.months + ' months: ' + Object.entries(reasons).map(([r, n]) => r + ' ×' + n).join(', ') + (freq ? ' — frequency cap hit ' + freq + ' time' + (freq > 1 ? 's' : '') : '');
  return { id: 'skips', label: 'Skipped sends (Iterable’s own reasons)', pass: skips.length === 0, blocks: null, summary, detail: skips.slice(0, 25) };
}

export function recentActivity(events, limit = 8) {
  const keep = new Set(['emailSend', 'emailBounce', 'emailOpen', 'emailClick', 'emailSendSkip', 'emailUnSubscribe', 'emailSubscribe', 'emailComplaint']);
  return events
    .filter(ev => keep.has(ev.eventName))
    .map(ev => ({ when: new Date(ev.createdAt).getTime(), type: ev.eventName, campaignName: ev.campaignName || null, campaignId: ev.campaignId || null, reason: ev.reason || ev.recipientState || null }))
    .filter(e => !isNaN(e.when))
    .sort((a, b) => b.when - a.when)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Assemble one result
// ---------------------------------------------------------------------------
export function evaluate(email, user, rawEvents, now = Date.now()) {
  const events = normalizeEvents(rawEvents);
  if (!user) {
    return {
      email, exists: false, status: 'Not in Iterable', checks: [],
      nextSteps: ['Confirm the spelling with the member', 'Check M1 for an alternate email on the record', 'Search Iterable by name or NRDS ID'],
      activity: [], checkedAt: now,
    };
  }
  const checks = [
    checkSuppressionLists(user),
    checkBounces(events, now),
    checkTypo(email),
    checkOptOuts(user),
    checkSendSkips(events, now),
  ];
  const blocksAll = checks.some(c => c.blocks === 'all');
  const blocksSome = checks.some(c => c.blocks === 'some');
  let status, nextSteps;
  if (blocksAll) {
    status = 'Suppressed';
    nextSteps = ['Confirm the address with the member', 'If they still want mail here, clear the suppression on the profile and re-subscribe the channels they need', 'Otherwise update the email in M1 so the next sync fixes the profile'];
  } else if (blocksSome) {
    status = 'Partial opt-outs';
    nextSteps = ['Compare the opt-outs below with the message type that didn’t arrive', 'If it matches, the member opted out — re-subscribe only with their OK', 'If it doesn’t match, check skipped sends and delivery events on the profile'];
  } else {
    status = 'No suppression found';
    nextSteps = ['Open send and delivery events on the profile in Iterable', 'Confirm the campaign actually sent to this profile', 'Ask the member to check spam and junk'];
  }
  return {
    email, exists: true, status, checks, nextSteps,
    profile: { userId: user.userId || null, signupDate: user.signupDate || null, profileUpdatedAt: user.profileUpdatedAt || null, emailListCount: (user.emailListIds || []).length },
    activity: recentActivity(events),
    meta: { eventsFetched: events.length, eventKinds: countKinds(events) },
    checkedAt: now,
  };
}

function countKinds(events) {
  const out = {};
  for (const ev of events) { const k = ev.eventName || '(unnamed)'; out[k] = (out[k] || 0) + 1; }
  return out;
}

export function fmt(ms) {
  const d = new Date(ms);
  return (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + '/' + String(d.getUTCFullYear()).slice(2);
}
