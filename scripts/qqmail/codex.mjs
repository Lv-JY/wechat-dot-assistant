import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

// Codex owns OAuth. The adapter talks to a local stdio App Server, opens an
// ephemeral MCP context and makes no model turn. It never reads the token store.
const readTools = new Set(['ListMessages', 'SearchMessages', 'GetMessage']);
export function checkConfig(q) {
  if (
    q?.url !== 'https://api.mail.qq.com/mcp' ||
    !q.enabled ||
    q.scopes?.length !== 1 ||
    q.scopes[0] !== 'mail:read' ||
    !Array.isArray(q.enabled_tools) ||
    !q.enabled_tools.includes('ListMessages') ||
    !q.enabled_tools.includes('GetMessage') ||
    q.enabled_tools.some((t) => !readTools.has(t)) ||
    q.default_tools_approval_mode !== 'prompt' ||
    q.bearer_token_env_var ||
    q.http_headers ||
    q.env_http_headers
  )
    throw Error('check_config');
}

export async function withMailbox(use, launch = spawn, signal) {
  if (signal?.aborted) throw Error('codex_timeout');
  const cwd = homedir();
  // A Finder-launched app does not inherit the user's interactive shell PATH.
  const installed = [
    join(cwd, '.local/bin/codex'),
    '/opt/homebrew/bin/codex',
    '/usr/local/bin/codex',
    '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
  ];
  const executable = launch === spawn ? installed.find(existsSync) || 'codex' : 'codex';
  const child = launch(executable, ['app-server', '--listen', 'stdio://'], {
    cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, RUST_LOG: 'off' },
  });
  const input = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const requests = new Map();
  let sequence = 0,
    stopped = false;
  function stop(code) {
    stopped = true;
    for (const done of requests.values()) done(null, code);
    requests.clear();
  }
  const exited = new Promise((resolve) => {
    child.once('error', () => {
      stop('codex_missing');
      resolve();
    });
    child.once('exit', () => {
      stop('codex_exit');
      resolve();
    });
  });
  const cancel = () => {
    stop('codex_timeout');
    child.kill('SIGTERM');
  };
  signal?.addEventListener('abort', cancel, { once: true });
  child.stdin.on('error', () => stop('codex_exit'));
  child.stdout.on('error', () => stop('codex_exit'));
  input.on('error', () => stop('codex_exit'));
  const send = (object) => child.stdin.write(JSON.stringify(object) + '\n');
  input.on('line', (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || message.id == null) return;
    if (message.method) {
      // No programmatic grants for server requests.
      send({ id: message.id, error: { code: -32601, message: 'Unsupported' } });
      return;
    }
    const done = requests.get(message.id);
    requests.delete(message.id);
    done?.(message.result, message.error ? 'codex_request_failed' : null);
  });
  function rpc(method, params) {
    if (stopped) throw Error('codex_exit');
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        requests.delete(id);
        reject(Error('codex_timeout'));
      }, 45000);
      requests.set(id, (value, code) => {
        clearTimeout(timer);
        if (code) reject(Error(code));
        else resolve(value);
      });
      send({ method, params, id });
    });
  }
  try {
    await rpc('initialize', {
      clientInfo: { name: 'wechat_dot_qqmail', version: '1.0.0' },
      capabilities: { experimentalApi: true, explicitGatewayOauth: true },
    });
    send({ method: 'initialized', params: {} });
    const { config } = await rpc('config/read', {
      cwd,
      includeLayers: false,
      excludeOrigins: true,
    });
    checkConfig(config?.mcp_servers?.qqmail);
    const { thread } = await rpc('thread/start', {
      ephemeral: true,
      cwd,
      sandbox: 'read-only',
      useSearchMcp: false,
    });
    const server = 'qqmail',
      threadId = thread.id;
    const { data } = await rpc('mcpServerStatus/list', {
      serverName: server,
      threadId,
      detail: 'toolsAndAuthOnly',
    });
    const q = data.find((s) => s.name === server);
    if (
      q?.authStatus !== 'oAuth' ||
      !q.tools?.ListMessages ||
      !q.tools?.GetMessage ||
      Object.keys(q.tools).some((t) => !readTools.has(t))
    )
      throw Error('check_login');
    // The bridge never needs SearchMessages, attachments, aliases or writes.
    return await use((tool, args) => {
      if (!['ListMessages', 'GetMessage'].includes(tool)) throw Error('unexpected_tool');
      return rpc('mcpServer/tool/call', { server, threadId, tool, arguments: args });
    });
  } finally {
    signal?.removeEventListener('abort', cancel);
    input.close();
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 2000);
    const hardLimit = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(timer);
    clearTimeout(hardLimit);
  }
}
