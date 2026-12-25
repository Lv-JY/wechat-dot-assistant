import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isolated, paired, incoming, preview } from './helpers.mjs';
import { configureRelay, relayKey } from '../src/channel.mjs';
import { relayState } from '../src/relay.mjs';
import {
  configureNotices,
  configureWatch,
  watchConfig,
  queueActivityText,
  queueNotice,
} from '../src/notices.mjs';
import { configureChat, configurePersonal } from '../src/conversation.mjs';
import { configureProjects } from '../src/projects.mjs';
import { fullLimit } from '../src/full-text.mjs';
import { Mcp } from '../src/mcp.mjs';
import { Store } from '../src/store.mjs';
import { Weixin } from '../src/ilink.mjs';
import { DotActivity } from '../src/activity.mjs';
import { Events } from '../src/events.mjs';

function setup(t) {
  const env = isolated(t);
  const { db, home } = env;
  const c = paired(home);
  const sent = [],
    hooks = [];
  let scans = 0;
  db.set('sub', {
    id: 'test',
    expires: Date.now() + 3600000,
    url: 'https://chatgpt.com/test',
    secret: 'whsec_' + Buffer.alloc(32, 1).toString('base64'),
  });
  configureChat(home, true);
  configurePersonal(home, true);
  configureProjects(home, true);
  configureNotices(home, 'full');
  configureWatch(home, '小灯', true);
  configureRelay(home, true);
  const bot = new Weixin(
    home,
    db,
    async (path, p) => {
      assert.equal(path, 'sendmessage');
      assert.equal(p.body.msg.to_user_id, 'paired-self');
      sent.push(p.body.msg.item_list[0].text_item.text);
      return { ret: 0 };
    },
    () => ({ relay: relayState(db) }),
    () => {
      scans++;
      return { state: 'visible', names: ['山海', '白鹭'] };
    },
  );
  const events = new Events(db, async (url, headers, body) => {
    hooks.push(JSON.parse(body));
    return { status: 200 };
  });
  const mcp = new Mcp({ db, status: () => db.report() });
  const ask = (text, key = 'item-' + Math.random(), extra = {}) => {
    bot.receive({ ...incoming(key, text), ...extra });
    return db.one("SELECT id FROM events WHERE kind='owner' ORDER BY rowid DESC LIMIT 1")?.id;
  };
  const call = async (name, args) =>
    (await mcp.dispatch('tools/call', { name, arguments: args })).structuredContent;
  const read = (id) => call('wechat_event', { id });
  const answer = (id, reply = '好') => call('wechat_decide', { id, reply, action: 'reply' });
  return { ...env, bot, c, sent, hooks, events, ask, read, answer, mcp, scans: () => scans };
}

test('private relay is a local opt-in, bound to this pairing and both enabled directions', (t) => {
  const { home } = isolated(t);
  paired(home);
  assert.equal(relayKey(home), null);
  for (const enable of [
    () => configureChat(home, true),
    () => configurePersonal(home, true),
    () => configureNotices(home, 'full'),
  ]) {
    assert.throws(() => configureRelay(home, true), /enable_personal/);
    enable();
    assert.equal(relayKey(home), null);
  }
  configureRelay(home, true);
  const first = relayKey(home);
  assert.ok(first);
  configureRelay(home, true);
  assert.equal(relayKey(home), first);
  configureRelay(home, false);
  configureRelay(home, true);
  assert.notEqual(relayKey(home), first);
  configureNotices(home, 'all');
  configureNotices(home, 'full');
  assert.equal(relayKey(home), null);
});

test('ClawBot messages reach the original subscription without a task keyword and return in order', async (t) => {
  const { ask, bot, read, answer, db, sent, hooks, events, scans, home } = setup(t);
  const msg = '周六寄出的草稿\n\n会费 128.50 元，编号 20261225，资料 https://example.org/book';
  const first = ask(msg, '1');
  ask(msg, '1');
  const next = ask('这封信写得更轻松些', '2');
  assert.equal(scans(), 0);
  assert.equal(relayState(db).waiting, 2);
  await events.flush();
  await events.flush();
  assert.equal(hooks.length, 1);
  assert.deepEqual(hooks[0].data, { id: first, kind: 'owner' });
  assert.equal(relayState(db).awaitingRead, 1);
  const event = await read(first);
  assert.equal(event.mode, 'conversation');
  assert.equal(event.channel, 'private_relay');
  assert.equal(event.request, msg);
  assert.deepEqual(event.history, []);
  assert.ok(!JSON.stringify(event).includes(relayKey(home)));
  assert.ok(!JSON.stringify(event).includes('hidden-context'));
  assert.equal(relayState(db).awaitingReply, 1);
  const draft = '收件人 reader@example.org\n\n周六见。\n金额 128.50 元，https://example.org/book';
  await answer(first, draft);
  await bot.flush();
  await events.flush();
  assert.equal(hooks[1].data.id, next);
  assert.deepEqual((await read(next)).history, [{ user: msg, assistant: draft }]);
  await answer(next);
  await bot.flush();
  assert.deepEqual(sent, ['[Dot] ' + draft, '[Dot] 好']);
  const stats = relayState(db);
  for (const field of ['received', 'delivered', 'opened', 'answered', 'parts', 'submitted'])
    assert.equal(stats[field], 2, field);
  assert.equal(db.report().activeTasks, 0);
  assert.doesNotMatch(JSON.stringify([stats, hooks, db.report()]), /会费|reader@|example\.org/);
});

test('raw credentials never reach the queue, stable transcript, webhook or status', async (t) => {
  const { root, db, home, ask, read, answer, bot, sent, events, hooks } = setup(t);
  const raw =
    '邮件草稿\npassword: FictionRelayValue\n验证码 751929。\nhttps://example.org/login?token=testOnly\n总价 38.50 元。';
  const id = ask(raw);
  await events.flush();
  const event = await read(id);
  assert.equal(event.format.redacted, true);
  assert.match(event.request, /邮件草稿/);
  assert.match(event.request, /38\.50/);
  await answer(id, raw);
  await bot.flush();
  const history = (await read(ask('下一步呢？'))).history;
  const decrypted = db
    .all('SELECT id,data FROM events')
    .map((r) => home.unpack('evt:' + r.id, r.data));
  const out = db.all('SELECT id,body FROM outgoing').map((r) => home.unpack('out:' + r.id, r.body));
  assert.doesNotMatch(
    JSON.stringify([event, sent, hooks, history, decrypted, out]),
    /FictionRelayValue|751929|testOnly/,
  );
  for (const file of readdirSync(root).filter((n) => n.startsWith('inbox.'))) {
    const raw = readFileSync(join(root, file));
    assert.ok(!raw.includes('邮件草稿') && !raw.includes('FictionRelayValue'));
  }
});

test('voice, missing media and quoted text are transparent and cannot operate Codex', async (t) => {
  const { ask, read, answer, db, scans } = setup(t);
  const q = 'Codex 在做什么？';
  const item = async (items, key) => {
    const id = ask('', key, { item_list: items });
    const e = await read(id);
    assert.equal(e.channel, 'private_relay');
    assert.equal(e.codexProjects, undefined);
    assert.doesNotMatch(JSON.stringify(e), /secret-attachment|other-speaker|example\.internal/);
    if (e.format.replyOnly) {
      assert.throws(() => db.decide({ id, action: 'task', title: '不应执行' }), /reply_required/);
      assert.throws(() => db.list(id), /owner_request_required/);
    }
    await answer(id);
    return e;
  };
  assert.equal((await item([{ type: 3, voice_item: { text: q } }], 'voice')).request, q);
  const caption = await item(
    [
      { type: 1, text_item: { text: '这张图呢？' } },
      { type: 2, image_item: { aes_key: 'secret-attachment' } },
    ],
    'image',
  );
  assert.equal(caption.request, '这张图呢？');
  assert.deepEqual(caption.format.omitted, ['图片']);
  const onlyFile = await item(
    [{ type: 4, file_item: { file_name: 'secret-attachment', url: 'https://example.internal' } }],
    'file',
  );
  assert.equal(onlyFile.format.type, 'unreadable');
  const reply = await item(
    [{ type: 1, text_item: { text: q }, ref_msg: { title: 'other-speaker' } }],
    'quote',
  );
  assert.deepEqual(reply.format.omitted, ['被引用的原文']);
  assert.equal((await item([{ type: 3, voice_item: {} }], 'empty')).format.type, 'unreadable');
  assert.equal(
    (await item([{ type: 3, voice_item: { text: '/remind 10 准备' } }], 'slash')).request,
    '/remind 10 准备',
  );
  assert.equal(scans(), 0);
  assert.equal(db.report().activeTasks, 0);
});

test('a long request and answer preserve newlines and graphemes without dropping tail segments', async (t) => {
  const { ask, read, answer, mcp, bot, db, sent } = setup(t);
  const sample = '明天一起读书 📖 \n\n'.repeat(1350);
  const request = ask(sample);
  assert.equal((await read(request)).request, sample.trim());
  const schema = (await mcp.dispatch('tools/list', {})).tools.find(
    (t) => t.name === 'wechat_decide',
  );
  assert.equal(schema.inputSchema.properties.reply.maxLength, fullLimit);
  assert.equal((await answer(request, sample)).status, 'reply');
  assert.equal((await answer(request, sample)).alreadyHandled, true);
  const count = relayState(db).parts;
  assert.ok(count > 10);
  for (let i = 0; i < count; i++) await bot.flush();
  assert.equal(sent.map((s) => s.replace(/^\[Dot\] \d+\/\d+ · /u, '')).join(''), sample.trim());
  assert.ok(sent.every((s) => s.length <= 1400 && !s.includes('\uFFFD')));
  const more = await read(ask('甲'.repeat(fullLimit + 1)));
  assert.equal(more.format.tooLong, true);
  assert.equal(more.format.replyOnly, true);
});

test('the paired sender is the only source, previews cannot enter personal chat or issue a reply', async (t) => {
  const { bot, read, db, scans, ask } = setup(t);
  for (const extra of [
    { message_type: 2 },
    { from_user_id: 'stranger' },
    { to_user_id: 'another' },
    { group_id: 'group' },
  ])
    bot.receive({ ...incoming('id', 'Codex 在做什么'), ...extra });
  assert.equal(db.report().events, 0);
  const id = preview(db);
  const e = await read(id);
  assert.equal(e.kind, 'preview');
  assert.equal(e.channel, undefined);
  assert.throws(() => db.decide({ id, action: 'reply', reply: '内容' }), /untrusted_preview/);
  ask('/list');
  assert.equal(db.report().out.queued, 1);
  assert.equal(relayState(db).received, 0);
  assert.equal(scans(), 0);
});

test('a failing optional lookup cannot roll back the iLink cursor or duplicate the query', async (t) => {
  const { bot, db, read, scans } = setup(t);
  const m = incoming('item', 'Codex 项目进展如何？');
  const fn = db.tx(() => {
    const after = bot.receive(m, true);
    db.set('simulated-cursor', 1);
    return after;
  });
  const id = db.pending()[0].id;
  assert.equal(scans(), 0);
  assert.equal(db.get('simulated-cursor'), 1);
  db.attachProjects = () => {
    throw Error('mock unavailable');
  };
  fn();
  bot.receive(m);
  assert.equal(db.report().events, 1);
  assert.equal(bot.enrichmentErrors, 1);
  assert.equal((await read(id)).request, 'Codex 项目进展如何？');
});

test('the relay keeps both actual project text and the preceding list for scoped follow-ups', async (t) => {
  const { ask, read, answer, bot, scans, sent, db } = setup(t);
  const before = ask('/codex');
  assert.deepEqual((await read(before)).codexProjects.active, ['山海', '白鹭']);
  await answer(before, '山海和白鹭还在工作。');
  await bot.flush();
  const follow = ask('第二个有什么结果？');
  assert.deepEqual((await read(follow)).codexProjects.active, ['白鹭']);
  await answer(follow, '白鹭目前仍在运行。');
  await bot.flush();
  assert.deepEqual(sent, ['[Dot] 山海和白鹭还在工作。', '[Dot] 白鹭目前仍在运行。']);
  assert.equal(scans(), 2);
  const plain = await read(ask('帮我列五个春天的词'));
  assert.equal(plain.codexProjects, undefined);
  assert.equal(plain.history.length, 0);
  assert.equal(relayState(db).answered, 2);
});

test('independent repeats survive while retries and two sources match one-to-one, even after restart', (t) => {
  for (const first of ['watch', 'notify']) {
    const { home, db } = setup(t);
    const at = Date.now(),
      key = watchConfig(home).key;
    let store = db;
    const post = (source, i, offset) =>
      source === 'notify'
        ? queueNotice(store, { kind: 'reply', noticeKey: 'key' + i, summary: '好' }, at + offset)
        : queueActivityText(store, key, '好', at + offset, ['12.34', i]);
    const second = first === 'watch' ? 'notify' : 'watch';
    assert.equal(post(first, 1, 0).duplicate, false);
    assert.equal(post(first, 1, 10).duplicate, true);
    assert.equal(post(second, 1, 20).duplicate, true);
    assert.equal(post(first, 2, 30).duplicate, false);
    store.close();
    store = new Store(home);
    t.after(() => store.close());
    assert.equal(post(second, 1, 50).duplicate, true);
    assert.equal(post(second, 2, 60).duplicate, true);
    assert.equal(post(second, 3, 70).duplicate, false);
    assert.equal(post(first, 3, 130000).duplicate, false);
    assert.equal(store.report().out.queued, 4);
    assert.equal(relayState(store, at + 131000).matchedCopies, 2);
    assert.equal(relayState(store, at + 131000).parts, 4);
  }
});

test('one adjacent notification cannot suppress a different message detected in the same private window', async (t) => {
  const { home, db, bot, sent } = setup(t);
  const start = Date.now();
  db.addOwner('context', '连接', 'test-only');
  const bodies = new Map([
    [2, '第一条'],
    [3, '第二条'],
  ]);
  let frame = { state: 'visible', session: '14.81', ids: [1], incoming: [] },
    now = start;
  const watch = new DotActivity(
    db,
    async (alias, request) => {
      assert.equal(alias, '小灯');
      return {
        ...frame,
        ...(request ? { reply: { id: request.id, body: bodies.get(request.id) } } : {}),
      };
    },
    () => now,
  );
  await watch.poll();
  queueNotice(db, { kind: 'reply', noticeKey: 'first', summary: '第一条' }, start);
  frame = { ...frame, ids: [1, 2, 3], incoming: [2, 3] };
  for (let i = 1; i <= 12; i++) {
    now = start + i * 4000;
    await watch.poll();
  }
  const state = relayState(db, now);
  assert.equal(state.primaryCopies, 1);
  assert.equal(state.fallbackCopies, 1);
  assert.equal(state.matchedCopies, 1);
  assert.equal(watch.status().covered, 1);
  assert.equal(watch.status().waiting, 0);
  assert.equal(
    queueNotice(db, { kind: 'reply', noticeKey: 'second', summary: '第二条' }, now).duplicate,
    true,
  );
  assert.equal(watchConfig(home).text, true);
  // Test clock is ahead. Bring the synthetic entries due without waiting.
  db.run('UPDATE outgoing SET at=?', Date.now());
  for (let i = 0; i < 3; i++) await bot.flush();
  assert.equal(sent.length, 2);
  assert.match(sent[0], /第一条/);
  assert.match(sent[1], /第二条/);
});

test('permission withdrawal, pairing, or a new topic invalidate pending questions, sends and history', async (t) => {
  for (const change of ['disabled', 'personal', 'pair', 'new', 'notices']) {
    const { db, ask, home, c, read, answer, bot, sent } = setup(t);
    const before = ask('旧消息');
    await answer(before, '旧回复');
    const id = ask('未读消息');
    if (change === 'disabled') configureRelay(home, false);
    if (change === 'personal') configurePersonal(home, false);
    if (change === 'pair') home.save('ilink', { ...c, pairedAt: c.pairedAt + 1 });
    if (change === 'new') ask('/new');
    if (change === 'notices') configureNotices(home, 'all');
    assert.ok(!(await read(id))?.request, change);
    assert.ok(!db.nextDelivery(), change);
    await bot.flush();
    assert.ok(!sent.length, change);
    assert.equal(db.report().out.cancelled, 1, change);
    db.prune();
    assert.equal(
      db.one('SELECT decision FROM events WHERE id=?', id).decision,
      'cancelled',
      change,
    );
    if (change === 'disabled') {
      configureRelay(home, true);
      const e = await read(ask('新消息'));
      assert.deepEqual(e.history, []);
    }
  }
});

test('turning the relay off keeps the original channel, real reminder, existing subscription and standard safety gates', async (t) => {
  const { db, home, ask, read, bot, sent } = setup(t);
  const sub = db.get('sub'),
    watch = watchConfig(home),
    pair = home.read('ilink');
  ask('/remind 30 领取图书');
  const queued = db.one("SELECT id,at FROM outgoing WHERE id GLOB 'due:*'");
  assert.ok(queued);
  await bot.flush();
  configureRelay(home, false);
  assert.deepEqual(relayState(db), { enabled: false });
  assert.equal((await read(ask('明天天气如何'))).mode, 'conversation');
  assert.equal(db.report().activeTasks, 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(db.one("SELECT id,at FROM outgoing WHERE id GLOB 'due:*'"), queued);
  assert.deepEqual(db.get('sub'), sub);
  assert.deepEqual(watchConfig(home), watch);
  assert.deepEqual(home.read('ilink'), pair);
});

test('a follow-up can use the latest submitted Dot message without trusting an arbitrary quote', async (t) => {
  const { ask, bot, db, read } = setup(t);
  db.addOwner('link', '连接', 'paired');
  queueNotice(db, {
    noticeKey: 'n1',
    kind: 'question',
    summary: '周六可选一、看展，二、读书。\n验证码 726191。',
  });
  await bot.flush();
  queueNotice(db, { noticeKey: 'n2', kind: 'reply', summary: '还未发送的文案' });
  const id = ask('选第二个');
  const e = await read(id);
  assert.equal(e.recentDot.length, 1);
  assert.match(e.recentDot[0].text, /看展，二、读书/);
  assert.doesNotMatch(JSON.stringify(e), /726191|还未发送|测试密钥/);
  assert.equal((await read(ask('下一个问题'))).recentDot, undefined);
  await bot.flush();
  queueNotice(db, { noticeKey: 'n3', kind: 'reply', summary: '前一个话题' });
  await bot.flush();
  ask('/new');
  assert.equal((await read(ask('新话题'))).recentDot, undefined);
});

test('a project timeout supplies one local reading but leaves the original Dot free to answer', async (t) => {
  const { ask, db, home, bot, sent, read, answer } = setup(t);
  const initial = ask('/codex');
  const { t: at } = db.one('SELECT t FROM events WHERE id=?', initial);
  db.delivery({ id: initial }, 'ok', at);
  db.projectReplies.tick(at + 110000);
  db.projectReplies.tick(at + 130000);
  assert.equal(db.report().out.queued, 1);
  assert.equal(db.read(initial).status, 'pending');
  db.run('UPDATE outgoing SET at=?', Date.now());
  await bot.flush();
  assert.match(sent[0], /本机查询.*仍在等待/);
  assert.match(sent[0], /山海/);
  const follow = ask('第一个怎么样了？');
  assert.deepEqual((await read(follow)).codexProjects.active, ['山海']);
  await answer(initial, '刚刚核对了山海和白鹭两个项目。');
  await bot.flush();
  assert.equal(sent[1], '[Dot] 刚刚核对了山海和白鹭两个项目。');
  assert.equal(db.report().out.queued, undefined);
  assert.ok(relayKey(home));
});

test('a project clarification preserves the actual assistant text and identifies the Mac addition', async (t) => {
  const { ask, read, answer, bot, sent } = setup(t);
  const id = ask('Codex 现在有什么任务在跑？');
  assert.ok((await read(id)).codexProjects);
  await answer(id, '你更想看哪一个？');
  await bot.flush();
  assert.match(sent[0], /^\[Dot\] 你更想看哪一个？\n\n【本机核实】\n/u);
  assert.match(sent[0], /白鹭/u);
});

test('notification bursts are scheduled in order, with retries and parts keeping the original slot', (t) => {
  const { db, home } = setup(t);
  const start = Date.now();
  const put = (key, summary) =>
    queueNotice(db, { kind: 'progress', noticeKey: 'batch-' + key, summary }, start);
  for (let i = 1; i <= 10; i++) assert.equal(put(i, '项目进度 ' + i).scheduledAt, undefined);
  const long = '一段进度。'.repeat(700);
  const later = put(11, long);
  assert.equal(Date.parse(later.scheduledAt), start + 60000);
  assert.equal(later.parts, 3);
  assert.equal(put(11, long).duplicate, true);
  assert.equal(put(12, '[Dot] 这是一段引用。').scheduledAt, later.scheduledAt);
  assert.equal(db.all('SELECT at FROM outgoing WHERE at>?', start).length, 4);
  assert.equal(relayState(db).primaryCopies, 12);
  for (let i = 0; i < 10; i++) {
    const item = db.claim(start);
    assert.ok(item);
    db.settle(item.id, 'submitted');
  }
  assert.equal(db.claim(start + 59999), undefined);
  assert.match(db.claim(start + 60000).text, /1\/3/);
  const key = watchConfig(home).key;
  assert.equal(queueActivityText(db, key, long, start + 30000).duplicate, true);
});

test('a repeated private reading remains single across a restart and the late answer is still allowed', async (t) => {
  const { db, home, ask } = setup(t);
  const id = ask('/codex');
  const { t: at } = db.one('SELECT t FROM events WHERE id=?', id);
  db.projectReplies.tick(at + 50000);
  db.close();
  const reopened = new Store(home);
  try {
    reopened.projectReplies.tick(at + 60000);
    assert.equal(reopened.report().out.queued, 1);
    assert.equal(reopened.read(id).status, 'pending');
    reopened.decide({ id, action: 'reply', reply: '山海和白鹭的任务仍在处理中。' });
    assert.equal(reopened.report().out.queued, 2);
  } finally {
    reopened.close();
  }
});
