import { createHash } from 'node:crypto';
import type { AcademicActivity, Commitment, StudentContext, StudyOutcome, StudyPlanning } from '../../shared/types';
import { instant } from '../../shared/calendarTime';
import { calendarDay } from '../../shared/academicCalendar';
import { defaultStudyPlanning, defaultStudyWorkload } from '../../shared/studyWorkload';
import { allocate } from '../features/academic/engine';

const zone = 'America/Toronto';
const today = '2026-10-19';
const semester = { id: 'fall-2026', label: 'Fall 2026', start: '2026-09-08', end: '2026-12-18' };
const time = (date: string, hour: number) => new Date(instant(date,hour*60,zone)).toISOString();

export function createSeed(planning: StudyPlanning | null = defaultStudyPlanning): StudentContext {
  const courses = [
    { id: 'calculus', code: 'MATH 201', name: 'Calculus II', color: '#7a6cf0', difficulty: 4, confidence: 2, currentGrade: 72, targetGrade: 85 },
    { id: 'cs', code: 'CS 210', name: 'Data Structures', color: '#3e9986', difficulty: 4, confidence: 4, currentGrade: 86, targetGrade: 90 },
    { id: 'psych', code: 'PSY 101', name: 'Cognitive Psychology', color: '#d3944e', difficulty: 2, confidence: 4, currentGrade: 82, targetGrade: 85 },
    { id: 'physics', code: 'PHYS 110', name: 'Mechanics', color: '#508cce', difficulty: 5, confidence: 3, currentGrade: 75, targetGrade: 82 }
  ];
  const series: AcademicActivity[] = [
    {id:'math-lecture',courseId:'calculus',kind:'lecture',title:'Calculus II lecture',confirmed:true,optional:false,
      schedule:{startDate:semester.start,endDate:semester.end,weekdays:[1,3,5],startTime:'09:30',endTime:'10:30'},
      exceptions:[{date:'2026-10-23',patch:{cancelled:true}}]},
    {id:'cs-lecture',courseId:'cs',kind:'lecture',title:'Data Structures lecture',confirmed:true,optional:false,
      schedule:{startDate:semester.start,endDate:semester.end,weekdays:[1,3],startTime:'13:00',endTime:'14:00'}},
    {id:'psych-lecture',courseId:'psych',kind:'lecture',title:'Cognitive Psychology lecture',confirmed:true,optional:false,
      schedule:{startDate:semester.start,endDate:semester.end,weekdays:[2,4],startTime:'10:00',endTime:'11:30'}},
    {id:'math-tutorial',courseId:'calculus',kind:'tutorial',title:'Calculus II tutorial',confirmed:true,optional:false,
      schedule:{startDate:semester.start,endDate:semester.end,weekdays:[2],startTime:'14:00',endTime:'15:00'}},
    {id:'physics-lab',courseId:'physics',kind:'lab',title:'Mechanics lab',confirmed:true,optional:false,
      schedule:{startDate:semester.start,endDate:semester.end,weekdays:[3],startTime:'15:00',endTime:'17:00'}},
    {id:'physics-lecture',courseId:'physics',kind:'lecture',title:'Mechanics lecture',confirmed:true,optional:false,
      schedule:{startDate:semester.start,endDate:semester.end,weekdays:[2,4],startTime:'13:00',endTime:'14:00'}}
  ];
  const commitments: Commitment[] = [{id:'family-dinner',title:'Family dinner',category:'personal',start:time('2026-10-22',17),end:time('2026-10-22',20)}];
  for(let monday='2026-10-12'; monday<semester.end; monday=calendarDay(monday,7)) {
    for(const [weekday,from,to] of [[2,18,22],[4,16,21],[5,12,16]]) {
      const date=calendarDay(monday,weekday);
      if (date<=semester.end) commitments.push({id:'cafe-'+date,seriesId:'cafe-'+weekday,title:'Campus café shift',category:'work',start:time(date,from),end:time(date,to)});
    }
  }
  const state: StudentContext = {
    semester, documents:[], revision:0, today:'2026-10-12',
    profile:{id:'demo-student',name:'Alex Morgan',timezone:zone,semesterStart:semester.start,semesterEnd:semester.end,
      preferredSessionMinutes:90,studyPreference:'afternoon',classGapStudy:{enabled:true,weekdays:[1,2,3,4,5]},
      ...(planning && {studyPlanning:structuredClone(planning)}), studyWorkload:{...defaultStudyWorkload,restDays:[7],protectedEvenings:[5],latestFinish:'20:00'}},
    courses,
    assessments: [
      ...courses.map(c=>({id:'quiz-'+c.id,courseId:c.id,title:'Quiz 1',dueDate:'2026-10-12',weightPercent:15,gradePercent:c.currentGrade})),
      {id:'midterm-calculus',courseId:'calculus',title:'Calculus midterm',dueDate:'2026-10-23',start:time('2026-10-23',10),end:time('2026-10-23',12),weightPercent:30,gradePercent:null,estimatedStudyMinutes:200},
      {id:'trees-assignment',courseId:'cs',title:'Search trees assignment',dueDate:'2026-10-22',weightPercent:15,gradePercent:null,estimatedStudyMinutes:175},
      {id:'psych-essay',courseId:'psych',title:'Memory reflection paper',dueDate:'2026-10-28',weightPercent:20,gradePercent:null,estimatedStudyMinutes:135},
      {id:'physics-report',courseId:'physics',title:'Motion lab report',dueDate:'2026-10-26',weightPercent:15,gradePercent:null,estimatedStudyMinutes:100},
      ...courses.map((c,i)=>({id:'final-'+c.id,courseId:c.id,title:'Final exam',dueDate:'2026-12-'+(10+i),weightPercent:50,gradePercent:null}))
    ],
    goals:courses.map((c,i)=>({id:'goal-'+c.id,courseId:c.id,targetGrade:c.targetGrade,weeklyMinutes:[120,100,75,110][i]})),
    availability:[
      {id:'monday',weekday:1,startTime:'14:15',endTime:'17:30'},
      {id:'tuesday',weekday:2,startTime:'11:45',endTime:'16:00'},
      {id:'wednesday',weekday:3,startTime:'10:45',endTime:'15:00'},
      {id:'thursday',weekday:4,startTime:'14:15',endTime:'18:30'},
      {id:'friday',weekday:5,startTime:'12:30',endTime:'17:00'},
      {id:'saturday',weekday:6,startTime:'15:30',endTime:'18:30'}
    ],
    commitments, sessions:[], logs:[], checkIns:[], proposals:[],
    academicVersion:1, academicActivities:series, academicExceptions:[], syllabusImports:[]
  };

  const sample = allocate(state,state.today,calendarDay(today,-1)).sessions;
  const history: {session:typeof sample[number]|undefined; outcome:StudyOutcome}[] = [
    {session:sample.find(s=>s.assessmentId==='trees-assignment'),outcome:'finished'},
    {session:sample.find(s=>s.assessmentId==='midterm-calculus'),outcome:'skipped'},
    {session:sample.find(s=>s.assessmentId==='physics-report' || (!planning && s.courseId==='physics' && !s.assessmentId)),outcome:'struggling'}
  ];
  for (const {session,outcome} of history) {
    if (!session) continue;
    const status = outcome==='skipped' ? 'missed' : 'completed';
    state.sessions.push({...session,status});
    state.logs.push({id:'demo-log-'+outcome,sessionId:session.id,date:session.date,outcome,status,
      actualMinutes:outcome==='skipped' ? 0 : outcome==='finished' ? Math.min(30,session.durationMinutes) : session.durationMinutes});
  }
  state.today = today;
  state.clock = { mode: 'simulated', simulatedNow: new Date(instant(today, 10 * 60, zone)).toISOString() };
  state.sessions = allocate(state,today,calendarDay(today,13)).sessions;
  return state;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,canonical(v)]));
}

function fingerprint(state: StudentContext) {
  // Recognize a stock fixture only. Any student edit, note, source or report makes it ineligible.
  const {revision,clock,academicVersion,academicActivities,academicExceptions,syllabusImports,...records} = state;
  const academic = { ...(academicActivities?.length ? {academicActivities} : {}),
    ...(academicExceptions?.length ? {academicExceptions} : {}), ...(syllabusImports?.length ? {syllabusImports} : {}) };
  return createHash('sha256').update(JSON.stringify(canonical({...records,...academic}))).digest('hex');
}

export function isLegacyDemo(state: StudentContext) {
  return state.profile.id==='demo-student' && fingerprint(state)==='aa329134144b4107e70570b5bdf3bd51793d5efc4b20218b598648df2b4c9e52';
}
export function isPristineDemo(state: StudentContext) {
  return state.profile.id==='demo-student' && fingerprint(state)===fingerprint(createSeed());
}
