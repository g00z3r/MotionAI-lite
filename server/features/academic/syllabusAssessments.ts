import type { AcademicDocumentFact, DraftAssessment, SourceEvidence } from '../../../shared/types';
import { instant } from '../../../shared/calendarTime';
import { rowEvidence, tableCellRole, type PdfRow } from './pdfLayout';
import { datePattern, syllabusDates, unannounced } from './syllabusDates';
import { syllabusClock } from './syllabusActivities';

type ParseDates = (text:string)=>ReturnType<typeof syllabusDates>;
const weightPattern=/\b(\d{1,3}(?:\.\d+)?)\s*(?:%|percent\b)/gi;
export const readWeights=(text:string)=>[...new Set([...text.matchAll(weightPattern)].map(match=>Number(match[1])).filter(value=>value<=100))];
const isBullet=(text:string)=>/^\s*[-–—•▪◦·⁃]\s+/u.test(text);
const titleText=(text:string)=>text.replace(/^\s*(?:\d+[.)]\s+|[-–—•▪◦·⁃]\s+)/u,'').replace(/[,:.\s]+$/,'').trim().slice(0,150);
const assessmentSection=/\b(?:assessment|evaluation|grading|grade components?|course requirements)\b/i;
const gradedName=/\b(?:quizzes|assignments?|labs?|papers?|exams?|essays?|participation|homework|exercises|projects?|test|midterm|reports?|presentations?|blueprint|portfolios?)\b/i;
const nextTo=(a:PdfRow,b:PdfRow)=>a.page===b.page&&a.column===b.column&&a.box.y-b.box.y<=Math.max(24,a.box.height*2.2)&&a.box.y>=b.box.y;
export const tentativeDate=/\b(?:tentative(?:ly)?|provisional(?:ly)?|subject to change)\b/i;
export const gradingPolicy=/\b(?:alternat(?:e|ive) (?:grading|weighting)|(?:scheme|option)\s+[AB12](?=\s*:)|better of (?:the |these )?(?:two|both|schemes)|whichever (?:is higher|gives (?:the )?higher)|drop(?:ped|ping)?\s+(?:the\s+)?lowest|lowest\s+\w+\s+(?:will be|is)\s+dropped|(?:weight|marks?)\b.{0,95}\b(?:transfer(?:red)?|reallocat\w*|redistribut\w*|replaced)|(?:transfer\w*|redistribut\w*|reallocat\w*)\b.{0,60}\bweight|optional project\b.{0,90}\bweight)\b/i;
export const assessmentFragment=/^(?:allowed\b|permitted\b|responsible\b|calculated\b|except\b|and\b|or\b|(?:the\s+)?(?:tentative\s+)?(?:test|exam|assessment|quiz) dates?\s+(?:are|is|will be)\b)|\b(?:are|is)\s+(?:allowed|permitted)\b/i;

export function assessmentFromEvidence(title:string, weightPercent:number|null, when:string, parseDates:ParseDates, evidence:SourceEvidence[], aggregate=false):DraftAssessment {
  const parsed=parseDates(when);
  const options=[...new Set([...parsed.dates,...parsed.options])].slice(0,20);
  const dueDate=!aggregate&&parsed.dates.length===1&&!parsed.options.length&&!unannounced.test(when)?parsed.dates[0]:null;
  const deadlineStatus=dueDate?(tentativeDate.test(when)?'tentative':'stated'):unannounced.test(when)?'unannounced':options.length?'ambiguous':'unknown';
  return {title,weightPercent,dueDate,aggregate,evidence,deadlineStatus,dateOptions:dueDate?undefined:options,
    quality:{status:dueDate&&weightPercent!==null?'confident':options.length&&!aggregate?'uncertain':'missing',reasons:parsed.reasons}};
}

export function structuredAssessments(rows:PdfRow[], parseDates:ParseDates, timezone:string) {
  const assessments:DraftAssessment[]=[], consumed=new Set<number>();
  for(let i=0;i<rows.length;i++){
    if(consumed.has(i))continue;
    const row=rows[i],roles=row.tableColumns?.map(c=>c.role);
    if(gradingPolicy.test(row.text)||assessmentFragment.test(row.text))continue;
    if(roles?.includes('date')&&roles.includes('weight')){
      const title=row.cells.find(cell=>tableCellRole(row,cell)==='title')?.text;
      const date=row.cells.filter(cell=>tableCellRole(row,cell)==='date').map(cell=>cell.text).join(' ');
      const weights=readWeights(row.cells.filter(cell=>tableCellRole(row,cell)==='weight').map(cell=>cell.text).join(' '));
      if(!title||isBullet(title)||assessmentFragment.test(title)||/^(?:method of assessment|assessment|assignment|component|evaluation|item|task|total)\s*$/i.test(title))continue;
      if(row.cells.length<2||(!datePattern.test(date)&&!unannounced.test(date)&&!weights.length)||title.length>100)continue;
      const children:{row:PdfRow;title:string;weight:number|null}[]=[], dates:{row:PdfRow;text:string}[]=[];
      let j=i+1;
      if(!date&&weights.length===1)for(;j<Math.min(rows.length,i+24);j++){
        const part=rows[j];
        if(!nextTo(rows[j-1],part)||part.tableColumns!==row.tableColumns)break;
        const label=part.cells.find(cell=>tableCellRole(part,cell)==='title')?.text;
        const value=part.cells.filter(cell=>tableCellRole(part,cell)==='date').map(cell=>cell.text).join(' ');
        if((label&&!isBullet(label))||(!label&&!datePattern.test(value)))break;
        if(label)children.push({row:part,title:titleText(label),weight:readWeights(part.cells.filter(cell=>tableCellRole(part,cell)==='weight').map(cell=>cell.text).join(' '))[0]??null});
        if(datePattern.test(value))dates.push({row:part,text:value});
      }
      if(children.length){
        const group=assessmentFromEvidence(titleText(title),weights[0],date,parseDates,[rowEvidence(row),...rows.slice(i+1,j).map(rowEvidence)].slice(0,30),true);
        assessments.push(group);
        const aligned=children.length===dates.length&&children.every((child,index)=>Math.abs(child.row.box.y-dates[index].row.box.y)<=child.row.box.height*1.45);
        for(let k=0;k<children.length;k++){
          const child=children[k],dateCell=aligned?dates[k]:undefined;
          const evidence=[rowEvidence(child.row),...(dateCell&&dateCell.row!==child.row?[rowEvidence(dateCell.row)]:[])];
          // Inside one parent table cell a bare percentage may apply to several
          // preceding items. Only explicit prose corroborates an individual share.
          const label=rows.findIndex((candidate,n)=>n>=j&&titleText(candidate.text).toLowerCase()===child.title.toLowerCase()&&
            rows.slice(n+1,n+6).some(line=>line.page===candidate.page&&/\b(?:worth|of (?:the )?final grade)\b/i.test(line.text)&&readWeights(line.text).includes(child.weight??-1)));
          if(label>=0)evidence.push(...rows.slice(label,label+6).map(rowEvidence));
          assessments.push({...assessmentFromEvidence(child.title,label>=0?child.weight:null,dateCell?.text||'',parseDates,evidence),parentTitle:group.title});
        }
        for(let n=i;n<j;n++)consumed.add(n);
        continue;
      }
      if(weights.length<=1){
        const repeated=/^\d+\s*[x×](?:\s|[A-Z])/i.test(title);
        const evidence=[rowEvidence(row)],labels=[title];
        if(repeated&&!datePattern.test(date))for(let k=i+1;k<Math.min(rows.length,i+4);k++){
          const next=rows[k];
          if(!nextTo(rows[k-1],next)||next.tableColumns!==row.tableColumns||readWeights(next.text).length||datePattern.test(next.text))break;
          const label=next.cells.find(cell=>tableCellRole(next,cell)==='title')?.text;
          if(label)labels.push(label);
          evidence.push(rowEvidence(next));consumed.add(k);
        }
        const assessment=assessmentFromEvidence(titleText(labels.join(' ')),weights[0]??null,date,parseDates,evidence,repeated);
        if(date&&!datePattern.test(date)&&!unannounced.test(date))assessment.submission=date;
        const clock=assessment.dueDate?syllabusClock(date):null;
        if(assessment.dueDate&&clock)try{
          const minutes=(time:string)=>Number(time.slice(0,2))*60+Number(time.slice(3));
          assessment.start=new Date(instant(assessment.dueDate,minutes(clock.startTime),timezone)).toISOString();
          assessment.end=new Date(instant(assessment.dueDate,minutes(clock.endTime),timezone)).toISOString();
        }catch{
          assessment.start=undefined;assessment.end=undefined;
          assessment.quality?.reasons.push('The stated time does not exist in the student timezone.');
        }
        assessments.push(assessment);
        consumed.add(i);
      }
      continue;
    }
    const explicit=row.text.match(/^\s*(?:\d+[.)]\s+|[-•▪]\s+)(.{2,100}?)\s*[:,]?\s+(\d{1,3}(?:\.\d+)?)\s*%\s*([\s\S]*)$/);
    if(!explicit||!assessmentSection.test(row.heading||'')||Number(explicit[2])>100)continue;
    const title=titleText(explicit[1]),weight=Number(explicit[2]);
    if(!title||!gradedName.test(title)&&!explicit[3].match(/^[,\s]*(?:due|\()/i))continue;
    const following=rows[i+1];
    const continuation=following&&nextTo(row,following)&&/^(?:and\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*\s+\d/i.test(following.text);
    const statement=(explicit[3]+(continuation?' '+following.text:'')).replace(/^\s*\([^)]{0,120}\)/,'');
    const timing=statement.split(/\bvia\b|[.!?]\s+(?=[A-Z])/i)[0];
    const assessmentEvidence=[rowEvidence(row),...(continuation?[rowEvidence(following)]:[])];
    const dates=parseDates(timing).dates;
    const repeating=explicit[3].match(/\(\s*(\d+)\s+([\p{L} -]+?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*%/iu);
    const aggregate=!!repeating||dates.length>1||/^(?:participation|engagement|attendance|assignments|quizzes|homework)\b/i.test(title);
    const parent=assessmentFromEvidence(title,weight,timing,parseDates,assessmentEvidence,aggregate);
    assessments.push(parent);
    if(repeating&&Number(repeating[1])===dates.length&&dates.length<=12&&Math.abs(Number(repeating[3])*dates.length-weight)<0.01){
      const singular=title.replace(/(?:ies|sses|s)$/i,ending=>ending==='ies'?'y':ending.slice(0,-1));
      dates.forEach((date,index)=>assessments.push({...assessmentFromEvidence(`${singular} ${index+1}`,Number(repeating[3]),date,parseDates,assessmentEvidence),parentTitle:title}));
    }else if(dates.length===2){
      const block=[row];
      for(let j=i+1;j<Math.min(rows.length,i+15)&&rows[j].page===row.page&&rows[j].heading===row.heading&&!/^\s*\d+[.)]\s/.test(rows[j].text);j++)block.push(rows[j]);
      const prose=block.map(r=>r.text).join(' ');
      const name=prose.match(/(?:first (?:is|phase|part)|first step).{0,85}?[“"]([^”"]{3,75})[”"]/i)?.[1];
      if(name&&/\b(?:phases|parts|steps)\b/i.test(prose)){
        const firstTitle=name.replace(/^\p{L}/u,c=>c.toUpperCase());
        const phaseEvidence=block.map(rowEvidence);
        const first=assessmentFromEvidence(firstTitle,null,dates[0],parseDates,phaseEvidence);
        const proseDate=parseDates(prose.match(/\b(?:this\s+)?(?:\w+\s+)?(?:is|will be) due\s+([^.!?]+)/i)?.[1]||'').dates[0];
        if(proseDate&&proseDate!==first.dueDate){
          first.dateOptions=[dates[0],proseDate];first.dueDate=null;first.deadlineStatus='conflicting';
          first.quality={status:'conflicting',reasons:['The project summary and phase description give different deadlines.']};
        }
        assessments.push({...first,parentTitle:title},{...assessmentFromEvidence(`${title.slice(0,147)} 2`,null,dates[1],parseDates,phaseEvidence),parentTitle:title});
      }
    }
    consumed.add(i);
    if(continuation)consumed.add(i+1);
  }
  return {assessments,consumed};
}

export const gradeFormula=/\b(?:grade|score|total)\s*[:=]\s*(?:min|max)\s*\(|\b(?:grade|marks?|points?)\b.{0,60}\b(?:capped at|points? available across|whichever is higher)\b/i;

export function extractSourceNotes(rows:PdfRow[]):AcademicDocumentFact[] {
  const facts:AcademicDocumentFact[]=[];
  for(let i=0;i<rows.length;i++){
    const row=rows[i],text=row.text;
    const grading=gradingPolicy.test(text)||gradingPolicy.test(row.heading||'')||/\b(?:pass\s*[/–-]\s*fail|best\s+(?:\d+|of)|drop(?:ped)?\s+(?:the\s+)?lowest|lowest\s+\w+\s+(?:will be|is)\s+dropped|bonus\s+(?:marks?|points?|grades?|credit)|extra credit|grading (?:schemes?|options?)|(?:alternative|alternate)\s+(?:grading|weighting|assessment)|(?:weight|marks?)\b.{0,65}\b(?:transfer|reallocat|redistribut)|\d+\s+[\p{L} -]+?\s*[x×]\s*\d+(?:\.\d+)?\s*%)\b/iu.test(text)
      ||/\b(?:participation|attendance)\b.{0,50}\b(?:mandatory|required)\b/i.test(text)||gradeFormula.test(text)
      ||/\b(?:points|marks)\b/i.test(row.heading||'')&&/\[\s*0\s*,\s*\d+(?:\.\d+)?\s*\]/.test(text);
    const repeated=/\d+\s+[\p{L} -]+?\s*[x×]\s*\d+(?:\.\d+)?\s*%/iu.test(text);
    const policy=/^\s*(?:late (?:assignments?|work|submissions?)|submission policy|attendance policy)\b/i.test(text);
    const reading=/^\s*(?:assigned|required) readings?\s*:/i.test(text);
    const topic=/^\s*week\s+\d+\s*[|:–-]/i.test(text)&&!(/reading week|no class/i.test(text));
    const cancellation=/\b(?:no (?:class(?:es)?|lectures?|tutorials?|labs?)|cancelled)\b/i.test(text)&&datePattern.test(text);
    if(!grading&&!repeated&&!policy&&!reading&&!topic&&!cancellation)continue;
    const evidence=[rowEvidence(row)];
    const next=rows[i+1];
    if((grading||repeated||policy)&&next&&next.heading===row.heading&&nextTo(row,next)&&!/^\s*\d+[.)]/.test(next.text))evidence.push(rowEvidence(next));
    facts.push({kind:grading||repeated?'grading':policy?'policy':reading?'reading':topic?'topic':'cancellation',text:evidence.map(e=>e.text).join(' ').slice(0,6000),evidence});
    if(facts.length>=60)break;
  }
  return facts;
}
