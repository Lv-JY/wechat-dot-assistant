import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Home } from '../src/home.mjs';
import { Store } from '../src/store.mjs';
import { Observer } from '../src/observer.mjs';
import { Weixin } from '../src/ilink.mjs';
import { Events } from '../src/events.mjs';
import { row, frame, incoming, paired, subscription } from './helpers.mjs';
test('2,000 simulated changes survive webhook retries and two SQLite restarts', () => {
  return stress();
});
async function stress() {
  const root = mkdtempSync(join(tmpdir(), 'wx-load-'));
  const home = new Home(root);
  const cred = paired(home);
  let db = new Store(home);
  let nDelivered = 0,
    requests = 0,
    nSent = 0,
    fail = 0,
    late = 0;
  const delivered = new Set();
  const observer = new Observer({}, home.key);
  let when = Date.now() - 250000;
  const now = when;
  const stamp = (time) =>
    [new Date(time).getHours(), new Date(time).getMinutes()]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
  const transport = async (url, h, body) => {
    const p = JSON.parse(body);
    if (p.type === 'verification')
      return { status: 200, data: JSON.stringify({ challenge: p.challenge }) };
    assert.deepEqual(Object.keys(p.data), ['id', 'kind']);
    if (++requests % 12 === 0) {
      fail++;
      return { status: 503 };
    }
    assert.equal(delivered.has(p.eventId), false);
    delivered.add(p.eventId);
    nDelivered++;
    return { status: 200 };
  };
  const wxApi = async (path, { body: { msg } }) => {
    assert.equal(msg.to_user_id, cred.owner);
    assert.equal(path, 'sendmessage');
    assert.ok(msg.context_token);
    nSent++;
    return { ret: 0 };
  };
  try {
    let events = new Events(db, transport),
      bot = new Weixin(home, db, wxApi);
    await events.subscribe(subscription(), now);
    db.tx(() => bot.receive(incoming('test', '/ping')));
    await bot.flush();
    const rows = Array.from({ length: 10 }, (_, j) => row('模拟会话' + j, '基准', stamp(now)));
    observer.observe(frame(rows, now));
    let total = 0;
    for (let i = 0; i < 200; i++) {
      when += 1000;
      for (let j = 0; j < 10; j++) {
        const content =
          j < 6
            ? '请确认事项 ' + i + ' 组 ' + j
            : j < 8
              ? '验证码 123456'
              : j === 8
                ? '[图片]'
                : '机器人：广告';
        rows[j] = row('模拟会话' + j, content, stamp(when), i + 1);
      }
      const input = frame(rows, when);
      const accepted = observer.observe(input);
      assert.equal(accepted.length, 6);
      assert.equal(observer.observe(input).length, 0);
      db.tx(() => {
        for (const e of accepted) {
          assert.ok(db.addPreview(e));
          assert.equal(db.addPreview(e), null);
          total++;
        }
      });
      if (i === 80 || i === 150) {
        db.close();
        db = new Store(home);
        events = new Events(db, transport);
        bot = new Weixin(home, db, wxApi);
      }
      for (let k = 0; k < 8; k++) await events.flush(when);
    }
    for (let k = 0; k < 100; k++) await events.flush((when += 1000));
    assert.equal(total, 1200);
    assert.equal(nDelivered, total);
    for (const id of delivered) {
      const choice = late++ % 20 === 0 ? 'task' : 'skip';
      const ev = db.read(id, when);
      const result = db.decide({ id, action: choice, confidence: 'clear', title: ev.preview }, when);
      assert.equal(result.status, choice);
      assert.equal(db.decide({ id, action: 'skip' }, when).alreadyHandled, true);
    }
    const max = when;
    for (let i = 0; i < 80; i++) {
      const r = db.claim(max);
      if (!r) break;
      db.settle(r.id, await bot.send(r));
    }
    const report = db.report();
    assert.equal(report.pending, 0);
    assert.equal(report.activeTasks, 60);
    assert.equal(report.out.accepted, 61);
    assert.equal(nSent, 61);
    assert.equal(fail, 109);
    assert.equal(report.out.queued || 0, 0);
    assert.equal(
      observer.metrics.sensitive + observer.metrics.robot + observer.metrics.placeholder,
      800,
    );
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
}
