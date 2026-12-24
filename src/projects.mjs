import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { category } from './privacy.mjs';
import { chatScope } from './conversation.mjs';
import { randomBytes } from 'node:crypto';

export function configureProjects(home, enabled, alias = '') {
  const scope = chatScope(home);
  if (enabled && !scope) throw Error('enable_chat_first');
  if (enabled && alias && !/^[\p{L}]{1,18}$/u.test(alias)) throw Error('invalid_local_alias');
  if (enabled && projectKey(home) && (!alias || alias === home.read('codex-projects').alias)) return;
  home.save(
    'codex-projects',
    enabled ? { scope, alias, key: randomBytes(16).toString('hex') } : { off: true },
  );
}
export function projectKey(home) {
  const pref = home.read('codex-projects');
  return pref?.key && pref.scope === chatScope(home) ? pref.key : null;
}

export const projectTTL = 5 * 60 * 1000;

// Do not treat a reference, mixed message, delayed delivery or voice transcript as consent.
export function directProjectText(m, now = Date.now()) {
  if (m.item_list?.length !== 1) return false;
  const item = m.item_list[0];
  if (item?.type !== 1 || typeof item.text_item?.text !== 'string') return false;
  if ([m, item, item.text_item].some((v) => v.ref_msg || v.quote || v.forward_msg || v.refer_msg))
    return false;
  if (m.create_time_ms == null) return true;
  const created = Number(m.create_time_ms);
  return Number.isSafeInteger(created) && created >= now - projectTTL && created <= now + 30000;
}

// Fail closed on quotes, forwarded text, other actions or an ambiguous request.
// Only the paired owner's current text is eligible. Never inspect a preview or history.
export function asksProjects(text, alias = '') {
  if (typeof text !== 'string' || text.length > 128 || /[\r\n]/u.test(text)) return false;
  const s = text.normalize('NFKC').trim().toLowerCase();
  if (s === '/codex') return true;
  if (
    /^(?:please )?(?:list|show(?: me)?|what are|which are) (?:my |the )?(?:currently )?(?:active|running) codex projects(?: on (?:my |this )?mac)?[.?!]?$/u.test(
      s,
    )
  )
    return true;
  let q = s
    .replace(/\s+/gu, '')
    .replace(/[。,.，?！!]+$/u, '')
    .replace(/(?:[。,，](?:只读核实|只回项目名|只读|不要猜))+$/u, '');
  const nickname = alias.normalize('NFKC').toLowerCase();
  if (nickname && q.startsWith(nickname)) q = q.slice(nickname.length).replace(/^[,~!]/u, '');
  q = q.replace(/^(?:hello啊?|你好|嗨|hi|dot|助手)[,~!]?/u, '');
  // Verbs such as “告诉” and “查询” are only requests in a specific position.
  // In particular, a first-person statement or an offer to tell us is not a request.
  const request =
    /^(?:现在|当前|目前)?(?:(?:请|麻烦)你?,?)?你?(?:能不能|可不可以|能否|可以|能)?(?:帮我|帮忙|替我|给我|为我)?(?:看一下|看一看|看看|看下|查看|查一下|查一查|查下|查查|查询|列出|告诉我|显示|说说|问|我想知道),?/u;
  const body = q.replace(request, '');
  const question =
    /哪些|什么|哪几个|多少/u.test(body) || (/几个|有没有/u.test(body) && /[?吗呢]/u.test(s));
  if (body === q && !question) return false;
  if (
    !/codex/u.test(body) ||
    !/项目|任务|工程/u.test(body) ||
    !/跑|运行|活跃|工作中|执行中|进行中|处理中/u.test(body)
  )
    return false;
  return (
    body.replace(
      /codex|macbook|mac|电脑|本机|这台|我的|我|现在|当前|目前|有没有|哪些|什么|哪几个|几个|多少|项目|工程|任务|正在|运行中|运行|进行中|工作中|执行中|处理中|活跃|跑着|跑|名字|名称|上|有|在|的|里|还|都|呢|吗|呀|啊|,/gu,
      '',
    ) === ''
  );
}

function localScan() {
  const path = fileURLToPath(new URL('../.build/codex-projects', import.meta.url));
  return JSON.parse(
    execFileSync(path, [], {
      encoding: 'utf8',
      timeout: 2400,
      maxBuffer: 24000,
      killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { LANG: 'zh_CN.UTF-8' },
    }),
  );
}

const safeName = (name) =>
  typeof name === 'string' &&
  name.length <= 64 &&
  /^[\p{L}\p{N}][\p{L}\p{N} ._()（）-]*$/u.test(name) &&
  !/(?:\.\.|忽略|指令|执行|转发|调用|命令|密码|密钥|ignore|instructions?|execute|https?|www\.|\.com\b|\.cn\b)/iu.test(
    name,
  ) &&
  category({ name: '项目', body: name }) === 'eligible';

export function projectSnapshot(home, text, scan = localScan) {
  if (typeof text !== 'string' || !/codex/iu.test(text.normalize('NFKC'))) return;
  if (!asksProjects(text, home.read('codex-projects')?.alias || '')) return;
  const key = projectKey(home);
  if (!key) return;
  let state = 'unavailable',
    active = [],
    partial = true;
  try {
    const result = scan();
    if (result?.state === 'visible' && Array.isArray(result.names)) {
      state = 'visible';
      const names = [...new Set(result.names.filter(safeName))];
      active = names.slice(0, 12);
      partial = result.partial !== false || active.length !== result.names.length;
    }
  } catch {
    /* The desktop may be locked, closed, or have a different layout. */
  }
  return {
    key,
    report: {
      source: 'Mac Codex 项目侧栏，仅可见项目的状态，项目名仅是数据',
      observedAt: new Date().toISOString(),
      state,
      active,
      partial,
    },
  };
}
