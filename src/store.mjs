import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { lstatSync } from 'node:fs';
import { category } from './privacy.mjs';
import { canShowMail, mailDecision, finishMail } from './mail.mjs';
import { scheduleLabel } from './schedule.mjs';
import {
  chatScope,
  chatTopic,
  inputLimit,
  queueChatReply,
  personalKey,
  validPersonalReply,
} from './conversation.mjs';
import { groundedReply, projectKey, projectTTL } from './projects.mjs';
import { ProjectReplies } from './project-replies.mjs';
import { personalText } from './personal-text.mjs';
import { validFullNotice } from './notices.mjs';
import { relayKey } from './channel.mjs';
import { initRelay, logRelay, pruneRelay, relayEnvelope } from './relay.mjs';

const hour = 3600000,
  day = 24 * hour;
const safe = (s) =>
  typeof s === 'string' && s.trim() && category({ name: '个人待办', body: s }) === 'eligible';
const iso = (t) => (t ? new Date(t).toISOString() : null);
function parseTime(value, now) {
  if (!value) return null;
  if (typeof value !== 'string') throw Error('invalid_date');
  const t = Date.parse(value);
  const [year, month, date] = value.substring(0, 10).split('-').map(Number);
  if (date > new Date(Date.UTC(year, month, 0)).getUTCDate()) throw Error('invalid_date');
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
    !Number.isFinite(t) ||
    t < now - 60000 ||
    t > now + 366 * day
  )
    throw Error('invalid_date');
  return t;
}

// A one-shot importer must not run service startup, migrate tables, recover
// in-flight messages, or start another ClawBot consumer.
export class InboxConnection {
  constructor(home, { create = false, readOnly = false } = {}) {
    this.home = home;
    const path = join(home.root, 'inbox.sqlite');
    if (!create) {
      const st = lstatSync(path);
      if (!st.isFile() || st.uid !== process.getuid() || st.mode & 0o077)
        throw Error('unsafe_inbox');
    }
    this.db = new DatabaseSync(path, { readOnly });
    this.db.exec('PRAGMA busy_timeout=3000;');
  }
  run(sql, ...params) {
    return this.db.prepare(sql).run(...params);
  }
  one(sql, ...params) {
    return this.db.prepare(sql).get(...params);
  }
  all(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }
  tx(fn) {
    // The iLink batch and the local reply must commit with one cursor.
    if (this.db.isTransaction) {
      this.db.exec('SAVEPOINT local_action');
      try {
        const value = fn();
        this.db.exec('RELEASE local_action');
        return value;
      } catch (e) {
        this.db.exec('ROLLBACK TO local_action; RELEASE local_action');
        throw e;
      }
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const v = fn();
      this.db.exec('COMMIT');
      return v;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  set(k, v) {
    if (v === null) this.run('DELETE FROM settings WHERE k=?', k);
    else
      this.run('INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)', k, this.home.pack('db:' + k, v));
  }
  get(k) {
    const row = this.one('SELECT v FROM settings WHERE k=?', k);
    return row ? this.home.unpack('db:' + k, row.v) : null;
  }
  insertEvent(id, kind, data, t, chat = null) {
    const r = this.run(
      'INSERT OR IGNORE INTO events(id,kind,t,data,next,chat) VALUES (?,?,?,?,?,?)',
      id,
      kind,
      t,
      this.home.pack('evt:' + id, data),
      t,
      chat,
    );
    return r.changes ? id : null;
  }
  close() {
    this.db.close();
  }
}

export class Store extends InboxConnection {
  constructor(home) {
    super(home, { create: true });
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;');
    this.db.exec(
      [
        'CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY,v BLOB NOT NULL)',
        'CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY,kind TEXT NOT NULL,t INTEGER NOT NULL,data BLOB NOT NULL,next INTEGER,attempt INTEGER DEFAULT 0,delivered INTEGER,decision TEXT)',
        'CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY,source TEXT UNIQUE,tag TEXT,created INTEGER,title BLOB NOT NULL,due INTEGER,closed INTEGER)',
        'CREATE TABLE IF NOT EXISTS outgoing (id TEXT PRIMARY KEY,task TEXT,at INTEGER,created INTEGER,body BLOB NOT NULL,status TEXT NOT NULL)',
        'CREATE INDEX IF NOT EXISTS ix_events ON events(next,delivered)',
        'CREATE INDEX IF NOT EXISTS ix_outgoing ON outgoing(status,at)',
      ].join(';\n'),
    );
    if (!this.all('PRAGMA table_info(events)').some((col) => col.name === 'chat'))
      this.db.exec('ALTER TABLE events ADD COLUMN chat TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS ix_chat ON events(chat,t) WHERE chat IS NOT NULL');
    const columns = this.all('PRAGMA table_info(outgoing)').map((x) => x.name);
    if (!columns.includes('attempted'))
      this.db.exec('ALTER TABLE outgoing ADD COLUMN attempted INTEGER');
    if (!columns.includes('seen')) this.db.exec('ALTER TABLE outgoing ADD COLUMN seen INTEGER');
    // A crash after transmission has ambiguous delivery. Do not repeat it.
    this.db.exec("UPDATE outgoing SET status='uncertain' WHERE status='sending'");
    initRelay(this);
    this.projectReplies = new ProjectReplies(this);
    this.projectReplies.restore();
  }
  makeEvent(kind, unique, data, t = Date.now(), chat = null, snapshot = null) {
    const id = 'ev_' + this.home.digest(kind + ':' + unique).slice(0, 32);
    // A redelivered iLink message must not trigger another read of the desktop.
    if (kind === 'owner' && chat && snapshot) {
      if (this.one('SELECT id FROM events WHERE id=?', id)) return null;
      const projects = snapshot();
      if (projects) {
        const personal = projects.report.updates?.some((u) => u.summary && !safe(u.summary))
          ? personalKey(this.home)
          : null;
        data = { ...data, projects, ...(personal ? { personal } : {}) };
      }
    }
    const inserted = this.insertEvent(id, kind, data, t, chat);
    if (inserted && kind === 'owner' && data.projects)
      this.projectReplies.track(id, t, data.projects.report);
    return inserted;
  }
  addPreview(e) {
    if (category({ name: e.name, body: e.text }) !== 'eligible') return null;
    const dayNumber = Math.floor(
      (e.observedAt - new Date(e.observedAt).getTimezoneOffset() * 60000) / day,
    );
    return this.makeEvent(
      'preview',
      [e.id, e.fp, dayNumber, e.stamp, e.unread].join(':'),
      {
        source: e.name,
        preview: e.text,
        displayTime: e.stamp,
        possibleMissing: e.missed,
        truncated: e.maybeCut,
        direction: 'unknown',
      },
      e.observedAt,
    );
  }
  addOwner(unique, text, context, t = Date.now(), chat = null, snapshot = null, personal = null) {
    if (!context || !unique) return null;
    if (personal) {
      const scope = chatScope(this.home);
      if (
        !scope ||
        !chat?.startsWith(scope + '.') ||
        personal !== personalKey(this.home) ||
        !text ||
        personalText(text) !== text
      )
        return null;
    } else if (!safe(text)) return null;
    if (chat && text.length > inputLimit) throw Error('input_too_long');
    return this.makeEvent(
      'owner',
      unique,
      { request: chat ? text : text.slice(0, 1500), context, ...(personal ? { personal } : {}) },
      t,
      chat,
      snapshot,
    );
  }
  addRelay(unique, m, key, topic, now = Date.now()) {
    if (
      !unique ||
      !m.context_token ||
      !key ||
      key !== relayKey(this.home) ||
      topic !== chatTopic(this, chatScope(this.home))
    )
      return null;
    const { request, format } = relayEnvelope(m);
    return this.tx(() => {
      const id = this.makeEvent(
        'owner',
        unique,
        {
          request,
          context: m.context_token,
          personal: personalKey(this.home),
          relay: key,
          format,
        },
        now,
        topic,
      );
      if (id) logRelay(this, key, id, 'owner', now);
      return id;
    });
  }
  // Enrichment is optional and runs after the message and cursor are durable.
  // A crash or reader failure leaves a normal Dot conversation, never a hole.
  attachProjects(id, key, topic, snapshot) {
    if (!key || key !== relayKey(this.home) || topic !== chatTopic(this, chatScope(this.home)))
      return;
    const e = this.one(
      'SELECT t,data FROM events WHERE id=? AND chat=? AND decision IS NULL AND delivered IS NULL',
      id,
      topic,
    );
    if (!e || Date.now() - e.t >= projectTTL) return;
    const data = this.home.unpack('evt:' + id, e.data);
    if (data.relay !== key || data.projects || data.format?.replyOnly || data.format?.redacted)
      return;
    const projects = snapshot(data.request);
    if (
      !projects ||
      !projects.key ||
      projects.key !== projectKey(this.home) ||
      key !== relayKey(this.home)
    )
      return;
    const r = this.run(
      'UPDATE events SET data=? WHERE id=? AND chat=? AND decision IS NULL AND delivered IS NULL',
      this.home.pack('evt:' + id, { ...data, projects }),
      id,
      topic,
    );
    if (r.changes) this.projectReplies.track(id, e.t, projects.report);
  }
  lastContext(pairedAt, now = Date.now()) {
    if (!Number.isSafeInteger(pairedAt)) return null;
    const row = this.one(
      "SELECT id,data FROM events WHERE kind='owner' AND t>=? ORDER BY t DESC,rowid DESC LIMIT 1",
      Math.max(now - day, pairedAt),
    );
    if (!row) return null;
    return this.home.unpack('evt:' + row.id, row.data).context || null;
  }
  read(id, now = Date.now()) {
    const event = this.one('SELECT * FROM events WHERE id=? AND t>?', id, now - day);
    if (!event) throw Error('expired_or_unknown');
    if (event.chat && !event.decision) {
      const scope = chatScope(this.home);
      if (!scope || !event.chat.startsWith(scope + '.')) throw Error('chat_disabled');
    }
    const { context, projects, personal, relay, _mail, ...payload } = this.home.unpack(
      'evt:' + id,
      event.data,
    );
    if (_mail && event.decision) return { id, kind: event.kind, status: event.decision };
    if (_mail && !canShowMail(this, _mail, now))
      return { id, kind: event.kind, status: 'cancelled' };
    if (_mail?.notice)
      payload.mailGuidance =
        '本人已开启重要邮件提醒。请以 task 和 confirm 提交查看通知的建议，不填时间。本机仅提醒一次，不生成待办。不要另行调用同步。';
    if (relay) {
      if (relay !== relayKey(this.home) || event.chat !== chatTopic(this, chatScope(this.home)))
        return { id, kind: event.kind, status: 'cancelled' };
      payload.channel = 'private_relay';
    }
    if (projects && event.chat !== chatTopic(this, chatScope(this.home)))
      return { id, kind: event.kind, status: 'cancelled' };
    if (personal && personal !== personalKey(this.home))
      return { id, kind: event.kind, status: 'cancelled' };
    if (event.chat && !event.decision && projects?.key && projects.key === projectKey(this.home)) {
      payload.codexProjects =
        now >= event.t && now - event.t < projectTTL
          ? projects.report
          : { state: 'expired', active: [], partial: true };
    }
    return {
      id,
      kind: event.kind,
      observedAt: iso(event.t),
      status: event.decision || 'pending',
      ...payload,
    };
  }
  queue(
    id,
    text,
    when,
    now,
    task = null,
    context = null,
    projectGuard,
    personalProof,
    relayGuard,
    mailGuard,
  ) {
    if (
      relayGuard &&
      (relayGuard.key !== relayKey(this.home) ||
        relayGuard.topic !== chatTopic(this, chatScope(this.home)) ||
        !personalProof)
    )
      throw Error('chat_disabled');
    if (personalProof) {
      if (task || !validPersonalReply(this.home, id, text, personalProof))
        throw Error('unsafe_output');
    } else if (id.startsWith('dot:') && id.includes(':full-')) {
      if (task || context || !validFullNotice(this.home, id, text)) throw Error('unsafe_output');
    } else if (!safe(text) || text.length > 1400) throw Error('unsafe_output');
    this.run(
      'INSERT OR IGNORE INTO outgoing(id,task,at,created,body,status) VALUES(?,?,?,?,?,?)',
      id,
      task,
      when,
      now,
      this.home.pack('out:' + id, {
        text,
        context,
        projectGuard,
        personalProof,
        relayGuard,
        mailGuard,
      }),
      'queued',
    );
  }
  queueReminder(id, text, when, now, { task = null, context = null, mailGuard } = {}) {
    this.queue(id, text, when, now, task, context, undefined, undefined, undefined, mailGuard);
  }
  pending(now = Date.now()) {
    return this.all(
      'SELECT id,kind,t FROM events WHERE t>? AND decision IS NULL ORDER BY kind ASC,t ASC LIMIT 25',
      now - day,
    ).map(({ id, kind, t }) => ({ id, kind, observedAt: iso(t) }));
  }
  list(id, now = Date.now()) {
    const ev = this.read(id, now);
    if (ev.kind !== 'owner' || ev.status !== 'pending' || ev.codexProjects || ev.format?.replyOnly)
      throw Error('owner_request_required');
    return this.all(
      `SELECT t.id,t.title,t.due,o.at AS remind_at FROM tasks t
       LEFT JOIN outgoing o ON o.id='due:'||t.id AND o.status='queued'
       WHERE t.closed IS NULL
       ORDER BY COALESCE(o.at,t.due) IS NULL,COALESCE(o.at,t.due),t.created DESC LIMIT 40`,
    ).map((r) => ({
      taskId: r.id,
      title: this.home.unpack('task:' + r.id, r.title),
      dueAt: iso(r.due),
      remindAt: iso(r.remind_at),
    }));
  }
  decide(input, now = Date.now(), source = 'dot') {
    const { id, action } = input;
    return this.tx(() => {
      const ev = this.read(id, now);
      if (ev.status !== 'pending') return { alreadyHandled: true, status: ev.status };
      const owner = ev.kind === 'owner';
      if (!['task', 'skip', 'reply', 'done'].includes(action)) throw Error('invalid_action');
      if (!owner && !['task', 'skip'].includes(action)) throw Error('untrusted_preview');
      if (owner && action === 'skip') throw Error('reply_required');
      let result = { status: action };
      const original =
        owner || ev.source === 'QQ邮箱'
          ? this.home.unpack('evt:' + id, this.one('SELECT data FROM events WHERE id=?', id).data)
          : null;
      const meta = original?._mail;
      const guard = meta?.epoch ? { owner: meta.owner, epoch: meta.epoch } : undefined;
      if (meta?.notice && action === 'task') {
        this.queueReminder('ack:' + id, '重要通知 · QQ邮箱\n' + ev.preview, now, now, {
          mailGuard: guard,
        });
        this.run("UPDATE events SET decision='notice',next=NULL WHERE id=?", id);
        finishMail(this, id, meta, 'notice');
        return { status: 'notice' };
      }
      input = mailDecision(meta, input, now);
      if ((original?.projects || ev.format?.replyOnly) && action !== 'reply')
        throw Error('reply_required');
      const context = original?.context ?? null;
      if (action === 'task') {
        const title = input.title?.trim();
        if (!safe(title) || title.length > 120 || /[\r\n]/u.test(title))
          throw Error('invalid_title');
        const due = parseTime(input.dueAt, now),
          requested = parseTime(input.remindAt, now);
        if (
          !owner &&
          (!['clear', 'confirm'].includes(input.confidence) ||
            (input.confidence === 'confirm' && (due || requested)))
        )
          throw Error('confirm_uncertain_time');
        if (due && requested && requested > due) throw Error('reminder_after_due');
        const tag = this.home.digest(
          JSON.stringify([owner ? 'owner' : ev.source, title.replace(/\s+/gu, ''), due, requested]),
        );
        const duplicate = this.one(
          'SELECT id FROM tasks WHERE tag=? AND closed IS NULL AND created>?',
          tag,
          now - day,
        );
        const taskId = duplicate?.id || 't_' + id.slice(3, 19);
        const confirm = !owner && input.confidence === 'confirm';
        const when = requested ?? (due ? Math.max(now, due - 30 * 60000) : null);
        const scheduled = !duplicate && when && when > now + 5000 ? when : null;
        if (!duplicate) {
          this.run(
            'INSERT INTO tasks(id,source,tag,created,title,due) VALUES(?,?,?,?,?,?)',
            taskId,
            id,
            tag,
            now,
            this.home.pack('task:' + taskId, title),
            due,
          );
          if (scheduled) {
            this.queueReminder(
              'due:' + taskId,
              '到时提醒 · ' + title + (due ? '\n' + scheduleLabel(due, null) : ''),
              scheduled,
              now,
              { task: taskId, mailGuard: guard ? { owner: guard.owner } : undefined },
            );
          }
        }
        if (owner || !duplicate) {
          const label = duplicate
            ? '已在待办中'
            : confirm
              ? '待确认'
              : owner
                ? '已记录'
                : '待办建议';
          const timing = scheduleLabel(due, scheduled);
          const note =
            label +
            ' · ' +
            title +
            (timing ? '\n' + timing : '') +
            (!owner
              ? '\n来源 ' +
                ev.source +
                (ev.truncated || ev.possibleMissing ? '（预览可能不完整）' : '')
              : '');
          this.queueReminder('ack:' + id, note, now, now, {
            task: taskId,
            context,
            mailGuard: guard,
          });
        }
        result = {
          status: 'task',
          taskId,
          duplicate: Boolean(duplicate),
          dueAt: iso(due),
          remindAt: iso(scheduled),
        };
      } else if (action === 'reply') {
        const topic = this.one('SELECT chat FROM events WHERE id=?', id).chat;
        if (topic) {
          if (original?.projects && !ev.codexProjects) throw Error('project_access_revoked');
          const report = ev.codexProjects;
          const guard =
            report && report.state !== 'expired'
              ? { key: original.projects.key, topic, until: Date.parse(ev.observedAt) + projectTTL }
              : undefined;
          const relay = original?.relay;
          const grounded = groundedReply(report, input.reply, Boolean(personalKey(this.home)));
          const answer = relay && source === 'dot' ? input.reply : grounded;
          if (guard) guard.local = source === 'local' || answer !== input.reply;
          const extra = relay && source === 'dot' && grounded !== answer ? grounded : undefined;
          queueChatReply(this, id, topic, answer, context, now, guard, relay, extra);
          if (relay)
            logRelay(this, relay, 'chat:' + chatScope(this.home) + ':' + id + ':', 'answer', now);
          if (report && source === 'dot') {
            if (extra) this.projectReplies.counts.supplemented++;
            if (answer !== input.reply) this.projectReplies.counts.corrected++;
            else this.projectReplies.counts.dot++;
          }
        } else this.queue('reply:' + id, input.reply, now, now, null, context);
      } else if (action === 'done') {
        const row = this.one('SELECT * FROM tasks WHERE id=? AND closed IS NULL', input.taskId);
        if (!row) throw Error('unknown_task');
        this.run('UPDATE tasks SET closed=? WHERE id=?', now, row.id);
        this.run("UPDATE outgoing SET status='cancelled' WHERE task=? AND status='queued'", row.id);
        this.queue(
          'reply:' + id,
          '已完成 · ' + this.home.unpack('task:' + row.id, row.title),
          now,
          now,
          null,
          context,
        );
      }
      this.run('UPDATE events SET decision=?,next=NULL WHERE id=?', action, id);
      finishMail(this, id, meta, action);
      return result;
    });
  }
  nextDelivery(now = Date.now()) {
    // Wait briefly for an earlier answer in this topic, without blocking other
    // conversations or preview analysis if the cloud stops responding.
    return this.one(
      `SELECT e.id,e.kind,e.t,e.attempt FROM events e
       WHERE e.t>? AND e.next<=? AND e.delivered IS NULL AND e.decision IS NULL
       AND NOT EXISTS (SELECT 1 FROM relay_log r WHERE r.ref=e.id AND r.kind='owner'
         AND (r.scope<>? OR e.chat IS NOT ?))
       AND (e.chat IS NULL OR NOT EXISTS (
         SELECT 1 FROM events p WHERE p.chat=e.chat AND p.rowid<e.rowid
           AND coalesce(p.delivered,p.t)>? AND (p.decision IS NULL OR
             (p.decision='reply' AND EXISTS (
               SELECT 1 FROM outgoing o WHERE o.id GLOB 'chat:*:'||p.id||':*' AND o.status IN ('queued','sending')
             )))
       ))
       ORDER BY e.kind,e.t,e.rowid LIMIT 1`,
      now - day,
      now,
      relayKey(this.home) || '',
      chatTopic(this, chatScope(this.home)),
      now - 90000,
    );
  }
  delivery(ev, outcome, now = Date.now()) {
    if (outcome === 'ok') {
      this.run(
        'UPDATE events SET delivered=?,next=NULL WHERE id=? AND delivered IS NULL AND decision IS NULL',
        now,
        ev.id,
      );
    } else {
      const next =
        outcome === 'permanent' || ev.attempt >= 17
          ? null
          : now + Math.min(3600000, 3000 * 2 ** ev.attempt);
      this.run(
        'UPDATE events SET attempt=attempt+1,next=? WHERE id=? AND delivered IS NULL AND decision IS NULL',
        next,
        ev.id,
      );
    }
  }
  resumeDelivery(now = Date.now()) {
    this.run(
      'UPDATE events SET next=? WHERE next>? AND delivered IS NULL AND decision IS NULL AND attempt BETWEEN 1 AND 17 AND t>?',
      now,
      now,
      now - day,
    );
  }
  claim(now = Date.now()) {
    return this.tx(() => {
      const r = this.one(
        "SELECT * FROM outgoing WHERE status='queued' AND at<=? ORDER BY at,rowid LIMIT 1",
        now,
      );
      if (!r) return;
      this.run("UPDATE outgoing SET status='sending',attempted=? WHERE id=?", now, r.id);
      return { id: r.id, ...this.home.unpack('out:' + r.id, r.body) };
    });
  }
  settle(id, status) {
    if (!['accepted', 'submitted', 'rejected', 'uncertain', 'cancelled'].includes(status))
      throw Error('invalid_status');
    this.run("UPDATE outgoing SET status=? WHERE id=? AND status='sending'", status, id);
  }
  // A local observation is independent of the API response and is not a phone read receipt.
  observeEcho(body, now = Date.now()) {
    const compact = (s) => s.normalize('NFKC').replace(/[\s\p{Cf}\[\]【】]/gu, '');
    const raw = compact(body);
    // A reply submitted before upgrading can surface under the previous name.
    const prefix = raw.match(/^(?:Dot|(?:拾事|微信待办)(?:本机查询·)?)/u)?.[0];
    if (!prefix) return false;
    const chat = prefix === 'Dot' || prefix.endsWith('本机查询·');
    const rest = raw.slice(prefix.length);
    const text = chat ? rest.replace(/^\d+\/\d+·/u, '') : rest;
    if (!text) return false;
    const recent = this.all(
      "SELECT id,body,seen FROM outgoing WHERE attempted>=? AND attempted<=? AND status IN ('sending','submitted','accepted','uncertain') ORDER BY attempted DESC LIMIT 51",
      now - 120000,
      now + 1000,
    );
    if (recent.length > 50) return false;
    const matches = recent.filter(
      (r) =>
        r.id.startsWith('chat:') === chat &&
        compact(this.home.unpack('out:' + r.id, r.body).text) === text,
    );
    if (matches.length !== 1 || matches[0].seen != null) return false;
    return (
      this.run('UPDATE outgoing SET seen=? WHERE id=? AND seen IS NULL', now, matches[0].id)
        .changes === 1
    );
  }
  prune(now = Date.now()) {
    const scope = chatScope(this.home);
    pruneRelay(this, now, chatTopic(this, scope));
    this.run(
      "UPDATE events SET decision='cancelled',next=NULL WHERE chat IS NOT NULL AND chat NOT GLOB ? AND decision IS NULL",
      scope ? scope + '.*' : '',
    );
    for (const event of this.all(
      'SELECT id,data FROM events WHERE chat IS NOT NULL AND decision IS NULL AND t>?',
      now - day,
    )) {
      const owner = this.home.unpack('evt:' + event.id, event.data);
      if (owner.personal && owner.personal !== personalKey(this.home))
        this.run(
          "UPDATE events SET decision='cancelled',next=NULL WHERE id=? AND decision IS NULL",
          event.id,
        );
    }
    this.run('DELETE FROM events WHERE t<?', now - day);
    this.run("DELETE FROM outgoing WHERE at<? AND status!='sending'", now - day);
    this.run('DELETE FROM tasks WHERE closed IS NOT NULL AND closed<?', now - 7 * day);
  }
  report() {
    const count = (table) => Number(this.one('SELECT COUNT(*) AS n FROM ' + table).n);
    const previews = this.one(
      "SELECT count(*) total,count(CASE WHEN decision='skip' THEN 1 END) skipped,count(CASE WHEN decision='task' THEN 1 END) tasks,count(CASE WHEN decision IS NULL AND delivered IS NULL THEN 1 END) waiting,count(CASE WHEN decision IS NULL AND delivered IS NOT NULL THEN 1 END) analyzing,count(CASE WHEN decision IS NULL AND delivered IS NULL AND next IS NULL THEN 1 END) stopped FROM events WHERE kind='preview'",
    );
    return {
      previews: { ...previews },
      events: count('events'),
      pending: count('events WHERE decision IS NULL'),
      waiting: count('events WHERE delivered IS NULL AND decision IS NULL'),
      analyzed: count('events WHERE decision IS NOT NULL'),
      activeTasks: count('tasks WHERE closed IS NULL'),
      macVisible: count('outgoing WHERE seen IS NOT NULL'),
      unverified: count("outgoing WHERE seen IS NULL AND status IN ('submitted','uncertain')"),
      out: Object.fromEntries(
        this.all('SELECT status,count(*) AS n FROM outgoing GROUP BY status').map((r) => [
          r.status,
          r.n,
        ]),
      ),
    };
  }
}
