import { useEffect, useRef, useState } from 'react';
import type { StudentContext, StudyWorkload, SyllabusResult } from '../../../shared/types';
import { defaultStudyWorkload, sameStudyPreferences } from '../../../shared/studyWorkload';
import { services, callService } from '../../api';
import type { Save } from './CommandCentre';
import { SyllabusReview } from './SyllabusReview';
import { AvailabilityEditor } from './AvailabilityEditor';
import { availabilityClock } from '../../../shared/availabilityTime';
import { DocumentText } from './DocumentText';
export type EditorProps={s:StudentContext;save:Save;dirty:(value:boolean,owner?:string)=>boolean|void;isDirty?:boolean;openImport?:()=>void;refresh?:()=>Promise<void>};

const workloadProfiles = [{label:'Limited · 6 hours',minutes:360},{label:'Light · 10 hours',minutes:600},
 {label:'Balanced · 12 hours',minutes:720},{label:'Intensive · 20 hours',minutes:1200}];
const dayNames = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];

function WorkloadFields({workload,change}: {workload:StudyWorkload;change:(patch:Partial<StudyWorkload>)=>void}) {
 const [custom,setCustom]=useState(false);
 const selected=workloadProfiles.find(item=>item.minutes===workload.weeklyMinutes);
 return <>
  <fieldset>
   <legend>Study capacity</legend>
   <label>Weekly study limit<select value={custom ? 'custom' : selected?.minutes ?? 'custom'} onChange={e=>{
    setCustom(e.target.value==='custom');
    if(e.target.value!=='custom')change({weeklyMinutes:Number(e.target.value)});
   }}>
    {workloadProfiles.map(item=><option key={item.minutes} value={item.minutes}>{item.label}</option>)}
    <option value="custom">Custom</option>
   </select></label>
   {(custom || !selected) && <label>Weekly study limit (minutes)<input required type="number" min={0} max={2400}
    value={workload.weeklyMinutes} onChange={e=>change({weeklyMinutes:e.target.valueAsNumber})}/></label>}
   <p>The planner uses up to this amount of time when there’s work to do.</p>
  </fieldset>
  <details className="workspace-disclosure"><summary>Daily limits and protected time</summary>
   <label><input type="checkbox" checked={!!workload.preferWeekends} onChange={e=>change({preferWeekends:e.target.checked})}/>Prefer studying on weekends</label>
   <div className="form-grid">
    <label>Daily study limit (minutes)<input required type="number" min={0} max={360} value={workload.dailyMinutes}
      onChange={e=>change({dailyMinutes:e.target.valueAsNumber})}/></label>
    <label>Finish studying by<input type="time" value={workload.latestFinish==='24:00' ? '' : workload.latestFinish}
      onChange={e=>change({latestFinish:e.target.value || '24:00'})}/></label>
    <label>Shortest break (minutes)<input required type="number" min={5} max={30} value={workload.minimumBreak}
      onChange={e=>change({minimumBreak:e.target.valueAsNumber})}/></label>
   </div>
   {(['restDays','protectedEvenings'] as const).map(key=><fieldset key={key}>
    <legend>{key==='restDays' ? 'Full days off' : 'Evenings off (from 5 pm)'}</legend>
    <div className="form-grid">{dayNames.map((name,i)=><label key={name}>
     <input type="checkbox" checked={workload[key].includes(i+1)} onChange={e=>change({
      [key]:e.target.checked ? [...workload[key],i+1].sort((a,b)=>a-b) : workload[key].filter(day=>day!==i+1)
     })}/> {name}
    </label>)}</div>
   </fieldset>)}
  </details>
 </>;
}

export function Profile({s,save,dirty:markDirty}:EditorProps){
 const [profile,setProfile]=useState(s.profile);const [availability,setAvailability]=useState(s.availability);
 const previousSaved=useRef({profile:s.profile,availability:s.availability});
 const workload=profile.studyWorkload ?? defaultStudyWorkload;
 const changed=!sameStudyPreferences(profile,availability,s.profile,s.availability);
 useEffect(()=>{markDirty(changed,'availability-draft');},[changed]);
 useEffect(()=>{
  const saved=previousSaved.current;
  previousSaved.current={profile:s.profile,availability:s.availability};
  if(sameStudyPreferences(profile,availability,saved.profile,saved.availability)){
   setProfile(s.profile);
   setAvailability(s.availability);
  }
 },[s.profile,s.availability]);
 return <form id="availability-draft" className="edit-form" onSubmit={async e=>{e.preventDefault();try{await save(async()=>{const normalized=availability.map(window=>{
  const startTime=availabilityClock(window.startTime),endTime=availabilityClock(window.endTime,true);
  if(!startTime||!endTime||startTime>=endTime)throw new Error('Choose a From time earlier than the To time for each study window.');
  return {...window,startTime,endTime};
 }).sort((a,b)=>a.weekday-b.weekday||a.startTime.localeCompare(b.startTime));
 if(normalized.some((row,i)=>i>0&&normalized[i-1].weekday===row.weekday&&normalized[i-1].endTime>row.startTime))throw new Error('Study availability windows overlap. Adjust them before saving.');
 await services.saveStudyPreferences({profile:{name:profile.name,preferredSessionMinutes:profile.preferredSessionMinutes,studyPreference:profile.studyPreference,classGapStudy:profile.classGapStudy,studyWorkload:workload,workSchedule:profile.workSchedule},availability:normalized});
 });markDirty(false,'availability-draft');}catch{}}}>
  <WorkloadFields workload={workload} change={patch=>setProfile({...profile,studyWorkload:{...workload,...patch}})}/>
  <details className="workspace-disclosure"><summary>Profile and study preferences</summary><div className="form-grid">
   <label>Name<input required value={profile.name} onChange={e=>setProfile({...profile,name:e.target.value})}/></label>
   <label>Preferred maximum session length (minutes)<input required type="number" min="5" max="240" value={profile.preferredSessionMinutes} onChange={e=>setProfile({...profile,preferredSessionMinutes:Number(e.target.value)})}/></label>
   <label>Preferred study period<select value={profile.studyPreference} onChange={e=>setProfile({...profile,studyPreference:e.target.value as typeof profile.studyPreference})}><option>morning</option><option>afternoon</option><option>evening</option></select></label>
  </div></details>
  <AvailabilityEditor windows={availability} onChange={setAvailability} classGapStudy={profile.classGapStudy} onGapChange={classGapStudy=>setProfile({...profile,classGapStudy})}/>
  <details className="workspace-disclosure"><summary>Changing work schedule</summary>
   <label><input type="checkbox" checked={!!profile.workSchedule} onChange={e=>setProfile({...profile,workSchedule:e.target.checked?{}:null})}/>My shifts change from week to week or month to month</label>
   {profile.workSchedule&&<><p>Add confirmed shifts in Calendar. Study beyond the dates you know is tentative.</p>
    <div className="form-grid">
     <label>I know my shifts through<input type="date" value={profile.workSchedule.knownThrough||''} onChange={e=>setProfile({...profile,workSchedule:{...profile.workSchedule,knownThrough:e.target.value||undefined}})}/></label>
     <label>Remind me in Today on<input type="date" value={profile.workSchedule.reminderOn||''} onChange={e=>setProfile({...profile,workSchedule:{...profile.workSchedule,reminderOn:e.target.value||undefined}})}/></label>
    </div></>}
  </details>
  <button>Save preferences</button>
 </form>;
}
export function Documents({s,save,dirty:markDirty,forCourse}:EditorProps & {forCourse:string}){
 const dirty=(value:boolean)=>markDirty(value,'library-draft');
 const [readingId,setReadingId]=useState('');
 const [courseId,setCourseId]=useState(forCourse);const [title,setTitle]=useState('');const [file,setFile]=useState<File|null>(null);const [replaceId,setReplaceId]=useState<string|undefined>();const [drag,setDrag]=useState(false);
 function choose(f:File|undefined){if(f){setFile(f);if(!title)setTitle(f.name);dirty(true);}}
 const documents=s.documents.filter(d=>d.courseId===forCourse);
 return <><details className="workspace-disclosure" open={Boolean(replaceId)||undefined}><summary>Add or update a document</summary><form id="library-draft" className="edit-form" onChange={()=>dirty(true)} onSubmit={async e=>{e.preventDefault();const form=e.currentTarget;try{await save(async()=>{if(file&&file.size>10*1024*1024)throw new Error('Choose a file under 10 MB.');const base64=file?await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);}):undefined;await services.saveDocument({id:replaceId,courseId,title,filename:file?.name,base64});});dirty(false);form.reset();setFile(null);setTitle('');setReplaceId(undefined);setCourseId(forCourse);}catch{}}}><label>Document name<input required maxLength={150} value={title} onChange={e=>setTitle(e.target.value)}/></label>{replaceId&&<label>Course<select value={courseId} onChange={e=>setCourseId(e.target.value)}>{s.courses.map(c=><option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>}<label className={`dropzone ${drag?'dragging':''}`} onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);choose(e.dataTransfer.files[0]);}}><span className="upload-symbol">+</span><strong>{file?file.name:'Drop your document here'}</strong><span>{file?`${(file.size/1024).toFixed(1)} KB`:'or browse files · up to 10 MB'}</span><input aria-label="Choose course document" type="file" onChange={e=>choose(e.target.files?.[0])}/></label><button>{replaceId?'Save document changes':'Upload document'}</button></form></details><h3>Saved documents</h3>{readingId&&s.documents.some(d=>d.id===readingId)&&<DocumentText key={readingId} id={readingId} close={()=>setReadingId("")}/>}{!documents.length&&<p className="muted">No documents saved.</p>}{documents.map(d=><div className="session" key={d.id}><div><strong>{d.title}</strong><p>{s.courses.find(c=>c.id===d.courseId)?.code} · {d.filename} · {(d.size/1024).toFixed(1)} KB</p></div>{/\.(?:pdf|docx|txt)$/i.test(d.filename)&&<button type="button" className="text-button" onClick={()=>setReadingId(d.id)}>Browse source text</button>}<a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer">Download</a><button type="button" disabled={!!file||!!title} className="text-button" onClick={()=>{setReplaceId(d.id);setCourseId(d.courseId);setTitle(d.title);dirty(true);}}>Rename / replace</button><button type="button" className="text-button" onClick={()=>{if(window.confirm(`Remove ${d.title}? Assignments will remain.`))void save(()=>services.removeDocument({id:d.id})).catch(()=>{});}}>Remove</button></div>)}</>;
}

export function SetupUpload({s,save,dirty:markDirty,refresh,onImported}:EditorProps & {onImported:(id:string)=>void}){
 const dirty=(value:boolean)=>markDirty(value,'syllabus-draft');
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<SyllabusResult|null>(null),[source,setSource]=useState('');
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[useSemesterYear,setUseSemesterYear]=useState(false),[manual,setManual]=useState(false);
 if(preview&&file)return <section className="card"><SyllabusReview s={s} preview={preview} source={{file,base64:source}} save={save} refresh={refresh} dirty={dirty} onSaved={(id,navigated)=>{setPreview(null);setFile(null);setNotice('Course imported.');if(!navigated)onImported(id);}}/><button type="button" className="secondary" onClick={()=>{setPreview(null);dirty(false);}}>Discard review</button></section>;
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

  <p>Choose a PDF, DOCX or text file to review and import.</p>
  <p className="muted">Import into {s.semester.label}</p>
  <input aria-label="Choose syllabus file" type="file" accept=".pdf,.docx,.txt" disabled={busy} onChange={event=>setFile(event.target.files?.[0]||null)}/>
  <details><summary>Import options</summary><label><input type="checkbox" checked={useSemesterYear} disabled={busy||manual} onChange={event=>setUseSemesterYear(event.target.checked)}/>Use the semester year for incomplete dates</label>
  <label><input type="checkbox" checked={manual} disabled={busy} onChange={event=>setManual(event.target.checked)}/>Enter details from the source manually (including scanned PDFs)</label></details>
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
