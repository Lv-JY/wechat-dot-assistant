import { spawn } from 'node:child_process';
import { readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { proxyFor } from './network.mjs';

// /readyz can stay green for hours after control-plane polling starts failing.
export function healthState(health, now = Date.now()) {
  const control = health?.components?.['control-plane'];
  if (!control?.details) return 'unverified';
  const d = control.details;
  if (control.status === 'degraded' || d.consecutive_failures > 0) {
    if (d.http_status === 401) return 'auth_error';
    if (d.http_status === 403) return 'access_error';
    return 'degraded';
  }
  if (!health.live || !health.ready || !d.last_success) return 'connecting';
  const age = now - Date.parse(d.last_success);
  if (!Number.isFinite(age) || age < -5000 || age > 90000) return 'stale';
  return control.status === 'ok' ? 'ready' : 'degraded';
}

export class Tunnel {
  constructor(home) {
    this.home = home;
    this.healthFile = join(home.run, 'health-' + randomBytes(6).toString('hex') + '.url');
    this.state = 'not_configured';
    this.reconnects = 0;
    this.backoff = 120000;
  }
  observe(health, now = Date.now()) {
    const d = health?.components?.['control-plane']?.details;
    const state = health ? healthState(health, now) : 'disconnected';
    if (!health && this.state.endsWith('_error')) return this.state;
    this.state = state;
    if (state === 'ready') {
      this.unhealthySince = null;
      this.goodSince ??= now;
      if (now - this.goodSince > 180000) this.backoff = 120000;
      return state;
    }
    this.goodSince = null;
    if (
      state.endsWith('_error') ||
      (d?.http_status >= 400 && d.http_status < 500 && d.http_status !== 408)
    ) {
      this.unhealthySince = null;
      return state;
    }
    this.unhealthySince ??= now;
    const age = now - this.unhealthySince;
    const stalled =
      age >= 90000 &&
      (d?.consecutive_failures >= 3 ||
        state === 'stale' ||
        state === 'disconnected' ||
        state === 'connecting' ||
        age >= 150000);
    if (!stalled || now < (this.retryAfter ?? 0) || !this.proc || this.stopping || this.reroute)
      return state;
    this.reconnects++;
    this.retryAfter = now + this.backoff;
    this.backoff = Math.min(900000, 2 * this.backoff);
    this.restartClient();
    return this.state;
  }
  restartClient() {
    const child = this.proc;
    this.state = 'connecting';
    this.reroute = true;
    child.kill('SIGTERM');
    this.force = setTimeout(() => {
      if (this.proc === child && this.reroute) child.kill('SIGKILL');
    }, 8000);
    this.force.unref();
  }
  start(endpoint, localToken) {
    if (this.proc) throw Error('already running');
    this.stopping = false;
    const cred = this.home.read('tunnel');
    if (!cred) return;
    const exe = ['/opt/homebrew/bin/tunnel-client', '/usr/local/bin/tunnel-client'].find((p) =>
      existsSync(p),
    );
    if (!exe) {
      this.state = 'cli_missing';
      return;
    }
    const args = [
      'run',
      '--health.listen-addr',
      '127.0.0.1:0',
      '--health.url-file',
      this.healthFile,
    ];
    this.proxy = proxyFor('api.openai.com');
    if (this.proxy) args.push('--control-plane.http-proxy', this.proxy);
    if (endpoint) {
      args.push(
        '--mcp.server-url',
        endpoint,
        '--mcp.extra-headers',
        'X-Assistant-Local: env:WXD_LOCAL_AUTH',
        '--mcp.discovery-extra-headers',
        'X-Assistant-Local: env:WXD_LOCAL_AUTH',
      );
    } else args.push('--embedded-stateless-mcp-stub');
    this.state = 'connecting';
    this.unhealthySince = Date.now();
    this.goodSince = null;
    const p = spawn(exe, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CONTROL_PLANE_TUNNEL_ID: cred.id,
        CONTROL_PLANE_API_KEY: cred.key,
        CONTROL_PLANE_POLL_TIMEOUT: '15s',
        CONTROL_PLANE_POLL_DEADLINE_GUARDRAIL: '10s',
        MCP_OAUTH_DISCOVERY: 'disabled',
        WXD_LOCAL_AUTH: localToken || '',
      },
    });
    this.proc = p;
    const log = (data) => {
      // Deliberately do not retain CLI logs, which can include account IDs or client headers.
      const l = data.toString();
      if (
        /permission_denied|unauthorized|authentication error|status(?: code)?[=: ]+(401|403)/i.test(
          l,
        )
      )
        this.state = 'auth_error';
      else if (/unknown flag|configure tunnel-client|invalid value/i.test(l))
        this.state = 'configuration_error';
    };
    p.stdout.on('data', log);
    p.stderr.on('data', log);
    p.on('error', () => {
      this.state = 'start_error';
    });
    p.once('close', () => {
      clearTimeout(this.force);
      rmSync(this.healthFile, { force: true });
      if (this.proc !== p) return;
      this.proc = null;
      if (this.stopping) {
        this.state = 'stopped';
        return;
      }
      if (this.reroute) {
        this.reroute = false;
        this.start(endpoint, localToken);
        return;
      }
      if (!this.state.endsWith('_error')) this.state = 'disconnected';
      this.retry = setTimeout(
        () => this.start(endpoint, localToken),
        this.state.endsWith('_error') ? 120000 : 15000,
      );
      this.retry.unref();
    });
  }
  async check() {
    const p = this.proc;
    if (!p || this.stopping || this.reroute) return this.state;
    if (this.proxy !== proxyFor('api.openai.com')) {
      this.restartClient();
      return this.state;
    }
    try {
      const url = new URL('/health?details=true', readFileSync(this.healthFile, 'utf8').trim());
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw Error('bad address');
      const response = await fetch(url, { signal: AbortSignal.timeout(1800), redirect: 'error' });
      const health = await response.json();
      if (this.proc === p && !this.stopping && !this.reroute) this.observe(health);
    } catch {
      if (this.proc === p && !this.stopping && !this.reroute && this.state !== 'connecting')
        this.observe(null);
      else if (
        this.proc === p &&
        !this.stopping &&
        !this.reroute &&
        Date.now() - this.unhealthySince > 90000
      )
        this.observe(null);
    }
    return this.state;
  }
  stop() {
    this.stopping = true;
    clearTimeout(this.retry);
    this.proc?.kill('SIGTERM');
  }
}
