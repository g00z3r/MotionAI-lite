import { academicDeadlines, academicOccurrences, activityLabels, calendarDay, eventLabels } from '../../../shared/academicCalendar';
import { localParts, overlapsLocalDates } from '../../../shared/calendarTime';
import type { StudentContext, StudySession } from '../../../shared/types';
import { assessmentKind, provisionalStudy } from '../../../shared/studyWorkload';
export interface TimedBlock { id:string;title:string;courseId:string;start:number;end:number;kind:string;event?:boolean;lane:number;lanes:number }
const calendarDisplays = (s: StudentContext) => (s.calendarImports ?? []).flatMap(receipt =>
  receipt.mode === 'display' ? [receipt.event] : []);
export function zonedParts(timestamp:string,timezone:string){
 const {date,minutes}=localParts(Date.parse(timestamp),timezone);
 return {date,minute:minutes};
}
export function timedBlocks(s:StudentContext,day:string,showOpportunities=false,visible:(block: Pick<TimedBlock, 'kind'|'event'>)=>boolean=()=>true):TimedBlock[]{
 const items=[...s.sessions.filter(x=>x.mode==='timed'&&x.date===day).map(x=>{if(x.mode!=='timed')throw new Error('Invalid mode');return {id:x.id,title:x.title,courseId:x.courseId,start:x.start,end:x.end,kind:'Study'};}),...s.commitments.filter(x=>!x.allDay).map(x=>({...x,courseId:'',kind:eventLabels[x.category||'personal'],event:true})),...academicDeadlines(s).filter(x=>x.dueDate===day&&Boolean(x.start&&x.end)).map(x=>({id:x.id,title:x.title,courseId:x.courseId,start:x.start!,end:x.end!,kind:'Assessment'}))];
 items.push(...academicOccurrences(s,day,day).filter(a=>a.confirmed&&!a.optional||showOpportunities&&a.optional).map(a=>({id:a.id,title:a.title,courseId:a.courseId,start:a.start,end:a.end,kind:a.optional?'Opportunity':activityLabels[a.kind]})));
 items.push(...calendarDisplays(s).filter(event=>!event.allDay).map(event=>({id:event.id,title:event.title,courseId:'',start:event.start,end:event.end,kind:'Imported calendar',event:true})));
 return positionCalendarBlocks(items.filter(visible).flatMap(x=>{const start=zonedParts(x.start,s.profile.timezone),end=zonedParts(x.end,s.profile.timezone);if(start.date>day||end.date<day)return [];const from=start.date<day?0:start.minute,to=end.date>day?1440:end.minute;if(to<=from)return [];return [{...x,start:from,end:to}];}));
}
export function positionCalendarBlocks<T extends {start:number;end:number}>(items:T[]) {
 const blocks=items.map(item=>({...item,lane:0,lanes:1})).sort((a,b)=>a.start-b.start||a.end-b.end);
 let group:typeof blocks=[];let groupEnd=0;
 const finish=()=>{const count=Math.max(1,...group.map(x=>x.lane+1));group.forEach(x=>x.lanes=count);group=[];};
 for(const b of blocks){if(b.start>=groupEnd)finish();const occupied=new Set(group.filter(x=>x.end>b.start).map(x=>x.lane));while(occupied.has(b.lane))b.lane++;group.push(b);groupEnd=Math.max(...group.map(x=>x.end));}finish();return blocks;
}

export type CalendarType = 'study' | 'class' | 'deadline' | 'work' | 'personal' | 'opportunity';
export const calendarTypes: Record<CalendarType, string> = {
  study: 'Study', class: 'Classes', deadline: 'Deadlines', work: 'Work', personal: 'Personal', opportunity: 'Optional sessions'
};
export interface CalendarEntry {
  id: string;
  date: string;
  title: string;
  courseId?: string;
  assessmentId?: string;
  type: CalendarType;
  label: string;
  block?: TimedBlock;
  allDay?: boolean;
  duration?: number;
  result?: 'completed' | 'missed';
  studyKind?: 'general' | 'assignment' | 'preparation' | 'review';
  provisional?: boolean;
  preview?: boolean;
  confirmed?: boolean;
  courseColor?: string;
  source?: string;
}

export function calendarEntries(s: StudentContext, date: string, types: ReadonlySet<CalendarType>, previews: StudySession[] = []): CalendarEntry[] {
  if (date > calendarDay(s.today, 13)) {
    const placements = new Set(s.proposals.filter(row => row.status === 'applied').flatMap(row => row.intent?.moves?.map(move => move.sessionId) ?? []));
    s = { ...s, sessions: s.sessions.filter(item => item.date !== date || item.status !== 'planned' ||
      item.reserved || item.userPlaced || item.blockKind || item.seriesId || placements.has(item.id)) };
  }
  const previewIds = new Set(previews.filter(item => item.date === date).map(item => item.id));
  if (previewIds.size) s = { ...s, sessions: [...s.sessions, ...previews.filter(item => previewIds.has(item.id))] };
  const sessions = new Map(s.sessions.filter(item => item.date === date).map(item => [item.id, item]));
  const deadlines = academicDeadlines(s);
  const byId = new Map(deadlines.map(deadline => [deadline.id, deadline]));
  const colors = new Map(s.courses.map(course => [course.id, course.color]));
  const studyKind = (session: StudentContext['sessions'][number]): CalendarEntry['studyKind'] => {
    if (session.blockKind === 'general' || !session.courseId) return 'general';
    if (!session.assessmentId) return 'review';
    const item = byId.get(session.assessmentId);
    return item ? assessmentKind(item) === 'assignment' ? 'assignment' : 'preparation'
      : session.purpose === 'exam-preparation' ? 'preparation' : 'assignment';
  };
  const studyLabel = (session: StudentContext['sessions'][number]) => {
    const kind = studyKind(session);
    const label = kind === 'general' ? 'Study'
      : kind === 'review' ? 'Study'
      : kind === 'preparation' ? 'Exam prep'
      : 'Assignment';
    return session.status === 'planned' && date >= s.today && provisionalStudy(s.profile,date) ? label + ' · Tentative' : label;
  };
  const tentative = new Set(deadlines.filter(row=>row.dueDate===date&&row.deadlineStatus==='tentative').map(row=>row.id));
  const untimed: CalendarEntry[] = [];
  for (const deadline of deadlines) {
    if (deadline.dueDate === date && !deadline.start) {
      untimed.push({ id: deadline.id, date, title: deadline.title, courseId: deadline.courseId, type: 'deadline', label: tentative.has(deadline.id)?'Tentative deadline':'Due', courseColor: colors.get(deadline.courseId) });
    }
  }
  for (const item of s.commitments) {
    if (item.allDay && overlapsLocalDates(item.start, item.end, date, date, s.profile.timezone)) {
      untimed.push({ id: item.id, date, title: item.title, type: item.category === 'work' ? 'work' : 'personal',
        label: eventLabels[item.category || 'personal'], allDay: true });
    }
  }
  for (const event of calendarDisplays(s)) {
    if (event.allDay && overlapsLocalDates(event.start, event.end, date, date, s.profile.timezone)) {
      untimed.push({ id:event.id, date, title:event.title, type:'personal', label:'Imported calendar', allDay:true });
    }
  }
  if (date >= s.semester.start && date <= s.semester.end) {
    for (const item of s.schoolDates ?? []) {
      if (date >= item.start && date <= item.end) untimed.push({
        id: 'school-date:' + item.title + ':' + item.start, date, title: item.title,
        type: 'personal', label: 'School dates', allDay: true, source: item.source
      });
    }
    if (s.studyDaysOff?.includes(date)) untimed.push({
      id: 'study-day-off:' + date, date, title: 'Day off study', type: 'personal', label: 'Study plan', allDay: true
    });
  }
  for (const item of sessions.values()) {
    if (item.mode === 'flexible') untimed.push({ id: item.id, date, title: item.title, type: 'study',
      label: studyLabel(item), studyKind: studyKind(item), courseColor: colors.get(item.courseId), courseId: item.courseId,
      assessmentId: item.assessmentId, duration: item.durationMinutes,
      provisional: item.status === 'planned' && !item.reserved,
      confirmed: item.status === 'planned' && !!item.reserved,
      result: item.status === 'planned' ? undefined : item.status });
  }
  const timed = timedBlocks(s, date, types.has('opportunity'), block => types.has(blockType(block)));
  return [...untimed.filter(item => types.has(item.type)), ...timed.map(block => {
    const session = sessions.get(block.id);
    return { id: block.id, date, title: block.title, courseId: block.courseId,
      assessmentId: session?.assessmentId, block, type: blockType(block),
      label: previewIds.has(block.id) ? 'Suggested study' : tentative.has(block.id)?'Tentative assessment':session ? studyLabel(session) : block.kind,
      studyKind: session && studyKind(session), courseColor: colors.get(block.courseId),
      provisional: session ? session.status === 'planned' && !session.reserved : undefined,
      preview: previewIds.has(block.id),
      confirmed: session ? session.status === 'planned' && !!session.reserved : undefined,
      result: session?.status === 'planned' ? undefined : session?.status };
  })];
}

function blockType(block: Pick<TimedBlock, 'kind' | 'event'>): CalendarType {
  if (block.event) return block.kind === eventLabels.work ? 'work' : 'personal';
  if (block.kind === 'Study') return 'study';
  if (block.kind === 'Assessment') return 'deadline';
  if (block.kind === 'Opportunity') return 'opportunity';
  return 'class';
}
