import type { DraftAssessment, SourceEvidence } from '../../../shared/types';
import { instant } from '../../../shared/calendarTime';
import { columnsFromHeader, rowEvidence, tableCellRole, type PdfRow } from './pdfLayout';
import { datePattern, syllabusDates, unannounced } from './syllabusDates';
import { syllabusClock } from './syllabusActivities';
import { cleanText } from './syllabusContext';

type ParseDates = (text:string)=>ReturnType<typeof syllabusDates>;
const weightPattern=/\b(\d{1,3}(?:\.\d+)?)\s*(?:%|percent\b)/gi;
export const readWeights=(text:string)=>[...new Set([...text.matchAll(weightPattern)].map(match=>Number(match[1])).filter(value=>value<=100))];
const isBullet=(text:string)=>/^\s*[-–—•▪◦·⁃]\s+/u.test(text);
const titleText=(text:string)=>text.replace(/^\s*(?:\d+[.)]\s+|[-–—•▪◦·⁃]\s+)/u,'').replace(/[,:.\s]+$/,'').trim().slice(0,150);
const assessmentSection=/\b(?:assessments?|evaluations?|grading|grade components?|course requirements)\b/i;
const gradedName=/\b(?:quizzes|assignments?|labs?|papers?|exams?|essays?|participation|homework|exercises|projects?|test|midterm|reports?|presentations?|blueprint|portfolios?)\b/i;
const nextTo=(a:PdfRow,b:PdfRow)=>a.page===b.page&&a.column===b.column&&a.box.y-b.box.y<=Math.max(24,a.box.height*2.2)&&a.box.y>=b.box.y;
export const tentativeDate=/\b(?:tentative(?:ly)?|provisional(?:ly)?|subject to change)\b/i;
export const gradingPolicy=/\b(?:alternat(?:e|ive) (?:grading|weighting)|(?:scheme|option)\s+[AB12](?=\s*:)|better of (?:the |these )?(?:two|both|schemes)|whichever (?:is higher|gives (?:the )?higher)|drop(?:ped|ping)?\s+(?:the\s+)?lowest|lowest\s+\w+\s+(?:will be|is)\s+dropped|(?:weight|marks?)\b.{0,95}\b(?:transfer(?:red)?|reallocat\w*|redistribut\w*|replaced)|(?:transfer\w*|redistribut\w*|reallocat\w*)\b.{0,60}\bweight|optional project\b.{0,90}\bweight)\b/i;
export const assessmentFragment=/^(?:allowed\b|permitted\b|responsible\b|calculated\b|except\b|and\b|or\b|(?:the\s+)?(?:tentative\s+)?(?:test|exam|assessment|quiz) dates?\s+(?:are|is|will be)\b)|\b(?:are|is)\s+(?:allowed|permitted)\b/i;

const release = /\b(?:releas(?:e|ed|es)(?:\s+(?:date|on))?|opens?(?:\s+on)?|(?:made |will be )?available\s+(?:on|from)|posted\s+on)\b/i;
export const hasReleaseLabel = (text:string) => release.test(text);
export function statedDeadline(text:string) {
  const due = text.match(/\b(?:due(?: date)?|deadline|submission date|closes)\b\s*:?\s*(.*)/i)?.[1];
  if(due!==undefined)return due.split(release)[0].trim();
  return release.test(text)?'':undefined;
}

// A complete, explicit grade summary supplies named weights. Only combine
// aligned source cells within the same paragraph and keep each line as evidence.
export function gradingSummaries(rows:PdfRow[]) {
  const assessments:DraftAssessment[]=[];
  const consumed=new Set<number>();
  const aliases:{alias:string;assessment:DraftAssessment}[]=[];
  const intro=/^\s*(?:the |your )?(?:final |course )?(?:grade|mark)\s+(?:will be |is )?(?:based on|made up of|composed of|consists of)\s+/i;
  for(let i=0;i<rows.length;i++){
    const lead=rows[i];
    if(!intro.test(lead.cells[0]?.text??''))continue;
    const aligned=rows.slice(i,i+9).map((row,j)=>({row,index:i+j})).filter(({row})=>
      row.page===lead.page&&row.heading===lead.heading&&row.column===lead.column&&lead.box.y-row.box.y<=65&&Math.abs(row.box.x-lead.box.x)<=18);
    const block:typeof aligned=[];
    for(const part of aligned){
      if(block.length&&!nextTo(block.at(-1)!.row,part.row))break;
      block.push(part);
    }
    const text=block.map(({row})=>row.cells[0]?.text??'').join(' ').replace(intro,'');
    const sentence=text.split(/\.\s+(?=[A-Z])/)[0];
    if(gradingPolicy.test(sentence))continue;
    const entries=[...sentence.matchAll(/(?:^|,\s*|\band\s+)(?:and\s+)?([^%(),.;]{2,80}?)\s*\(\s*(\d{1,3}(?:\.\d+)?)\s*%[^)]*\)/gi)];
    const components=entries.map(([passage,label,weight])=>({label:label.trim().replace(/^(?:a|an|the|\d+|two|three|four|five|six|seven|eight|nine|ten)\s+/i,'').replace(/^final\s+(?=\w+\s+final\b)/i,''),weight:Number(weight),note:passage.match(/\bnote\s*(\d+)\b/i)?.[1]}));
    if(components.length<2||components.some(({label})=>!gradedName.test(label)||label.split(/\s+/).length>9)||
      Math.abs(components.reduce((sum,entry)=>sum+entry.weight,0)-100)>.01)continue;
    const end=entries.at(-1)!.index!+entries.at(-1)![0].length;
    let offset=0;
    const source=block.filter(({row},j)=>{
      const keep=offset<end;
      offset+=(row.cells[0]?.text??'').replace(j===0?intro:/^$/,'').length+1;
      return keep;
    });
    for(const {index} of source)consumed.add(index);
    for(const {label,weight,note} of components){
      const parent:DraftAssessment={title:titleText(label),dueDate:null,weightPercent:weight,
        aggregate:/\b(?:assignments|quizzes|labs|papers|reports|presentations|exercises|tests|homework|participation)\b/i.test(label),
        deadlineStatus:'unknown',evidence:source.map(({row})=>rowEvidence(row)),quality:{status:'uncertain',reasons:['The grading summary states a weight. It gives no deadline.']}};
      assessments.push(parent);
      if(!parent.aggregate||!note||components.filter(entry=>entry.note===note).length!==1)continue;
      const anchors=rows.flatMap((row,index)=>/^\s*note\s*(\d+)\s*:/i.exec(row.text)?.[1]===note?[index]:[]);
      if(anchors.length!==1)continue;
      const anchor=anchors[0];
      const noteRows=rows.slice(anchor+1,anchor+25);
      const list=noteRows.findIndex(row=>/^\s*1\s*[-–.)]\s+[^%]+\(\s*\d/i.test(row.text));
      if(list<0||!noteRows.slice(0,list).some(row=>row.text.trim().replace(/:$/,'').toLowerCase()===label.toLowerCase()))continue;
      const parts:{title:string;weight:number;row:PdfRow}[]=[];
      for(const part of noteRows.slice(list,list+12)){
        const parsed=part.text.match(/^\s*(\d+)\s*[-–.)]\s+(.{2,130}?)\s*\(\s*(\d{1,3}(?:\.\d+)?)\s*%\s*\)\s*\.?\s*$/);
        if(!parsed||Number(parsed[1])!==parts.length+1||part.page!==rows[anchor].page||part.column!==rows[anchor].column)break;
        parts.push({title:titleText(parsed[2]),weight:Number(parsed[3]),row:part});
      }
      if(parts.length<2||Math.abs(parts.reduce((sum,part)=>sum+part.weight,0)-weight)>.01)continue;
      const single=label.replace(/quizzes$/i,'quiz').replace(/s$/i,'');
      parts.forEach((part,j)=>{
        const assessment:DraftAssessment={title:part.title,dueDate:null,weightPercent:part.weight,parentTitle:parent.title,
          deadlineStatus:'unknown',evidence:[rowEvidence(part.row),rowEvidence(rows[anchor]),...parent.evidence??[]]};
        assessments.push(assessment);
        aliases.push({alias:`${single} ${j+1}`,assessment});
        consumed.add(anchor+1+list+j);
      });
    }
  }
  return { assessments, consumed, aliases };
}

export function assessmentFromEvidence(title:string, weightPercent:number|null, when:string, parseDates:ParseDates, evidence:SourceEvidence[], aggregate=false):DraftAssessment {
  const timing=statedDeadline(when)??when;
  const parsed=parseDates(timing);
  const options=[...new Set([...parsed.dates,...parsed.options])].slice(0,20);
  const dueDate=!aggregate&&parsed.dates.length===1&&!parsed.options.length&&!unannounced.test(timing)?parsed.dates[0]:null;
  const deadlineStatus=dueDate?(tentativeDate.test(when)?'tentative':'stated'):unannounced.test(timing)?'unannounced':options.length?'ambiguous':'unknown';
  return {title,weightPercent,dueDate,aggregate,evidence,deadlineStatus,dateOptions:dueDate?undefined:options,
    quality:{status:dueDate&&weightPercent!==null?'confident':options.length&&!aggregate?'uncertain':'missing',reasons:parsed.reasons}};
}

/**
 * Recover rows whose title, weight and deadline cells use different vertical
 * alignment. Limit the fallback to an explicit header and a complete set of
 * separate percentages. Leave ordinary and nested tables to their parser.
 */
function offsetGradingTable(rows: PdfRow[], index: number, parseDates: ParseDates) {
  const header = rows[index], columns = columnsFromHeader(header);
  const weightColumn = columns?.find(column => column.role === 'weight');
  if (!columns || !weightColumn || !columns.some(column => column.role === 'date')) return;
  const slashHeader = header.cells.some(cell => /^(?:assignment|assessment)s?\s*\//i.test(cell.text));
  const table: {row: PdfRow; index: number; title?: string; weights: number[]; date: string}[] = [];
  for (let i = index + 1; i < Math.min(rows.length, index + 100); i++) {
    const row = rows[i];
    if (row.tableColumns !== columns && row.tableColumns !== header.tableColumns || row.page !== header.page ||
        columnsFromHeader(row) || /^\s*(?:total\b|\*\s*the\b)/i.test(row.text)) break;
    const title = row.cells.find(cell => tableCellRole(row, cell) === 'title')?.text;
    const weights = row.cells.filter(cell => tableCellRole(row, cell) === 'weight' && /^\s*\d+(?:\.\d+)?\s*%\s*$/.test(cell.text))
      .flatMap(cell => readWeights(cell.text));
    const date = row.cells.filter(cell => tableCellRole(row, cell) === 'date').map(cell => cell.text).join(' ');
    table.push({row, index: i, title, weights, date});
  }
  const weighted = table.filter(entry => entry.weights.length);
  if (weighted.length < 2 || weighted.some(entry => entry.weights.length !== 1) ||
      Math.abs(weighted.reduce((sum, entry) => sum + entry.weights[0], 0) - 100) > 0.01 ||
      !slashHeader && weighted.every(entry => entry.title && /^[\p{Lu}\d]/u.test(entry.title))) return;
  const starts: number[] = [];
  for (const [i, row] of weighted.entries()) {
    const previous = weighted[i - 1]?.index ?? index;
    const title = table.find(entry => entry.index > previous && entry.index <= row.index && entry.title &&
      /^[\p{Lu}\d]/u.test(entry.title) && !isBullet(entry.title));
    if (!title) return;
    starts.push(title.index);
  }
  const assessments: DraftAssessment[] = [];
  for (const [i, weightRow] of weighted.entries()) {
    const start = starts[i], end = starts[i + 1] ?? table.at(-1)!.index + 1;
    const lines = table.filter(entry => entry.index >= start && entry.index < end);
    const titles = lines.filter(entry => entry.title);
    if (!titles.length || titles.slice(1).some(entry => /^[\p{Lu}]/u.test(entry.title!) && !/\)$/.test(entry.title!))) return;
    const label = cleanText(titles.map(entry => entry.title).join(' '));
    const title = titleText(label.split(/\s+\(\s*\d+(?:\.\d+)?\s*%|\s+\*\*/)[0]);
    if (title.length > 125 || !title) return;
    const timing = weightRow.date && (datePattern.test(weightRow.date) || unannounced.test(weightRow.date))
      ? weightRow.date : lines.map(entry => entry.date).filter(Boolean).join(' ');
    const shares = [...label.matchAll(/(\d+(?:\.\d+)?)\s*%\s+for\s+(?:the\s+)?([\p{L}][\p{L}\d -]+?)(?=\s+and\s+\d|[.,;)]|$)/giu)];
    const aggregate = /\b(?:quizzes|questions|workshops|assignments|exercises|reports|presentations|components)\b/i.test(title) ||
      shares.length > 1 || /\d\s*%\s+for\b/i.test(label) && readWeights(label).length > 1;
    const evidence = lines.slice(0, 30).map(entry => rowEvidence(entry.row));
    assessments.push(assessmentFromEvidence(title, weightRow.weights[0], timing, parseDates, evidence, aggregate));
    if (aggregate && shares.length >= 2 && Math.abs(shares.reduce((sum, match) => sum + Number(match[1]), 0) - weightRow.weights[0]) < 0.01) {
      for (const [, weight, name] of shares) assessments.push({
        ...assessmentFromEvidence(titleText(name.split(/\b(?:which|that|where|submitted|uploaded|presented)\b/i)[0]), Number(weight), '', parseDates, evidence), parentTitle: title,
      });
    }
  }
  return { assessments, consumed: table.map(entry => entry.index) };
}

function alignedGradeList(rows: PdfRow[], index: number, parseDates: ParseDates) {
  const read = (row: PdfRow) => {
    if (row.cells.length !== 3 || !/^\d+[.)]$/.test(row.cells[0].text) ||
        !/^\d+(?:\.\d+)?\s*%$/.test(row.cells[2].text)) return;
    return { ordinal: parseInt(row.cells[0].text), label: row.cells[1].text, weight: readWeights(row.cells[2].text)[0] };
  };
  if (read(rows[index])?.ordinal !== 1 || rows[index].tableColumns) return;
  const scope = rows.slice(Math.max(0, index - 5), index).filter(row => row.page === rows[index].page && row.column === rows[index].column);
  const heading = scope.reverse().find(row => assessmentSection.test(row.text));
  if (!heading && !assessmentSection.test(rows[index].heading ?? '')) return;
  const entries = [];
  let i = index;
  while (i < Math.min(index + 35, rows.length)) {
    const row = rows[i], entry = read(row);
    if (!entry || entry.ordinal !== entries.length + 1 || entry.weight === undefined ||
        !nearbyGradeRows(rows[index], rows[Math.max(index, i - 1)], row)) break;
    const lines = [row];
    const next = rows[i + 1];
    if (next && nearbyGradeRows(rows[index], row, next) && next.cells.length === 1 &&
        Math.abs(next.cells[0].x - row.cells[1].x) <= 12 && /^\([^%]+\)$/.test(next.text)) {
      entry.label += ' ' + next.text;
      lines.push(next);
      i++;
    }
    entries.push({ ...entry, lines });
    i++;
  }
  if (entries.length < 2 || Math.abs(entries.reduce((sum, entry) => sum + entry.weight, 0) - 100) > 0.01) return;
  return { assessments: entries.map(entry => assessmentFromEvidence(titleText(entry.label), entry.weight, '', parseDates, [...entry.lines, ...(heading ? [heading] : [])].map(rowEvidence))),
    consumed: entries.flatMap(entry => entry.lines).map((_, offset) => index + offset) };
}

function nearbyGradeRows(first: PdfRow, previous: PdfRow, row: PdfRow) {
  return first.page === row.page && first.column === row.column &&
    previous.box.y - row.box.y >= 0 && previous.box.y - row.box.y <= 42 &&
    (row.cells.length === 1 || [0, 1, 2].every(i => Math.abs(first.cells[i].x - row.cells[i].x) < 16));
}


export function structuredAssessments(rows:PdfRow[], parseDates:ParseDates, timezone:string, alreadyHandled?: ReadonlySet<number>) {
  const assessments:DraftAssessment[]=[], consumed=new Set(alreadyHandled);
  for(let i=0;i<rows.length;i++){
    if(consumed.has(i))continue;
    const interpreted = offsetGradingTable(rows, i, parseDates) ?? alignedGradeList(rows, i, parseDates);
    if (interpreted) {
      assessments.push(...interpreted.assessments);
      for (const index of interpreted.consumed) consumed.add(index);
      consumed.add(i);
      continue;
    }
    const row=rows[i],roles=row.tableColumns?.map(c=>c.role);
    if(gradingPolicy.test(row.text)||assessmentFragment.test(row.text))continue;
    if(roles?.includes('title') && (roles.includes('date') || roles.includes('weight'))){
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
    const clause=statement.split(/\bvia\b|[.!?]\s+(?=[A-Z])/i)[0];
    const timing=statedDeadline(clause)??clause;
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
