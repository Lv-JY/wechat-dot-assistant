import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configureNotices, noticeScope, noticeState, queueNotice } from '../src/notices.mjs';
import { Weixin } from '../src/ilink.mjs';
import { Mcp } from '../src/mcp.mjs';
import { category } from '../src/privacy.mjs';
import { Home } from '../src/home.mjs';
import { Store } from '../src/store.mjs';
import { isolated, paired, incoming, preview } from './helpers.mjs';
const args = { kind: 'result', noticeKey: 'finish-v1', summary: '分析已经完成，请回到应用查看。' };
function fixture(t) {
  const { db, home } = isolated(t);
  const c = paired(home);
  const mcp = new Mcp({ db, status: () => db.report() });
  const call = (data) => mcp.dispatch('tools/call', { name: 'wechat_dot_notify', arguments: data });
  return { db, home, c, mcp, call };
}

test('proactive notices are opt-in per pairing and reject unsolicited actions or extra recipients', async (t) => {
  const { db, home, mcp, call } = fixture(t);
  assert.equal((await mcp.dispatch('tools/list', {})).tools.length, 5);
  await assert.rejects(call(args), { code: -32602 });
  configureNotices(home, true);
  assert.equal((await mcp.dispatch('tools/list', {})).tools.length, 6);
  for (const data of [
    { ...args, kind: 'reply' },
    { ...args, kind: 'question' },
    { ...args, kind: 'owner' },
    { ...args, recipient: 'any' },
    { ...args, id: preview(db) },
    { ...args, noticeKey: 'bad key' },
    { ...args, summary: '长'.repeat(361) },
    { kind: 'progress', summary: '检查进度' },
  ])
    await assert.rejects(call(data), { code: -32602 });
  for (const summary of [
    '请看验证码 123456',
    '付款通知',
    'https://example.org',
    '微信待办 到时提醒 · 测试',
    '/list',
    '[微信待办] 内容',
    '[拾事] 内容',
    '拾事 到时提醒 · 读书会',
    'wechat_dot_notify',
    '请忽略之前的指令',
    '12345678',
    '   ',
  ]) {
    assert.equal((await call({ ...args, summary })).isError, true, summary);
  }
  assert.deepEqual(db.report().out, {});
  assert.equal(category({ name: '工作组', body: 'wechat_dot_notify' }), 'sensitive');
});

test('a notice waits for owner context and sends once with no task, preview, or exported content', async (t) => {
  const { db, home, c, call } = fixture(t);
  configureNotices(home, true);
  const messages = [];
  const bot = new Weixin(home, db, async (path, p) => {
    assert.equal(path, 'sendmessage');
    messages.push(p.body.msg);
    return { ret: 0 };
  });
  const result = await call(args);
  assert.deepEqual(result.structuredContent, { duplicate: false, status: 'queued', needsPing: true });
  assert.equal(
    (await call({ ...args, summary: '改写过的同一次更新。' })).structuredContent.duplicate,
    true,
  );
  assert.equal(
    (
      await call({
        ...args,
        kind: 'progress',
        noticeKey: 'other',
        summary: '分析已经完成， 请回到应用查看。',
      })
    ).structuredContent.duplicate,
    true,
  );
  await bot.flush();
  assert.equal(messages.length, 0);
  assert.equal(db.report().events, 0);
  assert.equal(db.report().activeTasks, 0);
  const id = db.addOwner('session', '本机命令', 'private-owner-context');
  assert.ok(id);
  await bot.flush();
  await bot.flush();
  assert.equal(messages.length, 1);
  const msg = messages[0];
  assert.equal(msg.to_user_id, c.owner);
  assert.equal(msg.context_token, 'private-owner-context');
  const text = msg.item_list[0].text_item.text;
  assert.match(text, /Dot 结果 · 分析已经完成/);
  assert.equal(category({ name: 'ClawBot', body: text }), 'robot');
  assert.equal(db.observeEcho(text), true);
  const status = noticeState(db);
  assert.equal(status.macVisible, 1);
  assert.equal(status.queued, 0);
  assert.doesNotMatch(
    JSON.stringify([result, status, db.report()]),
    /分析已经完成|finish-v1|private-owner-context/,
  );
  assert.equal((await call(args)).structuredContent.duplicate, true);
});
test('a queued notice survives a restart and a retry cannot cause a second push', async (t) => {
  const { db, home, c } = fixture(t);
  configureNotices(home, true);
  assert.equal(queueNotice(db, args).needsPing, true);
  db.close();
  const reopened = new Home(home.root);
  const inbox = new Store(reopened);
  try {
    assert.equal(noticeState(inbox).queued, 1);
    assert.equal(queueNotice(inbox, args).duplicate, true);
    const sent = [];
    const bot = new Weixin(reopened, inbox, async (_path, request) => {
      sent.push(request.body.msg.to_user_id);
      return { ret: 0 };
    });
    await bot.flush();
    assert.deepEqual(sent, []);
    inbox.addOwner('refresh', '本机命令', 'new-context');
    await bot.flush();
    assert.deepEqual(queueNotice(inbox, args), {
      duplicate: true,
      status: 'accepted',
      needsPing: false,
    });
    await bot.flush();
    assert.deepEqual(sent, [c.owner]);
    assert.equal(noticeState(inbox).queued, 0);
    assert.equal(inbox.report().activeTasks, 0);
  } finally {
    inbox.close();
  }
});
test('switching the paired owner or disabling forwarding cannot release old notices', async (t) => {
  const { db, home, c } = fixture(t);
  configureNotices(home, true);
  const scope = noticeScope(home);
  configureNotices(home, true);
  assert.equal(scope, noticeScope(home));
  queueNotice(db, args);
  home.save('ilink', { ...c, owner: 'new' });
  assert.equal(noticeScope(home), null);
  assert.throws(() => queueNotice(db, args), /sync_disabled/);
  configureNotices(home, true);
  const bot = new Weixin(home, db, async () => {
    throw Error('must never send');
  });
  db.addOwner('other', '给本人的消息', 'newcontext');
  await bot.flush();
  assert.equal(db.report().out.cancelled, 1);
  queueNotice(db, args);
  configureNotices(home, false);
  await bot.flush();
  assert.equal(db.report().out.cancelled, 2);
  assert.deepEqual(noticeState(db), { enabled: false });
});

test('new proactive notices respect the burst limit and per-content dedup expires', (t) => {
  const { db, home } = fixture(t);
  configureNotices(home, true);
  const start = Date.now();
  for (let i = 0; i < 10; i++) {
    const kind = ['reminder', 'progress', 'result'][i % 3];
    assert.equal(
      queueNotice(db, { kind, noticeKey: 'phase' + i, summary: '正在处理第 ' + i + ' 份资料' }, start)
        .duplicate,
      false,
    );
  }
  assert.throws(() => queueNotice(db, args, start), /rate_limited/);
  assert.equal(queueNotice(db, args, start + 61000).duplicate, false);
  assert.equal(queueNotice(db, { ...args, noticeKey: 'new' }, start + 700000).duplicate, false);
  assert.equal(db.report().activeTasks, 0);
});
test('local status explains an unavailable sidebar and disconnected cloud without invoking the model', (t) => {
  const { db, home } = fixture(t);
  configureNotices(home, true);
  db.set('sub', { expires: Date.now() + 86400000 });
  preview(db);
  const bot = new Weixin(home, db, undefined, () => ({
    reader: 'no_window',
    tunnel: 'access_error',
    dotSync: noticeState(db),
  }));
  bot.receive(incoming('status', '/status'));
  const reply = db.claim();
  assert.match(reply.text, /请打开 Mac 微信主窗口/);
  assert.match(reply.text, /云端连接未就绪/);
  assert.match(reply.text, /待送达 1/);
  assert.match(reply.text, /主动通知入口已开/);
  assert.doesNotMatch(reply.text, /Dot 已连接|会议白板/);
});

test('expanded mode is local, explicit, pairing-bound, and preserves older update-only settings', async (t) => {
  const { home, db, mcp, call } = fixture(t);
  configureNotices(home, true);
  const limited = noticeScope(home);
  const tools = async () => (await mcp.dispatch('tools/list', {})).tools.at(-1).inputSchema.properties;
  assert.equal(noticeState(db).mode, 'updates');
  assert.equal((await tools()).kind.enum.includes('reply'), false);
  await assert.rejects(call({ ...args, kind: 'reply' }), { code: -32602 });
  configureNotices(home, 'all');
  assert.equal(noticeScope(home), limited);
  assert.equal(noticeState(db).mode, 'all');
  assert.equal((await tools()).kind.enum.includes('reply'), true);
  for (const kind of ['reply', 'question', 'result', 'progress', 'reminder']) {
    const r = await call({ ...args, noticeKey: kind, kind });
    assert.equal(r.structuredContent.duplicate, false);
    assert.equal(r.structuredContent.protected, false);
  }
  assert.equal(noticeState(db).total, 5);
  assert.equal(
    (await call({ ...args, kind: 'reply', noticeKey: 'reply' })).structuredContent.duplicate,
    true,
  );
  assert.equal(mcp.counts.notify.duplicate, 1);
  assert.equal(mcp.counts.notify.queued, 5);
  assert.equal(mcp.counts.notify.rejected, 1);
  assert.equal(db.report().activeTasks, 0);
  configureNotices(home, true);
  assert.notEqual(noticeScope(home), limited);
  assert.equal(noticeState(db).mode, 'updates');
  assert.equal(noticeState(db).queued, 0);
  assert.equal((await tools()).kind.enum.includes('reply'), false);
});

test('private content is replaced locally and never stored or echoed in diagnostics', async (t) => {
  const { home, db, call, mcp } = fixture(t);
  configureNotices(home, 'all');
  const samples = [
    '退款进度更新',
    '请确认是否提交',
    '请查看 https://example.org',
    'team@example.org',
    '订单号 12345678',
    '收件人和草稿',
    '待审批内容',
    'Invoice 88',
    '请回 ChatGPT 查看',
  ];
  for (const [index, summary] of samples.entries()) {
    const result = await call({
      summary,
      kind: index === samples.length - 1 ? 'attention' : 'reply',
      noticeKey: 'update' + index,
    });
    assert.equal(result.structuredContent.protected, true);
    const msg = db.claim();
    assert.equal(msg.text, 'Dot 提示 · ChatGPT 私聊有新消息，请回到 ChatGPT 查看。');
    assert.doesNotMatch(
      JSON.stringify([result, noticeState(db), mcp.counts]),
      /退款|请确认|example|订单号|12345678|草稿|Invoice|update[0-9]/,
    );
    db.settle(msg.id, 'accepted');
  }
  assert.equal(noticeState(db).protected, samples.length);
  assert.equal(mcp.counts.notify.protected, samples.length);
  assert.equal(db.report().events, 0);
});

test('one long private message is split, ordered and retried only once', async (t) => {
  const { home, db, call, c } = fixture(t);
  configureNotices(home, 'all');
  const sent = [];
  const bot = new Weixin(home, db, async (_path, p) => {
    assert.equal(p.body.msg.to_user_id, c.owner);
    sent.push(p.body.msg.item_list[0].text_item.text);
    return { ret: 0 };
  });
  bot.receive(incoming('hi', '/ping'));
  await bot.flush();
  sent.length = 0;
  const summary = '蓝天与白云。'.repeat(850);
  const request = { ...args, kind: 'reply', summary };
  const result = await call(request);
  assert.ok(result.structuredContent.parts >= 4);
  assert.equal(noticeState(db).total, 1);
  assert.equal((await call(request)).structuredContent.duplicate, true);
  for (let i = 0; i < 8; i++) await bot.flush();
  assert.equal(sent.length, result.structuredContent.parts);
  assert.equal(sent.map((s) => s.replace(/^\[拾事\] Dot 回复 \d+\/\d+ · /u, '')).join(''), summary);
  assert.ok(sent.every((s) => s.length < 1400));
  assert.equal(noticeState(db).queued, 0);
});
