import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Home } from '../src/home.mjs';

process.umask(0o077);
const home = new Home();
const lock = join(home.run, 'service.pid');
const status = join(home.run, 'status.json');
const entry = fileURLToPath(new URL('../src/main.mjs', import.meta.url));
const cmd = process.argv[2];
function current() {
  try {
    const [s, nonce] = readFileSync(lock, 'utf8').split(' ');
    if (!/^\d+$/.test(s) || Number(s) <= 0 || !/^[0-9a-f]{24}$/.test(nonce)) return null;
    process.kill(Number(s), 0);
    return { pid: Number(s), nonce };
  } catch {
    return null;
  }
}
function ready() {
  try {
    const state = JSON.parse(readFileSync(status, 'utf8'));
    return current() && Date.now() - Date.parse(state.updated) < 20000 && state.mode !== 'stopped';
  } catch {
    return false;
  }
}
function signal(kind, instance) {
  const flag = join(home.run, kind + '-' + instance.nonce);
  if (!existsSync(flag)) writeFileSync(flag, '1', { flag: 'wx', mode: 0o600 });
}
async function launch() {
  if (current()) return console.log('服务已在运行。');
  const env = {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    WECHAT_DOT_HOME: home.root,
    LANG: process.env.LANG || 'zh_CN.UTF-8',
  };
  const child = spawn(process.execPath, [entry], {
    detached: true,
    stdio: 'ignore',
    cwd: home.root,
    env,
  });
  child.unref();
  for (let i = 0; i < 50; i++) {
    await wait(200);
    if (current()?.pid === child.pid && ready())
      return console.log('服务已启动。用 npm run status 查看连接状态。');
    if (child.exitCode !== null) break;
  }
  throw Error('启动失败，请用 npm start 查看诊断。');
}
async function stop() {
  const instance = current();
  if (!instance) return console.log('服务未在运行。');
  signal('stop', instance);
  for (let i = 0; i < 100; i++) {
    await wait(200);
    if (current()?.pid !== instance.pid) return console.log('服务已停止。');
  }
  throw Error('服务未响应。请检查运行进程，未向其他进程发送信号。');
}
try {
  if (cmd === 'stop' || cmd === 'restart') await stop();
  if (cmd === 'start' || cmd === 'restart') await launch();
  if (cmd === 'sample') {
    const instance = current();
    if (!instance || !ready()) throw Error('请先启动服务。');
    signal('sample', instance);
    console.log('已请求插入一条无待办的模拟事件。不会读取微信历史。');
  }
  if (!['start', 'restart', 'stop', 'sample'].includes(cmd))
    throw Error('Usage: node scripts/control.mjs start|restart|stop|sample');
} catch (e) {
  console.error(e.code ? '本机服务操作失败。' : e.message);
  process.exitCode = 1;
}
