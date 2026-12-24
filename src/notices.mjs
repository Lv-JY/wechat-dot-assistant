import { randomBytes } from 'node:crypto';
import { category } from './privacy.mjs';

const kinds = { reminder: '提醒', progress: '进展', result: '结果' };
const binding = (home, c) =>
  c?.owner && c.bot && Number.isSafeInteger(c.pairedAt)
    ? home.digest(JSON.stringify(['dot-sync', c.owner, c.bot, c.pairedAt]))
    : null;

// Local, per-pairing opt-in. A new activation invalidates old, unsent messages.
export function configureNotices(home, enabled) {
  const key = binding(home, home.read('ilink'));
  if (enabled && !key) throw Error('owner_not_paired');
  if (enabled && noticeScope(home)) return;
  home.save('dot-sync', enabled ? { key, nonce: randomBytes(16).toString('hex') } : { off: true });
}
export function noticeScope(home, credential = home.read('ilink')) {
  const cfg = home.read('dot-sync');
  if (!cfg?.key || !cfg.nonce || cfg.key !== binding(home, credential)) return null;
  return 'dot:' + home.digest(cfg.key + ':' + cfg.nonce).slice(0, 24) + ':';
}
export function noticeState(db, now = Date.now()) {
  const scope = noticeScope(db.home);
  if (!scope) return { enabled: false };
  const rows = db.all(
    'SELECT status,seen,created FROM outgoing WHERE id GLOB ? AND created>? ORDER BY created DESC',
    scope + '*',
    now - 86400000,
  );
  return {
    enabled: true,
    total: rows.length,
    queued: rows.filter((r) => r.status === 'queued').length,
    macVisible: rows.filter((r) => r.seen != null).length,
    lastState: rows[0]?.status ?? null,
    lastAt: rows.length ? new Date(rows[0].created).toISOString() : null,
  };
}
export function queueNotice(db, { kind, summary, noticeKey }, now = Date.now()) {
  const home = db.home;
  const c = home.read('ilink');
  const scope = noticeScope(home, c);
  if (!scope) throw Error('sync_disabled');
  if (
    !Object.hasOwn(kinds, kind) ||
    typeof noticeKey !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/u.test(noticeKey)
  )
    throw Error('invalid_notice');
  if (
    typeof summary !== 'string' ||
    summary.length > 360 ||
    category({ name: '主动通知', body: summary }) !== 'eligible' ||
    /(?:^|\n)\s*\/|(?:^|\W)ev_[a-f0-9]{32}|\[微信待办\]|(?:^|\n)\s*(?:已记录|到时提醒|待办建议|已完成)\s*·/iu.test(
      summary,
    )
  )
    throw Error('unsafe_output');
  const clean = summary.trim().replace(/\s+/gu, ' ');
  const text = 'Dot ' + kinds[kind] + ' · ' + clean;
  const prefix = scope + home.digest('key:' + noticeKey).slice(0, 32) + ':';
  const fingerprint = home
    .digest('summary:' + clean.normalize('NFKC').replace(/[\s\p{Cf}]/gu, ''))
    .slice(0, 32);
  return db.tx(() => {
    const prior = db.one(
      'SELECT status FROM outgoing WHERE (id GLOB ? AND created>?) OR (id GLOB ? AND created>?) ORDER BY created DESC LIMIT 1',
      prefix + '*',
      now - 86400000,
      scope + '*:' + fingerprint,
      now - 600000,
    );
    const needPing = !db.lastContext(c.pairedAt, now);
    if (prior)
      return { duplicate: true, status: prior.status, needsPing: prior.status === 'queued' && needPing };
    if (
      db.one('SELECT count(*) n FROM outgoing WHERE id GLOB ? AND created>?', scope + '*', now - 60000)
        .n >= 10
    )
      throw Error('rate_limited');
    db.queue(prefix + fingerprint, text, now, now);
    return { duplicate: false, status: 'queued', needsPing: needPing };
  });
}
