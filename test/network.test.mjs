import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import childProcess from 'node:child_process';
import dns from 'node:dns/promises';
import https from 'node:https';
import { post } from '../src/events.mjs';
import { localHttpsProxy } from '../src/network.mjs';
import { healthState } from '../src/tunnel.mjs';
import { isolated, now, preview } from './helpers.mjs';

const config = [
  '<dictionary> {',
  '  ExceptionsList : <array> {',
  '    0 : *.local',
  '    1 : 169.254/16',
  '  }',
  '  HTTPSEnable : 1',
  '  HTTPSPort : 8743',
  '  HTTPSProxy : 127.0.0.1',
  '}',
].join('\n');

test('only explicit local system HTTPS proxies may be used on OpenAI routes', () => {
  for (const domain of ['api.openai.com', 'chatgpt.com', 'example.service.openai.com'])
    assert.equal(localHttpsProxy(config, domain), 'http://127.0.0.1:8743');
  for (const domain of [
    'evilopenai.com',
    '127.0.0.1',
    'localhost',
    'ilinkai.weixin.qq.com',
    'example.org',
  ])
    assert.equal(localHttpsProxy(config, domain), null);
  for (const settings of [
    '',
    config.replace('127.0.0.1', '192.168.1.4'),
    config.replace('127.0.0.1', 'user@localhost'),
    config.replace('Enable : 1', 'Enable : 0'),
    config.replace('8743', '65536'),
    config.replace('8743', '0'),
    config.replace('*.local', '*.openai.com'),
    config.replace('*.local', 'api.openai.com'),
    config + '\nProxyAutoConfigEnable : 1',
    config + '\nProxyAutoDiscoveryEnable : 1',
  ])
    assert.equal(localHttpsProxy(settings, 'api.openai.com'), null);
});
test('a live local tunnel listener does not mask failed, missing or stale cloud polls', () => {
  const health = (d = {}, status = 'ok') => ({
    ready: true,
    live: true,
    components: {
      'control-plane': {
        status,
        details: { consecutive_failures: 0, last_success: new Date(now - 30000).toISOString(), ...d },
      },
    },
  });
  assert.equal(healthState(health(), now), 'ready');
  assert.equal(healthState(health({ last_success: null }), now), 'connecting');
  assert.equal(healthState(health({ last_success: 'broken' }), now), 'stale');
  assert.equal(healthState(health(), now + 300000), 'stale');
  assert.equal(healthState({ live: true, ready: true }, now), 'unverified');
  assert.equal(
    healthState(health({ consecutive_failures: 5, http_status: 403 }, 'degraded'), now),
    'access_error',
  );
  assert.equal(healthState(health({ consecutive_failures: 1, http_status: 401 }), now), 'auth_error');
  assert.equal(healthState(health({ consecutive_failures: 1 }), now), 'degraded');
  assert.notEqual(healthState({ ...health(), ready: false }, now), 'ready');
});
test('transient callback failures keep bounded retries with the same id across a long outage', (t) => {
  const { db } = isolated(t);
  const id = preview(db, 'delayed', now);
  let at = now;
  for (let i = 0; i < 18; i++) {
    const pending = db.nextDelivery(at);
    assert.equal(pending.id, id);
    assert.equal(pending.attempt, i);
    db.delivery(pending, 'retry', at);
    const delay = Math.min(3600000, 3000 * 2 ** i);
    assert.equal(db.nextDelivery(at + delay - 1), undefined);
    at += delay;
  }
  assert.ok(at - now < 86400000);
  assert.equal(db.nextDelivery(at), undefined);
  assert.equal(db.report().previews.stopped, 1);
  assert.equal(db.read(id, at).status, 'pending');
  assert.equal(db.report().out.queued, undefined);
  db.prune(now + 86400001);
  assert.equal(db.report().previews.total, 0);
});

test('a stalled CONNECT releases delivery and keeps the checked IP, Host and TLS name', async (t) => {
  const stop = new AbortController();
  let options,
    destroyed = false;
  t.mock.method(childProcess, 'execFileSync', () => config);
  t.mock.method(dns, 'lookup', async () => [{ address: '1.1.1.1', family: 4 }]);
  t.mock.method(AbortSignal, 'timeout', (milliseconds) => {
    assert.equal(milliseconds, 10000);
    return stop.signal;
  });
  t.mock.method(https, 'request', (_dest, opts) => {
    options = opts;
    const pending = new EventEmitter();
    pending.destroy = () => {
      destroyed = true;
    };
    pending.end = () => queueMicrotask(() => stop.abort(Error('stalled')));
    return pending;
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(post('https://api.openai.com/test', {}, '{}'), /stalled/);
    assert.equal(options.hostname, '1.1.1.1');
    assert.equal(options.headers.Host, 'api.openai.com');
    assert.equal(options.servername, options.headers.Host);
    assert.equal(options.rejectUnauthorized, true);
    if (process.platform === 'darwin') assert.ok(options.agent instanceof https.Agent);
    assert.equal(destroyed, true);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
