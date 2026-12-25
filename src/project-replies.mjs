import { chatScope, chatTopic, queueChatReply } from './conversation.mjs';
import { relayKey } from './channel.mjs';
import { logRelay } from './relay.mjs';
import { projectKey, projectTTL, projectSummary } from './projects.mjs';

// An owner asking for status should get the same facts even if the event delivery
// stalls. This index contains no request or project text. The encrypted event is
// the authority. Dot and the timeout use the same atomic one-decision operation.
export const projectAnswerWait = 45000;
export const deliveredWait = 105000;
const longestWait = 150000;

export class ProjectReplies {
  constructor(db) {
    this.db = db;
    this.waiting = new Map();
    this.counts = {
      queries: 0,
      followUps: 0,
      local: 0,
      noData: 0,
      withUpdates: 0,
      recorded: 0,
      corrected: 0,
      supplemented: 0,
      dot: 0,
      opened: 0,
    };
  }
  restore(now = Date.now()) {
    const scope = chatScope(this.db.home);
    if (!scope || !projectKey(this.db.home)) return;
    const rows = this.db.all(
      "SELECT id,t,data FROM events WHERE kind='owner' AND decision IS NULL AND chat=? AND t>? AND t<=?",
      chatTopic(this.db, scope),
      now - projectTTL,
      now,
    );
    for (const row of rows) {
      const original = this.db.home.unpack('evt:' + row.id, row.data);
      if (original.projects) this.waiting.set(row.id, { at: row.t });
    }
  }
  track(id, at, report) {
    this.waiting.set(id, { at });
    this.counts.queries++;
    if (report.updates?.some((u) => u.summary)) this.counts.withUpdates++;
    if (report.followUp) this.counts.followUps++;
    if (report.state === 'recorded') this.counts.recorded++;
    else if (report.state !== 'visible') this.counts.noData++;
    this.counts.last = report.reason || report.state;
  }
  opened(id, now = Date.now()) {
    const pending = this.waiting.get(id);
    if (!pending || pending.openedAt) return;
    pending.openedAt = now;
    this.counts.opened++;
  }
  tick(now = Date.now()) {
    if (!this.waiting.size) return;
    const scope = chatScope(this.db.home);
    const topic = scope && chatTopic(this.db, scope);
    const key = projectKey(this.db.home);
    const offline = (this.db.get('sub')?.expires || 0) <= now;
    for (const [id, { at, openedAt }] of this.waiting) {
      const event = this.db.one(
        "SELECT chat,decision,data,delivered FROM events WHERE id=? AND kind='owner'",
        id,
      );
      if (!event || event.decision) {
        this.waiting.delete(id);
        continue;
      }
      const { projects, relay, context } = this.db.home.unpack('evt:' + id, event.data);
      if (!projects) {
        this.waiting.delete(id);
        continue;
      }
      if (
        relay &&
        relay === relayKey(this.db.home) &&
        event.chat === topic &&
        key === projects.key &&
        now - at >= projectTTL
      ) {
        // Expire the attachment without consuming an undelivered owner message.
        this.waiting.delete(id);
        continue;
      }
      if (
        !key ||
        (relay && relay !== relayKey(this.db.home)) ||
        key !== projects.key ||
        event.chat !== topic ||
        now < at ||
        now - at >= projectTTL
      ) {
        this.db.run(
          "UPDATE events SET decision='cancelled',next=NULL WHERE id=? AND decision IS NULL",
          id,
        );
        this.waiting.delete(id);
        continue;
      }
      // Webhook acknowledgement does not mean Dot has had its turn. A
      // follow-up can be scheduled later, especially during another reply.
      const scheduled = event.delivered ? event.delivered + deliveredWait : at + projectAnswerWait;
      const deadline = Math.min(
        at + longestWait,
        Math.max(scheduled, openedAt ? openedAt + 60000 : 0),
      );
      if (!offline && now < deadline) continue;
      if (relay) {
        // A slow project response must not close the conversation. Send at
        // most one labelled local reading, keeping the original event open.
        const aid = 'ev_' + this.db.home.digest('relay-local:' + id).slice(0, 32);
        const prefix = 'chat:' + scope + ':' + aid + ':';
        this.db.tx(() => {
          if (this.db.one('SELECT ref FROM relay_log WHERE ref=?', prefix)) return;
          const guard = { key, topic, until: at + projectTTL, local: true };
          const prefixText = offline ? 'Dot 暂时离线。' : '仍在等待 Dot 回复。';
          queueChatReply(
            this.db,
            aid,
            topic,
            prefixText + '\n' + projectSummary(projects.report),
            context,
            now,
            guard,
            relay,
          );
          logRelay(this.db, relay, prefix, 'support', now, this.db.home.digest('support:' + id));
          this.counts.local++;
        });
        this.waiting.delete(id);
        continue;
      }
      const result = this.db.decide(
        { id, action: 'reply', reply: projectSummary(projects.report) },
        now,
        'local',
      );
      if (!result.alreadyHandled) this.counts.local++;
      this.waiting.delete(id);
    }
  }
}
