import { Home } from '../src/home.mjs';
import { configureNotices, noticeScope } from '../src/notices.mjs';

process.umask(0o077);
const mode = process.argv[2] || 'status';
if (!['on', 'off', 'status'].includes(mode)) throw Error('Usage: npm run dot-sync -- on|off|status');
const home = new Home();
if (mode !== 'status') configureNotices(home, mode === 'on');
console.log(
  noticeScope(home)
    ? '主动同步工具已开启，仅限当前配对本人。请在 ChatGPT 中刷新工具，并将同步说明发送给自己的 Dot。'
    : '主动同步工具未开启。原有微信待办功能不受影响。',
);
