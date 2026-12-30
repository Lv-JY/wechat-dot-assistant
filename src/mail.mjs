// This module has no mailbox access. The worker keeps the real identity,
// subscription and poll cursor local. Only a fixed preview can leave the Mac.
export const watchKey = 'qqmail.watch.v1';
export const grace = 5 * 60000;
export const interval = 15 * 60000;

export function mailOwner(home, c = home.read('ilink')) {
  return c?.owner && c.bot && Number.isFinite(c.pairedAt)
    ? home.digest(JSON.stringify(['qqmail.owner', c.owner, c.bot, c.pairedAt]))
    : null;
}

export function bound(db, watch, credential) {
  return Boolean(
    watch?.owner &&
      watch.owner === mailOwner(db.home) &&
      (!credential || watch.owner === mailOwner(db.home, credential)),
  );
}

export function canShowMail(db, meta, now = Date.now()) {
  if (!meta?.epoch) return true;
  const current = db.get(watchKey);
  const sub = db.get('sub');
  return Boolean(
    current?.epoch === meta.epoch &&
      bound(db, current) &&
      current.sub &&
      current.sub === sub?.id &&
      sub.expires > now,
  );
}

export function canSendMail(db, guard, credential) {
  if (!guard) return true;
  // Already accepted tasks and their future reminders survive a stop, but
  // are still bound to the original pairing. Unsent watch alerts are revoked.
  return bound(db, guard, credential) && (!guard.epoch || db.get(watchKey)?.epoch === guard.epoch);
}

export function mailDecision(meta, input, now) {
  if (!meta?.epoch || input.action !== 'task') return input;
  const exact = meta.when?.length === 16 ? meta.when.replace(' ', 'T') + ':00+08:00' : null;
  const due = exact && Date.parse(exact) > now && input.confidence === 'clear' ? exact : null;
  // An agent may choose task/skip, but never add personal details, links,
  // senders, invented dates or a reminder at a third-party-specified time.
  return {
    ...input,
    title: meta.action + (meta.when && !due ? '（北京时间 ' + meta.when + '）' : ''),
    confidence: due ? 'clear' : 'confirm',
    dueAt: due,
    remindAt: null,
  };
}

export function finishMail(db, id, meta, status) {
  if (!meta?.epoch) return;
  const watch = db.get(watchKey);
  if (watch?.epoch !== meta.epoch) return;
  watch.pending = watch.pending.filter((e) => e.id !== id);
  if (status === 'local') watch.fallbacks++;
  else if (status === 'skip') watch.skipped++;
  else if (status === 'task' || status === 'notice') watch.decisions++;
  db.set(watchKey, watch);
}
