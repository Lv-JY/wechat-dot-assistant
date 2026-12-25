// The private relay never consumes the WeChat sidebar. Callers verify the
// sender, recipient and pairing before passing a single owner message here.
import { relayKey } from './channel.mjs';
import { filterFullText, fullLimit } from './full-text.mjs';

const day = 86400000;

// The original per-minute notice limit now governs scheduled delivery in
// relay mode. Keep a bounded backlog for bursts, and count a long copy once.
export function noticeTime(db, scope, now) {
  const last = db.all(
    "SELECT MAX(at) AS planned FROM outgoing WHERE id GLOB ? AND at>? AND status NOT IN ('cancelled','rejected') GROUP BY substr(id,1,?) ORDER BY planned DESC LIMIT 10",
    scope + '*',
    now - 60000,
    scope.length + 32,
  );
  const when = Math.max(
    now,
    last[0]?.planned || 0,
    last.length === 10 ? last[9].planned + 60000 : 0,
  );
  if (when - now > 15 * 60000) throw Error('rate_limited');
  return when;
}
const media = new Map([
  [2, '图片'],
  [3, '未转写的语音'],
  [4, '文件'],
  [5, '视频'],
]);
const ref = (x) => !!(x?.ref_msg || x?.quote || x?.forward_msg || x?.refer_msg);
const paragraph = (value) => (typeof value === 'string' && value.trim() ? value : '');

export function relayEnvelope(message) {
  const parts = [];
  const missing = new Set();
  let voice = false,
    quoted = ref(message),
    tooLong = false;
  for (const item of message.item_list) {
    const text =
      item?.type === 1
        ? paragraph(item.text_item?.text)
        : item?.type === 3
          ? paragraph(item.voice_item?.text)
          : '';
    quoted ||= ref(item) || ref(item?.text_item) || ref(item?.voice_item);
    if (!text) missing.add(media.get(item?.type) ?? '未支持的消息');
    else {
      if (item.type === 3) voice = true;
      parts.push(text);
    }
  }
  if (!message.item_list.length) missing.add('空消息');
  const raw = parts.join('\n').trim();
  let filtered;
  if (raw && raw.length <= fullLimit) {
    try {
      filtered = filterFullText(raw);
    } catch {
      missing.add('无法解析的文字');
    }
  } else if (raw) {
    // Never split unfiltered secrets across independent model calls.
    tooLong = true;
    missing.add('超过长度限制的文字');
  }
  if (quoted) missing.add('被引用的原文');
  return {
    request: filtered?.text || '【这条微信没有可读的正文】',
    format: {
      type: !filtered ? 'unreadable' : voice ? 'transcript' : 'text',
      redacted: !!filtered?.redacted,
      ...(missing.size ? { omitted: [...missing] } : {}),
      ...(tooLong ? { tooLong: true } : {}),
      ...(quoted || missing.size || !filtered ? { replyOnly: true } : {}),
    },
  };
}

// This table is an index, never a second transcript. Event and batch IDs
// are already scoped opaque identifiers. Only keyed equality tags are stored.
export function initRelay(db) {
  db.db.exec(`CREATE TABLE IF NOT EXISTS relay_log (
    ref TEXT PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL, created INTEGER NOT NULL,
    opened INTEGER, signature TEXT, linked TEXT, topic TEXT);
    CREATE INDEX IF NOT EXISTS ix_relay_scope ON relay_log(scope,kind,created);
    CREATE INDEX IF NOT EXISTS ix_relay_match ON relay_log(scope,signature,created);`);
}

export function logRelay(db, scope, ref, kind, now, signature = null, linked = null) {
  const topic = db.home.digest(JSON.stringify([scope, db.get('chat-topic') || 'first']));
  db.run(
    'INSERT OR IGNORE INTO relay_log(ref,scope,kind,created,signature,linked,topic) VALUES(?,?,?,?,?,?,?)',
    ref,
    scope,
    kind,
    now,
    signature,
    linked,
    topic,
  );
}

export function openedRelay(db, id, now = Date.now()) {
  db.run("UPDATE relay_log SET opened=? WHERE ref=? AND kind='owner' AND opened IS NULL", now, id);
}

// If the next owner turn is "the second option", give the same Dot the
// recent, already submitted message it wrote. Do not read the quoted WeChat
// object, older conversations, ordinary previews or another Dot's window.
export function recentDotContext(db, id, verify) {
  const scope = relayKey(db.home);
  if (!scope) return [];
  const rows = db.all(
    `SELECT r.ref,r.created,current.created AS asked FROM relay_log r JOIN relay_log current
    ON r.scope=current.scope AND r.topic=current.topic
    WHERE current.ref=? AND current.scope=? AND current.kind='owner'
      AND r.kind IN ('notify','watch') AND r.signature IS NOT NULL
      AND r.rowid<current.rowid AND r.created BETWEEN current.created-1800000 AND current.created
      AND r.rowid>COALESCE((SELECT MAX(p.rowid) FROM relay_log p
        WHERE p.kind='owner' AND p.scope=current.scope AND p.rowid<current.rowid),0)
    ORDER BY r.rowid DESC LIMIT 3`,
    id,
    scope,
  );
  const messages = [];
  let room = 4000;
  for (const row of rows) {
    const chunks = db.all(
      'SELECT id,body,status,attempted FROM outgoing WHERE id GLOB ? ORDER BY rowid',
      row.ref + '*',
    );
    if (
      !chunks.length ||
      chunks.some(
        (c) =>
          !['submitted', 'accepted'].includes(c.status) || !c.attempted || c.attempted > row.asked,
      )
    )
      continue;
    const strings = [];
    for (const chunk of chunks) {
      const { text } = db.home.unpack('out:' + chunk.id, chunk.body);
      if (!verify(db.home, chunk.id, text)) break;
      strings.push(text.replace(/^Dot [^·]+· /u, ''));
    }
    if (strings.length !== chunks.length) continue;
    const text = strings.join('');
    if (text.length > room) break;
    room -= text.length;
    messages.unshift({ at: new Date(row.created).toISOString(), text });
  }
  return messages;
}

// A main notification can cover exactly one stable accessibility observation.
// Same-source repetitions with different IDs are legitimate, even for "OK".
// Run within the caller's queue transaction, including the record of the alias
// so that a late retry cannot consume the next identical observation.
export function matchRelayCopy(db, scope, ref, kind, signature, now) {
  const prior = db.one(
    'SELECT linked FROM relay_log WHERE ref=? AND scope=? AND kind=?',
    ref,
    scope,
    'duplicate',
  );
  const status = (batch) =>
    db.one('SELECT status FROM outgoing WHERE id GLOB ? ORDER BY rowid LIMIT 1', batch + '*')
      ?.status;
  if (prior) return { status: status(prior.linked) || 'uncertain' };
  if (!signature) return;
  const opposite = kind === 'watch' ? 'notify' : 'watch';
  const match = db.one(
    `SELECT r.ref FROM relay_log r
     WHERE r.scope=? AND r.kind=? AND r.signature=? AND r.linked IS NULL
       AND r.created>=? AND r.created<=?
       AND EXISTS (SELECT 1 FROM outgoing o WHERE o.id GLOB r.ref||'*')
       AND NOT EXISTS (SELECT 1 FROM outgoing o WHERE o.id GLOB r.ref||'*' AND o.status IN ('cancelled','rejected'))
     ORDER BY r.created,r.rowid LIMIT 1`,
    scope,
    opposite,
    signature,
    now - 120000,
    now,
  );
  if (!match) return;
  db.run('UPDATE relay_log SET linked=? WHERE ref=?', ref, match.ref);
  logRelay(db, scope, ref, 'duplicate', now, null, match.ref);
  return { status: status(match.ref) };
}

export function relayState(db, now = Date.now()) {
  const scope = relayKey(db.home);
  if (!scope) return { enabled: false };
  const inbox = db.one(
    `SELECT count(*) received,
    count(e.delivered) delivered,count(r.opened) opened,
    count(CASE WHEN e.decision IN ('reply','task','done') THEN 1 END) answered,
    count(CASE WHEN e.decision IS NULL AND e.delivered IS NULL AND e.next IS NOT NULL THEN 1 END) waiting,
    count(CASE WHEN e.decision IS NULL AND e.delivered IS NULL AND e.next IS NULL THEN 1 END) stopped,
    count(CASE WHEN e.decision IS NULL AND e.delivered IS NOT NULL AND r.opened IS NULL THEN 1 END) awaitingRead,
    count(CASE WHEN e.decision IS NULL AND r.opened IS NOT NULL THEN 1 END) awaitingReply
    FROM relay_log r JOIN events e ON r.ref=e.id
    WHERE r.scope=? AND r.kind='owner' AND r.created>?`,
    scope,
    now - day,
  );
  const outbound = db.one(
    `SELECT
    count(CASE WHEN kind='notify' THEN 1 END) primaryCopies,
    count(CASE WHEN kind='watch' THEN 1 END) fallbackCopies,
    count(CASE WHEN kind='duplicate' THEN 1 END) matchedCopies
    FROM relay_log WHERE scope=? AND created>?`,
    scope,
    now - day,
  );
  const output = db.one(
    `SELECT count(*) parts,
    count(CASE WHEN o.status IN ('queued','sending') THEN 1 END) sending,
    count(CASE WHEN o.status IN ('accepted','submitted') THEN 1 END) submitted,
    count(CASE WHEN o.status IN ('uncertain','rejected') THEN 1 END) unconfirmed
    FROM relay_log r JOIN outgoing o ON o.id>=r.ref AND o.id<r.ref||'~'
    WHERE r.scope=? AND r.kind IN ('answer','notify','watch','support') AND r.created>?`,
    scope,
    now - day,
  );
  return { enabled: true, ...inbox, ...outbound, ...output };
}

export function pruneRelay(db, now, topic) {
  const scope = relayKey(db.home) || '';
  db.run(
    `UPDATE events SET decision='cancelled',next=NULL WHERE decision IS NULL
    AND id IN (SELECT ref FROM relay_log WHERE kind='owner' AND (scope<>? OR events.chat IS NOT ?))`,
    scope,
    topic,
  );
  db.run('DELETE FROM relay_log WHERE created<?', now - day);
}
