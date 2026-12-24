import { randomBytes } from 'node:crypto';
import { category } from './privacy.mjs';
import { replyLimit, splitReply } from './conversation.mjs';

const kinds = { reminder: '提醒', progress: '进展', result: '结果' };
const personal = { ...kinds, reply: '回复', question: '追问', attention: '提示' };
export const privateAlert = 'ChatGPT 私聊有新消息，请回到 ChatGPT 查看。';
const binding = (home, c) =>
  c?.owner && c.bot && Number.isSafeInteger(c.pairedAt)
    ? home.digest(JSON.stringify(['dot-sync', c.owner, c.bot, c.pairedAt]))
    : null;

// Local, per-pairing opt-in. A new activation invalidates old, unsent messages.
export function configureNotices(home, enabled) {
  if (![false, true, 'all'].includes(enabled)) throw Error('invalid_notice_mode');
  const key = binding(home, home.read('ilink'));
  if (enabled && !key) throw Error('owner_not_paired');
  const mode = enabled === 'all' ? 'all' : 'updates';
  const prior = noticeMode(home);
  if (enabled && prior === mode) return;
  // An expansion keeps pending update notices. A downgrade revokes unsent private replies.
  const nonce =
    prior === 'updates' && mode === 'all'
      ? home.read('dot-sync').nonce
      : randomBytes(16).toString('hex');
  home.save('dot-sync', enabled ? { key, nonce, mode } : { off: true });
}
export function noticeScope(home, credential = home.read('ilink')) {
  const cfg = home.read('dot-sync');
  if (!cfg?.key || !cfg.nonce || cfg.key !== binding(home, credential)) return null;
  return 'dot:' + home.digest(cfg.key + ':' + cfg.nonce).slice(0, 24) + ':';
}
export function noticeMode(home) {
  if (!noticeScope(home)) return 'off';
  return home.read('dot-sync').mode === 'all' ? 'all' : 'updates';
}
export function noticeKinds(home) {
  return Object.keys(noticeMode(home) === 'all' ? personal : kinds);
}
export function watchConfig(home) {
  if (noticeMode(home) !== 'all') return null;
  const pref = home.read('dot-watch');
  return pref?.scope === noticeScope(home) &&
    /^[a-f0-9]{32}$/u.test(pref.key) &&
    typeof pref.alias === 'string' &&
    /^[\p{L}]{1,18}$/u.test(pref.alias)
    ? pref
    : null;
}
export function configureWatch(home, alias) {
  if (alias === false) return home.save('dot-watch', { off: true });
  if (noticeMode(home) !== 'all') throw Error('enable_private_sync_first');
  if (
    typeof alias !== 'string' ||
    !/^[\p{L}]{1,18}$/u.test(alias) ||
    category({ name: '本机名称', body: alias }) !== 'eligible'
  )
    throw Error('invalid_local_alias');
  if (watchConfig(home)?.alias === alias) return;
  home.save('dot-watch', { scope: noticeScope(home), alias, key: randomBytes(16).toString('hex') });
}
export function currentNotice(home, id, c) {
  const scope = noticeScope(home, c);
  if (!scope || !id.startsWith(scope) || scope !== noticeScope(home)) return false;
  if (!id.includes(':watch-')) return true;
  const opt = watchConfig(home);
  return Boolean(opt && id.endsWith(':watch-' + opt.key + ':private'));
}
// This path never accepts arbitrary text, a recipient or an MCP argument.
export function queueActivity(db, key, now) {
  const opt = watchConfig(db.home);
  if (!opt || key !== opt.key) throw Error('watch_disabled');
  const id = opt.scope + randomBytes(16).toString('hex') + ':watch-' + key + ':private';
  db.queue(id, 'Dot 提示 · ' + opt.alias + '有新消息，请回 ChatGPT 查看。', now, now);
}
export function noticeState(db, now = Date.now()) {
  const scope = noticeScope(db.home);
  if (!scope) return { enabled: false };
  const rows = db.all(
    'SELECT id,status,seen,created FROM outgoing WHERE id GLOB ? AND created>? ORDER BY created DESC, rowid DESC',
    scope + '*',
    now - 86400000,
  );
  const ids = (items) => new Set(items.map((r) => r.id.split(':')[2])).size;
  return {
    enabled: true,
    mode: noticeMode(db.home),
    total: ids(rows),
    parts: rows.length,
    protected: ids(rows.filter((r) => r.id.endsWith(':private'))),
    fallback: ids(rows.filter((r) => r.id.includes(':watch-'))),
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
  const all = noticeMode(home) === 'all';
  if (
    !Object.hasOwn(all ? personal : kinds, kind) ||
    typeof noticeKey !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/u.test(noticeKey)
  )
    throw Error('invalid_notice');
  if (typeof summary !== 'string' || !summary.trim() || summary.length > (all ? replyLimit : 360))
    throw Error('unsafe_output');
  const reason = category({ name: '主动通知', body: summary });
  if (
    reason === 'robot' ||
    /(?:^|\n)\s*\/|(?:^|\W)ev_[a-f0-9]{32}|\[微信待办\]|(?:^|\n)\s*(?:已记录|到时提醒|待办建议|已完成)\s*·/iu.test(
      summary,
    )
  )
    throw Error('unsafe_output');
  const shield = all && (kind === 'attention' || reason !== 'eligible' || requiresPrivateView(summary));
  if (!shield && reason !== 'eligible') throw Error('unsafe_output');
  const clean = shield ? privateAlert : all ? summary.trim() : summary.trim().replace(/\s+/gu, ' ');
  const label = personal[shield ? 'attention' : kind];
  const chunks = all ? splitReply(clean) : [clean];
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
      all ? now : now - 600000,
    );
    const needPing = !db.lastContext(c.pairedAt, now);
    if (prior)
      return { duplicate: true, status: prior.status, needsPing: prior.status === 'queued' && needPing };
    if (
      db.one(
        'SELECT count(DISTINCT substr(id,1,?)) n FROM outgoing WHERE id GLOB ? AND created>?',
        scope.length + 32,
        scope + '*',
        now - 60000,
      ).n >= 10
    )
      throw Error('rate_limited');
    for (const [i, chunk] of chunks.entries()) {
      const part = chunks.length === 1 ? '' : i + 1 + '/' + chunks.length;
      const id = prefix + fingerprint + (shield ? ':private' : part ? ':' + part : '');
      db.queue(id, 'Dot ' + label + (part ? ' ' + part : '') + ' · ' + chunk, now, now);
    }
    return {
      duplicate: false,
      status: 'queued',
      needsPing: needPing,
      ...(all ? { protected: shield, parts: chunks.length } : {}),
    };
  });
}

// Do not forward a risky passage even if one paragraph of it looks harmless.
function requiresPrivateView(value) {
  const s = value.normalize('NFKC').replace(/[\p{Cf}\u0000-\u001f]/gu, '');
  if (
    /\x60|(?:^|[\s:：])(?:~?\/[a-z0-9_.-]+\/|[a-z]:\\)|(?:^|\s)(?:sudo|curl|ssh|export|npm|git)\s|BEGIN [A-Z ]*PRIVATE|<\/?\w+[^>]*>|审批|请授权|同意发送|确认发送|确认执行|代码块|邮件正文|邮箱地址|住址|车牌号|病史|银行卡|验证码|请批准/iu.test(
      s,
    )
  )
    return true;
  return /审批|批准|确认后|请确认|等待.{0,6}确认|是否.{0,8}确认|工单|订单号|草稿|发票|凭据|收件人|授权|原文|附件|\b(?:refund|bank|payment|billing|approve|approval|receipt|invoice|passphrase|credential|patient|diagnosis)\b|(?:^|\s)(?:~|\/Users|\/home)\/|@|[a-z0-9-]+\.[a-z]{2,}(?:\b|\/)|[\u4e00-\u9fff]+[。.]com\b/iu.test(
    s,
  );
}
