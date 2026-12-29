const dateLabel = new Intl.DateTimeFormat('en-US', {
  weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'
});

export function formatCalendarDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const time = new Date(date + 'T12:00:00Z');
  return Number.isFinite(time.getTime()) ? dateLabel.format(time) : date;
}
export function formatClockMinutes(minute: number) {
  const hour = Math.floor(minute / 60) % 24;
  return (hour % 12 || 12) + ':' + String(minute % 60).padStart(2, '0') + (hour < 12 ? ' AM' : ' PM');
}
export function formatWallTime(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  return formatClockMinutes(hour * 60 + minute);
}
export function formatWallRange(start: string, end: string) {
  return formatWallTime(start) + '–' + formatWallTime(end);
}
export function formatApplicationMessage(text: string) {
  return text.replace(/\b\d{4}-\d\d-\d\d\b(?!T\d)/g, formatCalendarDate)
    .replace(/\b(\d\d:\d\d)[–—](\d\d:\d\d)\b(?!\s*[AP]M)/g, (_, from, to) => formatWallRange(from, to));
}

export function formatLecturePublishing(text: string) {
  return formatApplicationMessage(text).replace(/\b(1[0-2]|[1-9])(?::([0-5]\d))?\s*([ap])\.?m\b\.?/gi,
    (_, hour, minute, meridiem) => hour + ':' + (minute ?? '00') + ' ' + meridiem.toUpperCase() + 'M');
}
