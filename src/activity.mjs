import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { queueActivity, queueActivityText, watchConfig } from './notices.mjs';
import { fullLimit } from './full-text.mjs';
import { relayKey } from './channel.mjs';

const states = new Set([
  'screen_locked',
  'permission_required',
  'unavailable',
  'not_at_end',
  'ambiguous',
  'unrecognized',
  'no_private_window',
]);
const positive = (x) => Number.isSafeInteger(x) && x > 0;
const validBadge = (f) =>
  typeof f?.pin === 'string' &&
  /^\d+\.\d+\.\d+$/u.test(f.pin) &&
  Number.isSafeInteger(f.unread) &&
  f.unread >= 0 &&
  f.unread < 1000;
function visible(f) {
  return (
    f?.state === 'visible' &&
    typeof f.session === 'string' &&
    /^\d+\.(?:\d+\.)?\d+$/u.test(f.session) &&
    Array.isArray(f.ids) &&
    f.ids.length > 0 &&
    f.ids.length <= 16 &&
    f.ids.every(positive) &&
    new Set(f.ids).size === f.ids.length &&
    Array.isArray(f.incoming) &&
    f.incoming.length <= f.ids.length &&
    new Set(f.incoming).size === f.incoming.length &&
    f.incoming.every((id) => f.ids.includes(id))
  );
}

export function scanActivity(alias, request = null) {
  return new Promise((resolve) => {
    const child = execFile(
      fileURLToPath(new URL('../.build/dot-activity', import.meta.url)),
      request ? ['--new-reply'] : [],
      {
        encoding: 'utf8',
        timeout: 3500,
        killSignal: 'SIGKILL',
        maxBuffer: request ? 160000 : 4096,
        env: { LANG: 'zh_CN.UTF-8' },
      },
      (error, data) => {
        if (!error)
          try {
            return resolve(JSON.parse(data));
          } catch {
            /* discard incomplete output */
          }
        resolve({ state: 'unavailable' });
      },
    );
    child.stdin.on('error', () => {});
    child.stdin.end(alias + '\n' + (request ? JSON.stringify(request) + '\n' : ''));
  });
}

function anchored(frame, entry) {
  if (!entry.id || frame?.session !== entry.session || !frame.incoming.includes(entry.id))
    return false;
  const anchor = frame.ids.indexOf(entry.anchor);
  return anchor >= 0 && frame.ids.indexOf(entry.id) > anchor;
}

// Start with metadata only. A body request requires its own opt-in, two
// sightings of a new incoming row and a continuously anchored private window.
export class DotActivity {
  constructor(db, scan = scanActivity, now = Date.now) {
    this.db = db;
    this.scan = scan;
    this.now = now;
    this.reset(null);
  }
  reset(key) {
    this.key = key;
    this.pin = null;
    this.prev = null;
    this.last = 0;
    this.used = new Set();
    this.candidates = [];
    this.pending = [];
    this.lastAlert = 0;
    this.metrics = {
      enabled: Boolean(key),
      state: key ? 'starting' : 'off',
      detected: 0,
      covered: 0,
      alerts: 0,
    };
  }
  status() {
    return this.key ? { ...this.metrics, waiting: this.pending.length } : { enabled: false };
  }
  async poll() {
    if (this.busy) return;
    const opt = watchConfig(this.db.home);
    if (!opt) {
      if (this.key) this.reset(null);
      return;
    }
    this.busy = true;
    try {
      const request = this.requestFor(opt, this.now());
      const f = await this.scan(opt.alias, request);
      if (watchConfig(this.db.home)?.key === opt.key) this.observe(f, this.now(), request);
      else this.reset(null);
    } catch {
      this.metrics.state = 'unavailable';
      this.prev = null;
      this.candidates = [];
    } finally {
      this.busy = false;
    }
  }
  requestFor(opt, now) {
    if (!opt.text || opt.key !== this.key || now < this.last || now - this.last >= 13500)
      return null;
    this.matchCalls(opt, now);
    const item = this.pending.find((e) => now - e.at >= 16000 && anchored(this.prev, e));
    if (!item) return null;
    const { session, anchor, id } = item;
    return { session, anchor, id };
  }
  observe(f, now, request = null) {
    const opt = watchConfig(this.db.home);
    if (!opt) {
      this.reset(null);
      return;
    }
    if (opt.key !== this.key) this.reset(opt.key);
    this.metrics.text = opt.text;
    const open = visible(f);
    // A badge must belong to the very same button verified with the Dot
    // controls and exact private profile in this service session.
    if (open && validBadge(f)) this.pin = f.pin;
    const badge = f?.state === 'badge' && validBadge(f) && f.pin === this.pin;
    this.metrics.state = open
      ? 'visible'
      : badge
        ? 'badge'
        : f?.state === 'badge'
          ? 'open_private_once'
          : states.has(f?.state)
            ? f.state
            : 'unrecognized';
    const prev = this.last <= now && now - this.last < 13500 ? this.prev : null;
    const candidates = [];
    if (open && prev?.session === f.session) {
      const i = f.ids.indexOf(prev.ids.at(-1));
      if (i >= 0) {
        // Reject reorderings, virtualized scrollback and replacements.
        const overlap = Math.min(i + 1, prev.ids.length);
        const stable = prev.ids.slice(-overlap).every((id, j) => id === f.ids[i + 1 - overlap + j]);
        if (stable) {
          for (const entry of this.candidates) {
            if (entry.session === f.session && f.incoming.includes(entry.id)) this.add(entry);
          }
          for (const id of f.ids.slice(i + 1)) {
            if (f.incoming.includes(id) && id > Math.max(...prev.ids))
              candidates.push({ at: now, id, session: f.session, anchor: prev.ids.at(-1) });
          }
        }
      }
    } else if (badge && prev?.pin === f.pin && Number.isInteger(prev.unread)) {
      for (const entry of this.candidates) {
        if (entry.pin === f.pin && f.unread >= entry.count) this.add(entry);
      }
      if (f.unread > prev.unread) candidates.push({ pin: f.pin, count: f.unread, at: now });
    }
    this.last = now;
    this.prev = open
      ? {
          session: f.session,
          ids: [...f.ids],
          incoming: [...f.incoming],
          ...(validBadge(f) ? { pin: f.pin, unread: f.unread } : {}),
        }
      : badge
        ? { pin: f.pin, unread: f.unread }
        : null;
    this.candidates = candidates;
    for (const entry of this.pending) {
      if (!prev || !anchored(this.prev, entry)) delete entry.id;
    }
    this.flush(opt, now, request, f?.reply);
  }
  add(entry) {
    this.metrics.detected++;
    this.pending.push(entry);
  }
  matchCalls(opt, now) {
    this.pending = this.pending.filter(({ at }) => now >= at && now - at < 120000);
    if (!this.pending.length) return;
    const rows = this.db.all(
      "SELECT id,created FROM outgoing WHERE id GLOB ? AND created>=? AND status IN ('queued','sending','accepted','submitted','uncertain') AND id NOT GLOB '*:watch-*' ORDER BY created,rowid",
      opt.scope + '*',
      this.pending[0].at - 45000,
    );
    const calls = new Map(rows.map((r) => [r.id.split(':')[2], r.created]));
    this.used = new Set([...this.used].filter((id) => calls.has(id)));
    const compareBodies = opt.text && !!relayKey(this.db.home);
    this.pending = this.pending.filter(({ at, id }) => {
      // Timestamps alone cannot identify which of two adjacent replies was
      // delivered. A bound incoming row can be checked against the actual copy.
      if (compareBodies && id) return true;
      const match = [...calls].find(([id, t]) => !this.used.has(id) && t >= at - 45000 && t <= now);
      if (!match) return true;
      this.used.add(match[0]);
      this.metrics.covered++;
      return false;
    });
  }
  flush(opt, now, request, reply) {
    this.matchCalls(opt, now);
    if (!this.pending.length) return;
    if (opt.text && request && reply?.id === request.id) {
      const entry = this.pending.find(
        (e) => e.id === request.id && e.session === request.session && e.anchor === request.anchor,
      );
      if (
        entry &&
        anchored(this.prev, entry) &&
        typeof reply.body === 'string' &&
        reply.body.trim() &&
        reply.body.length <= fullLimit
      ) {
        const digest = this.db.home.digest('visible:' + reply.body);
        // Never keep a copy of streamed text across samples.
        if (entry.digest !== digest) {
          entry.digest = digest;
          entry.stableAt = now;
        } else if (now - entry.stableAt >= 3500 && now - entry.at >= 24000) {
          try {
            const result = queueActivityText(this.db, opt.key, reply.body, now, [
              entry.session,
              entry.id,
            ]);
            if (result.duplicate) this.metrics.covered++;
            else {
              this.metrics.alerts++;
              this.metrics.copied = (this.metrics.copied || 0) + 1;
            }
            this.pending = this.pending.filter((e) => e !== entry);
          } catch (error) {
            if (error.message !== 'rate_limited') delete entry.id;
          }
        }
      }
    }
    // An unread badge never authorizes reading a message. A closed window,
    // missing row or unstable stream can only produce a content-free alert.
    const generic = (e) => !opt.text || !e.id || now - e.at >= 60000;
    if (
      this.pending.some((e) => generic(e) && now - e.at >= 24000) &&
      now - this.lastAlert >= 30000
    ) {
      queueActivity(this.db, this.key, now);
      this.metrics.alerts++;
      this.lastAlert = now;
      this.pending = this.pending.filter((e) => !generic(e));
    }
  }
}
