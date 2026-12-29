import { formatCalendarDate as shortDateLabel } from './presentationDates';
import type { DraftAssessment, SourceEvidence, StudentContext, SyllabusDraft, SyllabusSourceRow } from './types';
import { academicTitleKey } from './syllabusReview';
import { rankAssessmentEvidence, syllabusPassageKind } from './syllabusEvidence';
import { relativeDeadlineDate, relativeDeadlineLabel, type DeadlineMeeting } from './relativeDeadline';

export type Candidate = { value: string; label: string; displayLabel?: string; sourceLabel?: string; tentative?: true; evidence?: SourceEvidence[]; inferredYear?: true };
type SharedDeadline = { id: string; entity: string; value: string; evidence: SourceEvidence[] };
type Field = 'courseCode' | 'courseName' | 'date' | 'weight' | 'group' | 'contact' | 'duplicate' | 'conflict';
export type ResolutionTask = {
  id: string;
  field: Field;
  index?: number;
  entity: string;
  question: string;
  summary?: string;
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
export type GroupReviewSummary = {
  parentIndex: number;
  parentTitle: string;
  childIndices: number[];
  conflictCount: number;
  suggestedCount: number;
  statusLabel: string;
  proposedPairing?: { childIndex: number; title: string; date: string; taskId: string }[];
};
export type MergePreview = {
  intoIndex: number;
  fromIndex: number;
  intoTitle: string;
  fromTitle: string;
  dateConflict: boolean;
  weightConflict: boolean;
  dates: string[];
  weights: number[];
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

export function assessmentEvidence(row: DraftAssessment, entries = row.evidence ?? []) {
  const unique = uniqueSourceEvidence(entries);
  const matches = new Set(row.dueDate ? matchingDateEvidence(row.dueDate, unique) : []);
  return rankAssessmentEvidence(row, unique, entry => matches.has(entry));
}

const matchingWeightEvidence = (value: number, entries: SourceEvidence[]) => entries.filter(entry =>
  [...entry.text.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:%|percent\b)/gi)].some(match => Math.abs(Number(match[1]) - value) < 0.01));

export { shortDateLabel };

export function sourcePassageRole(entries: SourceEvidence[], row: DraftAssessment, parent?: DraftAssessment): string {
  const first = entries[0];
  if (!first) return 'syllabus';
  const text = first.text;
  const heading = (first.heading ?? '').toLowerCase();
  if (parent && parent.evidence?.some(pe => pe.page === first.page && pe.text === first.text)) {
    return 'grading summary';
  }
  const kind = syllabusPassageKind(first);
  if (kind === 'detail') return 'detailed instructions';
  if (kind === 'summary') return 'grading summary';
  if (first.method === 'table' && /\b(?:schedule|calendar|weekly|outline|timeline)\b/i.test(heading)) {
    return 'schedule table';
  }
  if (/^\s*(?:\d+[.)]\s+|[-•▪]\s+)[^.]{2,90}?\d+(?:\.\d+)?\s*%/i.test(text) || (first.method === 'table' && /%/.test(text))) {
    return 'grading summary';
  }
  if (/\b(?:first|second|third|phase|part|step|statement|memo|reflection|detailed|instructions?|description)\b/i.test(text)) {
    return 'detailed instructions';
  }
  if (/\b(?:schedule|calendar|weekly|course outline)\b/i.test(heading)) {
    return 'schedule';
  }
  if (/\b(?:assessment|evaluation|grading)\b/i.test(heading)) {
    return 'detailed instructions';
  }
  return first.locator ? first.locator : `page ${first.page}`;
}

const groupKey = (a: DraftAssessment) => academicTitleKey(a.title);
const rank = (candidates: Candidate[]) => candidates.filter(c => c.evidence?.length)
  .sort((a, b) => (b.evidence!.length - a.evidence!.length)).slice(0, 3);
const mergeDateCandidates = (primary: Candidate[], secondary: Candidate[]) => {
  const out = rank(primary);
  const seen = new Set(out.map(c => c.value));
  for (const c of secondary) {
    if (out.length >= 3) break;
    if (!c.evidence?.length || seen.has(c.value)) continue;
    seen.add(c.value);
    out.push(c);
  }
  return out;
};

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

const undatedFinalExam = (row: DraftAssessment) =>
  !row.dueDate && !has(row.dateOptions) && !row.deadlineYearSuggestion && !has(row.dateSuggestions) &&
  row.deadlineStatus !== 'conflicting' &&
  /^(?:\d+\s+)?(?:(?:in[- ]person|online|cumulative|written|oral|comprehensive|closed[- ]book|open[- ]book)\s+)*final\s+exam(?:ination)?(?:\s*\([^)]*\))?$/i.test(row.title.trim());

const undatedOngoingComponent = (row: DraftAssessment) =>
  !row.dueDate && !has(row.dateOptions) && !row.deadlineYearSuggestion && !has(row.dateSuggestions) &&
  row.deadlineStatus !== 'conflicting' &&
  /^(?:(?:zoom|online|weekly|class|course|seminar|tutorial|lab(?:oratory)?|lecture|in[- ]class|active|discussion)\s+)*(?:attendance|participation|engagement|discussions?)(?:\s*(?:[/&]|and)\s*(?:(?:zoom|online|weekly|class|course|seminar|tutorial|lab(?:oratory)?|lecture|in[- ]class|active|discussion)\s+)*(?:attendance|participation|engagement|discussions?))*$/i.test(row.title.trim());

function formatCodeCandidate(candidate: { value: string; label: string; evidence?: SourceEvidence[] }): Candidate {
  if (/·\s*filename$/i.test(candidate.label)) {
    return { value: candidate.value, label: candidate.label, displayLabel: candidate.value, sourceLabel: 'From file name', evidence: candidate.evidence };
  }
  if (/·\s*syllabus$/i.test(candidate.label)) {
    const page = candidate.evidence?.[0]?.page;
    return {
      value: candidate.value,
      label: candidate.label,
      displayLabel: candidate.value,
      sourceLabel: page ? `From syllabus text (Page ${page})` : 'From syllabus text',
      evidence: candidate.evidence,
    };
  }
  return candidate;
}

function courseCodeSummary(
  allOptions: { value: string; label: string; evidence?: SourceEvidence[] }[],
  excludedDuplicates: { value: string; label: string }[],
  currentValue: string | undefined,
  isDuplicate: (code: string) => boolean
): string | undefined {
  if (allOptions.length > 1) {
    const syllabusOpt = allOptions.find(o => /·\s*syllabus$/i.test(o.label));
    const fileOpt = allOptions.find(o => /·\s*filename$/i.test(o.label));
    const dupNote = (code: string) => excludedDuplicates.some(d => d.value === code) ? ' (already used by another course)' : '';
    if (syllabusOpt && fileOpt) {
      return `The syllabus text says ${syllabusOpt.value}${dupNote(syllabusOpt.value)}, while the file name says ${fileOpt.value}${dupNote(fileOpt.value)}.`;
    }
    const parts = allOptions.map(o => `${o.value}${dupNote(o.value)}`);
    return `Different course codes appear in the source: ${parts.join(' and ')}.`;
  }
  if (currentValue && isDuplicate(currentValue)) {
    return `${currentValue} is already used by another course in this semester.`;
  }
  return undefined;
}

export function resolutionTasks(draft: SyllabusDraft, term: Term, usedCodes: string[] = [], includeOptionalContacts = false, meetings: DeadlineMeeting[] = draft.activities ?? []): ResolutionTask[] {
  const tasks: ResolutionTask[] = [];
  const groups = draft.assessments.filter(a => a.aggregate && a.include !== false);
  const firstByKey = new Map<string, DraftAssessment>();
  const duplicateCode = (code: string) => usedCodes.some(other => academicTitleKey(code) === academicTitleKey(other));
  for (const field of ['courseCode', 'courseName'] as const) {
    const code = field === 'courseCode';
    const value = draft[field]?.trim();
    if (value && !(code && duplicateCode(value))) continue;
    const allCodeOptions = code ? (draft.courseCodeOptions ?? []) : [];
    const excludedDuplicates = allCodeOptions.filter(candidate => duplicateCode(candidate.value));
    const candidates = allCodeOptions.filter(candidate => !duplicateCode(candidate.value)).map(formatCodeCandidate);
    const summary = code ? courseCodeSummary(allCodeOptions, excludedDuplicates, value, duplicateCode) : undefined;
    tasks.push({ id: field, field, entity: 'Course', question: code ? allCodeOptions.length ? 'Which course code should be used?' : 'What is the course code?' : 'What is the course name?',
      summary,
      evidence: draft.details?.evidence ?? [], context: code && !summary ? draft.warnings.filter(w => w.startsWith('Course code evidence')) : [],
      candidates, response: 'text', validation: code ? 'Enter a unique course code, up to 30 characters.' : 'Enter a course name, up to 100 characters.',
      unresolved: 'Keep the draft for later', required: true, value });
  }
  draft.assessments.forEach((row, index) => {
    if (row.include === false) return;
    const parent = groups.find(g => groupKey(g) === academicTitleKey(row.parentTitle ?? ''));
    const entity = row.title || 'Assessment';
    const base = { index, entity, context: [...(row.parentTitle ? [`Assessment group: ${row.parentTitle}`] : []), ...(row.quality?.reasons ?? [])],
      evidence: assessmentEvidence(row, [...(row.evidence ?? []), ...(parent?.evidence?.slice(0, 1) ?? [])]) };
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
    const deferred = !row.dueDate && (row.deadlineStatus === 'unannounced' || !!row.relativeDeadline || undatedFinalExam(row) || undatedOngoingComponent(row));
    const relative = row.relativeDeadline;
    const meetingDate = relative && !row.dueDate && !row.reviewDecisions?.date && row.deadlineStatus !== 'conflicting'
      ? relativeDeadlineDate(relative, draft, term, meetings) : undefined;
    const relativeDate = meetingDate && (!row.releaseDate || meetingDate >= row.releaseDate) ? meetingDate : undefined;
    const year = !deferred && !row.dueDate && !row.reviewDecisions?.date ? row.deadlineYearSuggestion : undefined;
    const suggestedDates = !deferred && !row.dueDate && !row.reviewDecisions?.date ? (row.dateSuggestions ?? []) : [];
    const nonOptionalSiblings = parent
      ? draft.assessments.filter(a => a.include !== false && !a.optional && academicTitleKey(a.parentTitle ?? '') === groupKey(parent)).length
      : 0;
    const rawSuggestedWeights = row.weightPercent == null && !row.reviewDecisions?.weight ? (row.weightSuggestions ?? []) : [];
    const suggestedWeights = rawSuggestedWeights.filter(item => {
      if (parent?.weightPercent == null) return true;
      if (Math.abs(item.value - parent.weightPercent) < 0.01) return false;
      if (nonOptionalSiblings >= 2 && !row.optional && item.value >= parent.weightPercent) return false;
      return true;
    });
    const needsYear = !deferred && !row.dueDate && !row.reviewDecisions?.date && row.deadlineStatus === 'unknown' &&
      (row.quality?.reasons.includes('Year is unresolved.') ?? false);
    const needsDeadline = !deferred && !row.aggregate && !row.optional && !row.informational && !row.reviewDecisions?.date && !row.dueDate;
    const dates = !row.aggregate && (needsDeadline || !deferred && has(row.dateOptions) || outside || row.deadlineStatus === 'conflicting' || !!year || has(suggestedDates) || needsYear || !!relativeDate);
    const weights = has(row.weightOptions) || has(suggestedWeights);
    if (dates || row.aggregate && (row.dueDate || row.start || row.end)) {
      const inTerm = (value: string) => value >= term.start && value <= term.end && (!row.releaseDate || value >= row.releaseDate);
      const candidates: Candidate[] = [...new Set(deferred && row.deadlineStatus !== 'conflicting' ? [] : row.dateOptions ?? [])].filter(inTerm)
        .map(value => {
          const ev = assessmentEvidence({...row, dueDate:value}, matchingDateEvidence(value, row.evidence ?? []));
          const role = sourcePassageRole(ev, row, parent);
          return { value, label: value, sourceLabel: role, displayLabel: `${shortDateLabel(value)} · ${role}`, evidence: ev };
        });
      if (relativeDate && relative && inTerm(relativeDate)) {
        const label = relativeDeadlineLabel(relative, shortDateLabel);
        candidates.push({value:relativeDate, label:shortDateLabel(relativeDate), displayLabel:`${shortDateLabel(relativeDate)} · ${label}`,
          sourceLabel:label, evidence:base.evidence});
      }
      if (year && inTerm(year.value)) {
        candidates.push({ value: year.value, label: year.value, sourceLabel: 'semester year', displayLabel: `${shortDateLabel(year.value)} · semester year`, evidence: year.evidence, inferredYear: true });
      }
      if (row.dueDate && row.deadlineStatus === 'tentative' && !outside) {
        const ev = matchingDateEvidence(row.dueDate, row.evidence ?? []);
        candidates.unshift({ value: row.dueDate, label: `Keep ${row.dueDate} as tentative`, sourceLabel: 'tentative', displayLabel: `${shortDateLabel(row.dueDate)} · tentative`, tentative: true, evidence: ev });
      }
      const modelCandidates: Candidate[] = suggestedDates
        .filter(item => inTerm(item.value))
        .map(item => {
          const ev = matchingDateEvidence(item.value, item.evidence ?? []);
          const role = sourcePassageRole(ev, row, parent);
          return {
            value: item.value,
            label: item.value,
            sourceLabel: role,
            displayLabel: `${shortDateLabel(item.value)} · ${role}`,
            evidence: ev,
            ...(item.inferredYear ? { inferredYear: true as const } : {}),
          };
        });
      const mergedCandidates = mergeDateCandidates(candidates, modelCandidates);
      const hasInferredOnly = mergedCandidates.length === 1 && !!mergedCandidates[0].inferredYear;
      const contextNotes = year || hasInferredOnly
        ? ['The syllabus gives a month and day. The suggested year comes from your semester.', ...base.context]
        : has(suggestedDates) && !has(row.dateOptions)
          ? ['Suggested from matching source passages. Confirm before saving or leave open.', ...base.context]
          : base.context;
      tasks.push({ ...base, context: contextNotes,
        id: `date:${index}`, field: 'date', question: row.aggregate ? 'Clear the deadline from this grading group?' :
          /^final exam(?:ination)?$/i.test(entity) ? 'When is the final exam?' :
            /\b(?:test|exam(?:ination)?|mid[- ]?term|quiz)\b/i.test(entity) ? `When is ${entity}?` : `When is ${entity} due?`,
        candidates: mergedCandidates, response: row.aggregate ? 'acknowledge' : 'date',
        validation: row.aggregate ? 'Grading groups cannot have an individual deadline.' : `Choose a date from ${term.start} through ${term.end}.`,
        unresolved: row.aggregate ? 'Clear deadline' : 'I don’t have a date yet',
        required: needsDeadline || outside || !!row.aggregate || row.deadlineStatus === 'conflicting' || (!deferred && row.quality?.status === 'conflicting' && has(row.dateOptions)), value: row.dueDate ?? undefined });
    }
    if (weights) {
      const primaryWeights: Candidate[] = [...new Set(row.weightOptions ?? [])].map(value => ({
        value: String(value),
        label: `${value}%`,
        evidence: matchingWeightEvidence(value, row.evidence ?? []),
      }));
      const modelWeights: Candidate[] = suggestedWeights.map(item => ({
        value: String(item.value),
        label: `${item.value}%`,
        evidence: matchingWeightEvidence(item.value, item.evidence ?? []),
      }));
      const mergedWeights = mergeDateCandidates(primaryWeights, modelWeights);
      const weightContext = has(suggestedWeights) && !has(row.weightOptions)
        ? ['Suggested from matching source passages. Confirm before saving or leave open.', ...base.context]
        : base.context;
      tasks.push({ ...base, context: weightContext, id: `weight:${index}`, field: 'weight', question: 'What percentage is this worth?',
        candidates: mergedWeights, response: 'percentage',
        validation: 'Enter a percentage from 0 to 100.', unresolved: 'Leave weight unknown', required: has(row.weightOptions) });
    }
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
    if (task.field !== 'date' || task.value || task.candidates.length !== 1 || !candidate.inferredYear || !candidate.evidence?.length) continue;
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
export function applyResolution(draft: SyllabusDraft, term: Term, id: string, answer: ResolutionAnswer, usedCodes: string[] = [], meetings?: DeadlineMeeting[]): SyllabusDraft {
  const task = resolutionTasks(draft, term, usedCodes, true, meetings).find(entry => entry.id === id);
  if (!task) throw new Error('This question has changed. Review the current details.');
  if (answer.kind === 'shared-year') {
    const deadlines = task.sharedDeadlines;
    if (!deadlines || deadlines.length !== answer.deadlines.length || deadlines.some((deadline, i) =>
      deadline.id !== answer.deadlines[i].id || deadline.value !== answer.deadlines[i].value)) {
      throw new Error('The proposed dates have changed. Review the current dates.');
    }
    return deadlines.reduce((current, deadline) =>
      applyResolution(current, term, deadline.id, { kind: 'candidate', value: deadline.value }, usedCodes, meetings), draft);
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
    row.dateSuggestions = undefined;
    if (value) row.relativeDeadline = undefined;
    row.deadlineStatus = value ? candidate && candidate.tentative ? 'tentative' : 'stated' :
      previous.deadlineStatus === 'unannounced' ? 'unannounced' : 'unknown';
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
    row.weightSuggestions = undefined;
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

export function groupReviewSummary(draft: SyllabusDraft, parentIndex: number, tasks: ResolutionTask[]): GroupReviewSummary | null {
  const parent = draft.assessments[parentIndex];
  if (!parent?.aggregate || parent.include === false) return null;
  const pKey = groupKey(parent);
  const childIndices: number[] = [];
  draft.assessments.forEach((row, index) => {
    if (row.include !== false && !row.aggregate && row.parentTitle && academicTitleKey(row.parentTitle) === pKey) {
      childIndices.push(index);
    }
  });
  let conflictCount = 0;
  let suggestedCount = 0;
  const ambiguousChildren: { index: number; row: DraftAssessment; task: ResolutionTask }[] = [];
  for (const idx of childIndices) {
    const row = draft.assessments[idx];
    const dateTask = tasks.find(t => t.field === 'date' && t.index === idx);
    if (!row.dueDate && (row.deadlineStatus === 'conflicting' || (row.quality?.status === 'conflicting' && has(row.dateOptions)))) {
      conflictCount++;
    } else if (!row.dueDate && dateTask && dateTask.candidates.length > 0) {
      suggestedCount++;
      ambiguousChildren.push({ index: idx, row, task: dateTask });
    }
  }
  const parts: string[] = [];
  if (conflictCount > 0) parts.push(`${conflictCount} deadline ${conflictCount === 1 ? 'conflict' : 'conflicts'}`);
  if (suggestedCount > 0) parts.push(`${suggestedCount} suggested ${suggestedCount === 1 ? 'date' : 'dates'}`);

  let proposedPairing: GroupReviewSummary['proposedPairing'];
  if (ambiguousChildren.length >= 2) {
    const used = new Set<string>();
    const pairs: { childIndex: number; title: string; date: string; taskId: string }[] = [];
    for (const item of ambiguousChildren) {
      const pick = item.task.candidates.find(c => !used.has(c.value));
      if (!pick) break;
      used.add(pick.value);
      pairs.push({ childIndex: item.index, title: item.row.title, date: pick.value, taskId: item.task.id });
    }
    if (pairs.length === ambiguousChildren.length) {
      proposedPairing = pairs;
    }
  }

  return {
    parentIndex,
    parentTitle: parent.title,
    childIndices,
    conflictCount,
    suggestedCount,
    statusLabel: parts.length ? parts.join(', ') : '',
    proposedPairing,
  };
}

export function applyGroupPairing(
  draft: SyllabusDraft,
  term: Term,
  pairings: { taskId: string; date: string }[],
  usedCodes: string[] = [],
): SyllabusDraft {
  return pairings.reduce(
    (current, pair) => applyResolution(current, term, pair.taskId, { kind: 'candidate', value: pair.date }, usedCodes),
    draft,
  );
}

export function splitDraftAssessment(
  draft: SyllabusDraft,
  index: number,
  titles?: [string, string],
): SyllabusDraft {
  const target = draft.assessments[index];
  if (!target || target.aggregate) return draft;
  const baseTitle = target.title.trim() || 'Assessment';
  const defaultFirst = titles?.[0]?.trim() || `${baseTitle} (Part 1)`;
  const defaultSecond = titles?.[1]?.trim() || `${baseTitle} (Part 2)`;
  const preservedEvidence = target.evidence ? [...target.evidence] : undefined;
  const sharedDates = target.dateOptions?.length
    ? [...target.dateOptions]
    : target.dueDate ? [target.dueDate] : undefined;
  const first: DraftAssessment = {
    title: defaultFirst.slice(0, 150),
    dueDate: sharedDates?.length === 1 ? sharedDates[0] : null,
    weightPercent: null,
    parentTitle: target.parentTitle,
    include: true,
    evidence: preservedEvidence,
    deadlineStatus: sharedDates && sharedDates.length > 1 ? 'ambiguous' : sharedDates?.length === 1 ? (target.deadlineStatus ?? 'stated') : 'unknown',
    dateOptions: sharedDates && sharedDates.length > 1 ? sharedDates : undefined,
    submission: target.submission,
    optional: target.optional,
    informational: target.informational,
    quality: sharedDates && sharedDates.length > 1
      ? { status: 'uncertain', reasons: ['Split from a combined row; confirm which date belongs here.'] }
      : { status: 'uncertain', reasons: ['Split from a combined row.'] },
  };
  const second: DraftAssessment = {
    title: defaultSecond.slice(0, 150),
    dueDate: null,
    weightPercent: null,
    parentTitle: target.parentTitle,
    include: true,
    evidence: preservedEvidence,
    deadlineStatus: sharedDates && sharedDates.length > 1 ? 'ambiguous' : 'unknown',
    dateOptions: sharedDates && sharedDates.length > 1 ? [...sharedDates.slice(1), sharedDates[0]] : undefined,
    submission: target.submission,
    optional: target.optional,
    informational: target.informational,
    quality: { status: 'uncertain', reasons: ['Split from a combined row.'] },
  };
  const nextAssessments = [
    ...draft.assessments.slice(0, index),
    first,
    second,
    ...draft.assessments.slice(index + 1),
  ];
  return { ...draft, assessments: nextAssessments };
}

export function previewMergeAssessments(draft: SyllabusDraft, intoIndex: number, fromIndex: number): MergePreview | null {
  if (intoIndex === fromIndex) return null;
  const a = draft.assessments[intoIndex];
  const b = draft.assessments[fromIndex];
  if (!a || !b) return null;
  const dateConflict = !!a.dueDate && !!b.dueDate && a.dueDate !== b.dueDate ||
    !!a.relativeDeadline && !!b.relativeDeadline &&
    (a.relativeDeadline.meeting !== b.relativeDeadline.meeting || a.relativeDeadline.weekOf !== b.relativeDeadline.weekOf ||
      a.relativeDeadline.weekNumber !== b.relativeDeadline.weekNumber || a.relativeDeadline.weekText !== b.relativeDeadline.weekText);
  const weightConflict = a.weightPercent != null && b.weightPercent != null && Math.abs(a.weightPercent - b.weightPercent) > 0.01;
  const dates = Array.from(new Set([...(a.dateOptions ?? []), ...(b.dateOptions ?? []), ...(a.dueDate ? [a.dueDate] : []), ...(b.dueDate ? [b.dueDate] : [])]));
  const weights = Array.from(new Set([...(a.weightOptions ?? []), ...(b.weightOptions ?? []), ...(a.weightPercent == null ? [] : [a.weightPercent]), ...(b.weightPercent == null ? [] : [b.weightPercent])]));
  return {
    intoIndex,
    fromIndex,
    intoTitle: a.title || 'Untitled',
    fromTitle: b.title || 'Untitled',
    dateConflict,
    weightConflict,
    dates,
    weights,
  };
}

export function mergeDraftAssessments(draft: SyllabusDraft, intoIndex: number, fromIndex: number): SyllabusDraft {
  const preview = previewMergeAssessments(draft, intoIndex, fromIndex);
  if (!preview) return draft;
  const a = draft.assessments[intoIndex];
  const b = draft.assessments[fromIndex];
  const dueDate = preview.dateConflict ? null : a.dueDate ?? b.dueDate;
  const merged: DraftAssessment = {
    ...a,
    dueDate,
    relativeDeadline: dueDate || preview.dateConflict ? undefined : a.relativeDeadline ?? b.relativeDeadline,
    weightPercent: preview.weightConflict ? null : (a.weightPercent ?? b.weightPercent),
    include: true,
    replace: false,
    aggregate: a.aggregate || b.aggregate,
    informational: a.informational || b.informational,
    parentTitle: a.parentTitle ?? b.parentTitle,
    start: preview.dateConflict ? undefined : (a.start ?? b.start),
    end: preview.dateConflict ? undefined : (a.end ?? b.end),
    dateOptions: preview.dateConflict ? preview.dates.slice(0, 20) : (preview.dates.length > 1 && !(a.dueDate ?? b.dueDate) ? preview.dates.slice(0, 20) : undefined),
    weightOptions: preview.weightConflict ? preview.weights.slice(0, 20) : undefined,
    deadlineStatus: preview.dateConflict ? 'conflicting' : dueDate ? ((a.dueDate ? a.deadlineStatus : b.deadlineStatus) ?? 'stated') :
      preview.dates.length ? 'ambiguous' : a.deadlineStatus === 'unannounced' || b.deadlineStatus === 'unannounced' ? 'unannounced' : 'unknown',
    submission: a.submission || b.submission,
    evidence: uniqueSourceEvidence([...(a.evidence ?? []), ...(b.evidence ?? [])]).slice(0, 30),
    quality: preview.dateConflict || preview.weightConflict
      ? { status: 'conflicting', reasons: ['The merged rows had different values.'] }
      : a.quality,
  };
  if (merged.aggregate) {
    merged.dueDate = null;
    merged.relativeDeadline = undefined;
    merged.start = undefined;
    merged.end = undefined;
    merged.parentTitle = undefined;
    merged.flexible ??= b.flexible;
  }
  return {
    ...draft,
    assessments: draft.assessments
      .map((r, i) => i === intoIndex ? merged : r.parentTitle === b.title ? { ...r, parentTitle: merged.aggregate ? a.title : undefined } : r)
      .filter((_, i) => i !== fromIndex),
  };
}
