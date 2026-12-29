const emailPattern = /[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/g;
const namePattern = /^(?:(?:dr|prof)\.?\s+)?[\p{Lu}][\p{L}.'’–-]*(?:\s+[\p{L}][\p{L}.'’–-]*){1,5}$/u;
const nonPerson = /\b(?:course|department|faculty|university|registrar|accessibility|office|help|support|information|team|services?|library)\b/i;

export function explicitContactName(text: string, email: string): string | undefined {
  const emails = [...text.matchAll(emailPattern)];
  if (emails.length !== 1 || emails[0][0].toLowerCase() !== email.toLowerCase()) return;
  const prefix = text.slice(0, emails[0].index).trim();
  const name = prefix.match(/^(?:[-•▪*]\s*)?(?:(?:teaching assistant|TA|instructor|professor)\s*:\s*)?(.+?)\s*(?::|[–—]|\s-\s)\s*$/i)?.[1]?.trim();
  if (name && namePattern.test(name) && !nonPerson.test(name)) return name;
}

export function wallClock(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export function inferOfficeClockRange(h1: number, m1: number, h2: number, m2: number) {
  if (h1 < 1 || h1 > 12 || h2 < 1 || h2 > 12 || m1 > 59 || m2 > 59) return;
  const candidates = [0, 720].flatMap(first => [0, 720].map(last => ({
    start: first + h1 % 12 * 60 + m1, end: last + h2 % 12 * 60 + m2
  }))).filter(({ start, end }) => start >= 480 && end <= 1230 && end > start && end - start <= 240);
  if (candidates.length !== 1) return;
  const [{ start, end }] = candidates;
  return { startTime: wallClock(start), endTime: wallClock(end) };
}

const standardDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const officeDays = [/\b(?:mo\.|mon(?:day)?\b)/i, /\b(?:tu\.?\b|tue(?:sday)?\b)/i,
  /\b(?:we\.|wed(?:nesday)?\b)/i, /\b(?:th\.?\b|thu(?:rsday)?\b)/i,
  /\b(?:fr\.|fri(?:day)?\b)/i, /\b(?:sa\.|sat(?:urday)?\b)/i, /\b(?:su\.|sun(?:day)?\b)/i];

export function sourceOfficeHours(text: string) {
  if (!/\b(?:office|consultation|student)\s+hours?\b/i.test(text) || /\b(?:appointment|TBA|TBD|or|except|alternate)\b/i.test(text)) return;
  const ranges = [...text.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(?:[-–—−]|to)\s*(\d{1,2})(?::(\d{2}))?\b/g)];
  if (ranges.length !== 1 || /\b(?:[ap]\.?m\.?|\d{4})\b/i.test(text)) return;
  const [, first, m1, last, m2] = ranges[0];
  const clock = inferOfficeClockRange(Number(first), Number(m1 ?? 0), Number(last), Number(m2 ?? 0));
  const weekdays = officeDays.flatMap((day, index) => day.test(text) ? [index + 1] : []);
  if (clock && weekdays.length) return { ...clock, weekdays };
}

export function displayCourseTime(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

export function displayCourseHours(schedule: { weekdays: number[]; startTime: string; endTime: string }) {
  return `${schedule.weekdays.map(day => standardDays[day - 1]).join(', ')} ${displayCourseTime(schedule.startTime)}–${displayCourseTime(schedule.endTime)}`;
}

export function displayCourseLocation(value?: string | null) {
  return value?.trim().replace(/\s+/g, ' ').replace(/^([A-Z]{2,8})\s*[-:]\s*(\d[\w-]*)$/, '$1 $2') || '';
}
