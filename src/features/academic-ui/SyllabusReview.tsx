import { useEffect, useRef, useState } from 'react';
import type { DraftActivity, DraftAssessment, StudentContext, SyllabusDraft, SyllabusResult, SourceEvidence } from '../../../shared/types';
import { syllabusDifferences, activityDifferences, isDatedAssessment, reviewIssues, reviewedSemesterBounds, academicTitleKey } from '../../../shared/syllabusReview';
import { services } from '../../api';
import { CourseContacts, editableContacts } from './CourseContacts';
import { FlexibleAssessmentFields } from './FlexibleAssessmentFields';
import { academicOccurrences, activityLabels, isClassKind, seriesAt } from '../../../shared/academicCalendar';
import { instant, localParts } from '../../../shared/calendarTime';
import { SyllabusSourcePage } from './SyllabusSourcePage';
import { DocxSourcePreview } from './DocxSourcePreview';
import type { SetupProgress, SetupStep as ReviewSection } from './syllabusDraftStorage';
import { classWeekdays, RecurrenceFields } from './RecurrenceFields';

export function Evidence({evidence,onOpen}:{evidence?:SourceEvidence[];onOpen?:(e:SourceEvidence)=>void}){
 if(!evidence?.length)return null;
 return <details className="syllabus-evidence"><summary>{evidence.some(e=>e.locator)?'Source excerpts':'Source pages '+Array.from(new Set(evidence.map(e=>e.page))).join(', ')}</summary>
   {evidence.map((e,i)=><blockquote key={i}>{onOpen?<button type="button" className="text-button" onClick={()=>onOpen(e)}>{e.locator||'Open page '+e.page}</button>:<small>{e.locator||'Page '+e.page}</small>}<p>{e.text.replace(/\t/g,'  ')}</p></blockquote>)}
 </details>;
}
export function ActivityFields({value,onChange,lockKind=false,semester}:{value:DraftActivity;onChange:(a:DraftActivity)=>void;lockKind?:boolean;semester?:StudentContext['semester']}){
 const schedule=value.schedule;
 return <><div className="form-grid"><label className="syllabus-wide-field">Title<input required value={value.title} onChange={e=>onChange({...value,title:e.target.value})}/></label><label>Purpose<select disabled={lockKind} value={value.kind} onChange={e=>onChange({...value,kind:e.target.value as DraftActivity['kind'],optional:['officeHours','review','help','reading','preparation','assessment'].includes(e.target.value),confirmed:false})}>{Object.entries(activityLabels).map(([code,label])=><option key={code} value={code}>{label}</option>)}</select></label><label>Section<input value={value.section||''} onChange={e=>onChange({...value,section:e.target.value})}/></label><label>Location or link<input value={value.location||''} onChange={e=>onChange({...value,location:e.target.value})}/></label><label>Instructor / TA<input value={value.person||''} onChange={e=>onChange({...value,person:e.target.value})}/></label></div>
 {['assessment','reading','preparation'].includes(value.kind)&&<div className="form-grid"><label>Date (may remain unknown)<input type="date" value={value.dueDate||''} onChange={e=>onChange({...value,dueDate:e.target.value||null})}/></label>{value.kind==='assessment'&&<><label>Weight (%)<input type="number" min={0} max={100} step="any" value={value.weightPercent??''} onChange={e=>onChange({...value,weightPercent:e.target.value===''?null:Number(e.target.value)})}/></label><label><input type="checkbox" checked={value.optionalAssessment||false} onChange={e=>onChange({...value,optionalAssessment:e.target.checked})}/>Optional assessment</label><label><input type="checkbox" checked={value.informational||false} onChange={e=>onChange({...value,informational:e.target.checked})}/>Informational weight</label><label><input type="checkbox" checked={value.aggregate||false} onChange={e=>onChange({...value,aggregate:e.target.checked})}/>Aggregate grading component</label></>}</div>}
 <label><input type="checkbox" checked={value.optional} disabled={value.kind==='officeHours'} onChange={e=>onChange({...value,optional:e.target.checked,confirmed:false})}/>Optional opportunity (does not block availability)</label>
 <label><input type="checkbox" checked={value.appointmentOnly||false} onChange={e=>onChange({...value,appointmentOnly:e.target.checked})}/>Appointment required</label>
 <label><input type="checkbox" checked={!!schedule} onChange={e=>onChange({...value,schedule:e.target.checked?{startDate:semester?.start||'',endDate:semester?.end||'',weekdays:[],startTime:'',endTime:''}:undefined,confirmed:false})}/>Enter recurring class or activity times</label>
 {schedule&&<><RecurrenceFields schedule={schedule} onChange={schedule=>onChange({...value,schedule})}/>{!value.optional&&<label><input type="checkbox" checked={value.confirmed} onChange={e=>onChange({...value,confirmed:e.target.checked})}/>Add this class to my calendar</label>}</>}
 </>;
}
const stepNames: Record<ReviewSection, string> = {
 Course:'Course', Schedule:'Class schedule', Assessments:'Assessments', 'Check details':'Check details',
 Contacts:'Contacts', Notes:'Source notes', Confirm:'Review'
};
const evidenceKey = (entry:SourceEvidence) => [entry.page,entry.locator,entry.text].join('|');
function uniqueEvidence(entries:SourceEvidence[]) {
 return [...new Map(entries.map(entry=>[evidenceKey(entry),entry])).values()];
}
const qualityLabel = (row:DraftAssessment) => row.quality?.status === 'conflicting' || row.deadlineStatus === 'conflicting'
 ? 'Conflicting source details' : row.deadlineStatus === 'tentative' ? 'Tentative date'
 : row.quality?.status === 'uncertain' ? 'Needs a check'
 : !row.dueDate && !row.aggregate && !row.flexible ? 'Date missing'
 : row.weightPercent === null ? 'Weight missing' : row.quality?.status === 'confident' ? 'Found in syllabus' : '';
const hasTimes=(row:DraftActivity)=>!!(row.schedule?.weekdays.length&&row.schedule.startDate&&row.schedule.endDate&&row.schedule.startTime&&row.schedule.endTime);
const scheduleLabel=(row:DraftActivity)=>hasTimes(row)&&row.schedule?`${row.schedule.weekdays.map(day=>classWeekdays[day-1]).join(', ')} ${row.schedule.startTime}–${row.schedule.endTime}`:'Class or activity times missing';
const assessmentLabel=(row:DraftAssessment)=>[(row.aggregate?null:row.dueDate??({unannounced:'Date unannounced',ambiguous:'Date needs review',conflicting:'Conflicting dates'}[row.deadlineStatus as 'unannounced'|'ambiguous'|'conflicting']??'Date unknown')),row.deadlineStatus==='tentative'?'Tentative':null,row.weightPercent===null?'Weight unknown':`${row.weightPercent}%`,row.aggregate?'Group':row.informational?'Informational':null].filter(Boolean).join(' · ');
const selectedText=(field:HTMLTextAreaElement|null)=>field?.value.slice(field.selectionStart,field.selectionEnd).trim()||'';

export function SyllabusReview({s,preview,source,save,onSaved,refresh,savedProgress,onProgress,dirty=()=>{}}:{
 s:StudentContext;preview:SyllabusResult;source:{file:File;base64:string};save:import('./CommandCentre').Save;onSaved:(courseId:string,navigated:boolean)=>void;refresh?:()=>Promise<void>;savedProgress?:SetupProgress;onProgress?:(progress:SetupProgress)=>void;dirty?:(v:boolean)=>boolean|void
}){
 const isPdf=/\.pdf$/i.test(source.file.name);
 const docxPreview=preview.docxPreview;
 const originalView=isPdf?'pdf':docxPreview?'docx':'text';
 const [draft,setDraft]=useState(()=>structuredClone(savedProgress?.draft ?? preview.draft!));
 const [section,setSection]=useState<ReviewSection>(savedProgress?.section ?? 'Course');
 const [advanced,setAdvanced]=useState(savedProgress?.advanced ?? false),[checked,setChecked]=useState<number[]>(savedProgress?.checked ?? []);
 const [acceptedBounds,setAcceptedBounds]=useState<{start:string;end:string}|undefined>(savedProgress?.acceptedBounds);
 const [openedActivity,setOpenedActivity]=useState<number>();
 const [openedAssessment,setOpenedAssessment]=useState<number>();
 const [courseId,setCourseId]=useState(savedProgress?.courseId ?? s.courses.find(c=>academicTitleKey(c.code)===academicTitleKey(preview.draft?.courseCode||''))?.id ?? '');
 const [revision,setRevision]=useState(savedProgress?.revision ?? preview.sourceRevision ?? s.revision);
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const [sourceUrl,setSourceUrl]=useState(''),[sourcePage,setSourcePage]=useState(1);
 const [passage,setPassage]=useState<SourceEvidence>(),[sourceView,setSourceView]=useState<'pdf'|'docx'|'text'>(originalView);
 const [onlyReview,setOnlyReview]=useState(false),[mergeFrom,setMergeFrom]=useState(''),[mergeInto,setMergeInto]=useState('');
 const sourceText=useRef<HTMLTextAreaElement>(null);
 const sourcePanel=useRef<HTMLElement>(null);
 const reviewSteps=useRef<HTMLElement>(null);
 const heading=useRef<HTMLHeadingElement>(null);
 const focusNext=useRef(false);
 const [fieldEvidence,setFieldEvidence]=useState<SourceEvidence[]>();
 useEffect(()=>{
   onProgress?.({draft,section,advanced,checked,courseId,revision,acceptedBounds});
 },[draft,section,advanced,checked,courseId,revision,acceptedBounds]);
 useEffect(()=>{const url=URL.createObjectURL(source.file);setSourceUrl(url);return()=>URL.revokeObjectURL(url);},[source.file]);
 const update=(value:SyllabusDraft)=>setDraft(value);
 const setAssessment=(index:number,patch:Partial<DraftAssessment>)=>{
   const previous=draft.assessments[index];
   update({...draft,assessments:draft.assessments.map((row,i)=>i===index?{...row,...patch}:previous.aggregate&&patch.title!==undefined&&row.parentTitle===previous.title?{...row,parentTitle:patch.title||undefined}:row)});
 };
 const resolveCandidate=(index:number,patch:Partial<DraftAssessment>)=>{
   const row={...draft.assessments[index],...patch};
   setAssessment(index,{...patch,replace:false,quality:row.dateOptions?.length||row.weightOptions?.length?row.quality:{status:'uncertain',reasons:[]}});
 };
 const setActivity=(index:number,patch:Partial<DraftActivity>)=>update({...draft,activities:draft.activities?.map((row,i)=>i===index?{...row,...patch}:row)});
 const displayEvidence=(entry?:SourceEvidence)=>{
   setSourcePage(entry?.page ?? 1);setPassage(entry);setSourceView(originalView);
 };
 const focusEvidence=(items?:SourceEvidence[])=>{
   setFieldEvidence(items ?? []);
   displayEvidence(items?.[0]);
 };
 const chooseEvidence=(entry:SourceEvidence)=>{
   displayEvidence(entry);
   const panel=sourcePanel.current;
   const selection=window.getSelection();
   if(selection?.anchorNode&&panel?.contains(selection.anchorNode))selection.removeAllRanges();
   if(panel&&getComputedStyle(panel).position==='static')panel.scrollIntoView({block:'start'});
 };
 const localClock=(timestamp?:string)=>{
   if(!timestamp)return '';
   const minute=localParts(Date.parse(timestamp),s.profile.timezone).minutes;
   return `${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;
 };
 const editClock=(i:number,field:'start'|'end',value:string)=>{
   const date=draft.assessments[i].dueDate;
   try{
     const [hour,minute]=value.split(':').map(Number);
     setAssessment(i,{[field]:date&&value?new Date(instant(date,60*hour+minute,s.profile.timezone)).toISOString():undefined,replace:false});
     setNotice('');
   }catch{setNotice('This time does not exist on the selected date in your timezone.');}
 };
 const sourceExcerpt=()=>{
   const selection=window.getSelection();
   if(sourceView==='docx'&&selection?.rangeCount&&!selection.isCollapsed){
     const range=selection.getRangeAt(0);
     const document=sourcePanel.current?.querySelector('.docx-source-preview');
     if(document?.contains(range.startContainer)&&document.contains(range.endContainer)){
       const text=selection.toString().trim();
       const start=range.startContainer instanceof Element?range.startContainer:range.startContainer.parentElement;
       const anchor=start?.closest<HTMLElement>('tr[data-source-locator]')??start?.closest<HTMLElement>('[data-source-locator]');
       const locator=anchor?.dataset.sourceLocator;
       const evidence:SourceEvidence|undefined=locator?{page:1,text:text.slice(0,6000),locator,method:anchor?.tagName==='TR'?'table':'paragraph'}:undefined;
       if(text)return {text,evidence};
     }
   }
   return {text:selectedText(sourceText.current)||passage?.text||'',evidence:passage};
 };
 const returnToReview=()=>{
   if(sourcePanel.current&&getComputedStyle(sourcePanel.current).position==='static')reviewSteps.current?.scrollIntoView({block:'start'});
 };
 const addAssessment=(fromSource=false)=>{
   const excerpt=fromSource?sourceExcerpt():undefined;
   const title=excerpt?.text.replace(/\s+/g,' ').slice(0,150)||'';
   update({...draft,assessments:[...draft.assessments,{title,dueDate:null,weightPercent:null,evidence:excerpt?.evidence?[excerpt.evidence]:undefined}]});setOnlyReview(false);setSection('Assessments');
   if(fromSource)returnToReview();
 };
 const addNote=()=>{
   const {text:quote,evidence}=sourceExcerpt();
   if(!quote){setNotice('Select text in the source panel or open a source excerpt first.');returnToReview();return;}
   update({...draft,knowledge:[...(draft.knowledge||[]),{kind:'requirement',text:quote.slice(0,6000),evidence:evidence?[evidence]:[]}]});setNotice('');setSection('Notes');
   returnToReview();
 };
 const merge=()=>{
   if(!mergeFrom||!mergeInto||mergeFrom===mergeInto)return;
   const from=Number(mergeFrom),into=Number(mergeInto),a=draft.assessments[into],b=draft.assessments[from];
   const dateConflict=!!a.dueDate&&!!b.dueDate&&a.dueDate!==b.dueDate,weightConflict=a.weightPercent!==null&&b.weightPercent!==null&&a.weightPercent!==b.weightPercent;
   const dates=Array.from(new Set([...(a.dateOptions||[]),...(b.dateOptions||[]),...(a.dueDate?[a.dueDate]:[]),...(b.dueDate?[b.dueDate]:[])]));
   const weights=Array.from(new Set([...(a.weightOptions||[]),...(b.weightOptions||[]),...(a.weightPercent===null?[]:[a.weightPercent]),...(b.weightPercent===null?[]:[b.weightPercent])]));
   const row:DraftAssessment={...a,dueDate:dateConflict?null:a.dueDate??b.dueDate,weightPercent:weightConflict?null:a.weightPercent??b.weightPercent,
     include:true,replace:false,aggregate:a.aggregate||b.aggregate,informational:a.informational||b.informational,start:undefined,end:undefined,
     dateOptions:dates.slice(0,20),weightOptions:weights.slice(0,20),submission:a.submission||b.submission,evidence:[...(a.evidence||[]),...(b.evidence||[])].slice(0,30),
     quality:dateConflict||weightConflict?{status:'conflicting',reasons:['The merged rows had different values.']}:a.quality};
   if(row.aggregate){row.dueDate=null;row.start=undefined;row.end=undefined;row.parentTitle=undefined;row.flexible??=b.flexible;}
    update({...draft,assessments:draft.assessments.map((r,i)=>i===into?row:r.parentTitle===b.title?{...r,parentTitle:row.aggregate?a.title:undefined}:r).filter((_,i)=>i!==from)});setMergeFrom('');setMergeInto('');
 };
 const reviewDraft={...draft,activities:draft.activities?.map(row=>isClassKind(row.kind)&&!hasTimes(row)
   ?{...row,schedule:undefined,confirmed:false}:row)};
 const differences=syllabusDifferences(draft,s,courseId),activityDiffs=activityDifferences(draft,s,courseId);
 const offeredBounds=reviewedSemesterBounds(reviewDraft,s.semester);
 const extension=offeredBounds&&offeredBounds.start===acceptedBounds?.start&&offeredBounds.end===acceptedBounds.end?acceptedBounds:undefined;
 const reviewedSemester={...s.semester,...extension};
 const issues=reviewIssues(reviewDraft,{semester:reviewedSemester});
 const included=draft.assessments.filter(a=>a.include!==false);
 const activities=(reviewDraft.activities||[]).filter(a=>a.include!==false);
 const classes=activities.filter(row=>isClassKind(row.kind)&&!row.optional);
 const savedTimetable=s.academicActivities?.some(row=>{
   if(row.courseId!==courseId||!isClassKind(row.kind))return false;
   const series=seriesAt(row,s.today);
   return series.confirmed&&!series.optional&&!series.cancelled&&!!series.schedule;
 });
 const missingClassTimes=classes.some(row=>!row.schedule||!row.confirmed)||(!classes.length&&!savedTimetable);
 const calendar=()=>{
   try{return academicOccurrences({semester:reviewedSemester,profile:s.profile,academicActivities:activities.filter(a=>a.schedule&&a.confirmed&&!a.optional).map((a,i)=>({...a,id:`preview-${i}`,courseId:'preview'})),
     academicExceptions:draft.exceptions?.map((a,i)=>({...a,id:`exception-${i}`,courseId:'preview'}))},reviewedSemester.start,reviewedSemester.end);}
   catch{return [];}
 };
 const submit=async()=>{
   setBusy(true);setNotice('');
   try{
     let savedCourseId='';
     await save(async()=>{savedCourseId=(await services.confirmSyllabus({importKey:preview.importKey!,sourceRevision:revision,semesterId:preview.semesterId!,courseId:courseId||undefined,filename:source.file.name,pdfBase64:source.base64,extendSemester:extension,draft:{...draft,assessments:included,activities}})).courseId;},'Course imported.');
     onSaved(savedCourseId,Boolean(dirty(false)));
   }catch(error){const message=error instanceof Error?error.message:'Could not save review.';setNotice(message);if(message.startsWith('STALE_REVIEW'))await refresh?.().catch(()=>{});}
   finally{setBusy(false);}
 };
 const checks=draft.assessments.flatMap((row,i)=>row.include!==false&&!checked.includes(i)&&
   (row.quality?.status==='conflicting'||row.deadlineStatus==='tentative'||!row.aggregate&&!row.optional&&!row.dueDate&&row.deadlineStatus!=='unannounced')?[i]:[]);
 const checkIndex=checks[0], check=draft.assessments[checkIndex];
 const contacts=editableContacts(draft.details);
 const unresolvedContacts=contacts.filter(person=>person.email&&!person.name);
 const checkEvidence=check?.evidence?.[0];
 const classEvidence=uniqueEvidence(classes.flatMap(row=>row.evidence ?? []));
 const assessmentEvidence=uniqueEvidence(included.flatMap(row=>row.evidence ?? []));
 const identityEvidence=draft.details?.evidence ?? [];
 const contactEvidence=uniqueEvidence(contacts.flatMap(person=>person.evidence ?? []));
 const stageEvidence: Record<ReviewSection,SourceEvidence[]> = {
   Course:identityEvidence, Schedule:classEvidence, Assessments:assessmentEvidence, 'Check details':check?.evidence ?? [],
   Contacts:contactEvidence, Notes:uniqueEvidence((draft.knowledge ?? []).flatMap(fact=>fact.evidence)), Confirm:[]
 };
 const matchingIdentity=(value:string|null)=>identityEvidence.filter(entry=>value &&
   academicTitleKey(entry.text).includes(academicTitleKey(value)));
 const steps:ReviewSection[]=['Course',
   ...(classes.length || section === 'Schedule' ? ['Schedule' as const] : []),
   ...(included.length || section === 'Assessments' ? ['Assessments' as const] : []),
   ...(checks.length || checked.length || section === 'Check details' ? ['Check details' as const] : []),
   ...(contacts.length || section === 'Contacts' ? ['Contacts' as const] : []),
   ...(section === 'Notes' ? ['Notes' as const] : []), 'Confirm'];
 const stepIndex=steps.indexOf(section);
 const stepTo=(step:ReviewSection, showAdvanced=false)=>{
   focusNext.current=true;setNotice('');setFieldEvidence(undefined);setAdvanced(showAdvanced);setSection(step);
   if(section===step)heading.current?.focus();
 };
 const next=()=>stepTo(steps[stepIndex+1] ?? 'Confirm');
 const sourceOptions=fieldEvidence?.length ? fieldEvidence : stageEvidence[section];
 useEffect(()=>{
   setFieldEvidence(undefined);
   displayEvidence(stageEvidence[section][0]);
   if(focusNext.current){focusNext.current=false;heading.current?.focus();}
 },[section,section === 'Check details' ? checkIndex : undefined]);
 const eligibleClasses=classes.filter(hasTimes);
 const confirmTimes=(confirmed:boolean)=>update({...draft,activities:draft.activities?.map(row=>
   row.include!==false&&hasTimes(row)&&isClassKind(row.kind)&&!row.optional?{...row,confirmed}:row)});
 const showAdvanced=(tab:ReviewSection)=>stepTo(tab,true);
 const markChecked=()=>{setChecked([...checked,checkIndex]);setPassage(undefined);};
 const boundsControl=offeredBounds&&<div className="syllabus-issue">
   <p>The confirmed classes need semester dates from {offeredBounds.start} through {offeredBounds.end}. Your current semester runs {s.semester.start} through {s.semester.end}.</p>
   <label><input type="checkbox" checked={!!extension} onChange={event=>setAcceptedBounds(event.target.checked?offeredBounds:undefined)}/>Extend these semester dates when I import</label>
 </div>;
 return <div className="syllabus-workspace">
  <div className="section-heading syllabus-review-heading"><div><h2>Set up your course</h2><p>{source.file.name} · {s.semester.label}</p></div></div>
  <nav ref={reviewSteps} className="syllabus-steps" aria-label="Syllabus review sections">
   {steps.map((tab,index)=><button key={tab} type="button" className="setup-step" data-completed={index<stepIndex}
     aria-current={tab===section?'step':undefined} onClick={()=>stepTo(tab)}>{stepNames[tab]}</button>)}
   <button type="button" className="secondary syllabus-source-jump" onClick={()=>sourcePanel.current?.scrollIntoView({block:'start'})}>View source</button>
  </nav>
  <div className="syllabus-columns">
   <form id="syllabus-draft" className="edit-form syllabus-review" onSubmit={event=>{event.preventDefault();if(section==='Confirm')void submit();else next();}}>
    <div className="setup-stage-heading">
      <h3 ref={heading} tabIndex={-1}>{stepNames[section]}</h3>
      {advanced && section!=='Notes' && <button type="button" className="text-button" onClick={()=>stepTo(section)}>Quick review</button>}
    </div>
    {!advanced&&section==='Course'&&<>
     <h3>{draft.courseCode||'Course code needed'} {draft.courseName}</h3>
     {courseId&&<p>Update the existing course in {s.semester.label}.</p>}
     {!courseId&&<div className="form-grid">
      <label>Course name<input onFocus={()=>focusEvidence(matchingIdentity(preview.draft?.courseName ?? null))} maxLength={100} value={draft.courseName||''} onChange={event=>update({...draft,courseName:event.target.value})}/></label>
      <label>Course code<input onFocus={()=>focusEvidence(matchingIdentity(preview.draft?.courseCode ?? null))} maxLength={30} value={draft.courseCode||''} onChange={event=>update({...draft,courseCode:event.target.value})}/></label>
     </div>}
     {draft.warnings.map(message=><p className="syllabus-issue" key={message}>{message}</p>)}
     {draft.details?.gradingMode==='informational'&&<p>The syllabus gives grading rules that require a manual calculation. You can read the rules with the saved syllabus.</p>}
     <div className="form-actions"><button type="button" onClick={next}>Continue</button>
       <button type="button" className="text-button" onClick={()=>showAdvanced('Course')}>More course details</button></div>
    </>}
    {!advanced&&section==='Assessments'&&<>
     {included.length ? <ul className="setup-summary-list">{draft.assessments.map((row,i)=>row.include===false?null:<li key={i}>
       <button type="button" className="text-button setup-source-row" onFocus={()=>focusEvidence(row.evidence)}
         onClick={()=>{showAdvanced('Assessments');setOpenedAssessment(i);focusEvidence(row.evidence);}}>
         <strong>{row.title}</strong><small>{[assessmentLabel(row), qualityLabel(row)].filter(Boolean).join(' · ')}</small>
       </button></li>)}</ul> : <p>No assessments were found. Add details now or when they are available.</p>}
     <div className="form-actions"><button type="button" onClick={next}>Continue</button>
      <button type="button" className="text-button" onClick={()=>showAdvanced('Assessments')}>Edit assessments</button></div>
    </>}
    {!advanced&&section==='Check details'&&<>
     {check?<>
      <h3>{check.title}</h3>
      <p>{check.deadlineStatus==='tentative'?`The syllabus gives ${check.dueDate} as a tentative date.`:
        check.quality?.status==='conflicting'?'The syllabus gives different dates or weights. Pick the value you want to use, or leave it unknown.':'I found this assessment. Its deadline still needs a date.'}</p>
      {checkEvidence&&<>
       <blockquote>{checkEvidence.text.replace(/\t/g,'  ')}</blockquote>
       <button type="button" className="text-button" onClick={()=>chooseEvidence(checkEvidence)}>Show in the syllabus</button>
      </>}
      {check.dateOptions?.map(date=><button key={date} type="button" className="secondary" onClick={()=>resolveCandidate(checkIndex,{dateOptions:undefined,dueDate:date,deadlineStatus:'stated',start:undefined,end:undefined})}>Use {date}</button>)}
      {check.weightOptions?.map(weight=><button key={weight} type="button" className="secondary" onClick={()=>resolveCandidate(checkIndex,{weightOptions:undefined,weightPercent:weight})}>Use {weight}%</button>)}
      {!check.aggregate&&check.deadlineStatus!=='tentative'&&<label>Deadline<input onFocus={()=>focusEvidence(check.evidence)} type="date" value={check.dueDate||''} onChange={event=>resolveCandidate(checkIndex,{dueDate:event.target.value||null,deadlineStatus:event.target.value?'stated':'unknown',dateOptions:undefined,start:undefined,end:undefined})}/></label>}
      <div className="form-actions">
       {(check.dueDate||check.aggregate)&&check.quality?.status!=='conflicting'&&<button type="button" onClick={markChecked}>{check.deadlineStatus==='tentative'?'Keep tentative date':'Keep these details'}</button>}
       <button type="button" className="secondary" onClick={()=>{resolveCandidate(checkIndex,{...(check.dateOptions?.length||check.deadlineStatus==='tentative'||!check.dueDate?{dueDate:null,deadlineStatus:'unannounced',start:undefined,end:undefined,dateOptions:undefined}:{}),...(check.weightOptions?.length?{weightPercent:null,weightOptions:undefined}:{})});markChecked();}}>Leave unclear details unknown</button>
      </div>
     </>:<>
      <p>Details reviewed.</p>
      <button type="button" onClick={next}>Continue</button>
     </>}
    </>}
    {!advanced&&section==='Schedule'&&<>
     {classes.length ? <ul className="setup-summary-list">{reviewDraft.activities?.map((row,i)=>!classes.includes(row)?null:<li key={i}>
       <button type="button" className="text-button setup-source-row" onFocus={()=>focusEvidence(row.evidence)}
         onClick={()=>{showAdvanced('Schedule');setOpenedActivity(i);focusEvidence(row.evidence);}}>
         <strong>{row.title}</strong><small>{scheduleLabel(row)}{row.confirmed?' · Ready for calendar':''}</small>
       </button></li>)}</ul> : <p>Add class times here or later in Courses.</p>}
     {eligibleClasses.length>0&&<label><input type="checkbox" checked={eligibleClasses.every(row=>row.confirmed)}
       onChange={event=>confirmTimes(event.currentTarget.checked)}/>
       Add the listed class times to my calendar</label>}
     {boundsControl}
     <div className="form-actions"><button type="button" onClick={next}>Continue</button>
       <button type="button" className="text-button" onClick={()=>showAdvanced('Schedule')}>Edit times or choose sections</button></div>
    </>}
    {advanced&&section==='Course'&&<>
     {draft.warnings.map(message=><p className="syllabus-issue" key={message}>{message}</p>)}
     <label>Import into<select value={courseId} onChange={event=>{const course=s.courses.find(c=>c.id===event.target.value);setCourseId(event.target.value);if(course)update({...draft,courseName:course.name,courseCode:course.code});}}><option value="">New course</option>{s.courses.map(c=><option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
     <div className="form-grid">
      <label className="syllabus-wide-field">Course name<input onFocus={()=>focusEvidence(matchingIdentity(preview.draft?.courseName ?? null))} readOnly={!!courseId} maxLength={100} value={draft.courseName||''} onChange={event=>update({...draft,courseName:event.target.value})}/></label>
      <label>Course code<input onFocus={()=>focusEvidence(matchingIdentity(preview.draft?.courseCode ?? null))} readOnly={!!courseId} maxLength={30} value={draft.courseCode||''} onChange={event=>update({...draft,courseCode:event.target.value})}/></label>
      {(['term','section','delivery','location'] as const).map(field=><label key={field}>{{term:'Document term',section:'Course section',delivery:'Delivery',location:'Location'}[field]}<input value={draft.details?.[field]||''} maxLength={field==='section'?80:field==='term'?150:field==='delivery'?100:200} onChange={event=>update({...draft,details:{...draft.details,[field]:event.target.value}})}/></label>)}
      <label>Course grading<select value={draft.details?.gradingMode||''} onChange={event=>update({...draft,details:{...draft.details,gradingMode:(event.target.value||undefined) as NonNullable<SyllabusDraft['details']>['gradingMode']}})}><option value="">Unspecified</option><option value="weighted">Weighted percentage</option><option value="passFail">Pass/fail</option><option value="informational">Alternative or complex grading</option></select></label>
     </div>
     <Evidence evidence={draft.details?.evidence} onOpen={chooseEvidence}/>
     <button type="button" onClick={next}>Continue</button>
    </>}
    {section==='Contacts'&&<>
     {!!unresolvedContacts.length&&<p>Some email addresses have no name in the source. You can keep them as listed.</p>}
     <CourseContacts people={contacts} onFocusSource={focusEvidence} onSource={chooseEvidence}
       onChange={people=>update({...draft,details:{...draft.details,people}})}/>
     <button type="button" onClick={next}>Continue</button>
    </>}
    {advanced&&section==='Assessments'&&<>
     <div className="syllabus-actions"><button type="button" className="secondary" onClick={()=>addAssessment()}>Add assessment</button><button type="button" className="secondary" onClick={()=>{update({...draft,assessments:[...draft.assessments,{title:'New assessment group',dueDate:null,weightPercent:null,aggregate:true}]});setOnlyReview(false);}}>Add group</button>
      <label><input type="checkbox" checked={onlyReview} onChange={event=>setOnlyReview(event.target.checked)}/>Show items needing review</label></div>
     {draft.assessments.length>1&&<details><summary>Merge duplicate assessments</summary><div className="form-grid">
      <label>Keep<select value={mergeInto} onChange={event=>setMergeInto(event.target.value)}><option value="">Choose a row</option>{draft.assessments.map((a,i)=><option key={i} value={i}>{a.title||'Untitled'}</option>)}</select></label>
      <label>Merge from<select value={mergeFrom} onChange={event=>setMergeFrom(event.target.value)}><option value="">Choose a row</option>{draft.assessments.map((a,i)=><option key={i} value={i}>{a.title||'Untitled'}</option>)}</select></label>
     </div><button type="button" className="secondary" disabled={!mergeInto||!mergeFrom||mergeInto===mergeFrom} onClick={merge}>Merge rows</button></details>}
     {draft.assessments.flatMap((row,index)=>row.aggregate?
       [{row,index},...draft.assessments.flatMap((child,i)=>child.parentTitle===row.title?[{row:child,index:i}]:[])]:
       row.parentTitle&&draft.assessments.some(parent=>parent.aggregate&&parent.title===row.parentTitle)?[]:[{row,index}]).map(({row:a,index:i})=>{
      const diff=differences[i],review=!a.title||!a.aggregate&&!a.flexible&&!a.dueDate||a.weightPercent===null||a.quality?.status==='conflicting'||diff.status==='conflict'||diff.status==='ambiguous';
      if(onlyReview&&(!review||a.include===false))return null;
      const existing=s.assessments.filter(old=>old.courseId===courseId&&academicTitleKey(old.title)===academicTitleKey(a.title));
      return <details key={i} open={openedAssessment===i||undefined} className={'syllabus-row'+(a.parentTitle?' assessment-component':'')}
        onFocus={event=>{
          if (!(event.target instanceof HTMLElement)) return;
          const field=event.target.closest('label')?.textContent?.trim() ?? '';
          const evidence=a.evidence ?? [];
          const relevant=field.startsWith('Weight') ? evidence.filter(entry=>entry.method==='table'||entry.text.includes('%'))
            : field.startsWith('Deadline') ? evidence.filter(entry=>entry.text.match(/\d+[/-]\d+|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i))
            : evidence;
          focusEvidence(relevant.length ? relevant : evidence);
        }}>
       <summary><strong>{a.title||'New assessment'}</strong><span>{a.include===false?'Excluded':assessmentLabel(a)}</span></summary>
       <label><input type="checkbox" checked={a.include!==false} onChange={event=>setAssessment(i,{include:event.target.checked})}/>Include assessment</label>
       {a.include!==false&&<>
        {!a.aggregate&&<label>Assessment group<select value={a.parentTitle||''} onChange={e=>setAssessment(i,{parentTitle:e.target.value||undefined})}><option value="">Standalone assessment</option>{draft.assessments.filter(row=>row.aggregate&&row.include!==false).map((row,index)=><option key={index} value={row.title}>{row.title}</option>)}</select></label>}
        <div className="form-grid">
         <label className="syllabus-wide-field">Title<input maxLength={150} value={a.title} onChange={event=>setAssessment(i,{title:event.target.value})}/></label>
         {!a.aggregate&&         <label>Deadline<input type="date" value={a.dueDate||''} onChange={event=>resolveCandidate(i,{dueDate:event.target.value||null,deadlineStatus:event.target.value?'stated':'unknown',start:undefined,end:undefined,dateOptions:undefined})}/></label>}
         <label>Weight (%)<input type="number" min="0" max="100" step="any" value={a.weightPercent??''} onChange={event=>resolveCandidate(i,{weightPercent:event.target.value===''?null:Number(event.target.value),weightOptions:undefined})}/></label>
        </div>
        {!!a.dateOptions?.length&&<div className="syllabus-actions">{a.dateOptions.map(date=><button key={date} type="button" className="secondary" onClick={()=>resolveCandidate(i,{dateOptions:undefined,dueDate:date,deadlineStatus:'stated',start:undefined,end:undefined,replace:false})}>Use {date}</button>)}</div>}
        {!!a.weightOptions?.length&&<div className="syllabus-actions">{a.weightOptions.map(weight=><button key={weight} type="button" className="secondary" onClick={()=>resolveCandidate(i,{weightOptions:undefined,weightPercent:weight,replace:false})}>Use {weight}%</button>)}</div>}
         {a.quality?.status==='conflicting'&&<button type="button" className="secondary" onClick={()=>resolveCandidate(i,{...(a.dateOptions?.length?{dateOptions:undefined,dueDate:null,start:undefined,end:undefined}:{}),...(a.weightOptions?.length?{weightOptions:undefined,weightPercent:null}:{})})}>Leave unknown</button>}
         <label><input type="checkbox" checked={!!a.aggregate} onChange={event=>{const group=event.target.checked;update({...draft,assessments:draft.assessments.map((row,index)=>i===index?{...row,aggregate:group,flexible:undefined,...(group?{parentTitle:undefined,dueDate:null,start:undefined,end:undefined,dateOptions:undefined}:{})}:!group&&row.parentTitle===a.title?{...row,parentTitle:undefined}:row)});}}/>Assessment group</label>
         {a.aggregate&&<><label><input type="checkbox" checked={!!a.flexible} onChange={e=>setAssessment(i,{flexible:e.target.checked?{}:undefined})}/>Track flexible completions</label>
          {a.flexible&&<FlexibleAssessmentFields value={a.flexible} onChange={flexible=>setAssessment(i,{flexible})}/>}</>}
        <label><input type="checkbox" checked={!!a.optional} onChange={event=>setAssessment(i,{optional:event.target.checked})}/>Optional assessment</label>
        <label><input type="checkbox" checked={!!a.informational} onChange={event=>setAssessment(i,{informational:event.target.checked})}/>Informational weight</label>
        {a.dueDate&&<div className="form-grid">
         <label>Assessment starts<input type="time" value={localClock(a.start)} onChange={event=>editClock(i,'start',event.target.value)}/></label>
         <label>Assessment ends<input type="time" value={localClock(a.end)} onChange={event=>editClock(i,'end',event.target.value)}/></label>
        </div>}
        <label>Submission details<input maxLength={2000} value={a.submission||''} onChange={event=>setAssessment(i,{submission:event.target.value})}/></label>
        {a.quality?.reasons.map(reason=><p key={reason} className="quiet">{reason}</p>)}
        {existing.length>1&&<label>Existing assessment<select value={a.existingId||''} onChange={event=>setAssessment(i,{existingId:event.target.value||undefined,replace:false})}><option value="">Choose the assessment to update</option>{existing.map(row=><option key={row.id} value={row.id}>{row.dueDate} · {row.weightPercent}%</option>)}</select></label>}
        {diff.before&&<p>Saved {diff.before}. Reviewed {diff.after}.</p>}
        {(diff.status==='conflict'||diff.status==='ambiguous')&&<label><input type="checkbox" checked={!!a.replace} onChange={event=>setAssessment(i,{replace:event.target.checked,existingId:a.existingId||diff.existingId})}/>Replace the saved values shown above</label>}
        <Evidence evidence={a.evidence} onOpen={chooseEvidence}/>
         <button type="button" className="text-button" onClick={()=>update({...draft,assessments:draft.assessments.filter((_,index)=>index!==i).map(row=>row.parentTitle===a.title?{...row,parentTitle:undefined}:row)})}>{a.aggregate?'Remove group and keep components':'Remove row'}</button>
       </>}
      </details>;
     })}
     <button type="button" onClick={()=>setSection('Schedule')}>Review schedule</button>
    </>}
    {advanced&&section==='Schedule'&&<>
     <h3>Class timetable</h3>
     <p>Include your section and confirm its class times to reserve study capacity.</p>
     {missingClassTimes&&<p className="syllabus-issue">Class times are missing or unconfirmed. You can finish importing and add them later in the course timetable.</p>}
     <button type="button" className="secondary" onClick={()=>{
       const rows=draft.activities||[];
       update({...draft,activities:[...rows,{kind:'lecture',title:'New class',optional:false,confirmed:false,
         schedule:{startDate:s.semester.start,endDate:s.semester.end,weekdays:[],startTime:'',endTime:''}}]});
       setOpenedActivity(rows.length);
     }}>Add class</button>
      {classes.some(row=>row.schedule&&!row.confirmed)&&<button type="button" className="secondary" onClick={()=>confirmTimes(true)}>Confirm included class times</button>}
      {boundsControl}
     {(draft.activities||[]).map((a,i)=><details key={i} open={openedActivity===i||undefined} className="syllabus-row"
       onFocus={()=>focusEvidence(a.evidence)}>
      <summary><strong>{a.title}</strong><span>{a.include===false?'Section available':scheduleLabel(a)}</span></summary>
      <label><input type="checkbox" checked={a.include!==false} onChange={event=>setActivity(i,{include:event.target.checked,confirmed:false})}/>Include this activity or section</label>
      {a.include!==false&&<ActivityFields value={a} semester={s.semester} onChange={row=>setActivity(i,row)}/>}
       {a.include!==false&&a.kind==='officeHours'&&<label>Contact<select value={a.contactId||''} onChange={e=>setActivity(i,{contactId:e.target.value||undefined,person:editableContacts(draft.details).find(person=>person.id===e.target.value)?.name})}><option value="">Unresolved</option>{editableContacts(draft.details).filter(person=>person.name||person.email).map(person=><option key={person.id} value={person.id}>{person.name||person.email}</option>)}</select></label>}
      {a.quality?.reasons.map(reason=><p key={reason} className="quiet">{reason}</p>)}
      {activityDiffs[i]?.before&&<><p>Saved {activityDiffs[i].before}. Reviewed {scheduleLabel(a)}.</p><label><input type="checkbox" checked={!!a.replace} onChange={event=>setActivity(i,{replace:event.target.checked})}/>Approve the change for future occurrences</label></>}
      <Evidence evidence={a.evidence} onOpen={chooseEvidence}/>
     </details>)}
     <button type="button" className="secondary" onClick={()=>update({...draft,activities:[...(draft.activities||[]),{kind:'lecture',title:'New class',optional:false,confirmed:false}]})}>Add activity</button>
     <h3>Class cancellations and breaks</h3>
      {(draft.suggestedWeeks||[]).map(week=><div className="syllabus-issue" key={week.date}>
        The syllabus gives {week.date}. The suggested Sunday–Saturday teaching break is {week.startDate} through {week.endDate}.
        <button type="button" className="secondary" onClick={()=>update({...draft,suggestedWeeks:draft.suggestedWeeks?.filter(row=>row.date!==week.date),exceptions:draft.exceptions?.map(row=>row.startDate===week.date&&row.endDate===week.date?{...row,startDate:week.startDate,endDate:week.endDate,kind:'week'}:row)})}>Use suggested week</button>
        <button type="button" className="text-button" onClick={()=>update({...draft,suggestedWeeks:draft.suggestedWeeks?.filter(row=>row.date!==week.date)})}>Keep stated date</button>
      </div>)}
     {(draft.exceptions||[]).map((exception,i)=><details key={i} className="syllabus-row"><summary><strong>{exception.title}</strong><span>{exception.startDate} to {exception.endDate}</span></summary>
      <label>Title<input value={exception.title} onChange={event=>update({...draft,exceptions:draft.exceptions?.map((row,n)=>i===n?{...row,title:event.target.value}:row)})}/></label>
      <div className="form-grid">{(['startDate','endDate'] as const).map(field=><label key={field}>{field==='startDate'?'Start date':'End date'}<input type="date" value={exception[field]} onChange={event=>update({...draft,exceptions:draft.exceptions?.map((row,n)=>i===n?{...row,[field]:event.target.value}:row)})}/></label>)}</div>
      <Evidence evidence={exception.evidence} onOpen={chooseEvidence}/>
      <button type="button" className="secondary" onClick={()=>update({...draft,exceptions:draft.exceptions?.filter((_,n)=>i!==n)})}>Remove exception</button>
     </details>)}
     <button type="button" className="secondary" onClick={()=>update({...draft,exceptions:[...(draft.exceptions||[]),{title:'Teaching break',startDate:'',endDate:''}]})}>Add teaching exception</button>
     <button type="button" onClick={next}>Continue</button>
    </>}
    {advanced&&section==='Notes'&&<>
     <p>Grading conditions and other source notes will be saved with the document.</p>
     {(draft.knowledge||[]).map((fact,i)=><details key={i} className="syllabus-row"><summary><strong>{fact.kind}</strong><span>{fact.text.slice(0,100)}</span></summary>
      <label><input type="checkbox" checked={fact.include!==false} onChange={event=>update({...draft,knowledge:draft.knowledge?.map((f,n)=>i===n?{...f,include:event.target.checked}:f)})}/>Keep source note</label>
      <label>Note<textarea rows={3} maxLength={6000} value={fact.text} onChange={event=>update({...draft,knowledge:draft.knowledge?.map((f,n)=>i===n?{...f,text:event.target.value}:f)})}/></label>
      <Evidence evidence={fact.evidence} onOpen={chooseEvidence}/>
     </details>)}
     <button type="button" onClick={()=>stepTo('Confirm')}>Continue to review</button>
    </>}
    {section==='Confirm'&&<>
     <div className="form-actions setup-more">
      {!classes.length&&<button type="button" className="text-button" onClick={()=>showAdvanced('Schedule')}>Add class times</button>}
      {!included.length&&<button type="button" className="text-button" onClick={()=>showAdvanced('Assessments')}>Add an assessment</button>}
      {!contacts.length&&<button type="button" className="text-button" onClick={()=>stepTo('Contacts')}>Add a contact</button>}
      {!!draft.knowledge?.length&&<button type="button" className="text-button" onClick={()=>showAdvanced('Notes')}>Source notes and grading rules</button>}
     </div>
     {missingClassTimes&&<p className="syllabus-issue">Only confirmed class times will appear in Calendar. <button type="button" className="text-button" onClick={()=>setSection('Schedule')}>Review class times</button></p>}
     {boundsControl}
      <h3>{draft.courseCode||'Course code required'} {draft.courseName}</h3>
     <p>{courseId?'Update this course':'Add this course'} in {s.semester.label}.</p>
     <ul><li>{included.filter(row=>row.dueDate&&!row.aggregate&&!row.optional).length} calendar deadlines{included.some(row=>row.dueDate&&row.deadlineStatus==='tentative')?' including tentative dates':''}</li>
      <li>{activities.filter(row=>row.schedule&&row.confirmed&&!row.optional).length} confirmed class or activity schedules</li>
      {!!draft.exceptions?.length&&<li>{draft.exceptions.length} teaching breaks or cancellations</li>}</ul>
     <details><summary>Show deadlines and classes</summary><ul>
      {included.filter(row=>row.dueDate).map((row,i)=><li key={i}>{row.dueDate} · {row.title}{row.aggregate||row.optional?' · Source fact':isDatedAssessment(row)?'':' · Weight or grading needs review'}</li>)}
      {activities.filter(a=>a.schedule).map((row,i)=><li key={i}>{row.title} · {scheduleLabel(row)} · {row.optional?'Optional':row.confirmed?'Protected':'Unconfirmed'}</li>)}
      {!!calendar().length&&<li>{calendar().length} events across the semester</li>}
     </ul></details>
     {issues.map(issue=><p className={issue.blocking?'syllabus-issue':'quiet'} key={issue.message}>{issue.message}</p>)}
     {revision!==s.revision&&<p role="status">Your records changed. Review the differences before saving again. <button type="button" className="secondary" onClick={()=>setRevision(s.revision)}>Refresh review</button></p>}
     <button type="submit" data-confirm-import disabled={busy||revision!==s.revision||!draft.courseCode?.trim()||!draft.courseName?.trim()||issues.some(i=>i.blocking)}>{busy?'Saving…':'Confirm syllabus import'}</button>
    </>}
    {stepIndex>0&&<button type="button" className="text-button setup-back" onClick={()=>stepTo(steps[stepIndex-1])}>← Back</button>}
    {notice&&<p role="alert">{notice}</p>}
   </form>
   <aside ref={sourcePanel} className="syllabus-source" aria-label="Source document">
    <div className="setup-evidence-heading">
     <h3>Syllabus source</h3>
     {sourceOptions.length > 1 && <label>Relevant passage<select value={passage && sourceOptions.some(entry=>evidenceKey(entry)===evidenceKey(passage)) ? evidenceKey(passage) : ''}
       onChange={e=>displayEvidence(sourceOptions.find(entry=>evidenceKey(entry)===e.currentTarget.value))}>
       <option value="">Choose a passage</option>
       {sourceOptions.map((entry,index)=><option key={evidenceKey(entry)} value={evidenceKey(entry)}>
         {entry.locator || 'Page '+entry.page} · {entry.text.replace(/\s+/g,' ').slice(0,70) || 'Passage '+(index+1)}
       </option>)}
     </select></label>}
     {fieldEvidence?.length===0 && <p className="quiet">No source passage was linked to this field.</p>}
    </div>
    <div className="syllabus-actions">{originalView!=='text'&&<button type="button" aria-pressed={sourceView===originalView} className={sourceView===originalView?'':'secondary'} onClick={()=>setSourceView(originalView)}>{isPdf?'Original PDF':'Formatted document'}</button>}
     {originalView!=='text'&&<button type="button" aria-pressed={sourceView==='text'} className={sourceView==='text'?'':'secondary'} disabled={!preview.text} onClick={()=>setSourceView('text')}>Extracted text</button>}
     {sourceUrl&&<a href={sourceUrl+(isPdf?`#page=${sourcePage}`:'')} target="_blank" rel="noreferrer">{isPdf?'Open PDF':'Open original file'}</a>}
     <button type="button" className="text-button syllabus-review-jump" onClick={returnToReview}>Back to review</button>
    </div>
    {sourceView==='pdf'?<SyllabusSourcePage file={source.file} page={sourcePage} evidence={passage} onPage={page=>{setSourcePage(page);setPassage(undefined);}}/>:
     sourceView==='docx'&&docxPreview?<DocxSourcePreview blocks={docxPreview} locator={passage?.locator}/>:
     <textarea ref={sourceText} readOnly aria-label="Extracted syllabus text" value={preview.text} onSelect={()=>{if(passage)setPassage(undefined);}}/>}
    {passage&&<blockquote><strong>{passage.locator||'Page '+passage.page}</strong><p>{passage.text.replace(/\t/g,'  ')}</p></blockquote>}
    {advanced&&<div className="syllabus-actions"><button type="button" className="secondary" onMouseDown={event=>event.preventDefault()} onClick={()=>addAssessment(true)}>Add assessment from source</button>
     <button type="button" className="secondary" onMouseDown={event=>event.preventDefault()} onClick={addNote}>Save excerpt as note</button></div>}
   </aside>
  </div>
 </div>;
}
