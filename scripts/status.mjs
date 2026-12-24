import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { homeDir } from '../src/home.mjs';
try {
  const status = JSON.parse(readFileSync(join(homeDir(), 'run', 'status.json'), 'utf8'));
  const alive = status.mode !== 'stopped' && Math.abs(Date.now() - Date.parse(status.updated)) < 20000;
  if (process.argv.includes('--json')) console.log(JSON.stringify({ alive, ...status }, null, 2));
  else {
    const r = status.reader;
    console.log(
      '服务',
      alive ? '运行中' : '已停止或状态过期',
      '·',
      status.mode,
      '·',
      new Date(status.updated).toLocaleString(),
    );
    console.log(
      '微信会话栏',
      r.lastState,
      '· 有效采样',
      r.ok,
      '/',
      r.frames,
      '· 预览变化',
      r.changed + r.fresh,
      '· 通过筛选',
      r.eligible,
      '· 测试标记',
      r.markers,
    );
    console.log(
      '私有隧道',
      status.tunnel,
      '· 微信机器人',
      status.bot.state,
      status.bot.hasContext ? '本人私聊可用' : '需发 /ping',
      '· Dot 订阅',
      status.subscription.active ? '有效' : '未连接',
    );
    if (status.previews) {
      const p = status.previews;
      console.log(
        '近 24 小时预览（含测试）',
        '· 无需提醒',
        p.skipped,
        '· 提取事项',
        p.tasks,
        '· 待送达',
        p.waiting,
        '· 待分析',
        p.analyzing,
        '· 暂停投递',
        p.stopped,
      );
    }
    if (status.chat?.enabled)
      console.log(
        '本人连续对话已开启 · 近 24 小时请求',
        status.chat.requests,
        '· 已答',
        status.chat.replies,
        '· 待处理',
        status.chat.pending,
        '· 本次附带上下文',
        status.mcp?.contextReads || 0,
      );
    if (status.projectLookup) console.log('Codex 活跃项目 · 仅本人明确询问时读取侧栏');
    if (status.activity?.enabled) {
      const a = status.activity;
      console.log(
        a.text ? 'Dot 正文补发' : 'Dot 备用提醒',
        a.state,
        '· 发现',
        a.detected,
        '· 工具已覆盖',
        a.covered,
        '· 待核对',
        a.waiting,
        '· 已补充',
        a.alerts,
      );
    }
    const sync = status.dotSync;
    if (sync?.enabled)
      console.log(
        sync.mode === 'full'
          ? 'Dot 完整私聊同步已开'
          : sync.mode === 'all'
            ? 'Dot 本人私聊同步已开'
            : 'Dot 主动通知入口已开',
        '· 已收到',
        sync.total,
        '· 排队',
        sync.queued,
        '· Mac 可见',
        sync.macVisible,
        '· 最近状态',
        sync.lastState || '尚无推送',
      );
    if (sync?.enabled) {
      const n = status.mcp?.notify;
      console.log(
        '本次启动后同步调用',
        n?.calls ?? 0,
        '· 已排队',
        n?.queued ?? 0,
        '· 其中仅提示',
        n?.protected ?? 0,
        '· 重复',
        n?.duplicate ?? 0,
        '· 拒绝',
        n?.rejected ?? 0,
      );
    }
    console.log(
      '最近事件',
      status.events,
      '· 已处理',
      status.analyzed,
      '· 未完成待办',
      status.activeTasks,
      '· 微信接口受理',
      status.out.accepted || 0,
      '· Mac 可见',
      status.macVisible || 0,
      '· 待核实',
      status.unverified || 0,
      '· 微信拒绝',
      status.out.rejected || 0,
    );
  }
  if (!alive) process.exitCode = 1;
} catch {
  console.error('没有可用的本机服务状态。');
  process.exitCode = 1;
}
