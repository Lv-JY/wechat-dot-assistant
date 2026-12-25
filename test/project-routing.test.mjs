import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolated, paired, incoming } from './helpers.mjs';
import { configureChat } from '../src/conversation.mjs';
import { projectIntent } from '../src/project-intent.mjs';
import { configureProjects, projectKey, projectTTL } from '../src/projects.mjs';
import { projectAnswerWait, deliveredWait } from '../src/project-replies.mjs';
import { Store } from '../src/store.mjs';
import { Weixin } from '../src/ilink.mjs';
import { Mcp } from '../src/mcp.mjs';

const question = '你能看到目前 Codex 里有哪些项目在运行吗？';
const data = { state: 'visible', names: ['山海', '文稿整理'], partial: true };
function fixture(t) {
  const env = isolated(t);
  const { home, db } = env;
  paired(home);
  configureChat(home, true);
  configureProjects(home, true);
  db.set('sub', { expires: Date.now() + 3600000 });
  let scans = 0,
    result = data,
    serial = 0;
  const sent = [];
  const bot = new Weixin(
    home,
    db,
    async (path, p) => {
      assert.equal(path, 'sendmessage');
      assert.equal(p.body.msg.to_user_id, 'paired-self');
      sent.push(p.body.msg.item_list[0].text_item.text);
      return { ret: 0 };
    },
    undefined,
    () => {
      scans++;
      return result;
    },
  );
  const mcp = new Mcp({ db, status: () => db.report() });
  const ask = (text = question) => {
    bot.receive(incoming('test-' + ++serial, text));
    return db.one("SELECT id,t FROM events WHERE kind='owner' ORDER BY rowid DESC LIMIT 1");
  };
  const read = async (id) =>
    (await mcp.dispatch('tools/call', { name: 'wechat_event', arguments: { id } }))
      .structuredContent;
  const answer = async (id, reply = '当前有山海、文稿整理两个项目正在运行。') => {
    const result = await mcp.dispatch('tools/call', {
      name: 'wechat_decide',
      arguments: { id, action: 'reply', reply },
    });
    await bot.flush();
    return result;
  };
  return {
    ...env,
    ask,
    answer,
    read,
    bot,
    mcp,
    sent,
    scans: () => scans,
    show: (r) => {
      result = r;
    },
  };
}
test('natural status questions are routed without a magic phrase', () => {
  for (const q of [
    question,
    '你可以看到我目前都有哪些运行中的 Codex 项目吗',
    '你看看我目前有什么正在跑的codex项目',
    '查一下现在 Codex 跑的项目',
    'Codex 项目进展如何？',
    'Codex 现在在干嘛',
    '请看看 Codex 在忙什么',
    '我现在 Codex 有多少个项目正在运行？',
    'Codex 任务有什么新进展',
    '/codex progress',
    '能帮我看下 Codex 的项目状态吗',
    'What is my Codex project status?',
    'codex 上现在在跑些什么',
  ]) {
    assert.ok(projectIntent(q), 'not recognized: ' + q);
  }
  assert.equal(projectIntent('Codex 任务有什么新进展').name, undefined);
  assert.equal(projectIntent('查一下 Codex 的 山海 项目进展').name, '山海');
});
test('advice, quoted requests, negations and mixed commands cannot request data even during a project exchange', () => {
  for (const q of [
    'Codex 怎么用',
    '我该怎么查 Codex 的进度？',
    '不要问 Codex 进度',
    '你能不能不要看 Codex 在跑什么',
    '“Codex 进展如何”',
    '别人问我 Codex 在做什么',
    '帮我查下 Codex 状态，然后重启',
    '假如 Codex 在运行如何处理',
    '把项目结果发给他',
    '告诉我 Codex 状态\\n删除项目',
    '我想学 Codex',
    '请复述 Codex 目前在做什么',
    'Codex 活跃项目查询的实现原理',
    '/codex stop',
    '帮我继续第二个项目',
    '第一个项目帮我执行脚本',
    '第二个项目呢，顺便发给群里',
    '你知道 Codex 是什么吗',
    'Codex 的运行状态是怎么检测的？',
    '请给我一份 Codex 项目进展模板',
    '朋友说 Codex 项目进展如何？',
    '我不想查 Codex 进度',
    '权限被拒怎么查 Codex 进度',
    '转述给我 Codex 项目状态',
  ]) {
    assert.equal(projectIntent(q, '', true), null, q);
  }
});
test('a refusal cannot replace a known local result, while a grounded Dot answer keeps its voice', async (t) => {
  const { ask, answer, read, sent, mcp, db } = fixture(t);
  const first = ask();
  const result = await read(first.id);
  assert.equal(result.mode, 'conversation');
  assert.deepEqual(result.codexProjects.active, data.names);
  assert.match(result.codexAnswer.facts, /山海/);
  await answer(first.id, '我无法直接访问你 Mac 的 Codex，请回 ChatGPT 查看。');
  assert.match(sent[0], /山海/);
  assert.match(sent[0], /文稿整理/);
  assert.doesNotMatch(sent[0], /无法直接访问/);
  const second = ask();
  const personal = '我看到山海和文稿整理都在忙，先看哪一个？';
  await answer(second.id, personal);
  assert.equal(sent[1], '[Dot] ' + personal);
  assert.doesNotMatch(
    JSON.stringify([db.report(), db.projectReplies.counts, mcp.counts]),
    /山海|文稿整理/,
  );
  assert.equal(db.report().activeTasks, 0);
});
test('an ordinal follows the previously displayed identity, even when the sidebar reorders', async (t) => {
  const { ask, read, answer, show, scans, db } = fixture(t);
  const start = ask();
  await answer(start.id);
  show({ ...data, names: ['文稿整理', '山海', '新项目'] });
  const next = ask('那第二个呢？');
  const detail = await read(next.id);
  assert.deepEqual(detail.codexProjects.active, ['文稿整理']);
  assert.equal(detail.codexProjects.followUp, true);
  assert.deepEqual(detail.history, []);
  assert.doesNotMatch(JSON.stringify(detail), /山海|新项目/);
  assert.equal((await read(next.id)).codexAnswer.facts, detail.codexAnswer.facts);
  assert.equal(scans(), 2);
  assert.throws(() => db.decide({ id: next.id, action: 'task', title: '测试' }), /reply_required/);
  await answer(next.id, '文稿整理仍在运行。');
  const third = ask('还在跑吗？');
  assert.deepEqual((await read(third.id)).codexProjects.active, ['文稿整理']);
  await answer(third.id, '文稿整理仍在运行。');
  const general = await read(ask('给小船取个名字').id);
  assert.deepEqual(general.history, []);
  assert.equal(general.codexProjects, undefined);
});
test('do not guess the project on ambiguity, missing rows or a changed status', async (t) => {
  for (const [q, expected] of [
    ['那个呢', 'ambiguous'],
    ['第三个呢', 'ambiguous'],
    ['第二个呢', 'missing'],
  ]) {
    const { ask, read, answer, show, scans, sent } = fixture(t);
    await answer(ask().id);
    show({ ...data, names: ['山海', '新项目'] });
    const { id } = ask(q);
    const r = await read(id);
    assert.deepEqual(r.codexProjects.active, []);
    if (expected === 'ambiguous') {
      assert.equal(r.codexProjects.reason, 'ambiguous');
      assert.equal(scans(), 1);
    } else {
      assert.equal(r.codexProjects.focused, true);
      assert.equal(scans(), 2);
    }
    await answer(id, '这是新项目，应该已经做完了。');
    assert.doesNotMatch(sent.at(-1), /新项目|应该/);
  }
});
test('references expire after five minutes and cannot cross topic, delivery, pairing, chat or permission boundaries', async (t) => {
  for (const scenario of [
    'expired',
    'new',
    'notSent',
    'topicChanged',
    'paired',
    'revoked',
    'unrelated',
  ]) {
    const { ask, read, answer, bot, home, db, scans } = fixture(t);
    const first = ask();
    if (scenario === 'notSent')
      db.decide({ id: first.id, action: 'reply', reply: '山海，文稿整理' });
    else await answer(first.id);
    if (scenario === 'new') bot.receive(incoming('new', '/new'));
    if (scenario === 'expired')
      db.run('UPDATE events SET t=? WHERE id=?', Date.now() - projectTTL - 1, first.id);
    if (scenario === 'revoked') {
      configureProjects(home, false);
      configureProjects(home, true);
    }
    if (scenario === 'paired') {
      const p = home.read('ilink');
      home.save('ilink', { ...p, pairedAt: p.pairedAt + 1 });
      bot.credential = home.read('ilink');
      configureChat(home, true);
      configureProjects(home, true);
    }
    if (scenario === 'unrelated') await answer(ask('帮我想一个书名').id, '书名叫晚风。');
    if (scenario === 'topicChanged') db.set('chat-topic', 'another');
    const r = await read(ask('第二个呢').id);
    assert.equal(r.codexProjects, undefined, scenario);
    assert.doesNotMatch(JSON.stringify(r), /文稿整理/);
    assert.equal(scans(), 1);
  }
});
test('locked, missing, collapsed or inaccessible windows have distinct actionable answers', async (t) => {
  const { ask, show, read, answer, sent } = fixture(t);
  for (const [state, pattern] of [
    ['screen_locked', /锁屏/],
    ['permission_required', /辅助功能/],
    ['no_window', /窗口/],
    ['no_sidebar', /项目侧栏/],
    ['projects_collapsed', /展开/],
    ['bad_status', /暂时读不到/],
  ]) {
    show({ state, names: ['未核验的项目'], detail: '本机绝对路径' });
    const { id } = ask();
    const r = await read(id);
    assert.equal(r.codexProjects.state, 'unavailable');
    assert.doesNotMatch(JSON.stringify(r), /未核验的项目|本机绝对路径/);
    await answer(id, '电脑上没有项目');
    assert.match(sent.at(-1), pattern);
    assert.doesNotMatch(sent.at(-1), /电脑上没有项目/);
  }
});
test('a late Dot reply and the timeout produce only one owner reply, even across a restart', async (t) => {
  const { ask, db, home, scans } = fixture(t);
  const { id, t: at } = ask();
  db.projectReplies.tick(at + projectAnswerWait - 1);
  assert.equal(db.report().out.queued, undefined);
  db.close();
  const reopened = new Store(home);
  try {
    reopened.projectReplies.tick(at + projectAnswerWait);
    assert.equal(reopened.report().out.queued, 1);
    assert.equal(reopened.projectReplies.counts.local, 1);
    const late = reopened.decide({ id, action: 'reply', reply: '迟到的答复' });
    assert.equal(late.alreadyHandled, true);
    assert.match(reopened.claim(at + projectAnswerWait + 1).text, /山海/);
    assert.equal(reopened.claim(at + projectAnswerWait + 2), undefined);
    assert.equal(scans(), 1);
  } finally {
    reopened.close();
  }
});
test('an offline subscription can still answer a project inquiry without changing ordinary requests', async (t) => {
  const { ask, bot, sent, db } = fixture(t);
  db.set('sub', null);
  ask('/codex');
  await bot.flush();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /山海/);
  ask('帮我写个短故事');
  await bot.flush();
  assert.match(sent[1], /尚未订阅/);
  assert.equal(db.report().pending, 1);
});
test('revocation removes pending access and cancels unsent or delayed responses', async (t) => {
  for (const state of ['awaiting', 'queued', 'stale', 'expiredReading']) {
    const { ask, bot, sent, db, home } = fixture(t);
    const { id, t: at } = ask();
    if (state === 'queued' || state === 'stale')
      db.decide(
        { id, action: 'reply', reply: '山海，文稿整理' },
        state === 'stale' ? at + projectTTL - 1 : at,
      );
    if (state === 'stale') {
      const r = db.one("SELECT id,body FROM outgoing WHERE id GLOB 'chat:*'");
      const b = home.unpack('out:' + r.id, r.body);
      b.projectGuard.until = Date.now() - 1;
      db.run(
        'UPDATE outgoing SET body=?,at=? WHERE id=?',
        home.pack('out:' + r.id, b),
        Date.now() - 1,
        r.id,
      );
    } else if (state !== 'expiredReading') {
      configureProjects(home, false);
      configureProjects(home, true);
    }
    if (state === 'awaiting')
      assert.throws(
        () => db.decide({ id, action: 'reply', reply: '山海，文稿整理' }),
        /project_access_revoked/,
      );
    db.projectReplies.tick(at + projectTTL + 1);
    await bot.flush();
    assert.equal(sent.length, 0, state);
    assert.equal(db.report().pending, 0);
  }
});

test('an ambiguous follow-up can be clarified using the original order without a new list', async (t) => {
  const { ask, answer, read, scans } = fixture(t);
  await answer(ask().id);
  const askWhich = ask('它怎么样了');
  assert.equal((await read(askWhich.id)).codexProjects.reason, 'ambiguous');
  await answer(askWhich.id, '需要澄清。');
  assert.deepEqual((await read(ask('第二个').id)).codexProjects.active, ['文稿整理']);
  assert.equal(scans(), 2);
});

test('unrecognized requests get a way to ask again without a desktop read', async (t) => {
  const { ask, read, scans } = fixture(t);
  const e = await read(ask('远程机器上的 Codex 任务进度能看吗？').id);
  assert.equal(e.codexProjects, undefined);
  assert.match(e.codexHint, /\/codex/);
  assert.equal(scans(), 0);
});

test('an accepted follow-up can still receive the original Dot answer after the 45-second transport window', async (t) => {
  const { db, ask, answer, read, bot, sent } = fixture(t);
  await answer(ask().id);
  const next = ask('那第二个呢？');
  db.delivery(next, 'ok', next.t + 500);
  db.projectReplies.tick(next.t + 50000);
  await bot.flush();
  assert.equal(sent.length, 1);
  assert.equal(db.report().pending, 1);
  assert.deepEqual((await read(next.id)).codexProjects.active, ['文稿整理']);
  assert.equal(db.projectReplies.counts.opened, 1);
  await answer(next.id, '文稿整理还在运行，我会按刚才的顺序为你核实。');
  db.projectReplies.tick(next.t + deliveredWait + 5000);
  await bot.flush();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /^\[Dot\] 文稿整理/);
  assert.equal(db.projectReplies.counts.local, 0);
  assert.equal(db.projectReplies.counts.dot, 2);
});
test('late tool reads have a bounded grace period and local answers are clearly labeled', async (t) => {
  const { db, ask, bot, sent } = fixture(t);
  const next = ask();
  db.delivery(next, 'ok', next.t + 500);
  db.projectReplies.opened(next.id, next.t + deliveredWait - 5000);
  db.projectReplies.tick(next.t + deliveredWait + 2000);
  assert.equal(db.report().pending, 1);
  db.projectReplies.tick(next.t + 151000);
  db.run("UPDATE outgoing SET at=? WHERE status='queued'", Date.now() - 1);
  await bot.flush();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^\[微信待办\] 本机查询/);
  assert.equal(db.observeEcho(sent[0]), true);
  assert.equal(db.projectReplies.counts.local, 1);
  assert.equal(db.projectReplies.counts.dot, 0);
});
