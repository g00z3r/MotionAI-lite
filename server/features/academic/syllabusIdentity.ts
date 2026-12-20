import type { CourseDetails, SourceEvidence } from '../../../shared/types';
import type { PdfRow } from './pdfLayout';
import { deliveryLabel } from '../../../shared/academicCalendar';
import { extractCrossListedCodes, resolveCourseIdentity } from '../../../shared/courseIdentity';
import { rowEvidence } from './pdfLayout';

const subject = '[A-Z][A-Z0-9&]{1,13}';
const courseCode = new RegExp(`\\b(${subject}[\\s-]+\\d[A-Z\\d]{2,5}|[A-Z][A-Za-z]{1,13}[\\s-]+(?=\\d[A-Za-z0-9]*[A-Za-z])\\d[A-Za-z0-9]{3,5}|[A-Za-z]{3,14}[\\s-]+\\d{3})(?=\\b)`);
const lowerHyphenCode = /\b([a-z]{2,10})[\s-]+(\d[a-z0-9]{2,5})\b/;
const compactCode = /\b([A-Z]{2,8})(\d{3,4}[A-Z]?)\b/;
const season = 'Fall|Winter|Spring|Summer|Autumn';
const fullYear = '(?:19|20)\\d{2}';
const explicitTerm = new RegExp(`\\b(${season})[\\s_:-]*(?:term[\\s_:-]*)?(${fullYear})(?!\\d)|\\b(${fullYear})[\\s_:-]+(${season})(?![A-Za-z])|\\b(Term[ \\t]+[I123]{1,3})[ \\t,:-]+(${fullYear})(?!\\d)`, 'i');
const compactTerm = new RegExp(`(?:^|[^\\p{L}\\p{N}])([FWAS])(${fullYear})(?![\\p{L}\\p{N}])`, 'iu');
const combinedTerm = new RegExp(`\\b(?:${season})\\s*[/–-]\\s*(?:${season})\\s+(${fullYear})\\s*[/–-]\\s*(\\d{2}|${fullYear})\\b`, 'i');
const yearRange = new RegExp(`(?:^|\\bacademic\\s+year\\s*:?\\s*)(${fullYear})\\s*[–/-]\\s*(\\d{2}|(?:19|20)\\d{2})\\s*$`, 'i');
const contextLabel=/^(?:course (?:description|information|outline|delivery)|faculty|department|instructor|professor|teaching assistant|prerequisites?|term|fall|winter|spring|summer|online|\d)/i;
// Cover-line forms the general pattern misses: a two-word subject ("MECH ENG 4B03") and a course
// number that starts with a letter ("BUSADMIN C736"). Both must open the line to count.
const twoWordCode = /^([A-Z]{2,6}) ([A-Z]{2,6})[ \t-]+(\d[A-Z\d]{2,5})(?![A-Za-z0-9])/;
const letterNumberCode = /^([A-Z][A-Za-z]{2,11})[ \t-]+([A-Z]\d{3}[A-Z]?)(?![A-Za-z0-9])/;
// A cover line holding only a course number ("2W04"); the subject may then come from the filename.
const bareNumber = /^(?=\d[A-Z\d]*[A-Z])\d[A-Z\d]{2,4}$/;
const notSubject = /^(?:ROOM|RM|OFFICE|BLDG|BUILDING|HALL|SECTION|SEC|TERM|WEEK|LAB|LECTURE|TUTORIAL|CLASS|UNIT|PAGE|FALL|WINTER|SPRING|SUMMER|AUTUMN|MON|TUE|WED|THU|FRI|SAT|SUN|COURSE|OUTLINE|SYLLABUS|UPDATED|UPDATE|REVISED|FINAL|DRAFT|VERSION|TEMPLATE|COPY|UNDERGRAD|UNDERGRADUATE|GRAD|GRADUATE|NEW|OLD)$/i;
const codeSubject = (code:string) => code.toUpperCase().split(' ').slice(0, -1).join('');
const codeNumber = (code:string) => code.toUpperCase().split(' ').at(-1) ?? '';
/** True when `short` abbreviates `long` (its letters appear in order), e.g. EP → ENGPHYS, ME → MECHENG. */
const abbreviates = (short:string, long:string) => { let i = 0; for (const c of long) if (c === short[i]) i++; return short.length > 0 && i === short.length; };
/** Same course written two ways: identical number, and one subject abbreviates the other. */
const sameCourse = (a:string, b:string) => codeNumber(a) === codeNumber(b) && (abbreviates(codeSubject(a), codeSubject(b)) || abbreviates(codeSubject(b), codeSubject(a)));
const normalize = (code:string) => code.replace(compactCode,'$1 $2').replace(/^([A-Za-z][A-Za-z0-9&]{1,13})[\s-]+(\d[A-Za-z0-9]{2,5})$/,(_,s:string,n:string)=>`${s.toUpperCase()} ${n.toUpperCase()}`).replace(/\s+/g,' ').replace(/(\d[A-Z]\d{2})[AB]$/i,'$1').trim();

function readTerm(text: string, filename = false): string | undefined {
  const value = filename ? text.replace(/\.(?:pdf|docx|txt)$/i, '').replace(/_/g, ' ') : text;
  const combined = combinedTerm.exec(value);
  if (combined) {
    const next = String(Number(combined[1]) + 1);
    return combined[2] === next || combined[2] === next.slice(-2) ? `${combined[1]}–${next}` : undefined;
  }
  const explicit = explicitTerm.exec(value);
  if (explicit) {
    const [term, year] = explicit[1] ? [explicit[1], explicit[2]] : explicit[4] ? [explicit[4], explicit[3]] : [explicit[5], explicit[6]];
    return `${term.replace(/^autumn$/i, 'Fall').replace(new RegExp(season, 'i'), word => word[0].toUpperCase() + word.slice(1).toLowerCase())} ${year}`;
  }
  const short = compactTerm.exec(value);
  if (short && (filename || value.trim() === short[0].trim())) {
    const seasons: Record<string, string> = { F: 'Fall', W: 'Winter', A: 'Autumn', S: 'Summer' };
    return `${seasons[short[1].toUpperCase()]} ${short[2]}`;
  }
  const range = yearRange.exec(value.trim());
  if (!range) return;
  const [, start, end] = range;
  const next = Number(start) + 1;
  if (end === String(next) || end === String(next).slice(-2)) return `${start}–${next}`;
}

export function extractCourseIdentity(rows:PdfRow[], filename?:string) {
  const top=rows.filter(r=>r.page===1).slice(0,45);
  const codeLabel=/(?:^|\t)\s*course code\s*:\s*/i;
  const label=top.find(row=>codeLabel.test(row.text));
  const candidates=top.flatMap((row,index)=>{
    if(/^(?:Fall|Winter|Spring|Summer|Autumn)\s+\d{4}\b/i.test(row.text) || /\b(?:prerequisite|antirequisite|recommended|credit for|previously|equivalent to)\b/i.test(row.text))return [];
    const labeledCode=codeLabel.exec(row.text);
    const full=(labeledCode?row.text.slice(labeledCode.index+labeledCode[0].length).split('\t')[0]:row.text).trim();
    const first=labeledCode?full:row.cells[0]?.text.trim()||full;
    const compact=compactCode.exec(first);
    const compactCover=compact&&(compact.index===0||first[compact.index-1]==='(')&&index<15;
    const value=compactCover?first:full;
    const twoWord=!compactCover&&index<15?twoWordCode.exec(value):null;
    const letterNumber=!compactCover&&!twoWord&&index<15?letterNumberCode.exec(value):null;
    const special=twoWord&&!notSubject.test(twoWord[1])&&!notSubject.test(twoWord[2])?twoWord:letterNumber&&!notSubject.test(letterNumber[1])?letterNumber:null;
    const match=compactCover?compact:special??(value.match(courseCode)||(index<15?value.match(lowerHyphenCode):null));
    if(!match?.[1])return [];
    const token=compactCover?match[0]:special?match[0].trim():match[2]?`${match[1]} ${match[2]}`:match[1];
    if (row !== label && match.index && /^[^:\t]{1,40}:\s*$/.test(value.slice(0, match.index))) return [];
    if(/^\d{1,2}h\d{2}$/i.test(token.trim())||row!==label&&/^(?:lectures?|tutorials?|labs?|room|office|section|department)\s*:/i.test(value))return [];
    const rank=(row===label?100:0)+(compactCover?35:0)+(!match.index?30:0)+(token.trim()===value?12:0)-index;
    return [{row,code:special===letterNumber&&letterNumber?`${letterNumber[1].toUpperCase()} ${letterNumber[2]}`:normalize(token),match:token,text:value,compact:!!compactCover,rank}];
  }).sort((a,b)=>b.rank-a.rank);
  const fileText = filename?.replace(/_/g, ' ').replace(combinedTerm, ' ').replace(explicitTerm, ' ');
  const bareFilenameCode=fileText?.match(/^(\d[A-Za-z0-9]{3,5}|[A-Za-z]{3,14}\s+\d{3})(?=[ _-])/i)?.[1];
  const lowerFilenameMatch=fileText?.match(lowerHyphenCode);
  const filenameMatches=fileText?[...fileText.matchAll(new RegExp(courseCode.source,'g'))].map(m=>m[1]).filter(code=>{
    const [subjectWord,...rest]=code.split(/[\s-]+/);
    // Filenames carry document words ("Outline-4A06") and years ("IBEHS3A03_2025"); neither is a course.
    return !notSubject.test(subjectWord)&&!/^(?:19|20)\d{2}$/.test(rest.at(-1)??'');
  }):[];
  const ranked=candidates.find(candidate => candidate.rank >= 0);
  // When the cover writes one course two ways ("EP 2NE3", "ENGPHYS 2NE3"), keep the fuller subject.
  const chosen=ranked&&candidates.filter(candidate=>candidate.rank>=0&&sameCourse(candidate.code,ranked.code))
    .reduce((best,candidate)=>codeSubject(candidate.code).length>codeSubject(best.code).length?candidate:best,ranked);
  // A cover line that is only the course number ("2W04") plus a filename code with the same number
  // ("…-ME-2W04-…") identifies the course more reliably than a code-like token further down (rooms).
  const numberRow=top.slice(0,15).find(row=>bareNumber.test(row.text.trim()));
  const numberedFile=numberRow&&filenameMatches.map(normalize).find(code=>codeNumber(code)===numberRow.text.trim().toUpperCase());
  const identity=numberRow&&numberedFile&&(!chosen||codeNumber(chosen.code)!==codeNumber(numberedFile))
    ?{row:numberRow,code:numberedFile,match:numberRow.text.trim(),text:numberRow.text,compact:false,rank:50}:chosen;
  const terms=top.slice(0,22).flatMap(row=>{
    const term=readTerm(row.text);
    if (!term || /\b(?:previous|prerequisite|phone|fax|office|copyright|revision|last updated)\b/i.test(row.text)) return [];
    const labeled = /^(?:academic\s+year|term|semester|session)\s*:/i.test(row.text);
    const cover = (row.text.length <= 72 || labeled) && (labeled || row.cells.some(cell => readTerm(cell.text) === term) || row === identity?.row);
    return cover ? [{ row, term }] : [];
  });
  const named=top.find(r=>/^course (?:name|title)\s*:/i.test(r.text));
  const next=identity&&top[top.indexOf(identity.row)+1];
  const courseCodeValue=identity?.code??null;
  const stripped=identity&&(identity.compact?identity.text:identity.row.text).replace(/^course code\s*:\s*/i,'').replace(identity.match,'').replace(/\(\s*\)/g,'').split(/\bcourse code\s*:/i)[0].replace(explicitTerm,'').replace(/^[\s–—:,/-]+|[\s–—:,/-]+$/g,'');
  const displayTitle=identity?.compact&&top.slice(0,14).filter(row=>row!==identity.row&&row.cells.length===1&&row.box.height>=13&&
    Math.abs(row.box.y-identity.row.box.y)<85&&row.text.length<=100&&row.text.trim().split(/\s+/).length>=3&&
    !contextLabel.test(row.text)&&!/[.@:]|\b(?:office|lecture|lab|textbook|email)\b/i.test(row.text)).sort((a,b)=>b.box.height-a.box.height)[0];
  const titleCandidate = (row: PdfRow | undefined) => row && row.text.length <= 100 &&
    !contextLabel.test(row.text) && !courseCode.test(row.text) && !/^(?:dr\.|prof\.)|^\s*(?:faculty|school|department)\s+of\b/i.test(row.text);
  const repeatedRows = [...candidates.filter(candidate => candidate !== identity && candidate.code === courseCodeValue).map(candidate => candidate.row),
    ...(identity && identity.row === numberRow ? top.filter(row => row !== numberRow && row.text.trim() === numberRow.text.trim()) : [])];
  const repeatedTitle = repeatedRows.map(row => top[top.indexOf(row) + 1]).find(titleCandidate);
  const nameRow=named||(stripped&&stripped.length>=5&&!contextLabel.test(stripped)&&!/^[, /AB-]*$|\b(?:Mon|Tue|Wed|Thu|Fri)\w*\s+\d/i.test(stripped)?identity?.row:displayTitle||
    (titleCandidate(next)?next:repeatedTitle));
  const rawName=(nameRow===named?named?.text.replace(/^course (?:name|title)\s*:\s*/i,'').split(/\t\s*course code\s*:/i)[0].trim():nameRow===identity?.row?stripped:nameRow?.text);
  // A title row that ends with the term ("Product Design – Fall 2026") names the course without it.
  const termless=rawName?.replace(new RegExp(`[\\s–—:,|/-]+(?:${explicitTerm.source})\\s*$`,'i'),'').trim();
  const courseName=(termless&&termless.length>=3?termless:rawName)?.slice(0,100)||null;
  const deliveryRow=top.find(r=>/\b(?:course delivery mode|format)\s*:|^online\b.*asynchronous|^in.person\.?$|^hybrid\b/i.test(r.text));
  const warnings:string[]=[];
  const filenameCode=filenameMatches[0]||fileText?.match(compactCode)?.[0]||(lowerFilenameMatch?`${lowerFilenameMatch[1]} ${lowerFilenameMatch[2]}`:undefined)||(bareFilenameCode&&courseCodeValue?`${courseCodeValue.split(' ')[0]} ${bareFilenameCode}`:undefined);
  // Extract explicit cross-listed codes from the cover header (e.g. "POTH 305 / PSYC 305", "Cross-listed with SE 3DB3")
  const crossListedSet = new Set<string>();
  for (const row of top.slice(0, 15)) {
    if (/(?:\/|cross[- ]?listed)/i.test(row.text) && !/\b(?:prerequisite|antirequisite|credit for|equivalent to)\b/i.test(row.text)) {
      for (const parsed of extractCrossListedCodes(row.text)) {
        if (!courseCodeValue || parsed.displayCode !== courseCodeValue.toUpperCase()) {
          crossListedSet.add(parsed.displayCode);
        }
      }
    }
  }
  const crossListedCodes = [...crossListedSet].slice(0, 10);
  const origins = new Map<string, { value: string; label: string; evidence?: SourceEvidence[] }>();
  for (const entry of [identity, ...candidates.filter(x => x.rank >= 35 && x.row.text === x.match)]) {
    if (entry && (entry === identity || !identity || !sameCourse(entry.code, identity.code))) origins.set(entry.code.toUpperCase(), { value: entry.code.toUpperCase(), label: `${entry.code.toUpperCase()} · syllabus`, evidence: [rowEvidence(entry.row)] });
  }
  if (filenameCode) {
    const value = normalize(filenameCode).toUpperCase();
    // Do not create a false conflict if the filename code is semantically equivalent or cross-listed with an already-extracted cover code.
    const semanticallyCovered = [...origins.keys()].some(existing => sameCourse(existing, value) ||
      resolveCourseIdentity({ code: existing, crossListedCodes }, { code: value }).matched
    );
    if (!origins.has(value) && !semanticallyCovered) origins.set(value, { value, label: `${value} · filename` });
  }
  const conflict = origins.size > 1;
  if(conflict)warnings.push(`Course code evidence differs (${[...origins.keys()].join(', ')}). Confirm the course code before saving.`);
  const filenameTerm = filename && readTerm(filename, true);
  const datedTerms = terms.filter(({term}) => !term.includes('–'));
  const coverTerms = datedTerms.length ? datedTerms : terms;
  const uniqueTerms = [...new Set(coverTerms.map(({term}) => term))];
  const documentTerm = uniqueTerms.length === 1 ? uniqueTerms[0] : undefined;
  const term = documentTerm ?? (uniqueTerms.length === 0 ? filenameTerm : undefined);
  if (uniqueTerms.length > 1) warnings.push(`The syllabus gives different terms (${uniqueTerms.join(', ')}). Check dates without a stated year.`);
  if (!documentTerm && term) warnings.push(`Term inferred from the filename (${term}).`);
  if (documentTerm && filenameTerm && documentTerm !== filenameTerm &&
      !(documentTerm.includes('–') && documentTerm.includes(filenameTerm.slice(-4)))) {
    warnings.push(`The syllabus gives ${documentTerm} and the filename gives ${filenameTerm}. Dates use the syllabus term.`);
  }
  const details:CourseDetails={term:term??null,
    section:identity?.row.text.match(/\b(?:section\s+([\w-]+)|([CLT]\d{2,3}))\b/i)?.slice(1).find(Boolean),
    ...(crossListedCodes.length ? { crossListedCodes } : {}),
    delivery:deliveryLabel(deliveryRow?.text.replace(/^.*?:\s*/,''))?.slice(0,100)||null,
    evidence:[...new Set([identity?.row,nameRow,...coverTerms.map(entry=>entry.row),deliveryRow])].filter((r):r is PdfRow=>!!r).slice(0,30).map(rowEvidence)};
  return {courseCode:conflict?null:courseCodeValue,courseName,details,warnings,codeRow:identity?.row,
    courseCodeOptions: conflict ? [...origins.values()].slice(0, 20) : undefined, conflictingTerm: uniqueTerms.length > 1};
}
