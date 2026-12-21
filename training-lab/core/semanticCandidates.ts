import type { SyllabusDraft } from '../../shared/types';
import type { LayoutFile, LayoutRow } from './interpreters';
import { draftRecords, evidenceRowIndex } from './records';
import type { EvidenceRef, Observation, SemanticFact } from './semanticSchema';
import { gradingCandidates, selectionClause } from './semanticGradingCandidates';

export interface SemanticCandidate { id: string; observation: Observation }
export const semanticVersion = 'semantic/v1';

const assessmentPatterns: [Extract<SemanticFact, {kind: 'assessment'}>['type'], RegExp][] = [
  ['lab-report', /\b(?:lab(?:oratory)? reports?|lab write[- ]?ups?)\b/i],
  ['tutorial-exercise', /\btutorial (?:exercise|assignment|problem)s?\b/i],
  ['midterm', /\bmid[- ]?terms?\b/i], ['exam', /\b(?:exams?|examinations?)\b/i],
  ['quiz', /\bquiz(?:zes)?\b/i], ['test', /\btests?\b/i],
  ['essay', /\b(?:essays?|research papers?)\b/i],
  ['journal', /\b(?:journals?|reflection(?:s)?|reflective entr(?:y|ies))\b/i],
  ['presentation', /\bpresentations?\b/i], ['project', /\bprojects?\b/i],
  ['participation', /\bparticipation\b/i], ['attendance', /\battendance\b/i],
  ['discussion', /\bdiscussion (?:post|board|forum)s?\b/i],
  ['practical', /\bpractical(?:s| assessments?)?\b/i], ['assignment', /\b(?:assignments?|problem sets?|homework)\b/i],
];
const teachingPatterns: [Extract<SemanticFact, {kind: 'teaching'}>['type'], RegExp][] = [
  ['office-hours', /office.?hours/i], ['help-session', /(?:help|review|support) sessions?/i],
  ['tutorial', /tutorial/i], ['lab', /\blab(?:s|orator(?:y|ies))?\b/i], ['seminar', /seminar/i],
  ['workshop', /workshop/i], ['lecture', /lectures?/i],
];
const conditionPatterns: [Extract<Extract<SemanticFact, {kind: 'grading'}>['rule'], {clause: string}>['kind'], RegExp][] = [
  ['threshold', /\b(?:must (?:pass|achieve|earn|score)|minimum|passing (?:grade|mark))\b.{0,70}\b(?:final|exam|pass)\b/i],
  ['missed-assessment', /\b(?:missed|absence from)\b.{0,60}\b(?:exams?|quiz(?:zes)?|assignments?|midterm|assessment)\b/i],
  ['redistribution', /\b(?:redistribut\w+|reweight\w+|weight (?:is |will be )?transfer\w*)\b/i],
  ['bonus', /\b(?:bonus marks?|bonus points?|extra credit)\b/i],
  ['pass-fail', /\bpass\s*[/-]\s*fail\b/i],
  ['substitution', /\b(?:substitut\w+|replace\w+)\b.{0,60}\b(?:grade|mark|weight)\b/i],
  ['eligibility', /\b(?:eligible|eligibility)\b.{0,75}\b(?:grade|mark|exam)\b/i],
];
const pct = /\b\d+(?:\.\d+)?\s*%/g;
const countWords: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const counted = /\b(?:(\d{1,2})|(two|three|four|five|six|seven|eight|nine|ten))\s+(assignments|quizzes|tests|lab reports|journal entries|reflection[s]?|presentations|projects)\b/i;
const assessmentCue = /\b(?:due|deadline|submit(?:ted|ting)?|worth|\d{1,2}:\d{2})\b|\d\s*%/i;
const schemeCue = /\b(?:(?:grading|marking)\s+(?:scheme|option)|scheme\s+[A-Z0-9]|best\s+\d+\s+of\s+\d+|(?:drop|dropped)\b.{0,30}\blowest|lowest\b.{0,25}\bdropped)\b/i;
const meetingCue = /\b(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)s?\b.*\b(?:\d{1,2}:\d{2}|[ap]\.?m\.?)\b/i;
const teachingExceptionCue = /\b(?:reading (?:week|break)|(?:mid[- ]?term|fall|spring) recess|no (?:regularly scheduled )?(?:class(?:es)?|lectures?|tutorials?|seminars?|lab(?:oratorie)?s?)|(?:lectures?|tutorials?|seminars?|lab(?:oratorie)?s?) (?:is |are )?cancel(?:led|ed))\b/i;
const dueColumn = /^(?:date|due|deadline)$/i;
const emailPattern = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi;
const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

export function rowEvidence(layout: LayoutFile, index: number, quote?: string): EvidenceRef {
  return { row: index, ...(quote && layout.rows[index].text.includes(quote) && quote.length <= 2000 ? { quote } : {}) };
}

function contextualRows(layout: LayoutFile, indexes: number[], radius: number) {
  const expanded = new Set<number>();
  for (const index of indexes) {
    for (let n = Math.max(0, index - radius); n <= Math.min(layout.rows.length - 1, index + radius); n++) expanded.add(n);
    const heading = layout.rows[index]?.heading;
    if (heading) {
      for (let n = index; n >= Math.max(0, index - 120); n--) {
        if (layout.rows[n].text === heading) { expanded.add(n); break; }
      }
    }
    const current = layout.rows[index];
    if (current?.tableColumns?.length) {
      for (let n = index; n >= Math.max(0, index - 80); n--) {
        const candidate = layout.rows[n];
        if (candidate.page < current.page - 1) break;
        if (candidate.tableColumns?.length && candidate.cells.some(cell => /^(?:date|due(?: date)?|weight|assessment|component|activity|week|grade)$/i.test(cell.text.trim()))) {
          expanded.add(n);
          break;
        }
      }
    }
  }
  return [...expanded].sort((a,b) => a-b).map(index => ({ ...layout.rows[index], index }));
}

export function reviewContext(layout: LayoutFile, refs: EvidenceRef[], radius = 2): (LayoutRow & { index: number })[] {
  return contextualRows(layout, refs.map(ref => ref.row), radius);
}

/** Conservative candidate generation. Row heuristics surface review cues without editing the draft. */
export function semanticCandidates(draft: SyllabusDraft, layout: LayoutFile): SemanticCandidate[] {
  const candidates: SemanticCandidate[] = [];
  const add = (id: string, fact: SemanticFact, evidence: EvidenceRef[], state: Observation['state'] = 'derived', note?: string) => {
    candidates.push({ id, observation: { fact, state, evidence, ...(note ? { note } : {}) } });
  };
  const records = draftRecords(draft, layout.rows);
  const byId = new Map(records.map(record => [record.id, record]));
  const coveredRows = new Set(records.filter(r => r.kind === 'assessment' || r.kind === 'group').flatMap(r => r.evidence.flatMap(e => e.rowIndex === undefined ? [] : [e.rowIndex])));
  const teachingRows = new Set(records.filter(r => r.kind === 'activity' || r.kind === 'exception').flatMap(r => r.evidence.flatMap(e => e.rowIndex === undefined ? [] : [e.rowIndex])));
  const exceptionRows = new Set(records.filter(r => r.kind === 'exception').flatMap(r => r.evidence.flatMap(e => e.rowIndex === undefined ? [] : [e.rowIndex])));
  const contactEmails = new Set((draft.details?.people ?? []).flatMap(p => p.email && p.name ? [p.email.toLowerCase()] : []));
  const resolveEvidence = (record: typeof records[number] | undefined) =>
    (record?.evidence ?? []).flatMap(e => e.rowIndex === undefined ? [] : [rowEvidence(layout, e.rowIndex)]).slice(0, 30);
  function mention(id: string, entity: Extract<SemanticFact, {kind: 'mention'}>['entity'], refs: EvidenceRef[], expression: RegExp) {
    for (const ref of refs) {
      const match = expression.exec(layout.rows[ref.row].text)?.[0];
      if (match) { add(id, { kind: 'mention', entity, text: match }, [rowEvidence(layout, ref.row, match)], 'explicit'); return true; }
    }
    return false;
  }
  const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (draft.courseCode) {
    mention('mention-course', 'course-code', resolveEvidence(byId.get('identity')),
      new RegExp(escaped(draft.courseCode).replace(/ /g, '[\\s-]*'), 'i'));
  }
  (draft.details?.people ?? []).forEach((person, index) => {
    const refs = resolveEvidence(byId.get(`contact-${index}`));
    const personId = `mention-person-${index}`;
    if (person.name && mention(personId, 'person', refs, new RegExp(escaped(person.name), 'i')) && person.email) {
      add(`contact-link-${index}`, { kind: 'relation', type: 'contact-of', from: `contact-${index}`, to: personId }, refs);
    }
  });

  draft.assessments.forEach((assessment, index) => {
    const id = `assessment-${index}`;
    const record = byId.get(id);
    if (!record || !assessment.title.trim()) return;
    const refs = resolveEvidence(record);
    const type = assessmentPatterns.find(([, pattern]) => pattern.test(assessment.title))?.[0] ?? 'other';
    const localSource = refs.map(ref => layout.rows[ref.row].text).filter(text => key(text).includes(key(assessment.title))).join(' ');
    const delivery = /\b(?:in[- ]person|on campus)\b/i.test(localSource) ? 'in-person' : /\bonline\b/i.test(localSource) ? 'online' : undefined;
    const collaboration = /\b(?:in groups|group work|group (?:project|assignment|presentation))\b/i.test(localSource) ? 'group' : /\b(?:individual|independently)\b/i.test(localSource) ? 'individual' : undefined;
    add(id, { kind: 'assessment', title: assessment.title.slice(0, 300), type, recordId: id, delivery, collaboration,
      requirement: assessment.optional ? 'optional' : undefined, graded: assessment.weightPercent && assessment.weightPercent > 0 ? true : undefined,
      platform: assessment.submission?.slice(0,300) || undefined, timed: assessment.start && assessment.end ? true : undefined }, refs);
    if (record.parentRecordId) {
      add(`parent-${index}`, { kind: 'relation', type: 'component-of', from: id, to: record.parentRecordId },
        [...refs, ...resolveEvidence(byId.get(record.parentRecordId))].slice(0,30));
    }
    if (assessment.releaseDate || delivery === 'in-person' && ['exam','midterm','test'].includes(type)) {
      add(`release-${index}`, { kind: 'time', role: 'release', subject: id, date: assessment.releaseDate ?? undefined }, refs,
        assessment.releaseDate ? 'derived' : 'not-applicable');
    }
    if (assessment.dueDate || assessment.deadlineStatus === 'unannounced' || assessment.dateOptions?.length) {
      const role = assessment.start && ['exam', 'midterm', 'test'].includes(type) ? 'exam' : 'deadline';
      const alternatives = [...new Set(assessment.dateOptions ?? [])].slice(0,10);
      const state = alternatives.length > 1 ? 'ambiguous' : assessment.deadlineStatus === 'tentative' ? 'tentative'
        : assessment.deadlineStatus === 'unannounced' ? 'unannounced' : 'derived';
      const elapsedMinutes = assessment.end && assessment.start ? (Date.parse(assessment.end) - Date.parse(assessment.start)) / 60_000 : 0;
      add(`deadline-${index}`, { kind: 'time', role, subject: id,
        date: alternatives.length > 1 ? undefined : assessment.dueDate ?? undefined, alternatives: alternatives.length > 1 ? alternatives : undefined,
        durationMinutes: Number.isInteger(elapsedMinutes) && elapsedMinutes > 0 && elapsedMinutes <= 1000 ? elapsedMinutes : undefined }, refs, state);
      if (mention(`mention-date-${index}`, 'date', refs,
        /\b(?:\d{4}-\d{2}-\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2})\b/i)) {
        add(`date-link-${index}`, { kind: 'relation', type: 'date-of', from: `mention-date-${index}`, to: id }, refs, state);
      }
    }
  });
  (draft.activities ?? []).filter(a => a.include !== false).forEach((activity, index) => {
    const id = `activity-${index}`;
    const type = teachingPatterns.find(([, pattern]) => pattern.test(activity.kind) || pattern.test(activity.title))?.[0];
    if (!type) return;
    const refs = resolveEvidence(byId.get(id));
    add(id, { kind: 'teaching', type, title: activity.title.slice(0,300), recordId: id,
      audience: activity.section ? 'offered-section' : undefined, section: activity.section,
      weekdays: activity.schedule?.weekdays, intervalWeeks: activity.schedule?.intervalWeeks,
      start: activity.schedule?.startTime, end: activity.schedule?.endTime, location: activity.location,
      optional: activity.optional }, refs);
    if (!activity.schedule && refs.length && !activity.optional && !['office-hours','help-session'].includes(type)) {
      add(`teaching-unresolved-${index}`, { kind:'audit',check:'unresolved-reference',decision:'missing',
        description:'The extracted teaching activity has no resolved meeting pattern. Check the calendar or delivery description.' },refs);
    }
  });
  (draft.exceptions ?? []).forEach((e, index) => {
    const refs = resolveEvidence(byId.get(`exception-${index}`));
    add(`exception-${index}`, { kind: 'time', subject: 'identity', role: e.kind === 'cancellation' ? 'cancellation'
      : /reading/i.test(e.title) ? 'reading-week' : 'teaching-period', date: e.startDate, endDate: e.endDate }, refs);
  });

  const weighted = records.filter(r => r.kind === 'assessment' && !r.parentRecordId);
  const assessmentFacts = candidates.flatMap(item => item.observation.fact.kind === 'assessment' ? [item.observation.fact] : []);
  if (draft.details?.gradingPolicy) candidates.push(...gradingCandidates(draft.details.gradingPolicy, layout, candidates));
  const gradeMode = draft.details?.gradingPolicy?.mode ?? draft.details?.gradingMode ?? 'weighted';
  if (gradeMode === 'weighted' && weighted.length && !records.some(r => r.kind === 'group') &&
    weighted.every(r => typeof r.value.weightPercent === 'number' && r.value.weightPercent > 0 &&
      r.evidence.some(e => e.text.includes('%'))) &&
    Math.abs(weighted.reduce((sum, r) => sum + Number(r.value.weightPercent), 0) - 100) < 0.001) {
    const members = weighted.map(r => {
      const id = `weight-${r.id}`;
      add(id, { kind: 'relation', type: 'weight-of', from: r.id, to: 'weighted-policy', weightPercent: Number(r.value.weightPercent) }, resolveEvidence(r));
      return id;
    });
    add('weighted-policy', { kind: 'grading', label: 'Weighted contributions', rule: { kind: 'weighted', members } },
      weighted.flatMap(resolveEvidence).slice(0, 30));
  }

  const seenCounts = new Set<string>();
  const seenMentions = new Map<string, string>();
  const seenHeaders = new Set<number>();
  for (const [index, row] of layout.rows.entries()) {
    if (row.furniture || !row.text.trim()) continue;
    const text = row.text.trim();
    const refs = [rowEvidence(layout, index)];
    const type = assessmentPatterns.find(([, pattern]) => pattern.test(text))?.[0];
    const gradingHeading = /assess|grad|evaluat|exam|assign|deadline/i.test(row.heading ?? '');
    const dueHeader = row.tableColumns?.some(c => dueColumn.test(c.role)) ?? false;
    const hasAssessmentCue = !!type && (assessmentCue.test(text) || dueHeader)
      || dueHeader && /\d/.test(text) && !/^(?:date|deadline|week)\b/i.test(text);
    if (hasAssessmentCue && !coveredRows.has(index)) {
      add(`row-audit-${index}`, { kind: 'audit', check: 'uncovered-row', decision: 'missing',
        description: 'This assessment or deadline cue has no directly linked assessment evidence.' }, refs);
    }
    const teachingCue = teachingPatterns.some(([, pattern]) => pattern.test(text)) || /\b(?:conference|class meeting)s?\b/i.test(text);
    if (teachingExceptionCue.test(text) && !exceptionRows.has(index) || !teachingRows.has(index) && teachingCue && meetingCue.test(text)) {
      add(`teaching-audit-${index}`, { kind: 'audit', check: 'uncovered-row', decision: 'missing',
        description: 'Check this possible teaching occurrence or exception against the extracted timetable.' }, refs);
    }
    if (hasAssessmentCue) {
      const surface = row.cells.length > 1 ? row.cells[0].text.trim() : text.split(/\t|\s[:–—]\s|\b(?:due|worth)\b/i)[0].trim();
      if (surface.length && surface.length <= 120) {
        const id = `mention-a-${index}`;
        add(id, { kind: 'mention', entity: 'assessment', text: surface }, [rowEvidence(layout, index, surface)]);
        if (row.method === 'table') {
          const header = reviewContext(layout,refs,0).find(context => context.index < index && context.tableColumns?.length &&
            context.cells.some(cell => /^(?:assessment|component|activity)$/i.test(cell.text.trim())));
          const cell = header?.cells.findIndex(part => /^(?:assessment|component|activity)$/i.test(part.text.trim())) ?? -1;
          if (header && cell >= 0) {
            const headerId = `mention-header-${header.index}`;
            if (!seenHeaders.has(header.index)) {
              seenHeaders.add(header.index);
              add(headerId, {kind:'mention',entity:'other',text:header.cells[cell].text},[{row:header.index,cell,quote:header.cells[cell].text}],'explicit');
            }
            add(`header-link-${index}`,{kind:'relation',type:'header-of',from:headerId,to:id},[{row:header.index,cell},...refs]);
          }
        }
        const name = key(surface);
        const previous = name.length > 3 ? seenMentions.get(name) : undefined;
        if (previous) {
          const previousRow = Number(previous.split('-').at(-1));
          add(`repeat-${index}`, { kind: 'relation', type: 'same-record', from: previous, to: id }, [rowEvidence(layout, previousRow), ...refs],
            'ambiguous', 'The title matches an earlier mention. Check whether it repeats the same obligation or denotes a separate submission.');
        }
        if (name.length > 3) seenMentions.set(name, id);
      }
    }
    const countMatch = text.match(counted);
    if (countMatch && (gradingHeading || /\b(?:there (?:are|will be)|will (?:complete|write|be)|each|total)\b/i.test(text)) &&
      !/\b(?:best|lowest|top|at least|up to)\b/i.test(text.slice(0, countMatch.index!))) {
      const expected = countMatch[1] ? Number(countMatch[1]) : countWords[countMatch[2].toLowerCase()];
      const family = assessmentPatterns.find(([, pattern]) => pattern.test(countMatch[3]))?.[0] ?? (countMatch[3].toLowerCase().startsWith('journal') ? 'journal' : 'other');
      const observed = records.filter(r => r.kind === 'assessment' &&
        assessmentPatterns.find(([, pattern]) => pattern.test(String(r.value.title)))?.[0] === family).length;
      add(`mention-count-${index}`, { kind: 'mention', entity: 'count', text: countMatch[0] }, [rowEvidence(layout, index, countMatch[0])]);
      const countKey = `${family}:${expected}`;
      if (expected > 0 && observed < expected && !seenCounts.has(countKey)) {
        seenCounts.add(countKey);
        add(`count-${index}`, { kind: 'audit', check: 'expected-count', decision: 'missing', description: countMatch[0], expected, observed }, refs);
      }
    }
    if (gradingHeading || type) {
      for (const [i, match] of [...text.matchAll(pct)].slice(0,8).entries()) {
        add(`mention-weight-${index}-${i}`, { kind: 'mention', entity: 'percentage', text: match[0] }, [rowEvidence(layout, index, match[0])]);
      }
    }
    const selection = selectionClause(text,assessmentFacts);
    if (selection && !draft.details?.gradingPolicy?.schemes?.length) {
      add(`selection-${index}`, { kind:'grading',label:text.slice(0,300),rule:selection },refs,
        selection.members ? 'derived' : 'ambiguous',selection.members ? undefined : 'Identify the full eligible set from the source before calculating.');
    }
    const clause = conditionPatterns.find(([, pattern]) => pattern.test(text));
    if (clause) {
      add(`policy-${index}`, { kind: 'grading', label: clause[0], rule: { kind: clause[0], clause: text.slice(0, 2000) } }, refs);
    }
    const pointCue = gradingHeading && /\b(?:total points?|graded out of|worth\s+\d+(?:\.\d+)?\s+points?)\b/i.test(text);
    if ((clause || selection || schemeCue.test(text) || pointCue) && !(draft.details?.gradingPolicy?.evidence ?? []).some(e => evidenceRowIndex(e,layout.rows) === index)) {
      add(`policy-audit-${index}`, { kind: 'audit', check: 'grading-rule', decision: 'missing', description: 'This grading clause has no directly linked policy evidence.' }, refs);
    }
    for (const email of new Set(text.match(emailPattern) ?? [])) {
      if (contactEmails.has(email.toLowerCase())) continue;
      if (!/\b(?:contact|instructor|staff|teaching assistant|office|coordinator|professor)\b/i.test(`${row.heading ?? ''} ${text}`)) continue;
      add(`contact-${index}-${text.indexOf(email)}`, { kind: 'audit', check: 'unlinked-contact', decision: 'missing', description: `Check the person or role for ${email}.` }, [rowEvidence(layout, index, email)]);
    }
  }
  add('coverage', { kind: 'coverage', complete: false }, [], 'not-provided');
  return candidates;
}
