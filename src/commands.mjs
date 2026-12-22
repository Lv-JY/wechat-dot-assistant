// Explicit owner commands are available even when the cloud subscription is offline.
// The sidebar never calls this function. Other text stays pending for the connected Dot.
import { scheduleLabel } from './schedule.mjs';

export function ownerCommand(db, id, text, created, now = Date.now()) {
  const reply = (message) => db.decide({ id, action: 'reply', reply: message }, now);
  const active = (db.get('sub')?.expires || 0) > now;
  if (/^\/(?:ping|status|help)$/iu.test(text)) {
    const n = db.report().activeTasks;
    return reply(
      '私聊连接正常。Dot 订阅' +
        (active ? '已连接' : '尚未连接') +
        '，当前有 ' +
        n +
        ' 项待办。' +
        '\n/list 查看待办\n/remind 10 取快递\n/done 取快递\n' +
        (active ? '也可以直接用中文询问。' : '自然语言分析需先在 Dot 里订阅。'),
    );
  }
  if (/^\/list$/iu.test(text)) {
    const all = db.list(id, now);
    if (!all.length) return reply('当前没有未完成的待办。');
    const lines = [];
    for (const item of all.slice(0, 8)) {
      const timing = scheduleLabel(item.dueAt, item.remindAt);
      const line = '• ' + item.title + (timing ? '\n  ' + timing : '');
      if (lines.join('\n').length + line.length > 1370) break;
      lines.push(line);
    }
    if (all.length > lines.length) lines.push('仅显示前 ' + lines.length + ' 项。');
    return reply(lines.join('\n'));
  }
  const match = text.match(/^\/remind\s+([1-9]\d{0,2})\s+(.{1,120})$/iu);
  if (match) {
    const base = Number.isSafeInteger(created) && created <= now ? created : now;
    const when = base + Number(match[1]) * 60000;
    if (when <= now + 5000) return reply('提醒时间已到或已过，请重新指定。');
    return db.decide(
      { id, action: 'task', title: match[2].trim(), remindAt: new Date(when).toISOString() },
      now,
    );
  }
  const done = text.match(/^\/done\s+(.{1,120})$/iu);
  if (done) {
    const same = db.list(id, now).filter((x) => x.title === done[1].trim());
    if (same.length !== 1) return reply('没有找到唯一匹配项。请发送 /list 后核对完整标题。');
    return db.decide({ id, action: 'done', taskId: same[0].taskId }, now);
  }
  if (/^\/(?:remind|done|list)\b/iu.test(text)) return reply('请发送 /help 查看命令格式。');
  // A local receipt gives the owner an actionable response while retaining the message for Dot.
  if (!active) {
    db.queue(
      'offline:' + id,
      '已收到。Dot 尚未订阅，消息会在本机保留最多一天。可以先发 /help 使用本地待办。',
      now,
      now,
      null,
    );
  }
}
