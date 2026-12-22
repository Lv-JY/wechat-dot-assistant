import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Home } from '../src/home.mjs';
import { Store } from '../src/store.mjs';
import { eventName } from '../src/events.mjs';

export function isolated(t) {
  const root = mkdtempSync(join(tmpdir(), 'wx-dot-test-'));
  const home = new Home(root);
  const db = new Store(home);
  t.after(() => {
    if (db.db.isOpen) db.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { db, home, root };
}
export const now = new Date(2026, 5, 12, 14, 50, 5).getTime();
export function row(name = '示例群', body = '明天开会', stamp = '14:50', unread = 0) {
  return {
    identifier: 'session_item_' + name,
    title: name + '\n' + (unread ? '[' + unread + '条] ' : '') + body + '\n' + stamp,
  };
}
export const frame = (rows, t = now, state = 'ok') => ({ state, sampledAt: t, rows });
export function preview(db, unique = 'fixture', t = Date.now()) {
  return db.addPreview({
    id: 'row',
    fp: unique,
    observedAt: t,
    stamp: '14:50',
    name: '示例群',
    text: '请准备会议白板',
    unread: 1,
    missed: 0,
    maybeCut: false,
  });
}
export function subscription(byte = 1) {
  return {
    name: eventName,
    arguments: {},
    delivery: {
      mode: 'webhook',
      url: 'https://chatgpt.com/test/event',
      secret: 'whsec_' + Buffer.alloc(32, byte).toString('base64'),
    },
    ttlMs: 3600000,
    cursor: null,
  };
}
export function paired(home) {
  const c = { owner: 'paired-self', bot: 'test-bot', token: 'only-test', pairedAt: Date.now() - 1000 };
  home.save('ilink', c);
  return c;
}
export function incoming(message_id = '42', text = '明天做什么？') {
  return {
    message_id,
    from_user_id: 'paired-self',
    to_user_id: 'test-bot',
    message_type: 1,
    context_token: 'hidden-context',
    item_list: [{ type: 1, text_item: { text } }],
  };
}
