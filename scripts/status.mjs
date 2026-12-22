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
      '· Dot 订阅',
      status.subscription.active ? '有效' : '未连接',
    );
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
