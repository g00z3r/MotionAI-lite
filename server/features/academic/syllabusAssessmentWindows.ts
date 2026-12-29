import type { DraftAssessment } from '../../../shared/types';
import { rowEvidence, type PdfCell, type PdfRow } from './pdfLayout';
import { assessmentFromEvidence, readWeights, tentativeDate } from './syllabusAssessments';
import { datePattern, type syllabusDates, unannounced } from './syllabusDates';

const openingHeader = /^(?:(?:release|open(?:ing)?)(?: date)?|availability date|posted date|to be posted on|available (?:on|from))$/i;
const closingHeader = /^(?:due(?: date| on| by(?: date(?:\/time)?)?)?|clos(?:e|ing) date|submission date|deadline)(?:\s*\([^()]{1,55}\))?$/i;
const assessmentLabel = /\b(?:quiz|assignment|assessment|test|exam|project|report|paper|exercise|lab|presentation)\b/i;
const nongraded = /\b(?:practice|not graded|ungraded|optional|make[- ]?up)\b/i;
const numberedHeader = /^(assignment|quiz|test|lab(?: report)?|problem set)\s*(?:no\.?|number|#)$/i;
const exam = '(?:mid[- ]?term(?: exam(?:ination)?| test)?|(?:term )?test|quiz|exam(?:ination)?)';
const examTitle = new RegExp(`^${exam}\\s+#?\\d{1,2}$`, 'i');
const examSchedule = new RegExp(`^(?:tentative )?${exam}s?\\s+(?:dates?|schedule)(?=$|\\s*[:–—-])`, 'i');

function nearby(a: PdfRow, b: PdfRow) {
  return a.page === b.page && a.column === b.column &&
    a.box.y >= b.box.y && a.box.y - b.box.y <= Math.max(24, a.box.height * 2.2);
}

function lane(cells: PdfCell[], anchor: PdfCell, other: PdfCell, allowCentered = false) {
  const limit = Math.min(22, Math.abs(other.x - anchor.x) * .3);
  const matches = cells.filter(cell => Math.abs(cell.x - anchor.x) <= limit);
  if (matches.length === 1) return matches[0];
  if (matches.length || !allowCentered) return;
  const centered = cells.filter(cell => Math.abs(cell.x + cell.width / 2 - anchor.x - anchor.width / 2) <= limit);
  return centered.length === 1 ? centered[0] : undefined;
}

function singleDate(parsed: ReturnType<typeof syllabusDates>) {
  return parsed.dates.length === 1 && !parsed.options.length ? parsed.dates[0] : undefined;
}

/** Recognize a bounded table only when two assessment rows corroborate both labeled date lanes. */
export function assessmentWindows(rows: PdfRow[], parseDates: (text: string) => ReturnType<typeof syllabusDates>) {
  const assessments: DraftAssessment[] = [];
  const consumed = new Set<number>();
  for (const [index, header] of rows.entries()) {
    const opening = header.cells.filter(cell => openingHeader.test(cell.text.trim()));
    const closing = header.cells.filter(cell => closingHeader.test(cell.text.trim()));
    if (opening.length !== 1 || closing.length !== 1 || Math.abs(opening[0].x - closing[0].x) < 45) continue;
    const start = opening[0], end = closing[0];
    const left = Math.min(start.x, end.x);
    const namedNumbers = header.cells[0]?.x < left && numberedHeader.exec(header.cells[0].text.trim())?.[1];
    let titleLane: number | undefined;
    let corroborated = 0;
    const block: {row: PdfRow; index: number; title: string; opening: string; closing: string}[] = [];
    const continuations: {row: PdfRow; index: number; closing: string}[] = [];
    for (let i = index + 1; i < Math.min(rows.length, index + 151); i++) {
      const row = rows[i];
      if (!nearby(rows[i - 1], row) || row.furniture) break;
      const open = lane(row.cells, start, end, !!namedNumbers);
      const close = lane(row.cells, end, start, !!namedNumbers);
      const first = row.cells[0];
      const rawLabel = first?.x < left - 28 ? first.text.trim() : '';
      const label = namedNumbers && /^\d{1,2}$/.test(rawLabel) && Math.abs(first.x - header.cells[0].x) <= 40
        ? `${namedNumbers} ${rawLabel}` : rawLabel;
      if (open && open === close) break;
      const hasOpen = !!open && datePattern.test(open.text);
      const hasClose = !!close && (datePattern.test(close.text) || unannounced.test(close.text));
      if (!label && hasClose && !hasOpen && row.cells.length === 1 && block.length) {
        continuations.push({row, index:i, closing:close.text});
        continue;
      }
      if (label && nongraded.test(label) && (hasOpen || hasClose)) continue;
      if (!label || !assessmentLabel.test(label) || label.length > 100 || !hasOpen && !hasClose) {
        // Split headings, header qualifiers and note/coverage cells have no assessment dates.
        if (row.cells.some(cell => datePattern.test(cell.text)) ||
            (block.length ? row.cells.some(cell => cell.x < left) : i - index > 4)) break;
        continue;
      }
      if (readWeights(row.text).length) break;
      if (titleLane !== undefined && Math.abs(titleLane - first.x) > 16) break;
      titleLane ??= first.x;
      const openingText = hasOpen ? open.text : '';
      const closingText = hasClose ? close.text : '';
      const release = singleDate(parseDates(openingText));
      const due = singleDate(parseDates(closingText));
      if (release && due && release > due) break;
      if (release && due) corroborated++;
      block.push({row, index:i, title:label, opening:openingText, closing:closingText});
    }
    if (corroborated < 2 || new Set(block.map(item => item.title.toLowerCase())).size !== block.length) continue;
    for (const item of block) {
      const nearbyCloses = !item.closing ? continuations.filter(part => Math.abs(part.index - item.index) === 1 &&
        Math.abs(part.row.box.y - item.row.box.y) <= item.row.box.height * .85 &&
        block.filter(other => Math.abs(other.row.box.y - part.row.box.y) <= other.row.box.height * .85).length === 1) : [];
      const extension = nearbyCloses.length === 1 ? nearbyCloses[0] : undefined;
      const openingDate = singleDate(parseDates(item.opening));
      const proposedClose = extension?.closing ?? item.closing;
      const closingDate = singleDate(parseDates(proposedClose));
      const useExtension = !!extension && !!openingDate && !!closingDate && openingDate <= closingDate;
      const sources = [item.row, header, ...(useExtension ? [extension.row] : [])];
      const assessment = assessmentFromEvidence(item.title, null, useExtension ? proposedClose : item.closing, parseDates, sources.map(rowEvidence));
      assessment.releaseDate = openingDate;
      if (assessment.dueDate && tentativeDate.test(sources.map(row => row.text).join(' '))) assessment.deadlineStatus = 'tentative';
      assessments.push(assessment);
      consumed.add(item.index);
      if (useExtension) consumed.add(extension.index);
    }
  }
  // Some exam schedules leave the assessment-label header cell empty. Require
  // the nearby schedule heading and repeated numbered labels in the same lane.
  for (const [index, header] of rows.entries()) {
    const prior = rows[index - 1];
    const heading = prior && prior.page === header.page && prior.column === header.column &&
      prior.box.y - header.box.y <= 70 && examSchedule.test(prior.text.trim()) ? prior : undefined;
    const date = header.cells.find(cell => /^(?:(?:exam|test|quiz|midterm) )?date(?:\s*\(tentative!?\))?$/i.test(cell.text.trim()));
    const titleHeader = header.cells[0];
    const explicitExamHeader = date && titleHeader && titleHeader.x < date.x &&
      new RegExp(`^${exam}(?:\\s*(?:no\\.?|number|#))?$`, 'i').test(titleHeader.text.trim());
    if (!date || !heading && !explicitExamHeader || header.cells.some(cell => openingHeader.test(cell.text.trim()))) continue;
    const block: { row: PdfRow; index: number; title: string; dateText: string }[] = [];
    for (let i = index + 1; i < Math.min(rows.length, index + 51); i++) {
      const row = rows[i];
      if (!nearby(rows[i - 1], row) || row.furniture || consumed.has(i)) break;
      const first = row.cells[0];
      if (!first || first.x >= date.x - 28 || !examTitle.test(first.text.trim()) ||
          (block.length && Math.abs(first.x - block[0].row.cells[0].x) > 16)) break;
      const dates = row.cells.filter(cell => Math.abs(cell.x - date.x) <= 18);
      if (dates.length !== 1 || !datePattern.test(dates[0].text) && !unannounced.test(dates[0].text) ||
          readWeights(row.text).length) break;
      block.push({ row, index: i, title: first.text.trim(), dateText: dates[0].text });
    }
    if (block.filter(item => singleDate(parseDates(item.dateText))).length < 2 ||
        new Set(block.map(item => item.title.toLowerCase())).size !== block.length) continue;
    for (const item of block) {
      const sources = [item.row, header, ...(heading ? [heading] : [])];
      const assessment = assessmentFromEvidence(item.title, null, item.dateText, parseDates, sources.map(rowEvidence));
      if (assessment.dueDate && tentativeDate.test(sources.map(row => row.text).join(' '))) assessment.deadlineStatus = 'tentative';
      assessments.push(assessment);
      consumed.add(item.index);
    }
  }
  return { assessments, consumed };
}
