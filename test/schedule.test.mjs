import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleLabel } from '../src/schedule.mjs';
import { ownerCommand } from '../src/commands.mjs';
import { isolated, preview } from './helpers.mjs';

const start = Date.parse('2026-07-08T09:00:00+08:00');
const iso = (minutes) => new Date(start + minutes * 60000).toISOString();

test('compact same-day previews preserve title, source and both times and can be matched', (t) => {
  const { db } = isolated(t);
  const id = preview(db, 'same-day', start);
  const task = db.decide(
    { id, action: 'task', title: '准备会议白板2', confidence: 'clear', dueAt: iso(90) },
    start,
  );
  assert.equal(task.remindAt, iso(60));
  const ack = db.claim(start);
  assert.equal(
    ack.text,
    '待办建议 · 准备会议白板2\n北京时间 2026/07/08 10:00 提醒，10:30 截止\n来源 示例群',
  );
  assert.ok(('[微信待办] ' + ack.text).length < 70);
  db.settle(ack.id, 'submitted');
  assert.equal(db.observeEcho('微信待办 ' + ack.text.slice(0, -1) + '…', start + 1000), false);
  assert.equal(db.observeEcho('微信待办 ' + ack.text, start + 2000), true);
});

test('Beijing time includes the second date across midnight and nonzero seconds only', () => {
  assert.equal(
    scheduleLabel('2027-01-01T00:10:00+08:00', '2026-12-31T15:40:30Z'),
    '北京时间 2026/12/31 23:40:30 提醒，2027/01/01 00:10 截止',
  );
  assert.equal(scheduleLabel(null, '2026-07-09T00:00:00+08:00'), '北京时间 2026/07/09 00:00 提醒');
  assert.equal(scheduleLabel(iso(50), null), '北京时间 2026/07/08 09:50 截止');
  assert.equal(scheduleLabel(null, null), '');
});

test('only queued reminders appear on the owner list and timed reminders come first', (t) => {
  const { db } = isolated(t);
  const a = preview(db, 'deadline', start);
  db.decide({ id: a, action: 'task', confidence: 'clear', title: '交简报', dueAt: iso(90) }, start);
  const b = db.addOwner('b', '稍后拿海报', 'local-context', start);
  db.decide({ id: b, action: 'task', title: '拿海报', remindAt: iso(10) }, start);
  const query = db.addOwner('q', '还有哪些待办', 'local-context', start);
  const tasks = db.list(query, start);
  assert.deepEqual(
    tasks.map((v) => [v.title, v.dueAt, v.remindAt]),
    [
      ['拿海报', null, iso(10)],
      ['交简报', iso(90), iso(60)],
    ],
  );
  for (let i = 0; i < 2; i++) db.settle(db.claim(start).id, 'accepted');
  const list = db.addOwner('list', '/list', 'local-context', start);
  ownerCommand(db, list, '/list', start, start);
  const msg = db.claim(start);
  assert.match(msg.text, /拿海报\n  北京时间 2026\/07\/08 09:10 提醒/);
  db.settle(msg.id, 'accepted');
  const alert = db.claim(start + 600000);
  db.settle(alert.id, 'submitted');
  assert.equal(db.list(query, start + 600000).find((r) => r.title === '拿海报').remindAt, null);
});

test('long lists respect the reply limit without truncating titles or times', (t) => {
  const { db } = isolated(t);
  for (let i = 0; i < 10; i++) {
    const id = preview(db, 'plan' + i, start);
    db.decide(
      {
        id,
        action: 'task',
        title: '画'.repeat(119) + i,
        confidence: 'clear',
        dueAt: iso(1500 + i),
        remindAt: iso(60 + i),
      },
      start,
    );
    db.settle(db.claim(start).id, 'accepted');
  }
  const id = db.addOwner('list-long', '/list', 'local-context', start);
  ownerCommand(db, id, '/list', start, start);
  const msg = db.claim(start).text;
  assert.ok(msg.length <= 1400);
  const count = msg.match(/• /gu).length;
  assert.equal(msg.match(/ 截止/gu).length, count);
  assert.ok(msg.endsWith('仅显示前 ' + count + ' 项。'));
});
