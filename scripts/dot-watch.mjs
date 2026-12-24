import { readFileSync } from 'node:fs';
import { Home } from '../src/home.mjs';
import { configureWatch, watchConfig } from '../src/notices.mjs';

process.umask(0o077);
const mode = process.argv[2] || 'status';
if (!['on', 'off', 'status'].includes(mode) || (mode === 'on' && !process.argv[3]))
  throw Error('Usage: wxd dot-watch on <Dot name> | off | status');
const home = new Home();
if (mode !== 'status')
  configureWatch(
    home,
    mode === 'on'
      ? process.argv[3] === '--stdin'
        ? readFileSync(0, 'utf8').trim()
        : process.argv[3]
      : false,
  );
console.log(
  watchConfig(home)
    ? '备用提醒已开。请在 Mac 上打开一次指定 Dot 的私聊并停在末尾。只识别新消息标记，不读正文。'
    : '备用提醒未开启。',
);
