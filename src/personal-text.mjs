// This path is exclusively for opted-in, direct, paired conversation. It is
// never used to accept a preview, authorize an action or relax a task title.
import { filterFullText, concealed } from './full-text.mjs';
import { category, unsafeInstruction } from './privacy.mjs';

const protectedLink = '【私密链接已隐藏】';
const hidden = '【内容已隐藏】';

function publicLink(raw) {
  try {
    const url = new URL(/^www\./iu.test(raw) ? 'https://' + raw : raw);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      !url.hostname.includes('.') ||
      /(?:^|\.)localhost$|\.(?:local|lan|internal|home)$|^\d+\.\d+\.\d+\.\d+$/iu.test(
        url.hostname,
      ) ||
      /[a-z0-9_-]{32,}|[\w-]{16,}\.[\w-]{16,}\./iu.test(decodeURIComponent(raw))
    )
      return protectedLink;
    return raw;
  } catch {
    return protectedLink;
  }
}

export function personalText(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 6000) return '';
  const reason = category({ name: '本人私聊', body: raw });
  if (!['eligible', 'sensitive'].includes(reason)) return '';
  const source = raw.normalize('NFKC').replace(/\p{Cf}/gu, '');
  if (unsafeInstruction(source)) return '';
  let cleaned;
  try {
    cleaned = filterFullText(raw).text;
  } catch {
    return '';
  }
  const text = cleaned

    // Preserve version numbers, decimals, dates and measured values. Mask
    // standalone numeric codes and long identifiers, including spaced digits.
    .replace(
      /(?:https?:\/\/|www\.)[^\s<>"'`，。；、！？【】（）]+|[a-z\d_-]{32,}|(?<![\d０-９])(?:[0-9０-９][ \t-]?){3,}[0-9０-９](?![\d０-９])/giu,
      (match, offset, whole) => {
        if (/^(?:https?:\/\/|www\.)/iu.test(match)) return publicLink(match);
        const before = whole.slice(Math.max(0, offset - 2), offset);
        const near = whole.slice(offset + match.length, offset + match.length + 10);
        const n = match.normalize('NFKC');
        if (/^\d{4,7}$/u.test(n) && (/[\d０-９]\.$/u.test(before) || /^\.[\d０-９]/u.test(near)))
          return match;
        if (/^20\d{2}$/u.test(n) && /^(?:\s*年|[-/.]\d{1,2})/u.test(near)) return match;
        if (
          /^\d{4,7}$/u.test(n) &&
          /^\s*(?:步|轮|元|次|小时|个|张|条|行|组|秒|分钟|页|像素|字节|MB|GB|kB|px|Hz|epochs?|steps?)/iu.test(
            near,
          )
        )
          return match;
        if (/^20\d{2}-\d{1,2}-\d{1,2}$/u.test(n)) return match;
        return hidden;
      },
    )
    .trim();
  if (
    !text
      .replaceAll(concealed, '')
      .replaceAll(protectedLink, '')
      .replaceAll(hidden, '')
      .match(/[\p{L}\p{N}]/u)
  )
    return reason === 'eligible' && !text.includes('【') ? text : '';
  return text;
}
