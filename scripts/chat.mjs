import { Home } from '../src/home.mjs';
import { chatScope, configureChat, configurePersonal, personalKey } from '../src/conversation.mjs';

process.umask(0o077);
const mode = process.argv[2] || 'status';
if (!['on', 'off', 'personal-on', 'personal-off', 'status'].includes(mode))
  throw Error('Usage: npm run chat -- on|off|personal-on|personal-off|status');
const home = new Home();
if (mode === 'personal-on' || mode === 'personal-off')
  configurePersonal(home, mode === 'personal-on');
else if (mode !== 'status') configureChat(home, mode === 'on');
console.log(
  chatScope(home)
    ? '本人连续对话已开启。' +
        (personalKey(home) ? '本人文字问答允许普通链接和数字，尽量遮盖凭据。' : '使用标准筛选。')
    : '本机已关闭连续对话。原有待办和通知保留。',
);
