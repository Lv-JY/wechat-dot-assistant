import { binding, noticeScope, noticeMode, relayKey } from './channel.mjs';
export { noticeScope, noticeMode } from './channel.mjs';
import { randomBytes } from 'node:crypto';
import { category } from './privacy.mjs';
import { replyLimit, splitReply } from './conversation.mjs';
import { filterFullText, fullLimit } from './full-text.mjs';
import { logRelay, matchRelayCopy, noticeTime } from './relay.mjs';

const kinds = { reminder: '提醒', progress: '进展', result: '结果' };
const personal = { ...kinds, reply: '回复', question: '追问', attention: '提示' };
export const privateAlert = 'ChatGPT 私聊有新消息，请回到 ChatGPT 查看。';
// Local, per-pairing opt-in. A new activation invalidates old, unsent messages.
export function configureNotices(home, enabled) {
  if (![false, true, 'all', 'full'].includes(enabled)) throw Error('invalid_notice_mode');
  const key = binding(home, home.read('ilink'));
  if (enabled && !key) throw Error('owner_not_paired');
  const mode = typeof enabled === 'string' ? enabled : 'updates';
  const prior = noticeMode(home);
  if (enabled && prior === mode) return;
  // An expansion keeps pending update notices. A downgrade revokes unsent private replies.
  const nonce =
    (prior === 'updates' && mode !== 'updates') || (prior === 'all' && mode === 'full')
      ? home.read('dot-sync').nonce
      : randomBytes(16).toString('hex');
  home.save('dot-sync', enabled ? { key, nonce, mode } : { off: true });
}
export function noticeKinds(home) {
  return Object.keys(['all', 'full'].includes(noticeMode(home)) ? personal : kinds);
}
export function watchConfig(home) {
  const mode = noticeMode(home);
  if (!['all', 'full'].includes(mode)) return null;
  const pref = home.read('dot-watch');
  return pref?.scope === noticeScope(home) &&
    /^[a-f0-9]{32}$/u.test(pref.key) &&
    typeof pref.alias === 'string' &&
    /^[\p{L}]{1,18}$/u.test(pref.alias)
    ? { ...pref, text: mode === 'full' && pref.text === true }
    : null;
}
export function configureWatch(home, alias, text = false) {
  if (alias === false) return home.save('dot-watch', { off: true });
  const mode = noticeMode(home);
  if (!['all', 'full'].includes(mode)) throw Error('enable_private_sync_first');
  if (typeof text !== 'boolean' || (text && mode !== 'full')) throw Error('enable_full_sync_first');
  if (
    typeof alias !== 'string' ||
    !/^[\p{L}]{1,18}$/u.test(alias) ||
    category({ name: '本机名称', body: alias }) !== 'eligible'
  )
    throw Error('invalid_local_alias');
  const current = watchConfig(home);
  if (current?.alias === alias && current.text === text) return;
  home.save('dot-watch', {
    scope: noticeScope(home),
    alias,
    text,
    key: randomBytes(16).toString('hex'),
  });
}
export function currentNotice(home, id, c) {
  const scope = noticeScope(home, c);
  if (!scope || !id.startsWith(scope) || scope !== noticeScope(home)) return false;
  const full = id.includes(':full-');
  if (full && noticeMode(home) !== 'full') return false;
  if (!id.includes(':watch-')) return true;
  const opt = watchConfig(home);
  return Boolean(
    opt &&
      (full
        ? opt.text && id.includes(':watch-' + opt.key + ':full-')
        : id.endsWith(':watch-' + opt.key + ':private')),
  );
}
// Only the filtered owner-only path below can authorize a non-preview payload.
// Bind each chunk to its exact text, pairing, notice, optional watch and part.
const proof = (home, id, text) =>
  home.digest(JSON.stringify(['full-notice', id, text])).slice(0, 32);
export function validFullNotice(home, id, text, c) {
  if (
    typeof id !== 'string' ||
    typeof text !== 'string' ||
    !text ||
    text.length > 1400 ||
    !/^dot:[a-f0-9]{24}:[a-f0-9]{32}:[a-f0-9]{32}:\d+-\d+(?::watch-[a-f0-9]{32})?:full-[a-f0-9]{32}$/u.test(
      id,
    )
  )
    return false;
  return (
    currentNotice(home, id, c) &&
    proof(home, id.slice(0, id.lastIndexOf(':')), text) === id.slice(-32)
  );
}
// This path never accepts arbitrary text, a recipient or an MCP argument.
export function queueActivity(db, key, now) {
  const opt = watchConfig(db.home);
  if (!opt || key !== opt.key) throw Error('watch_disabled');
  const id = opt.scope + randomBytes(16).toString('hex') + ':watch-' + key + ':private';
  db.queue(id, 'Dot 提示 · ' + opt.alias + '有新消息，请回 ChatGPT 查看。', now, now);
}
export function queueActivityText(db, key, summary, now, identity) {
  const opt = watchConfig(db.home);
  if (!opt?.text || opt.key !== key) throw Error('watch_disabled');
  return enqueueNotice(
    db,
    {
      kind: 'reply',
      summary,
      noticeKey:
        'local-' +
        (identity
          ? db.home.digest(JSON.stringify([key, identity])).slice(0, 32)
          : randomBytes(16).toString('hex')),
    },
    now,
    key,
  );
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
    full: ids(rows.filter((r) => r.id.includes(':full-'))),
    queued: rows.filter((r) => r.status === 'queued').length,
    macVisible: rows.filter((r) => r.seen != null).length,
    lastState: rows[0]?.status ?? null,
    lastAt: rows.length ? new Date(rows[0].created).toISOString() : null,
  };
}
export function queueNotice(db, args, now = Date.now()) {
  return enqueueNotice(db, args, now, null);
}
function enqueueNotice(db, { kind, summary, noticeKey }, now, watchKey) {
  const home = db.home;
  const c = home.read('ilink');
  const scope = noticeScope(home, c);
  if (!scope) throw Error('sync_disabled');
  const mode = noticeMode(home);
  const full = mode === 'full';
  const relay = full && relayKey(home);
  const all = mode === 'all' || full;
  if (
    !Object.hasOwn(all ? personal : kinds, kind) ||
    typeof noticeKey !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/u.test(noticeKey)
  )
    throw Error('invalid_notice');
  if (
    typeof summary !== 'string' ||
    !summary.trim() ||
    summary.length > (full ? fullLimit : all ? replyLimit : 360)
  )
    throw Error('unsafe_output');
  const reason = full ? 'eligible' : category({ name: '主动通知', body: summary });
  if (full && !relay && /^\s*(?:\[(?:拾事|微信待办|Dot)\]|【(?:拾事|微信待办)】|(?:拾事|微信待办)\s)/iu.test(summary))
    throw Error('unsafe_output');
  if (
    !full &&
    (reason === 'robot' ||
      /(?:^|\n)\s*\/|(?:^|\W)ev_[a-f0-9]{32}|\[(?:拾事|微信待办)\]|(?:^|\n)\s*(?:已记录|到时提醒|待办建议|已完成)\s*·/iu.test(
        summary,
      ))
  )
    throw Error('unsafe_output');
  const shield = full
    ? /^(?:ChatGPT 私聊有新消息[，,]\s*)?请回(?:到)?\s*ChatGPT\s*查看[。.!！]?$/iu.test(
        summary.trim(),
      )
    : all && (kind === 'attention' || reason !== 'eligible' || requiresPrivateView(summary));
  if (!shield && reason !== 'eligible') throw Error('unsafe_output');
  const filtered = full && !shield ? filterFullText(summary) : null;
  const clean =
    filtered?.text ??
    (shield ? privateAlert : all ? summary.trim() : summary.trim().replace(/\s+/gu, ' '));
  const label = personal[shield ? 'attention' : kind];
  const chunks = all ? splitReply(clean) : [clean];
  const prefix = scope + home.digest('key:' + noticeKey).slice(0, 32) + ':';
  const origin = watchKey ? 'watch' : 'notify';
  const fingerprint = home
    .digest('summary:' + clean.normalize('NFKC').replace(/[\s\p{Cf}]/gu, ''))
    .slice(0, 32);
  return db.tx(() => {
    const prior =
      db.one(
        'SELECT status FROM outgoing WHERE (id GLOB ? AND created>?) OR (id GLOB ? AND created>?) ORDER BY created DESC LIMIT 1',
        prefix + '*',
        now - 86400000,
        scope + '*:' + fingerprint,
        all ? now : now - 600000,
      ) ??
      (relay && filtered
        ? matchRelayCopy(db, relay, prefix, origin, fingerprint, now)
        : filtered &&
          db.one(
            "SELECT status FROM outgoing WHERE id GLOB ? AND created>=? AND status IN ('queued','sending','submitted','accepted','uncertain') AND (instr(id, ':watch-') > 0) = ? ORDER BY created DESC LIMIT 1",
            scope + '*:' + fingerprint + ':*:full-*',
            now - 120000,
            watchKey ? 0 : 1,
          ));
    const needPing = !db.lastContext(c.pairedAt, now);
    if (prior)
      return {
        duplicate: true,
        status: prior.status,
        needsPing: prior.status === 'queued' && needPing,
      };
    const when = relay ? noticeTime(db, scope, now) : now;
    if (
      !relay &&
      db.one(
        'SELECT count(DISTINCT substr(id,1,?)) n FROM outgoing WHERE id GLOB ? AND created>?',
        scope.length + 32,
        scope + '*',
        now - 60000,
      ).n >= 10
    )
      throw Error('rate_limited');
    if (relay) logRelay(db, relay, prefix, origin, now, filtered ? fingerprint : null);
    for (const [i, chunk] of chunks.entries()) {
      const part = chunks.length === 1 ? '' : i + 1 + '/' + chunks.length;
      const id = prefix + fingerprint + (shield ? ':private' : part ? ':' + part : '');
      const text = 'Dot ' + label + (part ? ' ' + part : '') + ' · ' + chunk;
      if (filtered) {
        const base =
          prefix +
          fingerprint +
          ':' +
          (i + 1) +
          '-' +
          chunks.length +
          (watchKey ? ':watch-' + watchKey : '');
        db.queue(base + ':full-' + proof(home, base, text), text, when, now);
      } else {
        db.queue(id, text, when, now);
      }
    }
    return {
      duplicate: false,
      status: 'queued',
      ...(when > now ? { scheduledAt: new Date(when).toISOString() } : {}),
      needsPing: needPing,
      ...(all ? { protected: shield, parts: chunks.length } : {}),
      ...(filtered ? { redacted: filtered.redacted } : {}),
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
