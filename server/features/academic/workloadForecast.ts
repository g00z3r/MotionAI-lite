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
function unionSlots(raw: {start:number;end:number}[]): {start:number;end:number}[] {
  const sorted = [...raw].sort((a,b)=>a.start-b.start);
  const out: {start:number;end:number}[] = [];
  for (const s of sorted) {
    const last = out.at(-1);
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({start:s.start,end:s.end});
  }
  return out;
}

export function reservationCheck(state:StudentContext) {
  const moves = new Map(state.proposals.filter(p=>p.status==='applied').flatMap(p=>p.intent?.moves??[]).map(m=>[m.sessionId,m]));
  return (s:StudySession)=>s.mode==='timed' && (s.reserved || (moves.get(s.id)?.start===s.start && moves.get(s.id)?.end===s.end));
}

// The graph is a budget of divisible minutes. It never creates a session.
export function forecastWorkload(state:StudentContext, estimatesOnly=false) {
  const model = workloadModel(state);
  const rule = state.profile.studyWorkload ?? defaultStudyWorkload;
  const planning = state.profile.studyPlanning;
  const first = maxDate(state.today,state.semester.start);
  const through = state.semester.end;
  const reserved = reservationCheck(state);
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
  const goalDays = new Map(state.goals.map(g=>[g.courseId,g.studyWeekdays]));
  const openDeadlines = model.deadlines.filter(a=>a.gradePercent===null && a.dueDate>=first && a.dueDate<=through);
  const estimates = new Map(openDeadlines.map(a=>[a.id,model.estimate(a)]));
  const openById = new Map(openDeadlines.map(a=>[a.id,a]));

  function reservationStatus(s:StudySession): 'valid'|'conflict'|'stale' {
    if (s.mode!=='timed') return 'stale';
    if (s.blockKind === 'general') {
      const {available}=dayFor(s.date);
      const startMs = Date.parse(s.start), endMs = Date.parse(s.end);
      return available.occupied.some(o => startMs < o.end && endMs > o.start) ? 'conflict' : 'valid';
    }
    if (s.assessmentId) {
      const a = openById.get(s.assessmentId);
      if (!a || a.courseId!==s.courseId || (estimates.get(a.id)?.remaining ?? 0)===0) return 'stale';
      if ((a.workload?.releaseDate && s.date<a.workload.releaseDate) || s.date>a.dueDate ||
          (a.start && Date.parse(s.end)>Date.parse(a.start))) return 'conflict';
    }
    const weekday=calendarWeekday(s.date);
    const days=goalDays.get(s.courseId);
    if (rule.restDays.includes(weekday) || (days && !days.includes(weekday))) return 'conflict';
    const {available,cutoff}=dayFor(s.date);
    if (s.blockKind === 'dedicated') {
      const startMs = Date.parse(s.start), endMs = Date.parse(s.end);
      return available.occupied.some(o => startMs < o.end && endMs > o.start) ? 'conflict' : 'valid';
    }
    return Date.parse(s.end)<=cutoff && available.slots.some(slot=>slot.start<=Date.parse(s.start) && slot.end>=Date.parse(s.end)) ? 'valid' : 'conflict';
  }

  const plannedReserved = state.sessions.filter(s=>s.status==='planned' && s.date>=first && reserved(s));
  const reservedStatus = new Map(plannedReserved.map(s=>[s.id,reservationStatus(s)]));
  const validGeneralByDate = new Map<string, {start:number;end:number}[]>();
  for (const s of plannedReserved) {
    if (s.blockKind === 'general' && s.mode === 'timed' && reservedStatus.get(s.id) === 'valid') {
      const list = validGeneralByDate.get(s.date) ?? [];
      list.push({ start: Date.parse(s.start), end: Date.parse(s.end) });
      validGeneralByDate.set(s.date, list);
    }
  }
  const fixed = [
    ...state.sessions.filter(s=>s.status==='completed'),
    ...plannedReserved.filter(s=>s.blockKind !== 'general' && reservedStatus.get(s.id)==='valid')
  ];
  const weekUsed = new Map<string,number>();
  for (const s of fixed) weekUsed.set(monday(s.date),(weekUsed.get(monday(s.date))??0)+fixedMinutes(s));

  const tasks = openDeadlines
    .map(a=>{
      const e=estimates.get(a.id)!;
      const days=goalDays.get(a.courseId);
      const reservations=plannedReserved.filter(s=>s.assessmentId===a.id && s.courseId===a.courseId);
      const credit=reservations.reduce((n,s)=>reservedStatus.get(s.id)==='valid' ? n+s.durationMinutes : n,0);
      const reservationConflict=reservations.some(s=>reservedStatus.get(s.id)==='conflict');
      return {a,e,credit,reservationConflict,days};
    }).filter(t=>t.e.remaining>0).sort((x,y)=>x.a.dueDate.localeCompare(y.a.dueDate) ||
      (x.a.start?Date.parse(x.a.start):Infinity)-(y.a.start?Date.parse(y.a.start):Infinity) || (y.a.weightPercent??0)-(x.a.weightPercent??0) || x.a.id.localeCompare(y.a.id));
  const taskById = new Map(tasks.map(t=>[t.a.id,t]));
  const minimum = Math.min(15,state.profile.preferredSessionMinutes);
  const timedBreak = !planning ? rule.minimumBreak : planning.mode==='timed' && planning.requireBreaks ? rule.minimumBreak : 0;
  const days: {date:string;week:string;capacity:number;slices:{index:number;minutes:number;ids:string[];idSet:Set<string>;opening:number;end:number}[]}[] = [];
  const allSlices: {dayIndex:number;date:string;week:string;opening:number;end:number;minutes:number;idSet:Set<string>}[] = [];
  for (let date=first;tasks.length && date<=tasks[tasks.length-1].a.dueDate;date=calendarDay(date,1)) {
    const active=tasks.filter(t=>date>=t.e.opens && date<=t.a.dueDate);
    if (!active.length) {
      const next=tasks.filter(t=>t.e.opens>date && t.e.opens<=t.a.dueDate).map(t=>t.e.opens).sort()[0];
      if (!next) break;
      date=calendarDay(next,-1);
      continue;
    }
    const weekday=calendarWeekday(date);
    if (rule.restDays.includes(weekday) || state.studyDaysOff?.includes(date)) continue;
    const eligible=active.filter(t=>!t.days || t.days.includes(weekday));
    if (!eligible.length) continue;
    const {available,limit,cutoff:baseCutoff}=dayFor(date);
    const generalBlocks = validGeneralByDate.get(date) ?? [];
    const cutoff = generalBlocks.length ? Math.max(baseCutoff, ...generalBlocks.map(b => b.end)) : baseCutoff;
    let free = generalBlocks.length ? unionSlots([...available.slots, ...generalBlocks]) : available.slots;
    let used=0,untimed=0;
    for (const s of fixed.filter(s=>s.date===date)) {
      used+=fixedMinutes(s);
      if (s.mode==='timed') free=subtract(free,Date.parse(s.start)-timedBreak*minute,Date.parse(s.end)+timedBreak*minute);
      else untimed+=fixedMinutes(s);
    }
    const slices:typeof days[number]['slices']=[];
    const usableMinutes=(elapsed:number)=>{
      const length=state.profile.preferredSessionMinutes;
      const cycles=Math.floor(elapsed/(length+timedBreak));
      return cycles*length+Math.min(length,elapsed-cycles*(length+timedBreak));
    };
    const dayIndex = days.length;
    const week = monday(date);
    let physical = 0;
    for (const slot of free) {
      const end=Math.min(slot.end,cutoff);
      if (end-slot.start<minimum*minute) continue;
      physical += usableMinutes(Math.floor((end-slot.start)/minute));
      const cutoffs=eligible.map(t=>t.a.start && t.a.dueDate===date ? Math.min(end,Date.parse(t.a.start)) : end);
      const points=[...new Set(cutoffs.filter(n=>n-slot.start>=minimum*minute))].sort((a,b)=>a-b);
      let start=slot.start;
      for (const point of points) {
        const ids = eligible.filter((_,i)=>cutoffs[i]>=point).map(t=>t.a.id);
        const minutes = usableMinutes(Math.floor((point-slot.start)/minute))-usableMinutes(Math.floor((start-slot.start)/minute));
        const idSet = new Set(ids);
        const index = allSlices.length;
        slices.push({index,opening:slot.start,end:point,minutes,ids,idSet});
        allSlices.push({dayIndex,date,week,opening:slot.start,end:point,minutes,idSet});
        start=point;
      }
    }
    const capacity=Math.max(0,Math.min(limit-used,physical-untimed));
    days.push({date,week,slices,capacity});
  }
  const budgets=new Map<string,number>();
  for (const d of days) if (!budgets.has(d.week)) budgets.set(d.week,Math.max(0,weekBudget(rule,maxDate(d.week,state.semester.start),
    minDate(calendarDay(d.week,6),state.semester.end))-(weekUsed.get(d.week)??0)));

  type RunOptions = { preferredFinish?: boolean; margin?: number; excludeTimedDueDay?: boolean; confirmedOnly?: boolean };
  function run(size:'remaining'|'low'|'high', options:RunOptions = {}) {
    const {preferredFinish=false, margin=1, excludeTimedDueDay=false, confirmedOnly=false} = options;
    const graph=new CapacityFlow(), source=graph.node(), sink=graph.node();
    const jobs=new Map(tasks.map(({a,e,credit})=>{
      const node=graph.node(), demand=Math.max(0,e[size]-credit);
      const edge=graph.connect(source,node,demand);
      return [a.id,{node,edge,finish:e.finish,due:a.dueDate,timed:!!a.start}];
    }));
    const weeks=new Map([...budgets].map(([date,capacity])=>{
      const node=graph.node();graph.connect(node,sink,Math.floor(capacity*margin));return [date,node];
    }));
    const assignments=[];
    for (const day of [...days].reverse()) {
      if (confirmedOnly && provisionalStudy(state.profile,day.date)) continue;
      const node=graph.node();
      graph.connect(node,weeks.get(day.week)!,Math.floor(day.capacity*margin));
      for (const slice of day.slices) {
        const segment=graph.node();
        graph.connect(segment,node,Math.floor(slice.minutes*margin));
        for (const id of slice.ids) {
          const job=jobs.get(id)!;
          if (preferredFinish && day.date>job.finish) continue;
          if (excludeTimedDueDay && job.timed && day.date===job.due) continue;
          assignments.push({id,date:day.date,week:day.week,opening:slice.opening,end:slice.end,sliceIndex:slice.index,edge:graph.connect(job.node,segment,slice.minutes)});
        }
      }
    }
    graph.solve(source,sink);
    const used=assignments.flatMap(({id,date,week,opening,end,sliceIndex,edge})=>edge.capacity>edge.left ? [{id,date,week,opening,end,sliceIndex,minutes:edge.capacity-edge.left}] : []);
    return {missing:new Map([...jobs].map(([id,j])=>[id,j.edge.left])),used};
  }

  const central=run('remaining');
  const nonTimedMode = planning?.mode!=='timed';
  const usesTimedDueDay = nonTimedMode && central.used.some(x=>{
    const t=taskById.get(x.id)!;
    return !!t.a.start && x.date===t.a.dueDate;
  });
  const noDueDay = usesTimedDueDay ? run('remaining',{excludeTimedDueDay:true}) : central;
  const totalMissing = (m:Map<string,number>) => { let sum=0; for (const v of m.values()) sum+=v; return sum; };
  const witness = usesTimedDueDay && totalMissing(noDueDay.missing)===totalMissing(central.missing) ? noDueDay : central;

  // A volume forecast can fit even when separate tasks require an extra break or
  // right-aligned flow leaves a small sliver. Rebalance witness slivers and break
  // collisions across slack openings before flagging genuine packing risks.
  const packingReview=new Set<string>();
  if (!estimatesOnly && witness.used.length) {
    const alloc=new Map<string,Map<number,number>>();
    const sliceUsed=new Int32Array(allSlices.length);
    const dayUsed=new Int32Array(days.length);
    const weekUsedFlow=new Map<string,number>();
    const openingSlices=new Map<number,number[]>();
    for (let i=0;i<allSlices.length;i++) {
      const list=openingSlices.get(allSlices[i].opening)??[];
      list.push(i);
      openingSlices.set(allSlices[i].opening,list);
    }
    const eligibleSlices=new Map<string,number[]>();
    for (let i=0;i<allSlices.length;i++) {
      for (const id of allSlices[i].idSet) {
        if (witness===noDueDay && taskById.get(id)!.a.start && allSlices[i].date===taskById.get(id)!.a.dueDate) continue;
        const list=eligibleSlices.get(id)??[];
        list.push(i);
        eligibleSlices.set(id,list);
      }
    }
    for (const part of witness.used) {
      const bySlice=alloc.get(part.id)??new Map<number,number>();
      bySlice.set(part.sliceIndex,(bySlice.get(part.sliceIndex)??0)+part.minutes);
      alloc.set(part.id,bySlice);
      sliceUsed[part.sliceIndex]+=part.minutes;
      dayUsed[allSlices[part.sliceIndex].dayIndex]+=part.minutes;
      weekUsedFlow.set(part.week,(weekUsedFlow.get(part.week)??0)+part.minutes);
    }
    const openingTasks=(opening:number)=>{
      const slices=openingSlices.get(opening)??[];
      const prefixes:{end:number;totals:Map<string,number>}[]=[];
      const totals=new Map<string,number>();
      for (const idx of slices) {
        for (const [id,bySlice] of alloc) {
          const m=bySlice.get(idx);
          if (m) totals.set(id,(totals.get(id)??0)+m);
        }
        prefixes.push({end:allSlices[idx].end,totals:new Map(totals)});
      }
      return {prefixes,totals};
    };
    const breaksOverflow=(opening:number)=>{
      if (!timedBreak) return false;
      const {prefixes}=openingTasks(opening);
      for (const {end,totals} of prefixes) {
        const values=[...totals.values()];
        if (!values.length) continue;
        const sittings=values.reduce((n,length)=>n+Math.ceil(length/state.profile.preferredSessionMinutes),0);
        const breaks=timedBreak*(sittings-1);
        if (values.reduce((n,m)=>n+m,breaks)>(end-opening)/minute) return true;
      }
      return false;
    };
    const canMove=(id:string,fromIdx:number,toIdx:number,amount:number)=>{
      if (fromIdx===toIdx || amount<=0) return false;
      const fromSlice=allSlices[fromIdx], toSlice=allSlices[toIdx];
      if ((alloc.get(id)?.get(fromIdx)??0)<amount) return false;
      if (!toSlice.idSet.has(id)) return false;
      if (witness===noDueDay && taskById.get(id)!.a.start && toSlice.date===taskById.get(id)!.a.dueDate) return false;
      if (toSlice.minutes-sliceUsed[toIdx]<amount) return false;
      if (toSlice.dayIndex!==fromSlice.dayIndex && days[toSlice.dayIndex].capacity-dayUsed[toSlice.dayIndex]<amount) return false;
      if (toSlice.week!==fromSlice.week && (budgets.get(toSlice.week)??0)-(weekUsedFlow.get(toSlice.week)??0)<amount) return false;
      return true;
    };
    const applyMove=(id:string,fromIdx:number,toIdx:number,amount:number)=>{
      const bySlice=alloc.get(id)!;
      const left=(bySlice.get(fromIdx)??0)-amount;
      if (left>0) bySlice.set(fromIdx,left); else bySlice.delete(fromIdx);
      bySlice.set(toIdx,(bySlice.get(toIdx)??0)+amount);
      sliceUsed[fromIdx]-=amount; sliceUsed[toIdx]+=amount;
      dayUsed[allSlices[fromIdx].dayIndex]-=amount; dayUsed[allSlices[toIdx].dayIndex]+=amount;
      if (allSlices[fromIdx].week!==allSlices[toIdx].week) {
        weekUsedFlow.set(allSlices[fromIdx].week,(weekUsedFlow.get(allSlices[fromIdx].week)??0)-amount);
        weekUsedFlow.set(allSlices[toIdx].week,(weekUsedFlow.get(allSlices[toIdx].week)??0)+amount);
      }
    };
    // 1. Rebalance < minimum slivers by absorbing into another opening or topping up from a donor opening.
    for (const [id,bySlice] of alloc) {
      const byOpening=new Map<number,{slices:number[];total:number}>();
      for (const [idx,m] of bySlice) {
        const op=allSlices[idx].opening;
        const g=byOpening.get(op)??{slices:[],total:0};
        g.slices.push(idx); g.total+=m;
        byOpening.set(op,g);
      }
      for (const [op,group] of byOpening) {
        if (group.total>=minimum) continue;
        // Try absorbing this sliver into an opening where id already has >= minimum.
        let fixedSliver=false;
        for (const [otherOp,otherGroup] of byOpening) {
          if (otherOp===op || otherGroup.total<minimum) continue;
          const destIdx=otherGroup.slices[0];
          if (group.slices.length===1 && canMove(id,group.slices[0],destIdx,group.total)) {
            applyMove(id,group.slices[0],destIdx,group.total);
            if (!breaksOverflow(otherOp)) {
              otherGroup.total+=group.total; group.total=0; fixedSliver=true; break;
            }
            applyMove(id,destIdx,group.slices[0],group.total);
          }
        }
        if (fixedSliver) continue;
        // Try topping up this sliver to minimum from a donor opening of the same task.
        const need=minimum-group.total;
        const targetIdx=group.slices[0];
        for (const [otherOp,otherGroup] of byOpening) {
          if (otherOp===op || otherGroup.total<minimum+need) continue;
          const donorIdx=otherGroup.slices.find(idx=>(bySlice.get(idx)??0)>=need);
          if (donorIdx!==undefined && canMove(id,donorIdx,targetIdx,need)) {
            applyMove(id,donorIdx,targetIdx,need);
            if (!breaksOverflow(op)) {
              otherGroup.total-=need; group.total+=need; fixedSliver=true; break;
            }
            applyMove(id,targetIdx,donorIdx,need);
          }
        }
        if (fixedSliver || group.slices.length!==1) continue;
        // Try moving this sliver plus a top-up from a donor into another eligible opening.
        for (const [otherOp,otherGroup] of byOpening) {
          if (otherOp===op || otherGroup.total<minimum+need) continue;
          const donorIdx=otherGroup.slices.find(idx=>(bySlice.get(idx)??0)>=need);
          if (donorIdx===undefined) continue;
          for (const destIdx of eligibleSlices.get(id)??[]) {
            const destOp=allSlices[destIdx].opening;
            if (destOp===op || destOp===otherOp || byOpening.has(destOp)) continue;
            if (!canMove(id,targetIdx,destIdx,group.total)) continue;
            applyMove(id,targetIdx,destIdx,group.total);
            if (canMove(id,donorIdx,destIdx,need)) {
              applyMove(id,donorIdx,destIdx,need);
              if (!breaksOverflow(destOp)) {
                otherGroup.total-=need; group.total=0; fixedSliver=true; break;
              }
              applyMove(id,destIdx,donorIdx,need);
            }
            applyMove(id,destIdx,targetIdx,group.total);
          }
          if (fixedSliver) break;
        }
      }
    }
    // 2. If breaks still overflow an opening, try relocating a colliding task to another eligible opening.
    if (timedBreak) {
      for (const [op] of openingSlices) {
        if (!breaksOverflow(op)) continue;
        const {totals}=openingTasks(op);
        for (const [id,amount] of totals) {
          const fromSlices=(openingSlices.get(op)??[]).filter(idx=>(alloc.get(id)?.get(idx)??0)>0);
          if (fromSlices.length!==1) continue;
          const fromIdx=fromSlices[0];
          for (const toIdx of eligibleSlices.get(id)??[]) {
            const toOp=allSlices[toIdx].opening;
            if (toOp===op || !canMove(id,fromIdx,toIdx,amount)) continue;
            applyMove(id,fromIdx,toIdx,amount);
            if (!breaksOverflow(toOp)) break;
            applyMove(id,toIdx,fromIdx,amount);
          }
          if (!breaksOverflow(op)) break;
        }
      }
    }
    // 3. Flag any remaining genuine break overflow or sub-minimum sliver.
    for (const [op] of openingSlices) {
      const {prefixes,totals}=openingTasks(op);
      if (timedBreak) {
        for (const {end,totals:prefixTotals} of prefixes) {
          const values=[...prefixTotals.values()];
          if (!values.length) continue;
          const sittings=values.reduce((n,length)=>n+Math.ceil(length/state.profile.preferredSessionMinutes),0);
          const breaks=timedBreak*(sittings-1);
          if (values.reduce((n,m)=>n+m,breaks)>(end-op)/minute) for (const id of prefixTotals.keys()) packingReview.add(id);
        }
      }
      for (const [id,length] of totals) if (length<minimum) packingReview.add(id);
    }
  }

  const low=!estimatesOnly && tasks.some(t=>t.e.low!==t.e.remaining)?run('low'):central;
  const high=!estimatesOnly && tasks.some(t=>t.e.high!==t.e.remaining)?run('high'):central;
  const preferred=!estimatesOnly && tasks.some(t=>t.e.finish<t.a.dueDate)?run('remaining',{preferredFinish:true}):central;
  const withMargin=estimatesOnly?central:run('remaining',{margin:.85});
  const usesProvisional = !estimatesOnly && !!state.profile.workSchedule && witness.used.some(x=>provisionalStudy(state.profile,x.date));
  const confirmed = usesProvisional ? run('remaining',{confirmedOnly:true}) : central;

  const items=tasks.map(({a,e,credit,reservationConflict,days:allowedDays})=>{
    const assigned=witness.used.filter(x=>x.id===a.id);
    const provisional=usesProvisional && (confirmed.missing.get(a.id)??0)>(central.missing.get(a.id)??0);
    const missing=central.missing.get(a.id)!;
    const competing=estimatesOnly?[]:tasks.filter(t=>t.a.id!==a.id && t.e.remaining>t.credit && t.e.opens<=a.dueDate && e.opens<=t.a.dueDate &&
      (!t.days || !allowedDays || t.days.some(d=>allowedDays.includes(d)))).map(t=>t.a.title);
    const needsTime=!!a.start && nonTimedMode && (noDueDay.missing.get(a.id)??0)>missing;
    const status=missing ? low.missing.get(a.id)!>0?'short':'uncertain' : needsTime || packingReview.has(a.id) || reservationConflict ? 'check-fit' : high.missing.get(a.id)!>0 || withMargin.missing.get(a.id)!>0?'tight':
      provisional||a.deadlineStatus==='tentative'?'provisional':'fits';
    const fitNote=reservationConflict ? 'Review the reserved session that conflicts with the current study window.' : packingReview.has(a.id) ? 'The minutes fit across openings, but short portions or breaks need a closer look.' :
      needsTime ? 'Reserve a time before the assessment on its due day.' :
      timedBreak && assigned.length ? 'Session lengths and breaks can narrow the available times.' : undefined;
    let available=0,windowCapacity=0;
    const eligibleByWeek=new Map<string,number>();
    for (const day of days) {
      if (day.date<e.opens || day.date>a.dueDate) continue;
      const eligible=day.slices.reduce((n,slice)=>n+(slice.idSet.has(a.id)?slice.minutes:0),0);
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
