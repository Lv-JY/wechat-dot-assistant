import { pairing, chatScope, personalKey, relayKey } from './channel.mjs';
export { chatScope, personalKey } from './channel.mjs';
import { randomBytes } from 'node:crypto';
import { category } from './privacy.mjs';
import { personalText } from './personal-text.mjs';
import { filterFullText, fullLimit } from './full-text.mjs';

const day = 86400000;
export const inputLimit = 6000,
  replyLimit = 5600;
const maxTurns = 8,
  budget = 12000;
const nonce = () => randomBytes(16).toString('hex');
export function configureChat(home, enabled) {
  const key = pairing(home, home.read('ilink'));
  if (enabled && !key) throw Error('owner_not_paired');
  if (enabled && chatScope(home)) return;
  home.save('conversation', enabled ? { key, nonce: nonce() } : { off: true });
}
export function configurePersonal(home, enabled) {
  const scope = chatScope(home);
  if (!scope) {
    if (enabled) throw Error('enable_chat_first');
    return;
  }
  if (Boolean(personalKey(home)) === enabled) return;
  const { key, nonce: chatNonce } = home.read('conversation');
  home.save('conversation', { key, nonce: chatNonce, ...(enabled ? { personal: nonce() } : {}) });
}
function personalProof(home, key, id, text) {
  return home.digest(JSON.stringify(['personal-chat', key, id, text]));
}
export function validPersonalReply(home, id, text, proof, c) {
  const key = personalKey(home, c);
  return Boolean(
    key &&
      key === personalKey(home) &&
      typeof text === 'string' &&
      text &&
      text.length <= 1300 &&
      /^chat:[a-f0-9]{24}:ev_[a-f0-9]{32}:\d+-\d+$/u.test(id) &&
      id.startsWith('chat:' + chatScope(home, c) + ':') &&
      proof === personalProof(home, key, id, text),
  );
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
    if (previous.projects || previous.format?.replyOnly) continue;
    if (previous.relay && previous.relay !== relayKey(db.home)) continue;
    if (previous.personal && previous.personal !== personalKey(db.home)) continue;
    const user = previous.request;
    const parts = replies.map((r) => ({ id: r.id, ...db.home.unpack('out:' + r.id, r.body) }));
    if (
      parts.some(
        (p) => p.personalProof && !validPersonalReply(db.home, p.id, p.text, p.personalProof),
      )
    )
      continue;
    const assistant = parts.map((p) => p.text).join('');
    if (!previous.personal && category({ name: '本人私聊', body: user }) !== 'eligible') continue;
    if (
      !parts.every((p) => p.personalProof) &&
      category({ name: '本人私聊', body: assistant }) !== 'eligible'
    )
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

export function queueChatReply(db, id, topic, reply, context, now, projectGuard, relay, extra) {
  const scope = chatScope(db.home);
  if (!scope || !topic.startsWith(scope + '.')) throw Error('chat_disabled');
  if (relay && (relay !== relayKey(db.home) || topic !== chatTopic(db, scope)))
    throw Error('chat_disabled');
  const limit = relay ? fullLimit : replyLimit;
  if (typeof reply !== 'string' || reply.length > limit) throw Error('unsafe_output');
  const key = personalKey(db.home);
  const cleaned = relay
    ? filterFullText(reply).text
    : key
      ? personalText(reply)
      : category({ name: '本人私聊', body: reply }) === 'eligible'
        ? reply.trim()
        : '';
  if (!cleaned || cleaned.length > limit) throw Error('unsafe_output');
  const parts = splitReply(
    extra && relay ? cleaned + '\n\n【本机核实】\n' + filterFullText(extra).text : cleaned,
  );
  const expanded =
    key &&
    (relay ||
      reply.trim() !== cleaned ||
      category({ name: '本人私聊', body: cleaned }) !== 'eligible' ||
      parts.some((body) => category({ name: '本人私聊', body }) !== 'eligible'));
  for (const [i, text] of parts.entries()) {
    const item = 'chat:' + scope + ':' + id + ':' + (i + 1) + '-' + parts.length;
    db.queue(
      item,
      text,
      now,
      now,
      null,
      context,
      projectGuard,
      expanded ? personalProof(db.home, key, item, text) : undefined,
      relay ? { key: relay, topic } : undefined,
    );
  }
}
