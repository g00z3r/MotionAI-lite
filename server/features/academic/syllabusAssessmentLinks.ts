import type { DraftAssessment } from '../../../shared/types';
import { academicTitleKey } from '../../../shared/syllabusReview';
import { rowEvidence, type PdfRow } from './pdfLayout';
import { assessmentFromEvidence, gradingPolicy, readWeights, tentativeDate } from './syllabusAssessments';
import { datePattern, unannounced } from './syllabusDates';

type ParseDates = Parameters<typeof assessmentFromEvidence>[3];
type Merge = (existing: DraftAssessment, incoming: DraftAssessment) => void;

const policy = /\b(?:late (?:policy|penalt\w*|submissions?|assignments?)|make[ -]?up|missed (?:assessment|coursework|exam|test)|academic consideration|accommodations?|reallocat\w*|for example)\b/i;
const gradeSection = /\b(?:grading|evaluation|assessment|course requirements)\b/i;
const grouped = /^(?:(?:\d+|two|three|four|five|six|seven|eight|nine|ten)\s+)?(?:[\w-]+ )?(?:assignments|quizzes|reports|tests|homework|participation|engagement|attendance|writing activities|exercises)\b/i;
const numbered = /^(assignments?|quiz(?:zes)?|tests?|term tests?|mid[- ]?terms?|lab reports?|problem sets?|essays?|projects?)\s*#?\s*(\d{1,2})$/i;
const familyKey = (name: string) => academicTitleKey(name.toLowerCase().replace(/quizzes$/, 'quiz').replace(/s$/, ''));
const shortName = (title: string) => title.trim().replace(/^(?:your|the)\s+/i, '').replace(/^final\s+(?=(?:\w+\s+)+(?:proposal|outline|draft)$)/i, '');
const nameKey = (title: string) => {
  const number = title.replace(/^(?:in[- ]class|take[- ]home)\s+/i, '').match(numbered);
  return number ? familyKey(number[1]) + number[2] : academicTitleKey(shortName(title));
};
const plainLabel = (label: string) => label.length >= 3 && label.length <= 100 &&
  /^[\p{L}\d][\p{L}\d &'’#():/–-]*$/u.test(label) && label.split(/\s+/).length <= 12 && !policy.test(label);

function resolve(assessments: DraftAssessment[], title: string, aggregate?: boolean) {
  const candidates = assessments.filter(item => (aggregate === undefined || !!item.aggregate === aggregate) && nameKey(item.title) === nameKey(title));
  return candidates.length === 1 ? candidates[0] : undefined;
}

// Some PDFs put the percent sign in a column heading, while others omit
// the title heading entirely. Require an aligned, complete grade breakdown.
export function recoverGradeLists(rows: PdfRow[], parseDates: ParseDates) {
  const assessments: DraftAssessment[] = [], consumed = new Set<number>();
  for (const [index, header] of rows.entries()) {
    if (consumed.has(index)) continue;
    const unit = header.cells.at(-1);
    const declared = unit && /^(?:%|percentage|weight\s*\(%\))$/i.test(unit.text.trim());
    if (declared && header.tableColumns?.some(column => column.role === 'title')) continue;
    const start = declared ? index + 1 : index;
    const first = rows[start];
    if (!first || first.cells.length !== 2 || !gradeSection.test(first.heading ?? '') || policy.test(first.heading ?? '')) continue;
    const entries: {title: string; weight: number; row: PdfRow}[] = [];
    let totalRow: PdfRow | undefined;
    for (const row of rows.slice(start, start + 32)) {
      if (row.page !== first.page || row.column !== first.column || row.heading !== first.heading ||
          row.cells.length !== 2 || Math.abs(row.cells[0].x - first.cells[0].x) > 16 ||
          Math.abs(row.cells[1].x - first.cells[1].x) > 28 ||
          (entries.at(-1)?.row.box.y ?? first.box.y) - row.box.y > 36) break;
      const title = row.cells[0].text.trim(), value = row.cells[1].text.trim();
      const weight = /^(\d{1,3}(?:\.\d+)?)\s*%$/.exec(value) ?? (declared ? /^(\d{1,3}(?:\.\d+)?)$/.exec(value) : null);
      if (!weight || Number(weight[1]) > 100) break;
      if (/^total(?: weight)?$/i.test(title)) {
        if (Number(weight[1]) === 100) totalRow = row;
        break;
      }
      if (!plainLabel(title)) break;
      entries.push({title, weight: Number(weight[1]), row});
    }
    if (entries.length < 2 || declared && !totalRow && header.cells.length === 1 ||
        Math.abs(entries.reduce((sum, entry) => sum + entry.weight, 0) - 100) > .01 ||
        new Set(entries.map(entry => nameKey(entry.title))).size !== entries.length) continue;
    for (const [offset, entry] of entries.entries()) {
      consumed.add(start + offset);
      const evidence = [entry.row, ...(declared ? [header] : [])].map(rowEvidence);
      assessments.push(assessmentFromEvidence(entry.title, entry.weight, '', parseDates, evidence, grouped.test(entry.title)));
    }
  }
  return {assessments, consumed};
}

export function linkAssessmentBreakdowns(rows: PdfRow[], assessments: DraftAssessment[], parseDates: ParseDates, merge: Merge) {
  for (const [index, row] of rows.entries()) {
    const parentLine = row.text.match(/^\s*(?:[•▪●*-]\s*|\d+[.)]\s+)?(.{2,90}?)\s*[:–-]?\s*\(?\s*(\d+(?:\.\d+)?)\s*%\s*\)?\s*[:(]?\s*(?:(?:composed|made up) of|consists of|broken down into)\b/i);
    if (!parentLine) continue;
    const title = parentLine[1].trim(), total = Number(parentLine[2]);
    if (!plainLabel(title) || total <= 0 || total > 100) continue;
    const matchingParents = assessments.filter(item => nameKey(item.title) === nameKey(title));
    const existingParent = matchingParents[0];
    if (matchingParents.length > 1 || existingParent?.weightOptions?.length ||
        existingParent?.weightPercent != null && existingParent.weightPercent !== total) continue;
    const parts = [];
    for (const part of rows.slice(index + 1, index + 16)) {
      const entry = part.text.match(/^\s*(?:[o○◦▪•–*-]\s+|\d+[.)]\s+)(.{2,100}?)\s*\(\s*(\d+(?:\.\d+)?)\s*%\s*\)\s*(.*)$/i);
      if (!entry || part.page !== row.page || part.column !== row.column || part.heading !== row.heading ||
          !plainLabel(entry[1].replace(/\\$/, ''))) break;
      // A second bullet on the parent's left margin begins another item.
      if (part.box.x < row.box.x + 6 && !/^\s*[o○◦]\s+/i.test(part.text)) break;
      parts.push({source: part, title: entry[1].trim(), weight: Number(entry[2]), timing: entry[3]});
    }
    const sum = parts.reduce((value, part) => value + part.weight, 0);
    if (parts.length < 2 || new Set(parts.map(part => nameKey(part.title))).size !== parts.length ||
        (Math.abs(sum - total) > .01 && Math.abs(sum - 100) > .01)) continue;
    const container = assessmentFromEvidence(title, total, '', parseDates, [rowEvidence(row)], true);
    const parent = existingParent ?? container;
    if (existingParent) merge(existingParent, container);
    else assessments.push(parent);
    parent.aggregate = true;
    for (const part of parts) {
      const matching = assessments.filter(item => nameKey(item.title) === nameKey(part.title));
      if (matching.length > 1) continue;
      const existing = matching[0];
      if (existing && (existing === parent || existing.aggregate || existing.parentTitle && nameKey(existing.parentTitle) !== nameKey(parent.title))) continue;
      const share = Math.round(part.weight * (Math.abs(sum - total) <= .01 ? 1 : total / 100) * 1e6) / 1e6;
      const evidence = [rowEvidence(part.source), rowEvidence(row)];
      const child = assessmentFromEvidence(part.title, share, part.timing, parseDates, evidence);
      child.parentTitle = parent.title;
      if (!existing) assessments.push(child);
      else {
        // The generic row parser may already have copied this local percentage
        // as a course weight. Only discard it when this is its sole source.
        if (existing.weightPercent === part.weight && existing.evidence?.length === 1 &&
            existing.evidence[0].page === evidence[0].page && existing.evidence[0].text === evidence[0].text) existing.weightPercent = null;
        merge(existing, child);
        existing.parentTitle = parent.title;
      }
    }
  }
}

const dateHeading = /^(?:dates?|due(?: date)?s?|deadlines?|submission dates?|assessment dates?)$/i;
const assignmentHeading = /^(?:assignments?|assessments?|evaluations?|deliverables?)$/i;
const mixedHeading = /^(?:topics?|readings?)\s*\/\s*(?:assignments?|assessments?)$/i;
const assessmentAtMeeting = /^(?:(?:mid[- ]?term|final)\s*(?:examination|exam|test)?|(?:term )?test\s*#?\s*\d+|(?:mid[- ]?term|exam)\s*#?\s*\d+)$/i;

const weightedDescription = /^(.{3,100}?)\s*\(\s*(\d{1,3}(?:\.\d+)?)\s*%\s*\)\s*:/;
const descriptionTitle = /^(.{3,80}?)\s*[:–—-]\s+\S/;
const dueLine = /^due(?:\s+date)?(?:\s*:\s*|\s+)(.+)$/i;
const dueDatePrefix = /^(?:(?:on|by)\s+)?(?:(?:Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\.?,?\s+)?$/i;
const restrictedTiming = /\b(?:if|unless|except|depending on|tentative|subject to change|late|grace period|extensions?|rescheduled)\b/i;

// A standalone Due line belongs to the assessment description it sits under.
// Keep the scope within one uninterrupted left-aligned block of PDF prose.
export function linkAssessmentProseDeadlines(rows: PdfRow[], assessments: DraftAssessment[], parseDates: ParseDates, merge: Merge) {
  for (const [index, lead] of rows.entries()) {
    if (lead.cells.length !== 1 || !(gradeSection.test(lead.heading ?? '') || /\bcourse deliverables\b/i.test(lead.heading ?? '')) ||
        policy.test(`${lead.heading ?? ''} ${lead.text}`) || gradingPolicy.test(lead.text)) continue;
    const weighted = lead.text.match(weightedDescription);
    if (!weighted || !plainLabel(weighted[1])) continue;
    const [, label, weight] = weighted;
    const existing = resolve(assessments, label, false);
    if (!existing || existing.optional || Number(weight) !== existing.weightPercent || existing.weightOptions?.length ||
        existing.deadlineStatus === 'unannounced') continue;
    const block = [lead];
    for (const row of rows.slice(index + 1, index + 10)) {
      const gap = block.at(-1)!.box.y - row.box.y;
      if (row.page !== lead.page || row.heading !== lead.heading || row.cells.length !== 1 || row.furniture ||
          gap < 0 || gap > Math.max(20, lead.box.height * 1.7)) break;
      if (row.column !== lead.column || Math.abs(row.box.x - lead.box.x) > 12 ||
          weightedDescription.test(row.text) || descriptionTitle.test(row.text) && !dueLine.test(row.text) ||
          policy.test(row.text) || gradingPolicy.test(row.text)) break;
      block.push(row);
    }
    if (restrictedTiming.test(block.map(row => row.text).join(' '))) continue;
    for (const row of block.slice(1)) {
      const timing = row.text.match(dueLine)?.[1];
      const dateAt = timing?.search(datePattern) ?? -1;
      if (!timing || dateAt < 0 || !dueDatePrefix.test(timing.slice(0, dateAt)) || unannounced.test(timing) ||
          /\b(?:either|or|between)\b/i.test(timing)) continue;
      const candidate = assessmentFromEvidence(existing.title, null, timing, parseDates, [rowEvidence(lead), rowEvidence(row)]);
      if (candidate.dueDate) merge(existing, candidate);
    }
  }
}

export function linkAssessmentSchedules(rows: PdfRow[], assessments: DraftAssessment[], parseDates: ParseDates, merge: Merge) {
  for (const [index, header] of rows.entries()) {
    const assignment = header.cells.find(cell => assignmentHeading.test(cell.text.trim()) || mixedHeading.test(cell.text.trim()));
    const mixed = assignment && mixedHeading.test(assignment.text.trim());
    const date = header.cells.find(cell => dateHeading.test(cell.text.trim()));
    const week = header.cells.find(cell => /^week(?:\s*\/\s*date)?$/i.test(cell.text.trim()));
    if (!assignment || (!date && !week) || mixed && !date || header.cells.length < 2) continue;
    const block = [];
    for (const row of rows.slice(index + 1, index + 151)) {
      if (row.heading !== header.heading || row.page > header.page + 1 || row.column !== header.column ||
          row.cells.some(cell => dateHeading.test(cell.text.trim())) || policy.test(row.text)) break;
      if (row.furniture) continue;
      const closest = (x: number) => row.cells.find(cell => Math.abs(cell.x - x) <= 28 &&
        !header.cells.some(other => Math.abs(other.x - cell.x) < Math.abs(x - cell.x)));
      const label = closest(assignment.x)?.text.trim();
      const timing = closest((date ?? week)!.x)?.text.trim().replace(/^(?:week\s+)?\d+\s*:\s*/i, '');
      block.push({row, label, timing});
    }
    const numeric = block.flatMap(entry => [...(entry.timing ?? '').matchAll(/\b(\d{1,2})\/(\d{1,2})(?!\/\d)\b/g)]);
    const monthFirst = numeric.some(([, , day]) => Number(day) > 12);
    const dayFirst = numeric.some(([, day]) => Number(day) > 12);
    for (const [offset, entry] of block.entries()) {
      if (!entry.timing || !datePattern.test(entry.timing) && !unannounced.test(entry.timing) || !entry.label) continue;
      const next = block[offset + 1];
      const wrapped = next?.label && !next.timing && next.row.cells.length === 1 &&
        entry.row.box.y - next.row.box.y <= entry.row.box.height * 2.2;
      const label = wrapped && !resolve(assessments, entry.label, false) ? entry.label + ' ' + next.label : entry.label;
      // A teaching week identifies when work appears in the schedule. Only an
      // examination can use that meeting date without a separate date column.
      if ((!date || mixed) && !assessmentAtMeeting.test(label)) continue;
      if (!plainLabel(label)) continue;
      const existing = resolve(assessments, label, false);
      if (!existing) continue;
      const timing = monthFirst === dayFirst ? entry.timing : entry.timing.replace(/\b(\d{1,2})\/(\d{1,2})(?!\/\d)\b/g, (_, a: string, b: string) => {
        const month = Number(monthFirst ? a : b), day = monthFirst ? b : a;
        const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        return names[month - 1] ? names[month - 1] + ' ' + day : _;
      });
      const scoped = [rows[index - 1], header].filter((source): source is PdfRow =>
        !!source && source.page === header.page && source.column === header.column && header.box.y <= source.box.y && source.box.y - header.box.y < 45);
      const dateOrder = timing === entry.timing ? undefined : block.find(({timing}) =>
        [...(timing ?? '').matchAll(/\b(\d{1,2})\/(\d{1,2})(?!\/\d)\b/g)].some(match => Number(match[monthFirst ? 2 : 1]) > 12));
      const candidate = assessmentFromEvidence(existing.title, null, timing, parseDates,
        [...scoped, entry.row, ...(label !== entry.label && next ? [next.row] : []),
          ...(dateOrder && dateOrder !== entry ? [dateOrder.row] : [])].map(rowEvidence));
      if (candidate.dueDate && scoped.some(source => tentativeDate.test(source.text))) candidate.deadlineStatus = 'tentative';
      if (candidate.dueDate || candidate.dateOptions?.length || candidate.deadlineStatus === 'unannounced') merge(existing, candidate);
    }
  }
}

const ordinalWords = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const familyLabel = 'quiz(?:zes)?|assignments?|term tests?|tests?|lab reports?|problem sets?|essays?';
const ordinalTiming = new RegExp(`^(?:the\\s+)?(${ordinalWords.join('|')})\\s+(${familyLabel})\\s+(?:(?:is|will be)\\s+)?(?:due|(?:will\\s+)?take(?:s)? place|(?:will\\s+)?occur(?:s)?)\\s+(?:on\\s+)?(.+)$`, 'i');
const product = new RegExp(`^[\\p{Co}\\p{S}•–-]*\\s*(${familyLabel})\\s*[:–-]\\s*(\\d{1,2})\\s*[x×]\\s*(\\d+(?:\\.\\d+)?)\\s*%\\s*\\.?$`, 'iu');

export function linkNamedDeadlines(rows: PdfRow[], assessments: DraftAssessment[], parseDates: ParseDates, merge: Merge) {
  const products = new Map<string, {row: PdfRow; title: string; count: number; each: number}[]>();
  for (const row of rows) {
    if (policy.test(`${row.heading ?? ''} ${row.text}`) || gradingPolicy.test(row.text)) continue;
    const match = row.text.match(product);
    if (!match) continue;
    const family = familyKey(match[1]), count = Number(match[2]), each = Number(match[3]);
    if (count < 2 || count > 12 || each <= 0 || count * each > 100) continue;
    const entries = products.get(family) ?? [];
    entries.push({row, title: match[1], count, each});
    products.set(family, entries);
  }
  const groups = new Map<string, {parent: DraftAssessment; row: PdfRow; count: number; each: number}>();
  for (const [family, [entry, ...others]] of products) {
    if (others.some(other => other.count !== entry.count || other.each !== entry.each)) continue;
    const groupEvidence = [rowEvidence(entry.row)];
    const total = Math.round(entry.count * entry.each * 1e6) / 1e6;
    const match = resolve(assessments, entry.title);
    if (!match && assessments.some(item => nameKey(item.title) === nameKey(entry.title))) continue;
    const proposal = assessmentFromEvidence(entry.title, total, '', parseDates, groupEvidence, true);
    const parent = match ?? proposal;
    if (match) {
      // A percentage on the product line alone is a per-item share.
      if (match.weightPercent === entry.each && match.evidence?.length === 1 &&
          match.evidence[0].page === groupEvidence[0].page && match.evidence[0].text === groupEvidence[0].text) match.weightPercent = null;
      merge(match, proposal);
      if (match.weightPercent !== total || match.weightOptions?.length) continue;
    } else assessments.push(parent);
    parent.aggregate = true;
    groups.set(family, {parent, row: entry.row, count: entry.count, each: entry.each});
  }

  for (const row of rows) {
    if (policy.test(`${row.heading ?? ''} ${row.text}`) || gradingPolicy.test(row.text) || !datePattern.test(row.text)) continue;
    for (const cell of row.cells) {
      const text = cell.text.trim().replace(/^[\p{Co}\p{S}•–-]+\s*|^o\s+/u, '');
      const ordinal = text.match(ordinalTiming);
      const dateFirst = ordinal ? null : text.match(/^(.{3,32}?)\s*[:–—]\s*(.+)$/);
      const datedLead = dateFirst && datePattern.test(dateFirst[1]) && dateFirst[1].search(datePattern) <= 10 ? dateFirst : null;
      const namedDue = ordinal || datedLead ? null : text.match(/^(.{3,100}?)\s+(?:(?:is|will be)\s+)?due\b\s*:?\s*(.+)$/i);
      const explicit = datedLead?.[2].match(/^(.{3,100}?)\s+(?:(?:is|will be)\s+)?due\b/i);
      const number = ordinal ? ordinalWords.indexOf(ordinal[1].toLowerCase()) + 1 : undefined;
      const label = ordinal ? `${ordinal[2]} ${number}` : explicit?.[1] ?? datedLead?.[2] ?? namedDue?.[1];
      const timing = ordinal?.[3] ?? datedLead?.[1] ?? namedDue?.[2];
      if (!label || !timing || !plainLabel(label)) continue;
      const member = label.match(numbered);
      const group = member ? groups.get(familyKey(member[1])) : undefined;
      const validGroup = group && member && Number(member[2]) <= group.count ? group : undefined;
      if (datedLead && !explicit && !validGroup && !(/\b(?:schedule|outline)\b/i.test(row.heading ?? '') &&
          (assessmentAtMeeting.test(label) || /^quiz\s*#?\d+$/i.test(label)))) continue;
      const existing = resolve(assessments, label, false);
      if (!existing && (!validGroup || assessments.some(item => nameKey(item.title) === nameKey(label)))) continue;
      if (existing?.parentTitle && validGroup && nameKey(existing.parentTitle) !== nameKey(validGroup.parent.title)) continue;
      const deadlineClause = timing.split(/;|\b(?:grace period|late cutoff|late submissions?|extensions?)\b/i)[0];
      const item = assessmentFromEvidence(existing?.title ?? label.replace(/^\p{L}/u, c => c.toUpperCase()), validGroup?.each ?? null, deadlineClause, parseDates,
        [rowEvidence(row), ...(validGroup ? [rowEvidence(validGroup.row)] : [])]);
      if (!item.dueDate && !item.dateOptions?.length) continue;
      if (existing) {
        merge(existing, item);
        existing.parentTitle ??= validGroup?.parent.title;
      } else {
        item.parentTitle = validGroup?.parent.title;
        assessments.push(item);
      }
    }
  }
}
