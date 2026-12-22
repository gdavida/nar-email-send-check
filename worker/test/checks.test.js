import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, cleanEmail, checkTypo } from '../src/checks.js';

const NOW = Date.parse('2026-12-22T18:00:00Z');
const d = (iso) => ({ createdAt: iso });

test('cleanEmail strips hidden chars', () => {
  assert.equal(cleanEmail(' BJohnson@SBAOR.com\u200B '), 'bjohnson@sbaor.com');
});

test('typo: gmail.com passes, gmail.co fails', () => {
  assert.equal(checkTypo('a@gmail.com').pass, true);
  assert.equal(checkTypo('a@gmail.co').pass, false);
  assert.equal(checkTypo('test.user@nar.realtor').pass, false); // starts with test
});

test('not in iterable', () => {
  const r = evaluate('x@y.com', null, [], NOW);
  assert.equal(r.status, 'Not in Iterable');
  assert.ok(r.nextSteps.length);
});

test('kathy: hard bounce + transactional opt-outs => Suppressed', () => {
  const user = { emailListIds: [1, 2], unsubscribedChannelIds: [59381, 105905, 132067, 59380], unsubscribedMessageTypeIds: [] };
  const events = [
    { ...d('2026-08-13T22:33:00Z'), eventName: 'emailSend', campaignName: '20260813 | Advertising | Sell It' },
    { ...d('2026-08-13T22:34:00Z'), eventName: 'emailBounce', recipientState: 'HardBounce', campaignName: '20260813 | Advertising | Sell It' },
    { ...d('2026-08-13T22:34:10Z'), eventName: 'emailUnSubscribe' },
  ];
  const r = evaluate('kathy_butler05@yahoo.com', user, events, NOW);
  assert.equal(r.status, 'Suppressed');
  const b = r.checks.find(c => c.id === 'bounces');
  assert.equal(b.blocks, 'all');
  assert.match(b.summary, /Hard bounce on 8\/13\/26/);
  const o = r.checks.find(c => c.id === 'optouts');
  assert.match(o.summary, /including transactional: Transactional Channel, Breaking News, Voting/);
});

test('hard bounce but opened since => not suppressed', () => {
  const user = { emailListIds: [], unsubscribedChannelIds: [], unsubscribedMessageTypeIds: [] };
  const events = [
    { ...d('2026-08-13T22:34:00Z'), eventName: 'emailBounce', recipientState: 'HardBounce' },
    { ...d('2026-11-01T12:00:00Z'), eventName: 'emailOpen' },
  ];
  const r = evaluate('a@b.com', user, events, NOW);
  assert.equal(r.status, 'No suppression found');
});

test('soft bounce tiers: 3 in 6M suppresses, 2 does not', () => {
  const user = { emailListIds: [], unsubscribedChannelIds: [], unsubscribedMessageTypeIds: [] };
  const three = ['2026-09-01', '2026-10-01', '2026-11-01'].map(x => ({ ...d(x + 'T00:00:00Z'), eventName: 'emailBounce', recipientState: 'SoftBounceGeneral' }));
  assert.equal(evaluate('a@b.com', user, three, NOW).status, 'Suppressed');
  assert.equal(evaluate('a@b.com', user, three.slice(1), NOW).status, 'No suppression found');
});

test('partial opt-outs + frequency cap skip', () => {
  const user = { emailListIds: [], unsubscribedChannelIds: [63454], unsubscribedMessageTypeIds: [78216] };
  const events = [
    { ...d('2026-12-10T00:00:00Z'), eventName: 'emailSendSkip', reason: 'FrequencyCapExceeded', campaignName: 'Daily News 12/10' },
    { ...d('2026-12-11T00:00:00Z'), eventName: 'emailSendSkip', reason: 'MessageTypeUnsubscribed', campaignName: 'EdgeUp 12/11' },
  ];
  const r = evaluate('a@b.com', user, events, NOW);
  assert.equal(r.status, 'Partial opt-outs');
  const o = r.checks.find(c => c.id === 'optouts');
  assert.equal(o.detail.channels[0].name, 'Events');
  assert.equal(o.detail.messageTypes[0].name, 'EdgeUp');
  const s = r.checks.find(c => c.id === 'skips');
  assert.match(s.summary, /frequency cap hit 1 time/);
  assert.equal(s.detail.length, 2);
});
