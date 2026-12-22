import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { Home } from '../src/home.mjs';
import { Store } from '../src/store.mjs';
import { lock, scope } from '../src/service.mjs';
import { isolated, now, preview } from './helpers.mjs';
const minute = 60000;
const iso = (t) => new Date(t).toISOString();

test('new installations default to counts only and reject unsafe data directories', (t) => {
  const { root, home } = isolated(t);
  assert.deepEqual(scope(home), { enabled: false, allow: [], deny: [] });
  home.save('config', { enabled: true, allow: 'all', deny: [] });
  assert.equal(scope(home).enabled, false);
  assert.equal(statSync(join(root, 'device.key')).mode & 0o777, 0o600);
  chmodSync(root, 0o755);
  assert.throws(() => new Home(root), /private directory/);
});
test('authenticated encrypted payloads reject tampering or swapping records', (t) => {
  const { home } = isolated(t);
  const box = home.pack('scope1', { preview: '秘密示例' });
  assert.throws(() => home.unpack('scope2', box));
  assert.deepEqual(home.unpack('scope1', box), { preview: '秘密示例' });
  box[box.length - 1] ^= 1;
  assert.throws(() => home.unpack('scope1', box));
});
test('process lock excludes a second receiver and releases normally', (t) => {
  const { home } = isolated(t);
  const release = lock(home);
  assert.throws(() => lock(home), /already_running/);
  release();
  lock(home)();
});
test('sensitive or repeated payloads are discarded and owner context stays private', (t) => {
  const { db } = isolated(t);
  assert.equal(db.addPreview({ name: '示例', text: '验证码 123456' }), null);
  assert.equal(db.addOwner('1', '登录验证码', 'c'), null);
  const id = db.addOwner('2', '列出任务', 'do-not-export');
  assert.equal(db.addOwner('2', '列出任务', 'do-not-export'), null);
  assert.deepEqual(
    db.pending().map((e) => e.id),
    [id],
  );
  for (const result of [db.pending(), db.read(id), db.report()])
    assert.doesNotMatch(JSON.stringify(result), /do-not-export/);
  assert.throws(() => db.read(id, Date.now() + 86400001), /expired_or_unknown/);
});
test('a preview cannot read tasks, complete work, send replies or set a target', (t) => {
  const { db } = isolated(t);
  const id = preview(db, 'hello', now);
  assert.throws(() => db.list(id, now), /owner_request_required/);
  for (const action of ['done', 'reply'])
    assert.throws(() => db.decide({ id, action }, now), /untrusted_preview/);
  assert.throws(
    () =>
      db.decide(
        { id, action: 'task', title: '交稿', confidence: 'confirm', dueAt: iso(now + minute) },
        now,
      ),
    /confirm_uncertain_time/,
  );
  assert.throws(
    () => db.decide({ id, action: 'task', title: '验证码 123456', confidence: 'clear' }, now),
    /invalid_title/,
  );
  assert.equal(db.report().activeTasks, 0);
  assert.deepEqual(db.decide({ id, action: 'skip' }, now), { status: 'skip' });
  assert.deepEqual(db.decide({ id, action: 'task' }, now), { alreadyHandled: true, status: 'skip' });
  assert.equal(db.claim(now), undefined);
});
test('one reminder per decision, task de-duplication, later due alert, and valid local times', (t) => {
  const { db } = isolated(t);
  const id = preview(db, 'a', now);
  const dueAt = iso(now + 90 * minute);
  const args = { id, action: 'task', title: '发简报', confidence: 'clear', dueAt };
  const created = db.decide(args, now);
  assert.equal(created.remindAt, iso(now + 60 * minute));
  assert.equal(db.decide(args, now).alreadyHandled, true);
  const second = preview(db, 'b', now);
  assert.equal(db.decide({ ...args, id: second }, now).duplicate, true);
  assert.equal(db.report().activeTasks, 1);
  const ack = db.claim(now);
  assert.match(ack.text, /发简报/);
  assert.equal(ack.context, null);
  db.settle(ack.id, 'accepted');
  assert.equal(db.claim(now + 59 * minute), undefined);
  const due = db.claim(now + 60 * minute);
  assert.match(due.text, /到时提醒/);
  db.settle(due.id, 'accepted');
  assert.equal(db.claim(now + 90 * minute), undefined);
  assert.deepEqual(db.report().out, { accepted: 2 });
});
test('only pending owner request can close an item, which cancels future reminders', (t) => {
  const { db } = isolated(t);
  const id = preview(db, 'a', now);
  const created = db.decide(
    { id, action: 'task', confidence: 'clear', title: '拿海报', remindAt: iso(now + 20 * minute) },
    now,
  );
  const ack = db.claim(now);
  db.settle(ack.id, 'accepted');
  const owner = db.addOwner('owner', '海报已完成', 'chat-context', now);
  const list = db.list(owner, now);
  assert.equal(list.length, 1);
  assert.equal(list[0].taskId, created.taskId);
  assert.throws(() => db.decide({ id: owner, action: 'done', taskId: 'missing' }, now), /unknown_task/);
  db.decide({ id: owner, action: 'done', taskId: created.taskId }, now);
  assert.throws(() => db.list(owner, now), /owner_request_required/);
  const ab = db.claim(now);
  assert.match(ab.text, /已完成/);
  assert.equal(ab.context, 'chat-context');
  assert.equal(db.claim(now + 120 * minute), undefined);
  assert.equal(db.report().out.cancelled, 1);
});
test('reject bad dates and untrusted replies atomically', (t) => {
  const { db } = isolated(t);
  const id = db.addOwner('1', '提醒我交作业', 'context', now);
  for (const v of ['tomorrow', '2027-02-01T12:25', '2000-01-01T12:25:00Z', '2200-01-01T00:00:00Z']) {
    assert.throws(
      () => db.decide({ id, action: 'task', title: '交作业', dueAt: v }, now),
      /invalid_date/,
    );
  }
  assert.throws(
    () =>
      db.decide(
        {
          id,
          action: 'task',
          title: '交作业',
          dueAt: iso(now + minute),
          remindAt: iso(now + 10 * minute),
        },
        now,
      ),
    /reminder_after_due/,
  );
  assert.throws(
    () => db.decide({ id, action: 'reply', reply: 'https://example.org' }, now),
    /unsafe_output/,
  );
  assert.equal(db.read(id, now).status, 'pending');
  assert.equal(db.report().activeTasks, 0);
  assert.equal(db.claim(now), undefined);
});
test('recover without automatically resending a possibly transmitted message', (t) => {
  const { db, home } = isolated(t);
  const id = db.addOwner('1', '还有几项待办', 'context', now);
  db.decide({ id, action: 'reply', reply: '没有待办。' }, now);
  assert.ok(db.claim(now));
  db.close();
  const other = new Store(home);
  assert.equal(other.report().out.uncertain, 1);
  assert.equal(other.claim(now + minute), undefined);
  other.close();
});
test('encrypted storage contains no plaintext or sensitive labels and expires content', (t) => {
  const { db, home, root } = isolated(t);
  const phrase = 'confidential-demo-message';
  home.save('ilink', { token: phrase });
  const id = db.addOwner('1', phrase, 'hidden-context', now);
  db.decide({ id, action: 'task', title: phrase }, now);
  db.set('cursor', phrase);
  for (const name of readdirSync(root)) {
    const p = join(root, name);
    if (statSync(p).isFile()) {
      const bytes = readFileSync(p);
      assert.equal(bytes.includes(Buffer.from(phrase)), false);
      assert.equal(bytes.includes(Buffer.from('hidden-context')), false);
    }
  }
  db.prune(now + 86400001);
  assert.equal(db.report().events, 0);
  assert.equal(db.report().activeTasks, 1);
  assert.deepEqual(db.report().out, {});
});
