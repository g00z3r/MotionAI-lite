import { calendarDay, calendarWeekday } from '../../../shared/academicCalendar';
import { sustainableDay, subtract, weekBudget } from '../../../shared/studyCapacity';
import { defaultStudyWorkload, provisionalStudy } from '../../../shared/studyWorkload';
import type { StudentContext, StudySession } from '../../../shared/types';
import { CapacityFlow } from './capacityFlow';
import { workloadModel } from './workloadEstimate';

const minute = 60000;
const monday = (date:string)=>calendarDay(date,1-calendarWeekday(date));
const maxDate = (a:string,b:string)=>a>b?a:b;
const minDate = (a:string,b:string)=>a<b?a:b;

export function reservationCheck(state:StudentContext) {
  const moves = new Map(state.proposals.filter(p=>p.status==='applied').flatMap(p=>p.intent?.moves??[]).map(m=>[m.sessionId,m]));
  return (s:StudySession)=>s.mode==='timed' && (s.reserved || (moves.get(s.id)?.start===s.start && moves.get(s.id)?.end===s.end));
}

// The graph is a budget of divisible minutes. It never creates a session.
export function forecastWorkload(state:StudentContext, estimatesOnly=false) {
  const model = workloadModel(state);
  const rule = state.profile.studyWorkload ?? defaultStudyWorkload;
  const first = maxDate(state.today,state.semester.start);
  const through = state.semester.end;
  const reserved = reservationCheck(state);
  const fixed = state.sessions.filter(s=>s.status==='completed' || (s.status==='planned' && s.date>=first && reserved(s)));
  const actual = new Map(state.logs.map(l=>[l.sessionId,l.actualMinutes]));
  const fixedMinutes = (s:StudySession)=>actual.get(s.id) ?? s.durationMinutes;
  const dayCache=new Map<string,ReturnType<typeof sustainableDay>>();
  function dayFor(date:string) {
    const known=dayCache.get(date);
    if (known) return known;
    const day=sustainableDay(state,date,rule);
    dayCache.set(date,day);
    return day;
  }
  const weekUsed = new Map<string,number>();
  for (const s of fixed) weekUsed.set(monday(s.date),(weekUsed.get(monday(s.date))??0)+fixedMinutes(s));
  const tasks = model.deadlines.filter(a=>a.gradePercent===null && a.dueDate>=first && a.dueDate<=through)
    .map(a=>{
      const e=model.estimate(a);
      const days=state.goals.find(g=>g.courseId===a.courseId)?.studyWeekdays;
      const reservations=fixed.filter(s=>s.status==='planned' && s.assessmentId===a.id && s.courseId===a.courseId);
      const credit=reservations.reduce((n,s)=>{
        if (s.mode!=='timed' || (a.workload?.releaseDate && s.date<a.workload.releaseDate) || s.date>a.dueDate ||
            (a.start && Date.parse(s.end)>Date.parse(a.start))) return n;
        const weekday=calendarWeekday(s.date);
        if (rule.restDays.includes(weekday) || (days && !days.includes(weekday))) return n;
        const {available,cutoff}=dayFor(s.date);
        return Date.parse(s.end)<=cutoff && available.slots.some(slot=>slot.start<=Date.parse(s.start) && slot.end>=Date.parse(s.end)) ? n+s.durationMinutes : n;
      },0);
      const reservationConflict=credit<reservations.reduce((n,s)=>n+s.durationMinutes,0);
      return {a,e,credit,reservationConflict,days};
    }).filter(t=>t.e.remaining>0).sort((x,y)=>x.a.dueDate.localeCompare(y.a.dueDate) ||
      (x.a.start?Date.parse(x.a.start):Infinity)-(y.a.start?Date.parse(y.a.start):Infinity) || (y.a.weightPercent??0)-(x.a.weightPercent??0) || x.a.id.localeCompare(y.a.id));
  const minimum = Math.min(15,state.profile.preferredSessionMinutes);
  const days: {date:string;week:string;capacity:number;slices:{minutes:number;ids:string[];opening:number;end:number}[]}[] = [];
  for (let date=first;tasks.length && date<=tasks[tasks.length-1].a.dueDate;date=calendarDay(date,1)) {
    const active=tasks.filter(t=>date>=t.e.opens && date<=t.a.dueDate);
    if (!active.length) {
      const next=tasks.filter(t=>t.e.opens>date && t.e.opens<=t.a.dueDate).map(t=>t.e.opens).sort()[0];
      if (!next) break;
      date=calendarDay(next,-1);
      continue;
    }
    const weekday=calendarWeekday(date);
    if (rule.restDays.includes(weekday)) continue;
    const eligible=active.filter(t=>!t.days || t.days.includes(weekday));
    if (!eligible.length) continue;
    const {available,limit,cutoff}=dayFor(date);
    let free=available.slots;
    const timedBreak=state.profile.studyPlanning?.mode==='timed' && state.profile.studyPlanning.requireBreaks ? rule.minimumBreak : 0;
    let used=0,untimed=0;
    for (const s of fixed.filter(s=>s.date===date)) {
      used+=fixedMinutes(s);
      if (s.mode==='timed') free=subtract(free,Date.parse(s.start)-timedBreak*minute,Date.parse(s.end)+timedBreak*minute);
      else untimed+=fixedMinutes(s);
    }
    const slices:{minutes:number;ids:string[];opening:number;end:number}[]=[];
    const usableMinutes=(elapsed:number)=>{
      const length=state.profile.preferredSessionMinutes;
      const cycles=Math.floor(elapsed/(length+timedBreak));
      return cycles*length+Math.min(length,elapsed-cycles*(length+timedBreak));
    };
    for (const slot of free) {
      const end=Math.min(slot.end,cutoff);
      if (end-slot.start<minimum*minute) continue;
      const cutoffs=eligible.map(t=>t.a.start && t.a.dueDate===date ? Math.min(end,Date.parse(t.a.start)) : end);
      const points=[...new Set(cutoffs.filter(n=>n-slot.start>=minimum*minute))].sort((a,b)=>a-b);
      let start=slot.start;
      for (const point of points) {
        slices.push({opening:slot.start,end:point,minutes:usableMinutes(Math.floor((point-slot.start)/minute))-usableMinutes(Math.floor((start-slot.start)/minute)),ids:eligible.filter((_,i)=>cutoffs[i]>=point).map(t=>t.a.id)});
        start=point;
      }
    }
    const physical=free.reduce((sum,s)=>sum+Math.max(0,Math.floor((Math.min(s.end,cutoff)-s.start)/minute)),0);
    const capacity=Math.max(0,Math.min(limit-used,physical-untimed));
    days.push({date,week:monday(date),slices,capacity});
  }
  const budgets=new Map<string,number>();
  for (const d of days) if (!budgets.has(d.week)) budgets.set(d.week,Math.max(0,weekBudget(rule,maxDate(d.week,state.semester.start),
    minDate(calendarDay(d.week,6),state.semester.end))-(weekUsed.get(d.week)??0)));
  function run(size:'remaining'|'low'|'high', preferredFinish=false, margin=1) {
    const graph=new CapacityFlow(), source=graph.node(), sink=graph.node();
    const jobs=new Map(tasks.map(({a,e,credit})=>{
      const node=graph.node(), demand=Math.max(0,e[size]-credit);
      const edge=graph.connect(source,node,demand);
      return [a.id,{node,edge,finish:e.finish}];
    }));
    const weeks=new Map([...budgets].map(([date,capacity])=>{
      const node=graph.node();graph.connect(node,sink,Math.floor(capacity*margin));return [date,node];
    }));
    const assignments=[];
    for (const day of [...days].reverse()) {
      const node=graph.node();
      graph.connect(node,weeks.get(day.week)!,Math.floor(day.capacity*margin));
      for (const slice of day.slices) {
        const segment=graph.node();
        graph.connect(segment,node,Math.floor(slice.minutes*margin));
        for (const id of slice.ids) {
          const job=jobs.get(id)!;
          if (preferredFinish && day.date>job.finish) continue;
          assignments.push({id,date:day.date,opening:slice.opening,end:slice.end,edge:graph.connect(job.node,segment,slice.minutes)});
        }
      }
    }
    graph.solve(source,sink);
    const used=assignments.flatMap(({id,date,opening,end,edge})=>edge.capacity>edge.left ? [{id,date,opening,end,minutes:edge.capacity-edge.left}] : []);
    return {missing:new Map([...jobs].map(([id,j])=>[id,j.edge.left])),used};
  }
  const central=run('remaining');
  // A volume forecast can fit even when separate tasks require an extra break.
  // Check each prefix of the continuous opening used by the flow witness.
  const packingReview=new Set<string>();
  if (!estimatesOnly) {
    const openings=new Map<number,typeof central.used>();
    for (const part of central.used) {
      const group=openings.get(part.opening)??[];
      group.push(part);
      openings.set(part.opening,group);
    }
    for (const [opening,portions] of openings) {
      const totals=new Map<string,number>();
      for (const [i,p] of portions.entries()) {
        totals.set(p.id,(totals.get(p.id)??0)+p.minutes);
        const end=p.end;
        if (portions[i+1]?.end===end) continue;
        const values=[...totals.values()];
        const sittings=values.reduce((n,length)=>n+Math.ceil(length/state.profile.preferredSessionMinutes),0);
        const breaks=state.profile.studyPlanning?.mode==='timed' && state.profile.studyPlanning.requireBreaks ? rule.minimumBreak*(sittings-1) : 0;
        if (values.reduce((n,m)=>n+m,breaks)>(end-opening)/minute) for (const id of totals.keys()) packingReview.add(id);
      }
      for (const [id,length] of totals) if (length<minimum) packingReview.add(id);
    }
  }
  const low=!estimatesOnly && tasks.some(t=>t.e.low!==t.e.remaining)?run('low'):central;
  const high=!estimatesOnly && tasks.some(t=>t.e.high!==t.e.remaining)?run('high'):central;
  const preferred=!estimatesOnly && tasks.some(t=>t.e.finish<t.a.dueDate)?run('remaining',true):central;
  const withMargin=estimatesOnly?central:run('remaining',false,.85);
  const items=tasks.map(({a,e,credit,reservationConflict,days:allowedDays})=>{
    const assigned=central.used.filter(x=>x.id===a.id);
    const provisional=assigned.some(x=>provisionalStudy(state.profile,x.date));
    const missing=central.missing.get(a.id)!;
    const competing=estimatesOnly?[]:tasks.filter(t=>t.a.id!==a.id && t.e.remaining>t.credit && t.e.opens<=a.dueDate && e.opens<=t.a.dueDate &&
      (!t.days || !allowedDays || t.days.some(d=>allowedDays.includes(d)))).map(t=>t.a.title);
    const needsTime=!!a.start && state.profile.studyPlanning?.mode!=='timed' && assigned.some(x=>x.date===a.dueDate);
    const status=missing ? low.missing.get(a.id)!>0?'short':'uncertain' : needsTime || packingReview.has(a.id) || reservationConflict ? 'check-fit' : high.missing.get(a.id)!>0 || withMargin.missing.get(a.id)!>0?'tight':
      provisional||a.deadlineStatus==='tentative'?'provisional':'fits';
    const fitNote=reservationConflict ? 'Review the reserved session that conflicts with the current study window.' : packingReview.has(a.id) ? 'The minutes fit across openings, but short portions or breaks need a closer look.' :
      needsTime ? 'Reserve a time before the assessment on its due day.' :
      state.profile.studyPlanning?.mode==='timed' && state.profile.studyPlanning.requireBreaks && assigned.length ? 'Session lengths and breaks can narrow the available times.' : undefined;
    let available=0,windowCapacity=0;
    const eligibleByWeek=new Map<string,number>();
    for (const day of days) {
      if (day.date<e.opens || day.date>a.dueDate) continue;
      const eligible=day.slices.reduce((n,slice)=>n+(slice.ids.includes(a.id)?slice.minutes:0),0);
      available+=eligible;
      eligibleByWeek.set(day.week,(eligibleByWeek.get(day.week)??0)+Math.min(day.capacity,eligible));
    }
    for (const [week,minutes] of eligibleByWeek) windowCapacity+=Math.min(budgets.get(week)??0,minutes);
    const byDate:Record<string,number>={},byWeek:Record<string,number>={};
    for (const part of assigned) {
      const week=monday(part.date);
      byDate[part.date]=(byDate[part.date]??0)+part.minutes;
      byWeek[week]=(byWeek[week]??0)+part.minutes;
    }
    const cause=available===0?'no eligible study window':windowCapacity<Math.max(0,e.remaining-credit) ?
      available>windowCapacity?'study limits or previously used time':'too few available minutes':'competing deadlines';
    return {id:a.id,fitNote,cause,windowCapacity,available,courseId:a.courseId,title:a.title,due:a.dueDate,opens:e.opens,finish:e.finish,minutes:e.remaining,
      low:e.low,high:e.high,estimate:e.size,origin:e.origin,category:e.category,samples:e.samples,pace:e.pace,learned:e.learned,
      reserved:Math.min(credit,e.remaining),missing,status,provisional,competing:competing.slice(0,3),
      finishAtRisk:e.finish<a.dueDate && (preferred.missing.get(a.id)??0)>missing, startBy:assigned.at(-1)?.date,
      byDate,byWeek};
  });
  return {first,through,items,undated:(state.academicActivities??[]).filter(a=>a.kind==='assessment'&&!a.dueDate&&!a.aggregate&&!a.optionalAssessment).length,
    beyond: model.deadlines.filter(a=>a.gradePercent===null && a.dueDate>through).length};
}
