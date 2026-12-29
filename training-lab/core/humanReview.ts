import { z } from 'zod';
import { actorKey, type Actor } from './schemas';
import { readMeta } from './corpus';
import { readLayout } from './interpreters';
import { buildHumanDocument, humanDocuments, humanEligibility, rowReceipt, selectPilot, splitInfo } from './humanJobs';
import { decisionSchema, humanAnswerSchema, humanKinds, type AnswerOf, type HumanAnswer, type HumanDecision, type HumanJob } from './humanSchema';
import { LabError, labDir, labPath, now, readJson, safeId, stableHash, withLock, writeJson } from './storage';

export const humanFilter = z.object({
  mode: z.enum(['recommended', 'easy', 'difficult', 'assessments', 'deadlines', 'answer-key', ...humanKinds]).default('recommended'),
  institution: z.string().max(200).optional(), docId: z.string().regex(/^[a-f0-9]{16}$/).optional(),
}).strict();
type Filter = z.infer<typeof humanFilter>;
interface Session { filter: Filter; jobId?: string; docId?: string; skipped: string[]; current?: HumanJob }
export interface HumanPilot {
  schemaVersion: 1; at: string; dataset: string; datasetHash: string; baseline: string; importer: string;
  evaluationDocs: string[]; sourceHashes: Record<string, string>; jobs: HumanJob[]; failureCounts: Record<string, number>;
  codeFingerprint: string;
}
export interface HumanExperiment {
  id: string; at: string; candidate: string; baseline: string; aiOnly?: string; ids: string[]; passed: boolean;
  gains: string[]; regressions: string[]; details: string; codeFingerprint: string; humanSeconds: number; incorporated?: string; deployed?: string;
}
type Check = { actor: string; at: string; outcome: 'validated' | 'disputed'; note: string };
interface State {
  schemaVersion: 1; decisions: HumanDecision[]; undone: { id: string; actor: string; at: string }[];
  sessions: Record<string, Session>; checks: Record<string, Check[]>; experiments: HumanExperiment[];
}
const emptyState: State = { schemaVersion: 1, decisions: [], undone: [], sessions: {}, checks: {}, experiments: [] };
export const readHumanState = () => readJson<State>(labPath('human', 'state.json'), emptyState);
export const readHumanPilot = () => readJson<HumanPilot | null>(labPath('human', 'pilot.json'), null);
export function updateHumanState<T>(mutate: (s: State) => T | Promise<T>) {
  return withLock(async () => {
    const state = await readHumanState();
    const result = await mutate(state);
    await writeJson(labPath('human', 'state.json'), state);
    return result;
  });
}
export const activeHumanDecisions = (state: State) => {
  const undone = new Set(state.undone.map(u => u.id));
  const latest = new Map<string, HumanDecision>();
  for (const d of state.decisions) if (!undone.has(d.id)) latest.set(d.actor + '/' + d.job.id, d);
  return [...latest.values()];
};
const humanActor = (actor: Actor) => {
  if (actor.type !== 'human') throw new LabError('NOT_ALLOWED', 'Use a human reviewer identity in the Human Workspace.');
  return actorKey(actor);
};

let catalogCache: { store: string; expires: number; data: ReturnType<typeof loadCatalog> } | undefined;
async function loadCatalog() {
  const access = await humanEligibility();
  const documents = await humanDocuments(access, true);
  return { access, documents };
}
export function humanCatalog() {
  if (catalogCache?.store !== labDir() || catalogCache.expires < Date.now()) {
    catalogCache = { store: labDir(), expires: Date.now() + 60_000, data: loadCatalog().catch(e => { catalogCache = undefined; throw e; }) };
  }
  return catalogCache.data;
}
const cache = new Map<string, { at: number; data: ReturnType<typeof buildHumanDocument> }>();
async function getDocument(docId: string) {
  const { access } = await humanCatalog();
  if (access.splits.groups[access.splits.docGroup[docId]]?.split === 'test' || access.screened.has(docId)) {
    throw new LabError('NOT_ALLOWED', 'This document is reserved or screened out.');
  }
  const key = labDir() + '/' + docId;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < 120_000) return cached.data;
  const data = buildHumanDocument(docId, access).catch(e => { cache.delete(key); throw e; });
  if (cache.size >= 24) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), data });
  return data;
}

const truth = (d: HumanDecision) => !!d.answer && !['skip', 'insufficient', 'extraction'].includes(d.action);
export function disagreement(state: State, decision: HumanDecision, active = activeHumanDecisions(state)) {
  if (state.checks[decision.id]?.at(-1)?.outcome === 'disputed') return true;
  return !!decision.answer && active.some(d => d.id !== decision.id && d.job.id === decision.job.id && truth(d)
    && state.checks[d.id]?.at(-1)?.outcome !== 'disputed' && stableHash(d.answer) !== stableHash(decision.answer));
}

const covered = (d: HumanDecision) => truth(d) && d.evidence.length > 0 && (d.answer?.kind !== 'discovery' || d.answer.complete);
function completedKey(jobs: HumanJob[], decisions: HumanDecision[], state: State) {
  const byJob = new Map(decisions.map(d => [d.job.id, d]));
  const entries = jobs.map(job => {
    const d = byJob.get(job.id);
    return { id: job.id, question: job.question, kind: job.kind, page: job.page, done: d ? covered(d) : false,
      needsReview: !!d && (!covered(d) || disagreement(state, d)) };
  });
  const sections = entries.filter(e => e.kind !== 'discovery' && e.done).length;
  const pages = entries.filter(e => e.kind === 'discovery' && e.done).length;
  const status = entries.some(e => e.needsReview) ? 'Requires adjudication' : entries.length && entries.every(e => e.done) && pages
    ? 'Fully verified' : sections || pages ? 'Section verified' : 'Unreviewed';
  return { status, entries, sections, pages };
}
type KeyStatus = ReturnType<typeof completedKey>;

function carriedAnswer(job: HumanJob, decisions: HumanDecision[]): HumanAnswer {
  if (job.kind !== 'assessments') return job.prediction;
  let items = (job.prediction as AnswerOf<'assessments'>).items;
  for (const d of decisions.filter(d => d.job.docId === job.docId && d.job.interpretationHash === job.interpretationHash && truth(d))) {
    const answer = d.answer!;
    if (answer.kind === 'assessments') items = answer.items;
    if (answer.kind === 'deadline' || answer.kind === 'weight') {
      items = items.map(item => item.id !== d.job.target ? item : answer.kind === 'deadline' ? { ...item, deadline: answer.value } : { ...item, weight: answer.value });
    }
  }
  return { kind: 'assessments', items };
}

type Queue = { job?: HumanJob; upcoming: HumanJob[]; prior?: HumanDecision; initial?: HumanAnswer; filter: Filter;
  resume: boolean; key?: KeyStatus; remaining: number; pilotReady: number };

function matches(job: HumanJob, filter: Filter) {
  if (filter.docId && job.docId !== filter.docId || filter.institution && job.institution !== filter.institution) return false;
  switch (filter.mode) {
    case 'recommended': return true;
    case 'easy': return (job.kind === 'weight' || job.kind === 'deadline') && !!job.audit && job.evidence.length > 0;
    case 'difficult': return job.confidence < 0.55 || job.alternatives.length > 0;
    case 'assessments': return ['assessments', 'weight', 'discovery'].includes(job.kind);
    case 'deadlines': return job.kind === 'deadline';
    default: return job.kind === filter.mode;
  }
}

export async function humanQueue(actor: Actor, state: State, session: Session): Promise<Queue> {
  const who = humanActor(actor);
  const decisions = activeHumanDecisions(state).filter(d => d.actor === who);
  const finished = new Set(decisions.filter(d => d.action !== 'skip').map(d => d.job.id));
  const ignored = new Set(session.skipped);
  const pilot = await readHumanPilot();
  const result: Queue = { upcoming: [], filter: session.filter, resume: false, remaining: 0,
    pilotReady: pilot?.jobs.filter(j => !finished.has(j.id)).length ?? 0 };
  const { filter } = session;
  let pool: HumanJob[];
  if (filter.mode === 'answer-key' && filter.docId) {
    const doc = await getDocument(filter.docId);
    if (!doc) return result;
    result.key = completedKey(doc.key, decisions, state);
    const entries = new Set(result.key.entries.filter(e => !e.done && !e.needsReview).map(e => e.id));
    pool = doc.key.filter(j => entries.has(j.id) || j.id === session.jobId);
  } else if (filter.docId) {
    pool = (await getDocument(filter.docId))?.jobs.filter(j => matches(j, filter)) ?? [];
  } else {
    pool = (pilot?.jobs ?? []).filter(j => matches(j, filter));
    if (!pool.some(j => !finished.has(j.id) && !ignored.has(j.id))) {
      const { documents, access } = await humanCatalog();
      const approved = documents.filter(m => splitInfo(m, access).eligibility === 'training' && (!filter.institution || m.institution?.value === filter.institution));
      const seen = new Map<string, number>();
      for (const d of decisions) seen.set(d.job.docId, (seen.get(d.job.docId) ?? 0) + 1);
      approved.sort((a, b) => (seen.get(a.docId) ?? 0) - (seen.get(b.docId) ?? 0) || a.docId.localeCompare(b.docId));
      for (let start = 0; start < approved.length; start += 8) {
        const docs = await Promise.all(approved.slice(start, start + 8).map(m => getDocument(m.docId)));
        const candidates = docs.flatMap(d => d?.jobs ?? []).filter(j => matches(j, filter) && !finished.has(j.id) && !ignored.has(j.id));
        if (candidates.length) { pool = selectPilot(candidates, 30); break; }
      }
    }
  }
  const current = pool.find(j => j.id === session.jobId)
    ?? (session.current?.id === session.jobId ? session.current : undefined)
    ?? (session.jobId ? state.decisions.find(d => d.actor === who && d.job.id === session.jobId)?.job : undefined);
  const pending = pool.filter(j => j.id !== current?.id && !finished.has(j.id) && !ignored.has(j.id));
  result.job = current ?? pending.shift();
  result.upcoming = pending.slice(0, 2);
  result.remaining = pending.length + Number(!!result.job);
  result.resume = !!current;
  if (result.job) {
    result.prior = decisions.find(d => d.job.id === result.job!.id);
    result.initial = result.prior?.answer ?? carriedAnswer(result.job, decisions);
  }
  return result;
}

export async function openHumanSession(actor: Actor, input?: unknown, selectedJob?: unknown) {
  const who = humanActor(actor);
  const state = await readHumanState();
  const filter = input === undefined ? state.sessions[who]?.filter : humanFilter.parse(input);
  if (filter?.mode === 'answer-key' && !filter.docId) throw new LabError('INVALID_INPUT', 'Choose a syllabus for the answer key.');
  const session: Session = input === undefined && state.sessions[who] ? state.sessions[who] : { filter: filter ?? { mode: 'recommended' }, skipped: [] };
  if (selectedJob !== undefined) {
    const id = z.string().regex(/^hj-[a-f0-9]{24}$/).parse(selectedJob);
    const previous = activeHumanDecisions(state).find(d => d.actor === who && d.job.id === id);
    const doc = session.filter.docId ? await getDocument(session.filter.docId) : undefined;
    if (!previous && !doc?.key.some(j => j.id === id) && !doc?.jobs.some(j => j.id === id && matches(j, session.filter))) {
      throw new LabError('NOT_FOUND', 'This job is unavailable.');
    }
    session.jobId = id;
    session.docId = previous?.job.docId ?? doc?.meta.docId;
    session.current = previous?.job ?? doc?.jobs.find(j => j.id === id);
  }
  const result = await humanQueue(actor, state, session);
  session.jobId = result.job?.id;
  session.docId = result.job?.docId;
  session.current = result.job;
  await updateHumanState(s => { s.sessions[who] = session; });
  return result;
}

function failureCategory(job: HumanJob, action: HumanDecision['action'], answer?: HumanAnswer) {
  if (action === 'extraction') return 'Source extraction';
  if (action === 'insufficient') return 'Insufficient evidence';
  if (!answer || stableHash(answer) === stableHash(job.prediction)) return;
  if (answer.kind === 'discovery') {
    if (answer.findings || stableHash(answer.items) !== stableHash((job.prediction as AnswerOf<'discovery'>).items) ||
      answer.contacts?.length || answer.schedule?.length || answer.grading) return 'Missing or misread information';
    return;
  }
  if (answer.kind === 'assessments' && job.prediction.kind === 'assessments') {
    const before = job.prediction.items;
    if (answer.items.length > before.length) return 'Missing assessments';
    if (answer.items.length < before.length) return 'Duplicate or incorrect assessments';
    if (answer.items.some(a => a.parent !== before.find(b => b.id === a.id)?.parent || stableHash(a.group ?? null) !== stableHash(before.find(b => b.id === a.id)?.group ?? null))) return 'Assessment grouping';
  }
  return ({ deadline: 'Deadlines', weight: 'Weights', assessments: 'Assessment details', identity: 'Course identity',
    grading: 'Grading rules', contacts: 'Contacts', schedule: 'Schedules' })[answer.kind];
}

function outcome(job: HumanJob, input: ReturnType<typeof decisionSchema.parse>, initial: HumanAnswer) {
  switch (input.action) {
    case 'confirm': return input.answer ?? (initial.kind === 'discovery' ? { ...initial, complete: true } : initial);
    case 'edit':
      if (!input.answer) throw new LabError('INVALID_INPUT', 'Enter a correction before saving.');
      return input.answer;
    case 'alternative': {
      const option = job.alternatives[input.alternative ?? -1];
      if (!option) throw new LabError('INVALID_INPUT', 'Choose a listed alternative.');
      return option.answer;
    }
    case 'not-specified':
      if (job.kind === 'deadline') return { kind: 'deadline', value: { state: 'not-specified' } } as const;
      if (job.kind === 'weight') return { kind: 'weight', value: null } as const;
      throw new LabError('INVALID_INPUT', 'Use the section editor to remove or clear information.');
    case 'insufficient':
      return job.kind === 'deadline' ? { kind: 'deadline', value: { state: 'insufficient' } } as const : undefined;
    default: return undefined;
  }
}

export async function saveHumanDecision(actor: Actor, raw: unknown) {
  const who = humanActor(actor);
  const input = decisionSchema.parse(raw);
  const state = await readHumanState();
  const duplicate = state.decisions.find(d => d.actor === who && d.id === input.requestId);
  if (duplicate) return { decision: duplicate, queue: await openHumanSession(actor) };
  const session = state.sessions[who];
  if (!session || session.jobId !== input.jobId) throw new LabError('CONFLICT', 'This job changed. Continue your session to refresh.');
  const view = await humanQueue(actor, state, session);
  const job = view.job;
  if (!job || job.id !== input.jobId) throw new LabError('CONFLICT', 'This job changed. Open it again.');
  const answer = outcome(job, input, view.initial ?? job.prediction);
  if (answer && answer.kind !== job.kind) throw new LabError('INVALID_INPUT', 'The answer type must match the job.');
  const [source, meta] = await Promise.all([humanSource(job.docId, job.layoutHash), readMeta(job.docId)]);
  if (meta.sha256 !== job.hash) {
    throw new LabError('CONFLICT', 'The source layout changed. Reopen the syllabus from Browse Syllabi.');
  }
  const evidence = input.evidence.length ? input.evidence.map(e => rowReceipt(source, e.row, e.quote))
    : input.action === 'alternative' ? job.alternatives[input.alternative!].evidence : job.evidence;
  const decision: HumanDecision = { id: input.requestId, actor: who, at: now(), job, action: input.action,
    answer: answer && (input.action === 'confirm' && !input.answer ? answer : humanAnswerSchema.parse(answer)),
    evidence, note: input.note, seconds: input.seconds, category: failureCategory(job, input.action, answer), previous: input.previous };
  const nextSession = { ...session, jobId: undefined, docId: undefined, current: undefined,
    skipped: input.action === 'skip' ? [...session.skipped, job.id] : session.skipped };
  await updateHumanState(s => {
    if (s.decisions.some(d => d.actor === who && d.id === input.requestId)) return;
    const active = activeHumanDecisions(s).find(d => d.actor === who && d.job.id === job.id);
    if (s.sessions[who]?.jobId !== job.id || active?.id !== input.previous) throw new LabError('CONFLICT', 'This decision was changed in another tab. Reopen the job.');
    s.decisions.push(decision);
    s.sessions[who] = nextSession;
  });
  const queue = await openHumanSession(actor);
  return { decision, queue };
}

export async function undoHumanDecision(actor: Actor, id: string) {
  const who = humanActor(actor);
  await updateHumanState(s => {
    const decision = activeHumanDecisions(s).find(d => d.id === safeId(id) && d.actor === who);
    if (!decision) throw new LabError('NOT_FOUND', 'This decision is no longer current.');
    s.undone.push({ id, actor: who, at: now() });
    const session = s.sessions[who] ?? { filter: { mode: 'recommended' }, skipped: [] };
    s.sessions[who] = { ...session, jobId: decision.job.id, docId: decision.job.docId, current: decision.job,
      skipped: session.skipped.filter(j => j !== decision.job.id) };
  });
  const state = await readHumanState();
  const session = state.sessions[who];
  const view = await humanQueue(actor, state, session);
  if (view.job?.id === session.jobId) return view;
  const original = state.decisions.find(d => d.id === id)!;
  return openHumanSession(actor, { mode: original.job.kind, docId: original.job.docId }, original.job.id);
}

export async function humanSource(docId: string, expected?: string) {
  const { access } = await humanCatalog();
  const meta = await readMeta(docId);
  if (splitInfo(meta, access).split === 'test' || access.screened.has(docId)) throw new LabError('NOT_ALLOWED', 'This document is reserved or screened out.');
  const layout = await readLayout(docId);
  if (!layout || expected && expected !== stableHash(layout.rows)) throw new LabError('CONFLICT', 'The cached evidence changed.');
  return { pages: layout.pages, rows: layout.rows };
}

export async function humanAnswerKey(actor: Actor, docId: string) {
  const who = humanActor(actor);
  const [state, doc] = await Promise.all([readHumanState(), getDocument(docId)]);
  if (!doc) throw new LabError('NOT_FOUND', 'No readable syllabus for this answer key.');
  const decisions = activeHumanDecisions(state).filter(d => d.actor === who && d.job.docId === docId);
  const key = completedKey(doc.key, decisions, state);
  const byJob = new Map(decisions.map(d => [d.job.id, d]));
  return { schemaVersion: 1, docId, hash: doc.meta.sha256, actor: who, filename: doc.meta.filename, ...key,
    sections: doc.key.filter(j => j.kind !== 'discovery').map(job => ({
      jobId: job.id, answer: job.kind === 'assessments' ? carriedAnswer(job, decisions) : byJob.get(job.id)?.answer ?? job.prediction,
      decision: byJob.get(job.id), verified: key.entries.some(e => e.id === job.id && e.done && !e.needsReview),
    })),
    pageReviews: doc.key.filter(j => j.kind === 'discovery').map(j => ({ page: j.page, jobId: j.id, decision: byJob.get(j.id) })),
  };
}

export async function humanSummary(actor: Actor) {
  const who = humanActor(actor);
  const [state, pilot] = await Promise.all([readHumanState(), readHumanPilot()]);
  const decisions = activeHumanDecisions(state).filter(d => d.actor === who);
  const counted = decisions.filter(d => d.action !== 'skip');
  const keys = [];
  for (const id of new Set(counted.map(d => d.job.docId))) {
    const entries = counted.filter(d => d.job.docId === id);
    const needsSectionStatus = entries.some(d => !['deadline', 'weight'].includes(d.job.kind));
    const doc = needsSectionStatus ? await getDocument(id) : undefined;
    const key = doc ? completedKey(doc.key, entries, state) : undefined;
    const status = entries.some(d => !truth(d) || disagreement(state, d)) || key?.status === 'Requires adjudication' ? 'Requires adjudication'
      : key?.status === 'Fully verified' ? key.status : key?.sections || key?.pages ? 'Section verified'
        : entries.some(covered) ? 'Field verified' : 'Partially reviewed';
    keys.push({ docId: id, label: entries[0].job.label, status, sections: key?.sections ?? 0, pages: key?.pages ?? 0 });
  }
  const consumed = new Set(state.experiments.flatMap(e => e.ids));
  const categories: Record<string, number> = {};
  for (const d of counted) if (d.category) categories[d.category] = (categories[d.category] ?? 0) + 1;
  return { resume: !!state.sessions[who]?.jobId, decisions: counted.length, corrections: counted.filter(d => truth(d) && d.category).length,
    discoveries: categories['Missing or misread information'] ?? 0, categories, keys, seconds: counted.reduce((n, d) => n + d.seconds, 0),
    awaiting: counted.filter(d => truth(d) && d.evidence.length && d.job.eligibility === 'training' && !consumed.has(d.id)).length,
    consumed: counted.filter(d => consumed.has(d.id)).length, validated: counted.filter(d => state.checks[d.id]?.at(-1)?.outcome === 'validated').length,
    evaluationOnly: counted.filter(d => d.job.eligibility === 'evaluation').length,
    experiments: state.experiments.map(e => ({ id: e.id, gains: e.gains, passed: e.passed, candidate: e.candidate, deployed: e.deployed })),
    pilot: pilot ? { ready: pilot.jobs.length, completed: counted.filter(d => pilot.jobs.some(j => j.id === d.job.id)).length,
      dataset: pilot.dataset, baseline: pilot.baseline } : undefined,
    contributions: state.decisions.filter(d => d.actor === who).slice().reverse().map(d => ({
      id: d.id, jobId: d.job.id, docId: d.job.docId, kind: d.job.kind, label: d.job.label, question: d.job.question,
      at: d.at, action: d.action, category: d.category, active: decisions.includes(d),
      status: state.undone.some(u => u.id === d.id) ? 'Undone' : disagreement(state, d) ? 'Requires adjudication' :
        d.job.eligibility !== 'training' ? 'Evaluation or restricted' : consumed.has(d.id) ? 'Used in an experiment' :
          state.checks[d.id]?.at(-1)?.outcome === 'validated' ? 'Validated' : 'Collected',
    })),
  };
}

export async function browseHumanDocuments(query = '', institution = '') {
  const { documents, access } = await humanCatalog();
  const q = query.trim().toLowerCase();
  return { institutions: [...new Set(documents.map(d => d.institution?.value ?? 'Institution unknown'))].sort(),
    documents: documents.filter(d => (!institution || (d.institution?.value ?? 'Institution unknown') === institution)
      && (!q || [d.filename, d.courseCode?.value, d.courseName?.value, d.institution?.value].some(s => s?.toLowerCase().includes(q))))
      .map(d => ({ id: d.docId, filename: d.filename, name: d.courseName?.value, code: d.courseCode?.value,
        institution: d.institution?.value, term: d.term?.value, ...splitInfo(d, access) })) };
}
