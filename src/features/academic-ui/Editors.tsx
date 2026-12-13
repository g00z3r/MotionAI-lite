import { useEffect, useRef, useState } from 'react';
import type { StudentContext, Course, Assessment, SyllabusResult } from '../../../shared/types';
import { services, callService } from '../../api';
import { SyllabusReview } from './SyllabusReview';
import { AcademicActivities } from './AcademicActivities';
import { TeachingExceptions } from './TeachingExceptions';
import { AssessmentGroups } from './AssessmentGroups';
import { CourseContacts, editableContacts } from './CourseContacts';
import { assessmentGroupId, assessmentGroups } from '../../../shared/syllabusReview';
import { deliveryLabel } from '../../../shared/academicCalendar';
import { AvailabilityEditor } from './AvailabilityEditor';
import { availabilityClock } from '../../../shared/availabilityTime';
import { DocumentText } from './DocumentText';
import { CourseTimetable, timetableNeedsTimes } from './CourseTimetable';
export type EditorProps={s:StudentContext;save:(work:()=>Promise<unknown>)=>Promise<void>;dirty:(value:boolean,owner?:string)=>void;isDirty?:boolean;openImport?:()=>void;refresh?:()=>Promise<void>};
export function Courses({s,save,dirty,isDirty,openImport}:EditorProps){
 const [course,setCourse]=useState<Partial<Course>|null>(null);const [assessment,setAssessment]=useState<Partial<Assessment>|null>(null);
 const [adding,setAdding]=useState(false);
 const [selected,setSelected]=useState(s.courses[0]?.id||'');
 const [timetableId,setTimetableId]=useState('');
 const timetableCourse=s.courses.find(c=>c.id===timetableId);
 useEffect(()=>{
   if(timetableId)document.getElementById('course-timetable')?.scrollIntoView({block:'start'});
 },[timetableId]);
 const openCourse=(c:Partial<Course>)=>{setAssessment(null);setCourse(c);};
 return <><div className="section-heading"><h2>Courses & assignments</h2><button disabled={!!course||!!assessment||!!timetableCourse} onClick={()=>setAdding(true)}>+ Add course</button></div>
 {adding&&<div className="card"><h3>Add a course</h3><div className="syllabus-actions"><button onClick={()=>{setAdding(false);openImport?.();}}>Import a syllabus</button><button className="secondary" onClick={()=>{setAdding(false);openCourse({code:'',name:'',color:'#7a6cf0',difficulty:3,confidence:3,targetGrade:85});}}>Create manually</button><button className="text-button" onClick={()=>setAdding(false)}>Cancel</button></div></div>}
 {course&&<form id="course-draft" className="card edit-form" onChange={()=>dirty(true,'course-draft')} onSubmit={async e=>{e.preventDefault();try{await save(()=>services.saveCourse(course as Parameters<typeof services.saveCourse>[0]));dirty(false,'course-draft');setCourse(null);}catch{}}}><h2>{course.id?'Edit course':'New course'}</h2><div className="form-grid">{['code','name'].map(k=><label key={k}>{k==='code'?'Course code':'Course name'}<input required value={String(course[k as keyof Course]||'')} onChange={e=>setCourse({...course,[k]:e.target.value})}/></label>)}<label>Color<input type="color" value={course.color} onChange={e=>setCourse({...course,color:e.target.value})}/></label>{['difficulty','confidence','targetGrade'].map(k=><label key={k}>{{difficulty:'Difficulty',confidence:'Confidence',targetGrade:'Target grade (%)'}[k]}<input required type="number" min={k==='targetGrade'?0:1} max={k==='targetGrade'?100:5} value={Number(course[k as keyof Course])} onChange={e=>setCourse({...course,[k]:Number(e.target.value)})}/></label>)}</div><label>Course grading<select value={course.details?.gradingMode||'weighted'} onChange={event=>setCourse({...course,details:{...course.details,gradingMode:event.target.value as NonNullable<Course['details']>['gradingMode']}})}><option value="weighted">Weighted percentage</option><option value="passFail">Pass/fail</option><option value="informational">Alternative or complex grading</option></select></label><label>Delivery<input maxLength={100} value={course.details?.delivery||''} onChange={e=>setCourse({...course,details:{...course.details,delivery:e.target.value}})}/></label>
 <CourseContacts people={editableContacts(course.details)} onChange={people=>{setCourse({...course,details:{...course.details,people}});dirty(true,'course-draft');}}/>
 {!course.id&&<p>Class times can be added after saving with Edit timetable.</p>}
 <button>Save course</button><button type="button" className="secondary" onClick={()=>{dirty(false,'course-draft');setCourse(null);}}>Cancel</button></form>}
 <div className="courses">{s.courses.map(c=><article className="card course" key={c.id}><span style={{color:c.color}}>{c.code}</span><h3>{c.name}</h3>{c.details?.delivery&&<p>{deliveryLabel(c.details.delivery)}</p>}<>{c.details?.gradingMode==='passFail'?<p>Pass/fail course</p>:c.details?.gradingMode==='informational'?<p>Review the grading scheme in the course documents.</p>:<><div className="grade"><strong>{c.currentGrade}%</strong><span>Target {c.targetGrade}%</span></div><div className="bar"><i style={{width:`${c.currentGrade}%`,background:c.color}}/></div></>}</><p>Confidence {c.confidence}/5</p>{s.goals.find(g=>g.courseId===c.id)?.studyWeekdays&&<p>Study days: {s.goals.find(g=>g.courseId===c.id)!.studyWeekdays!.map(d=>['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][d-1]).join(', ')||'None'}</p>}<button className="text-button" disabled={!!course||!!assessment||!!timetableCourse} onClick={()=>openCourse(c)}>Edit course</button><button className="text-button" disabled={!!timetableCourse} onClick={()=>setSelected(c.id)}>Assignments</button>{timetableNeedsTimes(s,c.id)&&<p>Class times needed</p>}<button disabled={!!course||!!assessment||!!timetableCourse||isDirty} onClick={()=>{setAdding(false);setTimetableId(c.id);}}>Edit timetable</button></article>)}</div>
 {timetableCourse?<CourseTimetable key={timetableCourse.id} course={timetableCourse} s={s} save={save} dirty={dirty} close={()=>setTimetableId('')}/>:<>
 {!s.courses.length?<section className="card empty"><h2>Your semester starts here</h2><p>Add your first course, then assignments and documents.</p></section>:<section className="card" id="course-assignments"><div className="section-heading"><h2>Assignments</h2><select aria-label="Assignment course" disabled={!!assessment||!!course} value={selected||s.courses[0].id} onChange={e=>setSelected(e.target.value)}>{s.courses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><button disabled={!!course||!!assessment} onClick={()=>setAssessment({courseId:selected||s.courses[0].id,title:'',dueDate:s.today,weightPercent:10})}>+ Add assignment</button></div>
 {assessment&&<form id="assessment-draft" className="edit-form" onChange={()=>dirty(true,'assessment-draft')} onSubmit={async e=>{e.preventDefault();const prior=s.assessments.find(a=>a.id===assessment.id);if(prior&&prior.dueDate!==assessment.dueDate&&!window.confirm('Change the deadline from '+prior.dueDate+' to '+assessment.dueDate+'?'))return;try{await save(()=>services.saveAssessment(assessment as Parameters<typeof services.saveAssessment>[0]));dirty(false,'assessment-draft');setAssessment(null);}catch{}}}><label>Title<input required value={assessment.title} onChange={e=>setAssessment({...assessment,title:e.target.value})}/></label><label>Deadline<input required type="date" min={s.semester.start} max={s.semester.end} value={assessment.dueDate} onChange={e=>setAssessment({...assessment,dueDate:e.target.value})}/></label><label>Weight (%)<input required type="number" min="0" max="100" step="any" value={assessment.weightPercent} onChange={e=>setAssessment({...assessment,weightPercent:Number(e.target.value)})}/></label><button>Save assignment</button><button type="button" className="secondary" onClick={()=>{dirty(false,'assessment-draft');setAssessment(null);}}>Cancel</button></form>}
 {s.assessments.filter(a=>a.courseId===(selected||s.courses[0].id)&&!assessmentGroupId(a,assessmentGroups(s,a.courseId))).map(a=><div className="session" key={a.id}><div><strong>{a.title}</strong><p>{a.dueDate} · {a.weightPercent}%</p></div><button className="text-button" disabled={!!course||!!assessment} onClick={()=>setAssessment(a)}>Edit</button></div>)}</section>}{s.courses.length>0&&<AssessmentGroups key={selected||s.courses[0].id} s={s} save={save} dirty={dirty} courseId={selected||s.courses[0].id} editAssessment={row=>{setAssessment(row);document.getElementById('course-assignments')?.scrollIntoView({block:'start'});}}/>}{s.courses.length>0&&<TeachingExceptions key={'breaks-'+(selected||s.courses[0].id)} s={s} save={save} dirty={dirty} courseId={selected||s.courses[0].id}/>}<AcademicActivities s={s} save={save} dirty={dirty}/></>}</>;
}
export function Profile({s,save,dirty:markDirty,isDirty=false}:EditorProps){
 const dirty=(value:boolean)=>markDirty(value,'availability-draft');
 const [profile,setProfile]=useState(s.profile);const [availability,setAvailability]=useState(s.availability);
 useEffect(()=>{if(!isDirty){setProfile(s.profile);setAvailability(s.availability);}},[s.profile,s.availability,isDirty]);
 return <form id="availability-draft" className="edit-form" onChange={()=>dirty(true)} onSubmit={async e=>{e.preventDefault();try{await save(async()=>{const normalized=availability.map(window=>{
  const startTime=availabilityClock(window.startTime),endTime=availabilityClock(window.endTime,true);
  if(!startTime||!endTime||startTime>=endTime)throw new Error('Enter an ordered time range using HH:mm, four digits, or an AM/PM time.');
  return {...window,startTime,endTime};
 }).sort((a,b)=>a.weekday-b.weekday||a.startTime.localeCompare(b.startTime));
 if(normalized.some((row,i)=>i>0&&normalized[i-1].weekday===row.weekday&&normalized[i-1].endTime>row.startTime))throw new Error('Study availability windows overlap. Adjust them before saving.');
 await services.saveStudyPreferences({profile:{name:profile.name,preferredSessionMinutes:profile.preferredSessionMinutes,studyPreference:profile.studyPreference,classGapStudy:profile.classGapStudy},availability:normalized});});dirty(false);}catch{}}}><section className="card"><span className="eyebrow">YOUR ACADEMIC PROFILE</span><h2>Build a rhythm that works for you.</h2><div className="form-grid"><label>Name<input required value={profile.name} onChange={e=>setProfile({...profile,name:e.target.value})}/></label><label>Session minutes<input required type="number" min="5" max="240" value={profile.preferredSessionMinutes} onChange={e=>setProfile({...profile,preferredSessionMinutes:Number(e.target.value)})}/></label><label>Study preference<select value={profile.studyPreference} onChange={e=>setProfile({...profile,studyPreference:e.target.value as typeof profile.studyPreference})}><option>morning</option><option>afternoon</option><option>evening</option></select></label></div></section><AvailabilityEditor windows={availability} onChange={windows=>{setAvailability(windows);dirty(true);}} classGapStudy={profile.classGapStudy} onGapChange={classGapStudy=>{setProfile({...profile,classGapStudy});dirty(true);}}/><button>Save profile & availability</button></form>;
}
export function Documents({s,save,dirty:markDirty}:EditorProps){
 const dirty=(value:boolean)=>markDirty(value,'library-draft');
 const [readingId,setReadingId]=useState('');
 const [courseId,setCourseId]=useState(s.courses[0]?.id||'');const [title,setTitle]=useState('');const [file,setFile]=useState<File|null>(null);const [replaceId,setReplaceId]=useState<string|undefined>();const [drag,setDrag]=useState(false);
 function choose(f:File|undefined){if(f){setFile(f);if(!title)setTitle(f.name);dirty(true);}}
 return <><section className="card"><span className="eyebrow">COURSE LIBRARY</span><h2>Everything you need, in one place.</h2><p>Store syllabi, assignments and reference documents. Open a saved syllabus to browse its source text.</p>{!s.courses.length?<p>Add a course first in Courses.</p>:<form id="library-draft" className="edit-form" onChange={()=>dirty(true)} onSubmit={async e=>{e.preventDefault();try{await save(async()=>{if(file&&file.size>10*1024*1024)throw new Error('Choose a file under 10 MB.');const base64=file?await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);}):undefined;await services.saveDocument({id:replaceId,courseId,title,filename:file?.name,base64});});dirty(false);setFile(null);setTitle('');setReplaceId(undefined);}catch{}}}><div className="form-grid"><label>Course<select value={courseId} onChange={e=>setCourseId(e.target.value)}>{s.courses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Document label<input required value={title} onChange={e=>setTitle(e.target.value)}/></label></div><label className={`dropzone ${drag?'dragging':''}`} onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);choose(e.dataTransfer.files[0]);}}><span className="upload-symbol">+</span><strong>{file?file.name:'Drop your document here'}</strong><span>{file?`${(file.size/1024).toFixed(1)} KB`:'or browse files · up to 10 MB'}</span><input aria-label="Choose course document" type="file" onChange={e=>choose(e.target.files?.[0])}/></label><button>{replaceId?'Save document changes':'Upload document'}</button></form>}</section><section className="card"><h2>Saved documents</h2>{readingId&&s.documents.some(d=>d.id===readingId)&&<DocumentText key={readingId} id={readingId} close={()=>setReadingId("")}/>}{!s.documents.length&&<p className="muted">Your course library is ready for its first document.</p>}{s.documents.map(d=><div className="session" key={d.id}><div><strong>{d.title}</strong><p>{s.courses.find(c=>c.id===d.courseId)?.code} · {d.filename} · {(d.size/1024).toFixed(1)} KB</p></div>{/\.(?:pdf|docx|txt)$/i.test(d.filename)&&<button type="button" className="text-button" onClick={()=>setReadingId(d.id)}>Browse source text</button>}<a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer">Download</a><button type="button" disabled={!!file||!!title} className="text-button" onClick={()=>{setReplaceId(d.id);setCourseId(d.courseId);setTitle(d.title);dirty(true);}}>Rename / replace</button><button type="button" className="text-button" onClick={()=>{if(window.confirm(`Remove ${d.title}? Assignments will remain.`))void save(()=>services.removeDocument({id:d.id})).catch(()=>{});}}>Remove</button></div>)}</section></>;
}

export function SetupUpload({s,save,dirty:markDirty,refresh}:EditorProps){
 const dirty=(value:boolean)=>markDirty(value,'syllabus-draft');
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<SyllabusResult|null>(null),[source,setSource]=useState('');
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[useSemesterYear,setUseSemesterYear]=useState(false),[manual,setManual]=useState(false);
 if(preview&&file)return <section className="card"><SyllabusReview s={s} preview={preview} source={{file,base64:source}} save={save} refresh={refresh} dirty={dirty} onSaved={()=>{setPreview(null);setFile(null);setNotice('Reviewed course and syllabus saved.');}}/><button type="button" className="secondary" onClick={()=>{setPreview(null);dirty(false);}}>Discard review</button></section>;
 const read=async()=>{
   if(!file)return;
   const cancellation=new AbortController();
   request.current=cancellation;setBusy(true);setNotice('');
   try{
     if(file.size>10*1024*1024)throw new Error('Choose a file under 10 MB.');
     const base64=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});
     const result=await callService('importSyllabus',{filename:file.name,pdfBase64:base64,useSemesterYear,manual},cancellation.signal);
     if(cancellation.signal.aborted)return;
     setSource(base64);setPreview(result);dirty(true);
   }catch(error){setNotice(cancellation.signal.aborted?'Reading stopped.':error instanceof Error?error.message:'Could not read the syllabus.');}
   finally{request.current=null;setBusy(false);}
 };
 return <form className="card edit-form" onSubmit={event=>{event.preventDefault();void read();}}>
  <h2>Import a syllabus</h2>
  <p>Upload a PDF, DOCX or UTF-8 text file and review course details, deadlines, grading and class times before saving.</p>
  <p><strong>{s.semester.label}</strong> · {s.semester.start} to {s.semester.end}</p>
  <input aria-label="Choose syllabus file" type="file" accept=".pdf,.docx,.txt" disabled={busy} onChange={event=>setFile(event.target.files?.[0]||null)}/>
  <label><input type="checkbox" checked={useSemesterYear} disabled={busy||manual} onChange={event=>setUseSemesterYear(event.target.checked)}/>Use this semester to resolve dates with a missing year</label>
  <label><input type="checkbox" checked={manual} disabled={busy} onChange={event=>setManual(event.target.checked)}/>Enter records manually from your source, including scanned PDFs</label>
  {busy&&<button type="button" className="secondary" onClick={()=>request.current?.abort()}>Stop reading</button>}
  {notice&&<p role="status">{notice}</p>}
  <button disabled={busy||!file}>{busy?'Reading syllabus…':'Open syllabus review'}</button>
 </form>;
}

export function SemesterDetails({s,save}:EditorProps) {
  return <details className="card"><summary>Edit semester details</summary>
    <form key={JSON.stringify(s.semester)} onSubmit={async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const input = { label: String(form.get('label')), start: String(form.get('start')), end: String(form.get('end')) };
      if ((input.start !== s.semester.start || input.end !== s.semester.end) &&
        !window.confirm('Change semester dates to ' + input.start + ' through ' + input.end + '? Existing academic records must stay within the semester.')) return;
      try { await save(() => services.updateSemester(input)); } catch {}
    }}>
      <label>Semester label<input name="label" maxLength={80} defaultValue={s.semester.label} required/></label>
      <label>First day<input name="start" type="date" defaultValue={s.semester.start} required/></label>
      <label>Last day<input name="end" type="date" defaultValue={s.semester.end} required/></label>
      <button>Save semester details</button>
    </form>
  </details>;
}
