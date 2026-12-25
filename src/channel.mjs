// Per-pairing capabilities shared by the two directions. No network or database I/O.
import { randomBytes } from 'node:crypto';

export const pairing = (home, c) =>
  c?.owner && c.bot && Number.isSafeInteger(c.pairedAt)
    ? home.digest(JSON.stringify(['conversation', c.owner, c.bot, c.pairedAt]))
    : null;

export function chatScope(home, c = home.read('ilink')) {
  const opt = home.read('conversation');
  if (!opt?.key || !opt.nonce || opt.key !== pairing(home, c)) return null;
  return home.digest(opt.key + ':' + opt.nonce).slice(0, 24);
}

export function personalKey(home, c = home.read('ilink')) {
  const pref = home.read('conversation');
  if (!pref?.personal || !/^[a-f0-9]{32}$/u.test(pref.personal)) return null;
  return chatScope(home, c) ? pref.personal : null;
}

export const binding = (home, c) =>
  c?.owner && c.bot && Number.isSafeInteger(c.pairedAt)
    ? home.digest(JSON.stringify(['dot-sync', c.owner, c.bot, c.pairedAt]))
    : null;

export function noticeScope(home, credential = home.read('ilink')) {
  const cfg = home.read('dot-sync');
  if (!cfg?.key || !cfg.nonce || cfg.key !== binding(home, credential)) return null;
  return 'dot:' + home.digest(cfg.key + ':' + cfg.nonce).slice(0, 24) + ':';
}
export function noticeMode(home) {
  if (!noticeScope(home)) return 'off';
  const mode = home.read('dot-sync').mode;
  return ['all', 'full'].includes(mode) ? mode : 'updates';
}

// Enabling a relay is a separate local choice. No remote call can expand
// privileges. Any prerequisite being revoked invalidates the old handle.
function relayBinding(home) {
  const chat = chatScope(home);
  if (!chat) return null;
  const personal = personalKey(home);
  if (!personal || noticeMode(home) !== 'full') return null;
  return home.digest(JSON.stringify(['owner-relay-v1', chat, personal, noticeScope(home)]));
}

export function relayKey(home) {
  const cfg = home.read('private-relay');
  return cfg?.binding && cfg.nonce && cfg.binding === relayBinding(home)
    ? home.digest('relay:' + cfg.nonce + ':' + cfg.binding).slice(0, 32)
    : null;
}

export function configureRelay(home, enabled) {
  if (!enabled) return home.save('private-relay', { off: true });
  if (relayKey(home)) return;
  const binding = relayBinding(home);
  if (!binding) throw Error('enable_personal_and_full_sync_first');
  home.save('private-relay', { binding, nonce: randomBytes(16).toString('hex') });
}
