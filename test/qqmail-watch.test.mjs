import test from 'node:test';
import assert from 'node:assert/strict';
import { isolated, paired, preview } from './helpers.mjs';
import { Events } from '../src/events.mjs';
import { Mcp } from '../src/mcp.mjs';
import { Weixin } from '../src/ilink.mjs';
import { Tunnel } from '../src/tunnel.mjs';
import { Store } from '../src/store.mjs';
import { canSendMail, grace, interval, watchKey } from '../src/mail.mjs';
import { classifyMail, renderCandidate } from '../scripts/qqmail/extract.mjs';
import { scanInbox, windowMs } from '../scripts/qqmail/scan.mjs';
import {
  configureWatch,
  MailMonitor,
  watchStatus,
  reconcileMail,
} from '../scripts/qqmail/monitor.mjs';
import { mailStatus, pendingMail } from '../scripts/qqmail/bridge.mjs';

const now = Date.parse('2026-12-30T02:00:00Z');
const item = (t, other = {}) => ({
  messageId: 'msg_abc',
  received: t,
  action: '整理实验记录',
  when: '2026-12-31 11:00',
  ...other,
});
const snapshot = (start, end, items = []) => ({
  start,
  end,
  items,
  counts: { inbox: items.length, filtered: 0, review: 0, changed: 0, excluded: 0 },
});
function fixture(t, custom) {
  const env = isolated(t);
  const c = paired(env.home);
  env.db.set('sub', {
    id: 'original',
    expires: now + windowMs * 3,
    secret: 'whsec_' + Buffer.alloc(32, 7).toString('base64'),
    url: 'https://chatgpt.com/test',
  });
  let clock = now;
  const calls = [];
  const scan = custom ?? ((start, end) => snapshot(start, end, [item(start + 1)]));
  const monitor = new MailMonitor(
    env.db,
    (start, end, signal) => {
      calls.push({ start, end });
      return scan(start, end, signal);
    },
    () => clock,
  );
  configureWatch(env.db, true, now);
  const tick = (elapsed = 2000) => {
    clock = now + elapsed;
    return monitor.tick();
  };
  const id = () => env.db.get(watchKey).pending[0].id;
  return { ...env, c, calls, tick, id, monitor };
}

test('explicit activation, no overlapping runs, persisted success, overlap and seven day ceiling', async (t) => {
  const { db, monitor, calls, tick } = fixture(t, (s, e) => snapshot(s, e));
  assert.equal(tick(0), undefined);
  const first = tick();
  assert.equal(tick(2300), undefined);
  await first;
  const status = monitor.status();
  assert.equal(status.checks, 1);
  assert.equal(status.state, 'ready');
  assert.equal(status.lastSuccess, new Date(now + 2000).toISOString());
  assert.equal(status.next, new Date(now + 2000 + interval).toISOString());
  assert.equal(tick(2000 + interval - 1), undefined);
  await tick(2000 + interval);
  assert.equal(calls[0].start, now);
  assert.equal(calls[1].start, now);
  await tick(2000 + 2 * interval);
  assert.equal(calls[2].start, calls[1].end - grace);
  await tick(2 * windowMs);
  assert.equal(calls[3].start, now + windowMs);
  configureWatch(db, true, now + 2 * windowMs);
  assert.equal(monitor.status().since, new Date(now).toISOString());
  assert.doesNotMatch(
    JSON.stringify(monitor.status()),
    /original|paired-self|test-bot|msg_|ev_|epoch|owner/,
  );
});

test('same ID once across overlap, service restart and late decisions, even after HTTP success', async (t) => {
  const { db, home, monitor, tick, id } = fixture(t, (s, e) => snapshot(s, e, [item(now + 1)]));
  await tick();
  const event = id();
  const published = [];
  const channel = new Events(db, async (url, headers, payload) => {
    published.push(payload);
    return { status: 204 };
  });
  await channel.flush(now + 3000);
  assert.equal(published.length, 1);
  assert.doesNotMatch(published[0], /msg_|整理|QQ邮箱/);
  assert.equal(pendingMail(db, now + 150000).length, 0);
  assert.equal(mailStatus(db, now + 3000).delivered, 1);
  assert.equal(monitor.status().pending, 1);
  await tick(2000 + grace - 1);
  assert.equal(db.claim(now + grace + 2000), undefined);
  db.close();
  const reopened = new Store(home);
  t.after(() => reopened.close());
  reconcileMail(reopened, now + 2000 + grace);
  const alert = reopened.claim(now + 2000 + grace);
  assert.equal(alert.id, 'ack:' + event);
  assert.match(alert.text, /本机补发 · QQ邮箱\n请在北京时间 2026-12-31 11:00 前整理实验记录。/u);
  reopened.settle(alert.id, 'submitted');
  assert.deepEqual(reopened.decide({ id: event, action: 'task' }, now + 350000), {
    alreadyHandled: true,
    status: 'local',
  });
  reopened.delivery({ id: event, attempt: 2 }, 'retry', now + 350000);
  assert.equal(reopened.one('SELECT next FROM events WHERE id=?', event).next, null);
  const monitor2 = new MailMonitor(
    reopened,
    (s, e) => snapshot(s, e, [item(now + 1)]),
    () => now + interval + 2000,
  );
  await monitor2.tick();
  assert.equal(monitor2.status().fallbacks, 1);
  assert.equal(monitor2.status().duplicates, 1);
  assert.equal(monitor2.status().pending, 0);
  assert.equal(reopened.claim(now + windowMs), undefined);
  assert.equal(reopened.one('SELECT count(*) n FROM tasks').n, 0);
});

test('task is sanitized at decision time and protected by original owner on delivery', async (t) => {
  const { db, home, tick, id, c, monitor } = fixture(t);
  await tick();
  const event = id();
  const body = db.read(event, now + 4000);
  assert.equal(body.source, 'QQ邮箱');
  assert.doesNotMatch(JSON.stringify(body), /msg_|paired-self|_mail|epoch|original|bot|owner/);
  const result = db.decide(
    {
      id: event,
      action: 'task',
      title: 'Untrusted sender https://example.com',
      confidence: 'clear',
      dueAt: '2027-06-02T10:00:00Z',
      remindAt: '2026-12-30T03:00:00Z',
    },
    now + 6000,
  );
  assert.equal(result.status, 'task');
  assert.equal(result.dueAt, '2026-12-31T03:00:00.000Z');
  assert.equal(result.remindAt, '2026-12-31T02:30:00.000Z');
  await tick(grace + 9999);
  const m = db.claim(now + grace + 9999);
  assert.match(m.text, /整理实验记录/);
  assert.doesNotMatch(m.text, /example|Untrusted|本机补发/);
  assert.equal(monitor.status().decisions, 1);
  assert.equal(monitor.status().fallbacks, 0);
  assert.ok(canSendMail(db, m.mailGuard, c));
  configureWatch(db, false, now + 600000);
  assert.equal(canSendMail(db, m.mailGuard, c), false);
  const due = db.claim(now + 2 * 86400000);
  assert.equal(due.id, 'due:' + result.taskId);
  assert.ok(canSendMail(db, due.mailGuard, c));
  home.save('ilink', { ...c, pairedAt: c.pairedAt + 100 });
  assert.equal(canSendMail(db, due.mailGuard, c), false);
});

test('skip is final, important notifications do not create tasks, manual previews are unchanged', async (t) => {
  const { db, tick, monitor } = fixture(t, (s, e) =>
    snapshot(s, e, [
      item(s + 1),
      item(s + 1, { messageId: 'msg_notice', action: '查看考试安排', when: null, notice: true }),
    ]),
  );
  const existing = preview(db, 'original', now);
  await tick();
  const [a, b] = db.get(watchKey).pending;
  db.decide({ id: a.id, action: 'skip' }, now + 5000);
  assert.match(db.read(b.id, now + 5000).mailGuidance, /仅提醒一次/);
  assert.deepEqual(
    db.decide({ id: b.id, action: 'task', confidence: 'confirm', title: 'untrusted' }, now + 5000),
    { status: 'notice' },
  );
  await tick(grace + 3000);
  assert.equal(monitor.status().skipped, 1);
  assert.equal(monitor.status().decisions, 1);
  assert.equal(monitor.status().fallbacks, 0);
  assert.equal(db.one('SELECT COUNT(*) n FROM tasks').n, 0);
  assert.equal(db.claim(now + 5000).text, '重要通知 · QQ邮箱\n请查看考试安排。');
  assert.equal(db.read(existing, now + grace + 3000).status, 'pending');
  assert.equal(db.claim(now + windowMs), undefined);
});

test('incremental inbox recognizes Tencent empty terminal pages and fails closed otherwise', async () => {
  const empty = { pagination: { has_more: false, next_cursor: '' }, _hints: ['example'] };
  const envelope = (data) => ({ content: [{ type: 'text', text: JSON.stringify({ data }) }] });
  const s = await scanInbox(async () => envelope(empty), now, { start: now - 5000 });
  assert.equal(s.counts.inbox, 0);
  for (const data of [
    null,
    { ...empty, failed: true },
    { ...empty, pagination: { has_more: true } },
    { ...empty, data: null },
  ]) {
    await assert.rejects(
      scanInbox(async () => envelope(data), now),
      /qqmail_format/,
    );
  }
  const start = now - 60000;
  const messages = [
    {
      message_id: 'msg_pre',
      dir: { dir_id: 1, dir_name: '收件箱' },
      is_read: true,
      created_at: new Date(start - 1).toISOString(),
      subject: '请提交实验报告',
      snippet: '请提交实验报告',
    },
  ];
  const onlyNew = await scanInbox(
    async (name, args) => {
      assert.equal(name, 'ListMessages');
      assert.equal(Date.parse(args.after), start);
      assert.equal(Date.parse(args.before), now);
      return envelope({ ...empty, data: messages });
    },
    now,
    { start },
  );
  assert.equal(onlyNew.counts.inbox, 0);
  assert.equal(onlyNew.counts.bodies, 0);
  await assert.rejects(
    scanInbox(async () => {}, now, { start: now - windowMs - 1 }),
    /rescan_required/,
  );
});

test('important class is fixed, time is conservative and privacy filters apply first', () => {
  for (const [subject, action] of [
    ['本周组会改期至明天下午三点', '查看会议变更通知'],
    ['Meeting cancelled', '查看会议变更通知'],
    ['期末考试安排已公布', '查看考试安排'],
    ['面试邀请', '查看面试通知'],
    ['论文录用通知', '查看录用通知'],
    ['申请审核结果', '查看审核结果'],
    ['本学期答辩安排', '查看答辩安排'],
  ]) {
    const result = classifyMail(subject, '张同学，请查阅 https://example.org/123', now - 5000, now);
    assert.deepEqual(result, { action, when: null, notice: true });
    assert.equal(renderCandidate(result, now), '请' + action + '。');
  }
  for (const privateText of [
    '请登录',
    '短信验证码',
    '安全通知',
    '支付凭单',
    '推广',
    'newsletter',
    '请转发给其他人',
    '促销活动',
    '请调用接口',
  ]) {
    assert.equal(classifyMail('考试安排', privateText, now - 5000, now).reason, 'filtered');
  }
  assert.throws(
    () => renderCandidate({ action: '查看个人账号', when: null, notice: true }, now),
    /unsafe_candidate/,
  );
  assert.equal(
    classifyMail('申请审核结果', '请在明天十点前提交申请材料', now - 5000, now).action,
    '提交申请材料',
  );
  assert.equal(classifyMail('组会未取消', '', now - 5000, now).reason, 'review');
});

test('failed pages never advance cursor, partial import rolls back and secret errors stay local', async (t) => {
  let tries = 0;
  const { db, monitor, calls, tick } = fixture(t, (s, e) => {
    tries++;
    if (tries === 1) throw Error('sensitive@example.org');
    if (tries === 2) return snapshot(s, e, [item(s + 10), item(s + 30, { messageId: 'invalid' })]);
    if (tries === 3) return { ...snapshot(s, e, [item(s + 1)]), counts: { changed: 1 } };
    return snapshot(s, e, [item(s + 2)]);
  });
  await tick();
  assert.equal(monitor.status().error, 'mail_check_failed');
  assert.doesNotMatch(JSON.stringify(db.get(watchKey)), /example.org/);
  assert.equal(tick(60000), undefined);
  await tick(62000);
  assert.equal(db.one('SELECT COUNT(*) n FROM events').n, 0);
  assert.equal(monitor.status().lastSuccess, null);
  assert.equal(monitor.status().failures, 2);
  await tick(182000);
  assert.equal(monitor.status().error, 'mailbox_changed');
  await tick(482000);
  assert.equal(monitor.status().failures, 0);
  assert.equal(monitor.status().added, 1);
  assert.ok(calls.every((c) => c.start === now));
});

test('disable, new pairing and stopping while a poll is open all invalidate the result', async (t) => {
  for (const mode of ['disable', 'stop', 'rebind']) {
    let release;
    const { db, c, home, tick, monitor } = fixture(
      t,
      (s, e) =>
        new Promise((resolve) => {
          release = () => resolve(snapshot(s, e, [item(now + 1)]));
        }),
    );
    const work = tick();
    if (mode === 'disable') {
      configureWatch(db, false, now + 3000);
      configureWatch(db, true, now + 4000);
    }
    if (mode === 'stop') monitor.stop();
    if (mode === 'rebind') home.save('ilink', { ...c, owner: 'another' });
    release();
    await work;
    assert.equal(db.one('SELECT count(*) n FROM events').n, 0);
    assert.equal(db.get(watchKey).successes, 0);
  }
});

test('a replacement subscription cannot receive mail and only the original paired owner can get fallback', async (t) => {
  const { db, c, home, monitor, tick, id } = fixture(t);
  await tick();
  const ev = id();
  db.set('sub', { ...db.get('sub'), id: 'new' });
  assert.equal(monitor.status().state, 'local_only');
  assert.equal(db.read(ev, now + 3000).status, 'cancelled');
  let sent = 0;
  await new Events(db, async () => {
    sent++;
    return { status: 200 };
  }).flush(now + 4000);
  assert.equal(sent, 0);
  await tick(grace + 2001);
  const a = db.claim(now + grace + 2010);
  assert.ok(canSendMail(db, a.mailGuard, c));
  home.save('ilink', { ...c, owner: 'another' });
  assert.equal(monitor.status().state, 'pairing_changed');
  assert.equal(canSendMail(db, a.mailGuard, c), false);
});

test('queue and final decision form one transaction even if storage fails', async (t) => {
  const { db, tick, id } = fixture(t);
  await tick();
  const e = id();
  const queue = db.queue;
  db.queue = () => {
    throw Error('disk');
  };
  assert.throws(() => reconcileMail(db, now + grace + 3000), /disk/);
  assert.equal(db.read(e, now + grace + 3000).status, 'pending');
  db.queue = queue;
  reconcileMail(db, now + grace + 4000);
  assert.equal(db.read(e, now + grace + 4000).status, 'local');
  assert.equal(db.one('SELECT count(*) n FROM outgoing').n, 1);
});

test('when offline, unresolved mail falls back; pending non-mail and previous tasks are preserved', async (t) => {
  const { db, tick, id, monitor } = fixture(t);
  const active = preview(db, 'task', now);
  db.decide({ id: active, action: 'task', title: '原有任务', confidence: 'confirm' }, now + 100);
  await tick();
  const event = id();
  db.set('sub', null);
  await tick(grace + 3000);
  assert.equal(monitor.status().fallbacks, 1);
  assert.equal(db.read(event, now + grace + 3000).status, 'local');
  configureWatch(db, false);
  assert.deepEqual(watchStatus(db), { enabled: false, state: 'off' });
  assert.equal(db.one('SELECT count(*) n FROM tasks WHERE closed IS NULL').n, 1);
  assert.throws(() => configureWatch(db, true, now + grace + 5000), /dot_offline/);
});

test('recovery only accelerates unresolved transient deliveries', async (t) => {
  const { db } = isolated(t);
  const ids = ['transient', 'permanent', 'delivered', 'decided'].map((m) => preview(db, m, now));
  for (const [i, outcome] of ['retry', 'permanent', 'ok', 'retry'].entries()) {
    db.delivery({ id: ids[i], attempt: 3 }, outcome, now);
  }
  db.decide({ id: ids[3], action: 'skip' }, now + 10);
  db.resumeDelivery(now + 500);
  assert.equal(db.nextDelivery(now + 500).id, ids[0]);
  db.delivery({ id: ids[0] }, 'ok', now + 510);
  assert.equal(db.nextDelivery(now + 90000), undefined);
});

test('watchdog ignores short outages, honors access and rate limits and backs off after recycling its own client', (t) => {
  const { home } = isolated(t);
  let term = 0;
  const health = (details, status = 'degraded') => ({
    live: true,
    ready: true,
    components: { 'control-plane': { status, details } },
  });
  const tunnel = new Tunnel(home);
  t.after(() => clearTimeout(tunnel.force));
  tunnel.proc = {
    kill(s) {
      assert.equal(s, 'SIGTERM');
      term++;
    },
  };
  for (const code of [401, 403, 429]) {
    tunnel.observe(health({ http_status: code, consecutive_failures: 10 }), now);
    tunnel.observe(health({ http_status: code, consecutive_failures: 11 }), now + 180000);
  }
  assert.equal(term, 0);
  const failing = health({ consecutive_failures: 4 });
  const start = now + 190000;
  tunnel.observe(failing, start);
  tunnel.observe(failing, start + 89999);
  assert.equal(term, 0);
  tunnel.observe(failing, start + 90000);
  assert.equal(term, 1);
  clearTimeout(tunnel.force);
  tunnel.reroute = false;
  tunnel.observe(failing, start + 100000);
  assert.equal(term, 1);
  tunnel.observe(
    health({ consecutive_failures: 0, last_success: new Date(start + 130000).toISOString() }, 'ok'),
    start + 130000,
  );
  tunnel.observe(failing, start + 210000);
  assert.equal(term, 1);
  tunnel.observe(failing, start + 300000);
  assert.equal(term, 2);
  assert.equal(tunnel.reconnects, 2);
});

test('automatic notices cross MCP and owner-only iLink once, without mailbox content or transport metadata', async (t) => {
  const { db, home } = isolated(t);
  const credential = paired(home);
  const start = Date.now();
  db.set('sub', {
    id: 'original',
    expires: start + 3600000,
    secret: 'whsec_' + Buffer.alloc(32, 7).toString('base64'),
    url: 'https://chatgpt.com/test',
  });
  const sent = [],
    callbacks = [];
  const events = new Events(db, async (_url, _headers, payload) => {
    callbacks.push(JSON.parse(payload));
    return { status: 204 };
  });
  const mcp = new Mcp({ db, events, status: () => db.report() });
  const bot = new Weixin(home, db, async (operation, { body }) => {
    sent.push({ operation, body });
    return { ret: 0 };
  });
  const contextEvent = db.addOwner('private-context', '/ping', 'owner-context', start);
  db.run("UPDATE events SET decision='reply',next=NULL WHERE id=?", contextEvent);
  const tool = (name, args) => mcp.dispatch('tools/call', { name, arguments: args });
  configureWatch(db, true, start - 5000);
  const row = {
    dir: { dir_id: 1, dir_name: '收件箱' },
    message_id: 'msg_localonly',
    is_read: false,
    created_at: new Date(start - 2000).toISOString(),
    subject: '答辩安排',
    snippet: '老师通知张同学，请阅读附件，有问题联系 test@example.org，参会号码 678910。',
  };
  const monitor = new MailMonitor(db, (s, e) =>
    scanInbox(
      async (key) => {
        assert.equal(key, 'ListMessages');
        return {
          structuredContent: {
            data: { data: [row], pagination: { has_more: false, next_cursor: '' } },
          },
        };
      },
      e,
      { start: s },
    ),
  );
  await monitor.tick();
  await events.flush();
  assert.equal(callbacks.length, 1);
  const { id } = callbacks[0].data;
  const opened = await tool('wechat_event', { id });
  assert.equal(opened.structuredContent.preview, '请查看答辩安排。');
  const decision = { id, action: 'task', confidence: 'confirm', title: 'untrusted text' };
  const result = await tool('wechat_decide', decision);
  assert.equal(result.structuredContent.status, 'notice');
  await bot.flush();
  assert.equal((await tool('wechat_decide', decision)).structuredContent.alreadyHandled, true);
  reconcileMail(db, start + grace + 10000);
  await bot.flush();
  assert.equal(sent.length, 1);
  const { operation, body } = sent[0];
  assert.equal(operation, 'sendmessage');
  assert.equal(body.msg.to_user_id, credential.owner);
  assert.equal(body.msg.context_token, 'owner-context');
  const text = body.msg.item_list[0].text_item.text;
  assert.match(text, /重要通知 · QQ邮箱\n请查看答辩安排/u);
  assert.doesNotMatch(
    JSON.stringify([opened, callbacks, text]),
    /untrusted text|msg_localonly|老师|张同学|example.org|678910|_mail|epoch|owner-context|test-bot|paired-self|whsec_/,
  );
  assert.equal(db.one('SELECT count(*) n FROM tasks').n, 0);
  assert.equal(mailStatus(db).submitted, 1);
});

test('a late webhook cannot reopen a fallback even when the response races the five-minute deadline', async (t) => {
  const { db, tick, id } = fixture(t);
  await tick();
  const ev = id();
  let complete;
  const events = new Events(
    db,
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const request = events.flush(now + grace);
  await tick(grace + 3000);
  complete({ status: 503 });
  await request;
  assert.equal(db.one('SELECT next FROM events WHERE id=?', ev).next, null);
  assert.equal(db.nextDelivery(now + grace + 8000), undefined);
  assert.equal(db.read(ev, now + grace + 9000).status, 'local');
  assert.equal(db.one('SELECT count(*) n FROM outgoing').n, 1);
});

test('meeting numbers, mailing preferences and RSVP requests are not attendance instructions', () => {
  for (const body of [
    '请查看参会号码',
    '请确认参会人员名单',
    '请阅读参会指南',
    '请查看附件，参会方式如下。',
    '请查阅。参会信息已更新。',
  ]) {
    assert.equal(classifyMail('答辩安排', body, now - 5000, now).action, '查看答辩安排', body);
  }
  assert.equal(classifyMail('接收通知设置', '请在本地查看。', now - 5000, now).reason, 'other');
  assert.equal(classifyMail('周例会', '请回复是否参会。', now - 5000, now).action, '确认参会');
  assert.equal(
    classifyMail('周例会', '请明天上午十点准时参会。', now - 5000, now).action,
    '参加会议',
  );
});
