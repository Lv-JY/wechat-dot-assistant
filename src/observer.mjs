import { category } from './privacy.mjs';
import { createHmac, randomBytes } from 'node:crypto';

const timeLabel =
  /^(?:[0-2]?\d:[0-5]\d|(?:上午|下午|晚上|早上|中午|凌晨)\s*\d{1,2}:\d{2}|(?:昨天|前天|星期[日天一二三四五六]|周[日天一二三四五六]|Yesterday|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day)?)(?:\s+.*)?|(?:\d{4}[-/])?\d{1,2}[-/]\d{1,2}|\d{1,2}月\d{1,2}日(?:\s+.*)?|\d{1,2}:\d{2}\s*[AP]M)$/iu;
const flag = /^(?:已置顶|消息免打扰|免打扰|置顶|Pinned|Muted|Mute Notifications)$/iu;
const unread = /^\s*[\[【](\d{1,5})(?:\+)?\s*(?:条(?:消息)?|messages?)\s*[\]】]\s*/iu;

export function parseRow(row) {
  if (typeof row?.title !== 'string' || row.title.length > 16384) return;
  const lines = row.title
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  const name = lines.shift();
  if (!name || name.length > 200) return;
  // Only trust a session ID that identifies the row we are looking at.
  if (row.identifier && row.identifier !== 'session_item_' + name) return;
  while (flag.test(lines.at(-1))) lines.pop();
  if (lines.length < 2 || !timeLabel.test(lines.at(-1))) return;
  const stamp = lines.pop();
  while (flag.test(lines[0])) lines.shift();
  const joined = lines.join('\n');
  const count = Number(joined.match(unread)?.[1] || 0);
  const body = joined.replace(unread, '').trim();
  if (!body || /^\[(草稿|Draft)\]/iu.test(body)) return;
  return { name, stamp, count, body };
}

export function recent(stamp, now) {
  const match = stamp.match(/^(上午|下午|晚上|早上|中午|凌晨)?\s*(\d{1,2}):(\d\d)\s*([AP]M)?$/iu);
  if (!match) return false;
  let hours = Number(match[2]);
  const meridian = (match[1] || match[4] || '').toUpperCase();
  if (meridian) {
    if (hours > 12) return false;
    if (meridian === '中午' && hours === 11) hours = 11;
    else hours = (hours % 12) + (['下午', '晚上', '中午', 'PM'].includes(meridian) ? 12 : 0);
  }
  if (hours > 23 || Number(match[3]) > 59) return false;
  const clock = new Date(now);
  const elapsed =
    (clock.getHours() * 60 + clock.getMinutes() - hours * 60 - Number(match[3]) + 1440) % 1440;
  return elapsed <= 2 || elapsed === 1439;
}

// Failures count polling attempts, never incoming messages. Keep the state
// vocabulary fixed so no accessibility text can become a metric name or value.
const readerStates = new Set([
  'ok',
  'screen_locked',
  'no_session',
  'wechat_offline',
  'permission_required',
  'multiple_instances',
  'no_window',
  'no_sidebar',
  'empty_sidebar',
  'ambiguous_sidebar',
]);

export class Observer {
  constructor(options = {}, key = randomBytes(32)) {
    this.options = options;
    this.hash = (value) => createHmac('sha256', key).update(value).digest('hex').slice(0, 32);
    this.known = new Map();
    this.initial = true;
    this.lastGood = 0;
    this.metrics = {
      frames: 0,
      ok: 0,
      unavailable: 0,
      unavailableByReason: {},
      lastGoodAt: null,
      transitions: 0,
      gaps: 0,
      baseline: 0,
      rows: 0,
      invalid: 0,
      ambiguous: 0,
      fresh: 0,
      stale: 0,
      changed: 0,
      coalesced: 0,
      eligible: 0,
      sensitive: 0,
      robot: 0,
      placeholder: 0,
      excluded: 0,
      markers: 0,
      lastState: 'starting',
    };
    this.markers = new Set();
  }
  observe(frame, onBotEcho) {
    const m = this.metrics;
    const now = frame.sampledAt;
    if (!Number.isSafeInteger(now) || Math.abs(now) > 8.64e15 || !Array.isArray(frame.rows))
      throw new Error('invalid frame');
    m.frames++;
    const state = readerStates.has(frame.state) ? frame.state : 'other';
    if (m.lastState !== state && m.frames > 1) m.transitions++;
    m.lastState = state;
    if (state !== 'ok') {
      const counts = m.unavailableByReason;
      counts[state] = (counts[state] || 0) + 1;
      if (
        [
          'screen_locked',
          'wechat_offline',
          'no_session',
          'permission_required',
          'multiple_instances',
        ].includes(frame.state)
      )
        this.initial = true;
      m.unavailable++;
      return [];
    }
    m.ok++;
    if (this.lastGood && (now - this.lastGood > 10000 || now < this.lastGood)) {
      m.gaps++;
      this.initial = true;
    }
    this.lastGood = now;
    m.lastGoodAt = new Date(now).toISOString();
    const parsed = frame.rows.map(parseRow).filter(Boolean);
    m.rows += parsed.length;
    m.invalid += frame.rows.length - parsed.length;
    if (!parsed.length) return [];
    if (this.initial) this.known.clear();
    const names = new Map();
    for (const row of parsed) names.set(row.name, (names.get(row.name) || 0) + 1);
    const events = [];
    for (const row of parsed) {
      if (names.get(row.name) > 1) {
        m.ambiguous++;
        continue;
      }
      const id = this.hash(row.name),
        fp = this.hash(row.body);
      const old = this.known.get(id);
      this.known.set(id, { fp, count: row.count, stamp: row.stamp, at: now });
      if (this.initial) {
        m.baseline++;
        continue;
      }
      const same = old && old.fp === fp;
      const grew = old && row.count > old.count;
      if (same && !grew && (old.stamp === row.stamp || !recent(row.stamp, now))) continue;
      // Previously hidden or scrolled rows are not evidence of new messages on their own.
      if (!old && !recent(row.stamp, now)) {
        m.stale++;
        continue;
      }
      if (old && !recent(row.stamp, now)) {
        m.stale++;
        continue;
      }
      if (old && row.count < old.count && same) continue;
      if (old) m.changed++;
      else m.fresh++;
      const missed = grew ? Math.max(0, row.count - old.count - 1) : 0;
      m.coalesced += missed;
      const reason = category(row, this.options);
      m[reason]++;
      if (
        reason === 'robot' &&
        onBotEcho &&
        /^(?:微信\s*)?(?:claw[\s_-]*bot|机器人)$/iu.test(row.name.normalize('NFKC').trim())
      ) {
        onBotEcho(row.body, now);
      }
      if (reason !== 'eligible') continue;
      const marker = row.body.match(/\bWXD-TEST-[A-Z0-9]{1,8}\b/iu)?.[0];
      if (marker) {
        this.markers.add(this.hash(marker));
        m.markers = this.markers.size;
        continue;
      }
      events.push({
        id,
        fp,
        observedAt: now,
        missed,
        name: row.name,
        text: row.body.slice(0, 600),
        stamp: row.stamp,
        unread: row.count,
        maybeCut: row.body.length > 600 || /…$|\.{3}$/u.test(row.body),
      });
    }
    this.initial = false;
    if (this.known.size > 1024) {
      for (const [key, value] of this.known) if (now - value.at > 3600000) this.known.delete(key);
      while (this.known.size > 2048) this.known.delete(this.known.keys().next().value);
    }
    return events;
  }
}
