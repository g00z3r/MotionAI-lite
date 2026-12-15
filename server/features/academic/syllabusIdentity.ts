import type { CourseDetails } from '../../../shared/types';
import type { PdfRow } from './pdfLayout';
import { deliveryLabel } from '../../../shared/academicCalendar';
import { rowEvidence } from './pdfLayout';

const courseCode = /\b([A-Z][A-Z &]{1,14}\s+\d[A-Z\d]{2,5}|[A-Za-z]{2,14}\s+(?=\d[A-Za-z0-9]*[A-Za-z])\d[A-Za-z0-9]{3,5}|[A-Za-z]{3,14}\s+\d{3})(?=\b)/;
const compactCode = /\b([A-Z]{2,8})(\d{3,4}[A-Z]?)\b/;
const termPattern = /\b(?:Fall|Winter|Spring|Summer|Autumn|Term\s+[I123])\b.{0,25}\b(?:19|20)\d{2}\b|\b(?:19|20)\d{2}\s*[–/-]\s*(?:20)?\d{2}\b|\b(?:19|20)\d{2}\s+(?:Fall|Winter|Spring|Summer)\b/i;
const contextLabel=/^(?:course (?:description|information|outline|delivery)|faculty|department|instructor|professor|teaching assistant|prerequisites?|term|fall|winter|spring|summer|online|\d)/i;
const normalize = (code:string) => code.replace(compactCode,'$1 $2').replace(/\s+/g,' ').replace(/(\d[A-Z]\d{2})[AB]$/i,'$1').trim();

export function extractCourseIdentity(rows:PdfRow[], filename?:string) {
  const top=rows.filter(r=>r.page===1).slice(0,45);
  const label=top.find(r=>/^course code\s*:/i.test(r.text));
  const candidates=top.flatMap((row,index)=>{
    if(/\b(?:prerequisite|antirequisite|recommended|credit for|previously)\b/i.test(row.text))return [];
    const full=row.text.replace(/^course code\s*:\s*/i,'').trim();
    const first=row.cells[0]?.text.replace(/^course code\s*:\s*/i,'').trim()||full;
    const compact=compactCode.exec(first);
    const compactCover=compact&&(compact.index===0||first[compact.index-1]==='(')&&index<15;
    const text=compactCover?first:full;
    const match=compactCover?compact:text.match(courseCode);
    if(!match?.[1])return [];
    const token=compactCover?match[0]:match[1];
    if(/\b\d{1,2}h\d{2}\b/i.test(token)||row!==label&&/^(?:lectures?|tutorials?|labs?|room|office|section|department)\s*:/i.test(text))return [];
    const rank=(row===label?100:0)+(compactCover?35:0)+(!match.index?30:0)+(token.trim()===text?12:0)-index;
    return [{row,code:normalize(token),match:token,text,compact:!!compactCover,rank}];
  }).sort((a,b)=>b.rank-a.rank);
  const identity=candidates[0], termRow=top.find(r=>termPattern.test(r.text));
  const named=top.find(r=>/^course (?:name|title)\s*:/i.test(r.text));
  const next=identity&&top[top.indexOf(identity.row)+1];
  const courseCodeValue=identity?.code??null;
  const stripped=identity&&(identity.compact?identity.text:identity.row.text).replace(/^course code\s*:\s*/i,'').replace(identity.match,'').replace(/\(\s*\)/g,'').split(/\bcourse code\s*:/i)[0].replace(termPattern,'').replace(/^[\s–—:,/-]+|[\s–—:,/-]+$/g,'');
  const displayTitle=identity?.compact&&top.slice(0,14).filter(row=>row!==identity.row&&row.cells.length===1&&row.box.height>=13&&
    Math.abs(row.box.y-identity.row.box.y)<85&&row.text.length<=100&&row.text.trim().split(/\s+/).length>=3&&
    !contextLabel.test(row.text)&&!/[.@:]|\b(?:office|lecture|lab|textbook|email)\b/i.test(row.text)).sort((a,b)=>b.box.height-a.box.height)[0];
  const nameRow=named||(stripped&&stripped.length>=5&&!contextLabel.test(stripped)&&!/^[, /AB-]*$|\b(?:Mon|Tue|Wed|Thu|Fri)\w*\s+\d/i.test(stripped)?identity?.row:displayTitle||
    (next&&next.text.length<=100&&!contextLabel.test(next.text)&&!courseCode.test(next.text)?next:undefined));
  const courseName=(nameRow===named?named?.text.replace(/^course (?:name|title)\s*:\s*/i,''):nameRow===identity?.row?stripped:nameRow?.text)?.slice(0,100)||null;
  const deliveryRow=top.find(r=>/\b(?:course delivery mode|format)\s*:|^online\b.*asynchronous|^in.person\.?$|^hybrid\b/i.test(r.text));
  const warnings:string[]=[];
  const bareFilenameCode=filename?.match(/^(\d[A-Za-z0-9]{3,5})(?=[ _-])/i)?.[1];
  const filenameCode=filename?.match(courseCode)?.[1]||filename?.match(compactCode)?.[0]||(bareFilenameCode&&courseCodeValue?`${courseCodeValue.split(' ')[0]} ${bareFilenameCode}`:undefined);
  const codes=[...new Set([...(courseCodeValue?[courseCodeValue]:[]),...(filenameCode?[normalize(filenameCode)]:[]),...candidates.filter(x=>x.rank>=35&&x.row!==identity?.row&&x.row.text===x.match).map(x=>x.code)].map(value=>value.toUpperCase()))];
  if(codes.length>1)warnings.push(`Course code evidence differs (${codes.join(', ')}). Confirm the course code before saving.`);
  const details:CourseDetails={term:termRow?.text.match(termPattern)?.[0]??null,
    section:identity?.row.text.match(/\b(?:section\s+([\w-]+)|([CLT]\d{2,3}))\b/i)?.slice(1).find(Boolean),
    delivery:deliveryLabel(deliveryRow?.text.replace(/^.*?:\s*/,''))?.slice(0,100)||null,
    evidence:[...new Set([identity?.row,nameRow,termRow,deliveryRow])].filter((r):r is PdfRow=>!!r).slice(0,30).map(rowEvidence)};
  return {courseCode:codes.length>1?null:courseCodeValue,courseName,details,warnings,codeRow:identity?.row};
}
