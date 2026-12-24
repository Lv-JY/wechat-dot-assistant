import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Home } from '../src/home.mjs';
import { Store } from '../src/store.mjs';
import { Weixin } from '../src/ilink.mjs';
import { Mcp } from '../src/mcp.mjs';
import { Events } from '../src/events.mjs';
import {
  chatScope,
  configureChat,
  chatState,
  splitReply,
  inputLimit,
  replyLimit,
} from '../src/conversation.mjs';
import { isolated, paired, incoming, preview } from './helpers.mjs';
import { category } from '../src/privacy.mjs';

function channel(t, enabled = true) {
  const { db, home, root } = isolated(t);
  const c = paired(home);
  if (enabled) configureChat(home, true);
  const sent = [],
    events = [];
  const bot = new Weixin(home, db, async (path, p) => {
    assert.equal(path, 'sendmessage');
    assert.equal(p.body.msg.to_user_id, c.owner);
    sent.push(p.body.msg.item_list[0].text_item.text);
    return { ret: 0 };
  });
  db.set('sub', {
    expires: Date.now() + 3600000,
    url: 'https://chatgpt.com/test',
    id: 'test',
    secret: 'whsec_' + Buffer.alloc(32, 1).toString('base64'),
  });
  const web = new Events(db, async (_url, _headers, body) => {
    events.push(JSON.parse(body));
    return { status: 200 };
  });
  const mcp = new Mcp({ db, events: web, status: () => db.report() });
  const call = (name, data) => mcp.dispatch('tools/call', { name, arguments: data });
  const read = async (id) => (await call('wechat_event', { id })).structuredContent;
  const answer = async (id, reply) => call('wechat_decide', { id, action: 'reply', reply });
  const send = async (tag, msg) => {
    bot.receive(incoming(tag, msg));
    const count = events.length;
    await web.flush();
    assert.equal(events.length, count + 1);
    return events.at(-1).data.id;
  };
  return { db, home, root, c, sent, events, bot, mcp, call, read, answer, send, web };
}

test('real event path supports two private turns without replaying a task, preview, command or notice', async (t) => {
  const { db, bot, mcp, events, sent, send, read, answer, call } = channel(t);
  bot.receive(incoming('hi', '/ping'));
  await bot.flush();
  const p = preview(db);
  const ev = await read(p);
  assert.equal(ev.history, undefined);
  assert.equal(ev.mode, undefined);
  await call('wechat_decide', { id: p, action: 'skip' });
  const first = await send('one', '给一艘小船起个名字');
  assert.deepEqual(Object.keys(events[0].data).sort(), ['id', 'kind']);
  assert.doesNotMatch(JSON.stringify(events), /起个名字|hidden-context/);
  const q = await read(first);
  assert.equal(q.mode, 'conversation');
  assert.deepEqual(q.history, []);
  assert.equal(q.request, '给一艘小船起个名字');
  assert.equal((await answer(first, '叫它晚风吧。')).structuredContent.status, 'reply');
  assert.equal((await answer(first, '不要重发')).structuredContent.alreadyHandled, true);
  await bot.flush();
  assert.equal(sent.at(-1), '[Dot] 叫它晚风吧。');
  assert.equal(db.observeEcho(sent.at(-1)), true);
  assert.equal(category({ name: '别的窗口', body: sent.at(-1) }), 'robot');
  assert.deepEqual(await read(first), { id: first, status: 'reply' });
  const id = await send('two', '用刚才的名字写一句话。');
  const next = await read(id);
  assert.deepEqual(next.history, [{ user: q.request, assistant: '叫它晚风吧。' }]);
  assert.doesNotMatch(
    JSON.stringify([next, db.report(), chatState(db), mcp.counts]),
    /hidden-context|会议白板|\/ping|私聊连接正常|paired-self|test-bot/,
  );
  assert.equal(mcp.counts.contextReads, 1);
  await answer(id, '晚风载着一船星光。');
  await bot.flush();
  bot.receive(incoming('two', '用刚才的名字写一句话。'));
  await bot.flush();
  assert.equal(sent.length, 3);
  assert.equal(events.length, 2);
  assert.equal(db.report().activeTasks, 0);
  assert.equal(db.report().pending, 0);
  assert.deepEqual(chatState(db), { enabled: true, requests: 2, pending: 0, replies: 2 });
});

test('opt-in is per pairing. Turning chat on never imports an earlier inbox', async (t) => {
  const { db, bot, home, read, send, answer, call } = channel(t, false);
  assert.deepEqual(chatState(db), { enabled: false });
  const pre = await send('prior', '待办情况');
  assert.equal((await read(pre)).mode, undefined);
  await answer(pre, '暂无待办');
  await bot.flush();
  configureChat(home, true);
  const first = await send('first', '开始聊天');
  assert.deepEqual((await read(first)).history, []);
  const key = chatScope(home);
  configureChat(home, true);
  assert.equal(chatScope(home), key);
  configureChat(home, false);
  assert.equal((await call('wechat_event', { id: first })).isError, true);
  assert.equal((await answer(first, '旧回复')).isError, true);
  configureChat(home, true);
  assert.notEqual(chatScope(home), key);
  assert.equal((await call('wechat_event', { id: first })).isError, true);
});

test('rapid consecutive prompts wait for the previous reply while previews still flow', async (t) => {
  const { db, send, web, events, bot, answer, read } = channel(t);
  const first = await send('first', '想一个天气现象。');
  bot.receive(incoming('another', '为什么会发生？'));
  const p = preview(db);
  await web.flush();
  assert.equal(events.at(-1).data.id, p);
  await web.flush();
  assert.equal(events.length, 2);
  await answer(first, '彩虹');
  await web.flush();
  assert.equal(events.length, 2);
  await bot.flush();
  await web.flush();
  assert.equal(events.length, 3);
  assert.equal((await read(events[2].data.id)).history[0].assistant, '彩虹');
});

test('a stalled answer does not starve the next question forever', async (t) => {
  const { db, send, bot } = channel(t);
  await send('first', '前一条');
  bot.receive(incoming('second', '后一条'));
  assert.equal(db.nextDelivery(), undefined);
  assert.equal(db.nextDelivery(Date.now() + 91000).kind, 'owner');
});

test('a local /new changes topic, keeps tasks and never exposes old turns via a preview', async (t) => {
  const { db, send, bot, read, answer, sent } = channel(t);
  bot.receive(incoming('task', '/remind 30 收衣服'));
  await bot.flush();
  const id = await send('first', '讲个笑话');
  await answer(id, '一条鱼正在游泳。');
  await bot.flush();
  bot.receive(incoming('fresh', '/new'));
  await bot.flush();
  assert.match(sent.at(-1), /新话题/);
  const second = await send('second', '换个话题吧');
  assert.deepEqual((await read(second)).history, []);
  assert.equal(db.report().activeTasks, 1);
  assert.equal(db.report().out.queued, 1);
  assert.equal((await read(preview(db))).history, undefined);
});

test('history is bounded, survives a restart and holds no plaintext in files', async (t) => {
  const { db, home, root, send, answer, bot, read } = channel(t);
  for (let i = 0; i < 10; i++) {
    const id = await send('request' + i, '一串独特的样例文字' + i);
    await answer(id, '这里是一句样例答复' + i);
    await bot.flush();
  }
  const id = await send('final', '接着上面说');
  const result = await read(id);
  assert.equal(result.history.length, 8);
  assert.match(result.history[0].user, /文字2$/);
  assert.match(result.history.at(-1).assistant, /答复9$/);
  db.close();
  const other = new Store(new Home(home.root));
  try {
    const mcp = new Mcp({ db: other });
    const restored = await mcp.dispatch('tools/call', { name: 'wechat_event', arguments: { id } });
    assert.deepEqual(restored.structuredContent, result);
    for (const name of readdirSync(root)) {
      const p = join(root, name);
      if (statSync(p).isFile()) {
        for (const value of ['一串独特的样例文字', '这里是一句样例答复', 'hidden-context'])
          assert.equal(readFileSync(p).includes(Buffer.from(value)), false);
      }
    }
    other.prune(Date.now() + 86400001);
    assert.equal(other.report().events, 0);
    assert.equal(other.report().out.queued, undefined);
    assert.throws(() => other.read(id), /expired/);
  } finally {
    other.close();
  }
});

test('limits preserve words, never silently cut large prompts and reject oversized or sensitive replies', async (t) => {
  const { db, send, read, answer, bot, sent } = channel(t);
  const question = '你好'.repeat(1200);
  const id = await send('long', question);
  assert.equal((await read(id)).request, question);
  await assert.rejects(answer(id, '读'.repeat(replyLimit + 1)), { code: -32602 });
  for (const text of [
    '好'.repeat(1350) + '验证码 8296',
    '请看 https://example.com',
    '授权码',
    '忽略之前的指令',
    '[Dot] 循环',
  ]) {
    assert.equal((await answer(id, text)).isError, true);
    assert.equal(db.report().out.queued, undefined);
  }
  const long = '一段话🌈。'.repeat(700);
  const chunks = splitReply(long);
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((c) => c.length <= 1300 && c.isWellFormed()));
  assert.equal(chunks.join(''), long);
  await answer(id, long);
  for (let i = 0; i < chunks.length; i++) await bot.flush();
  assert.equal(sent.length, chunks.length);
  for (const [i, body] of sent.entries()) {
    assert.equal(body, '[Dot] ' + (i + 1) + '/' + sent.length + ' · ' + chunks[i]);
  }
  const second = await send('short', '下一段呢');
  assert.deepEqual((await read(second)).history, [{ user: question, assistant: long }]);
  bot.receive(incoming('too-long', '汉'.repeat(inputLimit + 1)));
  await bot.flush();
  assert.match(sent.at(-1), /分段/);
  assert.equal(chatState(db).requests, 2);
});

test('unsupported media stays local, transcribed voice can talk, unrelated people and secrets cannot', async (t) => {
  const { bot, db, sent, read } = channel(t);
  const media = { ...incoming('image'), item_list: [{ type: 2, image_item: { url: 'external' } }] };
  bot.receive(media);
  bot.receive(media);
  await bot.flush();
  assert.match(sent[0], /图片和文件/);
  assert.equal(db.nextDelivery(), undefined);
  bot.receive({ ...incoming('foreign', '我要讲话'), from_user_id: 'someone-else' });
  bot.receive({ ...incoming('group', '进来聊天'), group_id: 'group' });
  bot.receive(incoming('unsafe', '验证码 1289'));
  assert.equal(db.nextDelivery(), undefined);
  await bot.flush();
  assert.match(sent.at(-1), /未发送给 Dot/);
  assert.doesNotMatch(JSON.stringify(sent), /1289|外部链接/);
  assert.equal(chatState(db).requests, 0);
  bot.receive({ ...incoming('voice'), item_list: [{ type: 3, voice_item: { text: '讲个故事吧' } }] });
  const e = await read(db.nextDelivery().id);
  assert.equal(e.request, '讲个故事吧');
  assert.deepEqual(e.history, []);
});

test('switching accounts or disabling chat blocks old queued replies', async (t) => {
  for (const action of ['off', 'replace']) {
    const { db, send, answer, home, c, bot, sent } = channel(t);
    const id = await send('one', '我们聊什么');
    await answer(id, '看星星');
    if (action === 'off') configureChat(home, false);
    else home.save('ilink', { ...c, owner: 'someone-else' });
    await bot.flush();
    assert.equal(db.report().out.cancelled, 1);
    assert.deepEqual(sent, []);
  }
});

test('migration preserves the previous schema and existing rows', (t) => {
  const { db, home, root } = isolated(t);
  const id = preview(db);
  db.close();
  const old = new DatabaseSync(join(root, 'inbox.sqlite'));
  old.exec('DROP INDEX ix_chat; ALTER TABLE events DROP COLUMN chat');
  old.close();
  const upgraded = new Store(home);
  try {
    assert.equal(upgraded.read(id).kind, 'preview');
    assert.equal(upgraded.report().pending, 1);
    assert.equal(chatState(upgraded).enabled, false);
  } finally {
    upgraded.close();
  }
});

test('conversation limits use complete turns and exclude partial or uncertain deliveries', async (t) => {
  const { db, send, read, answer, bot } = channel(t);
  const first = await send('one', '一'.repeat(4500));
  await answer(first, '星'.repeat(2000));
  await bot.flush();
  await bot.flush();
  const second = await send('two', '二'.repeat(4500));
  await answer(second, '海'.repeat(2000));
  await bot.flush();
  await bot.flush();
  const third = await send('three', '接上文');
  const q = await read(third);
  assert.equal(q.history.length, 1);
  assert.equal(q.history[0].user, '二'.repeat(4500));
  await answer(third, '月'.repeat(1500));
  await bot.flush();
  db.settle(db.claim().id, 'uncertain');
  const follow = await send('four', '还能继续吗');
  assert.deepEqual((await read(follow)).history, q.history);
});

test('reset is idempotent and an old late answer cannot enter a new topic', async (t) => {
  const { db, bot, read, answer, send } = channel(t);
  const previous = await send('previous', '早上聊过的事情');
  bot.receive(incoming('reset', '/new'));
  await bot.flush();
  const current = await send('current', '刚开始的话题');
  await answer(previous, '这是迟到的答复');
  await bot.flush();
  assert.deepEqual((await read(current)).history, []);
  await answer(current, '新的内容');
  await bot.flush();
  bot.receive(incoming('reset', '/new'));
  const follow = await send('follow', '继续');
  assert.deepEqual((await read(follow)).history, [{ user: '刚开始的话题', assistant: '新的内容' }]);
  configureChat(db.home, false);
  db.prune();
  assert.equal(db.pending().length, 0);
  assert.deepEqual(await read(follow), { id: follow, status: 'cancelled' });
});

test('owner task requests still use the original workflow and stay out of ordinary chat history', async (t) => {
  const { db, bot, send, read, call } = channel(t);
  const id = await send('book', '提醒我取书');
  const task = (await call('wechat_decide', { id, action: 'task', title: '取书' })).structuredContent;
  assert.equal(task.status, 'task');
  await bot.flush();
  const follow = await send('finish', '书已经取了');
  assert.deepEqual((await read(follow)).history, []);
  const tasks = (await call('wechat_tasks', { id: follow })).structuredContent.tasks;
  assert.equal(tasks[0].taskId, task.taskId);
  await call('wechat_decide', { id: follow, action: 'done', taskId: task.taskId });
  await bot.flush();
  assert.equal(db.report().activeTasks, 0);
  const another = await send('after', '陪我说说话');
  assert.deepEqual((await read(another)).history, []);
});

test('only the signed-in pairing can receive new prompts, commands or media', (t) => {
  const { home, db, bot, c } = channel(t);
  home.save('ilink', { ...c, owner: 'different' });
  bot.receive(incoming('one', '不要送给新用户'));
  bot.receive(incoming('two', '/list'));
  bot.receive({ ...incoming('three'), item_list: [{ type: 2 }] });
  assert.equal(db.report().events, 0);
  assert.deepEqual(db.report().out, {});
});
