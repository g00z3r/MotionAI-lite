import type { DraftAssessment } from '../../../shared/types';
import { calendarWeekday } from '../../../shared/academicCalendar';
import { academicTitleKey } from '../../../shared/syllabusReview';
import { rowEvidence, tableCellRole as columnRole, type PdfRow } from './pdfLayout';
import { assessmentFromEvidence, gradingPolicy, nonAssessmentRow, numericAssessmentTitle, readWeights, statedDeadline, tentativeDate } from './syllabusAssessments';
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

const familyNoun = /\b(smartbook|lab(?:orator(?:y|ies)|s)?|quiz(?:zes)?|assignments?|(?:term )?tests?|mid[- ]?terms?|exams?|reflections?|reports?|problem sets?|cases?|discussion responses?)\b/gi;
const compound = /\s+([1-9]\d?)\s*(?:&|and|[-–—])\s*([1-9]\d?)$/i;
const countSuffix = /\s*\(([1-9]\d?)(?:\s+total)?\)$/i;
const productSuffix = /\s*\(([1-9]\d?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*%\)$/i;
const bestOf = /\b(?:best|top)\s+([1-9]\d?)\s+(?:of|out of)\s+([1-9]\d?)\b/i;
const pluralGroup = /\b(?:assignments|labs|laboratories|quizzes|tests|exams|midterms|reflections|reports|problem sets|cases|chapters|discussions|responses|writing activities|homeworks)\s*$/i;
const numberedItem = /\b(smartbook\s+(?:chapters?|ch\.?)|(?:term )?tests?|mid[- ]?terms?(?:\s+exams?)?|exams?|lab(?:oratory)?(?:\s+reports?)?s?|quiz(?:zes)?|assignments?|reflections?|reports?|problem sets?|cases?|discussion responses?)\s*#?\s*([1-9]\d?)\b/i;
const canonicalFamily = (text: string) => text.toLowerCase().replace(/^smartbook.*/, 'smartbook')
  .replace(/^lab(?:orator.*|\s+report.*)$/, 'lab').replace(/^mid[- ]?term.*$/, 'midterm')
  .replace(/^term tests?$/, 'test').replace(/quizzes$/, 'quiz').replace(/s$/, '');
const families = (title: string) => new Set([...title.matchAll(familyNoun)].map(match => canonicalFamily(match[1])));
const ongoingModifier = '(?:(?:zoom|online|weekly|class|course|seminar|tutorial|lab(?:oratory)?|lecture|in[- ]class|active|discussion|reading)\\s+)*';
const ongoingCore = '(?:attendance|participation|engagement|discussions?|homeworks?(?: as assigned)?)';
const ongoingGroup = new RegExp(`^${ongoingModifier}${ongoingCore}(?:\\s*(?:[/&]|and)\\s*${ongoingModifier}${ongoingCore})*$`, 'i');
const gradingWeightCell = /^\s*\d+(?:\.\d+)?\s*%\s*\.?\s*$/;
const weekdays = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const weeklyLabRule = /\b(?:weekly|each week(?:'s)?)\s+lab assignments?\s+(?:are |is )?due\b[^.!?]{0,45}\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i;

// Use the table's explicit total to link a contiguous, more indented set of
// components. The indentation and exact arithmetic must both support the join.
function linkIndentedComponents(rows: PdfRow[], assessments: DraftAssessment[], parseDates: ParseDates, merge: Merge) {
  for (const [index, row] of rows.entries()) {
    if (!row.tableColumns?.some(column => column.role === 'weight') || nonAssessmentRow(row.text)) continue;
    const lead = row.cells.find(cell => columnRole(row, cell) === 'title');
    if (!lead) continue;
    const parent = resolve(assessments, lead.text);
    if (!parent?.weightPercent || parent.parentTitle || parent.dueDate || row.cells.some(cell => columnRole(row, cell) === 'date')) continue;
    const parts: {row: PdfRow; title: string; weight: number; timing: string}[] = [];
    for (const part of rows.slice(index + 1, index + 12)) {
      if (part.page !== row.page || part.tableColumns !== row.tableColumns || nonAssessmentRow(part.text)) break;
      if (part.cells.length === 1 && /^(?:st|nd|rd|th)$/i.test(part.text.trim())) continue;
      const title = part.cells.find(cell => columnRole(part, cell) === 'title');
      if (!title || title.x < lead.x + 8 || !plainLabel(title.text)) break;
      const weightCell = part.cells.find(cell => columnRole(part, cell) === 'weight' && gradingWeightCell.test(cell.text));
      if (!weightCell) break;
      parts.push({row: part, title: title.text, weight: readWeights(weightCell.text)[0],
        timing: part.cells.filter(cell => columnRole(part, cell) === 'date').map(cell => cell.text).join(' ')});
    }
    if (parts.length < 2 || Math.abs(parts.reduce((sum, part) => sum + part.weight, 0) - parent.weightPercent) > .01) continue;
    if (parts.some(part => {
      const child = resolve(assessments, part.title);
      return child?.aggregate || child?.parentTitle && child.parentTitle !== parent.title;
    })) continue;
    parent.aggregate = true;
    for (const part of parts) {
      const matches = assessments.filter(item => nameKey(item.title) === nameKey(part.title));
      if (matches.length > 1) continue;
      const child = assessmentFromEvidence(part.title, part.weight, part.timing, parseDates, [rowEvidence(part.row), rowEvidence(row)]);
      child.parentTitle = parent.title;
      const existing = matches[0];
      if (existing) {
        merge(existing, child);
        existing.parentTitle = parent.title;
      } else assessments.push(child);
    }
  }
}

export function linkRecurringAssessments(rows: PdfRow[], assessments: DraftAssessment[], parseDates: ParseDates, merge: Merge) {
  linkIndentedComponents(rows, assessments, parseDates, merge);
  const groups = new Map<DraftAssessment, {families: Set<string>; members?: number[]; each?: number; count?: number}>();
  for (const parent of assessments) {
    if (parent.parentTitle || parent.optional || parent.weightPercent === null && !parent.aggregate) continue;
    const source = parent.evidence?.[0];
    const raw = (source?.text ?? '').split('\t')[0].trim();
    const title = parent.title;
    const product = productSuffix.exec(title) ?? productSuffix.exec(raw);
    const counted = countSuffix.exec(title) ?? countSuffix.exec(raw);
    const best = bestOf.exec(title) ?? bestOf.exec(source?.text ?? '');
    const numbers = compound.exec(title);
    const multipleDates = /^(?:term )?test$/i.test(title) && [...raw.matchAll(new RegExp(datePattern.source, 'gi'))].length > 1;
    const family = /^smartbook\b/i.test(title) ? new Set(['smartbook']) : families(title);
    const clean = (product && (product.input === title ? title.slice(0, product.index) : raw.slice(0, product.index))) ||
      (counted && counted.input === title && !/\s+total\)$/i.test(title) ? title.slice(0, counted.index) : '') ||
      (multipleDates ? title + 's' : title);
    const isOngoing = !parent.dueDate && !parent.dateOptions?.length && ongoingGroup.test(title);
    if (!family.size && !isOngoing && !/^webwork$/i.test(title)) continue;
    const barePlural = pluralGroup.test(title) && !numberedItem.test(title) &&
      !/^(?:group|team|participation|attendance)\b|\b(?:has written|obtained|considered)\b/i.test(title);
    if (!product && !counted && !best && !numbers && !multipleDates && !barePlural && !isOngoing &&
        !/^(?:smartbook|webwork)$/i.test(title)) continue;
    const earlierTitle = parent.title;
    const namedSmartbook = /^smartbook$/i.test(title) && rows.find(row => /\bsmartbook assignments\b/i.test(row.text));
    parent.title = namedSmartbook ? title + ' assignments' : clean.trim();
    if (namedSmartbook) parent.evidence = [...(parent.evidence ?? []), rowEvidence(namedSmartbook)].slice(0, 30);
    for (const child of assessments) if (child.parentTitle === earlierTitle) child.parentTitle = parent.title;
    parent.aggregate = true;
    const count = Number(product?.[1] ?? counted?.[1] ?? best?.[2]) || undefined;
    const explicitEach = (source?.text ?? '').match(/(?:\b(?:each|apiece)\s+(?:worth\s+)?(\d+(?:\.\d+)?)\s*%|(\d+(?:\.\d+)?)\s*%\s*(?:each|apiece)\b)/i);
    const each = product ? Number(product[2]) : explicitEach ? Number(explicitEach[1] ?? explicitEach[2]) : parent.flexible?.itemWeight;
    const members = numbers && Number(numbers[2]) >= Number(numbers[1]) && Number(numbers[2]) - Number(numbers[1]) <= 24
      ? /[-–—]/.test(numbers[0]) ? Array.from({length: Number(numbers[2]) - Number(numbers[1]) + 1}, (_, i) => Number(numbers[1]) + i)
        : [...new Set([Number(numbers[1]), Number(numbers[2])])] : undefined;
    const recordedCount = count ?? members?.length ?? parent.flexible?.count;
    if (recordedCount || each !== undefined) parent.flexible = {...parent.flexible, count: recordedCount, itemWeight: each};
    if (recordedCount && explicitEach && each === parent.weightPercent && !source?.text.includes('\t') &&
        parent.evidence?.length === 1 && each * recordedCount <= 100) {
      const counting = best ? Number(best[1]) : recordedCount;
      parent.weightPercent = Math.round(each * counting * 10000) / 10000;
    }
    const explicitFamily = !isOngoing && !/^(?:(?:\w+ )?participation|attendance)\b/i.test(title);
    if (explicitFamily) groups.set(parent, {families: family, count: recordedCount, members, each});
  }

  function uniqueParent(title: string, number?: number) {
    const childFamilies = families(title);
    const matches = [...groups].filter(([parent, group]) => nameKey(parent.title) !== nameKey(title) &&
      [...childFamilies].some(family => group.families.has(family)) &&
      (number === undefined || (group.members ? group.members.includes(number) : number <= (group.count ?? Infinity))));
    return matches.length === 1 ? matches[0] : undefined;
  }
  const memberIdentity = (title: string) => {
    const numbered = numberedItem.exec(title);
    return numbered ? canonicalFamily(numbered[1]) + ':' + numbered[2] : undefined;
  };
  for (const child of assessments.slice()) {
    if (child.aggregate || !numberedItem.test(child.title) || !uniqueParent(child.title)) continue;
    const identity = memberIdentity(child.title);
    const simple = numberedItem.exec(child.title)?.[0] === child.title;
    if (!simple) continue;
    const richer = assessments.filter(item => item !== child && !item.aggregate && memberIdentity(item.title) === identity &&
      numberedItem.exec(item.title)?.[0] !== item.title && (!child.parentTitle || !item.parentTitle || child.parentTitle === item.parentTitle) &&
      (!child.dueDate || !item.dueDate || child.dueDate === item.dueDate) &&
      (child.weightPercent === null || item.weightPercent === null || child.weightPercent === item.weightPercent));
    if (richer.length !== 1) continue;
    merge(richer[0], child);
    richer[0].parentTitle ??= child.parentTitle;
    assessments.splice(assessments.indexOf(child), 1);
  }
  for (const child of assessments) {
    if (child.aggregate || child.parentTitle || child.optional) continue;
    const numbered = numberedItem.exec(child.title);
    const exam = /^(?:mid[- ]?term(?: exam)?|final exam)(?:\s+\d+)?$/i.test(child.title);
    const parent = numbered ? uniqueParent(child.title, Number(numbered[2])) : exam ?
      [...groups].filter(([group]) => /^exams$/i.test(group.title)).length === 1 ?
        [...groups].find(([group]) => /^exams$/i.test(group.title)) : undefined : undefined;
    if (!parent) continue;
    child.parentTitle = parent[0].title;
    if (parent[1].each !== undefined && !child.weightOptions?.length && child.weightPercent === null) {
      child.weightPercent = parent[1].each;
      child.evidence = [...(child.evidence ?? []), ...(parent[0].evidence ?? []).slice(0, 1)].slice(0, 30);
    }
  }

  // A numbered item must appear in the schedule or detail rows before an
  // aggregate is split, unless an explicit equal share enumerates the items.
  for (const [parent, group] of groups) {
    if (!group.members || group.each === undefined || group.families.size !== 1) continue;
    const name = [...group.families][0];
    for (const number of group.members) {
      const title = name[0].toUpperCase() + name.slice(1) + ' ' + number;
      if (assessments.some(item => memberIdentity(item.title) === memberIdentity(title))) continue;
      assessments.push({...assessmentFromEvidence(title, group.each, '', parseDates, parent.evidence ?? []), parentTitle: parent.title});
    }
  }

  const weeklyLabs = rows.flatMap((row, index) => {
    const next = rows[index + 1];
    const sources = next && next.page === row.page && next.column === row.column && row.box.y - next.box.y < 24
      ? [row, next] : [row];
    const text = sources.map(source => source.text).join(' ');
    const rule = weeklyLabRule.exec(text);
    return rule && !/\b(?:unless|except|instead|following|next)\b/i.test(rule[0])
      ? [{sources, day: rule[1].toLowerCase()}] : [];
  });
  const readingChapterEvidence = rows.find(source => /\bsmartbook\b.*\bchapters?\b|\bchapters?\b.*\bsmartbook\b/i.test(source.text));
  const smartbookGroups = [...groups.keys()].filter(parent => /^smartbook\b/i.test(parent.title));
  for (const [index, header] of rows.entries()) {
    const schedule = header.cells.find(cell => /^(?:week(?:\s*#|\s*\/\s*date)?|date)$/i.test(cell.text.trim()));
    if (!schedule || header.cells.length < 2) continue;
    const lanes = header.cells.filter(cell => /^(?:assignments?|assessments?|deliverables?|graded work|due(?:\s*\/.*)?|related .+|(?:topic|reading)s?|source|activities)$/i.test(cell.text.trim()));
    if (!lanes.length) continue;
    const due = header.cells.find(cell => dateHeading.test(cell.text.trim()) && !/^dates?$/i.test(cell.text.trim()));
    let previous = header;
    const calendarLane = header.cells.find(cell => /^dates?$/i.test(cell.text.trim()));
    const block = [];
    for (const row of rows.slice(index + 1, index + 150)) {
      if (row.furniture) continue;
      if (row.page !== header.page || row.column !== header.column || previous.box.y - row.box.y > 48 ||
          row.cells.some(cell => /^(?:week|date|schedule|grading scheme)$/i.test(cell.text.trim()))) break;
      previous = row;
      block.push(row);
    }
    const fullRows = block.filter(row => row.cells.length === header.cells.length && row.cells.some(cell => datePattern.test(cell.text))).slice(0, 5);
    const position = (index: number) => {
      const starts = fullRows.map(row => row.cells[index].x).sort((a, b) => a - b);
      return starts[Math.floor(starts.length / 2)] ?? header.cells[index].x;
    };
    const starts = header.cells.map((cell, index) => ({cell, x: position(index)}));
    const laneOf = (x: number) => starts.reduce((best, lane) => Math.abs(lane.x - x) < Math.abs(best.x - x) ? lane : best).cell;
    for (const row of block) {
      if (nonAssessmentRow(row.text) || policy.test(row.text)) continue;
      for (const cell of row.cells) {
        const lane = laneOf(cell.x);
        if (!lanes.includes(lane)) continue;
        const text = cell.text.trim();
        const chapter = /^chapters?\s+([1-9]\d?)\s*$/i.exec(text);
        const readingLink = chapter && /^source$/i.test(lane.text) && smartbookGroups.length === 1 && readingChapterEvidence;
        const named = readingLink ? 'Smartbook Chapter ' + chapter[1] : text;
        const member = numberedItem.exec(named);
        if (!member || member.index !== 0 || compound.test(named) || /^(?:\s*[-–]\s*\d|\s*(?:and|&)\s*\d)/i.test(named.slice(member[0].length))) continue;
        const relation = uniqueParent(named, Number(member[2]));
        if (!relation) continue;
        const [parent, group] = relation;
        const weeklyLab = canonicalFamily(member[1]) === 'lab' && /\b(?:lab (?:work|assignments?)|labs)\b/i.test(parent.title)
          ? weeklyLabs : [];
        const title = member[0].replace(/\bch\.?(?=\s)/i, 'Chapter') + (weeklyLab.length ? ' assignment' : '');
        const siblings = assessments.filter(item => !item.aggregate && memberIdentity(item.title) === memberIdentity(title));
        if (siblings.length > 1 || siblings[0]?.parentTitle && siblings[0].parentTitle !== parent.title) continue;
        const otherDate = due && row.cells.find(candidate => laneOf(candidate.x) === due)?.text;
        const scheduled = calendarLane && row.cells.find(candidate => laneOf(candidate.x) === calendarLane)?.text;
        const dates = scheduled ? parseDates(scheduled) : undefined;
        const matchingWeekday = dates?.dates.length === 1 && !dates.options.length && weeklyLab.find(rule =>
          rule.day === weekdays[calendarWeekday(dates.dates[0]) - 1]?.toLowerCase());
        const timing = statedDeadline(text) ?? otherDate ?? (matchingWeekday ? scheduled! : '');
        const evidence = [rowEvidence(row), rowEvidence(header), ...(parent.evidence ?? []).slice(0, 1),
          ...(readingLink ? [rowEvidence(readingLink)] : []), ...(matchingWeekday ? matchingWeekday.sources.map(rowEvidence) : [])];
        const child = {...assessmentFromEvidence(siblings[0]?.title ?? title, group.each ?? null, timing, parseDates, evidence), parentTitle: parent.title};
        if (siblings[0]) {
          merge(siblings[0], child);
          siblings[0].parentTitle = parent.title;
        } else assessments.push(child);
      }
    }
  }
}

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
      if (!plainLabel(title) || numericAssessmentTitle.test(title) || nonAssessmentRow(title)) break;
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
const topicHeading = /^(?:topics?|contents?)$/i;
const weekDateHeading = /^week\s+(?:of|beginning|starting)$/i;
const mixedHeading = /^(?:topics?|readings?)\s*\/\s*(?:assignments?|assessments?)$/i;
const assessmentAtMeeting = /^(?:(?:mid[- ]?term|final)\s*(?:examination|exam|test)?|(?:term )?test\s*#?\s*\d+|(?:mid[- ]?term|exam)\s*#?\s*\d+)$/i;
const presentationProse = /\b(?:make|give|deliver|prepare)\s+(?:a\s+)?(?:brief\s+)?(?:\d+(?:\s*[-–]\s*\d+)?[- ]?minute\s+)?presentation\b/i;
const classMeetingProse = new RegExp(`${presentationProse.source}|\\b(?:in[- ]class|before class)\\b`, 'i');
const isPresentationAssessment = (item: DraftAssessment) =>
  (item.evidence ?? []).some(ev => presentationProse.test(ev.text) && !/\bnot be graded\b/i.test(ev.text));
const isClassMeetingAssessment = (item: DraftAssessment) =>
  assessmentAtMeeting.test(item.title) ||
  (item.evidence ?? []).some(ev => classMeetingProse.test(ev.text) && !/\bnot be graded\b/i.test(ev.text));
const resolveTopicPresentation = (assessments: DraftAssessment[], label: string) => {
  const forms = [label, label.replace(/s$/i, '')];
  for (const form of forms) {
    const match = resolve(assessments, form, false);
    if (match && isPresentationAssessment(match)) return match;
  }
  return undefined;
};

const weightedDescription = /^(.{3,100}?)\s*\(\s*(\d{1,3}(?:\.\d+)?)\s*%\s*\)\s*:/;
const descriptionTitle = /^(.{3,80}?)\s*[:–—-]\s+\S/;
const dueLine = /^due(?:\s+date)?(?:\s*:\s*|\s+)(.+)$/i;
const dueDatePrefix = /^(?:(?:on|by)\s+)?(?:(?:Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\.?,?\s+)?$/i;
const restrictedTiming = /\b(?:if|unless|except|depending on|tentative|subject to change|late|grace period|extensions?|rescheduled)\b/i;

export function linkWrappedNamedDeadlines(rows: PdfRow[], assessments: DraftAssessment[], parseDates: ParseDates, merge: Merge) {
  for (const [index, lead] of rows.entries()) {
    const next = rows[index+1];
    if (!next || lead.cells.length !== 1 || next.cells.length !== 1 || lead.method === 'table' || next.method === 'table' ||
        next.page !== lead.page || next.column !== lead.column || next.heading !== lead.heading ||
        Math.abs(next.box.x-lead.box.x)>10 || lead.box.y<=next.box.y || lead.box.y-next.box.y>lead.box.height*1.8 ||
        [lead,next].some(row=>row.furniture||policy.test(row.text)||nonAssessmentRow(row.text))) continue;
    const dateFirst = lead.text.match(/\b(?:the )?(?:deadline|due date) for (?:the )?([^.!?;]{2,80}?) (?:is|will be)\s*:?\s*$/i);
    const subject = lead.text.match(/(?:^|[.!?]\s+)the ([\p{L}\d &'’/-]{2,80}?)\s+(?:is|will be)\s*$/iu);
    const timing = dateFirst ? next.text : next.text.match(dueLine)?.[1];
    const title = dateFirst?.[1] ?? subject?.[1];
    if (!timing || !title || restrictedTiming.test(timing) || /\bdue to\b/i.test(next.text)) continue;
    const dateAt = timing.search(datePattern);
    if (dateAt<0 || !/^(?:(?:on|by)\s+)?(?:(?:noon|midnight)\s+)?(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*\.?\s*,?\s+)?$/i.test(timing.slice(0,dateAt))) continue;
    const exact = resolve(assessments,title,false);
    const tokens = (text: string) => text.toLowerCase().match(/[\p{L}\d]+/gu)?.join(' ') ?? '';
    const label = tokens(title);
    const abbreviated = !exact && label.length>=8 && assessments.filter(item=>!item.aggregate &&
      (' '+tokens(item.title)+' ').includes(' '+label+' '));
    const target = exact ?? (abbreviated && abbreviated.length===1 && abbreviated[0].dueDate ? abbreviated[0] : undefined);
    if (!target) continue;
    const candidate = assessmentFromEvidence(target.title,null,timing,parseDates,[rowEvidence(lead),rowEvidence(next)]);
    if (candidate.dueDate) merge(target,candidate);
  }
}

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
    const assessmentLane = header.cells.find(cell => assignmentHeading.test(cell.text.trim()) || mixedHeading.test(cell.text.trim()));
    const weekDate = header.cells.find(cell => weekDateHeading.test(cell.text.trim()));
    const topicColumn = header.cells.find(cell => topicHeading.test(cell.text.trim()));
    const topicLane = !assessmentLane && weekDate && topicColumn;
    const assignment = assessmentLane || topicLane;
    const mixed = assignment && mixedHeading.test(assignment.text.trim());
    const dateColumn = header.cells.find(cell => dateHeading.test(cell.text.trim()) &&
      (!topicColumn || !/^dates?$/i.test(cell.text.trim())));
    const meetingDateColumn = topicColumn && header.cells.find(cell => /^dates?$/i.test(cell.text.trim()));
    const date = dateColumn;
    const week = weekDate || meetingDateColumn || header.cells.find(cell => /^week(?:\s*\/\s*date)?$/i.test(cell.text.trim()));
    if (!assignment || (!date && !week) || mixed && !date || header.cells.length < 2) continue;
    const block = [];
    for (const row of rows.slice(index + 1, index + 151)) {
      if (row.heading !== header.heading || row.page > header.page + 1 || row.column !== header.column ||
          row.cells.some(cell => dateHeading.test(cell.text.trim())) || policy.test(row.text)) break;
      if (row.furniture) continue;
      const closest = (x: number) => row.cells.find(cell => Math.abs(cell.x - x) <= 28 &&
        !header.cells.some(other => Math.abs(other.x - cell.x) < Math.abs(x - cell.x)));
      const closestByCenter = (target: PdfRow['cells'][number]) => {
        const targetCenter = target.x + target.width / 2;
        return row.cells.find(cell => {
          const center = cell.x + cell.width / 2;
          const dist = Math.abs(center - targetCenter);
          return dist <= 75 && !header.cells.some(other => other !== target && Math.abs(center - (other.x + other.width / 2)) < dist);
        });
      };
      const label = closest(assignment.x)?.text.trim();
      const topic = topicColumn && topicColumn !== assignment ? (closest(topicColumn.x) ?? closestByCenter(topicColumn))?.text.trim() : undefined;
      const timing = closest((date ?? week)!.x)?.text.trim().replace(/^(?:week\s+)?\d+\s*:\s*/i, '');
      block.push({row, label, topic, timing});
    }
    const numeric = block.flatMap(entry => [...(entry.timing ?? '').matchAll(/\b(\d{1,2})\/(\d{1,2})(?!\/\d)\b/g)]);
    const monthFirst = numeric.some(([, , day]) => Number(day) > 12);
    const dayFirst = numeric.some(([, day]) => Number(day) > 12);
    for (const [offset, entry] of block.entries()) {
      if (!entry.timing || !datePattern.test(entry.timing) && !unannounced.test(entry.timing)) continue;
      const timing = monthFirst === dayFirst ? entry.timing : entry.timing.replace(/\b(\d{1,2})\/(\d{1,2})(?!\/\d)\b/g, (_, a: string, b: string) => {
        const month = Number(monthFirst ? a : b), day = monthFirst ? b : a;
        const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        return names[month - 1] ? names[month - 1] + ' ' + day : _;
      });
      const scoped = [rows[index - 1], header].filter((source): source is PdfRow =>
        !!source && source.page === header.page && source.column === header.column && header.box.y <= source.box.y && source.box.y - header.box.y < 45);
      const dateOrder = timing === entry.timing ? undefined : block.find(({timing}) =>
        [...(timing ?? '').matchAll(/\b(\d{1,2})\/(\d{1,2})(?!\/\d)\b/g)].some(match => Number(match[monthFirst ? 2 : 1]) > 12));

      // Check Topic column for scheduled in-class presentation assessments on a single dated meeting row.
      if (entry.topic && !weekDate && plainLabel(entry.topic)) {
        const presented = resolveTopicPresentation(assessments, entry.topic);
        if (presented && !presented.dueDate) {
          const candidate = assessmentFromEvidence(presented.title, null, timing, parseDates,
            [...scoped, entry.row, ...(dateOrder && dateOrder !== entry ? [dateOrder.row] : [])].map(rowEvidence));
          if (candidate.dueDate) {
            if (scoped.some(source => tentativeDate.test(source.text))) candidate.deadlineStatus = 'tentative';
            merge(presented, candidate);
          }
        }
      }

      if (!entry.label) continue;
      const next = block[offset + 1];
      const wrapped = next?.label && !next.timing && next.row.cells.length === 1 &&
        entry.row.box.y - next.row.box.y <= entry.row.box.height * 2.2;
      const label = wrapped && !resolve(assessments, entry.label, false) ? entry.label + ' ' + next.label : entry.label;
      if (!plainLabel(label)) continue;
      const existing = resolve(assessments, label, false);
      if (!existing) continue;
      // A teaching week identifies when work appears in the schedule. Without a separate
      // due-date column, only examinations or explicitly in-class/before-class deliverables
      // use the class meeting date.
      const classMeetingLink = !weekDate && !mixed && !!assessmentLane && isClassMeetingAssessment(existing);
      if ((!date || mixed) && !assessmentAtMeeting.test(label) && !classMeetingLink) continue;
      const parent = topicLane && existing.parentTitle && resolve(assessments, existing.parentTitle, true);
      // A week-start column is contextual. A distinct grading date list can
      // corroborate a named test on that day without inferring other dates.
      const listedTestDate = parent && parent.evidence?.find(source => {
        const assessmentCell = source.text.split('\t').find(cell => /^(?:term )?tests?\s*[:–—-]/i.test(cell.trim()));
        if (!assessmentCell) return false;
        const listed = parseDates(assessmentCell), scheduled = parseDates(entry.timing!);
        const test = label.match(/^(?:term )?test\s*#?\s*(\d+)$/i);
        return test && listed.dates.length > 1 && !listed.options.length &&
          scheduled.dates.length === 1 && !scheduled.options.length && listed.dates[Number(test[1]) - 1] === scheduled.dates[0];
      });
      if (weekDate && !date && !listedTestDate) continue;
      const candidate = assessmentFromEvidence(existing.title, null, timing, parseDates,
        [...scoped, entry.row, ...(label !== entry.label && next ? [next.row] : []),
          ...(dateOrder && dateOrder !== entry ? [dateOrder.row] : [])].map(rowEvidence));
      if (listedTestDate) candidate.evidence?.push(listedTestDate);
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
