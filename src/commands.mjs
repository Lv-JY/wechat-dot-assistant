// Explicit owner commands are available even when the cloud subscription is offline.
// The sidebar never calls this function. Other text stays pending for the connected Dot.
import { scheduleLabel } from './schedule.mjs';
import { chatState, newTopic, personalKey } from './conversation.mjs';
import { projectKey, progressEnabled } from './projects.mjs';

export const localCommand = (text) =>
  /^\/(?:ping|status|help|new)$/iu.test(text) || /^\/(?:remind|done|list)\b/iu.test(text);

const shortCount = (n) => (n > 999 ? '999+' : n);
export function ownerCommand(db, id, text, created, now = Date.now(), channels = () => ({})) {
  const reply = (message) => db.decide({ id, action: 'reply', reply: message }, now);
  const active = (db.get('sub')?.expires || 0) > now;
  if (/^\/new$/iu.test(text)) {
    if (!chatState(db, now).enabled) return reply('连续对话尚未开启。');
    newTopic(db);
    return reply('已开始新话题。下次不附上前面的微信问答，保留待办和 Dot 的记忆。');
  }
  if (/^\/(?:ping|status)$/iu.test(text)) {
    const state = channels();
    const { activeTasks, previews: p } = db.report();
    const reader =
      {
        ok: '会话栏可读',
        counts_only: '仅计数',
        no_window: '请打开 Mac 微信主窗口',
        screen_locked: 'Mac 已锁屏',
        wechat_offline: '请登录 Mac 微信',
        permission_required: '请在 Mac「权限引导」里核对微信权限',
      }[state.reader] || '请检查 Mac 微信列表';
    const cloud = !active
      ? 'Dot 未订阅'
      : state.tunnel !== 'ready'
        ? '云端连接未就绪'
        : p.stopped
          ? '部分预览已暂停投递'
          : p.waiting && /^(network_error|http_[345])/.test(state.delivery)
            ? '云端投递重试中'
            : 'Dot 已连接';
    const lines = [
      '私聊连接正常。' + reader + '，' + cloud + '。',
      '当前有 ' + shortCount(activeTasks) + ' 项待办。',
    ];
    if (/^\/status$/iu.test(text)) {
      const chat = chatState(db, now);
      if (chat.enabled)
        lines.push(
          '本人连续对话已开启，近一天已答 ' +
            shortCount(chat.replies) +
            '，待处理 ' +
            shortCount(chat.pending) +
            '。',
        );
      if (personalKey(db.home)) lines.push('本人私聊扩展已开启。');
      if (state.relay?.enabled) {
        const r = state.relay;
        lines.push(
          '双向私聊近一天收到 ' +
            shortCount(r.received) +
            ' 条，Dot 已读取 ' +
            shortCount(r.opened) +
            ' 条，已处理 ' +
            shortCount(r.answered) +
            ' 条。',
          '待投递 ' +
            shortCount(r.waiting) +
            '，未读取 ' +
            shortCount(r.awaitingRead) +
            '，等回复 ' +
            shortCount(r.awaitingReply) +
            '，投递暂停 ' +
            shortCount(r.stopped) +
            '。',
          '微信已提交 ' +
            shortCount(r.submitted) +
            ' 段，待核实 ' +
            shortCount(r.unconfirmed) +
            ' 段，主通道与补发匹配 ' +
            shortCount(r.matchedCopies) +
            ' 条。',
        );
      }
      if (projectKey(db.home)) {
        const q = state.projectQueries ?? db.projectReplies.counts;
        lines.push(
          'Codex 项目查询已开启。本次启动后查询 ' +
            shortCount(q.queries) +
            ' 次，追问 ' +
            shortCount(q.followUps) +
            ' 次，本机补答 ' +
            shortCount(q.local) +
            ' 次。',
        );
        lines.push(
          'Dot 原答 ' +
            shortCount(q.dot || 0) +
            ' 次，本机校正 ' +
            shortCount(q.corrected || 0) +
            ' 次。',
        );
        if (progressEnabled(db.home))
          lines.push('进度与结果已开启，附带近期答复 ' + shortCount(q.withUpdates || 0) + ' 次。');
      }
      lines.push(
        '近 24 小时的预览（含测试）',
        '无需提醒 ' +
          shortCount(p.skipped) +
          '，提取事项 ' +
          shortCount(p.tasks) +
          '，待送达 ' +
          shortCount(p.waiting) +
          '，待分析 ' +
          shortCount(p.analyzing) +
          '。',
      );
      if (state.dotSync?.enabled) {
        const sync = state.dotSync;
        lines.push(
          (sync.mode === 'full'
            ? 'Dot 完整私聊同步已开，收到 '
            : sync.mode === 'all'
              ? 'Dot 本人私聊同步已开，收到 '
              : 'Dot 主动通知入口已开，收到 ') +
            shortCount(sync.total) +
            ' 条，排队 ' +
            shortCount(sync.queued) +
            ' 条。',
        );
        const n = state.notify;
        if (state.activity?.enabled) {
          const a = state.activity;
          const mode =
            a.state === 'visible'
              ? '私聊窗口可见'
              : a.state === 'badge'
                ? '已识别未读标记'
                : a.state === 'screen_locked'
                  ? '屏幕已锁定'
                  : '请打开指定的 Dot 私聊并停在最新位置';
          lines.push(
            (a.text ? '正文补发 · ' : '备用提醒 · ') +
              mode +
              '，本次已补充 ' +
              shortCount(a.alerts) +
              ' 条。',
          );
        }
        lines.push(
          n?.calls
            ? '本次启动后调用 ' +
                shortCount(n.calls) +
                ' 次，排队成功 ' +
                shortCount(n.queued) +
                '，其中仅提示 ' +
                shortCount(n.protected) +
                '，重复 ' +
                shortCount(n.duplicate) +
                '，拒绝 ' +
                shortCount(n.rejected) +
                '。'
            : '本次启动后尚未收到 Dot 同步调用。',
        );
      }
      if (p.stopped) lines.push('可在 Dot 中要求补查未处理的微信事件。');
    } else lines.push('/status 详情 · /list 待办 · /help 用法');
    return reply(lines.join('\n'));
  }
  if (/^\/help$/iu.test(text)) {
    const n = db.report().activeTasks;
    return reply(
      '私聊连接正常。Dot 订阅' +
        (active ? '已连接' : '尚未连接') +
        '，当前有 ' +
        n +
        ' 项待办。' +
        '\n/status 查看连接和待分析数量\n/list 查看待办\n/remind 10 取快递\n/done 取快递\n' +
        (chatState(db, now).enabled ? '/new 换话题\n' : '') +
        (projectKey(db.home) ? '/codex 查看活跃项目，可在五分钟内追问“第二个呢”\n' : '') +
        (progressEnabled(db.home) ? '/codex progress 查进展，/codex latest 查最近任务答复\n' : '') +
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
    if (db.projectReplies?.waiting.has(id)) {
      db.projectReplies.tick(now);
      return;
    }
    db.queue(
      'offline:' + id,
      '已收到。Dot 尚未订阅，消息会在本机保留最多一天。可以先发 /help 使用本地待办。',
      now,
      now,
      null,
    );
  }
}
