import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Home } from './home.mjs';
import { Service, lock } from './service.mjs';
process.umask(0o077);
let service,
  release,
  closing = false;
async function stop(code) {
  if (closing) return;
  closing = true;
  const fallback = setTimeout(() => process.exit(1), 16000);
  fallback.unref();
  try {
    await service?.close();
  } catch {
    code = 1;
  } finally {
    release?.();
    process.exit(code);
  }
}
process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
process.on('uncaughtException', () => {
  console.error('Service failed. Check permissions and status.');
  stop(1);
});
process.on('unhandledRejection', () => {
  console.error('Service stopped after an unexpected error.');
  stop(1);
});
try {
  const home = new Home();
  release = lock(home);
  service = new Service(home);
  await service.start();
  const nonce = readFileSync(join(home.run, 'service.pid'), 'utf8').split(' ')[1];
  const take = (kind) => {
    const flag = join(home.run, kind + '-' + nonce);
    if (!existsSync(flag)) return false;
    unlinkSync(flag);
    return true;
  };
  const control = setInterval(() => {
    if (closing) return;
    if (take('stop')) {
      clearInterval(control);
      stop(0);
      return;
    }
    if (take('sample')) {
      service.db.makeEvent('preview', 'sample:' + randomUUID(), {
        source: '联调样本',
        preview: '这是一条连通性测试消息，没有需要办理的事。',
        sample: true,
        direction: 'unknown',
      });
    }
  }, 700);
  console.log('WeChat Dot is running. Use npm run status for local counters.');
} catch (e) {
  console.error(
    e.message === 'already_running'
      ? 'Another instance holds the lock.'
      : 'Cannot start. Check the build, private directory and settings.',
  );
  await stop(1);
}
