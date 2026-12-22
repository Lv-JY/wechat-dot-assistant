// One-time, loopback-only form. Values are never logged or passed as command-line arguments.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { Home, equal } from '../src/home.mjs';
process.umask(0o077);
const home = new Home();
if (home.read('tunnel') && !process.argv.includes('--rotate')) {
  console.error('已有隧道配置。需要更换时请明确使用 --rotate。');
  process.exit(1);
}
const token = randomBytes(24).toString('hex');
const content =
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>微信待办 · 连接 Dot</title>' +
  '<style>body{font:16px/1.6 system-ui;background:#f3f5f2;color:#162d2b}main{box-sizing:border-box;max-width:570px;margin:9vh auto;padding:36px;background:white;border:1px solid #dce5df;border-radius:18px}h1{margin:6px 0;font-size:26px}b{color:#146950;font-size:13px}label{display:block;margin-top:20px;font-weight:600}input,button{font:inherit;width:100%;padding:10px 14px;border:1px solid #b8cac4;border-radius:8px;box-sizing:border-box}input{font:14px/1.7 ui-monospace,monospace;margin-top:6px}button{margin:26px 0 8px;background:#155e4e;color:white;cursor:pointer}small{color:#45625c}</style>' +
  '<main><b>WECHAT DOT ASSISTANT · 本机设置</b><h1>连接你的 Dot</h1><p>只接受 OpenAI 专用隧道和受限运行密钥。请勿填写账号密码、管理员密钥或微信令牌。</p>' +
  '<form autocomplete="off" method="post" action="/save"><input type="hidden" name="nonce" value="' +
  token +
  '">' +
  '<label>隧道 ID<input name="id" autocomplete="off" placeholder="tunnel_…" required></label>' +
  '<label>隧道运行密钥<input name="runtime" type="password" autocomplete="new-password" placeholder="仅 Tunnels → Use" required></label>' +
  '<button>加密保存到本机</button></form><small>仅监听 127.0.0.1。保存成功后此页面失效，密钥不会进入项目目录。</small></main></html>';
let host = '',
  locked = false;
const server = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Connection', 'close');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
  res.setHeader('Referrer-Policy', 'same-origin');
  const deny = (reason = 'host') => {
    res.statusCode = 403;
    res.end('已拒绝 ' + reason);
  };
  if (locked || req.headers.host !== host || req.socket.remoteAddress !== '127.0.0.1') return deny();
  if (req.method === 'GET' && req.url === '/') return res.end(content);
  if (
    req.method !== 'POST' ||
    req.url !== '/save' ||
    req.headers.origin !== 'http://' + host ||
    !req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')
  )
    return deny('origin');
  try {
    let body = '';
    for await (const data of req) {
      body += data;
      if (body.length > 4096) return deny();
    }
    const params = new URLSearchParams(body);
    if (locked || !equal(params.get('nonce'), token)) return deny('nonce');
    const id = (params.get('id') || '').trim(),
      key = (params.get('runtime') || '').trim();
    if (
      !/^tunnel_[A-Za-z0-9_-]{12,120}$/.test(id) ||
      !/^sk-[a-zA-Z0-9_-]{18,600}$/.test(key) ||
      key.startsWith('sk-admin')
    ) {
      res.statusCode = 400;
      return res.end('格式不正确。返回再试，请使用仅有 Tunnels Use 权限的运行密钥。');
    }
    locked = true;
    home.save('tunnel', { id, key });
    res.end('已保存在本机，此窗口可关闭。接下来请确认隧道连接状态。');
    console.log('SAVED_LOCAL');
    clearTimeout(timeout);
    server.close();
    server.closeIdleConnections();
  } catch {
    res.statusCode = 500;
    res.end('保存失败');
  }
});
const timeout = setTimeout(
  () => {
    server.close();
    console.log('EXPIRED');
  },
  15 * 60 * 1000,
);
server.listen(0, '127.0.0.1', () => {
  host = '127.0.0.1:' + server.address().port;
  console.log('http://' + host + '/');
});
