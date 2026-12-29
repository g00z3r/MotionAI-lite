import type { DraftAssessment, SourceEvidence } from '../../../shared/types';
import { instant } from '../../../shared/calendarTime';
import { columnsFromHeader, rowEvidence, tableCellRole, type PdfRow } from './pdfLayout';
import { datePattern, syllabusDates, unannounced } from './syllabusDates';
import { syllabusClock } from './syllabusActivities';
import { cleanText } from './syllabusContext';
import { extractPhasedDeliverables } from './syllabusPhases';

type ParseDates = (text:string)=>ReturnType<typeof syllabusDates>;
const weightPattern=/\b(\d{1,3}(?:\.\d+)?)\s*(?:%|percent\b)/gi;
export const readWeights=(text:string)=>[...new Set([...text.matchAll(weightPattern)].map(match=>Number(match[1])).filter(value=>value<=100))];
const isBullet=(text:string)=>/^\s*[-–—•▪◦·⁃]\s+/u.test(text);
const titleStatusSuffix=/\s*(?:[-–—:,]\s*|\(\s*)?(?:TBA|TBD|to be (?:announced|determined))\)?\s*$/i;
const titleLengthQualifier=/\s*\(\s*(?:\d[\d,–-]*\s*(?:words?|pages?|minutes?|mins?)|unannounced(?:\s+and\s+brief)?|brief)\s*\)/gi;
const cleanAssessmentTitle=(text:string)=>{
  let t=text.replace(/^\s*(?:\d+[.)]\s+|[-–—•▪◦·⁃]\s+)/u,'')
    .replace(/,\s*(?:written|held|administered|completed)\s+during\s+(?:the\s+)?(?:term|semester|class|exam\s+period)\b.*$/i,'')
    .replace(titleLengthQualifier,'').replace(titleStatusSuffix,'').replace(/[,:.\s]+$/,'').trim();
  if(/^1\s+(?=[A-Za-z])(?!(?:st|nd|rd|th)\b|(?:hour|hr|minute|min|page|word|week|day|point|mark|percent)s?\b)/i.test(t)){
    t=t.replace(/^1\s+/,'');
    if(/^[a-z]/.test(t))t=t[0].toUpperCase()+t.slice(1);
  }
  return t.replace(/\s+/g,' ').trim().slice(0,150);
};
const titleText=(text:string)=>cleanAssessmentTitle(text);
const assessmentSection=/\b(?:assessments?|evaluations?|grading|grade components?|course requirements)\b/i;
const gradedName=/\b(?:quiz(?:zes)?|assignments?|labs?|papers?|exams?|essays?|participation|homework|exercises|projects?|tests?|mid[- ]?terms?|reports?|presentations?|blueprint|portfolios?|reflections?|reviews?|discussions?|attendance|conferences?|checks?|contrarian|smartbook|webwork|problem sets?|cases?|writing activit(?:y|ies)|worksheets?|simulations?|performance|pitch|critiques?|posters?|memos?|practicums?|capstones?|deliverables?|briefs?|demos?|prototypes?)\b/i;
const nextTo=(a:PdfRow,b:PdfRow)=>a.page===b.page&&a.column===b.column&&a.box.y-b.box.y<=Math.max(24,a.box.height*2.2)&&a.box.y>=b.box.y;
export const tentativeDate=/\b(?:tentative(?:ly)?|provisional(?:ly)?|subject to change)\b/i;
export const gradingPolicy=/\b(?:alternat(?:e|ive) (?:grading|weighting)|(?:scheme|option)\s+[AB12](?=\s*:)|better of (?:the |these )?(?:two|both|schemes)|whichever (?:is higher|gives (?:the )?higher)|drop(?:ped|ping)?\s+(?:the\s+)?lowest|lowest\s+\w+\s+(?:will be|is)\s+dropped|(?:weight|marks?)\b.{0,95}\b(?:transfer(?:red)?|reallocat\w*|redistribut\w*|replaced)|(?:transfer\w*|redistribut\w*|reallocat\w*)\b.{0,60}\bweight|optional project\b.{0,90}\bweight)\b/i;
export const assessmentFragment=/^(?:allowed\b|permitted\b|responsible\b|calculated\b|except\b|and\b|or\b|(?:the\s+)?(?:tentative\s+)?(?:test|exam|assessment|quiz) dates?\s+(?:are|is|will be)\b)|\b(?:are|is)\s+(?:allowed|permitted)\b/i;
export const numericAssessmentTitle = /^\d+[.)]?$/;
const releaseRow = /^(?:release(?:d)?|available|posted)\b|\s*[:–—-]\s*(?:release(?:d)?|available|posted)\b/i;
const policyProse = /\b(?:deduct(?:ion|ed|s)?|penalt(?:y|ies)|penaliz\w*|must pass|minimum (?:average|grade|mark|score|of)|feedback must equal|for example|to pass the course|receive a grade of|accounting for at least|obtained at least|requiring supporting documentation|documentation.{0,40}in the event|missed (?:coursework|assessment)\b.*\bweight|make[- ]?up\b|will involve content|is completed individually|is calculated by taking|if instead you|finds the justification|will be \d+\s+minutes\s+long|will be in the week of|covers the whole course)\b|\bgrade of\s*(?:[<>≥≤]|\d)|^(?:into|of) the (?:final |course )?.{0,30}\bgrade\b|^late\s+[\w\s]{2,40}:\s+.{20,}|^academic\s+work$|^(?:final|course|overall|total)\s+(?:grade|mark|total)(?:[\s:=–—-]*\(?\s*\d{1,3}(?:\.\d+)?\s*%?\)?)?\s*$/i;
export const nonAssessmentRow = (text: string) => policyProse.test(text.trim()) ||
  /^(?:due\s+to|\w+(?:’|')s\s+(?:\w+\s+){0,3}due date)\b/i.test(text.trim()) ||
  releaseRow.test(text.trim()) && !/\b(?:due(?: date)?|deadline|submission date|closes)\b/i.test(text);

const listPrefix = /^\s*(?:(?:[•▪◦·⁃●*\p{Co}]|[-–—]|o(?=\t|\s{2,}))\s*|(?:\d{1,2}|[A-Z])[.)]\s+)/u;
const proseLabel = (text: string) => {
  const title = titleText(text.replace(listPrefix, '').replace(/\s*[-–—]\s*$/, ''));
  return title.length <= 100 && title.split(/\s+/).length <= 13 && (gradedName.test(title) || /\b(?:submissions?|proposals?|circles?|maps?|responses?|journals?|milestones?)\b/i.test(title)) &&
    /^[\p{L}][\p{L}\d &'’#(),/.–-]*$/u.test(title) &&
    !/^(?:a|an|the|this|these|your|students?|you|each|any|some|work|time|no)\b|\b(?:will|should|must|can be|may be|is worth|are worth|out of)\b/i.test(title)
    ? title : undefined;
};

// Track explicit grading boundaries even when a PDF heading is split into a
// number and a label, or extracted from plain text without heading metadata.
export function gradingSections(rows: PdfRow[]) {
  const sections = new Map<number, PdfRow>();
  let heading: PdfRow | undefined;
  const start = /^(?:\d+(?:\.\d+)*[.)]?\s+)?(?:(?:methods? of |course |summary of )?(?:evaluations?|assessments?|grading)(?:\s+(?:scheme|method|breakdown|components?|opportunities|and (?:weights|grades)|details|chart))?|marking\s+scheme|components and weights|grade components|course deliverables|course overview and assessment|weighting of evaluation components|(?:course\s+)?assignments)\s*[:.]?$/i;
  const end = /^(?:\d+(?:\.\d+)*[.)]?\s+)?(?:polic(?:y|ies)\b|(?:course |class |weekly )?schedule\b|(?:course )?(?:materials|description|objectives|readings?)\b|learning outcomes\b|academic (?:integrity|consideration)\b|(?:grading|evaluation|assessment) policy\b)/i;
  for (const [index, row] of rows.entries()) {
    if (row.furniture) continue;
    const label = row.text.replace(/\s+/g, ' ').trim();
    if (start.test(label)) {
      if (/^(?:course\s+)?assignments\s*[:.]?$/i.test(label)) {
        const upcoming = rows.slice(index + 1, Math.min(rows.length, index + 20)).filter(r => r.page <= row.page + 1);
        if (upcoming.some(r => readWeights(r.text).length > 0)) heading = row;
      } else heading = row;
    }
    else if (end.test(label) && (row.heading === row.text || label.length < 75) && !readWeights(label).length && !statedDeadline(label)) heading = undefined;
    else if (row.tableColumns?.some(column => column.role === 'weight')) heading ??= row;
    else if (!heading && row.cells.length >= 2 && /^\s*\d{1,3}(?:\.\d+)?\s*%\s*$/.test(row.cells.at(-1)!.text) &&
      rows.slice(Math.max(0, index - 5), Math.min(rows.length, index + 6)).some(r => /\b(?:evaluation|total\s*:?\s*100\s*%)\b/i.test(r.text))) {
      heading = row;
    }
    if (heading) sections.set(index, heading);
  }
  return sections;
}

export function proseAssessments(rows: PdfRow[], sections: ReadonlyMap<number, PdfRow>, parseDates: ParseDates, handled: ReadonlySet<number>) {
  const assessments: DraftAssessment[] = [], consumed = new Set<number>();
  const bulletLead = /^\s*[•▪◦·⁃●*\p{Co}]\s+/u;
  const subBulletLead = /^\s*o(?:\t|\s{2,})/;
  let currentParent: DraftAssessment | undefined;
  let currentParentSection: PdfRow | undefined;
  const sectionIndices = [...sections.keys()].sort((a, b) => a - b);
  for (let sIdx = 0; sIdx < sectionIndices.length; sIdx++) {
    const index = sectionIndices[sIdx];
    const heading = sections.get(index)!;
    if (handled.has(index) || consumed.has(index)) continue;
    const row = rows[index], rawLine = row.text;
    const isSub = subBulletLead.test(rawLine);
    const isMainBullet = bulletLead.test(rawLine);
    const line = rawLine.replace(listPrefix, '').trim();
    if (nonAssessmentRow(line) || gradingPolicy.test(line)) continue;

    // 1. Sub-bulleted submission breakdown under an active weighted parent (e.g. "o First submission, (5%, one prompt)")
    if (isSub && currentParent && currentParentSection === heading && currentParent.weightPercent !== null) {
      const subMatch = /^(.{2,90}?)\s*(?:,\s*)?\(\s*(\d+(?:\.\d+)?)\s*%[^)]*\)/i.exec(line)
        ?? /^(.{2,90}?)\s*[:–—-]\s*(\d+(?:\.\d+)?)\s*%/i.exec(line);
      const subTitle = subMatch && proseLabel(subMatch[1]);
      if (subTitle) {
        const subWeight = Number(subMatch[2]);
        if (subWeight > 0 && subWeight <= currentParent.weightPercent) {
          currentParent.aggregate = true;
          assessments.push({
            ...assessmentFromEvidence(subTitle, subWeight, '', parseDates, [rowEvidence(row), rowEvidence(heading)]),
            parentTitle: currentParent.title,
          });
          consumed.add(index);
          continue;
        }
      }
    }

    // 2. Direct single-line weighted item: "Title (20%)", "Title: 20%", "Title, 20% of final grade"
    const namedWeight = /^(.{2,100}?)\s*(?:\(\s*(?:worth\s+)?(\d+(?:\.\d+)?)\s*%(?:\s+of (?:the )?final grade)?\s*\)|\s*[:–—-]\s*(\d+(?:\.\d+)?)\s*%|\s*,\s*(\d+(?:\.\d+)?)\s*%\s+of\s+(?:the\s+)?final\s+grade)\s*(.*)$/i.exec(line);
    const title = namedWeight && proseLabel(namedWeight[1]);
    if (title && statedDeadline(title) === undefined) {
      const weight = Number(namedWeight[2] ?? namedWeight[3] ?? namedWeight[4]);
      if (weight <= 100) {
        const tail = (namedWeight[5] ?? '').replace(/^\s*[-–—,:]\s*/, '');
        const timing = statedDeadline(tail) ?? (tail.search(datePattern) >= 0 && tail.search(datePattern) < 18 &&
          !/\b(?:or|if|except|until|release|available|posted|make[ -]?up)\b/i.test(tail) ? tail : '');
        const ongoing = /^(?:(?:class|tutorial|lab|seminar|lecture|zoom|online|weekly|in[- ]class)\s+)*(?:participation|engagement|attendance|discussions?|assignments|quizzes)\b/i.test(title)
          || /\b(?:attendance\s+and\s+participation|participation\s+and\s+attendance)\b/i.test(title);
        const item = assessmentFromEvidence(title, weight, timing, parseDates, [rowEvidence(row), rowEvidence(heading)], ongoing);
        assessments.push(item);
        consumed.add(index);
        if (isMainBullet) { currentParent = item; currentParentSection = heading; }
        continue;
      }
    }

    // 3. Multi-line wrapped bulleted assignment description whose weight sits on a continuation line
    //    e.g. "• Locational story map and two paragraphs: conveys ...\n  Brightspace): 10%"
    //    or   "• Final research-informed ... projects: zines ...\n  short video ...: 5% proposal/ 25% final project"
    if (isMainBullet && !readWeights(line).length) {
      const blockRows: PdfRow[] = [row];
      const blockIndices: number[] = [index];
      for (let k = index + 1; k < Math.min(rows.length, index + 6); k++) {
        if (!sections.has(k) || sections.get(k) !== heading || handled.has(k)) break;
        const nextRow = rows[k];
        if (bulletLead.test(nextRow.text) || subBulletLead.test(nextRow.text) || nextRow.page !== row.page) break;
        blockRows.push(nextRow);
        blockIndices.push(k);
        if (readWeights(nextRow.text).length > 0) break;
      }
      const joined = blockRows.map(r => r.text.replace(listPrefix, '').trim()).join(' ');
      const blockWeights = readWeights(joined);
      if (blockRows.length > 1 && blockWeights.length >= 1) {
        const leadPart = line.split(/\s*(?::|–|—)\s+/)[0].replace(/\s*\([^)]{1,30}\)\s*$/, '').trim();
        const leadTitle = proseLabel(leadPart);
        if (leadTitle) {
          const ev = [...blockRows, heading].map(rowEvidence);
          // Check for split sub-deliverables like "5% proposal/ 25% final project"
          const splitMatch = joined.match(/(\d+(?:\.\d+)?)\s*%\s+([A-Za-z][A-Za-z -]{2,30})\s*\/\s*(\d+(?:\.\d+)?)\s*%\s+([A-Za-z][A-Za-z -]{2,30})/i);
          if (splitMatch && Number(splitMatch[1]) + Number(splitMatch[3]) <= 100) {
            const parent = assessmentFromEvidence(leadTitle, null, '', parseDates, ev, true);
            assessments.push(parent);
            const firstSub = titleText(splitMatch[2]);
            const secondSub = titleText(splitMatch[4]);
            const cap = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s;
            assessments.push({ ...assessmentFromEvidence(cap(firstSub), Number(splitMatch[1]), '', parseDates, ev), parentTitle: parent.title });
            assessments.push({ ...assessmentFromEvidence(cap(secondSub), Number(splitMatch[3]), '', parseDates, ev), parentTitle: parent.title });
            for (const bi of blockIndices) consumed.add(bi);
            currentParent = parent; currentParentSection = heading;
            continue;
          }
          if (blockWeights.length === 1 && blockWeights[0] <= 100) {
            const isGroup = /\b(?:three times|3 small group|discussion board posts|participation|attendance|quizzes|assignments)\b/i.test(joined);
            const item = assessmentFromEvidence(leadTitle, blockWeights[0], '', parseDates, ev, isGroup);
            assessments.push(item);
            for (const bi of blockIndices) consumed.add(bi);
            currentParent = item; currentParentSection = heading;
            continue;
          }
        }
      }
    }
    if (isMainBullet) { currentParent = undefined; currentParentSection = undefined; }
  }
  return {assessments, consumed};
}

export function subBulletBreakdowns(rows: PdfRow[], sections: ReadonlyMap<number, PdfRow>, existing: DraftAssessment[], parseDates: ParseDates, handled: ReadonlySet<number>) {
  const assessments: DraftAssessment[] = [], consumed = new Set<number>();
  const subBulletLead = /^\s*o(?:\t|\s{2,})/;
  for (const [index, heading] of sections) {
    if (handled.has(index) || !subBulletLead.test(rows[index].text)) continue;
    // Find nearest preceding weighted bullet row in the same grading section
    let parent: DraftAssessment | undefined;
    for (let k = index - 1; k >= Math.max(0, index - 8); k--) {
      if (sections.get(k) !== heading) break;
      if (subBulletLead.test(rows[k].text)) continue;
      const parentRowText = rows[k].text;
      parent = existing.find(a => a.weightPercent !== null && !a.parentTitle &&
        a.evidence?.some(ev => ev.page === rows[k].page && ev.text === parentRowText));
      break;
    }
    if (!parent || parent.weightPercent === null) continue;
    const row = rows[index];
    const line = row.text.replace(listPrefix, '').trim();
    if (nonAssessmentRow(line) || gradingPolicy.test(line)) continue;
    const subMatch = /^(.{2,90}?)\s*(?:,\s*)?\(\s*(\d+(?:\.\d+)?)\s*%[^)]*\)/i.exec(line)
      ?? /^(.{2,90}?)\s*[:–—-]\s*(\d+(?:\.\d+)?)\s*%/i.exec(line);
    const subTitle = subMatch && proseLabel(subMatch[1]);
    if (!subTitle) continue;
    const subWeight = Number(subMatch[2]);
    if (subWeight > 0 && subWeight <= parent.weightPercent) {
      parent.aggregate = true;
      assessments.push({
        ...assessmentFromEvidence(subTitle, subWeight, '', parseDates, [rowEvidence(row), rowEvidence(heading)]),
        parentTitle: parent.title,
      });
      consumed.add(index);
    }
  }
  return { assessments, consumed };
}

export const assessmentLabel = proseLabel;

export function evaluationComponentLists(rows: PdfRow[], sections: ReadonlyMap<number, PdfRow>, parseDates: ParseDates) {
  const assessments: DraftAssessment[] = [];
  const contingentGrading = rows.find(row => /\b(?:component|assessment) on which you[\w\s,]{0,45}\b(?:best|worst)\b[^.!?]{0,40}\b(?:worth|weighted)\b/i.test(row.text));
  for (const [index] of sections) {
    const heading = rows[index];
    if (contingentGrading && /^(?:evaluation|assessment) components\s*:?$/i.test(heading.text.trim())) {
      const descriptions = rows.slice(index + 1).filter((_, offset) => sections.get(index + 1 + offset) === heading);
      const alignment = descriptions[0]?.box.x;
      const headings = descriptions.flatMap(row => {
        if (row.page !== heading.page || row.cells.length !== 1 || Math.abs(row.box.x - alignment) > 8) return [];
        const label = /^([A-Z][\p{L}\s-]{2,40})\.\s+\S/u.exec(row.text)?.[1];
        const title = label && assessmentLabel(label);
        return title ? [{row, title}] : [];
      });
      if (headings.length >= 2) for (const {row, title} of headings) {
        const alternative = /^written assignment$/i.test(title) ? rows.slice(Math.max(0,index - 60), index).flatMap(source => {
          const choice = /\bwrite\s+(?:a\s+)?(stage\s+\d+\s+[\p{L} -]+?\s+report\s+or\s+[\p{L} -]+?\s+report)\b/iu.exec(source.text);
          return choice ? [{source, title: choice[1][0].toUpperCase() + choice[1].slice(1)}] : [];
        })[0] : undefined;
        const aggregate = /\b(?:participation|discussion questions|attendance)\b/i.test(title);
        const sources = [row, heading, contingentGrading, ...(alternative ? [alternative.source] : [])];
        assessments.push(assessmentFromEvidence(alternative?.title ?? title, null, '', parseDates, sources.map(rowEvidence), aggregate));
      }
    }
    if (!/^\s*summary of (?:evaluation|assessment) components\b/i.test(heading.text)) continue;
    const components: DraftAssessment[] = [];
    let previous = heading;
    for (const row of rows.slice(index + 1, index + 15)) {
      if (row.cells.length !== 2 || row.page !== heading.page || !nextTo(previous, row)) break;
      previous = row;
      const first = row.cells[0].text.trim().replace(/\s+total$/i, '').replace(/^(.)[A-Z ]+$/, value => value[0] + value.slice(1).toLowerCase());
      const description = row.cells[1].text;
      const one = /^\s*1\s+(.+)$/i.exec(description)?.[1];
      const detail = one && rows.find(candidate => candidate.text.toLowerCase().startsWith('final ' + one.toLowerCase() + '.'));
      const title = detail && one ? 'Final ' + one : assessmentLabel(first);
      if (!title) break;
      const aggregate = /\b(?:work|participation|attendance|best \d+ of \d+)\b/i.test(first + ' ' + description);
      components.push(assessmentFromEvidence(title, null, '', parseDates, [rowEvidence(row), rowEvidence(heading), ...(detail ? [rowEvidence(detail)] : [])], aggregate));
      const component = /\b(?:completing|submitting)\s+((?:[\w-]+\s+){0,2}(?:checks|quizzes|responses))\b/i.exec(description);
      if (component) {
        const name = (/\bbefore\b/i.test(description) && /\b(?:mon|tue|wed|thu|fri|sat|sun)\w*\b/i.test(description) ? 'Weekly ' + component[1] :
          component[1][0].toUpperCase() + component[1].slice(1));
        components.push({...assessmentFromEvidence(name, null, '', parseDates, [rowEvidence(row)], true), parentTitle: title});
      }
    }
    if (components.length >= 2) assessments.push(...components);
  }
  return assessments;
}

// A discrete percentage in the rightmost lane remains reliable when prose
// spans a middle column or the first row has no formal table header.
export function recurringGradeRows(rows: PdfRow[], sections: ReadonlyMap<number, PdfRow>, handled: ReadonlySet<number>, parseDates: ParseDates) {
  const assessments: DraftAssessment[] = [], consumed = new Set<number>();
  for (const [index, heading] of sections) {
    const row = rows[index], label = row.cells[0]?.text.trim();
    if (!label || handled.has(index) || row.cells.length < 2 || nonAssessmentRow(row.text) ||
        !/^(?:[\p{L}][\p{L} &'’-]*\s+)?(?:assignments|labs|lab work|quizzes|smartbook|attendance|participation|class activities)$/iu.test(label)) continue;
    const weight = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(row.cells.at(-1)!.text);
    if (!weight || Number(weight[1]) > 100 || readWeights(row.text).length !== 1) continue;
    assessments.push(assessmentFromEvidence(label, Number(weight[1]), '', parseDates, [rowEvidence(row), rowEvidence(heading)], true));
    consumed.add(index);
  }
  return {assessments, consumed};
}

const release = /\b(?:releas(?:e|ed|es)(?:\s+(?:date|on))?|opens?(?:\s+on)?|(?:made |will be )?available\s+(?:on|from)|posted\s+on)\b/i;
export const hasReleaseLabel = (text:string) => release.test(text);
const dueMarker = /\b(?:due(?!\s+to\b)(?: date)?|deadline|submission date|closes)\b/i;
export function statedDeadline(text:string) {
  const due = text.match(dueMarker)?.index;
  if(due!==undefined)return text.slice(due).replace(dueMarker, '').replace(/^\s*:\s*/, '').split(release)[0].trim();
  return release.test(text)||/\bdue to\b/i.test(text)?'':undefined;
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
        aggregate:/\b(?:assignments|quizzes|labs|papers|reports|presentations|exercises|tests|homework|participation|attendance)\b/i.test(label),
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
  const titleHadUnannounced=titleStatusSuffix.test(title);
  const cleanTitle=cleanAssessmentTitle(title)||title;
  const timing=statedDeadline(when)??when;
  const parsed=parseDates(timing);
  const options=[...new Set([...parsed.dates,...parsed.options])].slice(0,20);
  const isUnannounced=unannounced.test(timing)||titleHadUnannounced;
  const dueDate=!aggregate&&parsed.dates.length===1&&!parsed.options.length&&!isUnannounced?parsed.dates[0]:null;
  const deadlineStatus=dueDate?(tentativeDate.test(when)?'tentative':'stated'):isUnannounced?'unannounced':options.length?'ambiguous':'unknown';
  return {title:cleanTitle,weightPercent,dueDate,aggregate,evidence,deadlineStatus,dateOptions:dueDate?undefined:options,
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


function documentClassEndDate(rows: PdfRow[], parseDates: ParseDates, semester?: { start: string; end: string }) {
  const endRow = rows.find(row => /\b(?:class(?:es)?\s+end\s+date|last\s+day\s+of\s+(?:the\s+)?class(?:es)?)\b/i.test(row.text) && datePattern.test(row.text));
  if (!endRow) return;
  const dates = endRow.cells.flatMap(cell => parseDates(cell.text.replace(/\.\s*,/g, ',')).dates);
  const unique = [...new Set(dates)];
  if (!unique.length) return;
  const inTerm = semester ? unique.filter(date => date >= semester.start && date <= semester.end) : unique;
  const chosen = inTerm.length === 1 ? inTerm[0] : unique.length === 1 ? unique[0] : undefined;
  return chosen ? { date: chosen, row: endRow } : undefined;
}

const lastDayOfClass = /\blast\s+day\s+of\s+(?:the\s+)?class(?:es)?\b/i;

function percentHeaderGradingTable(rows: PdfRow[], index: number, parseDates: ParseDates, semester?: { start: string; end: string }) {
  const header = rows[index], columns = columnsFromHeader(header);
  const weightColumn = columns?.find(column => column.role === 'weight' && column.percent);
  if (!columns || !weightColumn || !columns.some(column => column.role === 'title')) return;
  const headerCols = header.cells.map((cell, idx) => ({ x: cell.x, role: columns[idx]?.role ?? 'other' }));
  const cellRole = (cell: PdfRow['cells'][number]) =>
    headerCols.reduce((best, col) => Math.abs(col.x - cell.x) < Math.abs(best.x - cell.x) ? col : best).role;
  const table: { row: PdfRow; index: number; title?: string; weightText: string; bareWeight?: number; explicitWeight: boolean; date: string }[] = [];
  for (let i = index + 1; i < Math.min(rows.length, index + 100); i++) {
    const row = rows[i];
    if (row.tableColumns !== columns && row.tableColumns !== header.tableColumns || row.page > header.page + 1 ||
        columnsFromHeader(row) || /^\s*(?:total\b|\*\s*the\b)/i.test(row.text)) break;
    const title = row.cells.find(cell => cellRole(cell) === 'title')?.text.trim();
    const weightText = row.cells.filter(cell => cellRole(cell) === 'weight').map(cell => cell.text.trim()).join(' ');
    const explicit = readWeights(weightText);
    const bareMatch = !explicit.length ? /^(\d{1,3}(?:\.\d+)?)$/.exec(weightText) : null;
    const bare = bareMatch && Number(bareMatch[1]) > 0 && Number(bareMatch[1]) <= 100 ? Number(bareMatch[1]) : undefined;
    const date = row.cells.filter(cell => cellRole(cell) === 'date').map(cell => cell.text.trim()).join(' ');
    table.push({ row, index: i, title, weightText, bareWeight: bare, explicitWeight: explicit.length === 1, date });
  }
  const weighted = table.filter(entry => entry.bareWeight !== undefined || entry.explicitWeight);
  if (weighted.length < 2 || !weighted.some(entry => entry.bareWeight !== undefined)) return;
  const totalWeight = weighted.reduce((sum, entry) => sum + (entry.bareWeight ?? readWeights(entry.weightText)[0]), 0);
  if (Math.abs(totalWeight - 100) > 0.01) return;
  const spans = weighted.map((entry, idx) => {
    const nextStart = weighted[idx + 1]?.index ?? (table.at(-1)!.index + 1);
    const lines = table.filter(line => line.index >= entry.index && line.index < nextStart);
    const titleParts = lines.filter(line => line.title && !isBullet(line.title) && !nonAssessmentRow(line.title)).map(line => line.title!);
    const title = titleText(cleanText(titleParts.join(' ')));
    const dateText = lines.map(line => line.date).filter(Boolean).join(' ');
    const weight = entry.bareWeight ?? readWeights(entry.weightText)[0];
    return { entry, lines, title, dateText, weight };
  });
  if (spans.some(span => !span.title || span.title.length > 125 || numericAssessmentTitle.test(span.title))) return;
  const classEnd = documentClassEndDate(rows, parseDates, semester);
  const sharedClassEnd = classEnd && spans.filter(span => lastDayOfClass.test(span.dateText)).length === 1 &&
    spans.every(span => !span.dateText || lastDayOfClass.test(span.dateText))
    ? spans.find(span => lastDayOfClass.test(span.dateText))! : undefined;
  const assessments: DraftAssessment[] = [];
  for (const span of spans) {
    const usesClassEnd = classEnd && (lastDayOfClass.test(span.dateText) || !!sharedClassEnd);
    const timing = usesClassEnd ? classEnd.date : span.dateText;
    const isPluralGroup = !usesClassEnd && !datePattern.test(timing) &&
      /\b(?:quizzes|assignments|tests|labs|essays|papers|reports|presentations|exercises|participation|attendance|discussions)\b/i.test(span.title) &&
      !/\b(?:\d+|first|second|third|one)\b/i.test(span.title);
    const evidenceRows = [
      ...span.lines.slice(0, 15).map(line => line.row),
      ...(usesClassEnd && !lastDayOfClass.test(span.dateText) && sharedClassEnd ? sharedClassEnd.lines.filter(l => l.date).map(l => l.row) : []),
      ...(usesClassEnd ? [classEnd.row] : []),
      header,
    ];
    assessments.push(assessmentFromEvidence(span.title, span.weight, timing, parseDates, evidenceRows.slice(0, 30).map(rowEvidence), isPluralGroup));
  }
  return { assessments, consumed: table.map(entry => entry.index) };
}

export function structuredAssessments(rows:PdfRow[], parseDates:ParseDates, timezone:string, alreadyHandled?: ReadonlySet<number>, semester?: { start: string; end: string }) {
  const assessments:DraftAssessment[]=[], consumed=new Set(alreadyHandled);
  const sections=gradingSections(rows);
  for(let i=0;i<rows.length;i++){
    if(consumed.has(i))continue;
    const interpreted = offsetGradingTable(rows, i, parseDates) ?? percentHeaderGradingTable(rows, i, parseDates, semester) ?? alignedGradeList(rows, i, parseDates);
    if (interpreted) {
      assessments.push(...interpreted.assessments);
      for (const index of interpreted.consumed) consumed.add(index);
      consumed.add(i);
      continue;
    }
    const row=rows[i],roles=row.tableColumns?.map(c=>c.role);
    const hasLeadingTableWeight = !!roles?.includes('weight') && row.cells.some(c => tableCellRole(row, c) === 'weight' && /^\s*\d{1,3}(?:\.\d+)?\s*%/.test(c.text));
    if((!hasLeadingTableWeight && gradingPolicy.test(row.text))||assessmentFragment.test(row.text)||nonAssessmentRow(row.text))continue;
    if(roles?.includes('title') && (roles.includes('date') || roles.includes('weight'))){
      const titleCell=row.cells.findIndex(cell=>tableCellRole(row,cell)==='title');
      const titleAt=titleCell>=0&&numericAssessmentTitle.test(row.cells[titleCell].text.trim())?titleCell+1:titleCell;
      const title=row.cells[titleAt]?.text;
      const date=row.cells.filter(cell=>tableCellRole(row,cell)==='date').map(cell=>cell.text).join(' ');
      const weightColText=row.cells.filter(cell=>tableCellRole(row,cell)==='weight').map(cell=>cell.text).join(' ').trim();
      const leadingParenWeight = /^(\d{1,3}(?:\.\d+)?)\s*%\s*\(/i.exec(weightColText);
      let weights = leadingParenWeight && Number(leadingParenWeight[1]) <= 100
        ? [Number(leadingParenWeight[1])]
        : readWeights(weightColText);
      if (!weights.length && !roles.includes('weight')) {
        const barePctCells = row.cells.filter(c => /^\s*\d{1,3}(?:\.\d+)?\s*%\s*$/.test(c.text));
        if (barePctCells.length === 1) weights = readWeights(barePctCells[0].text);
      }
      if(!title||numericAssessmentTitle.test(title.trim())||tableCellRole(row,row.cells[titleAt])==='weight'||tableCellRole(row,row.cells[titleAt])==='date'||isBullet(title)||assessmentFragment.test(title)||/^(?:method of assessment|assessment|assignment|component|evaluation|item|task|totals?|final grade|course grade|overall grade|total grade|total marks?|course total)\s*$/i.test(title))continue;
      if(row.cells.length<2||(!datePattern.test(date)&&!unannounced.test(date)&&!weights.length)||title.length>100)continue;
      const children:{row:PdfRow;title:string;weight:number|null}[]=[], dates:{row:PdfRow;text:string}[]=[];
      let j=i+1;
      const parentDates=parseDates(date).dates;
      if((!date||parentDates.length>=2)&&weights.length===1)for(;j<Math.min(rows.length,i+24);j++){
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
        const unalignedDates=!aligned?dates.flatMap(entry=>parseDates(entry.text).dates.map(value=>({value,row:entry.row}))):[];
        const sharedGroupDates=unalignedDates.length?unalignedDates:(!dates.length&&parentDates.length>=2?parentDates.map(value=>({value,row})):[]);
        for(let k=0;k<children.length;k++){
          const child=children[k],dateCell=aligned?dates[k]:undefined;
          const evidence=[rowEvidence(child.row),...(dateCell&&dateCell.row!==child.row?[rowEvidence(dateCell.row)]:[])];
          // Inside one parent table cell a bare percentage may apply to several
          // preceding items. Only explicit prose corroborates an individual share.
          const label=rows.findIndex((candidate,n)=>n>=j&&titleText(candidate.text).toLowerCase()===child.title.toLowerCase()&&
            rows.slice(n+1,n+6).some(line=>line.page===candidate.page&&/\b(?:worth|of (?:the )?final grade)\b/i.test(line.text)&&readWeights(line.text).includes(child.weight??-1)));
          if(label>=0)evidence.push(...rows.slice(label,label+6).map(rowEvidence));
          const item={...assessmentFromEvidence(child.title,label>=0?child.weight:null,dateCell?.text||'',parseDates,evidence),parentTitle:group.title};
          if(!item.dueDate&&!item.dateOptions?.length&&sharedGroupDates.length){
            const uniqueDates=[...new Set(sharedGroupDates.map(entry=>entry.value))];
            const proposed=uniqueDates.length===children.length?uniqueDates[k]:undefined;
            item.dateOptions=proposed?[proposed,...uniqueDates.filter(value=>value!==proposed)]:uniqueDates;
            item.deadlineStatus='ambiguous';
            item.quality={status:'uncertain',reasons:['Multiple dates are listed for this group; confirm which date belongs to this deliverable.']};
            for(const entry of sharedGroupDates)if(!evidence.some(ev=>ev.page===entry.row.page&&ev.text===entry.row.text))evidence.push(rowEvidence(entry.row));
          }
          assessments.push(item);
        }
        for(let n=i;n<j;n++)consumed.add(n);
        continue;
      }
      if(weights.length<=1){
        const testList = !date && title.match(/^((?:term\s+)?test)s?\s*[:–—-]\s*(.+)$/i);
        const listed = testList && /,|\band\b/i.test(testList[2]) && parseDates(testList[2]);
        const testGroup = testList && listed && listed.dates.length>1 && !listed.options.length
          ? testList[1]+'s' : undefined;
        const repeated=/^\d+\s*[x×](?:\s|[A-Z])/i.test(title);
        const evidence=[rowEvidence(row)],labels=[title];
        if(repeated&&!datePattern.test(date))for(let k=i+1;k<Math.min(rows.length,i+4);k++){
          const next=rows[k];
          if(!nextTo(rows[k-1],next)||next.tableColumns!==row.tableColumns||readWeights(next.text).length||datePattern.test(next.text))break;
          const label=next.cells.find(cell=>tableCellRole(next,cell)==='title')?.text;
          if(label)labels.push(label);
          evidence.push(rowEvidence(next));consumed.add(k);
        } else if (weights.length === 1 && rows[i + 1]) {
          const next = rows[i + 1];
          if (nextTo(row, next) && next.tableColumns === row.tableColumns && next.cells.length === 1 &&
              tableCellRole(next, next.cells[0]) === 'title' && !readWeights(next.text).length && !datePattern.test(next.text) &&
              !isBullet(next.text) && !nonAssessmentRow(next.text) && next.text.trim().split(/\s+/).length <= 4 &&
              /^[A-Za-z&]/.test(next.text.trim())) {
            labels.push(next.text.trim());
            evidence.push(rowEvidence(next));
            consumed.add(i + 1);
          }
        }
        const joinedLabel = testGroup ?? labels.join(' ');
        const inlineDue = !date && !repeated && !testGroup ? statedDeadline(joinedLabel) : undefined;
        const timing = date || inlineDue || '';
        const ongoingTiming = !!date && !datePattern.test(date) && /\b(?:throughout\s+(?:the\s+)?(?:course|term|semester)|weekly|ongoing|every\s+week)\b/i.test(date);
        const assessment=assessmentFromEvidence(titleText(joinedLabel),weights[0]??null,timing,parseDates,evidence,repeated||!!testGroup||ongoingTiming);
        if(date&&!datePattern.test(date)&&!unannounced.test(date))assessment.submission=date;
        const clock=assessment.dueDate?syllabusClock(timing):null;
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
    const inHeading=assessmentSection.test(row.heading||'');
    if(!explicit||(!inHeading&&!sections.has(i))||Number(explicit[2])>100)continue;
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
    let phased:DraftAssessment[]|null=null;
    if(!repeating&&dates.length>=2){
      const block=[row];
      for(let j=i+1;j<Math.min(rows.length,i+20)&&rows[j].page===row.page&&rows[j].heading===row.heading&&!/^\s*\d+[.)]\s/.test(rows[j].text);j++)block.push(rows[j]);
      phased=extractPhasedDeliverables(block,title,weight,dates,assessmentEvidence,parseDates);
    }
    if(!inHeading&&!repeating&&!phased?.length)continue;
    const aggregate=!!repeating||dates.length>1||/^(?:(?:class|tutorial|lab|seminar|lecture|zoom|online|weekly|in[- ]class)\s+)*(?:participation|engagement|attendance|assignments|quizzes|homework)\b/i.test(title);
    const parent=assessmentFromEvidence(title,weight,timing,parseDates,assessmentEvidence,aggregate);
    assessments.push(parent);
    if(repeating&&Number(repeating[1])===dates.length&&dates.length<=12&&Math.abs(Number(repeating[3])*dates.length-weight)<0.01){
      const singular=title.replace(/(?:ies|sses|s)$/i,ending=>ending==='ies'?'y':ending.slice(0,-1));
      dates.forEach((date,index)=>assessments.push({...assessmentFromEvidence(`${singular} ${index+1}`,Number(repeating[3]),date,parseDates,assessmentEvidence),parentTitle:title}));
    }else if(phased?.length){
      assessments.push(...phased);
    }
    consumed.add(i);
    if(continuation)consumed.add(i+1);
  }
  return {assessments,consumed};
}

export const gradeFormula=/\b(?:grade|score|total)\s*[:=]\s*(?:min|max)\s*\(|\b(?:grade|marks?|points?)\b.{0,60}\b(?:capped at|points? available across|whichever is higher)\b/i;
