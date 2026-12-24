import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  configureNotices,
  configureWatch,
  noticeMode,
  noticeState,
  queueActivityText,
  queueNotice,
  watchConfig,
} from '../src/notices.mjs';
import { filterFullText, fullLimit } from '../src/full-text.mjs';
import { Mcp } from '../src/mcp.mjs';
import { Weixin } from '../src/ilink.mjs';
import { DotActivity } from '../src/activity.mjs';
import { category } from '../src/privacy.mjs';
import { isolated, paired } from './helpers.mjs';

const mail =
  '收件人：club@example.org\n主题：活动室预订\n场地费为 128.50 元，订单号 12345678。\n请确认是否发送以下邮件草稿。\nPlease check the invoice for USD 20.00.\nhttps://example.org/club?lang=en';
const alias = '小灯';
const time = Date.now();
function setup(t) {
  const env = isolated(t);
  const { home, db } = env;
  const owner = paired(home);
  const sent = [];
  const bot = new Weixin(home, db, async (path, req) => {
    assert.equal(path, 'sendmessage');
    const msg = req.body.msg;
    assert.equal(msg.to_user_id, owner.owner);
    assert.equal(msg.context_token, 'sample-context');
    sent.push(msg.item_list[0].text_item.text);
    return { ret: 0 };
  });
  const mcp = new Mcp({ db, status: () => db.report() });
  const call = (args = {}) =>
    mcp.dispatch('tools/call', {
      name: 'wechat_dot_notify',
      arguments: { kind: 'reply', noticeKey: 'one', summary: mail, ...args },
    });
  const context = () => db.addOwner('owner-session', '连接', 'sample-context');
  return { ...env, owner, bot, sent, mcp, call, context };
}

test('new mode is explicit, per pairing and independent from reading any text in the UI', async (t) => {
  const { home, owner, mcp, call } = setup(t);
  assert.equal(noticeMode(home), 'off');
  configureNotices(home, 'all');
  configureWatch(home, alias);
  assert.throws(() => configureWatch(home, alias, true), /enable_full_sync/);
  assert.equal((await call()).structuredContent.protected, true);
  configureNotices(home, 'full');
  assert.equal(watchConfig(home).text, false);
  const tool = (await mcp.dispatch('tools/list', {})).tools.at(-1);
  assert.equal(tool.name, 'wechat_dot_notify');
  assert.equal(tool.inputSchema.properties.summary.maxLength, fullLimit);
  assert.match(tool.description, /草稿/);
  await assert.rejects(call({ recipient: 'any' }), { code: -32602 });
  await assert.rejects(call({ source: 'other' }), { code: -32602 });
  await assert.rejects(call({ summary: 'a'.repeat(fullLimit + 1) }), { code: -32602 });
  configureWatch(home, alias, true);
  assert.equal(watchConfig(home).text, true);
  home.save('ilink', { ...owner, pairedAt: owner.pairedAt + 1 });
  assert.equal(watchConfig(home), null);
  assert.equal(noticeMode(home), 'off');
});

test('drafts, billing amounts, addresses, approvals and public URLs reach the owner unchanged', async (t) => {
  const { db, home, call, sent, context, bot } = setup(t);
  configureNotices(home, 'full');
  const result = (await call({ kind: 'question' })).structuredContent;
  assert.deepEqual(result, {
    duplicate: false,
    status: 'queued',
    needsPing: true,
    protected: false,
    parts: 1,
    redacted: false,
  });
  await bot.flush();
  assert.equal(sent.length, 0);
  context();
  for (let i = 0; i < 3; i++) await bot.flush();
  assert.deepEqual(sent, ['[微信待办] Dot 追问 · ' + mail]);
  assert.equal((await call({ summary: '同一条重试' })).structuredContent.duplicate, true);
  assert.equal(noticeState(db).full, 1);
  assert.equal(db.report().activeTasks, 0);
  assert.ok(!JSON.stringify([result, db.report(), noticeState(db)]).includes('club@'));
  assert.equal(category({ name: '示例项目', body: mail }), 'sensitive');
  assert.throws(() => db.queue('due:other', mail, time, time), /unsafe_output/);
  assert.throws(() => db.queue('dot:invalid:full-other', mail, time, time), /unsafe_output/);
  assert.equal(await bot.send({ id: 'dot:invalid:full-other', text: mail }), 'rejected');
  const record = db.one("SELECT id FROM outgoing WHERE id GLOB 'dot:*'");
  assert.equal(await bot.send({ id: record.id, text: '内容被修改' }), 'rejected');
  assert.equal(sent.length, 1);
});

test('the full path blocks credentials before splitting and only stores filtered ciphertext', async (t) => {
  const { db, root, home, call, sent, context, bot } = setup(t);
  configureNotices(home, 'full');
  context();
  const secret = 'FictionOnly-SampleWord';
  const input =
    '完整进展。'.repeat(258) + '\npassword: ' + secret + '\n' + mail + '\n' + '继续核对。'.repeat(1431);
  const r = (await call({ summary: input })).structuredContent;
  assert.ok(r.redacted && r.parts > 5);
  for (let i = 0; i < r.parts; i++) await bot.flush();
  assert.equal(sent.length, r.parts);
  const joined = sent.map((s) => s.replace(/^\[微信待办\] Dot 回复 \d+\/\d+ · /u, '')).join('');
  assert.equal(joined, filterFullText(input).text);
  assert.ok(!joined.includes(secret) && joined.includes(mail));
  assert.ok(sent.every((line) => line.length < 1400));
  for (const row of db.all('SELECT id,body FROM outgoing')) {
    assert.ok(!JSON.stringify(home.unpack('out:' + row.id, row.body)).includes(secret));
  }
  for (const f of readdirSync(root).filter((n) => n.startsWith('inbox.'))) {
    const file = readFileSync(join(root, f));
    assert.ok(!file.includes(secret) && !file.includes('club@example.org'));
  }
});

test('credential masking preserves ordinary text before and after suspicious fields', () => {
  const hidden = [
    '动态码：984327',
    'Code: 732918',
    '测试令牌：SampleValue',
    '您的校验代码为 880286',
    '验\\u200b证 码：１２３５６７'.replace('\\u200b', '\u200b'),
    'OTP: 194 532',
    '密 码：示例测试口令',
    'PIN is 4321',
    'api_key = sample-key-here',
    'Authorization: Bearer sampleValue',
    'Cookie: value=test',
    '恢复码：示例词组',
    '安全码 273',
    'token: loremIpsum',
    '密码：\nexample hidden text',
    'https://u:pw@example.org/page',
    'https://example.org/part?token=example',
    'https://example.org/download?X-Amz-Signature=EXAMPLE',
    'https://example.org/path#access_token=EXAMPLE',
    'https://example.org/go?%74oken=EXAMPLE',
    'https://example.org/reset-password/EXAMPLE',
    'https://example.org/reset/EXAMPLE',
    'https://example.org/path?accessToken=EXAMPLE',
    'https://example.org/signin?hash=EXAMPLE',
    'https://example.org/login?code=sample',
    'otpauth://totp/Test?secret=SAMPLE',
    ['BEGIN', 'END'].map((boundary) => '-----' + boundary + ' PRIVATE KEY-----').join('\nTEST ONLY\n'),
    '4921 0000 0000 0000',
    '4321000000000000',
    '912345',
  ];
  for (const example of hidden) {
    const r = filterFullText('周六见。\n' + example + '\n会费 12.50 元。');
    assert.equal(r.redacted, true, example);
    assert.ok(
      /^周六见。\n(?:【(?:凭据|私密链接)已隐藏】\n)+会费 12.50 元。$/u.test(r.text),
      JSON.stringify(r),
    );
  }
  for (const safe of [
    mail,
    '退款已申请，预计明天上午回复。',
    '订单 GPA.1234-5678-1234-54321',
    '邮件标题：查询票据\n请确认。',
    '链接 https://example.org/info#details',
    '页数 1379，费用 15000 元',
    '登录页 https://example.org/login',
  ]) {
    assert.deepEqual(filterFullText(safe), { text: safe, redacted: false }, safe);
  }
});

test('mask a code in the middle of a line without losing the amount or the next step', () => {
  const input = '费用 20 元，验证码为 12 34 56，请明天处理。\n详情 https://example.org/news';
  assert.deepEqual(filterFullText(input), {
    text: '费用 20 元，【凭据已隐藏】，请明天处理。\n详情 https://example.org/news',
    redacted: true,
  });
  assert.deepEqual(filterFullText('费用 20 元，查看 https://example.org/path?signature=x 再处理。'), {
    text: '费用 20 元，查看 【私密链接已隐藏】 再处理。',
    redacted: true,
  });
});

test('a downgrade or revoked watch cancels queued copies without changing tasks or a separate primary notice', async (t) => {
  const { home, db, sent, bot, context, call } = setup(t);
  configureNotices(home, 'full');
  configureWatch(home, alias, true);
  const key = watchConfig(home).key;
  context();
  queueActivityText(db, key, mail, time);
  configureWatch(home, alias, false);
  assert.throws(() => queueActivityText(db, key, mail, time), /watch_disabled/);
  await bot.flush();
  assert.equal(sent.length, 0);
  await call({ summary: '确认前请核对详情。' });
  await bot.flush();
  assert.equal(sent.length, 1);
  await call({ noticeKey: 'pending', summary: '草稿中有 3 项修改。' });
  configureNotices(home, 'all');
  await bot.flush();
  assert.equal(sent.length, 1);
  assert.equal(db.report().out.cancelled, 2);
  assert.equal(db.report().activeTasks, 0);
});

const pin = '55.10.13';
const view = (ids, incoming, session = '55.77') => ({
  state: 'visible',
  session,
  ids,
  incoming,
  pin,
  unread: 0,
});
const baseline = view([1, 2], [2]);
const row = view([1, 2, 3, 4], [2, 4]);
function watchFixture(t, body = () => mail) {
  const env = setup(t);
  const { home, db } = env;
  configureNotices(home, 'full');
  configureWatch(home, alias, true);
  let now, frame;
  const requests = [];
  const watch = new DotActivity(
    db,
    async (name, request) => {
      assert.equal(name, alias);
      if (!request) return frame;
      requests.push({ ...request });
      return { ...frame, reply: { id: request.id, body: body(request, requests.length, home) } };
    },
    () => now,
  );
  const tick = async (sec, data = row) => {
    now = time + sec * 1000;
    frame = data;
    await watch.poll();
  };
  const start = async () => {
    await tick(0, baseline);
    await tick(4);
    await tick(8);
    await tick(12);
    await tick(16);
  };
  return { ...env, watch, tick, start, requests };
}

test('only an anchored incoming row can trigger a stable filtered copy, with late call deduplication', async (t) => {
  const { db, watch, tick, start, requests } = watchFixture(t, (_req, i) =>
    i === 1 ? '正在生成' : mail,
  );
  await start();
  assert.deepEqual(requests, []);
  for (const sec of [20, 24, 28, 32, 36, 40]) await tick(sec);
  assert.ok(requests.length >= 2);
  for (const r of requests) assert.deepEqual(r, { session: '55.77', anchor: 2, id: 4 });
  const item = db.claim(time + 41000);
  assert.equal(item.text, 'Dot 回复 · ' + mail);
  db.settle(item.id, 'submitted');
  assert.equal(
    queueNotice(db, { kind: 'reply', noticeKey: 'late', summary: mail }, time + 42000).duplicate,
    true,
  );
  assert.equal(db.claim(time + 50000), undefined);
  assert.equal(watch.status().copied, 1);
  assert.doesNotMatch(JSON.stringify(watch.status()), /小灯|club@|55\.77/);
  assert.equal(db.report().events, 0);
});

test('a primary notification prevents a body request and no unread badge may authorize reading a reply', async (t) => {
  const { db, watch, tick, start, requests } = watchFixture(t);
  await start();
  queueNotice(db, { kind: 'result', noticeKey: 'first', summary: mail }, time + 17000);
  await tick(20);
  for (const s of [24, 28, 32, 36, 40, 44, 48, 52]) await tick(s, { state: 'badge', pin, unread: 1 });
  assert.deepEqual(requests, []);
  assert.equal(watch.status().covered, 1);
  assert.equal(watch.status().alerts, 1);
  assert.equal(noticeState(db, time + 53000).protected, 1);
});

test('a lock, removed anchor, session change, wrong direction or own message prevents a body copy', async (t) => {
  for (const next of [
    { state: 'screen_locked' },
    view([3, 4], [4]),
    view([1, 2, 3, 4], [2, 4], '55.89'),
    view([1, 2, 3, 4], [2]),
  ]) {
    const { db, tick, start, watch } = watchFixture(t);
    await start();
    await tick(20, next);
    for (const s of [24, 28, 32, 36]) await tick(s);
    assert.equal(noticeState(db, time + 37000).full, 0);
    assert.ok(!watch.status().copied);
    assert.equal(db.claim(time + 40000)?.text, 'Dot 提示 · 小灯有新消息，请回 ChatGPT 查看。');
  }
  const { requests, tick, db } = watchFixture(t);
  await tick(0, baseline);
  for (const sec of [4, 8, 12, 16, 20, 24, 28, 32]) await tick(sec, view([1, 2, 3], [2]));
  assert.deepEqual(requests, []);
  assert.equal(noticeState(db, time + 34000).total, 0);
});

test('a new window with a matching process and list number cannot inherit a pending text request', async (t) => {
  const { db, tick, requests } = watchFixture(t);
  await tick(0, view([1, 2], [2], '55.237.77'));
  for (const sec of [4, 8, 12]) await tick(sec, view([1, 2, 3, 4], [2, 4], '55.237.77'));
  for (const sec of [16, 20, 24, 28, 32]) await tick(sec, view([1, 2, 3, 4], [2, 4], '55.542.77'));
  assert.deepEqual(requests, []);
  assert.equal(noticeState(db, time + 33000).full, 0);
});

test('disabling text capture during a scan discards the entire result', async (t) => {
  const { watch, db, start, tick } = watchFixture(t, (_request, _count, home) => {
    configureWatch(home, alias, false);
    return mail;
  });
  await start();
  await tick(20);
  await tick(24);
  await tick(28);
  assert.equal(watch.status().text, false);
  assert.equal(noticeState(db, time + 30000).total, 0);
});
