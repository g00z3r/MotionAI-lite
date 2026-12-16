import type { AcademicDocumentFact } from '../../../shared/types';
import { datePattern } from './syllabusDates';
import { gradeFormula, gradingPolicy } from './syllabusAssessments';
import { rowEvidence, type PdfRow } from './pdfLayout';
import { cleanText, nearbyRows, sameTextLane, textKey } from './syllabusContext';

const weekStart = /^\s*week\s+(\d{1,2})\b\s*[:|–—-]?\s*/i;
const bullet = /^\s*(?:[-–—•▪◦·⁃]\s+|\d+[.)]\s+)/u;
const policySignal = /\b(?:late (?:assignments?|work|submissions?|penalt\w*)|submission policy|attendance policy|extension policy|missed (?:work|assessment|exam|test)|make-up (?:test|exam))\b/i;
const gradingSignal = /\b(?:pass\s*[/–-]\s*fail|best\s+(?:\d+|of)|drop(?:ped)?\s+(?:the\s+)?lowest|lowest\s+\w+\s+(?:will be|is)\s+dropped|bonus\s+(?:marks?|points?|grades?|credit)|extra credit|grading (?:schemes?|options?)|(?:alternative|alternate)\s+(?:grading|weighting|assessment)|(?:weight|marks?)\b.{0,65}\b(?:transfer|reallocat|redistribut)|\d+\s+[\p{L} -]+?\s*[x×]\s*\d+(?:\.\d+)?\s*%)\b/iu;
const passageHeading = /^(?:late (?:assignments?|work|submissions?)|submission policy|attendance policy|course polic\w*|absences?(?:, missed work, illness)?|grading (?:polic\w*|schemes?|options?)|(?:required |assigned )?readings?|(?:course |learning )?resources?|textbooks?|assessment requirements?|assessment criteria|rubrics?|references)\s*(?:\/\s*policy)?\s*:?$/i;
const cancellation = /\b(?:no (?:class(?:es)?|lectures?|tutorials?|labs?)|cancelled)\b/i;
const ending = /[.!?][”"')\]]*$/u;
const dangling = /(?:[,;:(]|\b(?:unless|except|if|when|provided|including|such as|and|or|to|of|for|in|on|with|by|the|a|an))$/i;
const explicitHeading = (row: PdfRow) => row.cells.length === 1 && (passageHeading.test(row.text.trim()) ||
  row.heading === row.text && !/^[A-Z]{2,5}$/.test(row.text));
const normalized = (parts: string[]) => cleanText(parts.join(' ').replace(/(\p{L})-\s+(?=\p{Ll})/gu, '$1-'));
const dateOnly = /^(?:(?:mon|tue|wed|thu|fri|sat|sun)\w*\.?[, ]+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\.?\s+\d{1,2}\b[\d\s,.:–—/-]*$/i;

function noteKind(row: PdfRow, section?: string): AcademicDocumentFact['kind'] | undefined {
  const text = cleanText(row.text), heading = section ?? row.heading ?? '';
  if (cancellation.test(text) && datePattern.test(text)) return 'cancellation';
  if (policySignal.test(text) || policySignal.test(heading) || /^course polic/i.test(heading)) return 'policy';
  if (gradingPolicy.test(text) || gradingSignal.test(text) || gradeFormula.test(text) ||
      /\b(?:participation|attendance)\b.{0,50}\b(?:mandatory|required)\b/i.test(text) ||
      /(?:points|marks)/i.test(heading) && /\[\s*0\s*,\s*\d+(?:\.\d+)?\s*\]/.test(text) ||
      /\b(?:to pass|passing grade|minimum grade)\b/i.test(text)) return 'grading';
  if (/^(?:(?:assigned|required)\s+)?readings?\s*:/i.test(text) || /^(?:assigned|required) readings?/i.test(heading)) return 'reading';
  if (/^(?:(?:course|learning) )?resources?\s*:|^required textbooks?\b/i.test(text) || /^(?:(?:course|learning) )?resources?|^textbooks?/i.test(heading)) return 'resource';
  if (/^(?:assessment criteria|rubric)/i.test(text) || /^(?:assessment criteria|rubrics?)/i.test(heading)) return 'rubric';
  if (/^(?:submission instructions|assessment requirements?|assignment requirements?)\s*:/i.test(text) || /^assessment requirements?/i.test(heading)) return 'requirement';
}

function canContinue(previous: PdfRow, next: PdfRow, last: string) {
  if (!sameTextLane(previous, next) || next.cells.length !== 1 || explicitHeading(next) || weekStart.test(next.text) ||
      /^\s*[\p{L}][\p{L} /-]{1,45}:\s*$/u.test(next.text)) return false;
  if (nearbyRows(previous, next, Math.max(23, previous.box.height * 2))) return true;
  return next.page === previous.page + 1 && !!previous.pageHeight && !!next.pageHeight &&
    previous.box.y < previous.pageHeight * .23 && next.box.y > next.pageHeight * .76 &&
    dangling.test(last) && /^[\p{Ll}(]/u.test(next.text.trim());
}

function passages(rows: PdfRow[], used: Set<PdfRow>) {
  const facts: AcademicDocumentFact[] = [];
  let section: string | undefined;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (used.has(row)) { section = undefined; continue; }
    if (explicitHeading(row) && !ending.test(row.text.trim())) {
      section = passageHeading.test(row.text.trim()) ? row.text.trim().replace(/\s*:\s*$/, '') : undefined;
      if (section) continue;
    }
    const kind = noteKind(row, section);
    if (!kind) continue;
    const evidence = [row];
    const parts = [row.text];
    if (row.cells.length === 1 && kind !== 'cancellation') {
      const before = rows[i - 1];
      if (before && !used.has(before) && !explicitHeading(before) && !noteKind(before, section) && !ending.test(before.text.trim()) &&
          !bullet.test(row.text) && canContinue(before, row, before.text) && /^[\p{Ll}]/u.test(row.text.trim())) {
        evidence.unshift(before); parts.unshift(before.text);
      }
      while (evidence.length < 29) {
        const next = rows[i + 1], previous = rows[i], last = cleanText(parts.at(-1)!);
        if (!next || used.has(next) || !canContinue(previous, next, last) || bullet.test(next.text)) break;
        if (ending.test(last) && (kind === 'reading' || kind === 'resource' || noteKind(next, section) && noteKind(next, section) !== kind)) break;
        // A full line followed by a conditional sentence may qualify the rule.
        if (ending.test(last) && !section && !/^(?:if|unless|except|provided|however|in (?:the|this) case|otherwise)\b/i.test(next.text.trim())) break;
        evidence.push(next); parts.push(next.text); i++;
      }
    }
    const text = normalized(parts);
    if (!text || passageHeading.test(text)) continue;
    const truncated = dangling.test(text) || row.cells.length === 1 && !ending.test(text) && ['policy', 'grading', 'requirement'].includes(kind);
    facts.push({ kind, text: text.slice(0, 6000), label: section, completeness: truncated || text.length > 6000 ? 'partial' : undefined,
      evidence: evidence.map(rowEvidence) });
  }
  return facts;
}

function weeklyFacts(rows: PdfRow[]) {
  const facts: AcademicDocumentFact[] = [], used = new Set<PdfRow>();
  const anchors = rows.flatMap((row, index) => {
    const match = weekStart.exec(row.cells[0]?.text ?? '');
    return match ? [{ row, index, week: Number(match[1]), tail: row.cells[0].text.slice(match[0].length) }] : [];
  });
  const start = (anchor: typeof anchors[number]) => {
    const left = anchor.row.cells[0].x;
    let start = anchor.index;
    // Vertically centered week labels can sit below the first topic bullet.
    // A date or other week-column cell ends the search into the previous week.
    for (let i = anchor.index - 1; i >= Math.max(0, anchor.index - 5); i--) {
      const row = rows[i];
      if (!nearbyRows(row, anchor.row, 44) || row.cells.some(cell => cell.x < left + 12)) break;
      if (bullet.test(row.cells[0].text) && !/^\s*[-•]\s*(?:chapter|readings?)\b/i.test(row.cells[0].text)) start = i;
    }
    return start;
  };
  for (const [n, anchor] of anchors.entries()) {
    const { row, index, week } = anchor;
    const following = anchors[n + 1];
    if (row.heading && /grading|assessments?/i.test(row.heading) && row.tableColumns) continue;
    const limit = Math.min(following ? start(following) : rows.length, index + 38);
    const block = rows.slice(start(anchor), index + 1);
    for (let i = index + 1; i < limit; i++) {
      const next = rows[i];
      const previous = block.at(-1)!;
      if (!nearbyRows(previous, next, 37) || passageHeading.test(next.text.trim()) ||
          explicitHeading(next) && next.cells[0].x <= row.cells[0].x + 5 || noteKind(next) === 'policy') break;
      if (row.cells.length === 1 && block.every(item => item.cells.length === 1) && next.cells.length === 1 &&
          (bullet.test(next.text) || /^\s*\d+[.)]/.test(next.text)) && !anchor.tail.trim()) break;
      block.push(next);
    }
    const lanes: { x: number; parts: { text: string; rows: PdfRow[] }[] }[] = [];
    const lanesByX = (x: number) => {
      const found = lanes.find(lane => Math.abs(lane.x - x) <= 9);
      if (found) return found;
      const lane = { x, parts: [] };
      lanes.push(lane);
      return lane;
    };
    for (const item of block) for (const [column, cell] of item.cells.entries()) {
      const text = cleanText(item === row && column === 0 ? anchor.tail : cell.text);
      if (!text || /^(?:CLASS|(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*\.?\s+\d{1,2}[.,]?\s+)?NO(?:\s+CLASS(?:ES)?)?)$/i.test(text) || dateOnly.test(text) || /^\d{1,2}\s*%$/.test(text)) continue;
      const lane = lanesByX(cell.x);
      const prior = lane.parts.at(-1);
      if (prior && !bullet.test(text)) { prior.text = normalized([prior.text, text]); prior.rows.push(item); }
      else lane.parts.push({ text: text.replace(bullet, ''), rows: [item] });
    }
    const left = row.cells[0].x;
    const ordered = lanes.sort((a, b) => a.x - b.x);
    const title = ordered.find(lane => Math.abs(lane.x - left) <= 9);
    const topicLane = ordered.find(lane => lane.x > left + 9);
    const hasTable = block.some(item => item.cells.length > 1);
    // In a schedule, the first spatial lane after the week is the topic lane
    // only when the week lane contains its own title or dates and there are
    // independent reading lanes in this or the following week.
    const titleParts = title?.parts.filter(part => !cancellation.test(part.text) && !/^reading week\b/i.test(part.text)) ?? [];
    const isReading = (value: string) => /^(?:chapter|readings?\b|pages?\b|pp\.|additional readings?)\s*/i.test(value);
    const subjectParts = [...titleParts, ...(hasTable ? (topicLane?.parts ?? []).filter(part => !isReading(part.text)) : [])];
    const topics = subjectParts.filter((part, index, all) => {
      const key = textKey(part.text);
      return key && !all.some((other, i) => i !== index && (textKey(other.text).startsWith(key + ' ') || i < index && textKey(other.text) === key));
    });
    if (!topics.length || topics.every(part => !/\p{L}{3}/u.test(part.text))) continue;
    const uniqueRows = (items: PdfRow[]) => [...new Set([row, ...items])].slice(0, 30).map(rowEvidence);
    const topic = topics.map(part => part.text.replace(/[,;:]$/, '')).join(' · ');
    facts.push({ kind: 'topic', week, text: `Week ${week} — ${topic}`.slice(0, 6000), completeness: dangling.test(topic) ? 'partial' : undefined,
      evidence: uniqueRows(subjectParts.flatMap(part => part.rows)) });
    const readingParts = ordered.filter(lane => lane !== title).flatMap(lane =>
      lane === topicLane ? lane.parts.filter(part => isReading(part.text)) : lane.parts);
    if (readingParts.length) {
      const seen = new Set<string>();
      const reading = readingParts.filter(part => { const key = textKey(part.text); if (seen.has(key)) return false; seen.add(key); return true; });
      facts.push({ kind: 'reading', week, text: `Week ${week} — ${reading.map(part => part.text).join(' · ')}`.slice(0, 6000),
        completeness: reading.some(part => dangling.test(part.text)) ? 'partial' : undefined, evidence: uniqueRows(readingParts.flatMap(part => part.rows)) });
    }
    for (const item of block) used.add(item);
  }
  return { facts, used };
}

export function extractSourceNotes(rows: PdfRow[]): AcademicDocumentFact[] {
  const source = rows.filter(row => !row.furniture && !/^\s*(?:page )?\d+\s*$/i.test(row.text));
  const { facts, used } = weeklyFacts(source);
  // Within each category, repeated statements share their original passages.
  const unique = new Map<string, AcademicDocumentFact>();
  for (const fact of [...passages(source, used), ...facts]) {
    const key = `${fact.kind}:${fact.week ?? ''}:${textKey(fact.text)}`;
    const previous = unique.get(key);
    if (previous) previous.evidence = [...previous.evidence, ...fact.evidence].slice(0, 30);
    else unique.set(key, fact);
  }
  return [...unique.values()].slice(0, 80);
}
