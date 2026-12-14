import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { academicDeadlines, calendarDay } from '../../../shared/academicCalendar';
import { workloadCategory } from '../../../shared/studyWorkload';
import type { StudentContext, WorkloadInputs, WorkloadOutlook } from '../../../shared/types';
import { services } from '../../api';
import { monthDay } from './workspaceDates';
import type { Save } from './CommandCentre';

const labels = {reading:'Reading', problems:'Problem set', essay:'Essay or report', project:'Project', exam:'Exam preparation', assignment:'Assignment'};
const units = {reading:'Pages', problems:'Problems', essay:'Words', project:'Milestones', exam:'Topics', assignment:'Parts'};
type Item = WorkloadOutlook['items'][number];
const duration = (n:number) => {
  if (n < 60) return n + ' min';
  const hours = Math.floor(n / 60), remainder = n % 60;
  return remainder ? hours + ' hr ' + remainder + ' min' : hours + ' hr';
};
function explanation(item:Item) {
  if (item.status==='short' || item.status==='uncertain') {
    const context = item.cause==='study limits or previously used time'
      ? ' Your study limits and existing work leave '+duration(item.windowCapacity)+' in this window.'
      : item.cause==='no eligible study window'
        ? ' There is no usable opening in the preparation window.'
        : item.cause==='too few available minutes'
          ? ' Your calendar currently has '+duration(item.windowCapacity)+' available in this window.'
          : item.competing.length
            ? ' The preparation window overlaps with '+item.competing.join(', ')+'.'
            : '';
    return (item.status==='uncertain'?'At the middle estimate, ':'At the current estimate, ')+duration(item.missing)+' still needs time by '+monthDay(item.due)+'.'+context+
      (item.opens>item.due?' Review the preparation dates.':' Check the scope or consider starting earlier.');
  }
  if (item.status==='check-fit') return item.fitNote ?? 'Check whether the remaining work fits in useful sessions.';
  if (item.finishAtRisk) return 'The deadline fits if some work falls after your preferred finish on '+monthDay(item.finish)+'.';
  if (item.status==='tight') return 'The estimated minutes fit, with little room for longer work or lost study time.';
  if (item.provisional) return 'Some of the time this work needs falls beyond your confirmed work roster.';
  if (item.status==='provisional') return 'This forecast uses a tentative deadline.';
  return 'The estimated minutes fit within your study limits.';
}

export function WorkloadSummary({s,edit}:{s:StudentContext;edit:(id:string)=>void}) {
  const query=useQuery({queryKey:['workload',s.semester.id,s.revision,s.today],queryFn:()=>services.getWorkloadOutlook({})});
  if (query.isError) return <p role="alert">Workload outlook unavailable. <button onClick={()=>void query.refetch()}>Retry</button></p>;
  if (!query.data) return <p role="status">Checking workload…</p>;
  const {items,undated,beyond,through}=query.data;
  const code=(courseId:string)=>s.courses.find(c=>c.id===courseId)?.code;
  const label=(item:Item)=>(code(item.courseId)?code(item.courseId)+' · ':'')+item.title;
  const shortItems=items.filter(i=>i.missing>0);
  const urgent=shortItems[0]
    ?? items.find(i=>i.finishAtRisk || i.status==='check-fit')
    ?? items.find(i=>i.status==='tight' && i.due<=calendarDay(s.today,28));
  const upcoming=items.find(i=>i.startBy && i.startBy<=calendarDay(s.today,6) && i.due>calendarDay(s.today,6));
  const conditional=items.find(i=>i.status==='provisional');
  const headline=urgent ? label(urgent)+' · '+monthDay(urgent.due) : upcoming ? 'Start this week · '+label(upcoming) :
    conditional?'Your outlook is provisional':items.length?'Your dated workload fits':'No dated work to prepare';
  return <section className="workspace-section workload-outlook">
    <h2>{headline}</h2>
    {urgent && <p>{explanation(urgent)}{shortItems.length>1 && ' '+(shortItems.length-1)+(shortItems.length===2?' more assessment also needs':' more assessments also need')+' more time.'} <button className="text-button" onClick={()=>edit(urgent.id)}>Review workload</button></p>}
    {!urgent && upcoming && <p>Start by {monthDay(upcoming.startBy!)} so later weeks stay manageable before {monthDay(upcoming.due)}. <button className="text-button" onClick={()=>edit(upcoming.id)}>Review workload</button></p>}
    {!urgent && !upcoming && conditional && <p>{explanation(conditional)} <button className="text-button" onClick={()=>edit(conditional.id)}>Review workload</button></p>}
    {undated>0 && <p>{undated} {undated===1?'assessment awaits a date':'assessments await dates'}.</p>}
    {beyond>0 && <p>{beyond} later deadlines fall beyond this outlook.</p>}
    {items.length>0 && <details className="workspace-disclosure"><summary>Workload through {monthDay(through)}</summary>
      <p>Estimates share your available study time. Individual sessions still need a suitable opening.</p>
      {items.map(item=><div className="session" key={item.id}><div><strong>{label(item)}</strong>
        <p>{monthDay(item.due)} · {duration(item.minutes)} remaining{item.low!==item.high && ' ('+duration(item.low)+'–'+duration(item.high)+')'} · {item.origin}{item.reserved>0 && ' · '+duration(item.reserved)+' reserved'}</p>
        <p>{explanation(item)} {item.status!=='check-fit' && item.fitNote}</p></div><button className="text-button" onClick={()=>edit(item.id)}>Adjust</button></div>)}
    </details>}
  </section>;
}

export function WorkloadEditor({s,id,save,close}:{s:StudentContext;id:string;save:Save;close:()=>void}) {
  const a=academicDeadlines(s).find(row=>row.id===id)
    ?? (s.academicActivities??[]).find(row=>row.id===id && row.kind==='assessment' && !row.aggregate && !row.optionalAssessment);
  const spec=a?.workload??{};
  const [source,setSource]=useState(spec.source??'');
  const normalizedSource=source.normalize('NFKC').trim().toLowerCase();
  const sourceRate=s.courses.find(c=>c.id===a?.courseId)?.readingPaces?.find(p=>p.source===normalizedSource)?.minutesPerPage;
  const [category,setCategory]=useState<WorkloadInputs['activity']>(spec.activity);
  const [revision]=useState(s.revision);
  const [pending,setPending]=useState(false);
  const query=useQuery({queryKey:['workload',s.semester.id,s.revision,s.today],queryFn:()=>services.getWorkloadOutlook({})});
  const estimate=query.data?.items.find(i=>i.id===id);
  if (!a) return <p>This assessment is unavailable.</p>;
  const inferred=workloadCategory({title:a.title,start:a.start,planningKind:'planningKind' in a?a.planningKind:undefined,workload:spec});
  const activeCategory=category ?? inferred;
  const dueDate='dueDate' in a && a.dueDate ? a.dueDate : undefined;
  return <form className="workflow" onSubmit={async event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const numeric=(key:string)=>form.get(key)?Number(form.get(key)):undefined;
    const sourceText=String(form.get('source')??'').trim()||undefined;
    const paceValue=numeric('pace');
    const activity=category ?? (sourceText || paceValue!==undefined ? 'reading' : undefined);
    const workload:WorkloadInputs={activity,complexity:(form.get('complexity') || undefined) as WorkloadInputs['complexity'],quantity:numeric('quantity'),source:sourceText,
      minutesPerPage:paceValue,releaseDate:String(form.get('release')??'')||undefined,finishDaysEarly:numeric('finish'),
      pacing:form.get('pacing') as WorkloadInputs['pacing'],useHistory:form.has('history')};
    setPending(true);
    try {
      await save(()=>services.saveWorkload({assessmentId:id,sourceRevision:revision,workload,remainingMinutes:form.has('clearCorrection')?null:numeric('remaining'),estimatedStudyMinutes:numeric('estimate')??null}),'Workload updated.');
      close();
    } catch {} finally { setPending(false); }
  }}>
    <strong>{a.title}</strong>
    {estimate ? <p>{duration(estimate.minutes)} remaining · {estimate.origin}.
      {estimate.low!==estimate.high && ' Working range '+duration(estimate.low)+' to '+duration(estimate.high)+'.'}
      {estimate.samples>0 && ' Based on '+estimate.samples+' comparable reports.'}
      {estimate.pace && ' About '+estimate.pace+' min per page.'}
      {estimate.origin==='student estimate' && estimate.samples>=2 && estimate.learned>estimate.estimate*1.3 &&
        ' Comparable work suggests about '+duration(estimate.learned)+'.'}</p>
      : !dueDate ? <p>Add a deadline in Courses to include this item in the workload forecast.</p>
      : a.remainingCorrection ? <p>Manual remaining override active: {duration(a.remainingCorrection.minutes)}.</p> : null}
    <label>Your total estimate (minutes)<input name="estimate" type="number" min={0} max={10080} placeholder="Use the automatic estimate" defaultValue={a.estimatedStudyMinutes}/></label>
    <label>Activity<select value={category??''} onChange={e=>setCategory((e.target.value||undefined) as typeof category)}>
      <option value="">Recognize from assessment ({labels[inferred]})</option>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label key={activeCategory}>{units[activeCategory]} (optional)<input name="quantity" type="number" min={1} max={100000} defaultValue={activeCategory===inferred && (!category || category===spec.activity) ? spec.quantity : undefined}/></label>
    {activeCategory==='reading' && <div className="form-grid"><label>Reading source<input name="source" maxLength={120} value={source} onChange={e=>setSource(e.target.value)} list="reading-sources"/></label>
      <datalist id="reading-sources">{[...new Set(academicDeadlines(s).filter(row=>row.courseId===a.courseId).map(row=>row.workload?.source).filter(Boolean))].map(name=><option key={name} value={name}/>)}</datalist>
      <label>Starting minutes per page for this source<input key={normalizedSource+':'+(sourceRate??'default')} type="number" name="pace" step=".1" min=".1" max={120} placeholder="4" defaultValue={sourceRate??spec.minutesPerPage}/></label></div>}
    <details className="workspace-disclosure"><summary>Preparation and learning</summary>
      {activeCategory!=='reading' && <label>Complexity<select name="complexity" defaultValue={spec.complexity??'standard'}>
        <option value="light">Familiar or short</option><option value="standard">Typical</option><option value="demanding">Unfamiliar or demanding</option>
      </select></label>}
      <label>Update minutes still needed<input name="remaining" type="number" min={1} max={10080} placeholder="Keep current remaining estimate"/></label>
      {a.remainingCorrection && <label><input type="checkbox" name="clearCorrection"/>Return to the total estimate and study reports</label>}
      <label>Earliest study date<input type="date" name="release" min={s.semester.start} max={dueDate??s.semester.end} defaultValue={spec.releaseDate}/></label>
      <label>Prefer to finish this many days early<input type="number" name="finish" min={0} max={90} defaultValue={spec.finishDaysEarly}/></label>
      <label>Work distribution<select name="pacing" defaultValue={spec.pacing??'even'}><option value="even">Spread out</option><option value="early">Get ahead</option><option value="late">Closer to deadline</option></select></label>
      <label><input type="checkbox" name="history" defaultChecked={spec.useHistory!==false}/>Use comparable study reports for this estimate</label>
    </details>
    <div className="form-actions"><button disabled={pending}>Save workload</button><button type="button" className="secondary" onClick={close}>Cancel</button></div>
  </form>;
}
