import { parse } from 'chrono-node';
import type { ApplicationServices } from '../../../../shared/services';
import type { Assessment,Availability,Course,ScheduleChangeProposal,StudentContext,StudySession } from '../../../../shared/types';
import { ToolError } from './errors';
import { instant } from '../../academic/engine';
// ---------- formatting and resolution helpers ----------
export const WEEKDAYS = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
export const GENERIC = new Set(['the','my','a','an','class','course','exam','test','assessment','grade','on','in','for','of']);
export const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
export const compact = (s: string) => words(s).join('');
export const cap = (s: string, n: number) => s.length <= n ? s : `${s.slice(0, n - 1)}…`;
export const pad = (n: number) => String(n).padStart(2, '0');
export const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;
export function addDays(date: string, days: number) { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
export const weekdayOf = (date: string) => { const d = new Date(`${date}T12:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; };

export function matchScore(query: string, labels: string[]): number {
  if (labels.some(l => compact(l) === compact(query))) return 3;
  const all = words(query); const meaningful = all.filter(w => !GENERIC.has(w)); const q = meaningful.length ? meaningful : all;
  if (!q.length) return 0;
  const labelWords = labels.flatMap(words);
  const close = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));
  const hits = q.filter(w => labelWords.some(l => close(w, l))).length;
  return hits === q.length ? 2 : hits / q.length;
}
export function pick<T>(items: T[], query: string, labels: (t: T) => string[], kind: string, describe: (t: T) => string): T {
  const scored = items.map(item => ({ item, score: matchScore(query, labels(item)) })).filter(x => x.score > 0);
  const best = Math.max(0, ...scored.map(x => x.score));
  const top = scored.filter(x => x.score === best);
  if (top.length === 1) return top[0].item;
  if (!top.length) throw new ToolError('NOT_FOUND', `No ${kind} matches "${query}". Options: ${items.map(describe).join('; ')}. Ask the student which one they mean.`);
  throw new ToolError('AMBIGUOUS', `"${query}" could mean more than one ${kind}: ${top.map(x => describe(x.item)).join('; ')}. Ask the student which one they mean.`);
}
export const resolveCourse = (ctx: StudentContext, query: string): Course =>
  pick(ctx.courses, query, c => [c.id, c.code, c.name], 'course', c => `${c.name} (${c.code})`);
export const resolveAssessment = (ctx: StudentContext, course: Course, query: string): Assessment =>
  pick(ctx.assessments.filter(a => a.courseId === course.id), query, a => [a.id, a.title], `${course.name} assessment`, a => `${a.title} (due ${a.dueDate})`);

const validDate = (date: string) => {
  const value = new Date(`${date}T12:00Z`);
  return Number.isFinite(value.valueOf()) && value.toISOString().slice(0, 10) === date;
};

function weekdayDate(ctx: StudentContext, v: string) {
  const dayMatch = v.match(/^(?:(this|next)\s+)?(mon|tue|wed|thu|fri|sat|sun)[a-z]*$/);
  if (dayMatch) {
    const target = WEEKDAYS.findIndex(w => w.toLowerCase().startsWith(dayMatch[2])) + 1;
    const delta = (target - weekdayOf(ctx.today) + 7) % 7;
    return addDays(ctx.today, delta === 0 && dayMatch[1] === 'next' ? 7 : delta);
  }
}

function parsedDates(text: string, ctx: StudentContext, dateOnly = false) {
  return parse(text, { instant: new Date(`${ctx.today}T12:00Z`), timezone: 0 }, { forwardDate: true }).flatMap(result => {
    const phrase = result.text.toLowerCase();
    if (dateOnly && (result.end || result.start.isCertain('hour') || phrase === 'next week')) return [];
    if (phrase === 'next week') {
      const monday = addDays(ctx.today, 8 - weekdayOf(ctx.today));
      return [{phrase, dates: [monday]}];
    }
    // Chrono turns bare durations such as “45 minutes” into date/time offsets.
    // A duration answering a slot does not change a date already supplied.
    if (/\b(?:seconds?|minutes?|hours?|mins?|hrs?)\b/.test(phrase) && !/\b(?:today|tomorrow|yesterday)\b/.test(phrase)) return [];
    const leadingWeekday = phrase.match(/^(?:(?:this|next)\s+)?(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)(?=$|\s+(?:at|from|\d)|,)/)?.[0];
    const singleWeekday = !result.end || !result.end.isCertain('day') && result.end.get('weekday')===result.start.get('weekday');
    const weekday = leadingWeekday && singleWeekday && weekdayDate(ctx, leadingWeekday);
    if (weekday) return [{phrase, dates: [weekday]}];
    let previous: string | undefined;
    const dates = [result.start, ...(result.end ? [result.end] : [])].flatMap(part => {
      if (!part.isCertain('day') && !part.isCertain('weekday') && !/\b(?:today|tomorrow|yesterday|weeks?|months?)\b/.test(phrase)) return [];
      const monthDay = `${pad(part.get('month')!)}-${pad(part.get('day')!)}`;
      let date = `${part.get('year')}-${monthDay}`;
      if (part.isCertain('month') && part.isCertain('day') && !part.isCertain('year')) {
        const year = Number((previous || ctx.today).slice(0, 4));
        const choices = [...new Set([year - 1, year, year + 1, Number(ctx.semester.start.slice(0,4)), Number(ctx.semester.end.slice(0,4))])]
          .map(y => `${y}-${monthDay}`).filter(validDate);
        const inTerm = choices.filter(d => d >= ctx.semester.start && d <= ctx.semester.end && (!previous || d >= previous));
        const reference = Date.parse(previous || ctx.today);
        const nearby = choices.filter(d => (!previous || d >= previous) && Math.abs(Date.parse(d) - reference) <= 183 * 86400000)
          .sort((a,b)=>Math.abs(Date.parse(a)-reference)-Math.abs(Date.parse(b)-reference));
        if (inTerm.length > 1 || (!inTerm.length && !nearby.length)) return [];
        date = inTerm[0] || nearby[0];
      }
      if (!validDate(date)) return [];
      previous = date;
      return [date];
    });
    return dates.length ? [{phrase, dates}] : [];
  });
}

function ordinalDate(text: string, ctx: StudentContext) {
  const ordinal = text.match(/(?:^|\bon\s+)(?:the\s+)?([1-9]|[12]\d|3[01])(?:st|nd|rd|th)\b/i);
  const date = ordinal && `${ctx.today.slice(0,8)}${pad(Number(ordinal[1]))}`;
  return date && validDate(date) ? date : undefined;
}

export function datesMentioned(text: string, ctx: StudentContext): string[] {
  const dates = parsedDates(text, ctx).flatMap(result => result.dates);
  const ordinal = dates.length ? undefined : ordinalDate(text, ctx);
  return ordinal ? [ordinal] : [...new Set(dates)];
}

export function standaloneDate(text: string, ctx: StudentContext): string | undefined {
  const value = text.trim().toLowerCase().replace(/[.!]+$/, '').replace(/^(?:on\s+)?(?:the\s+)?/, '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(value) && validDate(value)) return value;
  if (value === 'today') return ctx.today;
  if (/^\d{1,2}(?:st|nd|rd|th)$/.test(value)) return ordinalDate(value, ctx) || undefined;
  return parsedDates(value, ctx, true).find(result => result.phrase === value && result.dates.length === 1)?.dates[0];
}

export function resolveDate(ctx: StudentContext, value?: string): string {
  const v = (value ?? '').trim().toLowerCase().replace(/[.!?]+$/, '');
  if (!v || v === 'today') return ctx.today;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    if (validDate(v)) return v;
    throw new ToolError('INVALID_DATE','Invalid calendar date.');
  }
  const exact = parsedDates(v, ctx).find(result => result.phrase === v)?.dates[0] || ordinalDate(v, ctx);
  if (exact) return exact;
  throw new ToolError('INVALID_DATE', `Use "today", "yesterday", "tomorrow", a weekday like "Thursday", or YYYY-MM-DD. The planner's today is ${ctx.today}.`);
}
export function localTimestamp(date: string, time: string, timeZone: string): string {
  const clock=parseTime(time),value=instant(date,toMin(clock),timeZone);
  const wall=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const same=(other:number)=>wall.format(other)===wall.format(value);
  if([30,60,90,120].some(minutes=>same(value+minutes*60_000)||same(value-minutes*60_000)))throw new ToolError('AMBIGUOUS','That local time occurs twice when daylight saving ends. Choose an unambiguous time or enter explicit timestamps through the manual editor.');
  const zone=new Intl.DateTimeFormat('en-US',{timeZone,timeZoneName:'longOffset'}).formatToParts(value).find(p=>p.type==='timeZoneName')?.value||'GMT';
  return `${date}T${clock}:00${zone==='GMT'?'Z':zone.replace(/^GMT/,'')}`;
}
export function parseTime(value: string): string {
  const m = value.trim().toLowerCase().replace(/\./g, '').match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm)?$/);
  if (m) {
    let h = Number(m[1]); const min = Number(m[2] ?? 0);
    if (m[3] === 'pm' && h < 12) h += 12;
    if (m[3] === 'am' && h === 12) h = 0;
    if (h <= 23 && min <= 59) return `${pad(h)}:${pad(min)}`;
  }
  throw new ToolError('INVALID_INPUT', `"${value}" is not a time. Use 24-hour HH:mm such as 17:30.`);
}
export function parseDays(value: string): number[] {
  const v = value.toLowerCase(); const days = new Set<number>();
  if (/every ?day|daily|all week|all days/.test(v)) [1,2,3,4,5,6,7].forEach(d => days.add(d));
  if (/\bweekdays?\b/.test(v)) [1,2,3,4,5].forEach(d => days.add(d));
  if (/\bweekends?\b/.test(v)) [6,7].forEach(d => days.add(d));
  WEEKDAYS.forEach((name, i) => { if (new RegExp(`\\b${name.slice(0, 3).toLowerCase()}`).test(v)) days.add(i + 1); });
  for (const n of v.match(/\b[1-7]\b/g) ?? []) days.add(Number(n));
  if (!days.size) throw new ToolError('INVALID_INPUT', `"${value}" names no weekday. Use day names such as "Thursday", "weekdays" or "weekends".`);
  return [...days].sort();
}
/** Extract named weekdays without interpreting clock/duration numbers as days. */
export function mentionedWeekdays(value:string):number[]{
  const words=value.match(/\b(?:mon(?:day)?s?|tue(?:s(?:day)?)?s?|wed(?:nesday)?s?|thu(?:rs?(?:day)?)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?|weekends?|weekdays?|every ?day|daily|all week|all days)\b/gi);
  return words?parseDays(words.join(' ')):[];
}
export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const toTime = (n: number) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;
export const windowId = (day: number, s: number, e: number) => `voice-${day}-${toTime(s).replace(':', '')}-${toTime(e).replace(':', '')}`;
export function mergeDay(day: number, ranges: [number, number][]): Availability[] {
  const sorted = ranges.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]); const out: [number, number][] = [];
  for (const r of sorted) { const last = out.at(-1); if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push([...r]); }
  return out.map(([s, e]) => ({ id: windowId(day, s, e), weekday: day, startTime: toTime(s), endTime: toTime(e) }));
}
/** Pure edit of the availability list; the result fully replaces the list via updateAvailability. */
export function editAvailability(list: Availability[], days: number[], action: 'set' | 'add' | 'remove' | 'clear', start?: string, end?: string): Availability[] {
  const s = start ? toMin(start) : 0; const e = end ? toMin(end) : 0;
  if (action !== 'clear' && (!start || !end || e <= s)) throw new ToolError('INVALID_INPUT', 'Give a start time earlier than the end time.');
  const untouched = list.filter(a => !days.includes(a.weekday));
  const edited = days.flatMap(day => {
    const current = list.filter(a => a.weekday === day).map(a => [toMin(a.startTime), toMin(a.endTime)] as [number, number]);
    if (action === 'clear') return [];
    if (action === 'set') return mergeDay(day, [[s, e]]);
    if (action === 'add') return mergeDay(day, [...current, [s, e]]);
    return mergeDay(day, current.flatMap(([ws, we]) => we <= s || ws >= e ? [[ws, we] as [number, number]] : [[ws, s] as [number, number], [e, we] as [number, number]]));
  });
  const next = [...untouched, ...edited].sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
  if (next.length > 50) throw new ToolError('INVALID_INPUT', 'Availability is limited to 50 windows.');
  return next;
}

export const courseName = (ctx: StudentContext, id: string) => ctx.courses.find(c => c.id === id)?.name ?? id;
export const when = (s: StudySession, timezone='America/Toronto') => s.mode==='timed' ? `${s.date} ${new Intl.DateTimeFormat('en-GB',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(s.start))}` : `${s.date} (flexible)`;
export const sessionView = (ctx: StudentContext, s: StudySession) => ({ id: s.id, course: courseName(ctx, s.courseId), title: s.title, when: when(s,ctx.profile.timezone), durationMinutes: s.durationMinutes, status: s.status });
export const dayWindows = (list: Availability[], day: number) => list.filter(a => a.weekday === day).map(a => `${a.startTime}–${a.endTime}`).join(', ') || 'unavailable';

// ---------- schedule feedback ----------
export interface ScheduleSummary { proposalId: string; severity: 'minor' | 'major'; status: 'pending' | 'applied'; needsApproval: boolean; stale: boolean; unscheduledMinutes: number; reason: string; changes: { course: string; session: string; from: string; to: string }[]; message: string }
export function describeProposal(ctx: StudentContext, p: ScheduleChangeProposal): ScheduleSummary {
  const changes = p.changes.map(c => { const s = (c.after ?? c.before)!; return { course: courseName(ctx, s.courseId), session: s.title, from: c.before ? when(c.before) : 'new', to: c.after ? when(c.after) : 'removed' }; });
  const stale = p.status === 'pending' && (p.sourceRevision !== ctx.revision || p.clockKey !== ctx.clock?.key);
  const needsApproval = p.status === 'pending' && changes.length > 0;
  const list = changes.slice(0,3).map(c => `${c.course} "${c.session}" ${c.to === 'removed' ? 'is removed' : `moves from ${c.from} to ${c.to}`}`).join('; ');
  const shortfall = p.unscheduledMinutes ? ` ${p.unscheduledMinutes} minutes could not fit in your availability.` : '';
  const message = !changes.length ? `Your plan needs no session changes.${shortfall}`
    : p.status === 'applied' ? `I updated your calendar: ${list}${changes.length>3?"; plus "+(changes.length-3)+" more changes":""}.${shortfall}`
    : `I prepared a ${p.severity} schedule change: ${list}${changes.length>3?"; plus "+(changes.length-3)+" more changes":""}.${shortfall} Nothing moves until you approve it. Say "approve the schedule change" or review the suggestion beside the calendar in Motion.`;
  return { proposalId: p.id, severity: p.severity, status: p.status, needsApproval, stale, unscheduledMinutes: p.unscheduledMinutes, reason: p.reason, changes, message };
}
/** Trigger B's engine after relevant data changed. Minor proposals auto-apply (CONTRACTS); major ones wait for approval. */
export async function adapt(services: ApplicationServices, reason: string, before?: StudentContext, intent?: import('../../../../shared/types').ScheduleIntent): Promise<{ schedule: ScheduleSummary; ctx: StudentContext }> {
  // Edits can already persist a preview. Reuse only a new, current proposal from
  // this update; an old pending/applied proposal must never hide new work.
  const current = before ? await services.getStudentContext({}) : undefined;
  const latest = current?.proposals.at(-1);
  const produced = latest && latest.sourceRevision === current!.revision &&
    !before!.proposals.some(p => p.id === latest.id);
  const proposal = produced && !intent ? latest : await services.previewScheduleChanges({ reason: cap(reason, 500),intent });
  return settleProposal(services,proposal);
}
export async function settleProposal(services:ApplicationServices,initial:ScheduleChangeProposal):Promise<{schedule:ScheduleSummary;ctx:StudentContext}>{
  let proposal=initial;
  if (proposal.severity === 'minor' && proposal.status === 'pending') {
    try { proposal = await services.applyScheduleChanges({ proposalId: proposal.id, approved: false }); }
    catch (e) { if (codeOf(e) !== 'STALE_PROPOSAL') throw e; }
  }
  const ctx = await services.getStudentContext({});
  return { schedule: describeProposal(ctx, proposal), ctx };
}

