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
    const args = ['run', '--health.listen-addr', '127.0.0.1:0', '--health.url-file', this.healthFile];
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
    const p = spawn(exe, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CONTROL_PLANE_TUNNEL_ID: cred.id,
        CONTROL_PLANE_API_KEY: cred.key,
        MCP_OAUTH_DISCOVERY: 'disabled',
        WXD_LOCAL_AUTH: localToken || '',
      },
    });
    this.proc = p;
    const log = (data) => {
      // Deliberately do not retain CLI logs, which can include account IDs or client headers.
      const l = data.toString();
      if (/permission_denied|unauthorized|authentication error|status(?: code)?[=: ]+(401|403)/i.test(l))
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
      this.state = 'connecting';
      this.reroute = true;
      p.kill('SIGTERM');
      return this.state;
    }
    try {
      const url = new URL('/health?details=true', readFileSync(this.healthFile, 'utf8').trim());
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw Error('bad address');
      const response = await fetch(url, { signal: AbortSignal.timeout(1800), redirect: 'error' });
      const health = await response.json();
      if (this.proc === p && !this.stopping && !this.reroute) this.state = healthState(health);
    } catch {
      if (this.proc === p && this.state === 'ready') this.state = 'disconnected';
    }
    return this.state;
  }
  stop() {
    this.stopping = true;
    clearTimeout(this.retry);
    this.proc?.kill('SIGTERM');
  }
}
