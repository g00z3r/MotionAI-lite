import { strict as chrono } from 'chrono-node';
import type { DraftActivity, DraftAssessment, ExtractionQuality, SourceEvidence, StudentContext, SyllabusDraft } from '../../../shared/types';
import type { PdfLayout, PdfRow } from './pdfLayout';
import { instant } from '../../../shared/calendarTime';
import nlp from 'compromise';

export const assessmentTerm=/\b(?:mid[- ]?term(?: examination| exam| test)?s?|term tests?|tests?|final(?: examination| exam)?|examinations?|exams?|assignments?|homework|problem sets?|essays?|papers?|quiz(?:zes)?|presentations?|projects?|participation|engagement|reports?|journals?|reading responses?|research (?:proposal|prospectus)|analysis of readings)\b/i;
export const negative=/\b(?:academic integrity|dishonesty|plagiarism|penalt(?:y|ies)|late submissions?|late assignments?|for example|e\.g\.|revised|revision|copyright|prerequisite|antirequisite|accommodations?|missed academic|re-?allocat|religious|withdrawal|appeal|medical|absence|msaf)\b/i;
const monthDate=/\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*\b|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/i;
const missingDate=/\b(?:TBA|TBD|to be (?:announced|determined|scheduled)|registrar|exam(?:ination)? period)\b/i;
const evidence=(row:PdfRow):SourceEvidence=>({page:row.page,text:row.text,box:row.box,heading:row.heading,method:row.method});
const quality=(status:ExtractionQuality['status'],reasons:string[],score:number):ExtractionQuality=>({status,reasons,score});
const key=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,'').replace(/examination/g,'exam');
export const componentSignature=(s:string)=>{
 const normalized=s.toLowerCase().replace(/\bprospectus\b/g,'proposal');
 const terms=String(nlp(normalized).nouns().toSingular().out('text')||normalized).split(/\W+/).filter(w=>w.length>2&&!['all','the','and','are','research','preliminary','formal','written','another'].includes(w)&&!(w==='paper'&&/proposal/.test(normalized))).map(w=>w.replace(/(?<![sui])s$/,''));
 return terms.sort().join(' ')+(/\d/.test(s)?` #${s.match(/\d+/g)?.join(',')}`:'');
};
export function syllabusDates(text:string,documentTerm:string|null,state:StudentContext):{dates:string[];reasons:string[]}{
 if(!monthDate.test(text)||missingDate.test(text))return {dates:[],reasons:[]};
 // Slash dates are deliberately unresolved unless ISO: US/Canadian ordering varies.
 if(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/.test(text))return {dates:[],reasons:['Numeric date order needs manual selection.']};
 const parsed=chrono.parse(text.replace(/Sept\b/gi,'Sep'),new Date(`${state.semester.start}T12:00:00Z`));
 const dates:string[]=[],reasons:string[]=[];
 for(const p of parsed){
  if(!p.start.isCertain('month')||!p.start.isCertain('day'))continue;
  let year=p.start.isCertain('year')?p.start.get('year'):null;
  if(year===null&&documentTerm){
   const years=[...documentTerm.matchAll(/\b(20\d{2}|19\d{2})\b/g)].map(m=>Number(m[1]));
   if(/(?:19|20)\d{2}\s*[-–/]\s*\d{2}\b/.test(documentTerm)&&years.length===1)years.push(years[0]+1);
   const month=String(p.start.get('month')).padStart(2,'0'),day=String(p.start.get('day')).padStart(2,'0');
   const inTerm=years.filter(y=>`${y}-${month}-${day}`>=state.semester.start&&`${y}-${month}-${day}`<=state.semester.end);
   if(inTerm.length===1)year=inTerm[0];else if(years.length===1)year=years[0];
   if(year!==null)reasons.push('Year comes from the stated document term; verify it matches the selected semester.');
  }
  if(year===null){reasons.push('Year is not stated; enter the complete date.');continue;}
  const date=`${year}-${String(p.start.get('month')).padStart(2,'0')}-${String(p.start.get('day')).padStart(2,'0')}`;
  if(!Number.isNaN(Date.parse(date)))dates.push(date);
  if(p.end&&p.end.isCertain('day')){let endYear=p.end.isCertain('year')?p.end.get('year'):year;if(!p.end.isCertain('year')&&Number(p.end.get('month'))<Number(p.start.get('month'))&&documentTerm&&/(?:19|20)\d{2}\s*[–/-]\s*\d{2,4}/.test(documentTerm))endYear=year+1;const end=`${endYear}-${String(p.end.get('month')).padStart(2,'0')}-${String(p.end.get('day')).padStart(2,'0')}`;if(!Number.isNaN(Date.parse(end)))dates.push(end);}
 }
 return {dates:[...new Set(dates)],reasons:[...new Set(reasons)]};
}
export function syllabusWeekdays(text:string):number[]{
 const names=[/\bmon(?:day)?s?\b/i,/\btue(?:s(?:day)?)?s?\b/i,/\bwed(?:nesday)?s?\b/i,/\bthu(?:r(?:s(?:day)?)?)?s?\b/i,/\bfri(?:day)?s?\b/i,/\bsat(?:urday)?s?\b/i,/\bsun(?:day)?s?\b/i];
 const days=names.flatMap((r,i)=>r.test(text)?[i+1]:[]);
 if(/\bMWF\b/.test(text))return [1,3,5];if(/\bTTh\b/.test(text))return [2,4];
 return days;
}
export function syllabusClock(text:string):{startTime:string;endTime:string}|null {
 const clean=text.replace(/[–—−]/g,'-').replace(/(?<![a-z])([ap])\.?m\.?(?![a-z])/gi,'$1m');
 const m=clean.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
 if(!m)return null;
 const h1=Number(m[1]),h2=Number(m[4]);
 if(h1>23||h2>23||Number(m[2]||0)>59||Number(m[5]||0)>59)return null;
 const mer1=m[3]?.toLowerCase()||m[6]?.toLowerCase(),mer2=m[6]?.toLowerCase()||m[3]?.toLowerCase();
 if(!mer1&&h1<=12&&h2<=12)return null;
 const convert=(h:number,mer:string|undefined)=>mer?(h%12)+(mer==='pm'?12:0):h;
 const start=convert(h1,mer1)*60+Number(m[2]||0),end=convert(h2,mer2)*60+Number(m[5]||0);
 if(end<=start)return null;
 const fmt=(n:number)=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
 return {startTime:fmt(start),endTime:fmt(end)};
}
export function titleOf(text:string){
 let title=text.replace(/^\s*\d+(?:\.\d+)?\s*%\s*/,'').replace(/^\s*[•▪●*-]\s*/,'').replace(/^\d+[.)]\s+/,'').split('\t')[0].trim();
 const at=title.search(/\b(?:due|deadline|scheduled|worth|on (?:(?:Monday|Tuesday|Wednesday|Thursday|Friday)|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)))\b|\s*[:–—]\s*(?=\d|TBA|TBD)|\d+(?:\.\d+)?\s*%/i);
 if(at>0)title=title.slice(0,at).trim();
 const dateAt=title.search(monthDate);if(dateAt>0)title=title.slice(0,dateAt).replace(/[,:–—-]\s*$/,'').trim();
 title=title.replace(/\s+(?:during exam period.*|on (?:Monday|Tuesday|Wednesday|Thursday|Friday).*|(?:Monday|Tuesday|Wednesday|Thursday|Friday))$/i,'').replace(/[:\s]+$/,'');
 return title.slice(0,150)||text.slice(0,150);
}
export function interpretSyllabus(layout:PdfLayout,state:StudentContext):SyllabusDraft {
 const rows=layout.rows.map(r=>({...r,box:{...r.box},cells:r.cells.map(c=>({...c}))})),text=layout.text,warnings:string[]=[];
 const consumed=new Set<number>();
 // Wraps in a grading table retain the left-hand component column. A fresh
 // weight/row ends the group; the next row's percentage is never borrowed.
 for(let i=0;i<rows.length;i++){
  const row=rows[i];if(row.cells.length<3||!row.cells.some(c=>/^\d+(?:\.\d+)?\s*%$/.test(c.text)))continue;
  for(let j=i+1;j<Math.min(rows.length,i+4);j++){
   const next=rows[j];if(next.page!==row.page||rows[j-1].box.y-next.box.y>row.box.height*1.8||/\d+(?:\.\d+)?\s*%/.test(next.text)||/total/i.test(next.text))break;
   if(assessmentTerm.test(row.cells[0].text)&&assessmentTerm.test(next.cells[0].text)&&!/(?:and|or|-)\s*$/i.test(row.cells[0].text))break;
   if(!next.cells.every(c=>row.cells.some(anchor=>Math.abs(anchor.x-c.x)<18)))break;
   for(const c of next.cells){const anchor=row.cells.find(a=>Math.abs(a.x-c.x)<18)!;anchor.text+=' '+c.text;}
   row.text=row.cells.map(c=>c.text).join('\t');row.method='table';row.box.height=Math.max(row.box.height,row.box.y-next.box.y+next.box.height);consumed.add(j);
  }
 }
 const top=rows.slice(0,45);
 const termRow=top.find(r=>/\b(?:Fall|Winter|Spring|Summer|Autumn|Term\s+[I123])\b.{0,25}\b(?:19|20)\d{2}\b|\b(?:19|20)\d{2}\s+(?:Fall|Winter|Spring|Summer)\b/i.test(r.text))
  ||top.find(r=>/\b(?:19|20)\d{2}\s*[–/]\s*(?:20)?\d{2}\b|\b(?:19|20)\d{2}\s*-\s*(?:20\d{2}|\d{2}(?!-\d))\b/.test(r.text));
 const term=termRow?.text??null;
 const teachingRow=rows.find(r=>/\b(?:teaching period|classes (?:begin|start|run|from)|lectures (?:begin|start|run|from))\b/i.test(r.text)&&syllabusDates(r.text,term,state).dates.length===2);
 const teachingDates=teachingRow?syllabusDates(teachingRow.text,term,state).dates:[];
 const headerCode=/^([A-Z][A-Z &]{1,18}?\s+\d[A-Z]{1,3}\d[A-Z\d]{0,3})\b/i;
 const generalCode=/\b([A-Z][A-Z &]{1,14}\s+\d[A-Z\d]{2,5})\b/;
 const codeRow=top.find(r=>/course code\s*:/i.test(r.text))
  ||top.find(r=>headerCode.test(r.text)&&!negative.test(r.text))
  ||top.find(r=>/^(?:History|Philosophy|Sociology|Biochemistry|Mathematics|Physics)\s+\d{3}/i.test(r.text))
  ||top.find(r=>generalCode.test(r.text)&&!/^(?:office|room|location|prerequisite)\b/i.test(r.text));
 const codeMatch=codeRow?.text.match(headerCode)||codeRow?.text.match(generalCode)||codeRow?.text.match(/^((?:History|Philosophy|Sociology|Biochemistry|Mathematics|Physics)\s+\d{3})/i);
 const courseCode=codeMatch?.[1].trim().toUpperCase().replace(/(\d[A-Z]\d{2})[AB]$/,'$1')??null;
 const nameRow=top.find(r=>/course name\s*:/i.test(r.text));
 let courseName=nameRow?nameRow.text.replace(/^.*?course name\s*:\s*/i,'').split(/course code\s*:/i)[0].trim():codeRow&&courseCode?codeRow.text.replace(codeMatch![1],'').replace(/^\s*-\s*C[O0]\d\b/i,'').replace(/^[:\s–—-]+|[:\s–—-]+$/g,'').trim():null;
 if(courseName&&/^[,/AB\s]+$|\b(?:Fall|Winter|Spring|Summer)\s+\d{4}\b/i.test(courseName))courseName=null;
 if(courseName&&/^(?:course outline|fall|winter|spring|summer|\d{4})/i.test(courseName))courseName=null;
 if(!courseName&&codeRow){
  const i=rows.indexOf(codeRow);
  const isTitle=(r:PdfRow|undefined)=>r?.page===codeRow.page&&r.text.length<100&&!/\b(?:term|outline|fall|winter|prerequisite|instructor|faculty|university)\b|^\d|^this\b/i.test(r.text);
  const title=[rows[i+1],rows[i-1]].find(isTitle);
  if(title)courseName=title.text.trim();
 }
 const contacts=[...new Set((text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)||[]))].slice(0,30);
 const instructorRows=top.filter(r=>/\b(?:instructor|professor|Dr\.)/i.test(r.text)&&r.text.length<250&&!/office hours|policy/i.test(r.text));
 const instructors=instructorRows.flatMap(r=>{let value=r.text.replace(/^.*?(?:instructor|professor)\s*:?\s*/i,'').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'').trim();if(!value){const next=rows[rows.indexOf(r)+1];if(next&&next.page===r.page)value=(nlp(next.text).people().out('array') as string[]).join(', ');}return value?[value]:[];}).slice(0,10);
 const assessments:DraftAssessment[]=[],activities:DraftActivity[]=[],exceptions:NonNullable<SyllabusDraft['exceptions']>=[];
 let activityHeading='';
 for(let i=0;i<rows.length;i++){
  if(consumed.has(i))continue;
  const row=rows[i];let raw=row.text.replace(/\s+/g,' ').trim();
  if(/^(?:Teaching Assistants|Textbook|Course (?:webpage|description|structure|objective)|Learning|Prerequisites)/i.test(raw))activityHeading='';
  const context=`${row.heading||''} ${raw}`;
  if(/(?:contact me|email me).*(?:appointment|virtual meeting|meet)/i.test(raw)&&!negative.test(context)){
   activities.push({kind:'officeHours',title:'Instructor consultation',optional:true,confirmed:false,appointmentOnly:true,evidence:[evidence(row)],quality:quality('uncertain',['Contact the instructor to arrange a meeting; no time is assumed.'],0.7)});continue;
  }
  if(courseCode&&row===codeRow&&/\bthis (?:course is a )?seminar\b/i.test(text)&&syllabusWeekdays(raw).length&&syllabusClock(raw)){
   activities.push({kind:'seminar',title:'Seminar',optional:false,confirmed:false,schedule:{startDate:state.semester.start,endDate:state.semester.end,weekdays:syllabusWeekdays(raw),...syllabusClock(raw)!},evidence:[evidence(row),evidence(rows.find(r=>/\bthis (?:course is a )?seminar\b/i.test(r.text))!)],quality:quality('uncertain',['Meeting time is in the course heading; course description explicitly identifies a seminar. Verify semester boundaries.'],0.85)});
  }
  if(raw.length<80&&/^(?:instructor |teaching assistant |TA )?(?:office hours|lectures?|tutorials?|laborator(?:y|ies)|seminars?)\s*:?$/i.test(raw)){activityHeading=raw;continue;}
  if(row.heading&&row.heading!==activityHeading&&!/office hours|lectures?|tutorials?|laborator|seminar/i.test(row.heading))activityHeading='';
  const kind=/\b(?:office hours|consultation hours|student hours)\b/i.test(raw+' '+activityHeading)?'officeHours':/\breview session\b/i.test(raw)?'review':/\b(?:help session|academic support)\b/i.test(raw)?'help':/\btutorials?\b/i.test(raw+' '+activityHeading)?'tutorial':/\b(?:laborator(?:y|ies)|labs?|practical)\b/i.test(raw+' '+activityHeading)?'lab':/\bseminars?\b/i.test(raw+' '+activityHeading)?'seminar':/\blectures?\b/i.test(raw+' '+activityHeading)?'lecture':null;
  if(kind&&!negative.test(context)&&raw.length<220){
   let combined=raw;
   const next=rows[i+1];
   if(!syllabusWeekdays(combined).length&&next&&next.page===row.page&&row.box.y-next.box.y<65&&!assessmentTerm.test(next.text))combined+=' '+next.text;
   const weekdays=syllabusWeekdays(combined),clock=syllabusClock(combined),appointmentOnly=/by appointment|appointment.only/i.test(combined);
   const clockTexts=combined.replace(/[–—−]/g,'-').match(/\b\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?\s*(?:-|to)\s*\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?\b/gi)||[];
   const multipleTimes=new Set(clockTexts.map(t=>syllabusClock(t)).filter(Boolean).map(t=>JSON.stringify(t))).size>1;
   if(weekdays.length||appointmentOnly||missingDate.test(combined)){
    const section=combined.match(/\b(?:section\s*|[TL])0?(\d{1,2})\b/i)?.[0];
    const optional=['officeHours','review','help'].includes(kind),dates=syllabusDates(combined,term,state);
    const date=dates.dates.length===1?dates.dates[0]:null;
    const bounds=dates.dates.length===2?dates.dates:!optional?teachingDates:[];
    const schedule=clock&&!multipleTimes&&(weekdays.length||date)?{startDate:date??bounds[0]??state.semester.start,endDate:date??bounds[1]??state.semester.end,weekdays:weekdays.length?weekdays:[(new Date(`${date}T12:00:00Z`).getUTCDay()+6)%7+1],...clock}:undefined;
    const reasons=[...(clock?[]:['Start/end time or AM/PM needs review.']),...(multipleTimes?['Several different time ranges occur in this entry. Split it into separate reviewed activity rows; no common time is assumed.']:[]),...(section?['Select your section before confirming.']:[]),bounds.length?'Recurrence boundaries are stated in the document; verify exceptions.':'Recurrence boundaries use the selected semester; verify the teaching period and exceptions.'];
    activities.push({kind,title:`${/\bTA\b|teaching assistant/i.test(combined+' '+activityHeading)?'TA ':''}${kind==='officeHours'?'Office hours':kind}${section?` ${section}`:''}`,optional,confirmed:false,section,appointmentOnly,location:combined.match(/\b(?:in|room|location:)\s+([A-Z]{2,5}[ /-]?[A-Z]?\d[\w /-]*)/i)?.[1]?.slice(0,100),schedule,evidence:[evidence(row),...(combined!==raw&&next?[evidence(next)]:[]),...(bounds===teachingDates&&teachingRow?[evidence(teachingRow)]:[])],quality:quality(section?'selection':schedule?'uncertain':'missing',reasons,schedule?.weekdays.length?0.8:0.4),include:!section});
    continue;
   }
  }
  if(/\b(?:reading week|mid[- ]term recess|holiday|no (?:class(?:es)?|lectures|tutorial|seminar)|class(?:es)? cancel)/i.test(raw)&&monthDate.test(raw)){
   const d=syllabusDates(raw,term,state).dates;
   if(d.length)exceptions.push({title:raw.slice(0,150),startDate:d[0],endDate:d.at(-1)!,evidence:[evidence(row)]});
   else warnings.push('A calendar exception needs complete dates; check its source.');
   continue;
  }
  if(/\b(?:required reading|read(?:ings)?\s*:|preparation\s*:|read chapter)\b/i.test(raw)&&!negative.test(context)){
   const d=syllabusDates(raw,term,state).dates;
   activities.push({kind:'reading',title:raw.slice(0,150),optional:/optional|suggested/i.test(raw),confirmed:false,dueDate:d.length===1?d[0]:null,evidence:[evidence(row)],quality:quality(d.length===1?'uncertain':'missing',['Reading retained as course preparation; no extra workload is automatically added.'],0.6)});continue;
  }
  if(!assessmentTerm.test(raw)||negative.test(context)||/\b(?:learning objectives|learning outcomes|references|textbooks|books suggested|course description)\b/i.test(row.heading||''))continue;
  if(/^\s*(?:assessment|evaluation|weight|due date)\s*(?:\t|$)/i.test(row.text))continue;
  // Attach a short wrapped continuation only within this visual block, never the next assessment.
  const next=rows[i+1];let ev=[evidence(row)];
  if(next&&next.page===row.page&&row.box.y-next.box.y<row.box.height*2.2&&!assessmentTerm.test(next.text)&&next.text.length<150&&!/\d+\s*%/.test(raw)&&(monthDate.test(next.text)||/\d+\s*%/.test(next.text))&&!negative.test(next.text)&&!/^total\b/i.test(next.text)){raw+=' '+next.text;ev.push(evidence(next));}
  if(/dates for the .* (?:quizzes|assignments) are/i.test(raw))continue;
  const academicCells=row.cells.filter(c=>assessmentTerm.test(c.text));
  let academicText=row.method==='table'&&assessmentTerm.test(row.cells[0].text)?row.cells[0].text:academicCells.find(c=>!/^scheduled|registrar/i.test(c.text))?.text??raw;
  const semi=academicText.split(/;\s*/).filter(c=>assessmentTerm.test(c));if(semi.length===1)academicText=semi[0];
  const matchAt=academicText.search(assessmentTerm);
  if(matchAt>0&&monthDate.test(academicText.slice(0,matchAt)))academicText=academicText.slice(matchAt);
  const weights=[...raw.matchAll(/\b(\d{1,3}(?:\.\d+)?)\s*(?:%|percent\b)/gi)].map(m=>Number(m[1])).filter(n=>n<=100);
  const dueText=academicText.match(/\b(?:due(?: date)?|deadline|submission|closes)\s*:?\s*(.*)/i)?.[1];
  // A week/date column is contextual, never a deadline without a due-date heading.
  const weekOnly=(/\bweek\b/i.test(row.heading||'')||row.cells.length>=3&&monthDate.test(row.cells[0].text))&&!monthDate.test(academicText);
  const dateInput=dueText??(row.cells.length>1&&academicCells.length===1&&row.cells.indexOf(academicCells[0])===0&&!weekOnly?raw:academicText);
  const dated=syllabusDates(dateInput,term,state);
  const hasDate=dated.dates.length>0;
  if(!weights.length&&!hasDate&&!missingDate.test(raw)&&!(/^\s*(?:Assignment|Quiz|Term Test|Midterm|Test|Lab Report|Essay|Problem Set)\s+\d+\b/i.test(academicText)))continue;
  if(raw.length>250&&!dueText&&!weights.length)continue;
  let title=titleOf(academicText);
  if(/presentations?\s*\(papers\s*$/i.test(title)&&/papers due/i.test(raw))title=/first/i.test(raw)?'First paper':/second|final/i.test(raw)?'Second paper':'Paper';
  if(/^(?:achieve|of your|participants|and (?:your|the)|scheduled)\b/i.test(title))continue;
  if(/^(?:scheduled|examinations?\.|preliminary paper topics|mid[- ]term recess)/i.test(title))continue;
  if(/^(?:this|the |a |will |there |week |once |students |you |details ||\()|\b(?:will|should|must|can be|is a)\b/i.test(title)&&!/^(?:the )?(?:final|midterm|term test)/i.test(title))continue;
  if(title.length>145||title.split(' ').length>24)continue;
  const aggregate=/\b(?:assignments|quizzes|tests|papers|presentations|reports|participation|engagement|homework)\b/i.test(title)&&!/(?:\b\d+\b|\bfirst\b|\bsecond\b)/i.test(title)||/\b(?:total|combined|each|best \d|lowest|\d+\s*×|\d+\s*x)\b/i.test(raw);
  const reasons=[...dated.reasons];
  const conflicting=dated.dates.length>1||weights.length>1;
  const dueDate=!weekOnly&&!conflicting&&dated.dates.length===1?dated.dates[0]:null;
  const weightPercent=weights.length===1?weights[0]:null;
  if(weekOnly)reasons.push('A schedule week is not an explicit submission deadline.');
  if(conflicting)reasons.push('Several dates or weights need manual selection.');
  if(dueDate===null)reasons.push(missingDate.test(raw)?'Date is explicitly unannounced.':'Exact deadline is missing or ambiguous.');
  if(weightPercent===null)reasons.push('Individual grading weight is not stated.');
  if(aggregate)reasons.push('Category or aggregate weight; never divided into invented individual weights.');
  let timed:{}={};const clock=syllabusClock(dueText??academicText);
  if(dueDate&&clock){const min=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3));timed={start:new Date(instant(dueDate,min(clock.startTime),state.profile.timezone)).toISOString(),end:new Date(instant(dueDate,min(clock.endTime),state.profile.timezone)).toISOString()};}
  const item:DraftAssessment={title,dueDate,weightPercent,aggregate,...timed,evidence:ev,quality:quality(conflicting?'conflicting':dueDate===null||weightPercent===null?'missing':row.method==='table'?'confident':'uncertain',reasons,row.method==='table'&&dueDate&&weightPercent!==null?0.95:dueDate?0.8:0.55)};
  if(/\b(?:submit|submission|upload|dropbox)\b/i.test(raw))item.submission=raw.slice(0,2000);
  const signature=componentSignature(item.title);
  const previous=assessments.find(a=>key(a.title)===key(item.title)||signature.split(' ').length>=2&&componentSignature(a.title)===signature);
  if(previous){
   const conflict=previous.dueDate&&item.dueDate&&previous.dueDate!==item.dueDate||previous.weightPercent!==null&&item.weightPercent!==null&&previous.weightPercent!==item.weightPercent;
   previous.evidence=[...(previous.evidence||[]),...ev].slice(0,30);
   if(conflict){if(previous.dueDate&&item.dueDate&&previous.dueDate!==item.dueDate)previous.dueDate=null;if(previous.weightPercent!==null&&item.weightPercent!==null&&previous.weightPercent!==item.weightPercent)previous.weightPercent=null;previous.quality=quality('conflicting',['Repeated assessment has conflicting dates or weights. Review all source evidence.'],0.35);}
   else if(previous.quality?.status!=='conflicting'){previous.dueDate??=item.dueDate;previous.weightPercent??=item.weightPercent;previous.start??=item.start;previous.end??=item.end;}
  }else assessments.push(item);
 }
 // Date-first prose pass: associate a stated deadline only with a unique known
 // component named in the same short visual paragraph. Ambiguous paper references stay unknown.
 for(let i=0;i<rows.length;i++)if(/\bdue\b/i.test(rows[i].text)&&!negative.test(rows[i].text+' '+(rows[i].heading||''))){
  const block=rows.slice(Math.max(0,i-2),i+2).filter(r=>r.page===rows[i].page&&Math.abs(r.box.y-rows[i].box.y)<65);
  const sentence=block.map(r=>r.text).join(' '),tail=sentence.slice(sentence.toLowerCase().lastIndexOf('due'));
  const dates=syllabusDates(tail,term,state).dates;
  if(dates.length!==1)continue;
  const candidates=assessments.filter(a=>a.title.length>3&&new RegExp('\\b'+a.title.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\b','i').test(sentence)||/prospectus/i.test(a.title)&&/prospectus/i.test(sentence));
  if(candidates.length===1&&candidates[0].quality?.status!=='conflicting'){
   const a=candidates[0],conflict=!!a.dueDate&&a.dueDate!==dates[0];
   a.dueDate=conflict?null:dates[0];a.evidence=[...(a.evidence||[]),...block.map(evidence)].slice(0,30);
   a.quality=conflict?quality('conflicting',['The prose deadline conflicts with another source entry for this component. Choose the intended date manually.'],0.3):quality('uncertain',['Deadline is stated in the same short visual paragraph as this component. Review the association.'],0.75);
  }
 }
 // Explicit per-item statements can contradict a table even when the table is
 // clearer. Retain the contradiction rather than selecting the convenient weight.
 for(const row of rows){
  const per=row.text.match(/\b(?:each|apiece)\b.{0,35}?(\d+(?:\.\d+)?)\s*%/i);
  if(!per||negative.test(row.text+' '+(row.heading||'')))continue;
  const family=row.text.match(/\b(midterms?|quizzes|tests?|assignments?)\b/i)?.[1]?.replace(/s$/,'');if(!family)continue;
  for(const a of assessments.filter(a=>new RegExp(`^${family}\\s+\\d+`,'i').test(a.title)))if(a.weightPercent!==null&&a.weightPercent!==Number(per[1])){a.weightPercent=null;a.quality=quality('conflicting',['Per-item prose weight conflicts with the grading table. Choose the intended scheme manually.'],0.3);a.evidence=[...(a.evidence||[]),evidence(row)];}
 }
 const knownWeight=assessments.reduce((n,a)=>n+(a.weightPercent??0),0);
 if(knownWeight>100.01)warnings.push(`Known grading weights total ${knownWeight}%. Category totals, duplicated components or alternative schemes need review; nothing was normalized.`);
 if(term&&!term.includes(state.semester.start.slice(0,4)))warnings.push(`Document term (${term}) may differ from the selected semester. Dates have not been shifted.`);
 const identities=[...new Set(top.flatMap(r=>r.text.match(/\b[A-Z]{2,12}\s+\d[A-Z\d]{2,4}\b/g)||[]))];
 if(identities.length>1)warnings.push('Several course codes occur in the opening pages; verify the course identity rather than a prerequisite/header.');
 return {courseCode,courseName:courseName?.slice(0,100)||null,details:{term,instructors,contacts,delivery:/\bhybrid\b/i.test(text)?'hybrid':/\bonline course|delivery.*online/i.test(text)?'online':null,evidence:[...(codeRow?[evidence(codeRow)]:[]),...(termRow?[evidence(termRow)]:[]),...instructorRows.slice(0,5).map(evidence)]},assessments:assessments.slice(0,150),activities:activities.slice(0,200),exceptions,warnings};
}
