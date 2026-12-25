import { Home } from '../src/home.mjs';
import {
  configureProjects,
  configureProgress,
  configureBackground,
  backgroundEnabled,
  projectKey,
  progressEnabled,
} from '../src/projects.mjs';
process.umask(0o077);
const mode = process.argv[2] || 'status';
if (
  ![
    'on',
    'off',
    'status',
    'progress-on',
    'progress-off',
    'background-on',
    'background-off',
  ].includes(mode)
)
  throw Error(
    'Usage: npm run projects -- on [alias]|off|progress-on|progress-off|background-on|background-off|status',
  );
const home = new Home();
try {
  if (mode === 'background-on' || mode === 'background-off')
    configureBackground(home, mode === 'background-on');
  else if (mode === 'progress-on' || mode === 'progress-off')
    configureProgress(home, mode === 'progress-on');
  else if (mode !== 'status') configureProjects(home, mode === 'on', process.argv[3]);
  console.log(
    !projectKey(home)
      ? '项目查询未启用。'
      : progressEnabled(home)
        ? '项目查询和进度已启用。本人明确询问进展或结果时，可提供同一账号相关任务最近一条助手答复的脱敏要点。'
        : '项目查询已启用，仅在本人明确询问时读取 Codex 侧栏的活跃项目名。',
  );
  if (backgroundEnabled(home))
    console.log('锁屏或窗口隐藏时可查最近记录，不将记录视为实时运行状态。');
} catch (e) {
  const hint = {
    enable_chat_first: '请先开启本人连续对话。',
    enable_progress_first: '请先开启 Codex 进度与结果。',
    enable_projects_first: '请先开启 Codex 项目查询。',
    invalid_local_alias: '请使用不超过 18 个中英文字母的称呼。',
  };
  console.error(
    hint[e.message] || '无法核对本机 Codex 账号与近期任务，请检查桌面应用、账号与本地记录。',
  );
  process.exitCode = 1;
}
