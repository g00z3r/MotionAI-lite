import { dateRange, longDate, timeRange } from './workspaceDates';
import { WorkspaceDateField } from './WorkspaceDateField';
import { useEffect, useRef, useState } from 'react';
import { activityLabels, calendarWeekday, classKinds } from '../../../shared/academicCalendar';
import { timetableCodeKey, timetableMeetingKey, type TimetableExtraction, type TimetableMeeting, type TimetablePlan, type TimetableSelection } from '../../../shared/timetable';
import { callService, services } from '../../api';
import type { EditorProps } from './Editors';
import { clockLabel, clockMinute } from './workspaceDates';
import { positionCalendarBlocks } from './calendarLayout';
import { SyllabusSourcePage } from './SyllabusSourcePage';
import { TimetableFeed } from './CalendarIntegration';

const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const accept='image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp,.pdf,.ics';
const imageFile=(file:File) => /^image\/(png|jpeg|webp)$/.test(file.type)||/\.(png|jpe?g|webp)$/i.test(file.name);
const errorMessage=(error:unknown) => error instanceof Error ? error.message.replace(/^[A-Z_]+:\s*/, '') : 'Something went wrong. Try again.';
const asBase64=(file:File)=>new Promise<string>((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(String(reader.result).split(',')[1]);
  reader.onerror=()=>reject(new Error('This file could not be opened.'));
  reader.readAsDataURL(file);
});

export function TimetableImage({file,box}:{file:File;box?:NonNullable<TimetableMeeting['evidence']>['box']}) {
  const [url,setUrl]=useState('');
  useEffect(()=>{
    const local=URL.createObjectURL(file);setUrl(local);
    return ()=>URL.revokeObjectURL(local);
  },[file]);
  return <div className="timetable-image">
    {url && <img src={url} alt={box?'Source timetable with the selected class outlined':`Preview of ${file.name}`}/>}
    {url && box && <span className="timetable-outline" aria-hidden="true" style={{left:`${box.x*100}%`,top:`${box.y*100}%`,width:`${box.width*100}%`,height:`${box.height*100}%`}}/>}
  </div>;
}

function TimetableWeek({meetings,choose}:{meetings:TimetableMeeting[];choose:(id:string)=>void}) {
  const plotted=meetings.filter(row=>row.day && row.start && row.end && row.start<row.end);
  if (!plotted.length) return null;
  const first=Math.floor(Math.min(...plotted.map(row=>clockMinute(row.start!)))/60)*60;
  const last=Math.ceil(Math.max(...plotted.map(row=>clockMinute(row.end!)))/60)*60;
  const hourHeight=64, top=(minutes:number)=>(minutes-first)*hourHeight/60;
  return <div className="timetable-week-scroll" tabIndex={0} aria-label="Weekly timetable preview">
    <div className="timetable-week">
      <span/>{days.map(day=><strong key={day}>{day.slice(0,3)}</strong>)}
      <div className="timetable-axis" style={{height:top(last)}}>
        {Array.from({length:(last-first)/60},(_,i)=><span key={i} style={{top:i*hourHeight}}>{clockLabel(first+i*60)}</span>)}
      </div>
      {days.map((day,i)=><div key={day} className="timetable-day" style={{height:top(last)}}>
        {positionCalendarBlocks(plotted.filter(row=>row.day===i+1).map(row=>({row,start:clockMinute(row.start!),end:clockMinute(row.end!)})))
          .map(({row,start,end,lane,lanes})=><button key={row.id} type="button" className="timetable-block"
          data-included={row.include} data-review={row.issues.length>0 && !row.reviewed} onClick={()=>choose(row.id)}
          style={{top:top(start),height:Math.max(11,top(end)-top(start)-2),left:`calc(${100*lane/lanes}% + .12rem)`,right:`calc(${100*(lanes-lane-1)/lanes}% + .12rem)`}}
          aria-label={`${row.code||'Unknown course'}, ${day}, ${timeRange(row.start!, row.end!)}, ${activityLabels[row.kind]}`}>
          <strong>{row.code||'Unknown course'}</strong><small>{activityLabels[row.kind]} · {timeRange(row.start!, row.end!)}</small>
        </button>)}
      </div>)}
    </div>
  </div>;
}

export function TimetableImport({s,save,onDone,onBack}:{s:EditorProps['s'];save:EditorProps['save'];onDone:()=>void;onBack?:()=>void}) {
  const [files,setFiles]=useState<File[]>([]);
  const [reading,setReading]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [extractions,setExtractions]=useState<TimetableExtraction[]|null>(null);
  const [meetings,setMeetings]=useState<TimetableMeeting[]>([]);
  const [sources,setSources]=useState<Record<string,File>>({});
  const [selected,setSelected]=useState('');
  const [confirmedDates,setConfirmedDates]=useState(false);
  const [planning,setPlanning]=useState(false);
  const [plan,setPlan]=useState<{response:TimetablePlan;input:TimetableSelection}>();
  const upload=useRef<HTMLInputElement>(null);
  const photos=useRef<HTMLInputElement>(null);
  const replacement=useRef<number|undefined>(undefined);
  const detail=useRef<HTMLDivElement>(null);

  function addFiles(incoming:File[],replace?:number) {
    setError('');
    const usable=incoming.filter(file=>imageFile(file)||/\.(pdf|ics)$/i.test(file.name));
    const accepted=usable.filter(file=>file.size>0 && file.size<=8_000_000).map(file=>{
      if (/\.(png|jpe?g|webp|pdf|ics)$/i.test(file.name)) return file;
      return new File([file],`${file.name || 'Timetable screenshot'}.${file.type.split('/')[1]}`,{type:file.type,lastModified:file.lastModified});
    });
    if (accepted.length<incoming.length) setError('Choose a PNG, JPEG, WebP, PDF, or ICS file under 8 MB.');
    if (accepted.length) setFiles(previous=>{
      const next=[...previous];
      if (replace!==undefined) next.splice(replace,1,...accepted);
      else next.push(...accepted);
      return next.slice(0,12);
    });
    if (files.length+accepted.length-(replace===undefined?0:1)>12) setError('You can review up to 12 files in one import.');
  }

  useEffect(()=>{
    if (reading || extractions) return;
    function onPaste(event:ClipboardEvent) {
      if (event.defaultPrevented || event.target instanceof Element && event.target.closest('textarea, input:not([type=file]), [contenteditable]:not([contenteditable=false])')) return;
      const clipboard=event.clipboardData;
      if (!clipboard) return;
      const items=[...clipboard.items].flatMap(item=>item.kind==='file'&&item.type.startsWith('image/') ? [item.getAsFile()] : []).filter((file):file is File=>!!file);
      const images=items.length ? items : [...clipboard.files].filter(imageFile);
      if (images.length) { event.preventDefault(); addFiles(images); }
    }
    window.addEventListener('paste',onPaste);
    return ()=>window.removeEventListener('paste',onPaste);
  },[reading,extractions,files.length]);

  useEffect(()=>{
    if (!extractions) return;
    setPlan(undefined);setPlanning(true);
    const controller=new AbortController();
    const input={semesterId:s.semester.id,sourceRevision:s.revision,useSemesterDates:confirmedDates,meetings};
    const timer=window.setTimeout(()=>{
      void callService('previewTimetable',input,controller.signal).then(response=>{
        if (!controller.signal.aborted) {setPlan({response,input});setPlanning(false);}
      },failure=>{
        if (!controller.signal.aborted) {setError(errorMessage(failure));setPlanning(false);}
      });
    },160);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[extractions,meetings,confirmedDates,s.semester.id,s.revision]);

  async function interpret() {
    setReading(true);setError('');setConfirmedDates(false);
    const results:TimetableExtraction[]=[];
    const imageSources:Record<string,File>={};
    const combined=new Map<string,TimetableMeeting>();
    for (const file of files) {
      try {
        const extraction=await services.extractTimetable({filename:file.name,base64:await asBase64(file)});
        results.push(extraction);
        for (const row of extraction.meetings) {
          if (combined.has(row.id)) continue;
          combined.set(row.id,row);imageSources[row.id]=file;
        }
      } catch (failure) {results.push({meetings:[],warnings:[`${file.name} · ${errorMessage(failure)}`]});}
    }
    const rows:TimetableMeeting[]=[];
    for (const row of combined.values()) {
      if (row.include && rows.some(previous=>previous.include && timetableMeetingKey(previous)===timetableMeetingKey(row) &&
        previous.location?.toLowerCase()===row.location?.toLowerCase())) continue;
      if (rows.length>=300) break;
      rows.push(row);
    }
    if (combined.size>300) results.push({meetings:[],warnings:['Review up to 300 meetings at a time. Split larger imports into smaller groups of files.']});
    setMeetings(rows);setSources(imageSources);setExtractions(results);setReading(false);
  }

  function showRow(id:string) {
    setSelected(id);
    requestAnimationFrame(()=>detail.current?.focus());
  }
  function edit(id:string,patch:Partial<TimetableMeeting>) {
    setMeetings(previous=>previous.map(row=>row.id===id?{...row,...patch}:row));
    setError('');
  }
  function addMeeting() {
    const id=`manual:${crypto.randomUUID()}`;
    setMeetings(rows=>[...rows,{id,kind:'class',code:'',include:true,issues:[]}]);showRow(id);
  }
  async function apply() {
    if (!plan || plan.input.meetings!==meetings || plan.input.sourceRevision!==s.revision || plan.input.useSemesterDates!==confirmedDates) return;
    setSaving(true);setError('');
    try {
      await save(()=>services.confirmTimetable(plan.input),pending ? 'Timetable saved to your semester.' : 'Your timetable is already up to date.');
      onDone();
    } catch (failure) {setError(errorMessage(failure));}
    finally {setSaving(false);}
  }

  if (!extractions) return <section className="workspace-section timetable-import" aria-labelledby="timetable-upload">
    <h2 id="timetable-upload">Upload or paste your timetable</h2>
    <p>Take a screenshot of your university schedule and paste it here.</p>
    <div className="timetable-drop" onDragOver={event=>{if (event.dataTransfer.types.includes('Files')) event.preventDefault();}}
      onDrop={event=>{if (event.dataTransfer.files.length) {event.preventDefault();if (!reading) addFiles([...event.dataTransfer.files]);}}}>
      <input ref={upload} type="file" accept={accept} multiple hidden aria-label="Choose timetable files" onChange={event=>{
        addFiles([...event.currentTarget.files||[]],replacement.current);replacement.current=undefined;event.currentTarget.value='';
      }}/>
      <input ref={photos} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden aria-label="Choose timetable photos" onChange={event=>{
        addFiles([...event.currentTarget.files||[]]);event.currentTarget.value='';
      }}/>
      <div className="form-actions">
        <button className="secondary" type="button" disabled={reading} onClick={()=>{replacement.current=undefined;upload.current?.click();}}>Choose files</button>
        <button className="secondary timetable-photo-button" type="button" disabled={reading} onClick={()=>photos.current?.click()}>Choose photos</button>
      </div>
      <small>Paste with Ctrl+V or ⌘V, drop files here, or select photos, PDFs, and calendar files. You can add multiple files.</small>
    </div>
    <TimetableFeed disabled={reading} onRead={result=>{
      setError(''); setConfirmedDates(false); setSources({});
      setMeetings(result.meetings); setExtractions([result]);
    }}/>
    {files.length>0 && <ul className="timetable-files">{files.map((file,index)=><li key={`${file.name}:${index}:${file.lastModified}`}>
      {imageFile(file) && <TimetableImage file={file}/>}
      <strong>{file.name}</strong>
      <div className="form-actions"><button className="text-button" type="button" disabled={reading} aria-label={`Replace ${file.name}`} onClick={()=>{replacement.current=index;upload.current?.click();}}>Replace</button>
        <button className="text-button" type="button" disabled={reading} aria-label={`Remove ${file.name}`} onClick={()=>setFiles(previous=>previous.filter((_,i)=>i!==index))}>Remove</button></div>
    </li>)}</ul>}
    {error&&<p className="syllabus-issue" role="alert">{error}</p>}
    <div className="form-actions">
      <button type="button" disabled={!files.length||reading} onClick={()=>void interpret()}>{reading?'Reading timetable…':'Preview timetable'}</button>
      <button type="button" className="secondary" disabled={reading} onClick={()=>{setExtractions([]);setMeetings([]);addMeeting();}}>Enter meetings manually</button>
      {onBack&&<button type="button" className="text-button" disabled={reading} onClick={onBack}>Skip timetable</button>}
    </div>
  </section>;

  const current=meetings.find(row=>row.id===selected);
  const source=current&&sources[current.id];
  const action=current&&plan?.response.actions.find(item=>item.id===current.id);
  const weeks=[...new Set(extractions.flatMap(result=>result.displayedWeek?[result.displayedWeek]:[]))];
  const warnings=[...new Set(extractions.flatMap(result=>result.warnings))];
  const displayedDates=weeks.flatMap(week=>week.match(/\b[A-Za-z]{3,9}\s+\d{1,2}(?:,\s*\d{4})?/g)||[]);
  const semesterYears=new Set([s.semester.start.slice(0,4),s.semester.end.slice(0,4)]);
  const weekOutsideTerm=displayedDates.length>0 && displayedDates.every(label=>[...semesterYears].every(year=>{
    const date=Date.parse(label.includes(',')?`${label} UTC`:`${label} ${year} UTC`);
    return Number.isFinite(date)&&(date<Date.parse(s.semester.start)||date>Date.parse(s.semester.end));
  }));
  const usesTerm=meetings.some(row=>row.include && !row.recurrence?.end && (!/asynchronous/i.test(row.delivery||'') || !!row.start));
  const reviewCount=plan?.response.actions.filter(item=>item.status==='review').length||0;
  const pending=plan?.response.actions.filter(item=>item.status==='add'||item.status==='update').length||0;
  const canSave=!!plan && plan.input.meetings===meetings && plan.input.sourceRevision===s.revision && plan.input.useSemesterDates===confirmedDates &&
    !reviewCount && !plan.response.conflicts.length && meetings.some(row=>row.include);
  return <section className="workspace-section timetable-import" aria-labelledby="timetable-review">
    <div className="section-heading"><h2 id="timetable-review">Review your timetable</h2><button type="button" className="secondary" disabled={saving} onClick={()=>{setExtractions(null);setPlan(undefined);setSelected('');setError('');}}>Change files</button></div>
    {weeks.length>0&&<p>Week shown in the source · {weeks.join(', ')}</p>}
    {weekOutsideTerm&&<p className="syllabus-issue">The displayed week is outside the saved semester dates. Check that you selected the right timetable and semester.</p>}
    {warnings.map(warning=><p key={warning} className="syllabus-issue">{warning}</p>)}
    <TimetableWeek meetings={meetings} choose={showRow}/>
    {usesTerm&&<label className="inline-check timetable-confirm"><input type="checkbox" checked={confirmedDates} onChange={event=>setConfirmedDates(event.target.checked)}/>
      <span>Use the shown meeting pattern within {s.semester.label} ({dateRange(s.semester.start, s.semester.end)}). Check for alternating weeks and breaks outside the source.</span></label>}
    {!!plan?.response.savedBreaks.length&&<p>Saved breaks and cancellations · {plan.response.savedBreaks.map(item=>`${item.title} (${dateRange(item.startDate, item.endDate)})`).join(', ')}</p>}
    {!!plan?.response.courses.length&&<p>New courses · {plan.response.courses.join(', ')}</p>}
    {!!plan?.response.missing.length&&<p>Saved courses without a match in this import · {plan.response.missing.join(', ')}. Check for missing pages or courses with no meeting time.</p>}
    {plan?.response.conflicts.map(conflict=><p key={conflict} className="syllabus-issue" role="alert">{conflict} Edit or leave out an imported meeting before saving.</p>)}
    {meetings.length>0&&<ul className="timetable-meeting-list" aria-label="Imported meetings">{meetings.map(row=>{
      const result=plan?.response.actions.find(item=>item.id===row.id);
      return <li key={row.id}>
        <label><input type="checkbox" checked={row.include} disabled={saving} aria-label={`Include ${row.code||'unknown course'} ${row.day?days[row.day-1]:''} ${row.start||''}`} onChange={event=>edit(row.id,{include:event.target.checked})}/></label>
        <button className="text-button" type="button" aria-pressed={selected===row.id} onClick={()=>showRow(row.id)}>
          <strong>{row.code||'Unknown course'} · {activityLabels[row.kind]} {row.section}</strong>
          <small>{[row.day?days[row.day-1]:'Day unknown',row.start&&row.end?`${timeRange(row.start, row.end)}`:'',row.location].filter(Boolean).join(' · ')}</small>
        </button>
        <small>{row.issues.length&&!row.reviewed?'Check source':row.timing==='grid'?'Time from grid':result?.status==='keep'?result.message:result?.status==='review'?'Needs review':''}</small>
      </li>;
    })}</ul>}
    <button type="button" className="secondary" disabled={saving||meetings.length>=300} onClick={addMeeting}>Add missing meeting</button>

    {current&&<div ref={detail} tabIndex={-1} className="timetable-edit" aria-label="Edit timetable meeting">
      <div className="section-heading"><h3>Edit {current.code||'meeting'}</h3><button className="text-button" type="button" onClick={()=>setSelected('')}>Close</button></div>
      <div className="timetable-edit-columns">
        <div className="form-grid">
          <label>Saved course<select value={current.courseId||''} onChange={event=>{
            const course=s.courses.find(item=>item.id===event.target.value);
            edit(current.id,{courseId:course?.id,code:course?.code||current.code,replaceId:undefined,keepSeparate:undefined});
          }}><option value="">Match by course code</option>{s.courses.map(course=><option key={course.id} value={course.id}>{course.code} · {course.name}</option>)}</select></label>
          <label>Course code<input maxLength={30} disabled={!!current.courseId} value={current.code} onChange={event=>edit(current.id,{code:event.target.value,replaceId:undefined})}/></label>
          {!s.courses.some(course=>timetableCodeKey(course.code)===timetableCodeKey(current.code))&&<label>Course name<input maxLength={100} value={current.name||''} onChange={event=>edit(current.id,{name:event.target.value})}/></label>}
          <label>Meeting type<select value={current.kind} onChange={event=>edit(current.id,{kind:event.target.value as TimetableMeeting['kind'],replaceId:undefined})}>{classKinds.map(kind=><option key={kind} value={kind}>{activityLabels[kind]}</option>)}</select></label>
          <label>Section<input maxLength={80} value={current.section||''} onChange={event=>edit(current.id,{section:event.target.value,replaceId:undefined})}/></label>
          <label>Day<select value={current.day||''} onChange={event=>edit(current.id,{day:Number(event.target.value)||undefined,replaceId:undefined})}><option value="">Choose a day</option>{days.map((day,i)=><option key={day} value={i+1}>{day}</option>)}</select></label>
          <label>Start time<WorkspaceDateField type="time" value={current.start||''} onChange={event=>edit(current.id,{start:event.target.value||undefined})}/></label>
          <label>End time<WorkspaceDateField type="time" value={current.end||''} onChange={event=>edit(current.id,{end:event.target.value||undefined})}/></label>
          <label>Location<input maxLength={300} value={current.location||''} onChange={event=>edit(current.id,{location:event.target.value})}/></label>
          <label>Delivery<input maxLength={100} value={current.delivery||''} onChange={event=>edit(current.id,{delivery:event.target.value})}/></label>
          <label>First date<WorkspaceDateField type="date" min={s.semester.start} max={s.semester.end} value={current.recurrence?.start||s.semester.start} onChange={event=>{
            const start=event.target.value||s.semester.start;
            const once=!!current.recurrence && current.recurrence.start===current.recurrence.end;
            edit(current.id,{recurrence:{interval:1,...current.recurrence,start,...(once?{end:start}:{})},...(once?{day:calendarWeekday(start)}:{})});
          }}/></label>
          <label>Last date<WorkspaceDateField type="date" min={s.semester.start} max={s.semester.end} value={current.recurrence?.end||s.semester.end} onChange={event=>edit(current.id,{recurrence:{start:s.semester.start,interval:1,...current.recurrence,end:event.target.value||undefined}})}/></label>
          <label>Repeat<select value={current.recurrence && current.recurrence.start===current.recurrence.end ? 0 : current.recurrence?.interval||1} onChange={event=>{
            const interval=Number(event.target.value);
            const start=current.recurrence?.start||s.semester.start;
            const end=interval ? (current.recurrence?.end===start ? undefined : current.recurrence?.end) : start;
            edit(current.id,{recurrence:{...current.recurrence,start,end,interval:interval||1},...(!interval?{day:calendarWeekday(start)}:{})});
          }}><option value={0}>One date (use first date)</option>{Array.from({length:16},(_,i)=><option key={i+1} value={i+1}>{i===0?'Every week':`Every ${i+1} weeks`}</option>)}</select></label>
        </div>
        <div className="timetable-evidence">
          {current.issues.map(issue=><p className="syllabus-issue" key={issue}>{issue}</p>)}
          {source&&imageFile(source)&&<TimetableImage file={source} box={current.evidence?.box}/>}
          {source&&/\.pdf$/i.test(source.name)&&current.evidence&&<SyllabusSourcePage file={source} page={current.evidence.page} evidence={current.evidence}
            sourceLabel="timetable" relativeBox={current.evidence.locator?.includes('relative coordinates')}/>}
          {current.evidence&&<details open={!source||!imageFile(source)}><summary>Read source excerpt · page {current.evidence.page}</summary><pre>{current.evidence.text}</pre></details>}
          {current.issues.length>0&&<button className="secondary" type="button" onClick={()=>edit(current.id,{reviewed:true,include:true})}>Use reviewed details</button>}
          {action?.status==='review'&&<p className="syllabus-issue">{action.message}</p>}
          {action?.replaceId&&<button type="button" className="secondary" onClick={()=>edit(current.id,{replaceId:action.replaceId,keepSeparate:false})}>Update saved series</button>}
          {action?.status==='review'&&/saved meetings|choose what to keep/i.test(action.message)&&<button type="button" className="secondary" onClick={()=>edit(current.id,{replaceId:undefined,keepSeparate:true})}>Add as a separate meeting</button>}
          <button type="button" className="text-button" onClick={()=>{edit(current.id,{include:false});setSelected('');}}>Leave out of import</button>
        </div>
      </div>
    </div>}
    <div className="form-actions timetable-save">
      <button type="button" disabled={!canSave||saving||planning} onClick={()=>void apply()}>{saving?'Saving…':pending?`Save ${pending} ${pending===1?'change':'changes'}`:'Confirm timetable'}</button>
      {onBack&&<button type="button" className="text-button" disabled={saving} onClick={onBack}>Skip timetable</button>}
    </div>
    {error&&<p className="syllabus-issue" role="alert">{error}</p>}
  </section>;
}
