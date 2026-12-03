import type { StudentContext } from '../../../../shared/types';
import { localTimestamp,parseTime,resolveDate,resolveCourse } from './actions';
import { ExtraAction,SessionState } from './state';
import { ToolError } from './errors';
import nlp from 'compromise';
import {recordMatches} from './matching';
import { localParts } from '../../../../shared/calendarTime';
export function findMentionedCourse(ctx: StudentContext, text: string): string | undefined {
  const lower = text.toLowerCase();
  const hasWord = (token: string) => new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower);
  const matches=new Set<string>();
  for (const c of ctx.courses) {
    const tokens = [c.name, c.code, c.id, ...c.name.split(/\s+/).filter(w => w.length >= 4)].map(s => s.toLowerCase());
    if (tokens.some(hasWord)) matches.add(c.id);
  }
  for(const [pattern,alias] of [[/\bcalc\b/i,'calculus'],[/\bpsych\b/i,'psych'],[/\bphys(?:ics)?\b/i,'physics'],[/\bcs\b|data structures/i,'cs']] as const){if(pattern.test(lower)){try{matches.add(resolveCourse(ctx,alias).id);}catch{/* Leave ambiguous or unknown courses unresolved. */}}}
  return matches.size===1?ctx.courses.find(c=>c.id===[...matches][0])?.name:undefined;
}

export function findDateToken(text: string): string | undefined {
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  if (/\btomorrow\b/i.test(text)) return 'tomorrow';
  if (/\byesterday\b/i.test(text)) return 'yesterday';
  if (/\btoday\b/i.test(text)) return 'today';
  const wd = text.match(/\b((?:this|next)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
  if (wd) return wd[0];
  return undefined;
}

export function commitmentTitle(text: string) {
  const opening = text.trim().match(/^(?:(?:actually|no|please)[, ]+)*(?:(?:can|could|would) you\s+)?(?:i (?:have|got|am attending)|i've got|add|book|schedule|create|put)\s+(?:(?:a|an|my|another|new)\s+)?(.+)/i);
  return opening?.[1].split(/\s+(?:on\s+(?=(?:the\s+)?\d|[a-z]+\s+\d|(?:this|next)\b|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|from(?=\s+\d)|at(?=\s+(?:\d|noon|midnight))|today\b|tomorrow\b|(?:this |next )?(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\d{4}-\d\d-\d\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d|for\s+\d+\s+(?:min|hour))/i)[0].trim().replace(/[.!?]+$/, '');
}

export function declaresCommitment(text: string) {
  const title = commitmentTitle(text);
  return !!title && /\b(?:commitment|appointment|meeting|shift|seminar|practice|event|dinner|lunch|work|volunteering|dentist|doctor|interview|reservation)\b/i.test(title)
    && !/\b(?:has been|got|was|is now)\s+(?:moved|rescheduled|shifted|cancelled|canceled|called off)\b/i.test(text);
}

export function parseMinutesMention(text: string): number | undefined {
  if(/[-−]\s*\d+(?:\.\d+)?\s*-?\s*(?:minutes?|mins?|hours?|hrs?)\b/i.test(text))throw new ToolError('INVALID_INPUT','Study minutes cannot be negative.');
  const mins = text.match(/\b(\d+(?:\.\d+)?)\s*-?\s*(?:minutes?|mins?|m)\b/i);
  if (mins) {const value=Number(mins[1]);if(!Number.isInteger(value))throw new ToolError('INVALID_INPUT','Use a whole number of study minutes.');return value;}
  const hrs = text.match(/\b(\d+(?:\.\d+)?)\s*-?\s*(?:hours?|hrs?)\b/i);
  if (hrs) return Math.round(Number(hrs[1]) * 60);
  if (/\bhalf(?:[- ](?:an? )?)hour\b/i.test(text)) return 30;
  return undefined;
}

export function parseConfidenceChange(text: string, currentConfidence: number): number | undefined {
  const explicit = text.match(/\bconfidence(?:\s+(?:is|at|of|to))?\s+([1-5])\b/i) || text.match(/\b([1-5])\s*(?:out of|\/)\s*5\b/i);
  if (explicit) return Number(explicit[1]);
  if (/\b(more confident|much better|feeling (?:great|good|confident|solid)|really confident|clicked|easier)\b/i.test(text)) {
    return Math.min(5, currentConfidence + 1);
  }
  if (/\b(less confident|struggled|struggling|hard|difficult|tough|confused|lost|overwhelmed)\b/i.test(text)) {
    return Math.max(1, currentConfidence - 1);
  }
  return undefined;
}

export function normalizeSpeechTimes(text: string): string {
  const words: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12' };
  return text
    .replace(/\b([ap])\.m\.?/gi, (_, ap: string) => `${ap.toLowerCase()}m`)
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, w => words[w.toLowerCase()] ?? w);
}

export interface ParsedTimeRange {
  startTime: string;
  endTime: string;
  endNextDay?: boolean;
  index: number;
  raw: string;
}

export function parseClockToken(token: string, isEnd = false): { time: string; nextDay: boolean } | null {
  const clean = token.trim().toLowerCase();
  if (clean === 'midnight') return { time: '00:00', nextDay: isEnd };
  if (clean === 'noon') return { time: '12:00', nextDay: false };
  try {
    const parsed = parseTime(clean);
    return { time: parsed, nextDay: isEnd && parsed === '00:00' };
  } catch {
    return null;
  }
}

export function extractAllTimeRanges(raw: string): ParsedTimeRange[] {
  const text = normalizeSpeechTimes(raw);
  const re = /(?:^|\b)(?:from|between)?\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?|noon|midnight)\s*(?:to|and|-|–|—|until)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?|noon|midnight)\b/gi;
  const out: ParsedTimeRange[] = [];
  for (const m of text.matchAll(re)) {
    let s = m[1].trim();
    let e = m[2].trim();
    const sLow = s.toLowerCase();
    const eLow = e.toLowerCase();
    const sHasExplicit = /(?:am|pm|:|noon|midnight)/i.test(sLow);
    const eHasExplicit = /(?:am|pm|:|noon|midnight)/i.test(eLow);
    const hasEveningHint = /\b(tonight|evening|afternoon|night)\b/i.test(text);
    const hasPrefix = /^\s*(?:from|between)\b/i.test(m[0]);
    if (!sHasExplicit && !eHasExplicit && !hasEveningHint && !hasPrefix) continue;

    const eMer = eLow.match(/(am|pm)$/)?.[1];
    const sMer = sLow.match(/(am|pm)$/)?.[1];
    if (!sMer && eMer && sLow !== 'noon' && sLow !== 'midnight') s = `${s} ${eMer}`;
    if (!sMer && !eMer && hasEveningHint) {
      if (sLow !== 'noon' && sLow !== 'midnight') s = `${s} pm`;
      if (eLow !== 'noon' && eLow !== 'midnight') e = `${e} pm`;
    }
    const ps = parseClockToken(s, false);
    const pe = parseClockToken(e, true);
    if (!ps || !pe) continue;
    const sMin = Number(ps.time.slice(0, 2)) * 60 + Number(ps.time.slice(3, 5));
    const eMin = Number(pe.time.slice(0, 2)) * 60 + Number(pe.time.slice(3, 5));
    const endNextDay = pe.nextDay || eMin <= sMin;
    out.push({ startTime: ps.time, endTime: pe.time, ...(endNextDay ? { endNextDay: true } : {}), index: m.index ?? 0, raw: m[0] });
  }
  return out;
}

export function extractTimeRange(raw: string): { startTime: string; endTime: string; endNextDay?: boolean } | null {
  const first = extractAllTimeRanges(raw)[0];
  return first ? { startTime: first.startTime, endTime: first.endTime, ...(first.endNextDay ? { endNextDay: true } : {}) } : null;
}

export function extractSingleTime(raw: string): string | null {
  const text = normalizeSpeechTimes(raw);
  const m = text.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2}|noon|midnight)\b/i);
  if (!m) return null;
  return parseClockToken(m[1], false)?.time ?? null;
}

export function formatClockRange(startIso: string, endIso: string): string {
  const sDate = startIso.slice(0, 10);
  const eDate = endIso.slice(0, 10);
  const sClock = startIso.slice(11, 16);
  const eClock = eDate > sDate && endIso.slice(11, 16) === '00:00' ? '24:00' : endIso.slice(11, 16);
  return `${sDate} ${sClock}–${eClock}`;
}

export function durationMinutesBetween(startIso: string, endIso: string): number {
  return Math.max(0, Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60000));
}

export function addMinutesToLocal(startIso: string, minutes: number, tz: string): string {
  const endMs = Date.parse(startIso) + minutes * 60000;
  const endDate = new Date(endMs);
  const endClock = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(endDate);
  const endDay = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(endDate);
  return localTimestamp(endDay, endClock, tz);
}

export function wantsDayPostponed(text: string): boolean {
  return /\b(push (?:back|down)|move|shift|clear|redistribute|allocate|postpone)\b.*\b(all|my|reviews?|tasks?|sessions?|studying|work|everything)\b/i.test(text)
    || /\b(take (?:the )?(?:today|tomorrow|\w+day) off|day off|rest day|want (?:a )?break)\b/i.test(text);
}

export function extractCommitmentOrAvailability(ctx: StudentContext, text: string): ExtraAction | null {
  const lower = text.toLowerCase();
  const norm = normalizeSpeechTimes(text);
  const tr = extractTimeRange(text);
  const startAndDur = !tr ? norm.match(/\bat\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s+for\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)\b/i) : null;
  const isAvailability = /\b(available|unavailable|free to study|study hours|every day|weekdays|weekends|busy\s+(?:mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays))\b/i.test(lower);

  if ((tr || startAndDur) && !isAvailability && /\b(have|add|schedule|shift|work|dentist|doctor|appointment|meeting|seminar|practice|game|class|event|dinner|lunch|commitment|hangout|hang out|party|celebrate|friends)\b/i.test(lower)) {
    const date = findDateToken(text) ?? 'tomorrow';
    const title = /hang ?out/i.test(lower) ? 'Hangout'
      : /party|celebrate/i.test(lower) ? 'Party'
      : /work|shift/i.test(lower) ? 'Work'
      : /dentist/i.test(lower) ? 'Dentist appointment'
      : /doctor/i.test(lower) ? 'Doctor appointment'
      : /friends/i.test(lower) ? 'Time with friends'
      : norm
          .replace(/^(?:i\s+have\s+(?:a\s+|an\s+)?|add\s+(?:a\s+|an\s+)?(?:commitment\s+(?:for\s+)?)?|schedule\s+(?:a\s+|an\s+)?)/i, '')
          .replace(/\b(?:on\s+)?(?:today|tomorrow|yesterday|(?:this|next)\s+\w+day|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\b/gi, '')
          .replace(/\b(?:from|between)?\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:to|and|-|–|until)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/gi, '')
          .replace(/\b(?:can you|could you|please).*$/i, '')
          .replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim() || 'Commitment';
    const cleanTitle = title[0].toUpperCase() + title.slice(1);
    const postponeDay = wantsDayPostponed(text);
    if (tr) {
      const args: Record<string, unknown> = { title: cleanTitle, date, startTime: tr.startTime, endTime: tr.endTime, ...(postponeDay ? { postponeDay: true } : {}) };
      return { tool: 'add_commitment', args, summary: `Add "${cleanTitle}" on ${resolveDate(ctx, date)} (${tr.startTime}–${tr.endTime})${postponeDay ? ' and redistribute that day\'s study sessions' : ''}` };
    }
    if (startAndDur) {
      const unit = startAndDur[3].toLowerCase();
      const durationMinutes = unit.startsWith('h') ? Math.round(Number(startAndDur[2]) * 60) : Math.round(Number(startAndDur[2]));
      const args: Record<string, unknown> = { title: cleanTitle, date, startTime: startAndDur[1].trim(), durationMinutes, ...(postponeDay ? { postponeDay: true } : {}) };
      return { tool: 'add_commitment', args, summary: `Add "${cleanTitle}" on ${resolveDate(ctx, date)} (${parseTime(startAndDur[1].trim())} for ${durationMinutes} min)${postponeDay ? ' and redistribute that day\'s study sessions' : ''}` };
    }
  }

  if (/\b(busy|unavailable|available|free|availability)\b/i.test(lower)) {
    const daysMatch = text.match(/\b(every ?day|daily|weekdays?|weekends?|(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*(?:\s*(?:,|and)\s*)?)+)\b/i);
    if (daysMatch) {
      const action = /\b(busy|unavailable|block|remove)\b/i.test(lower) ? (tr ? 'remove' : 'clear') : /\badd\b/i.test(lower) ? 'add' : 'set';
      const args = { days: daysMatch[1], action, ...(tr ? { startTime: tr.startTime, endTime: tr.endTime } : {}) };
      return { tool: 'set_availability', args, summary: `Update availability (${action} ${daysMatch[1]})` };
    }
  }
  return null;
}

// ---------- Multi-turn Evening Check-in state machine (local fallback) ----------
export function normalizeTypos(raw: string): string {
  return raw
    .replace(/\bc+a+n+c+[ae]?l+e?d?\b/gi, word=>/^(?:cancel|cancelled|canceled)$/i.test(word)?word:/ed$/i.test(word)?'cancelled':'cancel')
    .replace(/\btom+or+ow\b/gi, 'tomorrow')
    .replace(/\bdel[ae]?te\b/gi, 'delete')
    .replace(/\bscheudle\b/gi, 'schedule')
    .replace(/\bcalander\b/gi, 'calendar');
}

export function filterBySourceTime(list: StudentContext['commitments'], sourceText: string) {
  if (list.length <= 1) return list;
  const sourceRange = extractTimeRange(sourceText);
  if (sourceRange) {
    const exactBoth = list.filter(c => c.start.slice(11, 16) === sourceRange.startTime && c.end.slice(11, 16) === sourceRange.endTime);
    if (exactBoth.length) return exactBoth;
    const exactStart = list.filter(c => c.start.slice(11, 16) === sourceRange.startTime);
    if (exactStart.length) return exactStart;
  }
  const single = extractSingleTime(sourceText);
  if (single) {
    const exactStart = list.filter(c => c.start.slice(11, 16) === single);
    if (exactStart.length) return exactStart;
  }
  return list;
}

export function findMatchingCommitments(ctx: StudentContext, text: string, session: SessionState, dateHint?: string) {
  const lower = text.toLowerCase();
  const nouns=nlp(text).nouns().out('text').toLowerCase();
  // A phrasal social activity remains meaningful when tagged as a verb; an
  // operation verb such as "shift" must not become a work-shift entity.
  const categories=/\b(?:go out|going out|hang out|hanging out)\b/i.test(text)?`${nouns} friends`:nouns;
  const dateToken = findDateToken(text);
  const targetDate = dateHint || (dateToken ? resolveDate(ctx, dateToken) : undefined);
  const day = (start: string) => localParts(Date.parse(start), ctx.profile.timezone).date;
  const upcoming = ctx.commitments.filter(c => day(c.start) >= ctx.today);
  const byDate = targetDate ? upcoming.filter(c => day(c.start) === targetDate) : upcoming;

  // An explicit person's name must match too; a generic meeting on that day is insufficient.
  const rawPerson = text.match(/\bwith\s+([A-Za-z][A-Za-z'-]*)/i)?.[1];
  const person=rawPerson&&!/^(?:the|a|an|my)$/i.test(rawPerson)?rawPerson:undefined;
  if (person) return filterBySourceTime(byDate.filter(c => c.title.toLowerCase().includes(person.toLowerCase())), text);

  // Match by meaningful keywords in commitment title
  const keywordAliases: Array<[RegExp, RegExp]> = [
    [/\b(party|partying)\b/i, /party/i],
    [/\b(hang ?out|going out|friends)\b/i, /hangout|friends|party|going out|social/i],
    [/\b(break|day off|rest)\b/i, /break|rest/i],
    [/\b(work|shift|caf[eé])\b/i, /work|shift|caf[eé]/i],
    [/\b(dentist|doctor|appointment)\b/i, /dentist|doctor|appointment/i],
    [/\bmeeting\b/i, /meeting/i],
    [/\bseminar\b/i, /seminar/i],
    [/\blab\b/i, /lab/i]
  ];
  for (const [queryRe, titleRe] of keywordAliases) {
    if (queryRe.test(categories)) {
      const hits = byDate.filter(c => titleRe.test(c.title));
      if (hits.length) {const specific=recordMatches(nouns,hits,c=>[c.title]);return filterBySourceTime(specific.length?specific:hits, text);}
      const anyDateHits = upcoming.filter(c => titleRe.test(c.title));
      if (anyDateHits.length && !targetDate) return filterBySourceTime(anyDateHits, text);
      return []; // User named a specific event type on a specific date and none matched
    }
  }
  // Direct title word match
  const direct = recordMatches(nouns,byDate,c=>[c.title]);
  if (direct.length) return filterBySourceTime(direct, text);

  // A pronoun can refer to the last commitment when it is the actual target.
  if (/\b(?:cancel|remove|delete|drop|move|reschedule|shift|change|rename|extend|shorten)\s+(?:that|it)(?=\s+(?:to|on|by|from|instead)\b|[!.? ]*$)/i.test(lower) && session.lastCommitmentId) {
    const last = byDate.find(c => c.id === session.lastCommitmentId);
    if (last) return [last];
  }
  // If user specified a time (e.g. "My 2pm-4pm event") -> match by time
  const sourceRange = extractTimeRange(text);
  const sourceSingle = !sourceRange ? extractSingleTime(text) : null;
  if (sourceRange || sourceSingle) {
    const timeHits = byDate.filter(c => sourceRange
      ? c.start.slice(11, 16) === sourceRange.startTime && c.end.slice(11, 16) === sourceRange.endTime
      : c.start.slice(11, 16) === sourceSingle);
    if (timeHits.length) return timeHits;
  }
  // A date constrains a match. It cannot identify the subject of an edit.
  return [];
}

export function splitModificationClauses(text: string): { source: string; dest: string } | null {
  // 1. Explicit directional transition phrases (highest priority: cleanly separates original event from new destination)
  const explicitDir = /\b(?:(?:got|was|is|has been)\s+(?:moved|pushed(?:\s+back)?|changed|shifted|rescheduled)\s+to|(?:moved|pushed(?:\s+back)?|changed|shifted|rescheduled)\s+to|is\s+now(?:\s+(?:at|on))?|now\s+(?:at|on))\b/i;
  const m1 = explicitDir.exec(text);
  if (m1 && m1.index !== undefined) {
    return { source: text.slice(0, m1.index).trim(), dest: text.slice(m1.index + m1[0].length).trim() };
  }
  // 2. "Move/reschedule/change <event> [from <origDateOrTime>] to <destDateOrTime>"
  const toDest = /\bto\s+((?:(?:this|next)\s+\w+day|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2}|(?:from\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)?|noon|midnight).*)$/i;
  // Find the LAST " to <dest>" when there is a "from X to Y" or single "to <dest>"
  const fromDateToDate = /\bfrom\s+((?:this|next)\s+\w+day|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\s+to\s+(.+)$/i.exec(text);
  if (fromDateToDate && fromDateToDate.index !== undefined) {
    const source = text.slice(0, fromDateToDate.index + `from ${fromDateToDate[1]}`.length).trim();
    return { source, dest: fromDateToDate[2].trim() };
  }
  const m2 = toDest.exec(text);
  if (m2 && m2.index !== undefined) {
    return { source: text.slice(0, m2.index).trim(), dest: m2[1].trim() };
  }
  return null;
}

// ---------- Deterministic standalone intent router (compatibility baseline) ----------
