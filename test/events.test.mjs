import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Events, callbackURL, publicAddress, eventName } from '../src/events.mjs';
import { Store } from '../src/store.mjs';
import { isolated, now, subscription, preview } from './helpers.mjs';

const echo = async (_url, _headers, body) => ({
  status: 200,
  data: JSON.stringify({ challenge: JSON.parse(body).challenge }),
});
function verify(h, body, key) {
  const signed = [h['webhook-id'], h['webhook-timestamp'], body].join('.');
  const sig = createHmac('sha256', Buffer.from(key.slice(6), 'base64'))
    .update(signed)
    .digest('base64');
  return h['webhook-signature'].split(' ').includes('v1,' + sig);
}
test('only HTTPS OpenAI callback hosts and public destinations', () => {
  for (const s of [
    'https://127.0.0.1/',
    'http://chatgpt.com/',
    'https://chatgpt.com@evil.test/',
    'https://chatgpt.com:8443/',
    'https://chatgpt.com.evil.test/',
    'https://api.openai.com/#test',
    'https://name:pwd@api.openai.com/',
    'https://example.com/',
  ])
    assert.throws(() => callbackURL(s), { code: -32015 });
  for (const ip of [
    '0.0.0.0',
    '10.2.3.4',
    '::1',
    '127.0.0.1',
    '100.92.5.6',
    '169.254.169.254',
    '172.31.0.2',
    '192.168.1.1',
    '192.0.2.1',
    '198.19.0.1',
    '198.51.100.10',
    '203.0.113.4',
    '255.255.255.255',
    '224.0.0.1',
    '::ffff:10.0.0.1',
    'bad',
  ])
    assert.equal(publicAddress(ip), false, ip);
  assert.equal(publicAddress('1.1.1.1'), true);
  assert.equal(callbackURL('https://api.openai.com/example').hostname, 'api.openai.com');
});
test('a signed, fresh challenge must be echoed before a subscription is stored', async (t) => {
  const { db } = isolated(t);
  const params = subscription();
  let attempts = 0;
  const e = new Events(db, async (url, h, body) => {
    attempts++;
    const msg = JSON.parse(body);
    assert.equal(url, params.delivery.url);
    assert.equal(msg.type, 'verification');
    assert.equal(verify(h, body, params.delivery.secret), true);
    assert.equal(verify(h, body + ' ', params.delivery.secret), false);
    assert.ok(h['X-MCP-Subscription-Id'].startsWith('sub_'));
    return {
      status: 200,
      data: JSON.stringify({ challenge: attempts === 1 ? 'wrong' : msg.challenge }),
    };
  });
  await assert.rejects(e.subscribe(params, now), { code: -32015 });
  assert.equal(db.get('sub'), null);
  const first = await e.subscribe(params, now);
  assert.equal(first.cursor, null);
  assert.equal(first.truncated, false);
  assert.equal(Date.parse(first.refreshBefore), now + params.ttlMs);
  const repeat = await e.subscribe(params, now + 1000);
  assert.equal(first.id, repeat.id);
  assert.equal(attempts, 2);
  assert.equal(e.state(now + params.ttlMs + 1001).active, false);
  assert.equal(db.get('sub').url, params.delivery.url);
});
test('reject malformed subscriptions, short keys, unexpected filters or cursor', async (t) => {
  const { db } = isolated(t);
  const events = new Events(db, echo);
  const v = subscription();
  for (const bad of [
    { name: 'other' },
    { cursor: 'stale' },
    { delivery: { ...v.delivery, secret: 'whsec_AAAA' } },
    { delivery: { ...v.delivery, mode: 'poll' } },
    { arguments: { any: true } },
    { ttlMs: -1 },
  ]) {
    await assert.rejects(events.subscribe({ ...v, ...bad }), { code: -32602 });
  }
  assert.equal(db.get('sub'), null);
});
test('enforce personal scope, rotate safely, avoid replay after unsubscribe and reject redirects', async (t) => {
  const { db } = isolated(t);
  const first = subscription(),
    second = subscription(2);
  const e = new Events(db, echo);
  const a = await e.subscribe(first, now);
  const other = subscription();
  other.delivery.url += '/another';
  await assert.rejects(e.subscribe(other, now), { code: -32001 });
  const b = await e.subscribe(second, now + 500);
  assert.equal(a.id, b.id);
  const id = preview(db, 'rotation', now);
  let seen;
  e.transport = async (_url, h, body) => {
    seen = { h, body };
    return { status: 302 };
  };
  await e.flush(now + 1000);
  assert.ok(verify(seen.h, seen.body, first.delivery.secret));
  assert.ok(verify(seen.h, seen.body, second.delivery.secret));
  assert.equal(db.nextDelivery(now + 120000), undefined);
  assert.equal(db.read(id, now + 120000).status, 'pending');
  assert.deepEqual(e.unsubscribe(other), {});
  assert.equal(e.state(now + 1000).active, true);
  assert.deepEqual(e.unsubscribe(second), {});
  assert.deepEqual(e.unsubscribe(second), {});
  assert.equal(e.state(now + 1000).active, false);
});
test('fresh timestamp on retry, stable event IDs, no text in body, survives restart', async (t) => {
  const { db, home } = isolated(t);
  const e = new Events(db, echo);
  await e.subscribe(subscription(), now);
  const id = preview(db, 'new', now);
  const sent = [];
  const transport = async (_url, h, body) => {
    sent.push({ h, body });
    return { status: sent.length === 1 ? 503 : 204 };
  };
  e.transport = transport;
  await e.flush(now);
  await e.flush(now + 2000);
  assert.equal(sent.length, 1);
  db.close();
  const reopened = new Store(home);
  t.after(() => reopened.close());
  const after = new Events(reopened, transport);
  await after.flush(now + 3000);
  await after.flush(now + 6000);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].body, sent[1].body);
  assert.equal(sent[0].h['webhook-id'], id);
  assert.notEqual(sent[0].h['webhook-signature'], sent[1].h['webhook-signature']);
  assert.deepEqual(JSON.parse(sent[0].body), {
    eventId: id,
    name: eventName,
    timestamp: new Date(now).toISOString(),
    data: { id, kind: 'preview' },
    cursor: null,
  });
  assert.doesNotMatch(sent[0].body, /群|白板|context/);
  assert.equal(reopened.report().waiting, 0);
  assert.equal(reopened.report().analyzed, 0);
});
test('410 retires the callback and 413 permanently drops this delivery attempt', async (t) => {
  const { db } = isolated(t);
  const e = new Events(db, echo);
  await e.subscribe(subscription(), now);
  preview(db, 'first', now);
  preview(db, 'second', now + 1);
  e.transport = async () => ({ status: 413 });
  await e.flush(now);
  assert.equal(e.state(now).active, true);
  e.transport = async () => ({ status: 410 });
  await e.flush(now + 1000);
  assert.equal(e.state(now).active, false);
  assert.equal(db.nextDelivery(now + 3600000), undefined);
});
test('unsubscribe during verification cannot resurrect a connection', async (t) => {
  const { db } = isolated(t);
  const p = subscription();
  let release;
  const e = new Events(
    db,
    (url, h, body) =>
      new Promise((resolve) => {
        release = () => resolve(echo(url, h, body));
      }),
  );
  const pending = e.subscribe(p, now);
  e.unsubscribe(p);
  release();
  await assert.rejects(pending, { code: -32015 });
  assert.equal(db.get('sub'), null);
});
test('burst upload is serial, expires without webhook, and keeps an explicit manual fallback', async (t) => {
  const { db } = isolated(t);
  const p = subscription();
  p.ttlMs = 10000;
  const e = new Events(db, echo);
  await e.subscribe(p, now);
  for (let i = 0; i < 20; i++) preview(db, 'msg' + i, now);
  let sent = 0;
  e.transport = async () => {
    sent++;
    return { status: 201 };
  };
  await Promise.all([e.flush(now), e.flush(now), e.flush(now)]);
  assert.equal(sent, 1);
  await e.flush(now + 10000);
  assert.equal(sent, 1);
  assert.equal(db.pending(now + 120000).length, 20);
});
