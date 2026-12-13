// Local wall-clock conversion uses the profile's IANA zone, including DST.
const formatters = new Map<string, Intl.DateTimeFormat>();
export function localParts(time: number, timezone: string) {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    formatters.set(timezone, formatter);
  }
  const parts = formatter.formatToParts(time);
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour)*60 + Number(p.minute) };
}
export function instant(date: string, minutes: number, zone: string) {
  const target = Date.parse(`${date}T00:00:00Z`) + minutes*60000;
  let value = target;
  for (let i=0; i<4; i++) {
    const p = localParts(value, zone);
    const actual = Date.parse(`${p.date}T00:00:00Z`) + p.minutes*60000;
    if (actual === target) return value;
    value += target-actual;
  }
  throw new Error('Time falls in a daylight-saving clock gap.');
}

export function isAllDayEvent(start:string,end:string,zone:string) {
  const from=Date.parse(start),to=Date.parse(end);
  return from<to&&from%60000===0&&to%60000===0&&localParts(from,zone).minutes===0&&localParts(to,zone).minutes===0;
}

export function overlapsLocalDates(start: string, end: string, first: string, last: string, zone: string) {
  return localParts(Date.parse(start), zone).date <= last &&
    localParts(Date.parse(end) - 1, zone).date >= first;
}
