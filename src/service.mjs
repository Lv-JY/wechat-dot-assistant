import { join } from 'node:path';
import { relayState } from './relay.mjs';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { atomicWrite } from './home.mjs';
import { Observer } from './observer.mjs';
import { Events } from './events.mjs';
import { Mcp } from './mcp.mjs';
import { Store } from './store.mjs';
import { MailMonitor, reconcileMail } from '../scripts/qqmail/monitor.mjs';
import { Weixin } from './ilink.mjs';
import { Tunnel } from './tunnel.mjs';
import { noticeState } from './notices.mjs';
import { DotActivity } from './activity.mjs';
import { chatState, personalKey } from './conversation.mjs';
import { projectKey, progressEnabled, backgroundEnabled } from './projects.mjs';

export function lock(home) {
  const path = join(home.run, 'service.pid');
  const me = String(process.pid) + ' ' + randomBytes(12).toString('hex');
  for (let i = 0; i < 2; i++) {
    try {
      writeFileSync(path, me, { flag: 'wx', mode: 0o600 });
      return () => {
        if (existsSync(path) && readFileSync(path, 'utf8') === me) rmSync(path);
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const previous = readFileSync(path, 'utf8');
      const pid = Number(previous.split(' ')[0]);
      if (!Number.isSafeInteger(pid) || pid <= 0) throw Error('lock_invalid');
      try {
        process.kill(pid, 0);
        throw Error('already_running');
      } catch (err) {
        if (err.code !== 'ESRCH') throw err;
        if (readFileSync(path, 'utf8') === previous) rmSync(path);
      }
    }
  }
  throw Error('already_running');
}
export function scope(home) {
  const c = home.read('config');
  if (
    !c ||
    c.enabled !== true ||
    !Array.isArray(c.deny) ||
    !(c.allow === null || Array.isArray(c.allow))
  )
    return { enabled: false, allow: [], deny: [] };
  return c;
}
export class Service {
  constructor(home) {
    this.home = home;
    this.started = Date.now();
    this.config = scope(home);
    this.obs = new Observer(
      this.config.enabled ? this.config : {},
      Buffer.from(home.digest('observer-v1'), 'hex'),
    );
    this.db = new Store(home);
    this.mail = new MailMonitor(this.db);
    this.activity = new DotActivity(this.db);
    this.events = new Events(this.db);
    this.bot = this.createBot();
    this.tunnel = new Tunnel(home);
    this.mcp = new Mcp({ db: this.db, events: this.events, status: () => this.status() });
    this.count = { badFrames: 0, restarts: 0, storageErrors: 0, networkErrors: 0 };
    this.output = join(home.run, 'status.json');
    this.stopped = false;
    this.active = new Set();
    this.loops = [];
  }
  createBot() {
    return new Weixin(this.home, this.db, undefined, () => ({
      reader: this.config.enabled ? this.obs.metrics.lastState : 'counts_only',
      relay: relayState(this.db),
      projectQueries: this.db.projectReplies.counts,
      tunnel: this.tunnel.state,
      delivery: this.events.last,
      dotSync: noticeState(this.db),
      activity: this.activity.status(),
      notify: this.mcp?.counts.notify,
    }));
  }
  status() {
    return {
      started: new Date(this.started).toISOString(),
      updated: new Date().toISOString(),
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      mode: this.stopped
        ? 'stopped'
        : this.config.enabled
          ? this.config.allow === null
            ? 'all_filtered'
            : 'allowlist'
          : 'counts_only',
      reader: {
        ...this.obs.metrics,
        ...this.count,
        lastSampleAt: this.lastSample ? new Date(this.lastSample).toISOString() : null,
      },
      tunnel: this.tunnel.state,
      dotSync: noticeState(this.db),
      tunnelReconnects: this.tunnel.reconnects,
      activity: this.activity.status(),
      chat: chatState(this.db),
      relay: relayState(this.db),
      personalChat: Boolean(personalKey(this.home)),
      projectLookup: Boolean(projectKey(this.home)),
      projectProgress: progressEnabled(this.home),
      projectBackground: backgroundEnabled(this.home),
      projectQueries: { ...this.db.projectReplies.counts },
      bot: {
        state: this.bot.state,
        received: this.bot.received,
        filtered: this.bot.filtered,
        enrichmentErrors: this.bot.enrichmentErrors || 0,
        ignored: this.bot.ignored,
        polls: this.bot.polls,
        hasContext: this.bot.hasContext(),
        lastSend: this.bot.lastSend,
        lastPoll: this.bot.lastPoll,
      },
      subscription: this.events.state(),
      mcp: this.mcp.counts,
      ...this.db.report(),
    };
  }
  snapshot() {
    atomicWrite(
      this.output,
      JSON.stringify({ ...this.status(), mail: this.mail.status() }, null, 2) + '\n',
    );
  }
  frame(frame) {
    const events = this.obs.observe(
      frame,
      this.config.enabled
        ? (body, t) => {
            try {
              this.db.observeEcho(body, t);
            } catch {
              this.count.storageErrors++;
            }
          }
        : undefined,
    );
    this.lastSample = Date.now();
    if (!this.config.enabled) return;
    for (const event of events) {
      try {
        this.db.addPreview(event);
      } catch {
        this.count.storageErrors++;
      }
    }
  }
  spawnReader() {
    if (this.stopped || this.reader) return;
    const path = fileURLToPath(new URL('../.build/wechat-ax', import.meta.url));
    this.lastStart = Date.now();
    const child = spawn(path, ['--pipe', '1'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { HOME: this.home.root, LANG: 'en_US.UTF-8' },
    });
    this.reader = child;
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => {
      if (this.stopped) return;
      try {
        this.frame(JSON.parse(line));
      } catch {
        this.count.badFrames++;
      }
    });
    child.on('error', () => {
      this.obs.metrics.lastState = 'reader_start_error';
    });
    child.on('close', () => {
      lines.close();
      this.reader = null;
      if (!this.stopped) {
        this.count.restarts++;
        this.restart = setTimeout(() => this.spawnReader(), 4000);
      }
    });
  }
  track(p) {
    const work = p.catch(() => this.count.networkErrors++).finally(() => this.active.delete(work));
    this.active.add(work);
  }
  async start() {
    reconcileMail(this.db);
    this.db.prune();
    const endpoint = await this.mcp.open();
    this.tunnel.start(endpoint, this.mcp.token);
    this.spawnReader();
    this.track(this.bot.run());
    this.snapshot();
    this.loops.push(
      setInterval(() => {
        if (!this.bot.credential && existsSync(join(this.home.root, 'ilink.enc'))) {
          this.bot = this.createBot();
          this.track(this.bot.run());
        }
        try {
          const check = this.mail.tick();
          if (check) this.track(check);
        } catch {
          this.count.storageErrors++;
        }
        if (this.tunnel.state === 'ready') {
          if (this.lastTunnel && this.lastTunnel !== 'ready') this.db.resumeDelivery();
          this.track(this.events.flush());
        }
        this.lastTunnel = this.tunnel.state;
        try {
          this.db.projectReplies.tick();
        } catch {
          this.count.storageErrors++;
        }
        this.track(this.bot.flush());
      }, 1500),
    );
    this.loops.push(
      setInterval(() => {
        if (this.reader && Date.now() - Math.max(this.lastSample || 0, this.lastStart) > 20000)
          this.reader.kill('SIGKILL');
        this.track(this.tunnel.check());
        this.track(this.activity.poll());
        this.snapshot();
      }, 4000),
    );
    this.loops.push(
      setInterval(() => {
        reconcileMail(this.db);
        this.db.prune();
      }, 60000),
    );
  }
  async close() {
    if (this.stopped) return;
    this.stopped = true;
    this.loops.forEach(clearInterval);
    clearTimeout(this.restart);
    this.reader?.kill('SIGTERM');
    this.tunnel.stop();
    this.bot.stop();
    this.mail.stop();
    this.mcp.close();
    await Promise.allSettled([...this.active]);
    this.snapshot();
    this.db.close();
  }
}
