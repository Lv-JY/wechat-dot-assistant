import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Script } from 'node:vm';
import { exportWebsite } from '../scripts/website.mjs';

const homepage = 'https://lv-jy.github.io/wechat-dot-assistant/';
const video = 'https://www.bilibili.com/video/BV1Lh2yzXEYP/';

function build(t) {
  const temp = mkdtempSync(join(tmpdir(), 'wx-web-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const dir = exportWebsite(temp);
  const read = (f) => readFileSync(join(dir, f), 'utf8');
  return { dir, html: read('index.html'), css: read('style.css'), js: read('main.js') };
}

test('site export has only explicit public files and no external scripts or local configuration', (t) => {
  const { dir, html, js, css } = build(t);
  assert.deepEqual(readdirSync(dir).sort(), ['assets', 'index.html', 'main.js', 'style.css']);
  assert.deepEqual(readdirSync(join(dir, 'assets')).sort(), [
    'demo-zh.gif',
    'logo.svg',
    'panel.png',
    'permissions.png',
    'settings.png',
    'share.jpg',
    'shishi-video.jpg',
    'tide.svg',
  ]);
  assert.doesNotThrow(() => new Script(js));
  assert.doesNotMatch(
    html + js + css,
    /\/Users\/|127\.0\.0\.1|\.sqlite|device\.key|\.enc\b|\.codex\/|whsec_|ev_[0-9a-f]{32}|\.\.\/docs\//,
  );
  assert.doesNotMatch(js, /\bfetch\(|XMLHttpRequest|localStorage|document\.cookie|sendBeacon/);
  assert.deepEqual(
    [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]),
    ['main.js'],
  );
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const [, link] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    if (link.startsWith('#')) assert.ok(ids.includes(link.slice(1)), link);
    else if (link === homepage || link === video) continue;
    else if (link.startsWith('https:'))
      assert.ok(link.startsWith('https://github.com/Lv-JY/wechat-dot-assistant'), link);
    else assert.ok(existsSync(join(dir, link)), link);
  }
  assert.ok(css.includes('prefers-reduced-motion'));
});

test('the poster and both READMEs link to the same video without preloading a player', (t) => {
  const { dir, html, js } = build(t);
  const poster = readFileSync(join(dir, 'assets/shishi-video.jpg'));
  assert.equal(poster.readUInt16BE(0), 0xffd8);
  assert.equal(poster.readUInt16BE(poster.length - 2), 0xffd9);
  assert.ok(poster.length < 500000);
  assert.match(html, /<section[^>]*id="video"/);
  assert.ok(html.includes('href="#video"'));
  assert.ok(html.includes('src="assets/shishi-video.jpg"'));
  assert.equal(html.split('href="' + video + '"').length - 1, 2);
  assert.doesNotMatch(html, /<iframe\b|\bsrc="https?:|player\.bilibili\.com/i);
  assert.ok(js.includes('https://player.bilibili.com/player.html'));
  const chapters = [...html.matchAll(/data-start="(\d+)">\s*<span>(\d+):(\d+)<\/span>/g)];
  assert.deepEqual(chapters.map(([, time]) => Number(time)), [11, 99, 134, 167]);
  for (const [, time, min, sec] of chapters) assert.equal(Number(time), min * 60 + Number(sec));
  for (const file of ['README.md', 'README.en.md']) {
    const guide = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.ok(guide.includes('](docs/media/shishi-video.jpg)](' + video + ')'), file);
    assert.ok(guide.includes('](' + homepage + '#video)'), file);
  }
});

test('the Shishi link preview, demo and download section use the public name', (t) => {
  const { dir, html, js } = build(t);
  assert.ok(html.includes('<title>拾事 Shishi'));
  assert.ok(html.includes('消息再多，重要的事别忘了。'));
  assert.ok(html.includes('<h3>拾事 Shishi</h3>'));
  assert.equal(html.match(/aria-label="拾事 Shishi 首页"/gu)?.length, 2);
  assert.ok(html.includes('[拾事]') && js.includes('[拾事]'));
  assert.doesNotMatch(html + js, /\[微信待办\]/u);
  assert.ok(html.includes('property="og:image" content="' + homepage + 'assets/share.jpg"'));
  const share = readFileSync(join(dir, 'assets/share.jpg'));
  assert.equal(share.readUInt16BE(0), 0xffd8);
  assert.equal(share.readUInt16BE(share.length - 2), 0xffd9);
  assert.ok(share.length < 500000);
});

test('public site, installation links and both guides agree on the current release', (t) => {
  const { html, js } = build(t);
  const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const { version, homepage: packageSite } = JSON.parse(read('package.json'));
  assert.equal(packageSite, homepage);
  assert.ok(html.includes('<link rel="canonical" href="' + homepage + '"'));
  assert.ok(html.includes('property="og:url" content="' + homepage + '"'));
  for (const file of ['README.md', 'README.en.md', 'docs/releases/v' + version + '.md']) {
    assert.ok(read(file).split('\n').slice(0, 5).join('\n').includes('](' + homepage + ')'), file);
  }
  assert.ok(html.includes('id="demo"'));
  assert.ok(html.includes('/releases/tag/v' + version + '"'));
  assert.ok(html.includes('/blob/v' + version + '/docs/qqmail.md'));
  for (const [, tag] of html.matchAll(/\/releases\/(?:tag|download)\/v([\d.]+)/g))
    assert.equal(tag, version);
  const prefix =
    'https://github.com/Lv-JY/wechat-dot-assistant/releases/download/v' + version + '/';
  for (const cpu of ['arm64', 'x64'])
    assert.ok(html.includes(prefix + 'wechat-dot-assistant-' + version + '-macos-' + cpu + '.zip'));
  assert.ok(html.includes(prefix + 'SHA256SUMS'));
  assert.ok(
    html.includes(
      'curl -fsSL --retry 3 https://raw.githubusercontent.com/Lv-JY/wechat-dot-assistant/main/install.sh | /bin/bash',
    ),
  );
  assert.ok(html.includes('/remind 1 整理读书会资料'));
  assert.ok(html.includes('/done 整理读书会资料'));
  assert.ok(html.includes('模拟数据') && html.includes('未经 Apple 公证'));
  assert.doesNotMatch(html + js, /开发预览|正在开发验证|尚未包含/);
  assert.ok(html.includes('QQ 邮箱定时查信') && html.includes('默认关闭'));
  assert.ok(js.includes('15 分钟') && js.includes('5 分钟'));
});
