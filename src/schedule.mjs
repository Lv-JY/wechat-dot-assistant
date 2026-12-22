// Keep the date explicit across midnight, even when the host uses another time zone.
const beijing = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function parts(t) {
  const p = Object.fromEntries(
    beijing.formatToParts(new Date(t)).map(({ type, value }) => [type, value]),
  );
  const date = p.year + '/' + p.month + '/' + p.day;
  const clock = p.hour + ':' + p.minute + (p.second === '00' ? '' : ':' + p.second);
  return { date, clock };
}

export function scheduleLabel(due, remindAt) {
  const reminder = remindAt ? parts(remindAt) : null;
  const deadline = due ? parts(due) : null;
  const items = [];
  if (reminder) items.push(reminder.date + ' ' + reminder.clock + ' 提醒');
  if (deadline) {
    const date = reminder?.date === deadline.date ? '' : deadline.date + ' ';
    items.push(date + deadline.clock + ' 截止');
  }
  return items.length ? '北京时间 ' + items.join('，') : '';
}
