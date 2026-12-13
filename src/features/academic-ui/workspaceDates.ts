import { instant, localParts } from '../../../shared/calendarTime';

const label = new Intl.DateTimeFormat('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const dayLabel = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const longLabel = new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

export const dayDate = (date: string) => new Date(date + 'T12:00:00Z');
export const shortDate = (date: string) => label.format(dayDate(date));
export const monthDay = (date: string) => dayLabel.format(dayDate(date));
export const longDate = (date: string) => longLabel.format(dayDate(date));
export const clockValue = (minute: number) =>
  String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
export const clockMinute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const clockLabel = (minute: number) => {
  const hour = Math.floor(minute / 60) % 24;
  return (hour % 12 || 12) + ':' + String(minute % 60).padStart(2, '0') + (hour < 12 ? ' AM' : ' PM');
};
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
