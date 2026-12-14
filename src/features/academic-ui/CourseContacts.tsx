import type { CourseContact, CourseDetails, SourceEvidence } from '../../../shared/types';

export function editableContacts(details?: CourseDetails): CourseContact[] {
  if (details?.people) return details.people;
  const names = details?.instructors || [];
  const contacts = (details?.contacts || []).flatMap(text => text.match(/[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/g) || []);
  return [
    ...names.map((name,i)=>({id:'legacy-name-'+i,name,role:'instructor' as const})),
    ...[...new Set(contacts)].map((email,i)=>({id:'legacy-email-'+i,email}))
  ].slice(0,30);
}

export function CourseContacts({people,onChange,onSource,onFocusSource}:{people:CourseContact[];onChange:(people:CourseContact[])=>void;onSource?:(source:SourceEvidence)=>void;onFocusSource?:(sources?:SourceEvidence[])=>void}) {
  const update = (id:string, patch:Partial<CourseContact>) => onChange(people.map(person=>person.id===id?{...person,...patch}:person));
  return <fieldset className="course-contacts"><legend>Course contacts</legend>
    {people.map(person=><details key={person.id} className="syllabus-row" open={!person.evidence?.length || undefined}
      onFocus={()=>onFocusSource?.(person.evidence)}>
      <summary>{person.name||person.email||'Unnamed contact'}{person.role==='instructor'?' · Instructor':person.role==='ta'?' · Teaching assistant':''}</summary>
      <div className="form-grid">
        <label>Name<input maxLength={150} value={person.name||''} onChange={e=>update(person.id,{name:e.target.value||undefined})}/></label>
        <label>Role<select value={person.role||''} onChange={e=>update(person.id,{role:(e.target.value||undefined) as CourseContact['role']})}>
          <option value="">Unknown</option><option value="instructor">Instructor</option><option value="ta">Teaching assistant</option><option value="other">Other</option>
        </select></label>
        <label className="syllabus-wide-field">Email<input type="email" maxLength={250} value={person.email||''} onChange={e=>update(person.id,{email:e.target.value||undefined})}/></label>
        <label>Office location<input maxLength={200} value={person.office||''} onChange={e=>update(person.id,{office:e.target.value||undefined})}/></label>
        <label className="syllabus-wide-field">Other contact information<input maxLength={500} value={person.other||''} onChange={e=>update(person.id,{other:e.target.value||undefined})}/></label>
      </div>
      {person.evidence?.map((source,i)=><blockquote key={i}>{onSource&&<button type="button" className="text-button" onClick={()=>onSource(source)}>{source.locator||'Page '+source.page}</button>}<p>{source.text}</p></blockquote>)}
      <button type="button" className="secondary" onClick={()=>onChange(people.filter(row=>row.id!==person.id))}>Remove contact</button>
    </details>)}
    <button type="button" className="secondary" disabled={people.length>=30} onClick={()=>onChange([...people,{id:crypto.randomUUID()}])}>Add contact</button>
  </fieldset>;
}
