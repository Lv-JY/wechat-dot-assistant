// Convert only explicit, unambiguous China-local dates. Never turn an email's
// arrival date into a deadline, or infer midnight from a day-only deadline.
const day = 86400000;
const offset = 8 * 3600000;
const dateRe =
  /(?<!\d)(?:(20\d\d)[年/.-])?(\d{1,2})[月/.-](\d{1,2})[日号]?(?!\d)|今天|今日|明天|明日|后天|(?:这|本|下)?(?:周|星期)[一二三四五六日天]|\btomorrow\b/giu;
const clockRe =
  /(?<![\d:])(?:(凌晨|早上|上午|中午|下午|晚上)\s*)?([01]?\d|2[0-3]|[一二两三四五六七八九十]{1,3})(?::([0-5]\d)(?![:\d])|[点时](半|[0-5]?\d分?)?(?!\d))(?![间区])/gu;

function clock(hour) {
  if (/^\d+$/.test(hour)) return Number(hour);
  const digit = (c) => '零一二三四五六七八九'.indexOf(c.replace('两', '二'));
  if (hour.length === 1 && hour !== '十') return digit(hour);
  const parts = /^([一二]?)十([一二三四五六七八九]?)$/.exec(hour);
  if (!parts) return NaN;
  return (parts[1] ? digit(parts[1]) : 1) * 10 + (parts[2] ? digit(parts[2]) : 0);
}

function calendar(match, received) {
  const base = new Date(received + offset);
  const midnight = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate());
  const [literal, y, m, d] = match;
  if (m) {
    const year = y
      ? Number(y)
      : base.getUTCFullYear() + (base.getUTCMonth() === 11 && Number(m) === 1 ? 1 : 0);
    const dt = new Date(Date.UTC(year, Number(m) - 1, Number(d)));
    return dt.getUTCFullYear() === year &&
      dt.getUTCMonth() + 1 === Number(m) &&
      dt.getUTCDate() === Number(d)
      ? dt.getTime()
      : NaN;
  }
  if (/天$|日$|tomorrow/i.test(literal) && !/周|星期/.test(literal)) {
    const n = literal === '后天' ? 2 : /明|tomorrow/i.test(literal) ? 1 : 0;
    return midnight + n * day;
  }
  const weekday = '一二三四五六日'.indexOf(literal.at(-1).replace('天', '日'));
  const delta = weekday - ((base.getUTCDay() + 6) % 7);
  // A bare weekday earlier in the same week is ambiguous.
  if (delta < 0 && !/^[这本下]/.test(literal)) return NaN;
  return midnight + (delta + (literal.startsWith('下') ? 7 : 0)) * day;
}

export function mailTime(text, received, now) {
  text = text
    .replace(/([今明后])晚上?(?=[\s\d一二两三四五六七八九十])/gu, '$1天晚上')
    .replace(/([今明后])早上?(?=[\s\d一二两三四五六七八九十])/gu, '$1天早上');
  const dates = [...text.matchAll(dateRe)];
  const times = [...text.matchAll(clockRe)];
  // Don't silently turn a malformed clock (24:72, 25点) into a valid date.
  if (
    /\d{1,3}\s*(?::\s*\d|点|时(?!间|区))|(?:周末|下周末|月底|月末|工作日内)|\d+\s*(?:天|小时)内/iu.test(
      text.replace(clockRe, ' '),
    )
  )
    return { review: true };
  if (!dates.length && !times.length) return { when: null };
  if (
    dates.length !== 1 ||
    times.length > 1 ||
    /\b(?:[ap]\.?m|UTC|GMT|P[DS]T|E[DS]T|CST|JST|CET)\b|美[东西国]|当地时间|[时点]差|(?:至|到|[-~])\s*\d{1,2}[点时]|[:：]\d\d:\d\d/iu.test(
      text,
    )
  )
    return { review: true };
  let time = calendar(dates[0], received);
  if (!Number.isFinite(time)) return { review: true };
  if (times.length) {
    const [, period, h, min, cn] = times[0];
    let hour = clock(h);
    if (
      !(hour >= 0 && hour < 24) ||
      (period && hour > 12) ||
      (hour === 12 && /上午|早上|晚上/.test(period)) ||
      (period === '中午' && hour < 12 && hour > 2) ||
      (period === '下午' && hour === 12)
    )
      return { review: true };
    if (/下午|中午|晚上/.test(period) && hour < 12) hour += 12;
    if (period === '凌晨' && hour === 12) hour = 0;
    time += (hour * 60 + (cn === '半' ? 30 : Number(min ?? cn?.replace('分', '') ?? 0))) * 60000;
  }
  const at = time - offset;
  if (at + (times.length ? 0 : day) <= now) return { expired: true };
  if (at > now + 365 * day) return { review: true };
  return {
    when: new Date(time)
      .toISOString()
      .slice(0, times.length ? 16 : 10)
      .replace('T', ' '),
  };
}

export function validWhen(when, now) {
  if (when === null) return true;
  if (typeof when !== 'string' || !/^20\d\d-\d\d-\d\d(?: \d\d:\d\d)?$/.test(when)) return false;
  const local = Date.parse(when.slice(0, 10) + 'T' + (when.slice(11) || '00:00') + ':00Z');
  if (
    !Number.isFinite(local) ||
    new Date(local).toISOString().slice(0, when.length).replace('T', ' ') !== when
  )
    return false;
  const at = local - offset;
  return at + (when.length === 10 ? day : 0) > now && at <= now + 365 * day;
}
