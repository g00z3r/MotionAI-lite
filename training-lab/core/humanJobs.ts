import type { DraftAssessment, SourceEvidence, SyllabusDraft } from '../../shared/types';
import { assessmentEvidence, resolutionTasks } from '../../shared/syllabusResolution';
import { relativeDeadlineDate, relativeDeadlineLabel } from '../../shared/relativeDeadline';
import { assessmentKind, assessmentKindLabels } from '../../shared/studyWorkload';
import { canonicalCourseKey, loadScreenedOut, readDedupeReport } from './dedupe';
import { evaluationOnlySource, listDocIds, readMeta, readSource, sourcePath } from './corpus';
import { loadDocument } from './examples';
import { readSplits, checkSplits } from './splits';
import { evidenceRowIndex } from './records';
import { surfaceIndex } from './tasks/dateRole';
import { motionProduction, type InterpretationFile, type LayoutFile } from './interpreters';
import type { Annotation, DocumentMeta, LabEvidence } from './schemas';
import { now, sha256, stableHash, LabError } from './storage';
import { humanAnswerSchema, sectionNames, type AnswerOf, type HumanAnswer, type HumanAssessment, type HumanDeadline, type HumanJob } from './humanSchema';

export async function humanEligibility() {
  const [splits, audit, clones, screened] = await Promise.all([readSplits(), checkSplits(), readDedupeReport(), loadScreenedOut()]);
  return { splits, excluded: new Set(audit.excluded), clones: new Set(clones?.redundantDocIds), screened };
}
export type Eligibility = Awaited<ReturnType<typeof humanEligibility>>;
export function splitInfo(meta: DocumentMeta, access: Eligibility) {
  const group = access.splits.docGroup[meta.docId];
  const split = access.splits.groups[group]?.split;
  const reservedSource = evaluationOnlySource(meta) || /\bcached evaluation corpus\b|already in evaluation\//i.test(meta.source.permissionNote ?? '');
  const eligibility: HumanJob['eligibility'] = access.excluded.has(meta.docId) || access.clones.has(meta.docId) || access.screened.has(meta.docId) || !split
    ? 'restricted' : split !== 'train' || reservedSource ? 'evaluation' : 'training';
  return { group, split, eligibility };
}

export interface HumanDocument {
  meta: DocumentMeta; layout: LayoutFile; interpretation: InterpretationFile; annotation?: Annotation;
  jobs: HumanJob[]; key: HumanJob[];
}
export function rowReceipt(layout: Pick<LayoutFile, 'rows'>, rowIndex: number, quote?: string): LabEvidence {
  const row = layout.rows[rowIndex];
  if (!row || quote && !(row.originalText ?? row.text).includes(quote) && !row.text.includes(quote)) {
    throw new LabError('INVALID_INPUT', 'Select exact wording from a source row.');
  }
  return { rowIndex, page: row.page, text: (quote || row.originalText || row.text).slice(0, 6000), method: row.method,
    box: row.box, locator: row.locator, heading: row.heading };
}

function evidenceOf(layout: LayoutFile, receipts: SourceEvidence[]) {
  return [...new Map(receipts.map(e => {
    const rowIndex = evidenceRowIndex(e, layout.rows);
    const receipt: LabEvidence = rowIndex === undefined ? { ...e } : { ...rowReceipt(layout, rowIndex), text: e.text };
    return [rowIndex ?? stableHash(e), receipt] as const;
  })).values()].slice(0, 20);
}

function deadline(item: DraftAssessment, draft: SyllabusDraft, period: InterpretationFile['period'], timeZone: string): HumanDeadline {
  const tentative = item.deadlineStatus === 'tentative' || undefined;
  if (item.deadlineStatus === 'conflicting' || item.deadlineStatus === 'ambiguous') return { state: 'ambiguous' };
  if (item.dueDate) {
    const timestamp = item.start ? Date.parse(item.start) : Number.NaN;
    const time = Number.isFinite(timestamp) ? new Intl.DateTimeFormat('en-CA', {
      timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(timestamp) : undefined;
    return time ? { state: 'date-time', date: item.dueDate, time, tentative } : { state: 'exact', date: item.dueDate, tentative };
  }
  const wording = (item.evidence ?? []).map(e => e.text).filter(t => /\b(?:registrar|exam(?:ination)? period|TBD|TBA|to be (?:announced|determined))\b/i.test(t)).join(' ').slice(0, 2000);
  if (/\bregistrar\b/i.test(wording)) return { state: 'registrar', wording };
  if (/exam(?:ination)? period/i.test(wording)) return { state: 'exam-period', wording };
  if (/\bTBD\b|to be determined/i.test(wording)) return { state: 'tbd', wording };
  if (item.deadlineStatus === 'unannounced' || /\bTBA\b|to be announced/i.test(wording)) return { state: 'unannounced', wording };
  const rule = item.relativeDeadline;
  if (rule) {
    const wording = relativeDeadlineLabel(rule, date => date);
    const resolved = relativeDeadlineDate(rule, draft, period, draft.activities ?? []);
    const state = rule.meeting === 'tutorial' ? 'tutorial' : rule.meeting === 'class' || rule.meeting === 'lecture' ? 'class'
      : !rule.meeting && rule.weekNumber ? 'week' : 'relative';
    return { state, wording, resolved, week: rule.weekNumber };
  }
  if (item.flexible?.cadence) return { state: 'recurring', wording: item.flexible.cadence };
  return { state: 'insufficient' };
}

function activityAnswer(draft: SyllabusDraft): AnswerOf<'schedule'> {
  const activities: AnswerOf<'schedule'>['items'] = (draft.activities ?? []).filter(a => a.include !== false).map(a => ({
    kind: a.kind, title: a.title, start: a.schedule?.startDate ?? a.dueDate ?? undefined,
    end: a.schedule?.endDate, startTime: a.schedule?.startTime, endTime: a.schedule?.endTime, weekdays: a.schedule?.weekdays,
    interval: a.schedule?.intervalWeeks, location: a.location ?? '', notes: [a.section, a.delivery, a.appointmentOnly ? 'By appointment' : ''].filter(Boolean).join(' · '),
  }));
  for (const e of draft.exceptions ?? []) activities.push({ kind: e.kind ?? 'other', title: e.title, start: e.startDate, end: e.endDate, location: '', notes: '' });
  for (const f of draft.knowledge ?? []) {
    if (f.include !== false && (f.kind === 'reading' || f.kind === 'topic')) activities.push({
      kind: f.kind, title: (f.label || f.text).slice(0, 2000), week: f.week, location: '', notes: f.label ? f.text.slice(0, 2000) : '',
    });
  }
  return { kind: 'schedule', items: activities.slice(0, 500) };
}

export function makeHumanJobs(doc: Omit<HumanDocument, 'jobs' | 'key'>, access: Eligibility): HumanDocument {
  const { meta, layout, interpretation: run, annotation } = doc;
  const { draft, period } = run;
  const rows = layout.rows;
  const layoutHash = stableHash(rows);
  const status = splitInfo(meta, access);
  const title = meta.courseCode?.value ?? draft.courseCode ?? meta.filename;
  const key = status.group ?? canonicalCourseKey(meta);
  const layoutPriority = (meta.characteristics?.twoColumn ? 0.65 : 0) + (meta.characteristics?.tableHeavy ? 0.4 : 0);
  const assessments = draft.assessments.map((a, i) => ({ a, i })).filter(({ a }) => a.include !== false);
  const groups = new Map(assessments.filter(({ a }) => a.aggregate).map(({ a, i }) => [a.title.toLowerCase(), 'a-' + i]));
  const items: HumanAssessment[] = assessments.map(({ a, i }) => ({
    id: 'a-' + i, title: a.title, category: a.aggregate ? '' : assessmentKindLabels[assessmentKind(a)].toLowerCase(), weight: a.weightPercent,
    deadline: deadline(a, draft, period, run.timeZone ?? 'America/Toronto'),
    release: a.releaseDate ?? undefined, optional: a.optional, informational: a.informational,
    parent: !a.aggregate && a.parentTitle ? groups.get(a.parentTitle.toLowerCase()) : undefined,
    group: a.aggregate ? { count: a.flexible?.count, distribution: a.flexible?.itemWeight == null ? 'unknown' : 'individual',
      itemWeight: a.flexible?.itemWeight, recurrence: a.flexible?.cadence } : undefined,
  }));
  const tasks = resolutionTasks(draft, period);
  const sectionEvidence = (pattern: RegExp) => rows.flatMap((row, index) => pattern.test(row.heading ?? '') || pattern.test(row.text)
    ? [rowReceipt(layout, index)] : []).slice(0, 6);
  const job = (prediction: HumanAnswer, question: string, evidence: LabEvidence[], confidence: number, config: {
    tag?: string; page?: number; target?: string; priority?: number; explanation?: string; alternatives?: HumanJob['alternatives']; audit?: boolean;
  } = {}): HumanJob => {
    const { tag, priority = 0, explanation, alternatives = [], ...details } = config;
    const id = 'hj-' + stableHash([meta.docId, run.hash, layoutHash, prediction.kind, tag, 1]).slice(0, 24);
    const normalized = humanAnswerSchema.safeParse(prediction);
    return { id, kind: prediction.kind, docId: meta.docId, hash: meta.sha256, filename: meta.filename, label: title, institution: meta.institution?.value ?? 'Institution unknown',
      format: meta.format, ...status, group: key, importer: run.interpreter + '@' + run.version, interpretationHash: run.hash,
      model: run.modelVersions?.join(', ') || 'Unrecorded for this extraction', layoutHash, period, question,
      explanation: explanation ?? (evidence.length ? 'Motion used the importer output and linked syllabus passages.' : 'Motion could not locate a reliable source passage for this proposal.'),
      priority: priority + (1 - confidence) * 3 + layoutPriority + (alternatives.length ? 1.4 : 0),
      confidence, prediction: normalized.success ? normalized.data : prediction, evidence, alternatives, ...details };
  };
  const previous = new Map(annotation?.records.map(r => [r.id, r]));
  const granular = assessments.flatMap(({ a, i }, index): HumanJob[] => {
    const item = items[index];
    const receipts = evidenceOf(layout, assessmentEvidence(a));
    const confidence = a.quality?.score ?? (a.quality?.status === 'confident' ? 0.9 : a.quality?.status === 'conflicting' ? 0.25 : 0.62);
    return (['deadline', 'weight'] as const).flatMap(kind => {
      if (kind === 'deadline' && a.aggregate) return [];
      const task = tasks.find(t => t.index === i && t.field === (kind === 'deadline' ? 'date' : 'weight'));
      const prediction: HumanAnswer = kind === 'deadline' ? { kind, value: item.deadline } : { kind, value: item.weight };
      const alternatives = (task?.candidates ?? []).flatMap(c => {
        const value = kind === 'deadline' ? { kind, value: { state: 'exact', date: c.value, tentative: c.tentative } } : { kind, value: Number(c.value) };
        const parsed = humanAnswerSchema.safeParse(value);
        if (!parsed.success || stableHash(parsed.data) === stableHash(prediction)) return [];
        return [{ label: c.label, answer: parsed.data, evidence: evidenceOf(layout, c.evidence ?? []) }];
      }).slice(0, 8);
      const record = previous.get((a.aggregate ? 'group-' : 'assessment-') + i);
      const prior = record?.fields[kind === 'deadline' ? 'dueDate' : 'weightPercent'];
      const knownIssue = record?.failureCategory?.some(c => kind === 'deadline' ? c === 'date' || c === 'date-role' : c === 'weight');
      const unknown = kind === 'deadline' ? item.deadline.state === 'insufficient' : item.weight === null;
      const explicit = kind === 'deadline'
        ? !!item.deadline.date && receipts.some(e => surfaceIndex(e.text, item.deadline.date!) >= 0)
        : item.weight !== null && receipts.some(e => [...e.text.matchAll(/\b(\d+(?:\.\d+)?)\s*%/g)].some(match => Number(match[1]) === item.weight));
      const audit = !unknown && !knownIssue && !alternatives.length && (confidence >= 0.8 || explicit || prior === 'approved');
      const evidence = [...new Map([...evidenceOf(layout, task?.evidence ?? []), ...receipts].map(e => [e.rowIndex ?? stableHash(e), e])).values()].slice(0, 12);
      const name = a.title.replace(/[|:]+$/, '').trim() || a.title;
      return [job(prediction, kind === 'deadline' ? 'When is ' + name + ' due?' : 'How much is ' + name + ' worth?',
        evidence, unknown ? 0.22 : audit ? Math.max(confidence, 0.8) : confidence, { tag: item.id, target: item.id, audit, alternatives,
          priority: (kind === 'deadline' ? 1.5 : 0.8) + (a.weightPercent ?? 0) / 40 + (knownIssue ? 1.4 : 0) - (prior === 'approved' ? 1.1 : 0),
          explanation: unknown ? 'Motion left this value open. Check the linked passages for a stated value or date status.'
            : alternatives.length ? 'Motion ranked these source interpretations using the importer’s review cues.' : undefined })];
    });
  });
  const policy = draft.details?.gradingPolicy;
  const explicitSchemes = policy?.schemes?.map(s => ({
    label: s.label, rules: s.rules.map(r => ({ kind: r.kind, label: r.label, target: r.matchPattern, weight: r.weightPercent, keep: r.count,
      of: r.of, drop: r.dropCount, perItem: r.perItemWeight, condition: r.condition ?? '', destination: r.targetPattern ?? '' })),
  }));
  const grading: AnswerOf<'grading'> = { kind: 'grading', value: {
    mode: policy?.mode ?? draft.details?.gradingMode ?? (items.some(i => i.weight !== null) ? 'weighted' : 'unknown'),
    selection: policy?.selection, notes: policy?.limitationNote ?? '',
    schemes: explicitSchemes?.length ? explicitSchemes : items.some(i => i.weight !== null) ? [{ label: 'Course grading', rules: items.filter(i => !i.parent && !i.optional && !i.informational)
      .map(i => ({ kind: 'standard', label: i.title, target: i.title, weight: i.weight, condition: '', destination: '' })) }] : [],
  } };
  const identity: AnswerOf<'identity'> = { kind: 'identity', code: draft.courseCode ?? '', title: draft.courseName ?? '', term: draft.details?.term ?? '',
    academicYear: draft.details?.term?.match(/(?:19|20)\d{2}(?:\s*[-/]\s*(?:\d{4}|\d{2}))?/)?.[0] ?? '' };
  const sectionJobs = [
    job(identity, 'Are the course code, title and academic term correct?', evidenceOf(layout, draft.details?.evidence ?? []), draft.courseCode && draft.courseName ? 0.85 : 0.3,
      { alternatives: (draft.courseCodeOptions ?? []).filter(c => c.value !== identity.code).slice(0, 8)
        .map(c => ({ label: c.label, answer: { ...identity, code: c.value }, evidence: evidenceOf(layout, c.evidence ?? []) })) }),
    job({ kind: 'assessments', items }, 'Are these the right assessments and groups?', evidenceOf(layout, assessments.flatMap(({ a }) => assessmentEvidence(a))),
      items.length ? 0.65 : 0.23, { priority: 1.2 }),
    job(grading, 'How does this course calculate the final grade?', [...evidenceOf(layout, policy?.evidence ?? []), ...sectionEvidence(/grad(?:ing|e)|evaluation|best.of|drop(?:ped)?|weight/i)].slice(0, 12),
      policy?.executable ? 0.7 : 0.38, { priority: 1.1, explanation: 'Motion used the grading rules it could extract and the top-level assessment weights.' }),
    job({ kind: 'contacts', items: (draft.details?.people ?? []).map(p => ({ name: p.name ?? '', role: p.role ?? 'other', email: p.email ?? '', office: p.office ?? '', notes: p.other ?? '' })) },
      'Are the instructors and teaching assistants correct?', evidenceOf(layout, (draft.details?.people ?? []).flatMap(p => p.evidence ?? [])), 0.7),
    job(activityAnswer(draft), 'Are the class, weekly and reading schedules and course exceptions correct?',
      [...evidenceOf(layout, [...(draft.activities ?? []), ...(draft.exceptions ?? []), ...(draft.knowledge ?? []).filter(f => f.kind === 'reading' || f.kind === 'topic')].flatMap(a => a.evidence ?? [])),
        ...sectionEvidence(/schedule|reading week|holiday|exam period/i)].slice(0, 16), 0.57),
  ];
  const byPage = new Map<number, number[]>();
  for (let page = 1; page <= layout.pages; page++) byPage.set(page, []);
  rows.forEach((row, index) => {
    if (row.furniture) return;
    if (!byPage.has(row.page)) byPage.set(row.page, []);
    byPage.get(row.page)!.push(index);
  });
  const discovery = [...byPage].map(([page, indices]) => {
    const cues = indices.filter(i => /\b(?:quiz|assignment|deadline|grade|exam|test|reading|tutorial|report|participation|bonus|best of)\b|\d\s*%/i.test(rows[i].text));
    const matching = new Set(assessments.filter(({ a }) => a.evidence?.some(e => e.page === page)).map(({ i }) => 'a-' + i));
    const suggested = items.filter(i => matching.has(i.id) && (!i.parent || matching.has(i.parent)));
    return job({ kind: 'discovery', complete: false, findings: '', items: suggested }, 'What did Motion miss or combine incorrectly on page ' + page + '?',
      (cues.length ? cues : indices).slice(0, 6).map(i => rowReceipt(layout, i)), 0.25,
      { tag: String(page), page, priority: cues.length ? 1.35 : 0.4,
        explanation: 'Motion matched the items below to this page. Check the whole page for missing assessments, deadlines, schedules or grading rules.' });
  });
  return { ...doc, jobs: [...granular, ...sectionJobs, ...discovery], key: [...sectionJobs, ...discovery] };
}

export async function buildHumanDocument(docId: string, access: Eligibility): Promise<HumanDocument | undefined> {
  const doc = await loadDocument(docId);
  if (!doc.layout?.rows.length || !doc.interpretation || access.screened.has(docId)) return;
  let interpretation = doc.interpretation;
  if (interpretation.version !== motionProduction.version) {
    const bytes = await readSource(doc.meta);
    if (sha256(bytes) !== doc.meta.sha256) throw new LabError('CONFLICT', 'The syllabus file no longer matches its source receipt.');
    const started = performance.now();
    const output = await motionProduction.interpret({
      filename: doc.meta.filename, bytes, period: interpretation.period, sourcePath: sourcePath(doc.meta),
    });
    interpretation = { ...interpretation, ...output, interpreter: motionProduction.id, version: motionProduction.version,
      hash: stableHash(output.draft).slice(0, 16), at: now(), milliseconds: performance.now() - started, heapDeltaMb: 0 };
  }
  return makeHumanJobs({ ...doc, layout: doc.layout, interpretation }, access);
}

export async function humanDocuments(access: Eligibility, includeRestricted = false) {
  const documents: DocumentMeta[] = [];
  for (const docId of await listDocIds()) {
    const meta = await readMeta(docId);
    if (!meta.characteristics?.hasText || access.screened.has(docId)) continue;
    const info = splitInfo(meta, access);
    // Locked test data is never surfaced by this workspace.
    if (info.split === 'test' || !includeRestricted && info.eligibility !== 'training') continue;
    documents.push(meta);
  }
  return documents;
}

export function selectPilot(jobs: HumanJob[], limit: number) {
  const counts = new Map<string, number>();
  const institutions = new Map<string, number>();
  const ordered: HumanJob[] = [];
  const pending = [...jobs];
  while (ordered.length < limit && pending.length) {
    const index = ordered.length;
    const wants = index % 5 === 4 ? 'audit' : index % 4 === 2 ? 'discovery' : index % 8 === 3 ? 'section' : 'focused';
    const matches = (j: HumanJob) => wants === 'audit' ? j.audit : wants === 'discovery' ? j.kind === 'discovery'
        : wants === 'section' ? (sectionNames as readonly string[]).includes(j.kind) : j.kind === 'deadline' || j.kind === 'weight';
    const hasCategory = pending.some(matches);
    const rank = (j: HumanJob) => {
      const audit = wants === 'audit' ? parseInt(j.id.slice(-4), 16) / 65535 * 5 : 0;
      return (hasCategory && !matches(j) ? -1000 : 0) + j.priority + audit - (counts.get(j.group ?? j.docId) ?? 0) * 3
        - (institutions.get(j.institution) ?? 0) * 0.32;
    };
    pending.sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id));
    const selected = pending.shift()!;
    ordered.push(selected);
    const group = selected.group ?? selected.docId;
    counts.set(group, (counts.get(group) ?? 0) + 1);
    institutions.set(selected.institution, (institutions.get(selected.institution) ?? 0) + 1);
  }
  return ordered;
}
