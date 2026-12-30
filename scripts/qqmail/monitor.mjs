import { randomUUID } from 'node:crypto';
import { bound, finishMail, grace, interval, mailOwner, watchKey } from '../../src/mail.mjs';
import { enqueueMail } from './bridge.mjs';
import { withMailbox } from './codex.mjs';
import { scanInbox, windowMs } from './scan.mjs';

const retry = [60000, 120000, 300000, interval];
const knownErrors = new Set([
  'check_config',
  'check_login',
  'codex_missing',
  'codex_exit',
  'codex_timeout',
  'codex_request_failed',
  'qqmail_request_failed',
  'qqmail_format',
  'incomplete_pages',
  'mailbox_changed',
  'unsafe_candidate',
  'receipt_mismatch',
  'rescan_required',
]);
const iso = (t) => (t ? new Date(t).toISOString() : null);

function cancelPending(db, watch) {
  for (const { id } of watch.pending) {
    db.run(
      "UPDATE events SET decision='cancelled',next=NULL WHERE id=? AND kind='preview' AND decision IS NULL",
      id,
    );
  }
}

export function configureWatch(db, enabled, now = Date.now()) {
  return db.tx(() => {
    const previous = db.get(watchKey);
    if (!enabled) {
      if (previous) cancelPending(db, previous);
      db.set(watchKey, null);
      return false;
    }
    const owner = mailOwner(db.home);
    const sub = db.get('sub');
    if (!owner) throw Error('owner_offline');
    if (!sub?.id || !(sub.expires > now)) throw Error('dot_offline');
    if (previous?.owner === owner && previous.sub === sub.id) return true;
    if (previous) cancelPending(db, previous);
    db.set(watchKey, {
      epoch: randomUUID(),
      owner,
      sub: sub.id,
      since: now,
      through: null,
      next: now + 1500,
      pending: [],
      attempts: 0,
      failures: 0,
      successes: 0,
      added: 0,
      duplicates: 0,
      fallbacks: 0,
      skipped: 0,
      decisions: 0,
      error: null,
    });
    return true;
  });
}

export function watchStatus(db, running = false, now = Date.now()) {
  const w = db.get(watchKey);
  if (!w) return { enabled: false, state: 'off' };
  const sub = db.get('sub');
  const state = !bound(db, w)
    ? 'pairing_changed'
    : running
      ? 'checking'
      : w.error
        ? 'retrying'
        : !sub || sub.id !== w.sub || sub.expires <= now
          ? 'local_only'
          : w.through
            ? 'ready'
            : 'starting';
  return {
    enabled: true,
    state,
    since: iso(w.since),
    lastSuccess: iso(w.through),
    next: iso(w.next),
    lastAttempt: iso(w.lastAttempt),
    error: w.error,
    checks: w.successes,
    failures: w.failures,
    added: w.added,
    duplicates: w.duplicates,
    decisions: w.decisions,
    skipped: w.skipped,
    pending: w.pending.length,
    fallbacks: w.fallbacks,
    lastScan: w.lastScan ?? null,
    intervalMinutes: interval / 60000,
    graceMinutes: grace / 60000,
  };
}

// Deciding and queueing share one transaction with the normal Dot path.
// A successful webhook is not a decision. A late callback must be a no-op.
export function reconcileMail(db, now = Date.now()) {
  const snapshot = db.get(watchKey);
  if (!snapshot?.pending.length) return;
  if (bound(db, snapshot) && !snapshot.pending.some((e) => e.t + grace <= now)) return;
  db.tx(() => {
    const w = db.get(watchKey);
    if (w?.epoch !== snapshot.epoch) return;
    if (!bound(db, w)) {
      cancelPending(db, w);
      db.set(watchKey, { ...w, pending: [] });
      return;
    }
    for (const { id, t } of w.pending) {
      if (now < t + grace) continue;
      const row = db.one("SELECT data,decision,t FROM events WHERE id=? AND kind='preview'", id);
      const data = row && db.home.unpack('evt:' + id, row.data);
      const meta = data?._mail;
      if (
        !row ||
        row.decision ||
        meta?.epoch !== w.epoch ||
        meta.owner !== w.owner ||
        row.t !== t ||
        now - t >= windowMs
      ) {
        if (row && !row.decision)
          db.run(
            "UPDATE events SET decision='cancelled',next=NULL WHERE id=? AND decision IS NULL",
            id,
          );
        finishMail(db, id, w, 'cancelled');
        continue;
      }
      const expired =
        meta.when &&
        Date.parse(meta.when.slice(0, 10) + 'T' + (meta.when.slice(11) || '23:59') + ':00+08:00') <=
          now;
      const text =
        '本机补发 · QQ邮箱\n' +
        (expired ? meta.action + '，邮件中的时间已过，请核对。' : data.preview);
      db.queueReminder('ack:' + id, text, now, now, {
        mailGuard: {
          owner: w.owner,
          epoch: w.epoch,
        },
      });
      db.run("UPDATE events SET decision='local',next=NULL WHERE id=? AND decision IS NULL", id);
      finishMail(db, id, meta, 'local');
    }
  });
}

async function checkMailbox(start, end, signal) {
  return withMailbox((call) => scanInbox(call, end, { start }), undefined, signal);
}

// Called by the existing service heartbeat. No standalone daemon, scheduler,
// model request or second ClawBot consumer. A poll cannot overlap another poll.
export class MailMonitor {
  constructor(db, scan = checkMailbox, clock = Date.now) {
    this.db = db;
    this.scan = scan;
    this.clock = clock;
  }
  status() {
    return watchStatus(this.db, Boolean(this.active), this.clock());
  }
  stop() {
    this.stopped = true;
    this.active?.abort();
  }
  tick() {
    if (this.stopped) return;
    const now = this.clock();
    reconcileMail(this.db, now);
    const w = this.db.get(watchKey);
    if (this.active) {
      if (w?.epoch !== this.epoch || !bound(this.db, w)) this.active.abort();
      return;
    }
    if (!w || w.next > now || now <= (w.through ?? w.since) || !bound(this.db, w)) return;
    this.epoch = w.epoch;
    this.active = new AbortController();
    const signal = AbortSignal.any([this.active.signal, AbortSignal.timeout(120000)]);
    return this.run(w, now, signal).finally(() => {
      this.active = null;
    });
  }
  async run(w, end, signal) {
    // A five-minute overlap admits slightly delayed indexing. Receipts use
    // stable HMACs and the start is never earlier than opt-in or seven days.
    const start = Math.max(w.since, (w.through ?? w.since) - grace, end - windowMs);
    const current = () => {
      const next = this.db.get(watchKey);
      if (
        this.stopped ||
        this.active.signal.aborted ||
        next?.epoch !== w.epoch ||
        !bound(this.db, next) ||
        next.through !== w.through
      )
        return null;
      return next;
    };
    try {
      const scan = await this.scan(start, end, signal);
      if (signal.aborted) throw Error('codex_timeout');
      if (scan.start !== start || scan.end !== end) throw Error('rescan_required');
      const now = this.clock();
      this.db.tx(() => {
        if (!current()) return;
        const { added, duplicate } = enqueueMail(this.db, scan, { now, epoch: w.epoch });
        const next = this.db.get(watchKey);
        const { inbox, filtered, review } = scan.counts;
        this.db.set(watchKey, {
          ...next,
          through: end,
          next: end + interval,
          lastAttempt: end,
          error: null,
          failures: 0,
          successes: next.successes + 1,
          attempts: next.attempts + 1,
          added: next.added + added,
          duplicates: next.duplicates + duplicate,
          lastScan: { inbox, filtered, review, added, duplicate },
        });
      });
    } catch (e) {
      this.db.tx(() => {
        const next = current();
        if (!next) return;
        const error = knownErrors.has(e?.message) ? e.message : 'mail_check_failed';
        this.db.set(watchKey, {
          ...next,
          error,
          lastAttempt: end,
          attempts: next.attempts + 1,
          failures: next.failures + 1,
          next: this.clock() + retry[Math.min(retry.length - 1, next.failures)],
        });
      });
    }
  }
}
