import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { queueActivity, watchConfig } from './notices.mjs';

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
    /^\d+\.\d+$/u.test(f.session) &&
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

export function scanActivity(alias) {
  return new Promise((resolve) => {
    const child = execFile(
      fileURLToPath(new URL('../.build/dot-activity', import.meta.url)),
      [],
      {
        encoding: 'utf8',
        timeout: 3500,
        killSignal: 'SIGKILL',
        maxBuffer: 4096,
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
    child.stdin.end(alias + '\n');
  });
}

// Only ephemeral accessibility IDs are used. Losing the window, seeing a new
// process, or losing the previous tail establishes a baseline without replay.
export class DotActivity {
  constructor(db, scan = scanActivity) {
    this.db = db;
    this.scan = scan;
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
      const f = await this.scan(opt.alias);
      if (watchConfig(this.db.home)?.key === opt.key) this.observe(f, Date.now());
      else this.reset(null);
    } catch {
      this.metrics.state = 'unavailable';
      this.prev = null;
      this.candidates = [];
    } finally {
      this.busy = false;
    }
  }
  observe(f, now) {
    const opt = watchConfig(this.db.home);
    if (!opt) {
      this.reset(null);
      return;
    }
    if (opt.key !== this.key) this.reset(opt.key);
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
            if (entry.session === f.session && f.incoming.includes(entry.id)) this.add(entry.at);
          }
          for (const id of f.ids.slice(i + 1)) {
            if (f.incoming.includes(id) && id > Math.max(...prev.ids))
              candidates.push({ at: now, id, session: f.session });
          }
        }
      }
    } else if (badge && prev?.pin === f.pin && Number.isInteger(prev.unread)) {
      for (const entry of this.candidates) {
        if (entry.pin === f.pin && f.unread >= entry.count) this.add(entry.at);
      }
      if (f.unread > prev.unread) candidates.push({ pin: f.pin, count: f.unread, at: now });
    }
    this.last = now;
    this.prev = open
      ? {
          session: f.session,
          ids: [...f.ids],
          ...(validBadge(f) ? { pin: f.pin, unread: f.unread } : {}),
        }
      : badge
        ? { pin: f.pin, unread: f.unread }
        : null;
    this.candidates = candidates;
    this.flush(opt, now);
  }
  add(at) {
    this.metrics.detected++;
    this.pending.push(at);
  }
  flush(opt, now) {
    // Allow the primary tool to arrive before or after the UI. Collapse a
    // burst of missed updates into one generic alert, never a guessed summary.
    this.pending = this.pending.filter((at) => now >= at && now - at < 120000);
    if (!this.pending.length) return;
    const rows = this.db.all(
      "SELECT id,created FROM outgoing WHERE id GLOB ? AND created>=? AND status IN ('queued','sending','accepted','submitted','uncertain') AND id NOT GLOB '*:watch-*' ORDER BY created,rowid",
      opt.scope + '*',
      this.pending[0] - 45000,
    );
    const calls = new Map(rows.map((r) => [r.id.split(':')[2], r.created]));
    this.used = new Set([...this.used].filter((id) => calls.has(id)));
    this.pending = this.pending.filter((at) => {
      const match = [...calls].find(([id, t]) => !this.used.has(id) && t >= at - 45000 && t <= now);
      if (!match) return true;
      this.used.add(match[0]);
      this.metrics.covered++;
      return false;
    });
    if (this.pending.length && now - this.pending[0] >= 24000 && now - this.lastAlert >= 30000) {
      queueActivity(this.db, this.key, now);
      this.metrics.alerts++;
      this.lastAlert = now;
      this.pending = [];
    }
  }
}
