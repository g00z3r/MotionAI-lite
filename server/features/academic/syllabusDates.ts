import { strict as chrono } from 'chrono-node';
import { calendarWeekday } from '../../../shared/academicCalendar';
import type { StudentContext } from '../../../shared/types';

const months = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
const monthSeparator = '(?:\\.\\s*|\\s+)';
export const datePattern = new RegExp(`\\b(?:${months})${monthSeparator}\\d{1,2}(?:st|nd|rd|th)?\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${months})\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?\\b`, 'i');
const namedSlashYear = new RegExp(`\\b(${months})${monthSeparator}(\\d{1,2})(?:st|nd|rd|th)?\\s*/\\s*(\\d{4}|\\d{2})\\b(?!/)`, 'gi');
const compactMonth = new RegExp(`\\b(${months})\\.(?=\\d{1,2}\\b)`, 'gi');
export const unannounced = /\b(?:TBA|TBD|to be (?:announced|determined|scheduled|posted)|registrar|exam(?:ination)? period|unannounced)\b/i;
export const weekdayPatterns = [/\bmon(?:day)?s?\b/i,/\btue(?:s(?:day)?)?s?\b/i,/\bwed(?:nesday)?s?\b/i,/\bthu(?:r(?:s(?:day)?)?)?s?\b/i,/\bfri(?:day)?s?\b/i,/\bsat(?:urday)?s?\b/i,/\bsun(?:day)?s?\b/i];
const validDate = (date:string) => {
  const epoch = Date.parse(date);
  return Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0,10) === date;
};
const iso = (year:number, month:number, day:number) => [year,String(month).padStart(2,'0'),String(day).padStart(2,'0')].join('-');

export function syllabusDates(text:string, documentTerm:string|null, state:StudentContext, useSemesterYear=false) {
  const dates:string[] = [], options:string[] = [], reasons:string[] = [];
  const years = [...new Set([...String(documentTerm || '').matchAll(/\b(?:19|20)\d{2}\b/g)].map(m=>Number(m[0])))];
  if (years.length === 1 && /(?:19|20)\d{2}\s*[-–/]\s*\d{2}\b/.test(documentTerm || '')) years.push(years[0]+1);
  const semesterYears = [...new Set([Number(state.semester.start.slice(0,4)), Number(state.semester.end.slice(0,4))])];
  const inTerm = (date:string) => date >= state.semester.start && date <= state.semester.end;
  const fullAcademicYear = years.length === 2 && years[1] === years[0] + 1 && /\bfall\s*[-–/&]\s*winter\b/i.test(documentTerm || '');
  const yearFor = (month:number, day:number, stated?:number, weekday?:number) => {
    if (stated !== undefined) return stated;
    const candidates = (years.length ? years : useSemesterYear ? semesterYears : []).filter(y=>validDate(iso(y,month,day)));
    const matching = candidates.filter(y=>inTerm(iso(y,month,day)));
    const weekdayMatch = weekday ? candidates.filter(y=>calendarWeekday(iso(y,month,day))===weekday) : [];
    const academic = fullAcademicYear ? (month >= 9 ? years[0] : month <= 4 ? years[1] : undefined) : undefined;
    const year = matching.length === 1 ? matching[0]
      : years.length === 1 ? candidates[0]
      : academic !== undefined && candidates.includes(academic) ? academic
      : years.length === 2 && years[1] === years[0] + 1 && weekdayMatch.length === 1 ? weekdayMatch[0]
      : undefined;
    reasons.push(year === undefined ? 'Year is unresolved.' : years.length ? 'Year comes from the document term.' : 'Year comes from the term selected for this review.');
    return year;
  };
  const add = (month:number, day:number, year?:number, weekday?:number) => {
    year = yearFor(month, day, year, weekday);
    if (year === undefined) return;
    const date = iso(year,month,day);
    if (!validDate(date)) { reasons.push('Invalid calendar date.'); return; }
    if (weekday && calendarWeekday(date) !== weekday) {
      options.push(date);
      reasons.push('The stated weekday does not match the calendar date.');
      return;
    }
    dates.push(date);
  };
  if (!datePattern.test(text)) return {dates,options,reasons};
  const contextualYears=years.length?years:useSemesterYear?semesterYears:[];
  const normalized = text
    .replace(/\b\d+(?:\.\d+)?\s*(?:%|percent\b)/gi,' ')
    .replace(/Sept\b/gi,'Sep')
    // Resolve an explicit named month before the numeric-date reader can
    // interpret the day and year in "Mar 9/27" as September 27.
    .replace(namedSlashYear, (_match, month:string, day:string, suffix:string)=>{
      const year=suffix.length===4?Number(suffix):contextualYears.find(value=>String(value).endsWith(suffix));
      if(year!==undefined)return `${month} ${day}, ${year}`;
      reasons.push('The two-digit year does not match confirmed term context.');
      return ' | ';
    })
    .replace(compactMonth, '$1. ')
    .replace(/\b(Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r(?:s(?:day)?)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\.\s+/gi,'$1 ')
    .replace(/\s+,/g,',')
    .replace(/(\d)\s+(st|nd|rd|th)\b/gi,'$1$2')
    .replace(/[–—]/g,'-')
    // Prevent leading week/module/session numbers (e.g. "Week 1 Jan 12", "2 Jan 13", "12 Mar 31") from colliding with Month Day as DD Mon YY.
    .replace(/(^|\s)(?:(?:week|wk|module|unit|class|session|meeting|lecture)\s*#?\s*)?\d{1,2}\s+(?=(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?\b(?!\d))/gi,'$1 | ')
    // Normalize explicit Month Day - Month Day ranges (e.g. "Jan 27-Jan 31") so chrono does not misread the trailing day as a 2-digit year.
    .replace(/\b((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?)\s*-\s*(?=(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}\b)/gi,'$1 to ')
    .replace(/\b([A-Za-z]{3,9}) (\d{1,2})\s*-\s*(\d{1,2})\b/g,'$1 $2 to $3');
  const prose = normalized.replace(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g,(_match,a:string,b:string,c?:string)=>{
    const first=Number(a),second=Number(b);
    if (!c && first === 24 && second === 7) return ' 24-7 ';
    const year=c?.length===4?Number(c):c?contextualYears.find(value=>String(value).endsWith(c)):undefined;
    if(c&&year===undefined){reasons.push('The two-digit year does not match confirmed term context.');return ' | ';}
    if (first>12 || second>12 || first===second) add(first>12?second:first,first>12?first:second,year);
    else {
      reasons.push('Numeric date order needs manual selection.');
      for (const [month,day] of [[first,second],[second,first]]) {
        const resolved=yearFor(month,day,year);
        if(resolved!==undefined&&validDate(iso(resolved,month,day)))options.push(iso(resolved,month,day));
      }
    }
    return ' | ';
  });
  for (const p of chrono.parse(prose,new Date(`${state.semester.start}T12:00:00Z`))) {
    if (!p.start.isCertain('month') || !p.start.isCertain('day')) continue;
    // Only trust chrono's parsed year when a 4-digit year or explicit apostrophe year ('26) appears in the matched span,
    // preventing adjacent table weights, chapter numbers, or week numbers from being hallucinated as 2-digit years.
    const hasExplicitYear = /\b(?:19|20)\d{2}\b|['’]\d{2}\b/.test(p.text);
    for (const part of [p.start,p.end]) if (part?.isCertain('day')) {
      const preceding=prose.slice(Math.max(0,p.index-15),p.index).match(/(?:^|\s)(\p{L}+)\.?\s*,?\s*$/u)?.[1]||'';
      const weekday = weekdayPatterns.findIndex(pattern=>pattern.test(p.text)||pattern.test(preceding))+1;
      add(part.get('month')!,part.get('day')!,hasExplicitYear && part.isCertain('year')?part.get('year')!:undefined,part===p.start?weekday:undefined);
    }
  }
  return {dates:[...new Set(dates)],options:[...new Set(options)],reasons:[...new Set(reasons)]};
}
