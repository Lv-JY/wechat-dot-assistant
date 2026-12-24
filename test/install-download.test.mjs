import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The fetch function runs with fake curl and sleep. Only wc reads the temporary
// file. No test contacts GitHub, inspects an installed app or launches a service.
const installer = readFileSync(new URL('../install.sh', import.meta.url), 'utf8');
const download = installer.match(/^fetch\(\) \{[\s\S]*?^\}/mu)?.[0];
const primary = 'https://github.invalid/asset';
const alternate = 'https://api.github.invalid/asset';

function exercise(t, codes) {
  const cwd = mkdtempSync(join(tmpdir(), 'wxd fetch-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const read = (name) => readFileSync(join(cwd, name), 'utf8');
  const fixture = (name, body) =>
    writeFileSync(join(cwd, name), '#!/bin/bash\nset -eu\n' + body, { mode: 0o700 });
  fixture('sleep', 'exit 0\n');
  fixture('curl', `
codes=($RESULTS)
count=0
if [[ -f count ]]; then read -r count < count; fi
printf '%s\\n' "$*" >> requests
printf '%s\\n' "$((count+1))" > count
case "\${codes[$count]}" in
  0) printf 'complete' >> "test zip" ;;
  18|56) printf 'first-' >> "test zip" ;;
esac
exit "\${codes[$count]}"
`);
  assert.ok(download);
  const result = spawnSync('/bin/bash', [
    '--noprofile', '--norc', '-c',
    'set -euo pipefail\n' + download + '\nfetch "$1" "test zip" "$2"',
    'test', primary, alternate,
  ], { cwd, env: { PATH: cwd, RESULTS: codes.join(' ') }, encoding: 'utf8', timeout: 15000 });
  assert.ifError(result.error);
  const calls = read('requests').trim().split('\n');
  for (const line of calls) {
    assert.ok(line.includes('--continue-at - '));
    assert.ok(line.includes('--proto =https --proto-redir =https --tlsv1.2'));
    assert.ok(line.includes('--fail ') && line.includes('--location '));
    assert.ok(line.includes('--silent '));
    assert.ok(line.includes('--header Accept: application/octet-stream '));
    assert.ok(line.endsWith('--output test zip'));
  }
  return { status: result.status, calls, body: () => read('test zip') };
}

test('an interrupted ZIP resumes from the other GitHub endpoint', (t) => {
  const r = exercise(t, [56, 0]);
  assert.equal(r.status, 0);
  assert.equal(r.calls.length, 2);
  assert.ok(r.calls[0].includes(primary) && r.calls[1].includes(alternate));
  assert.equal(r.body(), 'first-complete');
});

test('when a server refuses ranges the next request starts from an empty file', (t) => {
  const r = exercise(t, [18, 33, 0]);
  assert.equal(r.status, 0);
  assert.equal(r.calls.length, 3);
  assert.ok(r.calls[2].includes(primary));
  assert.equal(r.body(), 'complete');
});

test('persistent timeouts stop after five attempts and return the last error', (t) => {
  const r = exercise(t, [28, 28, 28, 28, 28]);
  assert.equal(r.calls.length, 5);
  assert.equal(r.status, 28);
});

test('a nearly complete download can resume past five interrupted attempts', (t) => {
  const r = exercise(t, [28, 18, 28, 56, 28, 0]);
  assert.equal(r.status, 0);
  assert.equal(r.calls.length, 6);
  assert.ok(r.calls[5].includes(alternate));
  assert.equal(r.body(), 'first-first-complete');
});

test('redownloading the same bytes after a range reset does not count as progress', (t) => {
  const r = exercise(t, [56, 33, 56, 28, 28, 28, 0]);
  assert.equal(r.status, 28);
  assert.equal(r.calls.length, 6);
  assert.equal(r.body(), 'first-');
});

test('even a connection making progress stops after twelve attempts', (t) => {
  const r = exercise(t, Array(13).fill(18));
  assert.equal(r.status, 18);
  assert.equal(r.calls.length, 12);
  assert.equal(r.body(), 'first-'.repeat(12));
});

test('a local write error aborts immediately', (t) => {
  const r = exercise(t, [23]);
  assert.equal(r.calls.length, 1);
  assert.equal(r.status, 23);
});
