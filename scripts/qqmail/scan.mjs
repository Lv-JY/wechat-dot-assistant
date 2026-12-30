import { classifyMail } from './extract.mjs';

export const windowMs = 7 * 86400000;

// Fail closed on a changed response envelope or unsupported pagination.
function unwrap(response, list = false) {
  if (!response || response.isError) throw Error('qqmail_request_failed');
  let result = response.structuredContent;
  if (!result && response.content?.length === 1 && response.content[0]?.type === 'text') {
    try {
      result = JSON.parse(response.content[0].text);
    } catch {
      throw Error('qqmail_format');
    }
  }
  // Tencent omits the repeated field on an empty ListMessages page.
  // Only accept the verified, terminal page envelope in that case.
  const page = result?.data;
  if (
    list &&
    page &&
    !Object.hasOwn(page, 'data') &&
    page.pagination?.has_more === false &&
    page.pagination.next_cursor === '' &&
    Object.keys(page).every((k) => k === 'pagination' || k === '_hints') &&
    !result.error &&
    !result.code
  )
    return { ...page, data: [] };
  if (!page?.data) throw Error('qqmail_format');
  return result.data;
}

function permitted(row, now) {
  const t = Date.parse(row?.created_at);
  return (
    row?.dir?.dir_id === 1 &&
    /^(?:inbox|收件箱)$/iu.test(row.dir.dir_name) &&
    typeof row.message_id === 'string' &&
    /^msg_[A-Za-z0-9_-]{1,1024}$/u.test(row.message_id) &&
    typeof row.is_read === 'boolean' &&
    typeof row.created_at === 'string' &&
    /(?:Z|[+-]\d\d:?\d\d)$/iu.test(row.created_at) &&
    t >= now - windowMs &&
    t < now
  );
}

async function listInbox(call, now, start) {
  const query = {
    dir: 'inbox',
    after: new Date(start).toISOString(),
    before: new Date(now).toISOString(),
    limit: 50,
  };
  const seen = new Set();
  const rows = new Map();
  let excluded = 0;
  for (let page = 0; page < 20; page++) {
    const { data, pagination } = unwrap(await call('ListMessages', { ...query }), true);
    if (!Array.isArray(data) || typeof pagination?.has_more !== 'boolean')
      throw Error('qqmail_format');
    for (const item of data) {
      if (!permitted(item, now)) {
        excluded++;
        continue;
      }
      // Some providers round the requested range to a minute or day. Never
      // inspect an earlier snippet or request its body for incremental checks.
      if (Date.parse(item.created_at) < start) continue;
      const previous = rows.get(item.message_id);
      if (previous && !sameMessage(previous, item)) throw Error('mailbox_changed');
      if (!previous) rows.set(item.message_id, item);
    }
    if (!pagination.has_more) return { rows, excluded };
    const cursor = pagination.next_cursor;
    if (!cursor || typeof cursor !== 'string' || cursor.length > 4096 || seen.has(cursor))
      throw Error('incomplete_pages');
    seen.add(cursor);
    query.cursor = cursor;
  }
  throw Error('incomplete_pages');
}

function sameMessage(a, b) {
  return (
    b &&
    b.is_read === a.is_read &&
    b.created_at === a.created_at &&
    b.subject === a.subject &&
    b.snippet === a.snippet
  );
}

export async function scanInbox(call, now = Date.now(), { start = now - windowMs } = {}) {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(now) ||
    start < now - windowMs ||
    start >= now
  )
    throw Error('rescan_required');
  const { rows, excluded } = await listInbox(call, now, start);
  const counts = {
    inbox: rows.size,
    excluded,
    unread: 0,
    bodies: 0,
    filtered: 0,
    other: 0,
    expired: 0,
    review: 0,
    changed: 0,
    candidates: 0,
  };
  const items = [];
  for (const [messageId, row] of rows) {
    const received = Date.parse(row.created_at);
    let result = classifyMail(row.subject, row.snippet, received, now);
    if (!row.is_read) {
      counts.unread++;
      if (!row.snippet && result.reason !== 'filtered') result = { reason: 'review' };
    } else if (result.reason !== 'filtered') {
      const msg = unwrap(await call('GetMessage', { message_id: messageId })).data;
      if (
        !permitted(msg, now) ||
        msg.message_id !== messageId ||
        Date.parse(msg.created_at) !== received ||
        !msg.is_read ||
        msg.subject !== row.subject ||
        typeof msg.body !== 'string'
      ) {
        counts.review++;
        continue;
      }
      counts.bodies++;
      result = classifyMail(row.subject, msg.body, received, now);
    }
    if (result.reason) counts[result.reason]++;
    else items.push({ messageId, received, ...result });
  }
  // Never attempt to "fix" a change by altering the mailbox. A race with a
  // phone, a provider change or a moved message requires a fresh scan.
  const fresh = await listInbox(call, now, start);
  counts.excluded = Math.max(excluded, fresh.excluded);
  for (const [id, row] of rows) {
    if (!sameMessage(row, fresh.rows.get(id))) counts.changed++;
  }
  for (const id of fresh.rows.keys()) if (!rows.has(id)) counts.changed++;
  counts.candidates = items.length;
  return { counts, items, start, end: now };
}
