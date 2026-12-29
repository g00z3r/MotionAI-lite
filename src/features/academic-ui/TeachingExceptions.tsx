import { WorkspaceDateField } from './WorkspaceDateField';
import { useState } from 'react';
import type { AcademicException } from '../../../shared/types';
import { services } from '../../api';
import type { EditorProps } from './Editors';

export function TeachingExceptions({s,save,dirty,courseId}:EditorProps & {courseId?:string}) {
  const [adding,setAdding]=useState(false);
  const close=()=>{setAdding(false);dirty(false,'teaching-exception-draft');};
  const breaks=(s.academicExceptions||[]).filter(row=>row.courseId===courseId);
  return <section className="card">
    <div className="section-heading"><h3>{courseId?'Course teaching breaks':'Semester teaching breaks'}</h3><button type="button" className="secondary" disabled={adding} onClick={()=>setAdding(true)}>Add a break</button></div>
    <p className="quiet">{courseId?'Suspends required classes for this course.':'Suspends required classes across this semester.'} Study availability and personal events stay on the calendar.</p>
    {adding&&<form id="teaching-exception-draft" className="edit-form" onChange={()=>dirty(true,'teaching-exception-draft')} onSubmit={async e=>{
      e.preventDefault();
      const form=new FormData(e.currentTarget);
      try {
        await save(()=>services.saveTeachingException({courseId,exception:{title:String(form.get('title')),startDate:String(form.get('start')),endDate:String(form.get('end')),kind:String(form.get('kind')) as NonNullable<AcademicException['kind']>}}));
        close();
      }catch{}
    }}>
      <div className="form-grid">
        <label>Name<input name="title" required maxLength={150} placeholder="Reading week"/></label>
        <label>Type<select name="kind"><option value="week">Reading week</option><option value="break">Teaching break</option><option value="cancellation">One-day cancellation</option></select></label>
        <label>First day<WorkspaceDateField name="start" type="date" required min={s.today} max={s.semester.end}/></label>
        <label>Last day<WorkspaceDateField name="end" type="date" required min={s.today} max={s.semester.end}/></label>
      </div>
      <div className="form-actions"><button>Save teaching break</button><button type="button" className="secondary" onClick={close}>Cancel</button></div>
    </form>}
    {breaks.map(row=><div key={row.id} className="session"><div><strong>{row.title}</strong><p>{row.startDate} through {row.endDate}</p></div>
      {row.startDate>=s.today&&<button className="text-button" onClick={()=>{if(window.confirm('Restore class occurrences during '+row.title+'?'))void save(()=>services.saveTeachingException({courseId,removeId:row.id})).catch(()=>{});}}>Remove break</button>}
    </div>)}
  </section>;
}
