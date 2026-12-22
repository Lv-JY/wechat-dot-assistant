import { Home, equal } from '../src/home.mjs';
import { Pairing } from '../src/ilink.mjs';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
process.umask(0o077);
const pair = new Pairing(new Home());
const nonce = randomBytes(24).toString('hex');
let host = '',
  png = null,
  stopping = false;
const qrtool = fileURLToPath(new URL('../.build/local-qr', import.meta.url));
const labels = {
  idle: '只绑定你本人的微信',
  loading: '正在向微信申请二维码…',
  scan: '用手机微信扫一扫',
  pin: '输入手机显示的数字',
  confirm: '请在手机上确认',
  paired: '已连接本人微信',
  expired: '二维码已过期',
  already_bound: '账号已有绑定，本次未替换',
  error: '没有取得登录结果，请检查连接',
};
function page() {
  const s = pair.state;
  const refresh = ['scan', 'loading', 'confirm'].includes(s)
    ? '<meta http-equiv="refresh" content="3">'
    : '';
  const btn = (label) =>
    '<form method="post" action="/pair"><input type="hidden" name="nonce" value="' +
    nonce +
    '">' +
    (s === 'pin'
      ? '<input type="password" autofocus inputmode="numeric" name="pin" autocomplete="off" maxlength="12" required>'
      : '') +
    '<button>' +
    label +
    '</button></form>';
  const action =
    s === 'pin'
      ? btn('在本机验证')
      : ['idle', 'expired', 'error'].includes(s)
        ? btn('显示配对二维码')
        : s === 'scan'
          ? '<img src="/qr" width="250" height="250" alt="本人微信的临时绑定二维码">'
          : s === 'paired'
            ? '<p>可以关闭页面。等助手开始运行后，在微信 ClawBot 私聊发送 <code>/ping</code>。</p>'
            : '';
  return (
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    refresh +
    '<title>微信待办 · 本人配对</title><style>body{margin:0;background:#eff4f1;color:#152d2a;font:16px/1.6 system-ui,sans-serif}main{max-width:445px;margin:7vh auto;padding:32px 38px;border:1px solid #dbe6df;border-radius:20px;background:white;box-shadow:0 12px 50px #1036260a;text-align:center}b{color:#17664f;letter-spacing:.08em;font-size:12px}h1{margin:.6em 0;font-size:25px}img{padding:20px;display:block;margin:auto;image-rendering:pixelated}p{color:#43635a}button,input{font:inherit;border:1px solid #17644b;border-radius:9px;padding:12px 28px;margin:14px 0}button{color:white;background:#17644b;cursor:pointer}small{display:block;border-top:1px solid #dae7df;padding-top:18px;margin-top:20px;text-align:left;color:#536860;line-height:1.85}code{font-size:1.15em}</style>' +
    '<main><b>WECHAT DOT ASSISTANT</b><h1>' +
    labels[s] +
    '</h1>' +
    action +
    '<small>仅在这台 Mac 配对，不要把二维码、验证码或令牌发给任何人。<br>如微信提示替换现有机器人，请先取消。<br>助手只会向扫码者的 ClawBot 私聊回复和提醒，不会发到好友或群聊。</small></main></html>'
  );
}
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Connection', 'close');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const deny = () => {
    res.statusCode = 403;
    res.end('已拒绝');
  };
  if (req.headers.host !== host || req.socket.remoteAddress !== '127.0.0.1') return deny();
  if (req.method === 'GET' && req.url === '/') {
    res.end(page());
    if (pair.state === 'paired' && !stopping) {
      stopping = true;
      setTimeout(stop, 3000);
    }
    return;
  }
  if (
    req.method === 'GET' &&
    req.url === '/qr' &&
    pair.state === 'scan' &&
    (req.headers['sec-fetch-site'] === 'same-origin' || req.headers.referer === 'http://' + host + '/')
  ) {
    if (!png) {
      const out = spawnSync(qrtool, [], { input: pair.code, maxBuffer: 1024 * 1024, timeout: 5000 });
      if (out.status !== 0) {
        res.statusCode = 500;
        return res.end('QR unavailable');
      }
      png = out.stdout;
    }
    res.setHeader('Content-Type', 'image/png');
    return res.end(png);
  }
  if (req.method !== 'POST' || req.url !== '/pair' || req.headers.origin !== 'http://' + host)
    return deny();
  let body = '';
  try {
    for await (const d of req) {
      body += d;
      if (body.length > 512) return deny();
    }
    const query = new URLSearchParams(body);
    if (!equal(query.get('nonce'), nonce)) return deny();
    if (pair.state === 'pin') {
      if (!/^\d{3,12}$/.test(query.get('pin') || '')) return deny();
      pair.pin = query.get('pin');
      pair.state = 'confirm';
    } else if (['idle', 'expired', 'error'].includes(pair.state)) {
      png = null;
      pair.start().catch(() => {
        pair.state = 'error';
      });
    }
    res.writeHead(303, { Location: '/' });
    res.end();
  } catch {
    deny();
  }
});
let last = '';
const tick = setInterval(() => {
  if (last !== pair.state) {
    last = pair.state;
    console.log('PAIR_STATE', last);
  }
  if (pair.state !== 'scan') png = null;
}, 1000);
function stop() {
  clearInterval(tick);
  clearTimeout(limit);
  pair.stop();
  server.close();
  server.closeAllConnections();
}
const limit = setTimeout(stop, 30 * 60000);
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
server.listen(0, '127.0.0.1', () => {
  host = '127.0.0.1:' + server.address().port;
  console.log('http://' + host + '/');
});
