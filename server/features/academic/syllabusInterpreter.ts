import { datePattern as monthDate, unannounced as missingDate, syllabusDates } from './syllabusDates';
import { extractCourseIdentity } from './syllabusIdentity';
import { assessmentFromEvidence, structuredAssessments, gradeFormula, readWeights, tentativeDate, gradingPolicy, assessmentFragment, statedDeadline, gradingSummaries, hasReleaseLabel, gradingSections, proseAssessments, numericAssessmentTitle, nonAssessmentRow, evaluationComponentLists, recurringGradeRows, subBulletBreakdowns } from './syllabusAssessments';
import { extractActivities, syllabusClock, syllabusWeekdays } from './syllabusActivities';
export { syllabusDates, syllabusClock, syllabusWeekdays };
import type { DraftActivity, DraftAssessment, ExtractionQuality, SourceEvidence, StudentContext, SyllabusDraft, SyllabusImport } from '../../../shared/types';
import { rowEvidence as evidence, tableCellRole, type PdfLayout, type PdfRow } from './pdfLayout';
import { calendarDay, calendarWeekday, namedTeachingBreak } from '../../../shared/academicCalendar';
import { courseContacts } from './syllabusContacts';
import { flexibleAssessments, relateAssessmentGroups } from './syllabusGroups';
import { instant } from '../../../shared/calendarTime';
import { academicTitleKey } from '../../../shared/syllabusReview';
import { uniqueSourceEvidence } from '../../../shared/syllabusResolution';
import { extractSourceNotes } from './syllabusNotes';
import { corroboratesBestOfGroup, extractGradingPolicyWithRows, pointsGrading } from './syllabusGradingPolicy';
import { linkAssessmentBreakdowns, linkAssessmentProseDeadlines, linkAssessmentSchedules, linkNamedDeadlines, linkRecurringAssessments, linkWrappedNamedDeadlines, recoverGradeLists } from './syllabusAssessmentLinks';
import { assessmentWindows } from './syllabusAssessmentWindows';
import { linkAssessmentDetails, relativeAssessmentTiming, stripTitleQualifiers } from './syllabusAssessmentDetails';

export const assessmentTerm=/\b(?:mid[- ]?term(?: examination| exam| test)?s?|term tests?|tests?|final(?: examination| exam)?|examinations?|exams?|assignments?|homework|problem sets?|essays?|papers?|quiz(?:zes)?|presentations?|projects?|participation|engagement|reports?|journals?|reflections?|reading responses?|exercises?|worksheets?|research (?:proposal|prospectus)|analysis of readings|lab\s+(?:report|practical|assignment)s?|lab\s+\d+)\b/i;
export const negative=/\b(?:academic integrity|dishonesty|plagiarism|penalt(?:y|ies)|late submissions?|late assignments?|for example|e\.g\.|revised|revision|copyright|prerequisite|antirequisite|accommodations?|missed academic|re-?allocat|religious|withdrawal|appeal|medical|absence|msaf)\b/i;
const quality=(status:ExtractionQuality['status'],reasons:string[]):ExtractionQuality=>({status,reasons});
const key=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,'').replace(/examination/g,'exam');
export const componentSignature=(s:string)=>{
 const normalized=stripTitleQualifiers(s).toLowerCase().replace(/\bprospectus\b/g,'proposal');
 const terms=normalized.split(/\W+/).filter(w=>w.length>2&&!['all','the','and','are','research','preliminary','formal','written','another'].includes(w)&&!(w==='paper'&&/proposal/.test(normalized))).map(w=>w.replace(/(?<![sui])s$/,''));
 return terms.sort().join(' ')+(/\d/.test(s)?` #${s.match(/\d+/g)?.join(',')}`:'');
};
const comparableTitle=(title:string)=>title.replace(/^final\s+(?=(?:\w+\s+)+(?:proposal|outline|draft)$)/i,'');
export function titleOf(text:string){
 let title=text.replace(/^\s*\d+(?:\.\d+)?\s*%\s*/,'').replace(/^\s*[•▪●*-]\s*/,'').replace(/^\d+[.)]\s+/,'').split('\t')[0].trim();
 const at=title.search(/\b(?:due|deadline|scheduled|worth|on or before|on (?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)))\b|\s*[:@–—]\s*(?=\d|TBA|TBD)|\d+(?:\.\d+)?\s*%/i);
 if(at>0)title=title.slice(0,at).trim();
 const dateAt=title.search(monthDate);if(dateAt>0)title=title.slice(0,dateAt).replace(/[,:–—-]\s*$/,'').trim();
 title=title.replace(/^((?:(?:in[- ]class|mid[- ]?term|final|cumulative)\s+)*(?:examinations?|exams?|tests?))\s*(?:\(\s*|:\s*|-{3,}\s*)(?=(?:in[- ](?:person|class)|online|closed[- ]book|open[- ]book|proctored|during|scheduled|\d+\s+hours?)\b).*/i,'$1');
 title=title.replace(/\s+(?:Course\s+Format\s+and\s+Expectations|Additional\s+Notes)\s*$/i,'');
 title=title.replace(/,\s*(?:written|held|administered|completed)\s+during\s+(?:the\s+)?(?:term|semester|class|exam\s+period)\b.*$/i,'');
 title=title.replace(/\s*\(\s*(?:\d[\d,–-]*\s*(?:words?|pages?|minutes?|mins?)|unannounced(?:\s+and\s+brief)?|brief)\s*\)/gi,'');
 title=title.replace(/\s*(?:[-–—:,]\s*|\(\s*)?(?:TBA|TBD|to be (?:announced|determined))\)?\s*$/i,'');
 title=title.replace(/\s+(?:during exam period.*|on (?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday).*|(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday))$/i,'').replace(/[(:,\s]+$/,'');
 if(/^1\s+(?=[A-Za-z])(?!(?:st|nd|rd|th)\b|(?:hour|hr|minute|min|page|word|week|day|point|mark|percent)s?\b)/i.test(title)){
  title=title.replace(/^1\s+/,'');
  if(/^[a-z]/.test(title))title=title[0].toUpperCase()+title.slice(1);
 }
 return title.replace(/[.!?]+$/,'').replace(/\s+/g,' ').trim().slice(0,150)||text.slice(0,150);
}

const numberedFamily='mid[- ]?terms?(?:\\s+(?:examinations?|exams?|tests?))?|term tests?|quizz?es?|quiz|assignments?|problem sets?|lab reports?|essays?|tests?';
const memberFamily=(label:string)=>label.toLowerCase().replace(/^mid[- ]?terms?.*/,'midterm').replace(/quizzes/,'quiz').replace(/s$/,'');
const members=(text:string)=>[...text.matchAll(new RegExp(`\\b(${numberedFamily})\\s*#?\\s*(\\d{1,2})\\b`,'gi'))];

const datedTestPair = new RegExp(
  `((?:${monthDate.source})(?:,?\\s+(?:19|20)\\d{2})?)\\s*\\(((?:term )?test|mid[- ]?term|exam)\\s*#?\\s*([1-9]\\d?)\\)`, 'gi');
const datedTestList = new RegExp(
  `^${datedTestPair.source}(?:\\s*(?:,\\s*(?:and\\s+)?|and\\s+)${datedTestPair.source})+\\s*\\.?$`, 'i');
const testDateLead = /\b(?:on\s+)?(?:the\s+)?following\s+(?:days|dates)\s*:\s*/i;

function dateFirstTestLists(rows: PdfRow[], assessments: DraftAssessment[], parseDates: Parameters<typeof assessmentFromEvidence>[3], windows: ReadonlySet<number> | undefined, enabled: boolean) {
  const consumed = new Set<number>();
  for (const [index, row] of rows.entries()) {
    const lead = row.text.match(testDateLead);
    if (!lead || consumed.has(index) || windows?.has(index) || row.method === 'table' || row.furniture) continue;
    if (!enabled && !(row.cells.length === 2 && /^[•▪◦●–-]$/.test(row.cells[0].text.trim()))) continue;
    const context = row.text.slice(0, lead.index);
    if (!/\b(?:tests?|mid[- ]?terms?|exams?)\b/i.test(context) || hasReleaseLabel(context) ||
        negative.test(`${row.heading ?? ''} ${row.text}`) || gradingPolicy.test(row.text) ||
        /\b(?:make[ -]?up|practice|optional|sample|if|depending|either|sections?\s+\d)\b/i.test(context)) continue;
    const tail = row.text.slice(lead.index! + lead[0].length).trim();
    const next = rows[index + 1];
    const gap = next ? row.box.y - next.box.y : 0;
    const aligned = next && !windows?.has(index + 1) && !next.furniture && next.method !== 'table' &&
      next.page === row.page && next.column === row.column && next.heading === row.heading &&
      gap > 0 && gap <= row.box.height * 2.2 && Math.abs(next.box.x - (row.cells.at(-1)?.x ?? row.box.x)) <= 12;
    const passages = aligned ? [[row, next], [row]] : [[row]];
    for (const sources of passages) {
      const text = sources.length === 2 ? tail + ' ' + next.text.trim() : tail;
      if (!datedTestList.test(text)) continue;
      const pairs = [...text.matchAll(datedTestPair)];
      const evidenceRows = sources.map(evidence);
      const links = pairs.map(([, date, family, number]) => {
        const titleKey = key(memberFamily(family) + number);
        const matches = assessments.filter(item => !item.aggregate && key(item.title) === titleKey);
        if (matches.length !== 1) return;
        const proposal = assessmentFromEvidence(matches[0].title, null,
          (tentativeDate.test(context) ? 'Tentative ' : '') + date, parseDates, evidenceRows);
        if (proposal.dueDate) return { target: matches[0], proposal };
      });
      if (!links.every(link => link !== undefined) ||
          new Set(links.map(({target}) => target)).size !== links.length) continue;
      for (const {target, proposal} of links) reconcile(target, proposal);
      // This passage supplies dates for existing tests. An unweighted
      // aggregate sourced only from the list duplicates those tests.
      for(let i=assessments.length-1;i>=0;i--){
        const item=assessments[i];
        if(item.aggregate&&item.weightPercent===null&&!item.weightOptions?.length&&item.evidence?.length&&
          item.evidence.every(entry=>evidenceRows.some(source=>entry.page===source.page&&entry.text===source.text))&&
          !assessments.some(child=>child.parentTitle===item.title)) assessments.splice(i,1);
      }
      for (let offset = 0; offset < sources.length; offset++) consumed.add(index + offset);
      break;
    }
  }
  return consumed;
}

function linkNumberedAssessments(rows:PdfRow[], assessments:DraftAssessment[], parseDates:Parameters<typeof assessmentFromEvidence>[3], windows?: ReadonlySet<number>, useDateFirstTests=false) {
 const groups=new Map<string,{row:DraftAssessment;count:number;each?:number}>();
 const dateFirst = dateFirstTestLists(rows, assessments, parseDates, windows, useDateFirstTests);
 const find=(title:string)=>assessments.find(item=>key(item.title)===key(title));
 for(const row of assessments){
  const label=row.title.match(new RegExp(`^(${numberedFamily})\\s*\\((\\d{1,2})\\)$`,'i'));
  if(!label||!/s$/i.test(label[1])||+label[2]<2)continue;
  const name=memberFamily(label[1]);
  if(assessments.some(item=>item!==row&&(key(item.title)===key(row.title)||key(item.title)===key(label[1]))))continue;
  row.aggregate=true;
  row.title=label[1];
  const count=Number(label[2]);
  row.flexible={...row.flexible,count};
  groups.set(name,{row,count});
 }
 for(const [index,source] of rows.entries()){
  if(dateFirst.has(index))continue;
  if(nonAssessmentRow(source.text))continue;
  if(gradingPolicy.test(source.text)||negative.test(`${source.heading||''} ${source.text}`))continue;
  const group=source.text.match(new RegExp(`^\\s*(?:there (?:are|will be)\\s+)?(\\d{1,2}|two|three|four|five|six)\\s+(${numberedFamily})\\b`,'i'));
  if(!group||!/(?:s|quizzes)$/i.test(group[2]))continue;
  const count=Number(group[1])||['two','three','four','five','six'].indexOf(group[1].toLowerCase())+2;
  if(count<2||count>12)continue;
  const name=memberFamily(group[2]);
  const each=source.text.match(/(?:\b(?:each|apiece)\b[^%;.]{0,24}(\d+(?:\.\d+)?)\s*%|(\d+(?:\.\d+)?)\s*%\s*(?:each|apiece)\b)/i);
  const itemWeight=each?Number(each[1]??each[2]):undefined;
  const weights=readWeights(source.text);
  const matched=assessments.find(item=>key(item.title)===key(titleOf(source.text))||
    new RegExp(`^${group[1]}\\s+${group[2]}(?:$|\\s|[.:])`,'i').test(item.title));
  const prior=groups.get(name);
  if(!prior&&!matched&&!weights.length&&!rows.some(row=>monthDate.test(row.text)&&members(row.text).some(member=>memberFamily(member[1])===name)))continue;
  const row=prior?.row??matched??{title:`${count} ${group[2]}`,dueDate:null,weightPercent:null};
  const total=itemWeight!==undefined&&itemWeight*count<=100?itemWeight*count:itemWeight===undefined&&weights.length===1?weights[0]:null;
  if(total!==null&&(!prior||row.weightPercent===null))row.weightPercent=total;
  if(prior&&matched&&matched!==row)assessments.splice(assessments.indexOf(matched),1);
  if(!assessments.includes(row))assessments.push(row);
  row.aggregate=true;
  row.evidence=[...new Set([...(row.evidence||[]),evidence(source)])].slice(0,30);
  groups.set(name,{row,count,each:itemWeight??prior?.each});
 }
 for(const [index,source] of rows.entries()){
  if(windows?.has(index)||dateFirst.has(index))continue;
  if(nonAssessmentRow(source.text))continue;
  if(gradingPolicy.test(source.text)||negative.test(`${source.heading||''} ${source.text}`))continue;
  const cellMembers=source.cells.flatMap(({text})=>{
   const matches=members(text);
   return matches.map((match,i)=>({text, match, next:matches[i+1]}));
  });
  for(const {text,match,next} of cellMembers){
   // A parenthetical label after a date ends that pair. Its following date
   // belongs to another item, even when the list starts on a preceding row.
   if (/\(\s*$/.test(text.slice(0,match.index)) && /^\s*\)/.test(text.slice(match.index+match[0].length))) continue;
   const name=memberFamily(match[1]), group=groups.get(name);
   const number=Number(match[2]);
   if(!number||group&&number>group.count)continue;
   const title=`${name[0].toUpperCase()+name.slice(1)} ${number}`;
   const aliases=assessments.filter(row=>!row.aggregate && members(row.title).some(member =>
     member.index===0 && memberFamily(member[1])===name && Number(member[2])===number));
   const existing=find(title)??assessments.find(row=>!row.aggregate&&key(row.title)===key(match[0]))??(aliases.length===1?aliases[0]:undefined);
   const clause=text.slice(match.index+match[0].length,next?.index).replace(/^[\s:.,–—-]+/,'').split(/[;!?]|(?<!\b[A-Za-z]{3})\.(?=\s+[A-Z])/)[0];
   const lead=text.slice(0,match.index);
   const prior=rows[index-1];
   const priorLead=prior&&index>0&&prior.column===source.column&&source.page-prior.page<=1&&/\b(?:tentative|provisional).*\bdates?\b/i.test(prior.text);
   const unsure=tentativeDate.test(lead+' '+clause)||priorLead;
   const weights=readWeights(clause);
   const due=statedDeadline(clause);
   const dateAt=clause.search(monthDate);
   const datePrefix=/^(?:(?:on|by|scheduled for)\s+)?\(?\s*(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*\.?\s*,?\s+)?$/i;
   const timing=due??(dateAt>=0&&datePrefix.test(clause.slice(0,dateAt))?clause:'');
   const parsed=assessmentFromEvidence(title,weights.length===1?weights[0]:null,(unsure?'Tentative ': '')+timing,parseDates,
     priorLead?[evidence(prior),evidence(source)]:[evidence(source)]);
   const statedMember=group&&/^[\s:–—-]*$/.test(lead)&&due&&monthDate.test(due);
   if(!parsed.dueDate&&!parsed.dateOptions?.length&&!existing&&!statedMember)continue;
   if(existing){
    const richer = !existing.dueDate || !!group || unsure;
    if(richer&&(parsed.dueDate||parsed.dateOptions?.length))reconcile(existing,parsed);
    if(group){existing.title=title;existing.parentTitle=group.row.title;existing.weightPercent??=group.each??null;}
   }else{parsed.parentTitle=group?.row.title;parsed.weightPercent??=group?.each??null;assessments.push(parsed);}
  }
 }
}
export function interpretSyllabus(layout:PdfLayout,state:StudentContext,input?:SyllabusImport,useAssessmentWindows=false,useDateFirstTests=false,useProseDeadlines=false,useAssessmentDetails=false):SyllabusDraft {
 const rows:PdfRow[]=layout.rows.map(r=>({...r,originalText:r.originalText??r.text,box:{...r.box},cells:r.cells.map(c=>({...c}))})),text=layout.text;
 const {courseCode,courseName,details,warnings,codeRow,courseCodeOptions,conflictingTerm}=extractCourseIdentity(rows,input?.filename);
 const term=details.term??null;
 const absoluteDates=(text:string)=>syllabusDates(text,term,state,!conflictingTerm&&input?.useSemesterYear);
 const weeks=new Map<number,Set<string>>();
 for(const row of rows){
  const week=row.text.match(/^\s*Week\s+(\d+)\s*[\t|:–-]\s*(.+)/i);
  if(!week)continue;
  const dates=absoluteDates(week[2]).dates;
  const starts=weeks.get(Number(week[1]))||new Set<string>();
  if(dates[0])starts.add(dates[0]);
  weeks.set(Number(week[1]),starts);
 }
 const parseDates=(text:string)=>{
  const parsed=absoluteDates(text),relative=text.match(/\bweek\s+(\d+)\b/i);
  if(!relative||parsed.dates.length||parsed.options.length)return parsed;
  const starts=weeks.get(Number(relative[1]));
  if(starts?.size!==1)return {...parsed,reasons:[...parsed.reasons,'The referenced course week is unresolved.']};
  return {...parsed,reasons:[...parsed.reasons,`Week ${relative[1]} is listed with ${[...starts][0]}. The exact deadline is unspecified.`]};
 };
 const description=rows.find(r=>/\bthis (?:course is a )?seminar\b/i.test(r.text));
 const windows=useAssessmentWindows ? assessmentWindows(rows,parseDates) : undefined;
 const structured=structuredAssessments(rows,parseDates,state.profile.timezone,windows?.consumed,state.semester);
 const gradeLists=recoverGradeLists(rows,parseDates);
 const summary=gradingSummaries(rows);
 const grading=gradingSections(rows);
 const points=pointsGrading(rows,grading,parseDates);
 const cover=codeRow?rows.slice(Math.max(0,rows.indexOf(codeRow)-3),rows.indexOf(codeRow)+6).filter(row=>row!==codeRow):[];
 const meetings=extractActivities(rows,state,parseDates,row=>row.page===1&&cover.includes(row));
 const assessments:DraftAssessment[]=[];
 for(const entry of [...structured.assessments,...gradeLists.assessments,...(windows?.assessments??[])]){
   const duplicate=assessments.find(row=>key(row.title)===key(entry.title)&&row.aggregate===entry.aggregate&&key(row.parentTitle??'')===key(entry.parentTitle??''));
   if(duplicate){
     const distinctSubmission = !duplicate.aggregate && !entry.aggregate && duplicate.dueDate && entry.dueDate && duplicate.dueDate !== entry.dueDate &&
       duplicate.weightPercent !== null && duplicate.weightPercent === entry.weightPercent;
     if(distinctSubmission)assessments.push(entry);
     else reconcile(duplicate,entry);
   }
   else assessments.push(entry);
 }
 const activities=meetings.activities,exceptions:NonNullable<SyllabusDraft['exceptions']>=[];
 const suggestedWeeks:NonNullable<SyllabusDraft['suggestedWeeks']>=[];
 const knowledge=extractSourceNotes(rows);
 const consumed=new Set([...structured.consumed,...gradeLists.consumed,...summary.consumed,...meetings.handled,...(windows?.consumed??[])]);
 const recurring=recurringGradeRows(rows,grading,consumed,parseDates);
 for(const index of recurring.consumed)consumed.add(index);
 const gradedWeight=assessments.filter(item=>!item.parentTitle).reduce((total,item)=>total+(item.weightPercent??0),0);
 const prose=gradedWeight<50?proseAssessments(rows,grading,parseDates,consumed):undefined;
 const subBullets=subBulletBreakdowns(rows,grading,assessments,parseDates,consumed);
 for(const index of subBullets.consumed)consumed.add(index);
 for(const index of prose?.consumed??[])consumed.add(index);
 const summaryRows=new Map<DraftAssessment,DraftAssessment>();
 for(const entry of [...summary.assessments,...recurring.assessments,...(prose?.assessments??[]),...subBullets.assessments,...(points?.assessments??[]),
   ...(gradedWeight<50?evaluationComponentLists(rows,grading,parseDates):[])]){
      const matching=assessments.filter(row=>componentSignature(row.title)===componentSignature(entry.title) &&
     (!row.parentTitle || !entry.parentTitle || key(row.parentTitle)===key(entry.parentTitle)));
   const previous=matching.length===1?matching[0]:undefined;
   const distinctSubmission = previous && !previous.aggregate && !entry.aggregate &&
     previous.dueDate && entry.dueDate && previous.dueDate !== entry.dueDate &&
     previous.weightPercent !== null && previous.weightPercent === entry.weightPercent;
   if(previous&&!distinctSubmission){reconcile(previous,entry);previous.parentTitle??=entry.parentTitle;previous.aggregate ||= entry.aggregate;}
   else assessments.push(entry);
   summaryRows.set(entry,previous&&!distinctSubmission?previous:entry);
 }
 // Wraps in a grading table retain the left-hand component column. A fresh
 // weight/row ends the group; the next row's percentage is never borrowed.
 for(let i=0;i<rows.length;i++){
  const row=rows[i];if(consumed.has(i)||row.cells.length<3||nonAssessmentRow(row.text)||!row.cells.some(c=>/^\d+(?:\.\d+)?\s*%$/.test(c.text)))continue;
  for(let j=i+1;j<Math.min(rows.length,i+4);j++){
   const next=rows[j];if(consumed.has(j)||next.page!==row.page||next.column!==row.column||next.heading!==row.heading||rows[j-1].box.y-next.box.y>row.box.height*1.8||/\d+(?:\.\d+)?\s*%/.test(next.text)||/total/i.test(next.text))break;
   if(assessmentTerm.test(row.cells[0].text)&&assessmentTerm.test(next.cells[0].text)&&!/(?:and|or|-)\s*$/i.test(row.cells[0].text))break;
   if(!next.cells.every(c=>row.cells.some(anchor=>Math.abs(anchor.x-c.x)<18)))break;
   for(const c of next.cells){const anchor=row.cells.find(a=>Math.abs(a.x-c.x)<18)!;anchor.text+=' '+c.text;}
   row.originalText??=row.text;
   row.originalBox??={...row.box};
   row.text=row.cells.map(c=>c.text).join('\t');row.method='table';row.box.height=Math.max(row.box.height,row.box.y-next.box.y+next.box.height);consumed.add(j);
  }
 }
 for(let i=0;i<rows.length;i++){
  if(consumed.has(i))continue;
  const row=rows[i];let raw=row.text.replace(/\s+/g,' ').trim();
  const context=`${row.heading||''} ${raw}`;
  if(/(?:contact me|email me).*(?:appointment|virtual meeting|meet)/i.test(raw)&&!negative.test(context)){
   activities.push({kind:'officeHours',title:'Instructor consultation',optional:true,confirmed:false,appointmentOnly:true,evidence:[evidence(row)],quality:{status:'uncertain',reasons:['Contact the instructor to arrange a meeting.']}});continue;
  }
  const courseClock=row===codeRow?syllabusClock(raw):null;
  if(description&&courseClock&&syllabusWeekdays(raw).length){
   activities.push({kind:'seminar',title:'Seminar',optional:false,confirmed:false,schedule:{startDate:state.semester.start,endDate:state.semester.end,weekdays:syllabusWeekdays(raw),...courseClock},evidence:[evidence(row),evidence(description)],quality:{status:'uncertain',reasons:['Verify the teaching dates.']}});
  }
  if((namedTeachingBreak.test(raw)||/\b(?:holiday|no (?:class(?:es)?|lectures|tutorial|seminar)|class(?:es)? cancel)/i.test(raw))&&monthDate.test(raw)){
   const d=parseDates(raw).dates;
   if(d.length){
     const named=namedTeachingBreak.test(raw);
     const sources=[evidence(row)];
     exceptions.push({title:raw.slice(0,150),startDate:d[0],endDate:d.at(-1)!,kind:d.length>1?'break':'cancellation',evidence:sources});
     if(named&&d.length===1){
       const sunday=calendarDay(d[0],-(calendarWeekday(d[0])%7));
       const startDate=sunday<state.semester.start?state.semester.start:sunday;
       const saturday=calendarDay(sunday,6);
       const endDate=saturday>state.semester.end?state.semester.end:saturday;
       if(startDate<=d[0]&&d[0]<=endDate&&!suggestedWeeks.some(s=>s.date===d[0]))suggestedWeeks.push({date:d[0],startDate,endDate,evidence:sources});
     }
   }
   else warnings.push('A calendar exception needs complete dates; check its source.');
   continue;
  }
  if(/\b(?:required reading|read(?:ings)?\s*:|preparation\s*:|read chapter)\b/i.test(raw)&&!negative.test(context)){
   const d=parseDates(raw).dates;
   activities.push({kind:'reading',title:raw.slice(0,150),optional:/optional|suggested/i.test(raw),confirmed:false,dueDate:d.length===1?d[0]:null,evidence:[evidence(row)],quality:quality(d.length===1?'uncertain':'missing',['Reading retained as course preparation.'])});continue;
  }
  if(!assessmentTerm.test(raw)||negative.test(context)||/\b(?:learning objectives|learning outcomes|references|textbooks|books suggested|course description)\b/i.test(row.heading||''))continue;
  if(assessmentFragment.test(raw)||gradingPolicy.test(raw)||nonAssessmentRow(raw)||members(raw).length>1)continue;
  if(/^\s*(?:assessment|evaluation|weight|due date)\s*(?:\t|$)/i.test(row.text))continue;
  // Attach a short wrapped continuation only within this visual block, never the next assessment.
  const sup=rows[i+1]&&rows[i+1].page===row.page&&rows[i+1].column===row.column&&rows[i+1].cells.length===1&&/^(?:st|nd|rd|th)$/i.test(rows[i+1].text.trim())&&rows[i+1].box.height<=row.box.height*0.85;
  const next=sup?rows[i+2]:rows[i+1];let ev=[evidence(row)];
  const alignedNext=next&&next.page===row.page&&next.column===row.column&&next.heading===row.heading&&
    row.box.y>next.box.y&&row.box.y-next.box.y<row.box.height*2.2;
  const examCell=row.cells.find(cell=>/^(?:(?:mid[- ]?term|final)\s+)?(?:exam(?:ination)?|test)\s*\([^)]*$/i.test(cell.text));
  const examWrap=alignedNext&&examCell&&next.box.x>=examCell.x-5&&/\)\s*\.?$/.test(next.text)&&
    next.text.search(monthDate)>=0&&next.text.search(monthDate)<12&&!assessmentTerm.test(next.text);
  if(examWrap){raw+=' '+next.text;ev.push(evidence(next));}
  else if(alignedNext&&!assessmentTerm.test(next.text)&&next.text.length<150&&!/\d+\s*%/.test(raw)&&
    (/\bdue(?: date)?\s*:?\s*$/i.test(raw)&&monthDate.test(next.text)||/^\s*\d+(?:\.\d+)?\s*%\s*$/.test(next.text))&&
    !negative.test(next.text)&&!nonAssessmentRow(next.text)){raw+=' '+next.text;ev.push(evidence(next));}
  if(/dates for the .* (?:quizzes|assignments) are/i.test(raw))continue;
  const academicCells=row.cells.filter(c=>assessmentTerm.test(c.text));
  let academicText=row.method==='table'&&assessmentTerm.test(row.cells[0].text)?row.cells[0].text:academicCells.find(c=>!/^scheduled|registrar/i.test(c.text))?.text??raw;
  const semiParts=academicText.split(/;\s*/);
  const semi=semiParts.filter(c=>assessmentTerm.test(c));
  const semiHasSiblingDates=semiParts.length>1&&semiParts.filter(c=>monthDate.test(c)).length>=2;
  if(semi.length===1&&!semiHasSiblingDates)academicText=semi[0];
  const matchAt=academicText.search(assessmentTerm);
  if(matchAt>0&&monthDate.test(academicText.slice(0,matchAt)))academicText=academicText.slice(matchAt);
  const weights=readWeights(raw);
  const dueText=statedDeadline(academicText);
  const explicitDue=dueText===''&&hasReleaseLabel(academicText)?statedDeadline(raw):dueText;
  const tableTiming=row.tableColumns?.some(column=>column.role==='releaseDate') ?
    row.cells.filter(cell=>tableCellRole(row,cell)==='date').map(cell=>cell.text).join(' ') : undefined;
  // A week/date column is contextual, never a deadline without a due-date heading.
  const scheduleDateColumn=row.cells.length>=3&&(monthDate.test(row.cells[0].text)||
    /^\d{1,2}$/.test(row.cells[0].text.trim())&&monthDate.test(row.cells[1].text));
  const weekOnly=(/\bweek\b/i.test(row.heading||'')||scheduleDateColumn)&&!monthDate.test(academicText);
  const nonDeadline=explicitDue===''||/\b(?:reading schedule|withdrawal)\b/i.test(academicText)&&!explicitDue;
  const inferred=row.cells.length>1&&academicCells.length===1&&row.cells.indexOf(academicCells[0])===0&&!weekOnly?raw:academicText;
  const dateInput=nonDeadline?'':tableTiming??explicitDue??(examWrap?next.text:statedDeadline(inferred)??inferred);
  const rawRelative = useAssessmentDetails && !explicitDue && /\b(?:in|during)\s+(?:(?:your|the|their)\s+)*(?:tutorial|lab(?:oratory)?|seminar)\b/i.test(raw) && /\bweek\s+(?:of|beginning|starting|#?\s*\d{1,2})\b/i.test(raw)
    ? relativeAssessmentTiming(raw.match(/\(([^)]{4,160})\)/)?.[1] ?? raw, parseDates) : undefined;
  const relative = rawRelative ?? (useAssessmentDetails && (explicitDue || tableTiming) ? relativeAssessmentTiming(dateInput, parseDates) : undefined);
  const relativeWeekStarts = relative?.weekNumber ? weeks.get(relative.weekNumber) : undefined;
  if (relative && !relative.weekOf && relativeWeekStarts?.size === 1) relative.weekOf = [...relativeWeekStarts][0];
  const dated=parseDates(relative || useAssessmentDetails && missingDate.test(dateInput) ? '' : dateInput);
  if (relative?.weekNumber && relativeWeekStarts?.size === 1) dated.reasons.push(`Week ${relative.weekNumber} is listed with ${[...relativeWeekStarts][0]}. The exact deadline is unspecified.`);
  const hasDate=dated.dates.length>0;
  if(weekOnly&&!hasDate&&!weights.length&&!explicitDue&&row.tableColumns?.some(column=>column.role==='scheduleDate')&&
    !assessments.some(item=>key(item.title)===key(titleOf(academicText))))continue;
  if(!weights.length&&!hasDate&&!relative&&!missingDate.test(raw)&&!(/\bweek\s+\d+\b/i.test(dueText||''))&&!(/^\s*(?:Assignment|Quiz|Term Test|Midterm|Test|Lab(?:\s+Report)?|Essay|Problem Set)\s+\d+\b/i.test(academicText)))continue;
  if(raw.length>250&&!dueText&&!weights.length)continue;
  let title=titleOf(academicText);
  if(numericAssessmentTitle.test(title)||nonAssessmentRow(title)||!/[\p{L}]{2}/u.test(title))continue;
  if(/presentations?\s*\(papers\s*$/i.test(title)&&/papers due/i.test(raw))title=/first/i.test(raw)?'First paper':/second|final/i.test(raw)?'Second paper':'Paper';
  if(/^(?:achieve|of your|participants|and (?:your|the)|scheduled)\b/i.test(title))continue;
  if(/^(?:worth|of final grade|for in[- ]class|assignment asks|scheduled|examinations?\.|preliminary paper topics|mid[- ]term recess)/i.test(title))continue;
  if(!weights.length&&row.method!=='table'&&/^[a-z]/.test(raw))continue;
  if(row.method!=='table'&&row.cells.length===1&&/^(?:are|is|was|were|be|been|being|has|have|had|will|would|could|should|may|might|must|that|which|who|whom|whose|because|since|while|when|where|if|unless|until|although|though|however|therefore|and|or|but|for|nor|so|yet|to|of|in|on|at|by|from|with|into)\b|^(?:time|hours?|minutes?),/.test(raw))continue;
  if(/:\s*(?:will|is|are|can|may|shall|must)\s+(?:be|have)\s*$/i.test(title))continue;
  if(/^(?:this|the |a |will |there |week |once |students |you |details ||\()|\b(?:will|should|must|can be|is a)\b/i.test(title)&&!/^(?:the )?(?:final|midterm|term test)/i.test(title))continue;
  if(title.length>145||title.split(' ').length>24)continue;
  const aggregate=/\b(?:assignments|quizzes|tests|papers|presentations|reports|participation|attendance|engagement|homework)\b/i.test(title)&&!/(?:\b\d+\b|\bfirst\b|\bsecond\b)/i.test(title)||/\b(?:total|combined|each|best \d|lowest|\d+\s*×|\d+\s*x)\b/i.test(raw);
  const reasons=[...dated.reasons];
  const conflicting=dated.dates.length>1||weights.length>1;
  const dueDate=!weekOnly&&!dated.options.length&&!missingDate.test(dateInput)&&dated.dates.length===1?dated.dates[0]:null;
  const weightPercent=weights.length===1?weights[0]:null;
  if(weekOnly)reasons.push('A schedule week is not an explicit submission deadline.');
  if(conflicting)reasons.push('Several dates or weights need manual selection.');
  if(dueDate===null)reasons.push(missingDate.test(raw)?'Date is explicitly unannounced.':relative?'Deadline depends on the stated week or class meeting.':'Exact deadline is missing or ambiguous.');
  if(weightPercent===null)reasons.push('Individual grading weight is not stated.');
  if(aggregate)reasons.push('Category or aggregate weight; never divided into invented individual weights.');
  let timed:{}={};const clock=syllabusClock(tableTiming??explicitDue??academicText);
  if(dueDate&&clock&&!aggregate&&!nonDeadline){try{const min=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3));timed={start:new Date(instant(dueDate,min(clock.startTime),state.profile.timezone)).toISOString(),end:new Date(instant(dueDate,min(clock.endTime),state.profile.timezone)).toISOString()};}catch{reasons.push('The stated time does not exist in the student timezone.');}}
  const item:DraftAssessment={title,dueDate,weightPercent,aggregate,relativeDeadline:aggregate?undefined:relative,deadlineStatus:dueDate?(tentativeDate.test(raw)?'tentative':'stated'):missingDate.test(dateInput)?'unannounced':dated.dates.length>1||dated.options.length?'ambiguous':'unknown',dateOptions:dueDate||relative?undefined:[...new Set([...dated.dates,...dated.options])].slice(0,20),weightOptions:weights.length>1?weights.slice(0,20):undefined,...timed,evidence:ev,quality:quality(conflicting?'conflicting':dueDate===null||weightPercent===null?'missing':row.method==='table'?'confident':'uncertain',reasons)};
  if(/\b(?:submit|submission|upload|dropbox)\b/i.test(raw))item.submission=raw.slice(0,2000);
  const stripOwnCode=(t:string)=>courseCode&&t.toUpperCase().startsWith(courseCode.toUpperCase()+' ')?t.slice(courseCode.length).replace(/^[\s:–—-]+/,'').trim():t;
  const itemTitleCore=stripOwnCode(item.title);
  const signature=componentSignature(itemTitleCore);
  const matches=assessments.filter(a=>key(stripOwnCode(a.title))===key(itemTitleCore)||signature.split(' ').length>=2&&componentSignature(comparableTitle(stripOwnCode(a.title)))===componentSignature(comparableTitle(itemTitleCore))||
    /^(?:first|second) paper$/i.test(item.title)&&a.title.toLowerCase().startsWith(item.title.split(' ')[0].toLowerCase()+' ')&&/paper/i.test(a.title));
  const previous=matches.length===1?matches[0]:undefined;
  if(previous){
    const distinctSubmission = !previous.aggregate && !item.aggregate && previous.dueDate && item.dueDate && previous.dueDate !== item.dueDate &&
      previous.weightPercent !== null && previous.weightPercent === item.weightPercent;
    if(distinctSubmission)assessments.push(item);
    else {
      if(!previous.aggregate&&!previous.parentTitle&&key(comparableTitle(item.title))===key(previous.title)&&item.weightPercent===previous.weightPercent)
        previous.title=item.title;
      reconcile(previous,item);
    }
  }
  else assessments.push(item);
 }
 // Date-first prose pass: associate a stated deadline only with a unique known
 // component named in the same short visual paragraph. Ambiguous paper references stay unknown.
 for(let i=0;i<rows.length;i++){
  const row=rows[i],next=rows[i+1];
  if(!/\bdue\b/i.test(row.text)||negative.test(row.text+' '+(row.heading||''))||row.method==='table'||row.cells.length!==1||structured.consumed.has(i))continue;
  for(const match of row.text.matchAll(/\b((?:assignment|quiz|problem set|lab report|term test|test|essay)\s+\d+)\s+(?:is\s+)?due\b\s*([^;\t]*)/gi)){
   const continuation=!match[2].trim()&&next&&next.page===row.page&&next.column===row.column&&row.box.y-next.box.y<=24&&!assessmentTerm.test(next.text)&&monthDate.test(next.text);
   if(!continuation)continue;
   const component=assessmentFromEvidence(match[1],null,next.text,parseDates,[evidence(row),evidence(next)]);
   if(!component.dueDate)continue;
   const old=assessments.find(a=>key(a.title)===key(component.title));
   if(old){
    const distinct=!old.aggregate&&!component.aggregate&&old.dueDate&&component.dueDate&&old.dueDate!==component.dueDate&&old.weightPercent!==null&&old.weightPercent===component.weightPercent;
    if(distinct)assessments.push(component);else reconcile(old,component);
   }else assessments.push(component);
  }
 }
 // Explicit per-item statements can contradict a table even when the table is
 // clearer. Retain the contradiction rather than selecting the convenient weight.
 for(const row of rows){
  const per=row.text.match(/\b(?:each|apiece)\b.{0,35}?(\d+(?:\.\d+)?)\s*%/i);
  if(!per||negative.test(row.text+' '+(row.heading||'')))continue;
  const family=row.text.match(/\b(midterms?|quizzes|tests?|assignments?)\b/i)?.[1]?.replace(/s$/,'');if(!family)continue;
  for(const a of assessments.filter(a=>new RegExp(`^${family}\\s+\\d+`,'i').test(a.title)))if(a.weightPercent!==null&&a.weightPercent!==Number(per[1])){reconcile(a,{title:a.title,dueDate:null,weightPercent:Number(per[1]),evidence:[evidence(row)]});}
 }
 for(const abbreviated of assessments.filter(row=>/^(?:first|second) paper$/i.test(row.title)&&row.weightPercent===null)){
  const matches=assessments.filter(row=>row!==abbreviated&&row.title.toLowerCase().startsWith(abbreviated.title.split(' ')[0].toLowerCase()+' ')&&/\bpaper\b/i.test(row.title));
  if(matches.length!==1)continue;
  reconcile(matches[0],abbreviated);assessments.splice(assessments.indexOf(abbreviated),1);
 }
 for(const a of assessments){
  const lead=a.evidence?.[0]?.text||'';
  if(/\b(?:extra credit|bonus (?:assignment|quiz|project|marks)|optional assessment)\b/i.test(lead))a.optional=true;
  if (!useAssessmentWindows || a.aggregate || a.dueDate) continue;
  const sourceIndex = rows.findIndex(row => row.page === a.evidence?.[0]?.page && row.originalText === lead);
  const source = rows[sourceIndex];
  if (source?.cells.length > 1 && rows.slice(Math.max(0, sourceIndex - 2), sourceIndex).some(row =>
    row.page === source.page && row.cells.length === 1 && /\boptional (?:practice |review )?sets?\b/i.test(row.text))) a.optional = true;
  if (!/^final exam(?:ination)?$/i.test(a.title) || a.dateOptions?.length) continue;
  const examNotice = rows.find((row, i) => /^final exam(?:ination)?\s*:?$/i.test(row.text.trim()) &&
    rows[i + 1]?.page === row.page && row.box.y - rows[i + 1].box.y <= 25 &&
    /\bscheduled by (?:the )?(?:university|registrar|exams? office)\b/i.test(rows[i + 1].text) &&
    /\b(?:between|during|exam(?:ination)? period)\b/i.test(rows[i + 1].text));
  if (examNotice) {
    a.deadlineStatus = 'unannounced';
    a.evidence = uniqueSourceEvidence([evidence(rows[rows.indexOf(examNotice) + 1]), evidence(examNotice), ...(a.evidence ?? [])]).slice(0, 30);
  }
 }
 linkNumberedAssessments(rows,assessments,parseDates,windows?.consumed,useDateFirstTests);
 linkAssessmentBreakdowns(rows,assessments,parseDates,reconcile);
 linkNamedDeadlines(rows,assessments,parseDates,reconcile);
 linkWrappedNamedDeadlines(rows,assessments,parseDates,reconcile);
 if(useProseDeadlines)linkAssessmentProseDeadlines(rows,assessments,parseDates,reconcile);
 flexibleAssessments(rows,assessments,parseDates);
 for(const {alias,assessment} of summary.aliases){
   const component=summaryRows.get(assessment)!;
   const placeholder=assessments.find(row=>row!==component&&key(row.title)===key(alias)&&!row.aggregate&&
     (!row.parentTitle||key(row.parentTitle)===key(component.parentTitle??'')));
   if(placeholder){reconcile(component,placeholder);assessments.splice(assessments.indexOf(placeholder),1);}
 }
 linkRecurringAssessments(rows,assessments,parseDates,reconcile);
 linkAssessmentSchedules(rows,assessments,parseDates,reconcile);
 if(useAssessmentDetails)linkAssessmentDetails(rows,assessments,parseDates,reconcile);
 reconcileScheduleAliases(assessments);
 relateAssessmentGroups(assessments);
 splitMultiDateMilestones(assessments);
 disambiguateDistinctSubmissions(assessments);
 const policyExtraction = extractGradingPolicyWithRows(rows);
 const extractedPolicy = policyExtraction?.policy ?? points?.policy;
 if (extractedPolicy) details.gradingPolicy = extractedPolicy;
 // When an executable multi-scheme policy (e.g. Option A / Option B) is extracted,
 // remove spurious aggregate rows that came solely from the alternative-scheme summary bullets
 // so the draft does not double-count Option A and Option B components alongside the real assessments.
 if (policyExtraction && extractedPolicy?.executable && (extractedPolicy.schemes?.length ?? 0) >= 2 && policyExtraction.schemeRowTexts.size > 0) {
   for (let i = assessments.length - 1; i >= 0; i--) {
     const a = assessments[i];
     if (!a.aggregate) continue;
     const ev = a.evidence ?? [];
     if (useAssessmentWindows && assessments.some(child => child.parentTitle && key(child.parentTitle) === key(a.title))) continue;
     if (useAssessmentWindows && !a.flexible && a.weightPercent !== null) {
       const linked = assessments.filter(group => group !== a && group.aggregate && group.weightPercent === a.weightPercent &&
         assessments.some(child => child.parentTitle && key(child.parentTitle) === key(group.title)) &&
         corroboratesBestOfGroup(a, group, extractedPolicy.schemes!));
       if (linked.length === 1) {
         linked[0].evidence = uniqueSourceEvidence([...(linked[0].evidence ?? []), ...ev]).slice(0, 30);
         assessments.splice(i, 1);
         continue;
       }
     }
     if (ev.length > 0 && ev.every(e => policyExtraction.schemeRowTexts.has(e.text))) {
       assessments.splice(i, 1);
       if (!assessments.some(other => other.aggregate && key(other.title) === key(a.title))) {
         for (const child of assessments) if (child.parentTitle && key(child.parentTitle) === key(a.title)) child.parentTitle = undefined;
       }
     }
   }
 }
 // Remove sentence-fragment noise (e.g. ". These are the Option B weights ...") that slipped into assessments.
 for (let i = assessments.length - 1; i >= 0; i--) {
   const t = assessments[i].title.trim();
   if (numericAssessmentTitle.test(t) || nonAssessmentRow(t) || /^[.,;:!?]/.test(t) ||
       /\b(?:option\s+[ab]\s+weights|does\s+not\s+create|transfers?\s+to\s+the\s+final)\b/i.test(t) ||
       /:\s*(?:will|is|are|can|may|shall|must)\s+(?:be|have)\s*$/i.test(t) ||
       /^(?:are|is|was|were|because|the|than|valued at|grade|final grade|course grade|overall grade|total grade|laboratory is|exam date:|final exam(?:ination)? (?:date and time|weighting)|each\s+[\w\s]{1,25}\s+is|on-campus,\s+in-person,\s+timed\s+exam)\s*$/i.test(t) ||
       (assessments[i].weightPercent === null && /^final$/i.test(t)) ||
       /^(?:for|be|email|assignments\s+are|examination\s+period|and|or|to|of|with|if|that|which|students?|you|your|each|all|this|these|will|must|can|may|should|than|valued)\b|^time,/.test(t)) {
     assessments.splice(i, 1);
   }
 }
 const scheme=text.match(/\b(?:alternative|alternate) (?:grading|weighting) (?:scheme|option|plan)|(?<!formal\s)\b(?:grading|weighting) (?:schemes|options)\b|\b(?:scheme|option)\s+[AB12]\s*:/i);
 if(isCoursePassFail(knowledge, assessments))details.gradingMode='passFail';
 else if(extractedPolicy?.executable){
  details.gradingMode='weighted';
  for(const assessment of assessments){
   if(assessment.weightOptions?.length){
    assessment.weightOptions=undefined;
    if(!assessment.dateOptions?.length)assessment.quality={status:'confident',reasons:[]};
   }
  }
 }
 else if(points||scheme||gradeFormula.test(text)||knowledge.some(f=>f.kind==='grading'&&gradingPolicy.test(f.text)))details.gradingMode='informational';
 if(details.gradingMode==='informational')for(const assessment of assessments){
   if(assessment.weightPercent!==null)assessment.informational=true;
   if(assessment.weightOptions?.length){assessment.weightOptions=undefined;if(!assessment.dateOptions?.length)assessment.quality={status:'uncertain',reasons:['Different grading schemes give different weights. See the syllabus for the rules.']};}
 }
 if(term&&!term.includes(state.semester.start.slice(0,4))&&!term.includes(state.semester.end.slice(0,4)))warnings.push(`Document term (${term}) may differ from the selected semester. Review dates before confirming.`);
 const matchingCourses = courseCode ? state.courses.filter(course => academicTitleKey(course.code) === academicTitleKey(courseCode)) : [];
 details.people = courseContacts(rows, activities, matchingCourses.length === 1 ? matchingCourses[0].details?.people : undefined);
 const activityRows=new Map<string,DraftActivity>();
 for(const activity of activities){
  const id=JSON.stringify([activity.kind,key(activity.title),activity.section,activity.optional,!!activity.appointmentOnly,activity.contactId,activity.person,activity.location,activity.dueDate??null,activity.schedule??null]);
  const previous=activityRows.get(id);
  if(previous){
   previous.evidence=uniqueSourceEvidence([...(previous.evidence||[]),...(activity.evidence||[])]).slice(0,30);
   previous.location??=activity.location;previous.person??=activity.person;
  }else activityRows.set(id,activity);
 }
 const uniqueActivities=disambiguateDistinctActivities([...activityRows.values()].slice(0,200));

 return {courseCode,courseCodeOptions,courseName,details,assessments:assessments.slice(0,150),activities:uniqueActivities,exceptions,suggestedWeeks,knowledge,warnings};
}

function isCoursePassFail(knowledge: NonNullable<SyllabusDraft['knowledge']>, assessments: DraftAssessment[]): boolean {
  const passFailPattern = /\b(?:pass\s*[/–-]\s*fail|credit\s*[/–-]\s*no\s+credit|satisfactory\s*[/–-]\s*unsatisfactory|cr\s*\/\s*nc)\b/i;
  const courseScoped = /\b(?:(?:this|the)\s+course|(?:final|course)\s+(?:grade|mark|evaluation)|grading\s*(?:mode|basis|scale|system))\b.{0,55}\b(?:pass\s*[/–-]\s*fail|credit\s*[/–-]\s*no\s+credit|satisfactory\s*[/–-]\s*unsatisfactory|cr\s*\/\s*nc)\b|\b(?:graded|evaluated|assessed)\s+(?:strictly\s+|solely\s+|entirely\s+)?(?:on\s+a\s+)?(?:pass\s*[/–-]\s*fail|credit\s*[/–-]\s*no\s+credit|satisfactory\s*[/–-]\s*unsatisfactory)\s+basis\b/i;
  const componentScoped = /\b(?:this|each|the|one|an?)\s+(?:assignment|exercise|section|submission|quiz|lab|component|activity|worksheet|journal|essay|report|project|task|portion|part|module|discussion)\b.{0,45}\bpass\s*[/–-]\s*fail\b|\bpass\s*[/–-]\s*fail\s+(?:exercise|assignment|component|quiz|lab|activity|submission|section)\b|\(\s*pass\s*[/–-]\s*fail(?:\s+grading)?\s*\)|^\s*(?:[•▪◦·⁃●*o-]\s*)?[^.]{0,120}\b\d+(?:\.\d+)?\s*%[^.]{0,60}\bpass\s*[/–-]\s*fail\b|^\s*(?:[•▪◦·⁃●*o-]\s*)?[^.]{0,120}\bpass\s*[/–-]\s*fail\b[^.]{0,40}\b\d+(?:\.\d+)?\s*%/i;

  const gradingNotes = knowledge.filter(f => f.kind === 'grading' && passFailPattern.test(f.text));
  if (!gradingNotes.length) return false;
  if (gradingNotes.some(f => courseScoped.test(f.text) && !componentScoped.test(f.text))) return true;

  const topWeighted = assessments.filter(a => !a.parentTitle && a.weightPercent !== null && a.weightPercent > 0);
  const weightSum = topWeighted.reduce((sum, a) => sum + (a.weightPercent ?? 0), 0);
  if (topWeighted.length >= 2 && weightSum >= 50) return false;

  return gradingNotes.some(f => !componentScoped.test(f.text));
}

function reconcile(previous:DraftAssessment,item:DraftAssessment){
 const previousDates=previous.dueDate?[previous.dueDate]:previous.dateOptions??[];
 const incomingDates=item.dueDate?[item.dueDate]:item.dateOptions??[];
 const dateConflict=previous.deadlineStatus==='conflicting'||item.deadlineStatus==='conflicting'||
   !!(previous.dueDate||item.dueDate)&&previousDates.length>0&&incomingDates.length>0&&
   !previousDates.some(date=>incomingDates.includes(date));
 const weightConflict=previous.weightPercent!==null&&item.weightPercent!==null&&previous.weightPercent!==item.weightPercent;
 previous.evidence=uniqueSourceEvidence([...(previous.evidence||[]),...(item.evidence||[])]).slice(0,30);
 if(dateConflict){
  previous.dateOptions=[...new Set([...previousDates,...incomingDates])].slice(0,20);
  previous.dueDate=null;previous.start=undefined;previous.end=undefined;previous.deadlineStatus='conflicting';
 }else if(!previous.dueDate&&item.dueDate){
  previous.dueDate=item.dueDate;previous.deadlineStatus=item.deadlineStatus??'stated';previous.start=item.start;previous.end=item.end;
  previous.dateOptions=undefined;
 }else if(!previous.dueDate&&incomingDates.length){
  previous.dateOptions=[...new Set([...previousDates,...incomingDates])].slice(0,20);
  previous.deadlineStatus='ambiguous';
 }
 if(previous.dueDate&&previous.dueDate===item.dueDate&&item.deadlineStatus==='tentative')previous.deadlineStatus='tentative';
 if(!previous.dueDate&&previous.deadlineStatus==='unknown'&&item.deadlineStatus==='unannounced')previous.deadlineStatus='unannounced';
 if(!previous.dueDate && item.relativeDeadline) previous.relativeDeadline??=item.relativeDeadline;
 if(previous.dueDate || previous.deadlineStatus==='unannounced') previous.relativeDeadline=undefined;
 if(weightConflict||previous.weightOptions?.length||item.weightOptions?.length){
  previous.weightOptions=[...new Set([...(previous.weightOptions||[]),...(item.weightOptions||[]),previous.weightPercent,item.weightPercent].filter((weight):weight is number=>weight!==null))].slice(0,20);
  previous.weightPercent=null;
 }else previous.weightPercent??=item.weightPercent;
 if(dateConflict||weightConflict||item.quality?.status==='conflicting')previous.quality={status:'conflicting',reasons:['Source passages disagree on the deadline or weight. Review the choices and evidence.']};
 else if(previous.dueDate&&previous.weightPercent!==null&&previous.quality?.status!=='conflicting')previous.quality={status:'uncertain',reasons:[]};
 previous.submission??=item.submission;
 if(item.releaseDate) {
  if(previous.releaseDate===undefined)previous.releaseDate=item.releaseDate;
  else if(previous.releaseDate!==item.releaseDate)previous.releaseDate=null;
 }
 if(previous.releaseDate&&previous.dueDate&&previous.releaseDate>previous.dueDate)previous.releaseDate=null;
}

function reconcileScheduleAliases(assessments: DraftAssessment[]) {
 const ordinals = ['one','two','three','four','five','six','seven','eight','nine','ten'];
 const alias = (item: DraftAssessment) => {
  const schedule = item.evidence?.[0] && (/\b(?:week|schedule|topics?)\b/i.test(item.evidence[0].heading??'') ||
    /^wk\s*\d+\b/i.test(item.evidence[0].text));
  const topicTest = schedule && item.title.match(/\b(?:term )?test\s*#?\s*\d+$/i)?.[0];
  const title = (topicTest || item.title)
    .replace(/\s*\(\s*(?:chs?\.?|chapters?|covers?|topics?|units?|weeks?|lectures?)[^)]*\)\s*$/i, '')
    .replace(/\s*[–—-]\s*$/, '')
    .replace(/\s+(?:examination|exam|test)$/i,'')
    .replace(/\b(report|assignment|test|quiz|essay)\s+(one|two|three|four|five|six|seven|eight|nine|ten)\b/gi,
      (_, family: string, ordinal: string) => family + ' ' + (ordinals.indexOf(ordinal.toLowerCase())+1));
  return title.match(/^(?:(?:term )?test|report|assignment|quiz|essay|mid[- ]?term)\s*#?\s*\d+\b|^mid[- ]?term$|^final$/i)?.[0].replace(/^term\s+/i,'').replace(/[\s#-]/g,'').toLowerCase();
 };
 const weighted = assessments.filter(item=>!item.aggregate&&item.weightPercent!==null);
 for(const entry of [...assessments]){
  if(entry.weightPercent!==null||(!entry.dueDate&&entry.deadlineStatus!=='unannounced')||!entry.evidence?.length)continue;
  const identity=alias(entry);
  if(!identity)continue;
  const options=weighted.filter(item=>item!==entry&&identity===alias(item)&&
    (entry.dueDate ? (!item.dueDate || item.dueDate===entry.dueDate) : !item.dueDate)&&
    (!item.parentTitle||!entry.parentTitle||key(item.parentTitle)===key(entry.parentTitle)));
  if(options.length!==1)continue;
  const [target]=options;
  if(entry.aggregate && !/\b(?:week|schedule|topics?)\b/i.test(entry.evidence[0].heading??'')&&
    !/^wk\s*\d+\b/i.test(entry.evidence[0].text))continue;
  reconcile(target,entry);
  target.parentTitle??=entry.parentTitle;
  assessments.splice(assessments.indexOf(entry),1);
 }
}

function splitMultiDateMilestones(assessments: DraftAssessment[]) {
  const additions: DraftAssessment[] = [];
  const monthDateGlobal = new RegExp(monthDate.source, 'gi');
  for (const row of assessments) {
    if (row.aggregate || row.parentTitle || row.deadlineStatus === 'conflicting' || !row.dateOptions || row.dateOptions.length < 2) continue;
    // Find a SINGLE evidence passage that lists >= 2 distinct dates (never split cross-passage conflicts!).
    const multiDatePassage = (row.evidence ?? []).find(e => {
      const text = e.text;
      // Do not split explicit uncertainty / alternatives ("either Oct 10 or Oct 12")
      if (/\b(?:either|or\s+alternatively|tentatively)\b[^.!?;]*\bor\b/i.test(text)) return false;
      const dateMatches = text.match(monthDateGlobal);
      if (!dateMatches || dateMatches.length < 2) return false;
      // Reject simple "Oct 10 or Oct 12" alternative without commas/semicolons/milestone cues
      if (/\bor\b/i.test(text) && !/[,;]|\band\b|\b(?:milestones?|parts?|deliverables?|phases?|stages?|proposal|draft|final)\b/i.test(text)) {
        return false;
      }
      return /\b(?:due|deadlines?|submissions?|milestones?|parts?|deliverables?|phases?|stages?|cumulative|project|proposal|draft|final|reports?)\b/i.test(text) &&
        /(?:\band\b|[,;])/i.test(text);
    });
    if (!multiDatePassage) continue;
    const dates = [...new Set(row.dateOptions)].sort();
    if (dates.length < 2) continue;
    // Attempt to extract clean milestone labels preceding each date in the passage (e.g. "Proposal Oct 2, Draft Nov 6, Final Dec 4")
    const labels: Array<string | undefined> = [];
    const passage = multiDatePassage.text;
    const rawDateMatches = [...passage.matchAll(monthDateGlobal)];
    if (rawDateMatches.length === dates.length) {
      let prevEnd = 0;
      for (const m of rawDateMatches) {
        const before = passage.slice(prevEnd, m.index).replace(/^[\s,;:–—-]+/, '').replace(/\b(?:due|on|by)\s*$/i, '').trim();
        const seg = before.split(/[,;:]|\band\b/i).at(-1)?.trim() ?? '';
        const candidate = seg && seg.length >= 3 && seg.length <= 40 && !/\b(?:cumulative|project|worth|\d+%)\b/i.test(seg) && /^[A-Za-z]/.test(seg)
          ? seg.replace(/\s+/g, ' ')
          : undefined;
        labels.push(candidate);
        prevEnd = (m.index ?? 0) + m[0].length;
      }
    }
    const useLabels = labels.length === dates.length && labels.every(Boolean) && new Set(labels.map(l => l!.toLowerCase())).size === dates.length;
    row.aggregate = true;
    row.dueDate = null;
    row.dateOptions = undefined;
    row.start = undefined;
    row.end = undefined;
    row.deadlineStatus = 'unknown';
    row.quality = { status: row.weightPercent === null ? 'missing' : 'confident', reasons: [] };
    dates.forEach((d, idx) => {
      additions.push({
        title: `${row.title} (${useLabels ? labels[idx] : `Part ${idx + 1}`})`,
        parentTitle: row.title,
        dueDate: d,
        weightPercent: null,
        deadlineStatus: 'stated',
        evidence: row.evidence,
        quality: { status: 'confident', reasons: [] },
      });
    });
  }
  assessments.push(...additions);
}

function disambiguateDistinctActivities(activities: DraftActivity[]): DraftActivity[] {
  const dayShort = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const groups = new Map<string, DraftActivity[]>();
  for (const act of activities) {
    const k = [act.kind, academicTitleKey(act.title), act.section || ''].join(':');
    const list = groups.get(k) ?? [];
    list.push(act);
    groups.set(k, list);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const usedTitles = new Set<string>();
    list.forEach((act, idx) => {
      let suffix = '';
      if (act.person && !act.title.toLowerCase().includes(act.person.toLowerCase())) {
        suffix = act.person;
      } else if (act.schedule?.weekdays.length) {
        const days = act.schedule.weekdays.map(d => dayShort[d - 1] ?? `D${d}`).join('/');
        suffix = `${days} ${act.schedule.startTime}`;
      } else if (act.location) {
        suffix = act.location.slice(0, 30);
      } else {
        suffix = `${idx + 1}`;
      }
      let candidate = `${act.title} (${suffix})`.slice(0, 150);
      if (usedTitles.has(academicTitleKey(candidate))) {
        candidate = `${act.title} (${suffix} #${idx + 1})`.slice(0, 150);
      }
      usedTitles.add(academicTitleKey(candidate));
      act.title = candidate;
    });
  }
  return activities;
}

function disambiguateDistinctSubmissions(assessments: DraftAssessment[]) {
  const byTitle = new Map<string, DraftAssessment[]>();
  for (const row of assessments) {
    if (row.aggregate) continue;
    const k = key(row.title);
    const list = byTitle.get(k) ?? [];
    list.push(row);
    byTitle.set(k, list);
  }
  for (const list of byTitle.values()) {
    if (list.length < 2) continue;
    const dated = list.filter(r => r.dueDate);
    if (dated.length === list.length && new Set(dated.map(r => r.dueDate)).size === list.length) {
      dated.sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
      dated.forEach((row, idx) => {
        row.title = `${row.title} ${idx + 1}`;
      });
    }
  }
}
