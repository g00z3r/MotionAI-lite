// Evaluation: task-level (model vs interpreter baseline) and document-level
// (interpreter output vs fully reviewed gold documents). Every run is saved.
import { join } from 'node:path';
import { latestDataset, readExamples, readGoldDocuments, readManifest } from './dataset';
import type { GoldDocument } from './examples';
import { readMeta, readSource, sourcePath } from './corpus';
import { classification, ratio } from './metrics';
import { predict, taskDefinitions } from './learn/predict';
import { alignRecords, draftRecords, sameValue, type DraftRecord } from './records';
import { recordFields, recordKinds, type SplitName, type TaskName } from './schemas';
import { LabError, codeCommit, labPath, now, readJson, writeJson } from './storage';
import { loadModel } from './train';
import { surfaceIndex } from './tasks/dateRole';
import { getInterpreter, readInterpretation } from './interpreters';
import { resolutionTasks, type ResolutionTask } from '../../shared/syllabusResolution';

const runsDir = () => labPath('evaluations');
export async function saveRun<T extends object>(kind: string, run: T): Promise<T & { id: string; kind: string; at: string; testPeeks?: number }> {
  const id = `${now().replace(/[:.]/g, '-')}-${kind}`;
  const testPeeks = (run as { split?: string }).split === 'test' ? (await listRuns()).filter(r => r.split === 'test').length + 1 : undefined;
  const record = { id, kind, at: now(), codeCommit: codeCommit(), command: process.argv.slice(2).join(' '), ...(testPeeks ? { testPeeks } : {}), ...run };
  await writeJson(join(runsDir(), `${id}.json`), record);
  return record;
}
export async function listRuns() {
  const { readdir } = await import('node:fs/promises');
  const files = await readdir(runsDir()).catch(() => [] as string[]);
  const runs = [];
  for (const f of files.filter(f => f.endsWith('.json')).sort().reverse()) runs.push(await readJson<Record<string, unknown> & { id: string; split?: string; kind: string }>(join(runsDir(), f)));
  return runs;
}

function requireTestFlag(split: SplitName, allowTest?: boolean) {
  if (split === 'test' && !allowTest) throw new LabError('TEST_SPLIT', 'The test split is held out. Pass --split test explicitly (it is logged as a test peek).');
}

/** Model vs interpreter baseline on the same examples. */
export async function evaluateModel(options: { task: TaskName; version: string; datasetVersion?: string; split?: SplitName; allowTest?: boolean; save?: boolean }) {
  const split = options.split ?? 'validation';
  requireTestFlag(split, options.allowTest);
  const datasetVersion = options.datasetVersion ?? (await latestDataset()).version;
  const examples = (await readExamples(datasetVersion, options.task)).filter(e => e.split === split);
  if (!examples.length) throw new LabError('NO_EXAMPLES', `No ${options.task} examples in the ${split} split of ${datasetVersion}.`);
  const heapBefore = process.memoryUsage().heapUsed;
  const loadStart = performance.now();
  const artifact = await loadModel(options.task, options.version);
  const loadMs = performance.now() - loadStart;
  const start = performance.now();
  const predictions = examples.map(example => predict(artifact, example.input));
  const predicted = predictions.map(prediction => prediction.label);
  const inferMs = performance.now() - start;
  const classes = taskDefinitions[options.task].classes;
  const gold = examples.map(e => e.label);
  const bins = Array.from({length:10},(_,i) => ({minimum:i/10,count:0,confidenceSum:0,correct:0}));
  let brier = 0;
  for (const [index, prediction] of predictions.entries()) {
    const bin = bins[Math.min(9,Math.floor(prediction.confidence*10))];
    bin.count++;
    bin.confidenceSum += prediction.confidence;
    if (prediction.label === gold[index]) bin.correct++;
    for (const label of classes) brier += ((prediction.probabilities[label] ?? 0) - Number(label === gold[index])) ** 2;
  }
  const disagreements = examples.map((e, i) => {
    const input = e.input as { text?: string; heading?: string; anchors?: string[] };
    return { id: e.id, gold: e.label, model: predicted[i], baseline: e.baseline, text: (input.text ?? input.heading ?? input.anchors?.join(' '))?.slice(0, 200) };
  })
    .filter(d => d.model !== d.gold || d.baseline !== d.gold).slice(0, 60);
  const result = {
    task: options.task, model: options.version, datasetVersion, split, documents: new Set(examples.map(e => e.docId)).size,
    modelMetrics: classification(gold, predicted, classes), baselineMetrics: classification(gold, examples.map(e => e.baseline), classes),
    calibration: { brier: ratio(brier, examples.length),
      expectedCalibrationError: ratio(bins.reduce((sum,bin)=>sum+Math.abs(bin.confidenceSum-bin.correct),0),examples.length),
      bins: bins.filter(bin=>bin.count).map(bin=>({ minimum:bin.minimum, count:bin.count,
        meanConfidence:ratio(bin.confidenceSum,bin.count), accuracy:ratio(bin.correct,bin.count) })) },
    performance: { loadMs: Math.round(loadMs * 10) / 10, perExampleMs: Math.round(inferMs / examples.length * 1000) / 1000, heapDeltaMb: Math.round((process.memoryUsage().heapUsed - heapBefore) / 1e5) / 10, rssMb: Math.round(process.memoryUsage().rss / 1e5) / 10, artifactFeatures: artifact.vectorizer.vocab.length, artifactBytes: Buffer.byteLength(JSON.stringify(artifact)) },
    errors: disagreements,
  };
  return options.save === false ? result : saveRun(`model-${options.task}`, result);
}

interface FieldCount { tp: number; fp: number; fn: number }
const addCount = (map: Record<string, FieldCount>, key: string, part: keyof FieldCount) => { (map[key] ??= { tp: 0, fp: 0, fn: 0 })[part]++; };
const present = (v: unknown) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length);

function supported(field: string, value: unknown, evidence: { text: string }[]) {
  const text = evidence.map(e => e.text).join('\n');
  if (!text) return false;
  if (field === 'weightPercent' || field === 'itemWeight') return new RegExp(`(?<![\\d.])${String(value).replace('.', '\\.')}(?:\\.0+)?\\s*(?:%|percent|marks|points)`, 'i').test(text) || new RegExp(`(?<![\\d.])${value}(?![\\d.])`).test(text);
  if (field.endsWith('Date')) return text.includes(String(value)) || surfaceIndex(text, String(value)) >= 0;
  return true;
}

/** Compare one interpreter draft with one gold document. */
export function compareDocument(predicted: DraftRecord[], gold: GoldDocument, questions: { field: string; index?: number; required: boolean }[] = []) {
  const goldLive = gold.records.filter(r => !r.deleted);
  const fields: Record<string, FieldCount> = {};
  const { matches, unmatchedPredicted, unmatchedGold } = alignRecords(predicted, goldLive);
  const matchOf = new Map(matches.map(([p, g]) => [p, g]));
  const goldMatchOf = new Map(matches.map(([p, g]) => [g, p]));
  let deadlineChecked = 0, deadlineCorrect = 0, releaseChecked = 0, releaseCorrect = 0, roleSwaps = 0;
  let relationsChecked = 0, relationsCorrect = 0, unsupported = 0, valuesChecked = 0;
  for (const [pi, gi] of matches) {
    const p = predicted[pi], g = goldLive[gi];
    for (const f of recordFields[g.kind]) {
      if (g.fields[f] === 'ambiguous') continue;
      const key = `${g.kind}.${f}`, gv = g.value[f], pv = p.value[f];
      if (present(gv)) { if (sameValue(f, gv, pv)) addCount(fields, key, 'tp'); else { addCount(fields, key, 'fn'); if (present(pv)) addCount(fields, key, 'fp'); } }
      else if (present(pv)) addCount(fields, key, 'fp');
    }
    if (g.kind === 'assessment') {
      if (present(g.value.dueDate) && g.fields.dueDate !== 'ambiguous') { deadlineChecked++; if (p.value.dueDate === g.value.dueDate) deadlineCorrect++; }
      if (present(g.value.releaseDate) && g.fields.releaseDate !== 'ambiguous') { releaseChecked++; if (p.value.releaseDate === g.value.releaseDate) releaseCorrect++; }
      if (present(p.value.dueDate) && p.value.dueDate === g.value.releaseDate && p.value.dueDate !== g.value.dueDate) roleSwaps++;
      if (g.parentRecordId || p.parentRecordId) {
        relationsChecked++;
        const goldParent = g.parentRecordId ? goldLive.findIndex(r => r.id === g.parentRecordId) : -1;
        const predictedParent = p.parentRecordId ? predicted.findIndex(r => r.id === p.parentRecordId) : -1;
        if ((goldParent < 0 && predictedParent < 0) || (goldParent >= 0 && goldMatchOf.get(goldParent) === predictedParent)) relationsCorrect++;
      }
    }
  }
  for (const pi of unmatchedPredicted) for (const f of recordFields[predicted[pi].kind]) if (present(predicted[pi].value[f])) addCount(fields, `${predicted[pi].kind}.${f}`, 'fp');
  for (const gi of unmatchedGold) {
    const g = goldLive[gi];
    for (const f of recordFields[g.kind]) {
      if (!present(g.value[f]) || g.fields[f] === 'ambiguous') continue;
      addCount(fields, `${g.kind}.${f}`, 'fn');
      if (g.kind === 'assessment' && f === 'dueDate') deadlineChecked++;
      if (g.kind === 'assessment' && f === 'releaseDate') releaseChecked++;
    }
  }
  for (const p of predicted) for (const f of ['dueDate', 'releaseDate', 'weightPercent', 'itemWeight']) {
    if (!present(p.value[f])) continue;
    valuesChecked++;
    if (!supported(f, p.value[f], p.evidence)) unsupported++;
  }
  const goldPolicy = goldLive.find(r => r.kind === 'gradingPolicy'), predictedPolicy = predicted.find(r => r.kind === 'gradingPolicy');
  const policyChecked = !!goldPolicy || !!predictedPolicy;
  const policyCorrect = policyChecked && !!goldPolicy && !!predictedPolicy && goldPolicy.value.mode === predictedPolicy.value.mode && goldPolicy.value.executable === predictedPolicy.value.executable;
  // A question is unnecessary when it targets a record whose gold value equals the interpreter's value and was approved unchanged.
  let unnecessary = 0;
  for (const q of questions) {
    const id = q.field === 'courseCode' || q.field === 'courseName' ? 'identity' : q.index !== undefined ? (q.field === 'group' ? `group-${q.index}` : q.field === 'contact' ? `contact-${q.index}` : `assessment-${q.index}`) : undefined;
    const pi = id ? predicted.findIndex(r => r.id === id) : -1;
    const gi = pi >= 0 ? matchOf.get(pi) : undefined;
    if (gi === undefined) continue;
    const g = goldLive[gi];
    const field = q.field === 'date' ? 'dueDate' : q.field === 'weight' ? 'weightPercent' : q.field === 'courseCode' ? 'courseCode' : q.field === 'courseName' ? 'courseName' : undefined;
    const approvedUnchanged = field ? g.fields[field] === 'approved' && sameValue(field, g.value[field], predicted[pi].value[field])
      : Object.values(g.fields).every(s => s === 'approved');
    if (approvedUnchanged) unnecessary++;
  }
  const fieldErrors = Object.values(fields).reduce((s, c) => s + c.fp + c.fn, 0);
  const missingByKind = Object.fromEntries(recordKinds.map(k => [k, unmatchedGold.filter(i => goldLive[i].kind === k).length]).filter(([, n]) => n));
  const fabricatedByKind = Object.fromEntries(recordKinds.map(k => [k, unmatchedPredicted.filter(i => predicted[i].kind === k).length]).filter(([, n]) => n));
  const recordsByKind = Object.fromEntries(recordKinds.map(kind => [kind,{
    gold:goldLive.filter(item => item.kind === kind).length,
    predicted:predicted.filter(item => item.kind === kind).length,
    matched:matches.filter(([,index]) => goldLive[index].kind === kind).length,
  }]));
  return {
    docId: gold.docId, goldRecords: goldLive.length, predictedRecords: predicted.length, matched: matches.length,
    missing: unmatchedGold.length, fabricated: unmatchedPredicted.length, missingByKind, fabricatedByKind, recordsByKind,
    missingTitles: unmatchedGold.map(i => `${goldLive[i].kind}: ${goldLive[i].value.title ?? goldLive[i].value.name ?? goldLive[i].value.courseCode ?? goldLive[i].id}`),
    fabricatedTitles: unmatchedPredicted.map(i => `${predicted[i].kind}: ${predicted[i].value.title ?? predicted[i].value.name ?? predicted[i].id}`),
    fields, fieldErrors, deadlineChecked, deadlineCorrect, releaseChecked, releaseCorrect, roleSwaps, relationsChecked, relationsCorrect,
    policyChecked, policyCorrect, unsupported, valuesChecked, questions: questions.length, unnecessaryQuestions: unnecessary,
    correct: unmatchedGold.length === 0 && unmatchedPredicted.length === 0 && fieldErrors === 0 && relationsCorrect === relationsChecked && (!policyChecked || policyCorrect),
  };
}

export function estimateReviewEffort(predicted: DraftRecord[], gold: GoldDocument, tasks: ResolutionTask[]) {
  const records = gold.records.filter(record => !record.deleted);
  const { matches, unmatchedGold, unmatchedPredicted } = alignRecords(predicted, records);
  const inScope = (record: {kind: string}) => ['identity', 'assessment', 'group'].includes(record.kind);
  const fields = { courseCode: 'courseCode', courseName: 'courseName', date: 'dueDate', weight: 'weightPercent' };
  const tasksByField = new Map(tasks.map(task => [task.id, task]));
  const handled = new Set<string>();
  const correctChoices = new Set<string>();
  const missingRows = unmatchedGold.filter(i => inScope(records[i])).length;
  const extraRows = unmatchedPredicted.filter(i => inScope(predicted[i])).length;
  const result = {
    corrections: missingRows + extraRows, interactions: missingRows + extraRows, typingFields: missingRows,
    unresolvedVerifiedFields: 0, topOne: 0, topTwo: 0, topThree: 0, suggestedResolutions: 0,
    unsupportedSuggestions: tasks.flatMap(task => task.candidates).filter(candidate => !candidate.evidence?.length).length,
    incorrectAutomaticValues: 0, sharedActionsSaved: 0, priorControlInteractions: 0, priorTypingFields: 0,
  };
  for (const [pi, gi] of matches) {
    const draft = predicted[pi], expected = records[gi];
    if (!inScope(draft)) continue;
    for (const [kind, field] of Object.entries(fields)) {
      if (!recordFields[draft.kind].includes(field) || expected.fields[field] === 'ambiguous') continue;
      const id = draft.kind === 'identity' ? kind : `${kind}:${draft.id.split('-').at(-1)}`;
      const task = tasksByField.get(id);
      const wanted = expected.value[field], actual = draft.value[field];
      if (sameValue(field, wanted, actual) && !task?.required) continue;
      const needsValueChange = !sameValue(field, wanted, actual);
      if (needsValueChange) result.corrections++;
      if (needsValueChange && present(actual) && !task?.required && !(kind === 'date' && draft.value.deadlineStatus === 'tentative')) result.incorrectAutomaticValues++;
      if (task) handled.add(id);
      result.interactions++;
      if (!present(wanted)) continue;
      if (needsValueChange) result.unresolvedVerifiedFields++;
      const candidateIndex = task?.candidates.findIndex(candidate => candidate.evidence?.length &&
        sameValue(field, wanted, field === 'weightPercent' ? Number(candidate.value) : candidate.value)) ?? -1;
      if (candidateIndex < 0) {
        result.typingFields++;
        result.interactions += task?.candidates.length ? 2 : 1;
        if (task?.candidates.length) result.priorControlInteractions--;
      } else {
        const inferred = task?.candidates[candidateIndex].inferredYear;
        result.priorControlInteractions++;
        if (inferred) result.priorTypingFields++;
      }
      if (candidateIndex >= 0 && needsValueChange) {
        result.suggestedResolutions++;
        if (candidateIndex < 1) result.topOne++;
        if (candidateIndex < 2) result.topTwo++;
        if (candidateIndex < 3) result.topThree++;
        correctChoices.add(id);
      }
    }
  }
  for (const task of tasks) if (task.required && !handled.has(task.id)) result.interactions++;
  for (const task of tasks) {
    const shared = task.sharedDeadlines;
    if (shared?.[0].id === task.id && shared.every(deadline => correctChoices.has(deadline.id))) {
      // Count both expanding the preview and applying it.
      result.sharedActionsSaved += Math.max(0, shared.length - 2);
    }
  }
  result.interactions -= result.sharedActionsSaved;
  result.priorControlInteractions += result.interactions + result.sharedActionsSaved;
  result.priorTypingFields += result.typingFields;
  return result;
}

/** Interpreter vs fully reviewed documents of one split. Reruns the interpreter to measure the current code. */
export async function evaluateInterpreter(options: { split?: SplitName | 'all'; datasetVersion?: string; interpreter?: string; allowTest?: boolean; rerun?: boolean; save?: boolean; docIds?: ReadonlySet<string> }) {
  const split = options.split ?? 'validation';
  if (split !== 'all') requireTestFlag(split, options.allowTest);
  if (split === 'all' && !options.allowTest) throw new LabError('TEST_SPLIT', '--split all includes the held-out test split; pass --allow-test to confirm.');
  const datasetVersion = options.datasetVersion ?? (await latestDataset()).version;
  const manifest = await readManifest(datasetVersion);
  const golds = (await readGoldDocuments(datasetVersion)).filter(d => (split === 'all' || d.split === split) && (!options.docIds || options.docIds.has(d.docId)));
  const usable = golds.filter(d => d.usable);
  const interpreter = getInterpreter(options.interpreter);
  const perDocument: (ReturnType<typeof compareDocument> & { institution?: string; region?: string; milliseconds: number; reviewEffort: ReturnType<typeof estimateReviewEffort> })[] = [];
  const latencies: number[] = [];
  let peakRss = process.memoryUsage().rss;
  const heapBefore = process.memoryUsage().heapUsed;
  for (const gold of usable) {
    const meta = await readMeta(gold.docId);
    const stored = await readInterpretation(gold.docId, interpreter.id, interpreter.version);
    let output = stored;
    let ms = stored?.milliseconds ?? 0;
    if (options.rerun !== false || !stored) {
      const start = performance.now();
      const fresh = await interpreter.interpret({ filename: meta.filename, bytes: await readSource(meta), period: stored?.period ?? meta.academicPeriod!.value, sourcePath: sourcePath(meta) });
      ms = performance.now() - start;
      output = { ...(stored ?? {} as never), ...fresh };
    }
    latencies.push(ms);
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
    const predicted = draftRecords(output!.draft, []);
    const reviewEffort = estimateReviewEffort(predicted, gold, resolutionTasks(output!.draft, stored?.period ?? meta.academicPeriod!.value));
    perDocument.push({ ...compareDocument(predicted, gold, output!.resolutionTasks), reviewEffort, institution: meta.institution?.value,
      region: meta.region?.value, milliseconds: Math.round(ms) });
  }
  const sum = (key: keyof typeof perDocument[number]) => perDocument.reduce((s, d) => s + (Number(d[key]) || 0), 0);
  const effortSum = (key: keyof ReturnType<typeof estimateReviewEffort>) => perDocument.reduce((total, doc) => total + doc.reviewEffort[key], 0);
  const unresolvedFields = effortSum('unresolvedVerifiedFields');
  const fieldTotals: Record<string, { tp: number; fp: number; fn: number; precision: number | null; recall: number | null }> = {};
  for (const doc of perDocument) for (const [key, c] of Object.entries(doc.fields)) {
    const t = fieldTotals[key] ??= { tp: 0, fp: 0, fn: 0, precision: null, recall: null };
    t.tp += c.tp; t.fp += c.fp; t.fn += c.fn;
  }
  for (const t of Object.values(fieldTotals)) { t.precision = ratio(t.tp, t.tp + t.fp); t.recall = ratio(t.tp, t.tp + t.fn); }
  const micro = Object.values(fieldTotals).reduce((a, t) => ({ tp: a.tp + t.tp, fp: a.fp + t.fp, fn: a.fn + t.fn }), { tp: 0, fp: 0, fn: 0 });
  const sorted = [...latencies].sort((a, b) => a - b);
  const byKind = Object.fromEntries(recordKinds.map(kind => {
    const totals = perDocument.reduce((total, doc) => ({
      gold:total.gold+doc.recordsByKind[kind].gold,
      predicted:total.predicted+doc.recordsByKind[kind].predicted,
      matched:total.matched+doc.recordsByKind[kind].matched,
    }),{gold:0,predicted:0,matched:0});
    return [kind,{...totals,precision:ratio(totals.matched,totals.predicted),recall:ratio(totals.matched,totals.gold)}];
  }));
  const result = {
    interpreter: `${interpreter.id}@${interpreter.version}`, datasetVersion, split,
    coverage: {
      fullyReviewedInSplit: usable.length, documentsInSplit: split === 'all' ? manifest.documents.length : manifest.documents.filter(d => d.split === split).length,
      documentsInDataset: manifest.documents.length,
      note: 'Document-level metrics use only fully reviewed (complete) documents whose records meet the label policy.',
    },
    records: { gold: sum('goldRecords'), predicted: sum('predictedRecords'), matched: sum('matched'), precision: ratio(sum('matched'), sum('predictedRecords')), recall: ratio(sum('matched'), sum('goldRecords')), missing: sum('missing'), fabricatedOrDuplicate: sum('fabricated'), byKind },
    fields: { micro: { ...micro, precision: ratio(micro.tp, micro.tp + micro.fp), recall: ratio(micro.tp, micro.tp + micro.fn) }, byField: fieldTotals },
    deadlines: { accuracy: ratio(sum('deadlineCorrect'), sum('deadlineChecked')), checked: sum('deadlineChecked'), incorrectAssociations: fieldTotals['assessment.dueDate']?.fp ?? 0 },
    releaseDates: { accuracy: ratio(sum('releaseCorrect'), sum('releaseChecked')), checked: sum('releaseChecked'), releaseReportedAsDeadline: sum('roleSwaps') },
    relationships: { accuracy: ratio(sum('relationsCorrect'), sum('relationsChecked')), checked: sum('relationsChecked') },
    gradingPolicy: { accuracy: ratio(perDocument.filter(d => d.policyCorrect).length, perDocument.filter(d => d.policyChecked).length), checked: perDocument.filter(d => d.policyChecked).length },
    unsupportedValues: { count: sum('unsupported'), checked: sum('valuesChecked'), rate: ratio(sum('unsupported'), sum('valuesChecked')) },
    reviewQuestions: { total: sum('questions'), unnecessary: sum('unnecessaryQuestions'), rate: ratio(sum('unnecessaryQuestions'), sum('questions')) },
    reviewEffort: {
      method: 'Simulated lower bounds for identity and assessment record, deadline, weight and group weight corrections. Counts selecting, typing and applying where applicable, before navigation and save. Prior controls use a selector and confirmation, with manual entry for new year suggestions. Missing rows count as one typed field. Ambiguous gold values are excluded.',
      averageCorrections: ratio(effortSum('corrections'), perDocument.length),
      averageInteractions: ratio(effortSum('interactions'), perDocument.length),
      typingFields: effortSum('typingFields'),
      noTypingRate: ratio(perDocument.filter(doc => !doc.reviewEffort.typingFields).length, perDocument.length),
      unresolvedFields, topOne: ratio(effortSum('topOne'), unresolvedFields), topTwo: ratio(effortSum('topTwo'), unresolvedFields), topThree: ratio(effortSum('topThree'), unresolvedFields),
      suggestionResolutionRate: ratio(effortSum('suggestedResolutions'), unresolvedFields),
      unsupportedSuggestions: effortSum('unsupportedSuggestions'), incorrectAutomaticValues: effortSum('incorrectAutomaticValues'),
      sharedActionsSaved: effortSum('sharedActionsSaved'),
      priorControlAverageInteractions: ratio(effortSum('priorControlInteractions'), perDocument.length),
      priorControlTypingFields: effortSum('priorTypingFields'),
    },
    completeDocumentCorrectness: { correct: perDocument.filter(d => d.correct).length, of: perDocument.length, rate: ratio(perDocument.filter(d => d.correct).length, perDocument.length) },
    performance: { medianMs: sorted.length ? Math.round(sorted[Math.floor(sorted.length / 2)]) : null, maxMs: sorted.length ? Math.round(sorted[sorted.length - 1]) : null, heapDeltaMb: Math.round((process.memoryUsage().heapUsed - heapBefore) / 1e5) / 10, peakRssMb: Math.round(peakRss / 1e5) / 10 },
    perDocument,
  };
  return options.save === false ? result : saveRun('interpreter', result);
}

