import { mkdirSync, readFileSync, writeFileSync, existsSync, lstatSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes, createCipheriv, createDecipheriv, createHmac, timingSafeEqual } from 'node:crypto';

export const defaultHome = join(homedir(), 'Library', 'Application Support', 'WeChatDot');
export function homeDir() {
  return process.env.WECHAT_DOT_HOME ? resolve(process.env.WECHAT_DOT_HOME) : defaultHome;
}
export function ensureDir(path) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const st = lstatSync(path);
  if (!st.isDirectory() || st.uid !== process.getuid()) throw Error('unsafe data directory');
  if (st.mode & 0o077) throw Error('private directory must have mode 0700');
}
export function atomicWrite(path, data) {
  const staging = path + '.' + randomBytes(8).toString('hex') + '.tmp';
  writeFileSync(staging, data, { mode: 0o600, flag: 'wx', flush: true });
  renameSync(staging, path);
}
export function equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export class Home {
  constructor(root = homeDir()) {
    this.root = root;
    this.run = join(root, 'run');
    ensureDir(root);
    ensureDir(this.run);
    const path = join(root, 'device.key');
    if (!existsSync(path)) {
      if (
        existsSync(join(root, 'inbox.sqlite')) ||
        existsSync(join(root, 'tunnel.enc')) ||
        existsSync(join(root, 'ilink.enc'))
      ) {
        throw Error('device.key missing; recover the local key before continuing');
      }
      writeFileSync(path, randomBytes(32), { mode: 0o600, flag: 'wx', flush: true });
    }
    const st = lstatSync(path);
    if (!st.isFile() || st.mode & 0o077 || st.uid !== process.getuid() || st.size !== 32)
      throw Error('unsafe device.key');
    this.key = readFileSync(path);
  }
  digest(text) {
    return createHmac('sha256', this.key).update(text).digest('hex');
  }
  pack(scope, value) {
    const iv = randomBytes(12);
    const box = createCipheriv('aes-256-gcm', this.key, iv);
    box.setAAD(Buffer.from(scope));
    const data = Buffer.concat([box.update(JSON.stringify(value), 'utf8'), box.final()]);
    return Buffer.concat([iv, box.getAuthTag(), data]);
  }
  unpack(scope, blob) {
    const data = Buffer.from(blob);
    const box = createDecipheriv('aes-256-gcm', this.key, data.subarray(0, 12));
    box.setAAD(Buffer.from(scope));
    box.setAuthTag(data.subarray(12, 28));
    return JSON.parse(Buffer.concat([box.update(data.subarray(28)), box.final()]).toString('utf8'));
  }
  read(name) {
    const path = join(this.root, name + '.enc');
    if (!existsSync(path)) return null;
    return this.unpack('setting:' + name, readFileSync(path));
  }
  save(name, value) {
    atomicWrite(join(this.root, name + '.enc'), this.pack('setting:' + name, value));
  }
}
