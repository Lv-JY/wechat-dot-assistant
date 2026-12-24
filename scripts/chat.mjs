import { Home } from '../src/home.mjs';
import { chatScope, configureChat } from '../src/conversation.mjs';

process.umask(0o077);
const mode = process.argv[2] || 'status';
if (!['on', 'off', 'status'].includes(mode)) throw Error('Usage: npm run chat -- on|off|status');
const home = new Home();
if (mode !== 'status') configureChat(home, mode === 'on');
console.log(
  chatScope(home)
    ? '本机已允许本人连续对话。请确认 Dot 已更新现有订阅的私聊规则。'
    : '本机已关闭连续对话。原有待办和通知保留。',
);
