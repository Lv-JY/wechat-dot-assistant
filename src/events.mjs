import { createHmac, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { Agent, request } from 'node:https';
import { proxyFor } from './network.mjs';
import { isIPv4 } from 'node:net';
import { equal } from './home.mjs';
import { watchKey } from './mail.mjs';

export const eventName = 'wechat.received';
export const eventIdSchema = { type: 'string', pattern: '^ev_[0-9a-f]{32}$' };
export const definition = {
  name: eventName,
  delivery: ['webhook'],
  description:
    '收到微信事件。preview 是经过本机过滤的会话预览，只分析待办。owner 是本人给机器人的私聊，按 wechat_event 返回的 mode 处理。事件仅含索引，请按 id 调用 wechat_event 读取，逐条调用 wechat_decide。',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  payloadSchema: {
    type: 'object',
    properties: { id: eventIdSchema, kind: { type: 'string', enum: ['preview', 'owner'] } },
    required: ['id', 'kind'],
    additionalProperties: false,
  },
};
const day = 86400000;
export class RpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}
function invalid() {
  throw new RpcError(-32602, 'Invalid params');
}
function reject(reason) {
  throw new RpcError(-32015, 'CallbackEndpointError', { reason });
}

export function callbackURL(value) {
  if (typeof value !== 'string' || value.length > 4096) reject('invalid_url');
  let url;
  try {
    url = new URL(value);
  } catch {
    reject('invalid_url');
  }
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    value.includes('#') ||
    !/^(?:[a-z0-9-]+\.)*(?:chatgpt\.com|openai\.com)$/.test(url.hostname)
  )
    reject('invalid_url');
  return url;
}
export function publicAddress(ip) {
  if (!isIPv4(ip)) return false;
  const [a, b, c] = ip.split('.').map(Number);
  return !(
    [0, 10, 127].includes(a) ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}
function signingKey(secret) {
  if (typeof secret !== 'string' || !/^whsec_[a-zA-Z0-9+/]{32,86}={0,2}$/.test(secret)) invalid();
  const key = Buffer.from(secret.slice(6), 'base64');
  if (
    key.length < 24 ||
    key.length > 64 ||
    key.toString('base64').replace(/=+$/, '') !== secret.slice(6).replace(/=+$/, '')
  )
    invalid();
  return key;
}
export function signedHeaders(sub, id, body, now = Date.now()) {
  const sec = String(Math.floor(now / 1000));
  const secrets = [sub.secret];
  if (sub.previous && now < sub.overlapUntil) secrets.push(sub.previous);
  const sig = secrets
    .map(
      (secret) =>
        'v1,' +
        createHmac('sha256', signingKey(secret))
          .update(id + '.' + sec + '.')
          .update(body)
          .digest('base64'),
    )
    .join(' ');
  return {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'webhook-id': id,
    'webhook-timestamp': sec,
    'webhook-signature': sig,
    'X-MCP-Subscription-Id': sub.id,
  };
}
// Resolve once per request. Keep the hostname for SNI but pin the socket to a checked IP.
export async function post(url, headers, body) {
  const dest = callbackURL(url);
  const signal = AbortSignal.timeout(10000);
  const list = await Promise.race([
    lookup(dest.hostname, { family: 4, all: true }),
    new Promise((_, fail) =>
      signal.addEventListener('abort', () => fail(signal.reason), { once: true }),
    ),
  ]);
  if (!list.length || !list.every((x) => publicAddress(x.address))) reject('invalid_address');
  const address = list[0].address;
  // Proxy CONNECT also targets a checked public IP. Verify the certificate against
  // the original callback name, with the same Host and SNI as a direct connection.
  const proxy = proxyFor(dest.hostname);
  const agent = proxy ? new Agent({ proxyEnv: { HTTPS_PROXY: proxy }, keepAlive: false }) : false;
  signal.throwIfAborted();
  let timeout;
  return new Promise((resolve, fail) => {
    const req = request(
      dest,
      {
        method: 'POST',
        headers: { ...headers, Host: dest.hostname },
        signal,
        agent,
        hostname: address,
        servername: dest.hostname,
        rejectUnauthorized: true,
        family: 4,
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          data += chunk;
          if (data.length > 16384) res.destroy(Error('oversize'));
        });
        res.on('error', fail);
        res.on('end', () => resolve({ status: res.statusCode, data }));
      },
    );
    req.on('error', fail);
    // A pending CONNECT may not have assigned a socket yet. The signal on the request
    // alone cannot always interrupt that wait. Release our serial delivery queue as well.
    timeout = () => {
      fail(signal.reason);
      req.destroy();
    };
    signal.addEventListener('abort', timeout, { once: true });
    req.end(body);
  }).finally(() => {
    if (timeout) signal.removeEventListener('abort', timeout);
    if (agent) agent.destroy();
  });
}

function check(params) {
  const args = params?.arguments ?? {};
  if (
    params?.name !== eventName ||
    typeof args !== 'object' ||
    Array.isArray(args) ||
    Object.keys(args).length ||
    params.delivery?.mode !== 'webhook'
  )
    invalid();
  return callbackURL(params.delivery.url).href;
}

export class Events {
  constructor(db, transport = post) {
    this.db = db;
    this.transport = transport;
    this.last = 'idle';
    this.verifying = false;
    this.busy = false;
    this.epoch = 0;
  }
  state(now = Date.now()) {
    const s = this.db.get('sub');
    return {
      active: !!s && s.expires > now,
      expiresAt: s ? new Date(s.expires).toISOString() : null,
      last: this.last,
    };
  }
  async subscribe(params, now = Date.now()) {
    const url = check(params);
    const { secret } = params.delivery;
    signingKey(secret);
    const ttl = params.ttlMs ?? day;
    if (!Number.isSafeInteger(ttl) || ttl < 1 || params.cursor != null) invalid();
    const old = this.db.get('sub');
    if (this.verifying || (old && old.expires > now && old.url !== url))
      throw new RpcError(-32001, 'One personal subscription only');
    const id =
      'sub_' +
      this.db.home.digest(JSON.stringify(['local-owner', url, eventName, {}])).slice(0, 32);
    const sub = { id, url, secret, expires: now + Math.min(ttl, 7 * day), verifiedAt: now };
    const active = old?.id === id && old.expires > now;
    if (active && !equal(old.secret, secret)) {
      sub.previous = old.secret;
      sub.overlapUntil = now + 300000;
    } else if (active && old.overlapUntil > now) {
      sub.previous = old.previous;
      sub.overlapUntil = old.overlapUntil;
    }
    const epoch = this.epoch;
    this.verifying = true;
    try {
      if (active && now - old.verifiedAt < 300000 && equal(old.secret, secret)) {
        sub.verifiedAt = old.verifiedAt;
      } else {
        const challenge = randomBytes(32).toString('base64url');
        const body = JSON.stringify({ type: 'verification', challenge });
        const headers = signedHeaders(sub, 'msg_' + randomBytes(16).toString('hex'), body, now);
        const result = await this.transport(url, headers, body);
        if (
          result.status < 200 ||
          result.status >= 300 ||
          !equal(challenge, JSON.parse(result.data)?.challenge)
        )
          reject('challenge_failed');
      }
      if (epoch !== this.epoch) reject('cancelled');
      this.db.set('sub', sub);
      this.last = 'verified';
      return {
        id,
        refreshBefore: new Date(sub.expires).toISOString(),
        cursor: null,
        truncated: false,
      };
    } catch (e) {
      this.last = 'verification_failed';
      if (e instanceof RpcError) throw e;
      reject(['TimeoutError', 'AbortError'].includes(e.name) ? 'timeout' : 'challenge_failed');
    } finally {
      this.verifying = false;
    }
  }
  unsubscribe(params) {
    const url = check(params);
    const s = this.db.get('sub');
    this.epoch++;
    if (s?.url === url) {
      this.db.set('sub', null);
      this.last = 'unsubscribed';
    }
    return {};
  }
  async flush(now = Date.now()) {
    if (this.busy) return;
    const sub = this.db.get('sub');
    if (!sub || now >= sub.expires) return;
    const event = this.db.nextDelivery(now);
    if (!event) return;
    if (event.kind === 'preview') {
      const watch = this.db.get(watchKey);
      if (
        watch &&
        watch.pending.some(({ id }) => id === event.id) &&
        (watch.sub !== sub.id || this.db.read(event.id, now).status !== 'pending')
      ) {
        this.db.delivery(event, 'permanent', now);
        return;
      }
    }
    this.busy = true;
    const body = JSON.stringify({
      eventId: event.id,
      name: eventName,
      timestamp: new Date(event.t).toISOString(),
      data: { id: event.id, kind: event.kind },
      cursor: null,
    });
    let outcome = 'retry',
      status = 0;
    try {
      const r = await this.transport(sub.url, signedHeaders(sub, event.id, body, now), body);
      status = r.status;
      if (status >= 200 && status < 300) outcome = 'ok';
      else if (status >= 300 && status < 500 && ![408, 425, 429].includes(status))
        outcome = 'permanent';
    } catch {
      /* No URL, response body or secret in logs. */
    } finally {
      this.busy = false;
    }
    const current = this.db.get('sub');
    if (current?.id !== sub.id || current.secret !== sub.secret) return;
    if (status === 410) {
      this.db.set('sub', null);
      this.epoch++;
    }
    this.db.delivery(event, outcome, now);
    this.last = status ? 'http_' + status : 'network_error';
  }
}
