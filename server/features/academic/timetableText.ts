import type { TimetableKind, TimetableMeeting } from '../../../shared/timetable';
import type { SourceEvidence } from '../../../shared/types';

export const dayNames = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const dayPattern = /\b(Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:rs?(?:day)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\b/gi;
export const daysIn = (text: string) => [...new Set([...text.matchAll(dayPattern)].map(match =>
  dayNames.findIndex(day => day.toLowerCase().startsWith(match[0].toLowerCase().slice(0, 3))) + 1))];
const codePattern = /\b([A-Z][A-Z&]{1,11})[ \t\n-]*([0-9][A-Z0-9]{1,5})\b/g;
const excludedSubjects = /^(?:MON|TUE|WED|THU|FRI|SAT|SUN|MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY|JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|ROOM|SECTION|TERM|WEEK|FALL|WINTER|SPRING|SUMMER|BLDG|BUILDING|HALL|LECTURE|TUTORIAL|SEMINAR|LAB|CLASS|CENTRE|CENTER)$/;
export function courseCodeIn(text: string) {
  return [...text.toUpperCase().matchAll(codePattern)].find(match => !excludedSubjects.test(match[1]) && !/^\d$/.test(match[2]));
}
const typePattern = /\b(lectures?|lec|le(?=\s*\/)|tutorials?|tut|di(?=\s*\/)|discussions?|disc|recitations?|laborator(?:y|ies)|labs?|la(?=\s*\/)|seminars?|sem|workshops?|wrk)\b/i;
export function meetingKind(text: string): TimetableKind {
  const label = text.match(typePattern)?.[1].toLowerCase().slice(0, 3);
  if (label === 'lec' || label === 'le') return 'lecture';
  if (label === 'tut' || label === 'dis' || label === 'rec' || label === 'di') return 'tutorial';
  if (label === 'lab' || label === 'la') return 'lab';
  if (label === 'sem') return 'seminar';
  if (label === 'wor' || label === 'wrk') return 'workshop';
  return 'class';
}
export const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const minute = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const timeToken = /\b(\d{1,2}):(\d{2})\s*([AP]M)?\b/gi;
const validTime = (h: number, m: number, meridiem?: string) => m < 60 && h < 24 && (!meridiem || h > 0 && h <= 12);
const asMinute = (h: number, m: number, meridiem?: string) => (meridiem ? h % 12 + (meridiem === 'PM' ? 12 : 0) : h) * 60 + m;
const cleanTime = (text: string) => text.replace(/(\d)\s*([ap])\s*\.?\s*m\.?/gi, '$1$2M').replace(/[‐‑–—−]/g, '-')
  .replace(/\b(\d{1,2})[.-](\d{2})(?=[AP]M\b)/g,'$1:$2');
export function axisTime(text: string) {
  const match = [...cleanTime(text).matchAll(timeToken)][0];
  if (match) {
    const [,hour,minutes,suffix] = match;
    if (validTime(+hour,+minutes,suffix)) return { value: asMinute(+hour,+minutes,suffix?.toUpperCase()), absolute: !!suffix || +hour === 0 || +hour >= 13 };
  }
  const whole = cleanTime(text).trim().match(/^(\d{1,2})\s*([AP]M)$/i);
  if (whole && +whole[1] >= 1 && +whole[1] <= 12) return { value: asMinute(+whole[1],0,whole[2].toUpperCase()), absolute: true };
}

export function writtenRange(text: string, approximateStart?:number): {start?:number;end?:number;tail:string} | undefined {
  const normalized = cleanTime(text);
  const tokens = [...normalized.matchAll(timeToken)];
  for (let i = 1; i < tokens.length; i++) {
    const a = tokens[i-1], b = tokens[i];
    const between = normalized.slice(a.index! + a[0].length, b.index);
    if (!/^\s*(?:-|to)?\s*$/i.test(between)) continue;
    const [,h1,m1,s1] = a, [,h2,m2,s2] = b;
    if (!validTime(+h1,+m1,s1) || !validTime(+h2,+m2,s2)) continue;
    const options = (hour: number, minutes: number, suffix?: string) => suffix || hour === 0 || hour > 12
      ? [asMinute(hour,minutes,suffix?.toUpperCase())] : [asMinute(hour,minutes,'AM'),asMinute(hour,minutes,'PM')];
    const ordered = options(+h1,+m1,s1).flatMap(start => options(+h2,+m2,s2).map(end => ({ start,end })))
      .filter(({start,end}) => end > start && end - start <= 8*60).sort((a,b) => a.end-a.start-b.end+b.start);
    if (ordered.length === 1 || ordered[0] && ordered[0].end-ordered[0].start < ordered[1].end-ordered[1].start) {
      return { ...ordered[0], tail: normalized.slice(b.index! + b[0].length) };
    }
    // A leading zero, or 13+ elsewhere in the range, identifies a 24-hour listing.
    if (!s1 && !s2 && (h1.startsWith('0') || +h1 >= 13 || +h2 >= 13) && +h1*60 + +m1 < +h2*60 + +m2) {
      return { start: +h1*60 + +m1, end: +h2*60 + +m2, tail: normalized.slice(b.index! + b[0].length) };
    }
    if (approximateStart!==undefined) {
      const near=ordered.filter(option=>Math.abs(option.start-approximateStart)<100);
      if (near.length===1) return {...near[0],tail:normalized.slice(b.index! + b[0].length)};
    }
    return { tail: normalized.slice(b.index! + b[0].length) };
  }
}

export function meetingFromText(id: string, raw: string, evidence: SourceEvidence, day?: number, approximateStart?:number): TimetableMeeting {
  const text = raw.replace(/\r/g, '').trim();
  const identityLines=text.split('\n').slice(0,4).join('\n');
  const code = identityLines.split('\n').map(line=>courseCodeIn(line)).find(match=>match?.index===0) || courseCodeIn(identityLines);
  const written = writtenRange(text,approximateStart);
  const kind = meetingKind(text);
  const codeOffset=code ? text.toUpperCase().indexOf(code[0]) : -1;
  const identityTail = code && codeOffset>=0 ? text.slice(codeOffset + code[0].length) : text;
  const section = identityTail.match(/^\s*[-–]?\s*(?:(?:section|sec)\s*[:#]?\s*)?([A-Z]{1,3}\d{1,3}|\d{2,3})\b/i)?.[1].toUpperCase()
    .replace(/^([A-Z])O(\d)$/u,(_,prefix:string,digit:string)=>`${prefix}0${digit}`);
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
  const header = (line:string) => {
    const code=courseCodeIn(line);
    return code?.index===0 && (/\d\s*[-–]\s*\d{0,3}\s*$/.test(line) || /\s/.test(code[0]) || !!writtenRange(line) || meetingKind(line)!=='class');
  };
  const result: TimetableMeeting[] = [];
  for (let i=0; i<lines.length; i++) {
    const line = lines[i].trim();
    if (!header(line)) continue;
    const first=i;
    const context = [line];
    while (context.length < 8 && i+1 < lines.length && (!header(lines[i+1].trim()) ||
      /^\s*(?:[A-Z]{1,4}\s*\d{1,4}[A-Z]?)\s*$/i.test(lines[i+1]) && !!writtenRange(context.join('\n')) &&
        (!lines[i+2] || header(lines[i+2].trim()) || !/\d{1,2}:\d{2}|\b(?:lecture|class|lab|tutorial)\b/i.test(lines[i+2])))) {
      context.push(lines[++i]);
    }
    const source = context.join('\n');
    const explicitDays = columnDay ? [columnDay] : daysIn(source);
    for (const [index,day] of (explicitDays.length ? explicitDays : [undefined]).entries()) {
      const lineIndex=day && !columnDay ? context.findIndex(item=>daysIn(item).includes(day) && writtenRange(item)) : -1;
      const own=explicitDays.length>1 && lineIndex>0 ? [context[0],context[lineIndex],...context.slice(lineIndex+1,lineIndex+2).filter(item=>!daysIn(item).length)].join('\n') : source;
      const row=meetingFromText(`${id}:${page}:line${first}:${index}`,own,{page,text:own.slice(0,6000),method:'row',locator:`Listing rows ${first+1}–${i+1}`},day);
      if (!row.start && !writtenRange(own) && !row.delivery && !(columnDay && /\d{1,2}:\d{2}/.test(own))) continue;
      result.push(row);
    }
  }
  return result;
}
