import { Home } from '../src/home.mjs';
import { configureNotices, noticeMode } from '../src/notices.mjs';
process.umask(0o077);
const mode = process.argv[2] || 'status';
if (!['on', 'all', 'off', 'status'].includes(mode))
  throw Error('Usage: npm run dot-sync -- on|all|off|status');
const home = new Home();
if (mode !== 'status') configureNotices(home, mode === 'all' ? 'all' : mode === 'on');
const messages = {
  all: '本机已允许 Dot 同步本人 ChatGPT 私聊中的新消息。请刷新工具，保存本人私聊同步说明。敏感内容仅作提示。',
  updates: '已允许 Dot 同步主动提醒、进展和结果。请刷新工具，保存主动同步说明。',
  off: 'Dot 消息同步未开启。原有微信待办功能不受影响。',
};
console.log(messages[noticeMode(home)]);
