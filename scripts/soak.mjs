// No message text, chat identifiers or content hashes leave this process.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Observer } from '../src/observer.mjs';
process.umask(0o077);
const duration = Number(process.argv[2] || 600);
if (!Number.isFinite(duration) || duration < 1 || duration > 86400) throw Error('invalid duration');
const target = process.argv[3];
const child = spawn(fileURLToPath(new URL('../.build/wechat-ax', import.meta.url)), ['--pipe', '1'], {
  stdio: ['ignore', 'pipe', 'ignore'],
});
const reader = createInterface({ input: child.stdout });
const observer = new Observer();
const start = Date.now();
let ending = false,
  bad = 0;
function status(final = false) {
  const report = {
    started: new Date(start).toISOString(),
    seconds: Math.floor((Date.now() - start) / 1000),
    ...observer.metrics,
    bad,
    final,
  };
  const line = JSON.stringify(report) + '\n';
  if (target) {
    writeFileSync(target + '.tmp', line, { mode: 0o600 });
    renameSync(target + '.tmp', target);
  }
  if (!target || final) process.stdout.write(line);
}
reader.on('line', (line) => {
  try {
    observer.observe(JSON.parse(line));
  } catch {
    bad++;
  }
  if (observer.metrics.frames === 1 || observer.metrics.frames % 10 === 0) status();
});
const end = () => {
  ending = true;
  child.kill('SIGTERM');
};
const timeout = setTimeout(end, duration * 1000);
process.on('SIGTERM', end);
process.on('SIGINT', end);
child.on('exit', () => {
  clearTimeout(timeout);
  status(true);
  if (!ending || !observer.metrics.ok || !observer.metrics.rows || bad) process.exitCode = 1;
});
