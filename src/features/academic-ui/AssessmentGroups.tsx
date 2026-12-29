import { dateRange, longDate, timeRange } from './workspaceDates';
import { WorkspaceDateField } from './WorkspaceDateField';
import { useState } from 'react';
import { GradeButton } from './CommandCentre';
import type { AcademicActivity, Assessment, FlexibleAssessment } from '../../../shared/types';
import { assessmentGroupId, assessmentGroups } from '../../../shared/syllabusReview';
import { services } from '../../api';
import type { EditorProps } from './Editors';
import { FlexibleAssessmentFields } from './FlexibleAssessmentFields';
import { describeAssessmentContribution } from '../../../shared/gradingEngine';

type GroupEdit = {id?:string;title:string;weightPercent:number|null;ids:string[];mergeFromId?:string;flexible?:FlexibleAssessment;optional?:boolean};
type ComponentEdit = {id?:string;groupId:string;title:string;dueDate:string|null;weightPercent:number|null};

export function AssessmentGroups({s,save,dirty,courseId,editAssessment,grade,openWorkload}:{courseId:string;editAssessment:(row:Assessment)=>void;grade:(id:string)=>void;openWorkload?:(id:string)=>void}&EditorProps) {
  const [editing,setEditing]=useState<GroupEdit>();
  const [component,setComponent]=useState<ComponentEdit>();
  const [expanded,setExpanded]=useState<string>();
  const groups=assessmentGroups(s,courseId);
  const policy=s.courses.find(course=>course.id===courseId)?.details?.gradingPolicy;
  const leaves=[...s.assessments,...(s.academicActivities||[]).filter(row=>row.kind==='assessment'&&!row.aggregate)].filter(row=>row.courseId===courseId);
  const owner=(row:typeof leaves[number])=>assessmentGroupId(row,groups);
  const update=(draft:GroupEdit)=>{setEditing(draft);dirty(true,'group-draft');};
  const updateComponent=(draft:ComponentEdit)=>{setComponent(draft);dirty(true,'component-draft');};
  const closeGroup=()=>{setEditing(undefined);dirty(false,'group-draft');};
  const closeComponent=()=>{setComponent(undefined);dirty(false,'component-draft');};
  function open(group?:AcademicActivity) {
    setEditing(group?{id:group.id,title:group.title,weightPercent:group.weightPercent??null,ids:leaves.filter(row=>owner(row)===group.id).map(row=>row.id),flexible:group.flexible,optional:group.optionalAssessment}:{title:'',weightPercent:null,ids:[]});
  }
  return <section className="card"><div className="section-heading"><h3>Assessment groups</h3><button className="secondary" disabled={!!editing||!!component} onClick={()=>open()}>Add group</button></div>
    {editing&&<form id="group-draft" className="edit-form" onSubmit={async e=>{e.preventDefault();try{const {ids,...data}=editing;await save(()=>services.saveAssessmentGroup({...data,courseId,componentIds:ids}));closeGroup();}catch{}}}>
      <div className="form-grid">
        <label>Group title<input required maxLength={150} value={editing.title} onChange={e=>update({...editing,title:e.target.value})}/></label>
        <label>Total weight (%)<input type="number" min={0} max={100} step="any" value={editing.weightPercent??''} onChange={e=>update({...editing,weightPercent:e.target.value?Number(e.target.value):null})}/></label>
      </div>
      <fieldset><legend>Components in this group</legend>
        {leaves.map(row=><label key={row.id}><input type="checkbox" checked={editing.ids.includes(row.id)} onChange={e=>update({...editing,ids:e.target.checked?[...editing.ids,row.id]:editing.ids.filter(id=>id!==row.id)})}/>
          {row.title}{owner(row)&&owner(row)!==editing.id?' · from '+groups.find(group=>group.id===owner(row))?.title:''}</label>)}
      </fieldset>
      {editing.id&&groups.some(group=>group.id!==editing.id&&!group.flexible)&&<label>Merge another group into this one<select value={editing.mergeFromId||''} onChange={e=>update({...editing,mergeFromId:e.target.value||undefined})}>
        <option value="">No merge</option>{groups.filter(group=>group.id!==editing.id&&!group.flexible).map(group=><option value={group.id} key={group.id}>{group.title}</option>)}
      </select></label>}
      <label><input type="checkbox" checked={!!editing.optional} onChange={e=>update({...editing,optional:e.target.checked})}/>Optional participation</label>
      <label><input type="checkbox" checked={!!editing.flexible} onChange={e=>update({...editing,flexible:e.target.checked?{}:undefined})}/>Track flexible completions</label>
      {editing.flexible&&<FlexibleAssessmentFields value={editing.flexible} onChange={flexible=>update({...editing,flexible})}/>}
      <div className="form-actions"><button>Save group</button><button type="button" className="secondary" onClick={closeGroup}>Cancel</button></div>
    </form>}
    {component&&<form id="component-draft" className="edit-form" onSubmit={async e=>{
      e.preventDefault();
      const old=s.academicActivities?.find(row=>row.id===component.id);
      if(old?.dueDate&&old.dueDate!==component.dueDate&&!window.confirm('Change the saved component deadline?'))return;
      try{await save(()=>services.saveAcademicActivity({activity:{...old,...component,remainingCorrection:undefined,workload:undefined,estimatedStudyMinutes:undefined,...(old?.dueDate!==component.dueDate?{start:undefined,end:undefined}:{}),courseId,kind:'assessment',optional:true,confirmed:false}}));closeComponent();}catch{}
    }}>
      <h3>{component.id?'Edit component':'New component'} · {groups.find(group=>group.id===component.groupId)?.title}</h3>
      <div className="form-grid">
        <label>Title<input required maxLength={150} value={component.title} onChange={e=>updateComponent({...component,title:e.target.value})}/></label>
        <label>Deadline<WorkspaceDateField type="date" value={component.dueDate||''} onChange={e=>updateComponent({...component,dueDate:e.target.value||null})}/></label>
        <label>Weight (%)<input type="number" min={0} max={100} step="any" value={component.weightPercent??''} onChange={e=>updateComponent({...component,weightPercent:e.target.value?Number(e.target.value):null})}/></label>
      </div>
      <div className="form-actions"><button>Save component</button><button type="button" className="secondary" onClick={closeComponent}>Cancel</button></div>
    </form>}
    {groups.map(group=>{
      const items = leaves.filter(row=>owner(row)===group.id);
      const showing = expanded === group.id;
      return <article className="card" key={group.id}>
      <div className="section-heading"><div><h3>{group.title}</h3><p>{[
        group.weightPercent == null ? undefined : group.weightPercent + '% of course grade',
        group.flexible ? (group.completions?.length ?? 0) + (group.flexible.count ? ' of ' + group.flexible.count : '') + ' completed' : `${items.length} items`,
        group.optionalAssessment ? 'Optional' : undefined
      ].filter(Boolean).join(' · ')}</p></div>
        <button type="button" className="secondary" aria-expanded={showing} onClick={() => setExpanded(showing ? undefined : group.id)}>
          {showing ? 'Close' : group.flexible ? 'View requirement' : 'View items'}
        </button>
      </div>
      {showing && <div>
      {items.map(row=><div className="session assessment-component" key={row.id}>
        <div><strong>{row.title}</strong><p>{row.dueDate ? longDate(row.dueDate) : 'Deadline to be announced'} · {describeAssessmentContribution(row.title,row.weightPercent,policy,group.title,'optionalAssessment' in row ? row.optionalAssessment : undefined)}</p></div>
        <div className="form-actions">
          {'gradePercent' in row&&<GradeButton assessment={row} open={grade}/>}
          {openWorkload && (!('gradePercent' in row) ? !row.optionalAssessment : row.gradePercent===null) && <button type="button" className="text-button" disabled={!!editing||!!component} onClick={()=>openWorkload(row.id)}>Workload</button>}
          <button type="button" className={!row.dueDate ? 'secondary' : 'text-button'} disabled={!!editing||!!component} onClick={()=>{
            if('gradePercent' in row)editAssessment(row);
            else setComponent({id:row.id,groupId:group.id,title:row.title,dueDate:row.dueDate??null,weightPercent:row.weightPercent??null});
          }}>{!row.dueDate ? 'Set date' : 'Edit component'}</button>
        </div>
      </div>)}
      {group.flexible&&<CompletionList group={group} save={save} today={s.today} earliest={s.semester.start}/>}
      <div className="form-actions">
        <button type="button" className="text-button" disabled={!!editing||!!component} onClick={()=>setComponent({groupId:group.id,title:'',dueDate:null,weightPercent:null})}>Add component</button>
        <button type="button" className="text-button" disabled={!!editing||!!component} onClick={()=>open(group)}>Edit group</button>
      </div>
      </div>}
    </article>;})}
  </section>;
}

function CompletionList({group,save,today,earliest}:{group:AcademicActivity;save:EditorProps['save'];today:string;earliest:string}) {
  const [date,setDate]=useState(today);
  const rule=group.flexible!;
  const done=group.completions||[];
  return <div>
    <p>{done.length}{rule.count?' of '+rule.count:''} completed{rule.itemWeight!==undefined?' · '+rule.itemWeight+'% each':''}{rule.cadence?' · Weekly opportunities':''}</p>
    {(rule.opens||rule.closes)&&<p>Completion window {rule.opens ? longDate(rule.opens) : 'open start'} to {rule.closes ? longDate(rule.closes) : 'open end'}</p>}
    {rule.milestone&&<p>{done.filter(date=>date<rule.milestone!.before).length} of {rule.milestone.count} completed before {longDate(rule.milestone.before)}</p>}
    {rule.notes&&<p>{rule.notes}</p>}
    <form onSubmit={e=>{e.preventDefault();void save(()=>services.reportFlexibleAssessment({id:group.id,date,completed:true})).catch(()=>{});}}>
      <label>Completion date<WorkspaceDateField type="date" required min={rule.opens||earliest} max={rule.closes&&rule.closes<today?rule.closes:today} value={date} onChange={e=>setDate(e.target.value)}/></label>
      <button disabled={done.includes(date)}>Log completion</button>
    </form>
    {done.map(value=><div className="session" key={value}><time dateTime={value}>{longDate(value)}</time><button className="text-button" onClick={()=>void save(()=>services.reportFlexibleAssessment({id:group.id,date:value,completed:false})).catch(()=>{})}>Remove completion</button></div>)}
  </div>;
}
