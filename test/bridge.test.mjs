import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mcp } from '../src/mcp.mjs';
import { Pairing, Weixin } from '../src/ilink.mjs';
import { Events } from '../src/events.mjs';
import { Observer } from '../src/observer.mjs';
import { isolated, subscription, paired, incoming, preview, row, frame, now } from './helpers.mjs';

async function local(t) {
  const { db, home } = isolated(t);
  const callbacks = [];
  const events = new Events(db, async (_url, _h, body) => {
    const payload = JSON.parse(body);
    if (payload.type === 'verification')
      return { status: 200, data: JSON.stringify({ challenge: payload.challenge }) };
    callbacks.push(payload);
    return { status: 200 };
  });
  const mcp = new Mcp({ db, events, status: () => db.report() });
  const url = await mcp.open();
  t.after(() => mcp.close());
  const headers = { 'Content-Type': 'application/json', 'X-Assistant-Local': mcp.token };
  const request = (data, extra = {}) =>
    fetch(url, { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(data) });
  const rpc = async (method, params = {}) =>
    (await request({ jsonrpc: '2.0', method, id: 7, params })).json();
  const tool = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;
  return { db, home, events, mcp, callbacks, url, headers, request, rpc, tool };
}
test('HTTP rejects untrusted browsers, invalid authorization, bad content and oversized requests', async (t) => {
  const { request, url, mcp, headers } = await local(t);
  assert.equal(mcp.server.address().address, '127.0.0.1');
  const data = { jsonrpc: '2.0', id: 1, method: 'ping' };
  for (const extra of [
    { 'X-Assistant-Local': '' },
    { 'X-Assistant-Local': 'invalid' },
    { Origin: 'https://example.org' },
  ])
    assert.equal((await request(data, extra)).status, 403);
  assert.equal((await request(data, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await request('x'.repeat(99000))).status, 413);
  assert.equal((await fetch(url, { headers })).status, 405);
  assert.equal((await fetch(url + '/other', { headers })).status, 404);
  assert.equal((await request([])).status, 400);
  assert.equal((await request({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
});
test('legacy and modern discovery, status and event schemas', async (t) => {
  const { rpc, tool } = await local(t);
  const init = (await rpc('initialize', { protocolVersion: '2025-03-26' })).result;
  assert.equal(init.protocolVersion, '2025-03-26');
  assert.deepEqual(init.capabilities, { tools: {}, events: {} });
  assert.equal((await rpc('server/discover')).result.resultType, 'complete');
  const list = (
    await rpc('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } })
  ).result;
  assert.equal(list.resultType, 'complete');
  assert.equal(list.tools.length, 5);
  assert.equal(list.tools.filter((x) => !x.annotations.readOnlyHint).length, 1);
  assert.equal((await rpc('events/list')).result.events[0].name, 'wechat.received');
  assert.equal((await tool('wechat_status', {})).structuredContent.events, 0);
  assert.equal((await rpc('unrecognized')).error.code, -32601);
});
test('unknown params, extra recipients and owner actions on preview are blocked', async (t) => {
  const { db, rpc, tool } = await local(t);
  const id = preview(db);
  for (const args of [
    { id, action: 'task', title: '交稿', recipient: 'someone' },
    { id: 'bad', action: 'skip' },
    { id, action: 'send' },
    { id, action: 'task', title: 'A'.repeat(200) },
  ]) {
    assert.equal(
      (await rpc('tools/call', { name: 'wechat_decide', arguments: args })).error.code,
      -32602,
    );
  }
  assert.equal((await tool('wechat_tasks', { id })).isError, true);
  assert.equal((await tool('wechat_decide', { id, action: 'reply', reply: 'test' })).isError, true);
  assert.equal((await tool('wechat_decide', { id, action: 'skip' })).structuredContent.status, 'skip');
  assert.equal((await tool('wechat_event', { id })).structuredContent.preview, undefined);
  assert.equal(db.claim(), undefined);
});
test('simulated sidebar → signed event → local MCP → single recipient reminder → owner reply', async (t) => {
  const { db, home, rpc, events, callbacks, tool } = await local(t);
  const user = paired(home);
  const sent = [];
  const bot = new Weixin(home, db, async (path, p) => {
    assert.equal(path, 'sendmessage');
    sent.push(p.body.msg);
    return { ret: 0 };
  });
  const handshake = db.addOwner('initial', '测试握手', 'verified-self-context');
  db.decide({ id: handshake, action: 'reply', reply: '已连接。' });
  db.settle(db.claim().id, 'accepted');
  const observer = new Observer();
  const clock = Date.now();
  const date = new Date(clock);
  const stamp = date.getHours() + ':' + String(date.getMinutes()).padStart(2, '0');
  observer.observe(frame([row('演示', '早上好', stamp)], clock - 1000));
  const notes = observer.observe(
    frame([row('演示', '请准备会议白板', stamp, 1), row('机器人', '请处理', stamp)], clock),
  );
  assert.equal(notes.length, 1);
  db.addPreview(notes[0]);
  const params = subscription();
  assert.ok((await rpc('events/subscribe', params)).result.id);
  await events.flush();
  const id = callbacks[0].data.id;
  assert.equal((await tool('wechat_event', { id })).structuredContent.preview, '请准备会议白板');
  const action = { id, action: 'task', title: '准备会议白板', confidence: 'clear' };
  assert.equal((await tool('wechat_decide', action)).structuredContent.status, 'task');
  assert.equal((await tool('wechat_decide', action)).structuredContent.alreadyHandled, true);
  await bot.flush();
  await bot.flush();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to_user_id, user.owner);
  assert.equal(sent[0].context_token, 'verified-self-context');
  assert.match(sent[0].item_list[0].text_item.text, /准备会议白板/);
  bot.receive(incoming('45', '还剩几个任务？'));
  await events.flush();
  const owner = callbacks[1].data.id;
  assert.doesNotMatch(JSON.stringify(await tool('wechat_event', { id: owner })), /hidden-context/);
  assert.equal((await tool('wechat_tasks', { id: owner })).structuredContent.tasks.length, 1);
  await tool('wechat_decide', { id: owner, action: 'reply', reply: '有一项待办。' });
  await bot.flush();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].to_user_id, user.owner);
  assert.equal(sent[1].context_token, 'hidden-context');
  assert.equal(db.report().out.accepted, 3);
  assert.deepEqual((await rpc('events/unsubscribe', params)).result, {});
});
test('pairing rejects another existing connection or an untrusted relay', async (t) => {
  const { home } = isolated(t);
  const qr = { qrcode: 'one-time', qrcode_img_content: 'test' };
  for (const [status, expected] of [
    ['binded_redirect', 'already_bound'],
    ['expired', 'expired'],
    ['scaned_but_redirect', 'error'],
  ]) {
    const p = new Pairing(home, async (path) =>
      path.startsWith('get_bot') ? qr : { status, redirect_host: 'bad.test' },
    );
    await p.start();
    assert.equal(p.state, expected);
    assert.equal(home.read('ilink'), null);
    assert.equal(p.code, null);
  }
});
test('valid QR result is encrypted locally and cannot be overwritten by another scan', async (t) => {
  const { home } = isolated(t);
  const p = new Pairing(home, async (path) =>
    path.startsWith('get_bot')
      ? { qrcode: 'one-time', qrcode_img_content: 'test' }
      : {
          status: 'confirmed',
          ilink_bot_id: 'bot',
          ilink_user_id: 'self',
          bot_token: 'value',
          baseurl: 'https://ilinkai.weixin.qq.com',
        },
  );
  await p.start();
  assert.equal(p.state, 'paired');
  assert.equal(home.read('ilink').owner, 'self');
  await assert.rejects(p.start(), /already_started/);
});
test('group, owner impersonation, bot echo, missing context, old and duplicate messages are ignored', (t) => {
  const { home, db } = isolated(t);
  paired(home);
  const w = new Weixin(home, db);
  for (const changes of [
    { from_user_id: 'unknown' },
    { to_user_id: 'other' },
    { message_type: 2 },
    { group_id: 'group' },
    { context_token: '' },
    { delete_time_ms: 1 },
    { create_time_ms: now - 365 * 86400000 },
  ]) {
    w.receive({ ...incoming(), ...changes });
  }
  w.receive(incoming('a', '验证码是 123456'));
  w.receive(incoming('b', '[微信待办] 提醒'));
  w.receive(incoming('c', '[拾事] 提醒'));
  assert.equal(db.report().events, 0);
  w.receive(incoming());
  w.receive(incoming());
  assert.equal(db.report().events, 1);
  assert.equal(w.received, 1);
});
test('local /ping never needs a model, retry on uncertain transmission is suppressed', async (t) => {
  const { home, db } = isolated(t);
  paired(home);
  let requests = 0;
  const w = new Weixin(home, db, async () => {
    requests++;
    throw Error('timeout');
  });
  w.receive(incoming('77', '/ping'));
  assert.equal(db.nextDelivery(), undefined);
  await w.flush();
  await w.flush();
  assert.equal(requests, 1);
  assert.equal(db.report().out.uncertain, 1);
});
test('one API polling cursor and atomic receive survive interruption', async (t) => {
  const { home, db } = isolated(t);
  const c = paired(home);
  let entered;
  const first = new Promise((resolve) => {
    entered = resolve;
  });
  const w = new Weixin(home, db, async (path, p) => {
    assert.equal(path, 'getupdates');
    assert.equal(p.body.get_updates_buf, '');
    entered();
    return { ret: 0, get_updates_buf: 'next', msgs: [incoming()] };
  });
  const work = w.run();
  await first;
  await new Promise(setImmediate);
  w.stop();
  await work;
  assert.equal(db.get('cursor:' + home.digest(c.bot)), 'next');
  assert.equal(w.received, 1);
});

test('the real polling transaction can include /ping, deduplication and a cursor', async (t) => {
  const { home, db } = isolated(t);
  const c = paired(home);
  const command = incoming('local', '/ping');
  const sent = [];
  const bot = new Weixin(home, db, async (path, p) => {
    if (path === 'sendmessage') {
      sent.push(p.body.msg);
      return { ret: 0 };
    }
    return { ret: 0, get_updates_buf: 'committed', msgs: [command, command] };
  });
  const work = bot.run();
  await new Promise(setImmediate);
  assert.equal(bot.state, 'online');
  assert.equal(db.get('cursor:' + home.digest(c.bot)), 'committed');
  assert.equal(bot.hasContext(), true);
  await bot.flush();
  await bot.flush();
  bot.stop();
  await work;
  assert.equal(sent.length, 1);
  assert.equal(sent[0].context_token, 'hidden-context');
  assert.match(sent[0].item_list[0].text_item.text, /私聊连接正常/);
});
test('outbound events wait for a fresh context and do not inherit a previous pairing', async (t) => {
  const { home, db } = isolated(t);
  const c = paired(home);
  const id = preview(db, 'new');
  db.decide({ id, action: 'task', confidence: 'clear', title: '核对材料' });
  db.addOwner('earlier', '查询待办', 'previous', c.pairedAt - 1);
  const sent = [];
  const bot = new Weixin(home, db, async (path, p) => {
    sent.push(p.body.msg);
    return { ret: 0 };
  });
  await bot.flush();
  assert.equal(sent.length, 0);
  bot.receive(incoming('one', '查询我的待办'));
  await bot.flush();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].context_token, 'hidden-context');
  assert.equal(db.lastContext(c.pairedAt, Date.now() + 86400001), null);
});

test('only private owner commands create, list and close local reminders without a model', async (t) => {
  const { home, db } = isolated(t);
  paired(home);
  const messages = [];
  const bot = new Weixin(home, db, async (_path, p) => {
    messages.push(p.body.msg.item_list[0].text_item.text);
    return { ret: 0 };
  });
  bot.receive({ ...incoming('0', '/remind 5 取书'), group_id: 'fake' });
  assert.equal(db.report().events, 0);
  bot.receive(incoming('1', '/remind 5 取书'));
  await bot.flush();
  assert.equal(db.report().activeTasks, 1);
  assert.equal(db.report().out.queued, 1);
  bot.receive(incoming('2', '/list'));
  await bot.flush();
  assert.match(messages[1], /取书/);
  bot.receive(incoming('3', '/done 取书'));
  await bot.flush();
  assert.equal(db.report().activeTasks, 0);
  assert.equal(db.report().out.cancelled, 1);
  assert.match(messages[2], /已完成/);
  assert.equal(db.pending().length, 0);
});

test('nonempty iLink JSON without an explicit status is a submission, never a fake receipt', async (t) => {
  const { home, db } = isolated(t);
  paired(home);
  const bot = new Weixin(home, db, async () => ({ message_id: 'fake-id' }));
  bot.receive(incoming('ping-with-no-status', '/ping'));
  await bot.flush();
  assert.equal(db.report().out.submitted, 1);
  assert.equal(db.report().macVisible, 0);
  assert.equal(db.report().unverified, 1);
  assert.equal(db.claim(), undefined);
});
test('exact bot echoes are observed locally and never produce another Dot event', (t) => {
  const { db } = isolated(t);
  db.queue('probe', '到时提醒 · 收好书包', now, now);
  db.claim(now);
  db.settle('probe', 'submitted');
  const obs = new Observer();
  const echo = (body, t) => db.observeEcho(body, t);
  obs.observe(frame([row('ClawBot', '早上好')]), echo);
  assert.equal(db.observeEcho('微信待办 到时提醒…', now), false);
  assert.equal(db.observeEcho('微信待办 到时提醒 · 收好书包', now + 130000), false);
  assert.deepEqual(
    obs.observe(frame([row('私聊', '[微信待办] 到时提醒 · 收好书包')], now + 1000), echo),
    [],
  );
  assert.equal(db.report().macVisible, 0);
  assert.deepEqual(
    obs.observe(frame([row('ClawBot', '微信待办 到时提醒 · 收好书包')], now + 2000), echo),
    [],
  );
  assert.equal(db.report().macVisible, 1);
  assert.equal(db.report().unverified, 0);
  assert.equal(db.report().out.submitted, 1);
  assert.equal(db.report().events, 0);
});
test('old and new reminder labels match only one send of the right kind', (t) => {
  const { db } = isolated(t);
  for (const label of ['拾事', '微信待办']) {
    const message = label + '测试场景';
    for (const id of ['chat:' + label, 'notice:' + label]) {
      db.queue(id, message, now, now);
      db.claim(now);
      db.settle(id, 'submitted');
    }
    assert.equal(db.observeEcho(message, now), false);
    assert.equal(db.observeEcho('[' + label + '] 本机查询 · 1/2 · ' + message, now), true);
    assert.equal(db.observeEcho('[Dot] ' + message, now), false);
    assert.equal(db.observeEcho('【' + label + '】' + message, now), true);
    assert.equal(db.observeEcho('[拾事] ' + message, now), false);
  }
  assert.equal(db.report().macVisible, 4);
  assert.equal(db.report().events, 0);
});
test('a repeated identical notification cannot confirm the wrong send', (t) => {
  const { db } = isolated(t);
  for (const i of ['1', '2']) {
    db.queue(i, '重复内容', now, now);
    db.claim(now);
    db.settle(i, 'submitted');
  }
  assert.equal(db.observeEcho('[微信待办] 重复内容', now + 1000), false);
  assert.equal(db.report().macVisible, 0);
});
