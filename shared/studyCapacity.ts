import type { StudentContext } from './types';
import { instant } from './calendarTime';
import { academicDeadlines, academicOccurrences, calendarWeekday, isClassKind } from './academicCalendar';

type Slot = { start: number; end: number };
const MINUTE = 60000;
export const CLASS_BUFFER = 15 * MINUTE;
const MIN_CLASS_GAP = 30 * MINUTE;
export function subtract(slots: Slot[], start: number, end: number): Slot[] {
  return slots.flatMap(s => end <= s.start || start >= s.end ? [s] : [
    ...(start > s.start ? [{start:s.start,end:start}] : []),
    ...(end < s.end ? [{start:end,end:s.end}] : [])
  ]);
}
function mergeSlots(raw: Slot[]): Slot[] {
  raw.sort((a,b)=>a.start-b.start);
  const slots: Slot[] = [];
  for (const slot of raw) {
    const last = slots.at(-1);
    if (last && slot.start <= last.end) last.end = Math.max(last.end, slot.end);
    else slots.push(slot);
  }
  return slots;
}
export function studyCapacity(state: StudentContext, date: string) {
  const weekday = calendarWeekday(date);
  const clock = (s: string) => Number(s.slice(0,2))*60+Number(s.slice(3));
  const manual = state.availability.filter(a=>a.weekday===weekday).map(a=>({start:instant(date,clock(a.startTime),state.profile.timezone),end:instant(date,clock(a.endTime),state.profile.timezone)}));
  const protectedActivities = academicOccurrences(state,date,date).filter(a=>a.confirmed&&!a.optional);
  const classes = protectedActivities.filter(a=>isClassKind(a.kind)).map(a=>({courseId:a.courseId,start:Date.parse(a.start),end:Date.parse(a.end)}));
  const occupied = [
    ...protectedActivities,
    ...state.commitments,
    ...academicDeadlines(state).flatMap(a=>a.start&&a.end?[{start:a.start,end:a.end}]:[])
  ];
  const removeOccupied = (slots: Slot[]) => occupied.reduce((free,a)=>subtract(free,Date.parse(a.start),Date.parse(a.end)),slots);
  const gaps: Slot[] = [];
  const setting = state.profile.classGapStudy;
  if (setting?.enabled && (setting.weekdays?.includes(weekday) ?? manual.length > 0)) {
    const classBlocks = mergeSlots(classes.map(({start,end})=>({start,end})));
    for (let i=1;i<classBlocks.length;i++) {
      const start = classBlocks[i-1].end + CLASS_BUFFER;
      const end = classBlocks[i].start - CLASS_BUFFER;
      if (end-start >= MIN_CLASS_GAP) gaps.push({start,end});
    }
  }
  const derived = removeOccupied(gaps).filter(slot=>slot.end-slot.start>=MIN_CLASS_GAP);
  return {classes, derived, slots:mergeSlots([...removeOccupied(manual), ...derived])};
}
