import type { DraftAssessment, SourceEvidence, StudentContext, SyllabusDraft, SyllabusSourceRow } from './types';
import { academicTitleKey } from './syllabusReview';

type Candidate = { value: string; label: string; tentative?: true; evidence?: SourceEvidence[]; inferredYear?: true };
type SharedDeadline = { id: string; entity: string; value: string; evidence: SourceEvidence[] };
type Field = 'courseCode' | 'courseName' | 'date' | 'weight' | 'group' | 'contact' | 'duplicate' | 'conflict';
export type ResolutionTask = {
  id: string;
  field: Field;
  index?: number;
  entity: string;
  question: string;
  evidence: SourceEvidence[];
  context: string[];
  candidates: Candidate[];
  response: 'text' | 'date' | 'percentage' | 'choice' | 'acknowledge';
  validation: string;
  unresolved?: string;
  required: boolean;
  value?: string;
  sharedDeadlines?: SharedDeadline[];
};
export type ResolutionAnswer = { kind: 'candidate' | 'value'; value: string } | { kind: 'unresolved' } |
  { kind: 'shared-year'; deadlines: Pick<SharedDeadline, 'id' | 'value'>[] };
type Term = Pick<StudentContext['semester'], 'start' | 'end'>;

const has = (options?: unknown[]) => !!options?.length;
const evidenceKey = (e: SourceEvidence) => JSON.stringify([e.page, e.locator, e.box?.x, e.box?.y, e.text]);
export const uniqueSourceEvidence = (entries: SourceEvidence[]) => [...new Map(entries.map(e => [evidenceKey(e), e])).values()];
function matchingDateEvidence(value: string, entries: SourceEvidence[]) {
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime())) return [];
  const month = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }).format(date);
  const day = date.getUTCDate();
  const word = month === 'September' ? '(?:September|Sept|Sep)' : `(?:${month}|${month.slice(0, 3)})`;
  const named = new RegExp(`\\b${word}\\.?\\s+0?${day}(?:st|nd|rd|th)?\\b(?:,?\\s+((?:19|20)\\d{2})\\b)?|\\b0?${day}(?:st|nd|rd|th)?\\s+${word}\\b(?:,?\\s+((?:19|20)\\d{2})\\b)?`, 'gi');
  return entries.filter(entry => entry.text.includes(value) || [...entry.text.matchAll(named)].some(match =>
    !(match[1] ?? match[2]) || (match[1] ?? match[2]) === value.slice(0, 4)) ||
    [...entry.text.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/g)].some(([, first, second, year]) =>
      (!year || value.slice(0, 4).endsWith(year)) &&
      [[first, second], [second, first]].some(([m, d]) => Number(m) === date.getUTCMonth() + 1 && Number(d) === day)));
}

const groupKey = (a: DraftAssessment) => academicTitleKey(a.title);
const rank = (candidates: Candidate[]) => candidates.filter(c => c.evidence?.length)
  .sort((a, b) => b.evidence!.length - a.evidence!.length).slice(0, 3);

export function surroundingSource(evidence: SourceEvidence, rows: SyllabusSourceRow[] = []) {
  const index = rows.findIndex(row => row.page === evidence.page && (evidence.locator ? row.locator === evidence.locator :
    evidence.box ? row.box?.x === evidence.box.x && row.box.y === evidence.box.y : row.text === evidence.text));
  if (index < 0) return { before: [], after: [], anchor: evidence };
  const anchor = rows[index];
  const sameRegion = (row: SyllabusSourceRow) => row.page === anchor.page && row.column === anchor.column && row.heading === anchor.heading;
  const before = rows.slice(Math.max(0, index - 2), index).filter(sameRegion);
  const after = rows.slice(index + 1, index + 3).filter(sameRegion);
  const header = anchor.method === 'table' && !anchor.tableHeader && rows.slice(Math.max(0, index - 60), index).reverse().find(row => row.tableHeader && sameRegion(row));
  if (header && !before.includes(header)) before.unshift(header);
  return { before, after, anchor };
}

export function resolutionTasks(draft: SyllabusDraft, term: Term, usedCodes: string[] = [], includeOptionalContacts = false): ResolutionTask[] {
  const tasks: ResolutionTask[] = [];
  const groups = draft.assessments.filter(a => a.aggregate && a.include !== false);
  const firstByKey = new Map<string, DraftAssessment>();
  const duplicateCode = (code: string) => usedCodes.some(other => academicTitleKey(code) === academicTitleKey(other));
  for (const field of ['courseCode', 'courseName'] as const) {
    const code = field === 'courseCode';
    const value = draft[field]?.trim();
    if (value && !(code && duplicateCode(value))) continue;
    tasks.push({ id: field, field, entity: 'Course', question: code ? draft.courseCodeOptions?.length ? 'Which course code should be used?' : 'What is the course code?' : 'What is the course name?',
      evidence: draft.details?.evidence ?? [], context: code ? draft.warnings.filter(w => w.startsWith('Course code evidence')) : [],
      candidates: code ? (draft.courseCodeOptions ?? []).filter(candidate => !duplicateCode(candidate.value)) : [], response: 'text', validation: code ? 'Enter a unique course code, up to 30 characters.' : 'Enter a course name, up to 100 characters.',
      unresolved: 'Keep the draft for later', required: true, value });
  }
  draft.assessments.forEach((row, index) => {
    if (row.include === false) return;
    const parent = groups.find(g => groupKey(g) === academicTitleKey(row.parentTitle ?? ''));
    const entity = row.title || 'Assessment';
    const base = { index, entity, context: [...(row.parentTitle ? [`Assessment group: ${row.parentTitle}`] : []), ...(row.quality?.reasons ?? [])],
      evidence: uniqueSourceEvidence([...(row.evidence ?? []), ...(parent?.evidence?.slice(0, 1) ?? [])]) };
    const key = row.existingId || groupKey(row);
    const duplicate = key ? firstByKey.get(key) : undefined;
    if (key && !duplicate) firstByKey.set(key, row);
    if (duplicate) {
      // A group may have dependent children, and an existing destination may
      // have saved history. Full editing provides the merge and link controls.
      const canOmit = !row.aggregate && !row.existingId;
      tasks.push({ ...base, id: `duplicate:${index}`, field: 'duplicate', question: 'Does this assessment need its own entry?',
        context: [`Another entry is named ${duplicate.title}.`, ...base.context],
        evidence: uniqueSourceEvidence([...base.evidence, ...(duplicate.evidence ?? [])]), candidates: [],
        response: canOmit ? 'text' : 'acknowledge', validation: canOmit ? 'Use a distinct title, up to 150 characters.' : 'Edit the duplicate and any linked records together.',
        unresolved: canOmit ? 'Leave this entry out' : undefined, required: true });
      return;
    }
    const outside = !!row.dueDate && (row.dueDate < term.start || row.dueDate > term.end);
    const year = !row.dueDate && !row.reviewDecisions?.date ? row.deadlineYearSuggestion : undefined;
    const needsYear = !row.dueDate && !row.reviewDecisions?.date && row.deadlineStatus === 'unknown' &&
      (row.quality?.reasons.includes('Year is unresolved.') ?? false);
    const dates = !row.aggregate && (has(row.dateOptions) || outside || row.deadlineStatus === 'tentative' && !row.reviewDecisions?.date || row.deadlineStatus === 'conflicting' || !!year || needsYear);
    const weights = has(row.weightOptions);
    if (dates || row.aggregate && (row.dueDate || row.start || row.end)) {
      const inTerm = (value: string) => value >= term.start && value <= term.end && (!row.releaseDate || value >= row.releaseDate);
      const candidates: Candidate[] = [...new Set(row.dateOptions ?? [])].filter(inTerm)
        .map(value => ({ value, label: value, evidence: matchingDateEvidence(value, row.evidence ?? []) }));
      if (year && inTerm(year.value)) candidates.push({ value: year.value, label: year.value, evidence: year.evidence, inferredYear: true });
      if (row.dueDate && row.deadlineStatus === 'tentative' && !outside) {
        candidates.unshift({ value: row.dueDate, label: `Keep ${row.dueDate} as tentative`, tentative: true, evidence: matchingDateEvidence(row.dueDate, row.evidence ?? []) });
      }
      tasks.push({ ...base, context: year ? ['The syllabus gives a month and day. The suggested year comes from your semester.', ...base.context] : base.context,
        id: `date:${index}`, field: 'date', question: row.aggregate ? 'Clear the deadline from this grading group?' : 'When is this assessment due?',
        candidates: rank(candidates), response: row.aggregate ? 'acknowledge' : 'date',
        validation: row.aggregate ? 'Grading groups cannot have an individual deadline.' : `Choose a date from ${term.start} through ${term.end}.`,
        unresolved: 'Leave deadline unknown', required: outside || !!row.aggregate || row.quality?.status === 'conflicting', value: row.dueDate ?? undefined });
    }
    if (weights) tasks.push({ ...base, id: `weight:${index}`, field: 'weight', question: 'What percentage is this worth?',
      candidates: rank([...new Set(row.weightOptions)].map(value => ({ value: String(value), label: `${value}%`, evidence: (row.evidence ?? []).filter(entry =>
        [...entry.text.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:%|percent\b)/gi)].some(match => Number(match[1]) === value)) }))), response: 'percentage',
      validation: 'Enter a percentage from 0 to 100.', unresolved: 'Leave weight unknown', required: row.quality?.status === 'conflicting' });
    if (!dates && !weights && row.quality?.status === 'conflicting') tasks.push({ ...base, id: `conflict:${index}`, field: 'conflict',
      question: 'Keep these details for later review?', candidates: [], response: 'acknowledge', validation: 'Review the source before confirming the import.',
      unresolved: 'Keep as shown', required: true });
    if (row.parentTitle && !parent) tasks.push({ ...base, id: `group:${index}`, field: 'group', question: 'Which grading group contains this assessment?',
      candidates: rank(groups.filter(g => g !== row).map(g => ({ value: g.title, label: g.title,
        evidence: (row.evidence ?? []).filter(entry => academicTitleKey(entry.text).includes(groupKey(g))) }))), response: 'choice',
      validation: 'Choose an included group, or keep the assessment on its own.', unresolved: 'Keep as standalone', required: true });
  });
  if (includeOptionalContacts) draft.details?.people?.forEach((person, index) => {
    if (!person.email || person.name) return;
    tasks.push({ id: `contact:${index}`, index, field: 'contact', entity: person.email, question: 'Whose email address is this?',
      evidence: person.evidence ?? [], context: [], candidates: [], response: 'text', validation: 'Enter a name, up to 150 characters.',
      unresolved: 'Keep email without a name', required: false });
  });
  const sharedByYear = new Map<string, SharedDeadline[]>();
  for (const task of tasks) {
    const [candidate] = task.candidates;
    if (task.field !== 'date' || task.required || task.candidates.length !== 1 || !candidate.inferredYear || !candidate.evidence?.length) continue;
    const year = candidate.value.slice(0, 4);
    const deadlines = sharedByYear.get(year) ?? [];
    deadlines.push({ id: task.id, entity: task.entity, value: candidate.value, evidence: candidate.evidence });
    sharedByYear.set(year, deadlines);
  }
  for (const task of tasks) {
    const deadlines = sharedByYear.get(task.candidates[0]?.value.slice(0, 4));
    if (deadlines && deadlines.length > 1 && deadlines.some(deadline => deadline.id === task.id)) task.sharedDeadlines = deadlines;
  }
  return tasks.sort((a, b) => Number(b.required) - Number(a.required));
}

/** Applies only a current task. Completion still goes through the normal import validator and Store. */
export function applyResolution(draft: SyllabusDraft, term: Term, id: string, answer: ResolutionAnswer, usedCodes: string[] = []): SyllabusDraft {
  const task = resolutionTasks(draft, term, usedCodes, true).find(entry => entry.id === id);
  if (!task) throw new Error('This question has changed. Review the current details.');
  if (answer.kind === 'shared-year') {
    const deadlines = task.sharedDeadlines;
    if (!deadlines || deadlines.length !== answer.deadlines.length || deadlines.some((deadline, i) =>
      deadline.id !== answer.deadlines[i].id || deadline.value !== answer.deadlines[i].value)) {
      throw new Error('The proposed dates have changed. Review the current dates.');
    }
    return deadlines.reduce((current, deadline) =>
      applyResolution(current, term, deadline.id, { kind: 'candidate', value: deadline.value }, usedCodes), draft);
  }
  if (answer.kind === 'unresolved' && !task.unresolved) throw new Error(task.validation);
  if (answer.kind === 'unresolved' && (task.field === 'courseCode' || task.field === 'courseName' || task.field === 'contact')) return draft;
  if (!['value', 'candidate', 'unresolved'].includes(answer.kind)) throw new Error(task.validation);
  const value = answer.kind === 'unresolved' ? undefined : typeof answer.value === 'string' ? answer.value.trim() : '';
  const candidate = answer.kind === 'candidate' && task.candidates.find(entry => entry.value === value);
  if (answer.kind === 'candidate' && !candidate || answer.kind === 'value' && (!value || ['choice', 'acknowledge'].includes(task.response))) throw new Error(task.validation);
  if (task.field === 'courseCode' || task.field === 'courseName') {
    if (!value || value.length > (task.field === 'courseCode' ? 30 : 100) || task.field === 'courseCode' &&
      usedCodes.some(code => academicTitleKey(code) === academicTitleKey(value))) throw new Error(task.validation);
    return { ...draft, [task.field]: value };
  }
  if (task.field === 'contact') {
    if (!value || value.length > 150) throw new Error(task.validation);
    return { ...draft, details: { ...draft.details, people: draft.details?.people?.map((person, i) => i === task.index ? { ...person, name: value } : person) } };
  }
  const previous = draft.assessments[task.index!];
  const row = { ...previous };
  if (task.field === 'duplicate') {
    if (answer.kind === 'unresolved') row.include = false;
    else {
      if (!value || value.length > 150 || draft.assessments.some(a => a !== previous && a.include !== false && groupKey(a) === academicTitleKey(value))) throw new Error(task.validation);
      row.title = value;
      row.replace = false;
    }
  }
  if (task.field === 'date') {
    if (value) {
      const instant = new Date(`${value}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 10) !== value || value < term.start || value > term.end) throw new Error(task.validation);
    }
    row.dueDate = value ?? null;
    row.dateOptions = undefined;
    row.deadlineYearSuggestion = undefined;
    row.deadlineStatus = value ? candidate && candidate.tentative ? 'tentative' : 'stated' : 'unknown';
    if (!row.dueDate || row.dueDate !== previous.dueDate) { row.start = undefined; row.end = undefined; }
  }
  if (task.field === 'weight') {
    const number = value === undefined ? null : Number(value);
    if (number !== null && (!Number.isFinite(number) || number < 0 || number > 100)) throw new Error(task.validation);
    const parent = draft.assessments.find(a => a.include !== false && a.aggregate && groupKey(a) === academicTitleKey(row.parentTitle ?? ''));
    const total = parent?.weightPercent;
    if (parent && total != null && !parent.informational && !row.optional && number != null) {
      const siblings = draft.assessments.filter(a => a !== previous && a.include !== false && !a.optional && academicTitleKey(a.parentTitle ?? '') === groupKey(parent));
      if (siblings.reduce((sum, a) => sum + (a.weightPercent ?? 0), number) > total + 0.01) throw new Error(`Component weights would exceed ${parent.title}'s ${total}% total.`);
    }
    row.weightPercent = number;
    row.weightOptions = undefined;
  }
  if (task.field === 'group') row.parentTitle = value;
  if (task.field === 'date' || task.field === 'weight' || task.field === 'group') {
    row.reviewDecisions = { ...row.reviewDecisions, [task.field]: answer.kind === 'unresolved' ? 'left-open'
      : candidate && candidate.inferredYear ? 'term-year'
      : candidate && candidate.evidence?.length && task.field !== 'group' ? 'source-choice' : 'student-entry' };
  }
  if (task.field === 'date' || task.field === 'weight' || task.field === 'conflict') {
    row.replace = false;
    if (!has(row.dateOptions) && !has(row.weightOptions) && row.deadlineStatus !== 'conflicting' && row.quality?.status === 'conflicting') {
      row.quality = { status: 'uncertain', reasons: ['The source conflict was reviewed.'] };
    }
  }
  return { ...draft, assessments: draft.assessments.map((a, i) => i === task.index ? row : a) };
}
