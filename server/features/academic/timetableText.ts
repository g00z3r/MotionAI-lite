import type { TimetableKind, TimetableMeeting } from '../../../shared/timetable';
import type { SourceEvidence } from '../../../shared/types';

export const dayNames = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const dayPattern = /\b(Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:rs?(?:day)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?|Mo|Tu|We|Th|Fr|Sa|Su)\b/gi;
const dayAbbrevMap: Record<string, number> = { mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6, su: 7 };
const compactTwoLetter = /\b((?:Mo|Tu|We|Th|Fr|Sa|Su){2,7})\b/g;
const compactSingleLetter = /\b((?:Th|Tu|Sa|Su|[MTWRF])(?:[/, ]?(?:Th|Tu|Sa|Su|[MTWRF])){1,6})\b/g;

export function daysIn(text: string): number[] {
  const found = new Set<number>();
  for (const match of text.matchAll(dayPattern)) {
    const token = match[1].toLowerCase();
    // Avoid matching two-letter English words inside regular prose unless capitalized (Mo/Tu/We/Th/Fr/Sa/Su)
    if (token.length === 2 && !/^(?:Mo|Tu|We|Th|Fr|Sa|Su|MO|TU|WE|TH|FR|SA|SU)$/.test(match[1])) continue;
    // Avoid matching 2-letter building codes before room numbers (e.g. "SA 304", "TH 201")
    const after = text.slice(match.index! + match[0].length);
    if (token.length === 2 && /^\s+\d{2,4}[A-Z]?\b(?!\s*(?::|[ap]\.?m\b))/i.test(after)) continue;
    const idx = dayAbbrevMap[token.slice(0, 2)];
    if (idx) found.add(idx);
  }
  for (const match of text.matchAll(compactTwoLetter)) {
    for (const pair of match[1].match(/Mo|Tu|We|Th|Fr|Sa|Su/g) ?? []) {
      const idx = dayAbbrevMap[pair.toLowerCase()];
      if (idx) found.add(idx);
    }
  }
  // Compact single-letter schedules like MWF, TR, TTh, MTWRF, M/W/F, M W F
  for (const match of text.matchAll(compactSingleLetter)) {
    const raw = match[1];
    // Reject words that aren't true schedule codes (must be all-caps or standard TTh/TuTh, and >=2 day tokens)
    if (/[a-z]/.test(raw) && !/^(?:M|Tu|T|W|Th|R|F|Sa|Su)(?:[/, ]?(?:M|Tu|T|W|Th|R|F|Sa|Su))+$/u.test(raw)) continue;
    const tokens = raw.match(/Th|Tu|Sa|Su|[MTWRF]/g) ?? [];
    if (tokens.length < 2) continue;
    // Avoid false hits on 2-letter acronyms like "FM", "RM", "TM", "WM", "MT", "MR" unless separated by / or preceded by whitespace & followed by a time
    if (tokens.length === 2 && !/[\/,]/.test(raw) && !/^(?:MW|TR|WF|MF|TuTh|TTh|MT|WR|RF)$/i.test(raw)) continue;
    if (/^(?:MT|MF|WF|RF|WR)$/.test(raw) && !/\d{1,2}(?::\d{2})?\s*(?:[ap]m|\s*-)/i.test(text.slice(match.index!))) continue;
    const mapped = tokens.map(t =>
      t === 'M' ? 1 : t === 'T' || t === 'Tu' ? 2 : t === 'W' ? 3 : t === 'R' || t === 'Th' ? 4 : t === 'F' ? 5 : t === 'Sa' ? 6 : 7
    );
    if (new Set(mapped).size === mapped.length) {
      for (const d of mapped) found.add(d);
    }
  }
  return [...found];
}
const codePattern = /\b([A-Z][A-Z&]{1,11})[ \t\n-]*([0-9][A-Z0-9]{1,5})\b/g;
const excludedSubjects = /^(?:MON|TUE|WED|THU|FRI|SAT|SUN|MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY|JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|ROOM|RM|CRN|SECTION|SEC|TERM|WEEK|FALL|WINTER|SPRING|SUMMER|BLDG|BUILDING|HALL|LECTURE|LEC|TUTORIAL|TUT|SEMINAR|SEM|LAB|PRA|PRAC|PRACTICAL|CLASS|CENTRE|CENTER|FLOOR|FLR|PAGE|UNIT|DATE|TIME|ONLINE|ZOOM|SYNC|ASYNC)$/;
export function courseCodeIn(text: string) {
  return [...text.toUpperCase().matchAll(codePattern)].find(match => !excludedSubjects.test(match[1]) && !/^\d$/.test(match[2]));
}
const typePattern = /\b(lectures?|lec|le(?=\s*\/)|tutorials?|tut|di(?=\s*\/)|discussions?|disc|recitations?|laborator(?:y|ies)|labs?|la(?=\s*\/)|practicals?|prac|pra|seminars?|sem|workshops?|wrk|studios?|stu|clinics?|cli)(?=\b|\d)/i;
export function meetingKind(text: string): TimetableKind {
  const label = text.match(typePattern)?.[1].toLowerCase().slice(0, 3);
  if (label === 'lec' || label === 'le') return 'lecture';
  if (label === 'tut' || label === 'dis' || label === 'rec' || label === 'di') return 'tutorial';
  if (label === 'lab' || label === 'la' || label === 'pra' || label === 'cli') return 'lab';
  if (label === 'sem') return 'seminar';
  if (label === 'wor' || label === 'wrk' || label === 'stu') return 'workshop';
  return 'class';
}
export const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const minute = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const timeToken = /\b(\d{1,2})(?::(\d{2}))\s*([AP]M)?\b|\b(\d{1,2})\s*([AP]M)\b/gi;
const validTime = (h: number, m: number, meridiem?: string) => m < 60 && h < 24 && (!meridiem || h > 0 && h <= 12);
const asMinute = (h: number, m: number, meridiem?: string) => (meridiem ? h % 12 + (meridiem === 'PM' ? 12 : 0) : h) * 60 + m;
const cleanTime = (text: string) => text.replace(/(\d)\s*([ap])\s*\.?\s*m\.?/gi, '$1$2M').replace(/[‐‑–—−]/g, '-')
  .replace(/\b(\d{1,2})[.-](\d{2})(?=[AP]M\b)/g,'$1:$2');
export function axisTime(text: string, allowBareHour = false) {
  const match = [...cleanTime(text).matchAll(timeToken)][0];
  if (match) {
    const hour = +(match[1] ?? match[4]);
    const minutes = match[2] ? +match[2] : 0;
    const suffix = (match[3] ?? match[5])?.toUpperCase();
    if (validTime(hour, minutes, suffix)) return { value: asMinute(hour, minutes, suffix), absolute: !!suffix || hour === 0 || hour >= 13 };
  }
  if (allowBareHour) {
    const bare = text.trim().match(/^(\d{1,2})$/);
    if (bare && +bare[1] >= 7 && +bare[1] <= 23) return { value: +bare[1] * 60, absolute: +bare[1] >= 13 };
  }
}

export function writtenRange(text: string, approximateStart?:number, prefer24h = false): {start?:number;end?:number;tail:string} | undefined {
  const normalized = cleanTime(text);
  const tokens = [...normalized.matchAll(timeToken)];
  for (let i = 1; i < tokens.length; i++) {
    const a = tokens[i-1], b = tokens[i];
    const between = normalized.slice(a.index! + a[0].length, b.index);
    if (!/^\s*(?:-|to)?\s*$/i.test(between)) continue;
    const h1Str = a[1] ?? a[4], m1Str = a[2] ?? '00', s1 = (a[3] ?? a[5])?.toUpperCase();
    const h2Str = b[1] ?? b[4], m2Str = b[2] ?? '00', s2 = (b[3] ?? b[5])?.toUpperCase();
    const h1 = +h1Str, m1 = +m1Str, h2 = +h2Str, m2 = +m2Str;
    if (!validTime(h1, m1, s1) || !validTime(h2, m2, s2)) continue;
    if (prefer24h && !s1 && !s2 && h1 * 60 + m1 < h2 * 60 + m2) {
      return { start: h1 * 60 + m1, end: h2 * 60 + m2, tail: normalized.slice(b.index! + b[0].length) };
    }
    const options = (hour: number, minutes: number, suffix?: string) => suffix || hour === 0 || hour > 12
      ? [asMinute(hour, minutes, suffix)] : [asMinute(hour, minutes, 'AM'), asMinute(hour, minutes, 'PM')];
    const ordered = options(h1, m1, s1).flatMap(start => options(h2, m2, s2).map(end => ({ start, end })))
      .filter(({start, end}) => end > start && end - start <= 8 * 60).sort((a, b) => a.end - a.start - b.end + b.start);
    if (ordered.length === 1 || ordered[0] && ordered[0].end - ordered[0].start < ordered[1].end - ordered[1].start) {
      return { ...ordered[0], tail: normalized.slice(b.index! + b[0].length) };
    }
    // A leading zero, or 13+ elsewhere in the range, identifies a 24-hour listing.
    if (!s1 && !s2 && (h1Str.startsWith('0') || h1 >= 13 || h2 >= 13) && h1 * 60 + m1 < h2 * 60 + m2) {
      return { start: h1 * 60 + m1, end: h2 * 60 + m2, tail: normalized.slice(b.index! + b[0].length) };
    }
    if (approximateStart !== undefined) {
      const near = ordered.filter(option => Math.abs(option.start - approximateStart) < 100);
      if (near.length === 1) return { ...near[0], tail: normalized.slice(b.index! + b[0].length) };
    }
    // Disambiguate daytime academic hours when only one reading falls inside 06:30–22:15 (e.g. 1:00-2:30 -> 13:00-14:30, 10:00-11:00 -> 10:00-11:00)
    const daytime = ordered.filter(option => option.start >= 6 * 60 + 30 && option.end <= 22 * 60 + 15);
    if (daytime.length === 1) {
      return { ...daytime[0], tail: normalized.slice(b.index! + b[0].length) };
    }
    return { tail: normalized.slice(b.index! + b[0].length) };
  }
}

export function meetingFromText(id: string, raw: string, evidence: SourceEvidence, day?: number, approximateStart?:number, prefer24h = false): TimetableMeeting {
  const text = raw.replace(/\r/g, '').trim();
  const identityLines=text.split('\n').slice(0,4).join('\n');
  const code = identityLines.split('\n').map(line=>courseCodeIn(line)).find(match=>match?.index===0) || courseCodeIn(identityLines);
  const written = writtenRange(text, approximateStart, prefer24h);
  const kind = meetingKind(text);
  const codeOffset=code ? text.toUpperCase().indexOf(code[0]) : -1;
  const identityTail = code && codeOffset>=0 ? text.slice(codeOffset + code[0].length).replace(/^\s+[FSY](?=\s|$)/, '') : text;
  const attachedSection = text.match(/\b(?:LEC|TUT|LAB|PRA|SEM|DIS|WRK|STU)[- ]?(\d{2,4}[A-Z]?)\b/i);
  const section = (
    identityTail.match(/^\s*[-–]?\s*(?:(?:section|sec)\s*[:#]?\s*)?([A-Z]{1,3}\d{1,4}|\d{2,4})\b/i)?.[1]
    ?? (attachedSection ? `${attachedSection[0].slice(0, 3).toUpperCase()}${attachedSection[1]}` : undefined)
  )?.toUpperCase().replace(/^([A-Z])O(\d)$/u,(_,prefix:string,digit:string)=>`${prefix}0${digit}`);
  const name=text.match(/\b(?:course title|course name)\s*:\s*([^\n|]+)/i)?.[1].trim().slice(0,100);
  const delivery = text.match(/\b(?:online\s+asynchronous|asynchronous|online\s+synchronous|synchronous|online|remote|hybrid|in[ -]person)\b/i)?.[0];
  const room = text.match(/\b(?:location|room|building|where)\s*:\s*([^\n|]+)/i)?.[1] || text.match(/^\s*(?:LE|DI|LA|SE)\s*\/\s*([^\n|]+)/im)?.[1];
  const tail = written?.tail.replace(/^[\s|,;]+/, '').split(/\n(?=\s*(?:instructor|enrolled|drop|change|crn)\b)/i)[0];
  const location = (room || tail)?.replace(/^(?:location|room|building|where)\s*:\s*/i,'').replace(/\bBidg\b/g,'Bldg')
    .replace(/^\s*(?:AM|PM)\b/i,'').replace(/^[^A-Za-z0-9]+/,'').replace(/\b([A-Z])([A-Z])\.(?=\s+[A-Z][a-z]+)/g,'$1.$2.')
    .replace(/\bformat\b.*$/i,'')
    .replace(/\s+/g,' ').replace(/\s+\.$/,'.').trim().slice(0, 300);
  const issues = [];
  if (!code) issues.push('The course code could not be read.');
  if (!day) issues.push('The day heading could not be matched.');
  if (written?.start === undefined) issues.push('The source does not give an unambiguous time range.');
  if (/asynchronous/i.test(delivery || '')) issues.push('Asynchronous course. Save it without a class time if appropriate.');
  return { id, code: code ? `${code[1]} ${code[2]}` : '', name, kind, section, location: location || undefined, delivery,
    day, start: written?.start === undefined ? undefined : clock(written.start), end: written?.end === undefined ? undefined : clock(written.end),
    issues, include: !!code && !!day && written?.start !== undefined && !/asynchronous/i.test(delivery || ''), evidence,
    timing: written?.start === undefined ? undefined : 'written' };
}

export function listingMeetings(text: string, id: string, page: number, columnDay?:number) {
  const lines = text.split(/\r?\n/).filter(line => line.trim()).map(line=>line.replace(/^\s*(?:\|\s*)+/,'') || line);
  const prefer24h = /\b(?:1[3-9]|2[0-3]):[0-5]\d\b/.test(text);
  const header = (line:string) => {
    const code=courseCodeIn(line);
    if (!code || code.index !== 0) return false;
    // Guard against room lines like "MC 2065" or "BA 1130" masquerading as a new course header
    if (/^[A-Z]{2,3}\s+\d{3,4}[A-Z]?$/i.test(line.trim())) return false;
    return /\d\s*[-–]\s*\d{0,3}\s*$/.test(line) || /\s/.test(code[0]) || !!writtenRange(line, undefined, prefer24h) || meetingKind(line)!=='class' || /^[A-Z]{2,6}\d{3,4}[A-Z]\d?\b/.test(line);
  };
  const result: TimetableMeeting[] = [];
  for (let i=0; i<lines.length; i++) {
    const line = lines[i].trim();
    if (!header(line)) continue;
    const first=i;
    const context = [line];
    while (context.length < 12 && i+1 < lines.length && (!header(lines[i+1].trim()) ||
      /^\s*(?:[A-Z]{1,4}\s*\d{1,4}[A-Z]?)\s*$/i.test(lines[i+1]) && !!writtenRange(context.join('\n'), undefined, prefer24h) &&
        (!lines[i+2] || header(lines[i+2].trim()) || !/\d{1,2}:\d{2}|\b(?:lecture|class|lab|tutorial|lec|tut|pra)\b/i.test(lines[i+2])))) {
      context.push(lines[++i]);
    }
    // Check if this course block contains multiple distinct timed component lines (e.g. PeopleSoft / Quest / ACORN list view:
    // "CS 135 - Functional Programs" followed by "LEC 001 MoWeFr 10:30AM - 11:20AM MC 2065" and "TUT 101 Th 1:30PM - 2:20PM MC 4020")
    const timedLines = context.map((item, idx) => ({ item, idx, days: columnDay ? [columnDay] : daysIn(item), range: writtenRange(item, undefined, prefer24h) }))
      .filter(entry => entry.range?.start !== undefined);
    if (timedLines.length >= 2 && !columnDay) {
      const courseHeader = context[0];
      let subIndex = 0;
      for (const entry of timedLines) {
        const nextLine = context[entry.idx + 1];
        const attachNext = nextLine && !writtenRange(nextLine, undefined, prefer24h) && !daysIn(nextLine).length && /\b(?:location|room|building|bldg)\b|^[A-Z]{2,4}\s+\d{2,4}/i.test(nextLine);
        const own = [courseHeader, entry.item, ...(attachNext ? [nextLine] : [])].join('\n');
        const entryDays = entry.days.length ? entry.days : [undefined];
        for (const day of entryDays) {
          result.push(meetingFromText(`${id}:${page}:line${first}:${subIndex++}`, own, { page, text: own.slice(0, 6000), method: 'row', locator: `Listing rows ${first+1}–${i+1}` }, day, undefined, prefer24h));
        }
      }
      continue;
    }
    const source = context.join('\n');
    const explicitDays = columnDay ? [columnDay] : daysIn(source);
    for (const [index,day] of (explicitDays.length ? explicitDays : [undefined]).entries()) {
      const lineIndex=day && !columnDay ? context.findIndex(item=>daysIn(item).includes(day) && writtenRange(item, undefined, prefer24h)) : -1;
      const own=explicitDays.length>1 && lineIndex>0 ? [context[0],context[lineIndex],...context.slice(lineIndex+1,lineIndex+2).filter(item=>!daysIn(item).length)].join('\n') : source;
      const row=meetingFromText(`${id}:${page}:line${first}:${index}`,own,{page,text:own.slice(0,6000),method:'row',locator:`Listing rows ${first+1}–${i+1}`},day,undefined,prefer24h);
      if (!row.start && !writtenRange(own, undefined, prefer24h) && !row.delivery && !(columnDay && /\d{1,2}:\d{2}/.test(own))) continue;
      result.push(row);
    }
  }
  return result;
}
