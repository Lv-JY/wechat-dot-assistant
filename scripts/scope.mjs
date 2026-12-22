import { Home } from '../src/home.mjs';
process.umask(0o077);
const [mode, ...names] = process.argv.slice(2);
const home = new Home();
const current = home.read('config') || { allow: [], deny: [], enabled: false };
if (mode === 'counts-only') current.enabled = false;
else if (mode === 'all-filtered') {
  current.enabled = true;
  current.allow = null;
} else if (mode === 'allow' || mode === 'deny') {
  if (
    !names.length ||
    !names.every((s) => s.trim() === s && s.length && s.length <= 200 && !/[\r\n]/.test(s))
  )
    throw Error('invalid name');
  current[mode] = [...new Set(names)];
  if (mode === 'allow') current.enabled = true;
} else {
  console.error(
    'Usage: npm run scope -- counts-only | all-filtered | allow <name> ... | deny <name> ...',
  );
  process.exit(1);
}
home.save('config', current);
console.log(
  '已在本机保存范围，重启服务生效。预览',
  current.enabled ? (current.allow === null ? '所有通过筛选的会话' : '仅指定会话') : '仅计数',
  '· 额外排除',
  current.deny.length,
  '项。',
);
