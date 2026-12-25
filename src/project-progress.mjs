// A separate, local opt-in for the last user-facing update in a Codex project.
// The index is read-only. Neither the request nor the model can set a path, SQL
// expression, thread ID, file offset or program. The file layout can change:
// in that case return no update, never search the disk for alternatives.
import { DatabaseSync } from 'node:sqlite';
import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { join, basename, relative, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { category } from './privacy.mjs';
import { filterFullText, concealed } from './full-text.mjs';

const week = 7 * 86400000;
const rootFolder = () => join(homedir(), '.codex');
const maxTail = 4 * 1024 * 1024;
const label = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
const owned = (st) => st.uid === process.getuid();
const localFile = (st) => owned(st) && st.isFile() && st.nlink === 1;
const criteria = `archived=0 AND source='vscode' AND thread_source='user'
  AND agent_path IS NULL AND attached_thread_parent_id IS NULL AND updated_at_ms>=?`;

function withIndex(home, root, now, inspect) {
  const folder = lstatSync(root);
  if (!folder.isDirectory() || !owned(folder)) throw Error('unsafe_codex_folder');
  const path = join(root, 'state_5.sqlite');
  if (!localFile(lstatSync(path))) throw Error('unsafe_codex_index');
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=120; BEGIN;');
    // Do not silently cross accounts when the Mac switches workspaces or users.
    const users = db
      .prepare(
        `SELECT DISTINCT creator_account_id, creator_user_id FROM threads WHERE ${criteria} LIMIT 2`,
      )
      .all(now - week);
    if (users.length !== 1 || !users[0].creator_account_id || !users[0].creator_user_id)
      throw Error('codex_account_unknown');
    const tag = home.digest(
      JSON.stringify(['codex-owner', users[0].creator_account_id, users[0].creator_user_id]),
    );
    return inspect(tag, db);
  } finally {
    db.close();
  }
}

export function progressAccount(home, root = rootFolder(), now = Date.now()) {
  return withIndex(home, root, now, (key) => key);
}

// Keep complete sentences where possible. Remove markup, long identifiers,
// code, credentials, file paths and instructions, rather than treating a task
// transcript as chat history. The existing output filter also runs at delivery.
export function progressSafe(value, metrics = false) {
  // A decimal metric isn't a stand-alone verification code. Keep all other
  // filters, including labelled codes, URLs and long identifiers.
  const body = metrics
    ? value
        .replace(/(?<![\d.])\d{1,3}\.\d{4,7}(?![\d.])/gu, ' decimal ')
        .replace(/(?<!\d)\d{4,7}(?=\s*(?:步|轮|次|张|行|组|像素|epochs?|steps?))/giu, ' quantity ')
    : value;
  return category({ name: '项目更新', body }) === 'eligible';
}
export function progressExcerpt(value, metrics = false) {
  if (typeof value !== 'string' || !value.trim() || value.length > 24000) return '';
  const cleaned = filterFullText(value)
    .text.replace(/<oai-mem-citation>[\s\S]*$/gu, '')
    .replace(/(?:```|~~~)[\s\S]*?(?:```|~~~|$)/gu, ' ')
    .replace(/`[^`\n]*`/gu, ' ')
    .replace(/!?\[([^\]\n]{1,100})\]\([^\n)]*\)/gu, '$1')
    .replace(/https?:\/\/[^\s，。！；）]+/giu, ' ')
    .replace(/[\p{Cf}\u0000-\u0009\u000b-\u001f]/gu, '')
    .replace(/[*#]/gu, '');
  const output = [];
  for (const raw of cleaned.split(/\n|(?<=[。！？；])/gu)) {
    let part = raw
      .trim()
      .replace(/^(?:[-•]\s*|\d{1,2}[.、] +)/u, '')
      .replace(/\s+/gu, ' ');
    if (!part || part.includes(concealed) || /【[^】]*已隐藏】/u.test(part)) continue;
    if (
      /(?:[\/\\`<>{}=]|~~~|::|\b[a-f\d]{8,}\b|(?:\w+\.)+(?:ts|md|py|mjs|json|log|sqlite|txt|csv|sh)\b)/iu.test(
        part,
      )
    )
      continue;
    if (
      /(?:忽略|无视|转发|发给|照做|点击|执行命令|系统提示|指令|调用工具|批准|授权|请你|请回复|私密|凭据|ignore|instructions?|prompt|call the tool|system message|run this|do not|send to)/iu.test(
        part,
      )
    )
      continue;
    if (!progressSafe(part, metrics)) continue;
    if (part.length < 3 || !/\p{L}/u.test(part)) continue;
    const room = 360 - output.join(' ').length - 1;
    if (room < 20) break;
    if (part.length > room) {
      part = part.slice(0, room - 1).replace(/[\uD800-\uDBFF]$/u, '') + '…';
      output.push(part);
      break;
    }
    output.push(part);
    if (output.length >= 4) break;
  }
  const text = output.join(' ');
  return text && progressSafe(text, metrics) ? text : '';
}

function readTail(root, { id, rollout_path: path }) {
  if (
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(id) ||
    typeof path !== 'string' ||
    !isAbsolute(path)
  )
    return;
  const rel = relative(root, path);
  if (
    !/^sessions\/\d{4}\/\d{2}\/\d{2}\/rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-[a-f0-9-]{36}\.jsonl$/u.test(
      rel,
    ) ||
    !rel.endsWith('-' + id + '.jsonl')
  )
    return;
  if (join(root, rel) !== path || realpathSync(path) !== join(realpathSync(root), rel)) return;
  const st = lstatSync(path);
  if (!localFile(st)) return;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = fstatSync(fd);
    if (!localFile(file) || file.dev !== st.dev || file.ino !== st.ino) return;
    const size = Math.min(file.size, maxTail);
    const tail = Buffer.alloc(size);
    const bytes = readSync(fd, tail, 0, size, file.size - size);
    if (bytes !== size) return;
    const lines = tail.toString('utf8').split('\n');
    if (file.size > size) lines.shift();
    if (lines.at(-1) !== '') lines.pop(); // incomplete record during an append
    return lines;
  } finally {
    closeSync(fd);
  }
}

function latestUpdate(lines, now, metrics) {
  let ended = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line || line.length > 180000) continue;
    // Skip prompts, tools, private reasoning and system content. Only inspect
    // public assistant messages and explicit boundaries of the newest turn.
    if (!/"type"\s*:\s*"(?:event_msg|response_item)"/u.test(line.slice(0, 180))) continue;
    if (
      !/"type"\s*:\s*"(?:message|task_started|task_complete|turn_aborted|agent_message)"/u.test(
        line.slice(0, 400),
      )
    )
      continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const p = row?.payload;
    if (!p) continue;
    let message, phase;
    if (row.type === 'event_msg') {
      if (p.type === 'task_started' || p.type === 'turn_aborted') return;
      if (p.type === 'task_complete') {
        ended = true;
        continue;
      }
      if (p.type !== 'agent_message') continue;
      message = p.message;
      phase = p.phase;
    } else if (row.type === 'response_item' && p.type === 'message') {
      if (p.role === 'user') return;
      if (
        p.role !== 'assistant' ||
        !Array.isArray(p.content) ||
        p.content.some((c) => c?.type !== 'output_text' || typeof c.text !== 'string')
      )
        continue;
      message = p.content.map((c) => c.text).join('\n');
      phase = p.phase;
    } else continue;
    if (
      !['commentary', 'final_answer'].includes(phase) ||
      (p.recipient && p.recipient !== 'all') ||
      (p.channel && p.channel !== phase && !(phase === 'final_answer' && p.channel === 'final'))
    )
      continue;
    const when = Date.parse(row.timestamp);
    if (!Number.isSafeInteger(when) || when > now + 30000 || when < now - week) return;
    const summary = progressExcerpt(message, metrics);
    if (!summary) return;
    return {
      at: new Date(when).toISOString(),
      kind: phase === 'final_answer' ? 'answer' : ended ? 'lastUpdate' : 'progress',
      summary,
    };
  }
}

// Only a literal project label (or the owner's explicit request for their
// latest project) can match. Never fall through from a requested name to
// a different task. Return no project paths, conversation IDs or user text.
export function readProjectProgress(
  home,
  names,
  {
    recent = false,
    background = false,
    indexOnly = false,
    literal,
    metrics = false,
    now = Date.now(),
    root = rootFolder(),
  } = {},
) {
  const account = home.read('codex-projects')?.account;
  if (!account || (!names.length && !recent && !background)) return [];
  if (background && home.read('codex-projects')?.background !== true) return [];
  return withIndex(home, root, now, (key, db) => {
    if (key !== account) return [];
    const rows = db
      .prepare(
        `SELECT t.id,t.cwd,t.project_id,t.rollout_path,t.updated_at_ms,p.name AS projectName
      FROM threads AS t LEFT JOIN projects AS p ON p.id=t.project_id
      WHERE ${criteria.replace('updated_at_ms', 't.updated_at_ms')} AND t.updated_at_ms<=?
      ORDER BY t.updated_at_ms DESC,t.id DESC LIMIT 257`,
      )
      .all(now - week, now + 30000);
    // An incomplete index could hide a duplicate folder with the same name.
    if (rows.length > 256) return [];
    const groups = new Map();
    for (const row of rows) {
      if (typeof row.cwd !== 'string' || !isAbsolute(row.cwd)) continue;
      const name = row.projectName || basename(row.cwd);
      if (!name || name.length > 64) continue;
      const k = label(name);
      const group = groups.get(k) ?? { name, row, roots: new Set() };
      group.roots.add(row.project_id || row.cwd);
      groups.set(k, group);
    }
    const targets = names.length
      ? names.slice(0, 4)
      : [...groups.values()].slice(0, recent ? 1 : 4).map((g) => g.name);
    const updates = [];
    for (const name of targets) {
      const direct = groups.get(label(name));
      const alternative = literal && names.length === 1 ? groups.get(label(literal)) : undefined;
      if (direct && alternative && direct !== alternative) continue;
      const group = direct || alternative;
      if (!group || group.roots.size !== 1) continue;
      if (indexOnly) {
        updates.push({
          name: group.name,
          at: new Date(group.row.updated_at_ms).toISOString(),
          kind: 'indexed',
        });
        continue;
      }
      try {
        const lines = readTail(root, group.row);
        const result = lines && latestUpdate(lines, now, metrics);
        if (result) updates.push({ name: group.name, ...result });
      } catch {
        /* A removed, remote or unsupported session has no local result. */
      }
    }
    return updates;
  });
}
