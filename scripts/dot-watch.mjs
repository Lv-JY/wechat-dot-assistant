import { readFileSync } from 'node:fs';
import { Home } from '../src/home.mjs';
import { configureWatch, watchConfig } from '../src/notices.mjs';

process.umask(0o077);
const mode = process.argv[2] || 'status';
const active = mode === 'on' || mode === 'text';
if (!['on', 'text', 'off', 'status'].includes(mode) || (active && !process.argv[3]))
  throw Error('Usage: wxd dot-watch on|text <Dot name> | off | status');
const home = new Home();
if (mode !== 'status')
  configureWatch(
    home,
    active ? (process.argv[3] === '--stdin' ? readFileSync(0, 'utf8').trim() : process.argv[3]) : false,
    mode === 'text',
  );
const watch = watchConfig(home);
console.log(
  watch?.text
    ? '正文补发已开。请在 Mac 中打开指定 Dot 私聊并停在末尾。仅补发能确认的新回复，只有未读标记时仅作提示。'
    : watch
      ? '备用提醒已开。请在 Mac 上打开一次指定 Dot 的私聊并停在末尾。只识别新消息标记，不读正文。'
      : '备用提醒未开启。',
);
