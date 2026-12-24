import { randomBytes } from 'node:crypto';
import { category } from './privacy.mjs';

const day = 86400000;
export const inputLimit = 6000,
  replyLimit = 5600;
const maxTurns = 8,
  budget = 12000;
const nonce = () => randomBytes(16).toString('hex');
const pairing = (home, c) =>
  c?.owner && c.bot && Number.isSafeInteger(c.pairedAt)
    ? home.digest(JSON.stringify(['conversation', c.owner, c.bot, c.pairedAt]))
    : null;

export function configureChat(home, enabled) {
  const key = pairing(home, home.read('ilink'));
  if (enabled && !key) throw Error('owner_not_paired');
  if (enabled && chatScope(home)) return;
  home.save('conversation', enabled ? { key, nonce: nonce() } : { off: true });
}
export function chatScope(home, c = home.read('ilink')) {
  const opt = home.read('conversation');
  if (!opt?.key || !opt.nonce || opt.key !== pairing(home, c)) return null;
  return home.digest(opt.key + ':' + opt.nonce).slice(0, 24);
}
export function chatTopic(db, scope) {
  return scope ? scope + '.' + (db.get('chat-topic') || 'first') : null;
}
export function newTopic(db) {
  db.set('chat-topic', nonce());
}
export function chatState(db, now = Date.now()) {
  const scope = chatScope(db.home);
  if (!scope) return { enabled: false };
  const stats = db.one(
    "SELECT count(*) requests,count(CASE WHEN decision IS NULL THEN 1 END) pending,count(CASE WHEN decision='reply' THEN 1 END) replies FROM events WHERE kind='owner' AND chat GLOB ? AND t>?",
    scope + '.*',
    now - day,
  );
  return { enabled: true, ...stats };
}

// Keep just an index on existing encrypted records. No separate transcript.
export function conversationFor(db, id, now = Date.now()) {
  const current = db.one(
    "SELECT rowid,chat FROM events WHERE id=? AND kind='owner' AND decision IS NULL AND t>?",
    id,
    now - day,
  );
  if (!current?.chat) return {};
  const scope = chatScope(db.home);
  if (!scope || !current.chat.startsWith(scope + '.')) throw Error('chat_disabled');
  const history = [];
  const rows = db.all(
    "SELECT id,t,data FROM events WHERE kind='owner' AND chat=? AND rowid<? AND t>? AND decision='reply' ORDER BY rowid DESC LIMIT ?",
    current.chat,
    current.rowid,
    now - day,
    maxTurns,
  );
  let remaining = budget;
  for (const ev of rows) {
    const replies = db.all(
      'SELECT id,body,status,seen FROM outgoing WHERE id GLOB ? ORDER BY rowid',
      'chat:' + scope + ':' + ev.id + ':*',
    );
    if (
      !replies.length ||
      replies.some((r) => r.seen == null && !['accepted', 'submitted'].includes(r.status))
    )
      continue;
    const previous = db.home.unpack('evt:' + ev.id, ev.data);
    if (previous.projects) continue;
    const user = previous.request;
    const assistant = replies.map((r) => db.home.unpack('out:' + r.id, r.body).text).join('');
    if (![user, assistant].every((body) => category({ name: '本人私聊', body }) === 'eligible'))
      continue;
    remaining -= user.length + assistant.length;
    if (remaining < 0) break;
    history.unshift({ user, assistant });
  }
  return { mode: 'conversation', history };
}

// Keep a grapheme intact and prefer nearby paragraphs or punctuation over hard breaks.
export function splitReply(text) {
  const chunks = [];
  const width = 1300;
  const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
  let start = 0,
    good = 0;
  for (const { index, segment } of segmenter.segment(text)) {
    if (segment.length > width) throw Error('unsafe_output');
    if (index + segment.length - start > width) {
      const cut = good > start && index - good < 240 ? good : index;
      chunks.push(text.slice(start, cut));
      start = cut;
      if (index + segment.length - start > width) {
        chunks.push(text.slice(start, index));
        start = index;
      }
    }
    if (/[\n。！？.!?]/u.test(segment)) good = index + segment.length;
  }
  if (start < text.length) chunks.push(text.slice(start));
  return chunks;
}

export function queueChatReply(db, id, topic, reply, context, now) {
  const scope = chatScope(db.home);
  if (!scope || !topic.startsWith(scope + '.')) throw Error('chat_disabled');
  if (
    typeof reply !== 'string' ||
    reply.length > replyLimit ||
    category({ name: '本人私聊', body: reply }) !== 'eligible'
  )
    throw Error('unsafe_output');
  const parts = splitReply(reply.trim());
  for (const [i, text] of parts.entries()) {
    db.queue(
      'chat:' + scope + ':' + id + ':' + (i + 1) + '-' + parts.length,
      text,
      now,
      now,
      null,
      context,
    );
  }
}
