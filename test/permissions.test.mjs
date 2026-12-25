import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = (file) => readFileSync(join(root, file), 'utf8');

test('each native reader checks its own fixed target after the lock guard without prompting', () => {
  const access = source('native/Access.swift');
  assert.match(access, /kAXTrustedCheckOptionTargetBundleIdentifier/u);
  assert.match(access, /#available\(macOS 27\.3/u);
  assert.match(access, /if !supportsAppSelection \{ return AXIsProcessTrusted\(\) \}/u);
  assert.match(access, /guard let key = targetKey else \{ return false \}/u);
  for (const [file, app] of [
    ['Reader', 'wechat'],
    ['DotActivity', 'chatGPT'],
    ['ProjectStatus', 'chatGPT'],
  ]) {
    const reader = source('native/' + file + '.swift');
    const check = reader.indexOf('guard AppAccess.allowed(.' + app + ')');
    assert.ok(check > reader.indexOf('screen_locked') && reader.indexOf('screen_locked') > 0);
    assert.ok(check < reader.indexOf('withBundleIdentifier: AccessTarget.' + app + '.rawValue'));
    assert.doesNotMatch(
      access + reader,
      /kAXTrustedCheckOptionPrompt|AXUIElementPerformAction|AXUIElementSetAttributeValue|AXMakeProcessTrusted|NSWorkspace|NSAppleScript|tccutil/u,
    );
  }
});

test('onboarding is available while stopped and a request can target only the chosen application', () => {
  const panel = source('native/Panel.swift');
  const guide = source('native/PermissionGuide.swift');
  assert.match(panel, /Button\("权限引导"\) \{ control\.permissions = true \}/u);
  assert.match(panel, /if let issue = d\.accessWarning/u);
  assert.match(guide, /Privacy_Accessibility/u);
  assert.match(
    guide,
    /NSWorkspace\.shared\.activateFileViewerSelecting\(\[Bundle\.main\.bundleURL\]\)/u,
  );
  assert.match(guide, /Button\("请求访问"\) \{ request\(app\) \}/u);
  assert.match(guide, /guard checks\.route == \.selectedApps, let key = AppAccess\.targetKey/u);
  assert.match(guide, /\[key: app\.rawValue, prompt: true\]/u);
  assert.match(guide, /NSApplication\.didBecomeActiveNotification/u);
  assert.doesNotMatch(
    panel + guide + source('native/Access.swift'),
    /kAXTrustedCheckTargetAllApplications|AXMakeProcessTrusted|tccutil|TCC\.db|AXUIElementPerformAction/u,
  );
  assert.doesNotMatch(guide, /AXUIElement|\.run\("|pasteboard|https?:\/\//iu);
  assert.equal((guide.match(/request\(app\)/gu) || []).length, 1);
  for (const file of ['scripts/build.sh', 'scripts/media.sh']) {
    assert.match(
      source(file),
      /native\/Access.swift native\/PermissionGuide.swift native\/Panel.swift/u,
    );
  }
});

if (process.platform === 'darwin') {
  test('limited grants, inactive services, blocked windows and old systems render distinct guidance', (t) => {
    const scratch = mkdtempSync(join(tmpdir(), 'wx-permissions-'));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const exe = join(scratch, 'check');
    const options = { cwd: root, encoding: 'utf8', timeout: 120000 };
    const compiler = spawnSync(
      'swiftc',
      [
        '-D',
        'DOCS_CAPTURE',
        '-parse-as-library',
        'native/Access.swift',
        'native/PermissionGuide.swift',
        'native/Panel.swift',
        'test/native/PermissionChecks.swift',
        '-o',
        exe,
      ],
      options,
    );
    assert.equal(compiler.status, 0, compiler.stderr);
    assert.ok(existsSync(exe));
    const output = spawnSync(exe, [], options);
    assert.equal(output.status, 0, output.stderr);
    assert.match(output.stdout, /Permission guide scenarios passed/u);
  });
}
