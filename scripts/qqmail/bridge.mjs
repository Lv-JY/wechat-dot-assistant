import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Home, homeDir } from '../../src/home.mjs';
import { InboxConnection } from '../../src/store.mjs';
import { renderCandidate } from './extract.mjs';
import { windowMs } from './scan.mjs';
import { bound, watchKey } from '../../src/mail.mjs';

// The daemon retains preview events for 24h. Encrypted receipts keep only a
// local pseudonymous event key and expiry so another 7-day scan won't replay it.
const receiptsKey = 'qqmail.receipts.v1';
const eventKey = (home, id, demo) =>
  'ev_' + home.digest(JSON.stringify(['qqmail', demo ? 'demo' : 'inbox', id])).slice(0, 32);

export function openInbox(readOnly = false) {
  const root = homeDir();
  if (!['device.key', 'inbox.sqlite'].every((f) => existsSync(join(root, f))))
    throw Error('no_assistant');
  return new InboxConnection(new Home(root), { readOnly });
}

function ready(db, now) {
  let status;
  try {
    status = JSON.parse(readFileSync(join(db.home.run, 'status.json'), 'utf8'));
  } catch {
    throw Error('assistant_offline');
  }
  if (!status || status.mode === 'stopped' || !(Math.abs(now - Date.parse(status.updated)) < 20000))
    throw Error('assistant_offline');
  if (status.tunnel !== 'ready' || !status.subscription?.active || !(db.get('sub')?.expires > now))
    throw Error('dot_offline');
  if (status.bot?.state !== 'online' || !status.bot?.hasContext) throw Error('owner_offline');
}

function receipts(db, now) {
  return (db.get(receiptsKey) ?? []).filter((r) => r.until > now);
}

export function enqueueMail(db, scan, { now = Date.now(), demo = false, epoch = null } = {}) {
  if (scan.counts.changed || scan.counts.excluded) throw Error('mailbox_changed');
  if (
    scan.end > now ||
    now - scan.end > 5 * 60000 ||
    !Number.isSafeInteger(scan.start) ||
    scan.start < scan.end - windowMs ||
    scan.start >= scan.end ||
    (!epoch && scan.start !== scan.end - windowMs)
  )
    throw Error('rescan_required');
  return db.tx(() => {
    const watch = epoch ? db.get(watchKey) : null;
    if (epoch) {
      if (
        demo ||
        watch?.epoch !== epoch ||
        !bound(db, watch) ||
        scan.start < watch.since ||
        scan.end <= (watch.through ?? watch.since)
      )
        throw Error('watch_changed');
    } else ready(db, now);
    const recent = receipts(db, now);
    const seen = new Set(recent.map((r) => r.id));
    let added = 0,
      duplicate = 0;
    for (const item of scan.items) {
      if (
        typeof item.messageId !== 'string' ||
        !Number.isSafeInteger(item.received) ||
        item.received < scan.start ||
        (!watch && item.received < now - windowMs) ||
        item.received >= scan.end ||
        !/^msg_[A-Za-z0-9_-]{1,1024}$/.test(item.messageId)
      )
        throw Error('rescan_required');
      if (watch && item.received < now - windowMs) continue;
      const preview = renderCandidate(item, now);
      const id = eventKey(db.home, item.messageId, demo);
      if (seen.has(id)) {
        duplicate++;
        continue;
      }
      if (++added > 10 && !watch) throw Error('batch_too_large');
      // Use the untrusted preview path. No owner message, external recipient,
      // account details, email identifiers, HTML or arbitrary instructions.
      const inserted = db.insertEvent(
        id,
        'preview',
        {
          source: demo ? 'QQ邮箱（本机演示）' : 'QQ邮箱',
          preview,
          ...(watch
            ? {
                _mail: {
                  epoch,
                  owner: watch.owner,
                  action: item.action,
                  when: item.when,
                  notice: item.notice === true,
                },
              }
            : item.notice === true && !demo
              ? { _mail: { notice: true } }
              : {}),
        },
        now,
      );
      if (!inserted) throw Error('receipt_mismatch');
      // A mail near the seven-day cutoff can still have a pending event for 24h.
      recent.push({
        id,
        until: Math.max(now + 86400000, item.received + windowMs),
        ...(watch ? { automatic: true } : {}),
      });
      if (watch) watch.pending.push({ id, t: now });
      seen.add(id);
    }
    if (added || db.get(receiptsKey)) db.set(receiptsKey, recent.length ? recent : null);
    if (watch) db.set(watchKey, watch);
    return { added, duplicate };
  });
}

export function mailStatus(db, now = Date.now()) {
  const result = {
    waiting: 0,
    delivered: 0,
    stopped: 0,
    skipped: 0,
    local: 0,
    notice: 0,
    tasks: 0,
    open: 0,
    closed: 0,
    merged: 0,
    scheduled: 0,
    queued: 0,
    submitted: 0,
    visible: 0,
    uncertain: 0,
    rejected: 0,
    expired: 0,
  };
  for (const { id } of receipts(db, now)) {
    const row = db.one(
      `SELECT e.delivered,e.decision,e.next,o.status,o.seen,t.id AS task,t.closed,d.status AS due
       FROM events e LEFT JOIN outgoing o ON o.id='ack:'||e.id
       LEFT JOIN tasks t ON t.source=e.id
       LEFT JOIN outgoing d ON d.id='due:'||t.id
       WHERE e.kind='preview' AND e.id=?`,
      id,
    );
    if (!row) result.expired++;
    else if (['task', 'notice', 'local'].includes(row.decision)) {
      if (row.decision === 'task') {
        result.tasks++;
        if (!row.task) result.merged++;
        else if (row.closed == null) result.open++;
        else result.closed++;
      } else result[row.decision]++;
      if (row.due === 'queued') result.scheduled++;
      if (['accepted', 'submitted'].includes(row.status)) result.submitted++;
      if (['queued', 'sending'].includes(row.status)) result.queued++;
      if (['uncertain', 'rejected'].includes(row.status)) result[row.status]++;
      if (row.seen != null) result.visible++;
    } else if (row.decision) result.skipped++;
    else if (row.delivered) result.delivered++;
    else if (row.next == null) result.stopped++;
    else result.waiting++;
  }
  return result;
}

// Manual follow-up uses the same opaque event IDs. Never replay a successful
// webhook or ask Dot to interpret input that has not passed the local screen.
export function pendingMail(db, now = Date.now()) {
  const unresolved = db.db.prepare(
    "SELECT id FROM events WHERE id=? AND kind='preview' AND decision IS NULL " +
      'AND delivered IS NOT NULL AND delivered<=? AND t>?',
  );
  return receipts(db, now)
    .filter((r) => !r.automatic)
    .map(({ id }) => id)
    .filter(
      (id) => /^ev_[0-9a-f]{32}$/.test(id) && unresolved.get(id, now - 120000, now - 86400000),
    )
    .slice(0, 10);
}
