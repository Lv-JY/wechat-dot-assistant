import { Home } from '../src/home.mjs';
import { configureProjects, projectKey } from '../src/projects.mjs';
process.umask(0o077);
const mode = process.argv[2] || 'status';
if (!['on', 'off', 'status'].includes(mode)) throw Error('Usage: npm run projects -- on|off|status');
const home = new Home();
if (mode !== 'status') configureProjects(home, mode === 'on', process.argv[3]);
console.log(
  projectKey(home)
    ? '项目查询已启用，仅在本人明确询问时读取 Codex 侧栏的活跃项目名。'
    : '项目查询未启用。',
);
