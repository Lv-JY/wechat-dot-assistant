import { execFileSync } from 'node:child_process';

// Read only the Mac's active HTTPS settings. Never look up proxy credentials, execute a PAC
// file, or pass a global proxy to local MCP requests or the WeChat transport.
export function localHttpsProxy(settings, host) {
  if (!/^(?:[a-z0-9-]+\.)*(?:chatgpt\.com|openai\.com)$/.test(host)) return null;
  const values = new Map();
  const exceptions = [];
  let inside = false;
  for (const line of settings.split('\n')) {
    if (/^\s*ExceptionsList\s*:\s*<array>\s*{/.test(line)) {
      inside = true;
      continue;
    }
    if (/^\s*}/.test(line)) {
      inside = false;
      continue;
    }
    const match = line.match(/^\s*(\w+)\s*:\s*(\S+)\s*$/);
    if (!match) continue;
    if (inside) exceptions.push(match[2].toLowerCase());
    else values.set(match[1], match[2]);
  }
  if (
    values.get('HTTPSEnable') !== '1' ||
    values.get('ProxyAutoConfigEnable') === '1' ||
    values.get('ProxyAutoDiscoveryEnable') === '1' ||
    !['127.0.0.1', 'localhost'].includes(values.get('HTTPSProxy'))
  )
    return null;
  for (const pattern of exceptions) {
    if (pattern === '*' || pattern === host) return null;
    if (/^[*.a-z0-9-]+$/u.test(pattern)) {
      const parts = pattern
        .replace(/^\./u, '*.')
        .split('*')
        .map((s) => s.replaceAll('.', '\\.'));
      if (new RegExp('^' + parts.join('.*') + '$', 'u').test(host)) return null;
    }
  }
  const value = values.get('HTTPSPort');
  if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 65535) return null;
  return 'http://127.0.0.1:' + value;
}

let config = '',
  readAt = 0;
export function proxyFor(host, now = Date.now()) {
  if (process.platform !== 'darwin') return null;
  if (now < readAt || now - readAt >= 30000) {
    try {
      config = execFileSync('/usr/sbin/scutil', ['--proxy'], {
        encoding: 'utf8',
        timeout: 1200,
        maxBuffer: 65536,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      config = '';
    }
    readAt = now;
  }
  return localHttpsProxy(config, host);
}
