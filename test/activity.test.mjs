import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  configureNotices,
  configureWatch,
  watchConfig,
  queueNotice,
  noticeState,
} from '../src/notices.mjs';
import { DotActivity } from '../src/activity.mjs';
import { Weixin } from '../src/ilink.mjs';
import { isolated, paired } from './helpers.mjs';

const start = Date.now();
const alias = '小灯';
const pin = '12.34.56';
const view = (ids = [1, 2], incoming = [2], session = '12.88') => ({
  state: 'visible',
  ids,
  incoming,
  session,
  pin,
  unread: 0,
});
const badge = (unread, key = pin) => ({ state: 'badge', pin: key, unread });
const response = view([1, 2, 3, 4], [2, 4]);

function setup(t, scan) {
  const { db, home } = isolated(t);
  const credentials = paired(home);
  configureNotices(home, 'all');
  configureWatch(home, alias);
  const watch = new DotActivity(db, scan);
  const frame = (seconds, data = response) => watch.observe(data, start + seconds * 1000);
  return { db, home, credentials, watch, frame };
}
test('the default helper is metadata only and the opt-in reader is limited to an anchored reply', () => {
  const code = readFileSync(new URL('../native/DotActivity.swift', import.meta.url), 'utf8');
  assert.doesNotMatch(
    code,
    /"AXValue"|"AXSelectedText"|AXUIElementPerformAction|AXUIElementSetAttributeValue|CGEvent|NSAppleScript|NSWorkspace|\.activate\(|\bProcess\(/,
  );
  for (const gate of [
    'AXDocumentArticle',
    '"self"',
    '"AXTitle") == alias',
    '"dot 控件"',
    'AXTextMarkerRangeForUIElement',
    'buttons[0]',
    'screen_locked',
    'AXLandmarkNavigation',
    '["--new-reply"]',
    'request.session == sessionID',
    'incoming.contains(request.id)',
    'ids.firstIndex(of: request.anchor)',
    'index > anchor',
    'CFEqual(verifiedList, list)',
    'message-bubble',
  ])
    assert.ok(code.includes(gate), gate);
  const main = code.slice(code.indexOf('private func run()'));
  assert.equal(main.split('replyBody(').length, 2);
  assert.ok(main.indexOf('["--new-reply"]') < main.indexOf('replyBody('));
  assert.ok(main.indexOf('!css(row, "self")') < main.indexOf('replyBody('));
  assert.ok(main.indexOf('string(row, "AXTitle") == alias') < main.indexOf('replyBody('));
});

test('local watch is separately authorized, per pairing, and never active in updates-only mode', async (t) => {
  const { db, home } = isolated(t);
  const c = paired(home);
  const a = new DotActivity(db, async () => assert.fail('must not scan'));
  for (const opt of [false, true]) {
    configureNotices(home, opt);
    assert.throws(() => configureWatch(home, alias), /enable_private_sync/);
    await a.poll();
  }
  configureNotices(home, 'all');
  await a.poll();
  for (const bad of ['', 'Dot 2', '密码', 'a'.repeat(22), null])
    assert.throws(() => configureWatch(home, bad), /invalid_local/);
  configureWatch(home, alias);
  assert.equal(watchConfig(home).alias, alias);
  home.save('ilink', { ...c, pairedAt: c.pairedAt + 1 });
  assert.equal(watchConfig(home), null);
  await a.poll();
  configureNotices(home, 'all');
  assert.equal(watchConfig(home), null);
  assert.equal(a.status().enabled, false);
});
test('baseline, own messages, rearrangements, transient rows, scrollback and stale samples stay silent', (t) => {
  const { db, watch, frame } = setup(t);
  frame(0, view());
  frame(4, view([1, 2, 3]));
  frame(8, view([1, 2, 3]));
  frame(12);
  frame(16, { state: 'screen_locked' });
  frame(20);
  frame(24, view([5, 6], [5, 6]));
  frame(28, view([6, 5], [6, 5]));
  frame(32, view([6, 5, 4], [6, 5, 4]));
  frame(36, view([5, 4], [5, 4]));
  frame(40, { state: 'not_at_end' });
  frame(44, response);
  frame(48, view([1, 2, 3, 4, 5], [4, 5], '33.77'));
  frame(64, view([1, 2, 3, 4, 5, 6], [4, 5, 6], '33.77'));
  frame(68, { state: 'ambiguous' });
  frame(72, { ...view(), incoming: [999] });
  frame(76, view());
  frame(110);
  assert.equal(watch.status().detected, 0);
  assert.equal(noticeState(db, start + 111000).total, 0);
});

test('two stable sightings, one grace interval, no body, no tasks and no duplicate', (t) => {
  const { db, watch, frame } = setup(t);
  frame(0, view());
  frame(4);
  frame(8);
  frame(24);
  assert.equal(db.claim(start + 24000), undefined);
  frame(28);
  frame(32);
  frame(40);
  frame(80);
  const item = db.claim(start + 81000);
  assert.equal(item.text, 'Dot 提示 · 小灯有新消息，请回 ChatGPT 查看。');
  assert.equal(db.claim(start + 82000), undefined);
  assert.equal(watch.status().alerts, 1);
  assert.equal(noticeState(db, start + 82000).fallback, 1);
  assert.equal(db.report().events, 0);
  assert.equal(db.report().activeTasks, 0);
  assert.doesNotMatch(JSON.stringify(watch.status()), /小灯|12\.88|12\.34\.56/);
});
test('sidebar badge is trusted only for the same verified button, never the first unread count', (t) => {
  const { watch, frame } = setup(t);
  frame(0, badge(3));
  frame(4, badge(4));
  frame(8, badge(4));
  assert.equal(watch.status().state, 'open_private_once');
  frame(12, view());
  frame(16, badge(2, '55.33.11'));
  frame(20, badge(6));
  frame(24, badge(6));
  assert.equal(watch.status().detected, 0);
  frame(28, badge(7));
  frame(32, badge(7));
  frame(36, badge(0));
  frame(52, badge(0));
  assert.equal(watch.status().alerts, 1);
});
test('a primary call before or after the visible row covers one update even for multiple chunks', (t) => {
  const { db, watch, frame } = setup(t);
  const notify = (key, s) =>
    queueNotice(
      db,
      { kind: 'reply', noticeKey: key, summary: '模拟句子。'.repeat(500) },
      start + s * 1000,
    );
  frame(0, view());
  notify('first', 2);
  frame(4);
  frame(8);
  const f = view([2, 3, 4, 5], [2, 4, 5]);
  frame(12, f);
  frame(16, f);
  notify('second', 20);
  frame(24, f);
  frame(40, f);
  assert.equal(watch.status().covered, 2);
  assert.equal(watch.status().alerts, 0);
  const g = view([3, 4, 5, 6, 7], [4, 5, 6, 7]);
  frame(44, g);
  frame(48, g);
  frame(68, g);
  assert.equal(watch.status().alerts, 1);
  assert.equal(noticeState(db, start + 69000).total, 3);
});
test('disabling the watcher cancels unsent alerts without cancelling primary messages', async (t) => {
  const { db, home, frame } = setup(t);
  frame(-50, view());
  frame(-46);
  frame(-42);
  frame(-20);
  configureWatch(home, false);
  const bot = new Weixin(home, db, async () => assert.fail('revoked push'));
  db.addOwner('id', '连接', 'context');
  await bot.flush();
  assert.equal(db.report().out.cancelled, 1);
  assert.equal(
    queueNotice(db, { kind: 'reply', noticeKey: 'normal', summary: '读书会见。' }).status,
    'queued',
  );
});
test('revoking consent while an accessibility check is pending discards its result', async (t) => {
  let checks = 0;
  const { home, watch } = setup(t, async (name) => {
    assert.equal(name, alias);
    checks++;
    configureWatch(home, false);
    return response;
  });
  await Promise.all([watch.poll(), watch.poll()]);
  await watch.poll();
  assert.equal(checks, 1);
  assert.deepEqual(watch.status(), { enabled: false });
});
