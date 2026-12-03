import type { ApplicationServices } from '../../../../shared/services';
import type { AcademicActivity, DraftAssessment, StudentContext } from '../../../../shared/types';
import { academicOccurrences, activityAt, calendarDay } from '../../../../shared/academicCalendar';
import { academicTitleKey, syllabusDifferences } from '../../../../shared/syllabusReview';
import { opportunityAvailability } from '../../academic/activities';
import { syllabusClock, syllabusWeekdays } from '../../academic/syllabusInterpreter';
import { findMentionedCourse } from './entities';
import { recordMatches, type Meaning } from './language';
import { say } from './responses';
import { runServiceAction } from './serviceActions';
import type { AssistantResponse, SessionState } from './state';

const yes=/^(?:yes|yeah|yep|sure|okay|ok|i'?ll go|yeah[, ]+i'?ll go|add that|add that review session to my calendar)[.! ]*$/i;
const label=(a:{title:string;dueDate?:string|null;weightPercent?:number|null})=>`${a.title}: ${a.dueDate||'date unannounced'} · ${a.weightPercent??'unknown'}%`;
export function importSummary(session:SessionState):AssistantResponse {
 const review=session.syllabusReview!,draft=review.preview.draft!;
 const attention=[...draft.assessments,...(draft.activities||[])].filter(a=>a.quality?.status!=='confident').length;
 return say(`I found ${draft.assessments.length} assessments or grading components, ${(draft.activities||[]).filter(a=>!a.optional).length} class entries and ${(draft.activities||[]).filter(a=>a.optional).length} optional opportunities or preparation entries. ${attention} entries need review. Use the structured review to correct facts, select sections and confirm; you can also tell me a correction. Nothing has been added to your academic records.`,{tool:'importSyllabus',data:{preview:review.preview}});
}
function resolveActivities(items:AcademicActivity[],text:string){
 const kind=/office hours|professor|help/i.test(text)?'officeHours':/tutorial/i.test(text)?'tutorial':/\blab|practical/i.test(text)?'lab':/lecture|classes/i.test(text)?'lecture':/review/i.test(text)?'review':null;
 const filtered=kind?items.filter(a=>a.kind===kind):items;
 const exact=recordMatches(text,filtered,a=>[a.title]);return exact.length?exact:filtered;
}
export function suggestOpportunities(ctx:StudentContext,session:SessionState,courseId?:string):AssistantResponse{
 const course=ctx.courses.find(c=>c.id===courseId),items=(ctx.academicActivities||[]).filter(a=>!course||a.courseId===course.id);
 if(!course&&ctx.courses.length>1)return say(`Which course do you want help with? ${ctx.courses.map(c=>c.name).join(', ')}.`);
 const opportunities=academicOccurrences(ctx,ctx.today,calendarDay(ctx.today,21)).filter(a=>(!course||a.courseId===course.id)&&a.optional&&['officeHours','help','review'].includes(a.kind));
 const available=opportunities.filter(o=>!ctx.academicActivities?.find(a=>a.id===o.activityId)?.appointmentOnly&&!opportunityAvailability(ctx,o));
 const first=available[0];
 if(first){session.academicSuggestion={activityId:first.activityId,date:first.date,revision:ctx.revision,expires:Date.now()+600000};return say(`${first.title} is available on ${first.date}, ${new Date(first.start).toLocaleTimeString('en-CA',{timeZone:ctx.profile.timezone,hour:'2-digit',minute:'2-digit'})}–${new Date(first.end).toLocaleTimeString('en-CA',{timeZone:ctx.profile.timezone,hour:'2-digit',minute:'2-digit'})}${first.location?` at ${first.location}`:''}. It fits your stated availability and protected commitments. Planned study may need an approved adjustment. Would you like to attend? You can use some of your existing course study time to prepare questions.`,{tool:'academic_opportunities',data:{opportunities:available}});}
 return say(opportunities.length?`No scheduled opportunity fits your stated availability and protected commitments. ${opportunities.slice(0,3).map(o=>`${o.title} ${o.date}: ${opportunityAvailability(ctx,o)||'appointment required'}`).join('; ')}`:items.some(a=>a.kind==='officeHours')?'Office hours are appointment-only or their schedule is incomplete. Contact the instructor using the course details.':'No office hours are saved for this course. Import the outline or add an opportunity in Courses.');
}
export async function academicDialogue(services:ApplicationServices,text:string,ctx:StudentContext,session:SessionState,m:Meaning):Promise<AssistantResponse|null>{
 if(session.task&&!m.question)return null;
 if(session.checkIn&&!session.checkInPaused&&!m.question)return null;
 if(/\b(?:documents?|files?|notes)\b/i.test(text)&&!/syllabus/i.test(text))return null;
 const review=session.syllabusReview;
 if(review&&/^refresh (?:the )?(?:syllabus )?review[.! ]*$/i.test(text)){review.preview.sourceRevision=ctx.revision;return say(`Review refreshed. Inspect these differences before confirming: ${syllabusDifferences(review.preview.draft!,ctx,review.courseId||'').map(d=>`${review.preview.draft!.assessments[d.index].title}: ${d.status}${d.before?` (existing ${d.before}; proposed ${d.after})`:''}`).join('; ')}.`,{data:{preview:review.preview}});}
 if(review&&/syllabus|midterm|exam|essay|tutorial|lecture|office hours|readings|course code|course name|review|weight|percent/i.test(text)&&!m.question&&!/\bcancel(?:led|ed)?\b/i.test(text)){
  const draft=review.preview.draft!;
  const course=ctx.courses.find(c=>c.name===findMentionedCourse(ctx,text));if(course)review.courseId=course.id;
  if(/^(?:confirm|save|approve|add)\b.*(?:syllabus|review|course structure)|^confirm import$/i.test(text)){
   if(review.preview.sourceRevision!==ctx.revision)return say('The planner changed. Reopen or refresh the structured review and inspect the differences before confirming.');
   const summary=`Confirm ${draft.courseName||'course'} (${draft.courseCode||'code missing'}): ${draft.assessments.filter(a=>a.include!==false).map(label).join('; ')}. Activities: ${(draft.activities||[]).filter(a=>a.include!==false).map(a=>`${a.title}: ${a.optional?'optional':a.confirmed?'protected':'unconfirmed'}, ${a.schedule?`days ${a.schedule.weekdays.join(',')} ${a.schedule.startTime}–${a.schedule.endTime}, ${a.schedule.startDate} to ${a.schedule.endDate}`:'schedule unknown'}`).join('; ')}. Optional office hours reserve no time. ${syllabusDifferences(draft,ctx,review.courseId||'').filter(d=>d.status==='conflict').map(d=>`Existing ${d.before}; proposed ${d.after}.`).join(' ')} Confirm this reviewed import?`;
   return say(summary,{status:'needs_confirmation',tool:'service_action',pendingAction:{tool:'service_action',title:'Import syllabus',summary,args:{service:'confirmSyllabus',input:{importKey:review.preview.importKey,sourceRevision:ctx.revision,clockKey:ctx.clock?.key,semesterId:ctx.semester.id,courseId:review.courseId,filename:review.source.filename,pdfBase64:review.source.base64,draft}}}});
  }
  const candidates=draft.assessments.filter(a=>recordMatches(text,[a],r=>[r.title]).length>0||/midterm/i.test(text)&&/midterm|term test/i.test(a.title)||/exam/i.test(text)&&/exam/i.test(a.title));
  let a:DraftAssessment|undefined;
  if(/first/i.test(text))a=candidates[0];else if(/second/i.test(text))a=candidates[1];else if(candidates.length===1)a=candidates[0];
  if(a&&(m.dates.length||/\d+\s*(?:%|percent)/i.test(text))){
   if(m.dates.length){a.dueDate=m.dates.at(-1)!;delete a.start;delete a.end;}
   const weight=text.match(/\b(\d+(?:\.\d+)?)\s*(?:%|percent)/i);if(weight){if(Number(weight[1])>100)return say('Use a grading weight from 0 to 100 percent.');a.weightPercent=Number(weight[1]);}
   a.replace=true;a.quality={score:1,status:'uncertain',reasons:['Student corrected this field; confirm the complete review before saving.']};
   return say(`Updated the review: ${label(a)}. Academic records are unchanged.`,{tool:'import_review',data:{preview:review.preview}});
  }
  if(candidates.length>1&&(m.dates.length||/percent|%/i.test(text)))return say(`Which review entry do you mean? ${candidates.map(a=>a.title).join('; ')}.`,{data:{preview:review.preview}});
  const section=text.match(/(?:section|tutorial)\s*(?:number\s*)?(one|two|three|four|\d+)/i);
  if(section){const value=({one:1,two:2,three:3,four:4} as Record<string,number>)[section[1].toLowerCase()]||Number(section[1]);const entries=draft.activities?.filter(a=>a.kind==='tutorial')||[];const matches=entries.filter(a=>Number(a.section?.replace(/\D/g,''))===value);if(matches.length===1){for(const entry of entries){entry.include=entry===matches[0];entry.confirmed=entry===matches[0];}return say(`Selected ${matches[0].title} in the review. Confirm its times and boundaries before saving.`,{data:{preview:review.preview}});}return say('I could not uniquely match that section. Select it in the structured review.',{data:{preview:review.preview}});}
  if(/(?:exclude|skip|don.t add|remove).*readings/i.test(text)){for(const a of draft.activities||[])if(a.kind==='reading')a.include=false;return say('Excluded readings from the review. Nothing has been saved.',{data:{preview:review.preview}});}
  if(/office hours/i.test(text)&&syllabusWeekdays(text).length){const entries=draft.activities?.filter(a=>a.kind==='officeHours')||[];if(entries.length===1&&entries[0].schedule){entries[0].schedule.weekdays=syllabusWeekdays(text);entries[0].replace=true;return say('Updated the office-hours weekdays in the review. Please verify the source and confirm the review.',{data:{preview:review.preview}});}}
  if(course)return say(`Selected ${course.name} for this review. Existing grades/history remain preserved.`,{data:{preview:review.preview}});
  if(/review|syllabus/i.test(text))return importSummary(session);
 }
 if(/(?:got|have|upload|import|attach).*(?:syllabus|course outline)/i.test(text))return say('Attach the syllabus PDF using the file button and say “Review this syllabus.” I will show the extracted course structure and source evidence before saving.');
 if(session.academicSuggestion&&yes.test(text.trim())){
  const suggestion=session.academicSuggestion;session.academicSuggestion=undefined;
  if(suggestion.expires<Date.now()||suggestion.revision!==ctx.revision)return say('Availability changed or the offer expired. Ask for a fresh office-hours suggestion.');
  return runServiceAction(services,'attendAcademicOpportunity',{activityId:suggestion.activityId,date:suggestion.date});
 }
 if(session.academicEdit&&/^(?:one|this occurrence|future|this and future|all|entire series)[.! ]*$/i.test(text)){
  const edit=session.academicEdit;session.academicEdit=undefined;
  return runServiceAction(services,'editAcademicActivity',{...edit,scope:/^one|this occurrence/i.test(text)?'one':/^all|entire/i.test(text)?'all':'future'});
 }
 const adding=/^(?:add|create|schedule|save|put)\b/i.test(text)&&/office hours|lecture|tutorial|\blab\b|seminar|review session|help session|reading|preparation/i.test(text)&&!/study|document|notes|assessment|assignment|quiz/i.test(text);
 if(adding||session.academicCreate){
  const kind=/office hours/i.test(text)?'officeHours':/tutorial/i.test(text)?'tutorial':/\blab\b/i.test(text)?'lab':/seminar/i.test(text)?'seminar':/review/i.test(text)?'review':/help/i.test(text)?'help':/reading/i.test(text)?'reading':'lecture';
  const form=session.academicCreate||={kind};
  const course=ctx.courses.find(c=>c.name===findMentionedCourse(ctx,text));if(course)form.courseId=course.id;
  const days=syllabusWeekdays(text),clock=syllabusClock(text);if(days.length)form.weekdays=days;if(clock)Object.assign(form,clock);
  if(m.dates.length&&!/every|weekly|each|recurring/i.test(text)&&['review','help'].includes(form.kind))form.date=m.dates[0];
  if(!form.courseId)return say('Which course is this academic activity for?');
  if(!form.weekdays?.length&&!form.date)return say('Which weekdays does it meet?');
  if(!form.startTime||!form.endTime)return say('What are the start and end times? Include AM/PM or use 24-hour time.');
  const optional=['officeHours','review','help','reading','preparation'].includes(form.kind),date=form.date;
  const activity={courseId:form.courseId,kind:form.kind,title:`${ctx.courses.find(c=>c.id===form.courseId)!.name} ${form.kind==='officeHours'?'office hours':form.kind}`,optional,confirmed:!optional,schedule:{startDate:date||ctx.today,endDate:date||ctx.semester.end,weekdays:form.weekdays||[(new Date(`${date}T12:00Z`).getUTCDay()+6)%7+1],startTime:form.startTime,endTime:form.endTime}};
  session.academicCreate=undefined;return runServiceAction(services,'saveAcademicActivity',{activity});
 }
 const academic=/midterm|term test|essay|assignment|worth|weight|tutorial|lecture|classes|office hours|professor|readings|reading week|review session|help session|struggling|(?:get|academic) help/i.test(text);
 if(!academic)return null;
 const course=ctx.courses.find(c=>c.name===findMentionedCourse(ctx,text))||(/\b(?:that course|this course|its)\b/i.test(text)?ctx.courses.find(c=>c.id===session.lastCourseId):undefined);
 if(course)session.lastCourseId=course.id;
 const items=(ctx.academicActivities||[]).map(a=>activityAt(a,ctx.today)).filter(a=>!course||a.courseId===course.id);
 if(!m.question&&/\b(?:due|worth|weight|percent)\b/i.test(text)){
  const candidates=recordMatches(text,items.filter(a=>a.kind==='assessment'),a=>[a.title]);
  if(candidates.length===1){const a={...candidates[0]},weight=text.match(/\b(\d+(?:\.\d+)?)\s*(?:%|percent)/i);if(m.dates.length)a.dueDate=m.dates.at(-1);if(weight)a.weightPercent=Number(weight[1]);return runServiceAction(services,'saveAcademicActivity',{activity:a});}
 }
 if((m.question||/struggling/i.test(text))&&/office hours|professor|(?:get|academic) help|struggling/i.test(text)){
  if(/struggling/i.test(text)&&!items.some(a=>a.kind==='officeHours'))return null;
  return suggestOpportunities(ctx,session,course?.id);
 }
 if(m.question){
  if(/midterm|term test|essay|assignment|worth|weight|due|reading week/i.test(text)){
   let records=[...ctx.assessments.filter(a=>!course||a.courseId===course.id),...items.filter(a=>a.kind==='assessment')];
   if(/midterm|term test/i.test(text))records=records.filter(a=>/midterm|term test/i.test(a.title));else if(/essay/i.test(text))records=records.filter(a=>/essay|paper/i.test(a.title));else if(/assignment/i.test(text))records=records.filter(a=>/assignment|homework|problem set/i.test(a.title));
   if(/worth.*most|highest|biggest/i.test(text))records.sort((a,b)=>(b.weightPercent??-1)-(a.weightPercent??-1));else records.sort((a,b)=>(a.dueDate||'9999').localeCompare(b.dueDate||'9999'));
   if(/before reading week/i.test(text)){const exception=ctx.academicExceptions?.filter(e=>/reading week|recess/i.test(e.title)&&e.startDate>=ctx.today).sort((a,b)=>a.startDate.localeCompare(b.startDate))[0];if(!exception)return say('No upcoming reading week is saved.');records=records.filter(a=>a.dueDate&&a.dueDate>=ctx.today&&a.dueDate<exception.startDate);}
   if(/next/i.test(text))records=records.filter(a=>!a.dueDate||a.dueDate>=ctx.today).slice(0,1);
   return say(records.length?records.map(label).join('\n'):'No matching academic assessment records are saved.',{tool:'academic_assessments'});
  }
  if(/readings/i.test(text)){const end=calendarDay(ctx.today,6),readings=items.filter(a=>a.kind==='reading'&&(!a.dueDate||a.dueDate>=ctx.today&&a.dueDate<=end));return say(readings.length?readings.map(a=>`${a.title} · ${a.dueDate||'week not announced'}`).join('\n'):'No required readings are saved for this week.',{tool:'academic_readings'});}
  const dates=/\bnext week\b/i.test(text)&&m.dates[0]?[m.dates[0],calendarDay(m.dates[0],6)]:m.dates.length?m.dates:[ctx.today,calendarDay(ctx.today,13)];
  let occurrences=academicOccurrences(ctx,dates[0],dates.at(-1)!).filter(a=>!course||a.courseId===course.id);
  if(/tutorial/i.test(text))occurrences=occurrences.filter(a=>a.kind==='tutorial');
  if(/\bnext\b/i.test(text)&&!m.dates.length)occurrences=occurrences.slice(0,1);
  const weekdays=syllabusWeekdays(text);if(weekdays.length)occurrences=occurrences.filter(a=>weekdays.includes((new Date(`${a.date}T12:00Z`).getUTCDay()+6)%7+1));
  return say(occurrences.length?occurrences.map(a=>`${a.title} · ${a.date} · ${new Date(a.start).toLocaleTimeString('en-CA',{timeZone:ctx.profile.timezone,hour:'2-digit',minute:'2-digit'})}${a.location?` · ${a.location}`:''}${a.optional?' · optional':a.confirmed?' · protected':' · unconfirmed'}`).join('\n'):'No matching academic activities are scheduled in that range.',{tool:'academic_calendar'});
 }
 if(/cancel|moved|move|change|edit/i.test(text)&&/office hours|lecture|tutorial|laborator|\blab\b|seminar|review session|help session/i.test(text)){
  const matches=resolveActivities(items,text);
  if(matches.length!==1)return say(`Which academic activity do you mean? ${matches.map(a=>`${a.title}${a.section?` (${a.section})`:''}`).join('; ')||'No matching activity is saved.'}`);
  const a=matches[0],date=m.dates.at(-1)||ctx.today,current=activityAt(a,date),clock=syllabusClock(text),weekdays=syllabusWeekdays(text);
  const patch=/cancel/i.test(text)?{cancelled:true}:{...(current.schedule&&(clock||weekdays.length)?{schedule:{...current.schedule,...clock,...(weekdays.length?{weekdays}:{} )}}:{})};
  if(!Object.keys(patch).length)return say('Give the new weekdays and an explicit start/end time, or specify a cancellation.');
  const scope=/tomorrow|today|on (?:\d|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)|occurrence/i.test(text)?'one':/future|from now/i.test(text)?'future':/all|entire/i.test(text)?'all':undefined;
  if(!scope){session.academicEdit={id:a.id,date,patch};return say(`Change one occurrence, future occurrences, or the entire remaining series of ${a.title}? Past classes remain preserved.`);}
  return runServiceAction(services,'editAcademicActivity',{id:a.id,date,scope,patch});
 }
 return null;
}
