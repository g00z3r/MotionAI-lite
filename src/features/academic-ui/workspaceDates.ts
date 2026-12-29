import { instant, localParts } from '../../../shared/calendarTime';
import { formatCalendarDate, formatClockMinutes, formatWallRange } from '../../../shared/presentationDates';

export const dayDate = (date: string) => new Date(date + 'T12:00:00Z');
export const longDate = formatCalendarDate;
export const shortDate = longDate;
export const monthDay = longDate;
export const timeRange = formatWallRange;
export const dateRange = (start: string, end: string) => start === end ? longDate(start) : longDate(start) + ' to ' + longDate(end);
export function dateTime(value: string, timezone: string) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return value;
  const parts = localParts(time, timezone);
  return longDate(parts.date) + ' · ' + clockLabel(parts.minutes);
}
export const clockValue = (minute: number) =>
  String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
export const clockMinute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const clockLabel = formatClockMinutes;
export function timestamp(value: string, timezone: string) {
  const [date, clock] = value.split('T');
  const result = instant(date, clockMinute(clock), timezone);
  const local = localParts(result, timezone);
  if (local.date !== date || local.minutes !== clockMinute(clock)) {
    throw new Error('That local time does not exist because the clocks change. Choose another time.');
  }
  return new Date(result).toISOString();
}
export function dateInput(value: string, timezone: string) {
  const { date, minutes } = localParts(Date.parse(value), timezone);
  return date + 'T' + clockValue(minutes);
}
