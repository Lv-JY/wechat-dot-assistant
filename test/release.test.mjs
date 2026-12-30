import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = new URL('../', import.meta.url);
const file = (name) => new URL(name, root);
const read = (name) => readFileSync(file(name), 'utf8');
const version = JSON.parse(read('package.json')).version;
const tag = 'v' + version;
const repo = 'https://github.com/Lv-JY/wechat-dot-assistant';
const download = repo + '/releases/download/' + tag + '/';

test('Shishi has one display name while retaining the app, MCP and repository identities', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.displayName, '拾事 Shishi');
  assert.equal(pkg.name, 'wechat-dot-assistant');
  assert.equal(pkg.repository.url, 'git+' + repo + '.git');
  assert.ok(
    read('src/mcp.mjs').includes("name: '" + pkg.name + "', title: '" + pkg.displayName + "'"),
  );
  assert.ok(read('native/Panel.swift').includes('Window("' + pkg.displayName + '"'));
  const bundle = read('scripts/bundle.sh');
  assert.match(bundle, /^field CFBundleIdentifier org\.wechatdot\.local\.panel$/mu);
  for (const field of ['CFBundleName', 'CFBundleDisplayName'])
    assert.ok(bundle.includes('field ' + field + ' 拾事\n'));
  for (const file of [
    'README.md',
    'README.en.md',
    'docs/setup.md',
    'docs/mac.txt',
    'docs/qqmail.md',
    'install.sh',
    'scripts/install.sh',
    'scripts/package.sh',
    '.github/workflows/ci.yml',
  ])
    assert.ok(read(file).includes('拾事.app'), file);
  for (const file of ['docs/start.txt', 'docs/mac.txt', 'docs/releases/' + tag + '.md'])
    assert.ok(read(file).includes(pkg.displayName), file);
  for (const mode of ['all', 'chat', 'full', 'instructions', 'sync'])
    assert.ok(read('docs/dot-' + mode + '.txt').includes('「拾事」（原「微信待办助手」）'), mode);
});

test('installation paths, published filenames and both user guides agree', () => {
  assert.ok(read('install.sh').includes("version='" + version + "'"));
  const files = [
    'install.sh',
    'SHA256SUMS',
    ...['arm64', 'x64'].map((arch) => 'wechat-dot-assistant-' + version + '-macos-' + arch + '.zip'),
  ];
  for (const path of ['README.md', 'README.en.md']) {
    const guide = read(path);
    for (const asset of files) assert.ok(guide.includes(download + asset), asset);
    const raw = repo.replace('github.com', 'raw.githubusercontent.com');
    assert.ok(guide.includes('curl -fsSL --retry 3 ' + raw + '/main/install.sh | /bin/bash'));
    for (const command of ['/ping', '/status', '/help', '/new', '/codex', '/done', '/list', '/remind'])
      assert.ok(guide.includes(command), command);
  }
  assert.ok(read('CHANGELOG.md').includes('## ' + version + ' '));
  const notes = read('docs/releases/' + tag + '.md');
  for (const asset of files) assert.ok(notes.includes(download + asset), asset);
  assert.ok(read('src/mcp.mjs').includes("version: '" + version + "'"));
  assert.ok(read('src/ilink.mjs').includes("bot_agent: 'WeChatDot/" + version + "'"));
});
test('relative links resolve and public media are actual GIFs and PNGs', () => {
  for (const name of [
    'README.md',
    'README.en.md',
    'CHANGELOG.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'docs/setup.md',
    'docs/qqmail.md',
    'docs/private-relay.md',
    'website/README.md',
    'docs/protocol.md',
    'docs/verification.md',
    'docs/releases/' + tag + '.md',
  ]) {
    const text = read(name);
    for (const [, link] of text.matchAll(/\]\(([^()\s]+)\)/gu)) {
      if (link.startsWith('https://') || link.startsWith('#')) continue;
      const dest = new URL(link, file(name));
      assert.ok(dest.href.startsWith(root.href) && existsSync(dest), name + ' → ' + link);
    }
  }
  for (const lang of ['zh', 'en']) {
    const gif = readFileSync(file('docs/media/demo-' + lang + '.gif'));
    assert.equal(gif.toString('ascii', 0, 6), 'GIF89a');
    assert.ok(gif.includes('NETSCAPE2.0'));
    assert.ok(gif.readUInt16LE(6) >= 960 && gif.readUInt16LE(8) >= 540);
    assert.equal(gif.at(-1), 0x3b);
    assert.ok(gif.length < 2000000);
  }
  for (const panel of ['panel', 'settings', 'permissions']) {
    const png = readFileSync(file('docs/media/' + panel + '.png'));
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.ok(png.readUInt32BE(16) > 1000 && png.readUInt32BE(20) > 1000);
  }
  const source = read('scripts/media/Capture.swift') + read('scripts/media/Story.swift');
  assert.doesNotMatch(
    source,
    /Snapshot\.read|AXUIElement|CGWindowList|homeDirectoryForCurrentUser|Application Support/,
  );
  assert.match(read('scripts/media.sh'), /-D DOCS_CAPTURE/);
});
test('shell entry points parse and the installer never elevates or removes quarantine', () => {
  for (const name of [
    'install.sh',
    'scripts/build.sh',
    'scripts/install.sh',
    'scripts/bundle.sh',
    'scripts/wxd',
    'scripts/media.sh',
    'scripts/package.sh',
    'scripts/test-install.sh',
  ]) {
    const r = spawnSync('bash', ['-n', fileURLToPath(file(name))]);
    assert.equal(r.status, 0, name + ' ' + r.stderr);
  }
  const code = read('install.sh');
  assert.doesNotMatch(code, /^\s*(sudo|spctl|xattr)\b/mu);
  assert.match(code, /codesign --verify --deep --strict/);
  assert.ok(code.indexOf('== "$expected"') < code.indexOf('ditto -x'));
});
test('CI uses pinned dependencies and separates unprivileged tests from publishing', () => {
  const ci = read('.github/workflows/ci.yml');
  for (const [, ref] of ci.matchAll(/uses:\s*(\S+)/gu))
    assert.match(ref, /^actions\/[a-z-]+@[a-f0-9]{40}$/u);
  const [testing, publish] = ci.split(/\n  publish:\n/u);
  assert.match(testing, /contents: read/u);
  assert.match(testing, /macos-15-intel/u);
  assert.match(testing, /ubuntu-latest/u);
  assert.doesNotMatch(testing, /contents: write|secrets\.|pull_request_target/u);
  assert.match(publish, /needs: \[verify, intel\]/u);
  assert.match(publish, /github\.event_name == 'push'/u);
  assert.match(publish, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(publish, /gh release download/u);
  assert.ok(publish.includes("github.event.head_commit.message == 'Release " + tag + "'"));
  assert.ok(publish.includes('--notes-file docs/releases/' + tag + '.md'));
  assert.ok(publish.includes('tag=' + tag + '\n'));
  for (const cpu of ['arm64', 'x64'])
    assert.ok(publish.includes('wechat-dot-assistant-' + version + '-macos-' + cpu + '.zip'));
  for (const name of ['bug_report', 'feature_request']) {
    const body = read('.github/ISSUE_TEMPLATE/' + name + '.yml');
    assert.match(body, /required: true/u);
    assert.match(body, /二维码/u);
  }
});
