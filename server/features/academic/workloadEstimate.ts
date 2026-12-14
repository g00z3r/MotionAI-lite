import { academicDeadlines, calendarDay } from '../../../shared/academicCalendar';
import { assessmentKind, defaultStudyPlanning } from '../../../shared/studyWorkload';
import type { StudentContext, StudyLog, StudyPurpose, WorkloadInputs } from '../../../shared/types';

export type Deadline = ReturnType<typeof academicDeadlines>[number];
type Category = NonNullable<WorkloadInputs['activity']>;
const rounded = (n:number) => Math.max(5, Math.round(n / 5) * 5);
const typical: Record<Category,number> = {reading:45, problems:75, essay:150, project:240, exam:120, assignment:65};
const purpose: Record<Category,StudyPurpose> = {reading:'reading', problems:'problem-solving', essay:'writing', project:'assignment', exam:'exam-preparation', assignment:'assignment'};

export function workloadBasis(state:StudentContext, a:Deadline) {
  const spec = a.workload ?? {};
  const kind = assessmentKind(a);
  let category = spec.activity;
  if (!category) {
    if (kind !== 'assignment') category = 'exam';
    else if (/\b(reading|chapter|read)\b/i.test(a.title)) category = 'reading';
    else if (/\b(problem set|problems|exercises)\b/i.test(a.title)) category = 'problems';
    else if (/\b(essay|report|paper|writing|reflection|research)\b/i.test(a.title)) category = 'essay';
    else if (/\b(project|capstone)\b/i.test(a.title)) category = 'project';
    else category = 'assignment';
  }
  const course = state.courses.find(c=>c.id===a.courseId);
  const confidence = course?.confidence ?? 3;
  const source = spec.source?.normalize('NFKC').trim().toLowerCase();
  const pageRate = course?.readingPaces?.find(p=>p.source===source)?.minutesPerPage ?? spec.minutesPerPage ?? 4;
  const rates = {reading:pageRate, problems:15, essay:0.3, project:90, exam:25, assignment:30};
  const examPrior = {assignment:120, quiz:35, test:80, midterm:160, final:240};
  let base = spec.quantity ? spec.quantity * rates[category] : category==='exam' ? examPrior[kind] : typical[category];
  if (category==='essay' && spec.quantity) {
    base += 30;
    if (/\bresearch\b/i.test(a.title)) base *= 1.3;
  }
  if (category!=='reading') base *= spec.complexity==='light' ? .75 : spec.complexity==='demanding' ? 1.5 : 1;
  if (category==='exam') base *= 1 + (3-confidence)*.12;
  return {courseId:a.courseId,category,pageRate,...(category==='reading' && source && {source}),...(spec.quantity && {quantity:spec.quantity}),baseMinutes:rounded(base)};
}

const median = (values:number[]) => {
  const sorted = [...values].sort((a,b)=>a-b);
  const middle = Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2;
};

// One observation per comparable assignment (per reported sitting for pages).
// Shrink the median of the latest observations toward the starting rate.
function calibrate(samples:number[], prior:number) {
  const recent = samples.slice(-12);
  if (!recent.length) return prior;
  const bound = recent.length===1 ? 1.3 : recent.length===2 ? 1.8 : 3;
  const observed = Math.max(prior/bound, Math.min(prior*bound,median(recent)));
  return (2*prior + recent.length*observed)/(2+recent.length);
}

export function workloadModel(state:StudentContext) {
  const deadlines = academicDeadlines(state);
  const assessmentById = new Map(deadlines.map(a=>[a.id,a]));
  const sessionById = new Map(state.sessions.map(s=>[s.id,s]));
  const reports = new Map<string,StudyLog[]>();
  for (const log of state.logs) {
    const session = sessionById.get(log.sessionId);
    const a = session?.assessmentId && assessmentById.get(session.assessmentId);
    if (!a || session?.courseId!==a.courseId || log.date>state.today) continue;
    const group = reports.get(a.id) ?? [];
    group.push(log);
    reports.set(a.id,group);
  }
  type Observation = {id:string;date:string;course:string;category:string;source?:string;rate:number;pages:boolean};
  const history:Observation[] = [];
  for (const [id, logs] of reports) {
    const assessment = assessmentById.get(id)!;
    const basis = workloadBasis(state,assessment);
    for (const log of logs) {
      const b = log.workloadEvidence ?? basis;
      if (b.category==='reading' && b.source && log.pagesRead && log.actualMinutes>0)
        history.push({id,date:log.date,course:b.courseId,category:b.category,source:b.source,rate:log.actualMinutes/log.pagesRead,pages:true});
    }
    const finished = logs.at(-1);
    const b = finished?.workloadEvidence ?? basis;
    if (finished?.outcome!=='finished' || !logs.every(log=>log.status==='missed'||log.actualMinutes>0)) continue;
    const spent = logs.reduce((n,l)=>n+l.actualMinutes,0);
    if (!spent) continue;
    history.push({id,date:finished.date,course:b.courseId,category:b.category,source:b.source,rate:spent/b.baseMinutes,pages:false});
  }
  history.sort((a,b)=>a.date.localeCompare(b.date));
  function estimate(a:Deadline) {
    const basis = workloadBasis(state,a);
    const spec = a.workload ?? {};
    const comparable = spec.useHistory===false ? [] : history.filter(h=>h.id!==a.id && h.course===a.courseId &&
      h.category===basis.category && h.source===basis.source);
    const pageSamples = comparable.filter(h=>h.pages).map(h=>h.rate);
    // A reported page count can inform subsequent work on the same source immediately.
    const ownPages = (reports.get(a.id) ?? []).filter(l=>l.pagesRead && l.actualMinutes>0 && l.workloadEvidence?.source===basis.source);
    if (basis.source && spec.useHistory!==false) pageSamples.push(...ownPages.map(l=>l.actualMinutes/l.pagesRead!));
    const byPage = basis.category==='reading' && !!basis.quantity && !!basis.source && pageSamples.length>0;
    const samples = byPage ? pageSamples : comparable.filter(h=>!h.pages).map(h=>h.rate);
    const learned = rounded(byPage ? basis.quantity! * calibrate(samples,basis.pageRate)
      : basis.baseMinutes*calibrate(samples,1));
    const size = a.estimatedStudyMinutes ?? learned;
    const kind = assessmentKind(a);
    const lead = a.preparationDays ?? (kind==='assignment'
      ? Math.min(90,Math.max(3,Math.ceil(size/30)+(basis.category==='essay'?2:0)))
      : (state.profile.studyPlanning ?? defaultStudyPlanning).preparationDays[kind]);
    const finish = calendarDay(a.dueDate,-(spec.finishDaysEarly ?? 0));
    const opens = spec.releaseDate ?? calendarDay(finish,-lead);
    const logs = reports.get(a.id) ?? [];
    const checkpoint=a.remainingCorrection;
    const since=checkpoint?.afterLogId ? logs.findIndex(l=>l.id===checkpoint.afterLogId)+1 : 0;
    let remaining = checkpoint?.minutes ?? size;
    for (const log of logs.slice(since)) {
      if (log.outcome==='finished') remaining = 0;
      else if (log.remainingMinutes!==undefined) remaining = log.remainingMinutes;
      else if (log.outcome==='struggling' && remaining===0) remaining=Math.min(30,size||15);
      else if (log.outcome==='progress') {
        const credit = basis.category==='reading' && basis.quantity && log.pagesRead
          ? size*log.pagesRead/basis.quantity : log.actualMinutes;
        remaining = Math.max(Math.min(15,size||15),remaining-credit);
      }
    }
    const correction = !!checkpoint || logs.some(l=>l.remainingMinutes!==undefined);
    const manual = a.estimatedStudyMinutes!==undefined || correction;
    const spread = samples.length>=4 ? .2 : .4;
    const low = manual ? remaining : Math.floor(remaining*(1-spread)/5)*5;
    const high = manual ? !correction && samples.length>=3 && learned>size*1.3 && remaining>0 ?
      Math.ceil(remaining+learned-size) : remaining : Math.ceil(remaining*(1+spread)/5)*5;
    return {size,remaining:Math.ceil(remaining),low:Math.floor(low),high:Math.ceil(high),lead,opens,finish,
      purpose:basis.category==='essay' && /\bresearch\b/i.test(a.title)?'research' as const:purpose[basis.category],
      category:basis.category,samples:Math.min(12,samples.length),learned,
      origin:checkpoint?'corrected remaining':correction?'reported remaining':a.estimatedStudyMinutes!==undefined?'student estimate':samples.length?'study history':basis.quantity?'scope estimate':'starting estimate',
      pace:byPage ? Math.round(calibrate(samples,basis.pageRate)*10)/10 : undefined};
  }
  return {deadlines,estimate};
}

export function assessmentEffort(state:StudentContext,assessment:Deadline) {
  return workloadModel(state).estimate(assessment);
}
