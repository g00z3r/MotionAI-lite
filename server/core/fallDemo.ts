import { randomUUID } from 'node:crypto';
import { emptyProfile } from './seed';
import { simulationStart } from './academicClock';
import { instant } from '../../shared/calendarTime';
import type { StudentContext } from '../../shared/types';

export const fallTerm = {
  id: 'mcmaster-fall-2026', label: 'McMaster Fall 2026', start: '2026-09-08', end: '2026-12-23',
  sessional: {teachingEnd:'2026-12-10', examsStart:'2026-12-11', sourceUrl:'https://registrar.mcmaster.ca/dates-and-deadlines/'}
};
export const demoProfileId = 'fall-2026-demo-student';

export function createFallDemo(): StudentContext {
  const { date, time, zone } = simulationStart;
  const [hour, minute] = time.split(':').map(Number);
  const state = emptyProfile(instant(date, hour * 60 + minute, zone), zone);
  state.semester = fallTerm;
  state.profile = { ...state.profile, id:demoProfileId, name:'Alex Morgan', semesterStart:fallTerm.start, semesterEnd:fallTerm.end, preferredSessionMinutes:50 };
  state.academicExceptions = [
    {id:'truth-and-reconciliation-2026',title:'National Day for Truth and Reconciliation',startDate:'2026-09-30',endDate:'2026-09-30'},
    {id:'fall-reading-week-2026',title:'Fall reading week',startDate:'2026-10-12',endDate:'2026-10-18'}
  ];
  state.availability = [
    [1,'09:30','18:30'],[2,'09:00','17:30'],[3,'09:30','17:45'],
    [4,'09:30','17:30'],[5,'09:00','16:15'],[7,'13:00','17:00']
  ].map(([weekday,startTime,endTime])=>({id:randomUUID(),weekday:Number(weekday),startTime:String(startTime),endTime:String(endTime)}));
  return state;
}
