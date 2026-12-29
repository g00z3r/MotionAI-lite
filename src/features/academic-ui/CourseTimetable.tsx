import { dateRange, timeRange } from './workspaceDates';
import { deliveryLabel } from '../../../shared/academicCalendar';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatApplicationMessage, formatLecturePublishing } from '../../../shared/presentationDates';
import type { AcademicActivity, ActivitySchedule, Course, StudentContext } from '../../../shared/types';
import { academicOccurrences, activityLabels, classKinds, isClassKind, seriesAt } from '../../../shared/academicCalendar';
import { services } from '../../api';
import type { EditorProps } from './Editors';
import { classWeekdays, RecurrenceFields } from './RecurrenceFields';
import { Evidence } from './SyllabusReview';

const formId='timetable-draft';
type ClassDraft=Pick<AcademicActivity,'id'|'location'|'title'|'section'|'delivery'> & {
  kind:typeof classKinds[number]; schedule:ActivitySchedule;
};
const editFrom=(s:StudentContext)=>s.today<s.semester.start?s.semester.start:s.today;
const classesFor=(s:StudentContext,courseId:string)=>
  (s.academicActivities||[]).filter(row=>row.courseId===courseId&&isClassKind(row.kind));

export function timetableNeedsTimes(s:StudentContext,courseId:string){
  const classes=classesFor(s,courseId).map(row=>seriesAt(row,editFrom(s))).filter(row=>!row.cancelled&&!row.optional);
  if (!classes.length && /\b(?:asynchronous|online)\b/i.test(s.courses.find(course=>course.id===courseId)?.details?.delivery||'')) return false;
  return !classes.length||classes.some(row=>!row.schedule||!row.confirmed);
}

export function CourseTimetable({s,course,save,dirty}:EditorProps & {course:Course}){
  const [draft,setDraft]=useState<ClassDraft|null>(null);
  const [baseline,setBaseline]=useState<ClassDraft|null>(null);
  const [cancelling,setCancelling]=useState('');
  const [cancelDate,setCancelDate]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const date=editFrom(s);
  const termEnded=date>s.semester.end;
  const rows=classesFor(s,course.id);
  const syllabus = s.syllabusImports?.filter(item => item.courseId === course.id && s.documents.some(doc => doc.id === item.documentId)).at(-1);
  const source = useQuery({
    queryKey: ['syllabus-delivery', s.semester.id, syllabus?.documentId],
    queryFn: () => services.inspectDocument({ id: syllabus!.documentId, includeDelivery: true }),
    enabled: !!syllabus && !course.details?.lectureRelease && (!course.details?.delivery || /online/i.test(course.details.delivery)),
    staleTime: 5 * 60_000
  });
  const mode = deliveryLabel(course.details?.delivery || source.data?.courseDelivery?.mode);
  const lectureRelease = course.details?.lectureRelease || source.data?.courseDelivery?.lectureRelease;
  const scheduled = rows.some(row => {
    const current = seriesAt(row, date);
    return !!current.schedule && current.confirmed && !current.optional && !current.cancelled;
  });
  const defaultSchedule={startDate:date,endDate:s.semester.end,weekdays:[],startTime:'',endTime:''};
  const cancellationDates=cancelling?academicOccurrences({...s,academicActivities:rows.filter(row=>row.id===cancelling)},date,s.semester.end)
    .filter(row=>row.confirmed&&!row.optional).map(row=>row.date):[];

  function begin(row:ClassDraft){
    setDraft(row);setBaseline(row);setNotice('');setCancelling('');
  }
  function change(row:ClassDraft){
    const values=(draft:ClassDraft|null)=>draft&&[draft.kind,draft.title.trim(),draft.location?.trim()||'',draft.section?.trim()||'',draft.delivery?.trim()||'',draft.schedule.startDate,
      draft.schedule.endDate,draft.schedule.startTime,draft.schedule.endTime,draft.schedule.intervalWeeks??1,[...draft.schedule.weekdays].sort()];
    setDraft(row);dirty(JSON.stringify(values(row))!==JSON.stringify(values(baseline)),formId);
  }
  function finishDraft(){
    setDraft(null);setBaseline(null);dirty(false,formId);
  }
  async function write(work:()=>Promise<unknown>,message:string){
    setBusy(true);setNotice('');
    try{
      await save(work);
      finishDraft();
      setCancelling('');
      setNotice(message);
    }catch(error){setNotice(error instanceof Error?error.message:'Could not update the timetable.');}
    finally{setBusy(false);}
  }
  function saveClass(row:ClassDraft){
    if(!row.schedule.weekdays.length){setNotice('Select at least one weekday.');return;}
    if(row.schedule.startDate>row.schedule.endDate||row.schedule.startTime>=row.schedule.endTime){
      setNotice('Check that the dates and times are in order.');return;
    }
    const {id,...values}=row;
    const fields={...values,location:values.location?.trim()||'',confirmed:true,optional:false};
    void write(()=>id
      ?services.editAcademicActivity({id,date,scope:'all',patch:{...fields,cancelled:false}})
      :services.saveAcademicActivity({activity:{...fields,courseId:course.id}}),
      'Class saved to the timetable.');
  }
  function cancelClass(id:string,scope:'one'|'all',onDate:string){
    void write(()=>services.editAcademicActivity({id,date:onDate,scope,patch:{cancelled:true}}),
      scope==='one'?'Class cancelled on '+onDate+'.':'Class removed from the remaining timetable.');
  }

  return <section className="card" id="course-timetable" aria-labelledby="timetable-heading">
    <div className="section-heading">
      <h3 id="timetable-heading">Class timetable</h3>
      <div className="syllabus-actions">
        <button disabled={!!draft||busy||termEnded} onClick={()=>begin({id:'',kind:'lecture',title:'Lecture',schedule:defaultSchedule})}>Add class</button>
      </div>
    </div>
    {mode && <p className="course-delivery">{mode}
      {!scheduled && (/asynchronous/i.test(mode) ? ' · No scheduled classes' : /online/i.test(mode) ? ' · No meeting times saved' : '')}
    </p>}
    {lectureRelease && <p className="course-delivery">{formatLecturePublishing(lectureRelease)}</p>}
    {timetableNeedsTimes(s,course.id)&&!(rows.length===0 && /asynchronous|online/i.test(mode))&&<p className="syllabus-issue">Class times are missing or unconfirmed. Add a class or complete an existing entry when you have the timetable.</p>}
    {notice&&<p role="status">{formatApplicationMessage(notice)}</p>}
    {draft&&<form id={formId} className="edit-form" onSubmit={event=>{event.preventDefault();saveClass(draft);}}>
      <h3>{draft.id?'Edit class series':'Add recurring class'}</h3>
      <p>Saved class times appear on the calendar and reserve study time.</p>
      {draft.id&&<p>Changes apply to remaining classes. Previous classes and individual cancellations are preserved.</p>}
      <fieldset disabled={busy}>
        <div className="form-grid">
          <label>Class type<select value={draft.kind} onChange={event=>{
            const kind=event.target.value as ClassDraft['kind'];
            change({...draft,kind,title:draft.title===activityLabels[draft.kind]?activityLabels[kind]:draft.title});
          }}>{classKinds.map(kind=><option key={kind} value={kind}>{activityLabels[kind]}</option>)}</select></label>
          <label>Class name<input required maxLength={150} value={draft.title}
            onChange={event=>change({...draft,title:event.target.value})}/></label>
          <label>Location or link (optional)<input maxLength={300} value={draft.location||''}
            onChange={event=>change({...draft,location:event.target.value})}/></label>
          <label>Section<input maxLength={80} value={draft.section||''} onChange={event=>change({...draft,section:event.target.value})}/></label>
          <label>Delivery<input maxLength={100} value={draft.delivery||''} onChange={event=>change({...draft,delivery:event.target.value})}/></label>
        </div>
        <RecurrenceFields semester={s.semester} schedule={draft.schedule} onChange={schedule=>change({...draft,schedule})}/>
        <div className="syllabus-actions">
          <button>Save class times</button>
          <button type="button" className="secondary" onClick={finishDraft}>Cancel edit</button>
        </div>
      </fieldset>
    </form>}
    {rows.map(row=>{
      const current=seriesAt(row,date);
      const schedule=current.schedule;
      return <article className="syllabus-row" key={row.id}>
        <strong>{current.title}{current.section?' · '+current.section:''}</strong>
        <p>{activityLabels[current.kind]} · {current.cancelled?'Removed from remaining timetable':!schedule?'Class times missing':current.optional?'Optional':current.confirmed?'Confirmed':'Times need confirmation'}</p>
        {schedule&&<p>{schedule.weekdays.map(day=>classWeekdays[day-1]).join(', ')} · {timeRange(schedule.startTime, schedule.endTime)}
          {' · '}{dateRange(schedule.startDate, schedule.endDate)}{schedule.intervalWeeks&&schedule.intervalWeeks>1?' · Every '+schedule.intervalWeeks+' weeks':''}
          {current.location?' · '+current.location:''}{current.delivery?' · '+current.delivery:''}</p>}
        <Evidence evidence={row.evidence}/>
        <div className="syllabus-actions">
          <button className="secondary" disabled={!!draft||busy||termEnded} onClick={()=>begin({
            id:row.id,kind:current.kind as ClassDraft['kind'],title:current.title,location:current.location,section:current.section,delivery:current.delivery,schedule:schedule||defaultSchedule
          })}>{current.cancelled?'Restore class':schedule?'Edit class':'Add missing times'}</button>
          {!current.cancelled&&<button className="text-button" disabled={!!draft||busy||termEnded}
            onClick={()=>{if(window.confirm('Remove remaining classes for '+current.title+'?'))cancelClass(row.id,'all',date);}}>Remove class</button>}
          {!current.cancelled&&schedule&&current.confirmed&&!current.optional&&<button className="text-button" disabled={!!draft||busy||termEnded}
            onClick={()=>{setCancelling(row.id);setCancelDate('');setNotice('');}}>Cancel one class</button>}
        </div>
        {cancelling===row.id&&<div className="edit-form">
          {cancellationDates.length?<label>Class date<select value={cancelDate} onChange={event=>setCancelDate(event.target.value)}>
            <option value="">Choose a date</option>{cancellationDates.map(day=><option key={day}>{day}</option>)}
          </select></label>:<p>No upcoming classes to cancel.</p>}
          <div className="syllabus-actions">
            <button disabled={busy||!cancellationDates.includes(cancelDate)} onClick={()=>cancelClass(row.id,'one',cancelDate)}>Cancel this occurrence</button>
            <button className="secondary" disabled={busy} onClick={()=>setCancelling('')}>Keep classes</button>
          </div>
        </div>}
      </article>;
    })}
  </section>;
}
