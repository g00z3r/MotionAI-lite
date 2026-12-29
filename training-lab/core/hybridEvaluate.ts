// Lab-only hybrid end-to-end extraction evaluator (never touches production importer).
// Applies trained Lab models with calibrated confidence thresholds (selective abstention)
// on top of the deterministic SyllabusDraft and evaluates against fully reviewed gold
// documents using the exact same compareDocument() metrics as evaluateInterpreter().
import { latestDataset, readGoldDocuments } from './dataset';
import { compareDocument, estimateReviewEffort, saveRun } from './evaluate';
import { loadDocument } from './examples';
import { readSource, sourcePath } from './corpus';
import { motionDeterministic } from './interpreters';
import { predict, type ModelArtifact } from './learn/predict';
import { ratio } from './metrics';
import { draftRecords, type DraftRecord } from './records';
import { championOf, listModels } from './registry';
import { recordKinds, type SplitName, type TaskName } from './schemas';
import { semanticCandidates } from './semanticCandidates';
import { LabError } from './storage';
import { dateMentions, mentionInput } from './tasks/dateRole';
import { semanticInput } from './tasks/semantic';
import { loadModel } from './train';
import { academicTitleKey } from '../../shared/syllabusReview';
import { resolutionTasks } from '../../shared/syllabusResolution';
import { rankDateSuggestions } from '../../server/features/academic/syllabusHybridSuggestions';

export interface HybridThresholds {
  assessmentReject: number;
  teachingReject: number;
  teachingReclassify: number;
  dateDeadline: number;
  dateRelease: number;
  reconciliationMerge: number;
  completenessSuppress: number;
}

export const defaultHybridThresholds: HybridThresholds = {
  assessmentReject: 0.62,
  teachingReject: 0.58,
  teachingReclassify: 0.72,
  dateDeadline: 0.60,
  dateRelease: 0.68,
  reconciliationMerge: 0.70,
  completenessSuppress: 0.60,
};

async function loadBestModel(task: TaskName, explicit?: Record<string, string>): Promise<ModelArtifact | undefined> {
  const requested = explicit?.[task];
  if (requested) return loadModel(task, requested);
  const version = (await championOf(task))
    ?? (await listModels(task)).models.filter(m => !m.stale).sort((a, b) => (b.validationMacroF1 ?? -1) - (a.validationMacroF1 ?? -1))[0]?.version;
  return version ? loadModel(task, version).catch(() => undefined) : undefined;
}

const teachTypeToActivityKind: Record<string, string> = {
  lecture: 'lecture',
  tutorial: 'tutorial',
  lab: 'lab',
  seminar: 'seminar',
  workshop: 'workshop',
  'office-hours': 'officeHours',
  'help-session': 'officeHours',
};

function normTokens(text: string): string[] {
  return academicTitleKey(text).split(/\s+/).filter(w => w.length >= 3);
}

function titleOverlap(a: string, b: string): number {
  const ta = normTokens(a), tb = normTokens(b);
  if (!ta.length || !tb.length) return 0;
  const sa = new Set(ta), sb = new Set(tb);
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter++;
  return inter / Math.min(sa.size, sb.size);
}

function summarizeDocs(perDocument: ReturnType<typeof compareDocument>[]) {
  const sum = (key: keyof ReturnType<typeof compareDocument>) => perDocument.reduce((s, d) => s + (Number(d[key]) || 0), 0);
  const fieldTotals: Record<string, { tp: number; fp: number; fn: number }> = {};
  for (const doc of perDocument) {
    for (const [key, c] of Object.entries(doc.fields)) {
      const t = fieldTotals[key] ??= { tp: 0, fp: 0, fn: 0 };
      t.tp += c.tp; t.fp += c.fp; t.fn += c.fn;
    }
  }
  const micro = Object.values(fieldTotals).reduce((a, t) => ({ tp: a.tp + t.tp, fp: a.fp + t.fp, fn: a.fn + t.fn }), { tp: 0, fp: 0, fn: 0 });
  const byKind = Object.fromEntries(recordKinds.map(kind => {
    const totals = perDocument.reduce((total, doc) => ({
      gold: total.gold + doc.recordsByKind[kind].gold,
      predicted: total.predicted + doc.recordsByKind[kind].predicted,
      matched: total.matched + doc.recordsByKind[kind].matched,
    }), { gold: 0, predicted: 0, matched: 0 });
    return [kind, { ...totals, precision: ratio(totals.matched, totals.predicted), recall: ratio(totals.matched, totals.gold) }];
  }));
  const matched = sum('matched'), pred = sum('predictedRecords'), gold = sum('goldRecords');
  const recP = ratio(matched, pred) ?? 0;
  const recR = ratio(matched, gold) ?? 0;
  const recF1 = recP + recR > 0 ? Math.round((2 * recP * recR / (recP + recR)) * 10000) / 10000 : 0;
  return {
    records: {
      gold, predicted: pred, matched,
      precision: recP, recall: recR, f1: recF1,
      missing: sum('missing'), fabricatedOrDuplicate: sum('fabricated'),
      byKind,
    },
    fieldsMicro: { ...micro, precision: ratio(micro.tp, micro.tp + micro.fp), recall: ratio(micro.tp, micro.tp + micro.fn) },
    deadlines: {
      accuracy: ratio(sum('deadlineCorrect'), sum('deadlineChecked')), correct: sum('deadlineCorrect'), checked: sum('deadlineChecked'),
      incorrectAssociations: fieldTotals['assessment.dueDate']?.fp ?? 0,
    },
    weights: fieldTotals['assessment.weightPercent'] ?? {tp: 0, fp: 0, fn: 0},
    releaseDates: { accuracy: ratio(sum('releaseCorrect'), sum('releaseChecked')), checked: sum('releaseChecked'), roleSwaps: sum('roleSwaps') },
    gradingPolicy: { accuracy: ratio(perDocument.filter(d => d.policyCorrect).length, perDocument.filter(d => d.policyChecked).length), checked: perDocument.filter(d => d.policyChecked).length },
    manualCorrectionBurden: sum('missing') + sum('fabricated') + sum('fieldErrors'),
    completeDocuments: { correct: perDocument.filter(d => d.correct).length, of: perDocument.length },
  };
}

/**
 * Evaluate Deterministic Baseline vs Hybrid (Deterministic + Trained Lab Models)
 * on all fully reviewed gold documents in a split.
 */
export async function evaluateHybridEndToEnd(options: {
  datasetVersion?: string;
  split?: SplitName;
  allowTest?: boolean;
  models?: Partial<Record<TaskName, string>>;
  thresholds?: Partial<HybridThresholds>;
  rerun?: boolean;
  save?: boolean;
} = {}) {
  const split = options.split ?? 'validation';
  if (split === 'test' && !options.allowTest) throw new LabError('TEST_SPLIT', 'Test split is locked.');
  const datasetVersion = options.datasetVersion ?? (await latestDataset()).version;
  const thresholds: HybridThresholds = { ...defaultHybridThresholds, ...options.thresholds };

  const models: Partial<Record<TaskName, ModelArtifact>> = {
    'assessment-type': await loadBestModel('assessment-type', options.models),
    'teaching-type': await loadBestModel('teaching-type', options.models),
    'date-role': await loadBestModel('date-role', options.models),
    reconciliation: await loadBestModel('reconciliation', options.models),
    completeness: await loadBestModel('completeness', options.models),
  };

  const golds = (await readGoldDocuments(datasetVersion)).filter(d => d.split === split && d.usable);
  const baseDocs: ReturnType<typeof compareDocument>[] = [];
  const hybridDocs: ReturnType<typeof compareDocument>[] = [];
  const baseEffortDocs: ReturnType<typeof estimateReviewEffort>[] = [];
  const suggestionEffortDocs: ReturnType<typeof estimateReviewEffort>[] = [];
  const actions = {
    assessmentsRejected: 0,
    activitiesRejected: 0,
    activitiesReclassified: 0,
    deadlinesRecovered: 0,
    deadlineSuggestionsAdded: 0,
    releaseSwapsFixed: 0,
    duplicatesMerged: 0,
    auditPromptsTotal: 0,
    auditPromptsSuppressed: 0,
  };

  for (const gold of golds) {
    const doc = await loadDocument(gold.docId);
    if (!doc.layout || !doc.period) continue;
    const preview = options.rerun === false ? doc.interpretation : await motionDeterministic.interpret({
      filename: doc.meta.filename, bytes: await readSource(doc.meta), period: doc.period, sourcePath: sourcePath(doc.meta),
    });
    if (!preview) continue;
    const draft = preview.draft;
    const layout = doc.layout;
    const baseRecords = draftRecords(draft, layout.rows);
    baseDocs.push(compareDocument(baseRecords, gold, preview.resolutionTasks));
    baseEffortDocs.push(estimateReviewEffort(baseRecords, gold, resolutionTasks(draft, doc.period)));

    // Build suggestion-only draft clone (never auto-accepts uncertain dates; surfaces ranked source-backed choices)
    const suggestionDraft = JSON.parse(JSON.stringify(draft)) as typeof draft;
    if (models['date-role']) {
      const rankedMap = rankDateSuggestions(suggestionDraft, layout, doc.period, suggestionDraft.details?.term ?? doc.meta.term?.value, models['date-role']);
      for (const [idx, ranked] of rankedMap.entries()) {
        if (!suggestionDraft.assessments[idx]) continue;
        suggestionDraft.assessments[idx].dateSuggestions = ranked.map(s => ({
          value: s.value,
          evidence: s.evidence,
          ...(s.inferredYear ? { inferredYear: true as const } : {}),
          score: s.score,
        }));
        actions.deadlineSuggestionsAdded++;
      }
    }
    if (models['assessment-type']) {
      const dropSuggestionIdx = new Set<number>();
      const semCands = semanticCandidates(suggestionDraft, layout);
      const semById = new Map(semCands.map(c => [c.id, c]));
      for (const r of draftRecords(suggestionDraft, layout.rows)) {
        if (r.kind !== 'assessment') continue;
        const idx = Number(r.id.split('-').at(-1));
        const a = suggestionDraft.assessments[idx];
        if (!a || a.weightPercent != null || a.dueDate != null || a.aggregate || a.parentTitle) continue;
        const cand = semById.get(r.id);
        if (!cand) continue;
        const inp = semanticInput({ id: cand.id, candidate: cand.observation, original: cand.observation, originalSource: [], reviewed: undefined, proposals: [], verification: 'proposed', verifiedActors: [] }, layout, suggestionDraft);
        if (!inp) continue;
        const pred = predict(models['assessment-type'], inp);
        if (pred.label === 'reject' && pred.confidence >= 0.85) dropSuggestionIdx.add(idx);
      }
      if (dropSuggestionIdx.size) suggestionDraft.assessments = suggestionDraft.assessments.filter((_, i) => !dropSuggestionIdx.has(i));
    }
    suggestionEffortDocs.push(estimateReviewEffort(draftRecords(suggestionDraft, layout.rows), gold, resolutionTasks(suggestionDraft, doc.period)));

    // Deep-clone predicted records for hybrid refinement
    let records: DraftRecord[] = JSON.parse(JSON.stringify(baseRecords));
    const candidates = semanticCandidates(draft, layout);
    const candById = new Map(candidates.map(c => [c.id, c]));

    // 1. Assessment-type filtering (reject hallucinated policy prose / headers)
    if (models['assessment-type']) {
      const dropIds = new Set<string>();
      for (const r of records) {
        if (r.kind !== 'assessment') continue;
        const cand = candById.get(r.id);
        if (!cand) continue;
        const inp = semanticInput({ id: cand.id, candidate: cand.observation, original: cand.observation, originalSource: [], reviewed: undefined, proposals: [], verification: 'proposed', verifiedActors: [] }, layout, draft);
        if (!inp) continue;
        const pred = predict(models['assessment-type'], inp);
        if (pred.label === 'reject' && pred.confidence >= thresholds.assessmentReject) {
          dropIds.add(r.id);
          actions.assessmentsRejected++;
        }
      }
      records = records.filter(r => !dropIds.has(r.id));
    }

    // 2. Teaching-type filtering & kind refinement
    if (models['teaching-type']) {
      const dropIds = new Set<string>();
      for (const r of records) {
        if (r.kind !== 'activity') continue;
        const cand = candById.get(r.id);
        if (!cand) continue;
        const inp = semanticInput({ id: cand.id, candidate: cand.observation, original: cand.observation, originalSource: [], reviewed: undefined, proposals: [], verification: 'proposed', verifiedActors: [] }, layout, draft);
        if (!inp) continue;
        const pred = predict(models['teaching-type'], inp);
        if (pred.label === 'reject' && pred.confidence >= thresholds.teachingReject) {
          dropIds.add(r.id);
          actions.activitiesRejected++;
        } else if (pred.label !== 'reject' && pred.confidence >= thresholds.teachingReclassify) {
          const mapped = teachTypeToActivityKind[pred.label];
          if (mapped && r.value.kind !== mapped) {
            r.value.kind = mapped;
            actions.activitiesReclassified++;
          }
        }
      }
      records = records.filter(r => !dropIds.has(r.id));
    }

    // 3. Date-role deadline recovery & release-swap guard
    if (models['date-role']) {
      const term = draft.details?.term ?? doc.meta.term?.value;
      const mentions = dateMentions(layout, doc.period, term);
      const scored = mentions.map(m => ({ m, pred: predict(models['date-role']!, mentionInput(m)) }));

      // Guard against release dates wrongly stored as dueDate
      for (const r of records) {
        if (r.kind !== 'assessment' || !r.value.dueDate) continue;
        const evRows = new Set(r.evidence.map(e => e.rowIndex).filter((x): x is number => x !== undefined));
        const matchingRelease = scored.find(s =>
          s.m.date === r.value.dueDate && evRows.has(s.m.rowIndex)
          && s.pred.label === 'release' && s.pred.confidence >= thresholds.dateRelease,
        );
        if (matchingRelease) {
          r.value.releaseDate = r.value.dueDate;
          r.value.dueDate = null;
          actions.releaseSwapsFixed++;
        }
      }

      // Recover missing dueDates using row-scoped ranked association (eliminates prior-row spillover & conflicting overwrite)
      const rankedForAuto = rankDateSuggestions(draft, layout, doc.period, term, models['date-role']!, {
        minProbGeneral: thresholds.dateDeadline,
        minProbSameRowExact: thresholds.dateDeadline,
      });
      for (const r of records) {
        if (r.kind !== 'assessment' || r.value.dueDate || r.value.deadlineStatus === 'conflicting' || r.value.deadlineStatus === 'unannounced') continue;
        const idx = Number(r.id.split('-').at(-1));
        const top = Number.isInteger(idx) ? rankedForAuto.get(idx)?.[0] : undefined;
        if (top && top.pDeadline >= thresholds.dateDeadline) {
          r.value.dueDate = top.value;
          if (!r.value.deadlineStatus || r.value.deadlineStatus === 'unknown') r.value.deadlineStatus = 'stated';
          actions.deadlinesRecovered++;
        }
      }
    }

    // 4. Duplicate assessment reconciliation (merge repeated assessment records using reconciliation model)
    if (models.reconciliation) {
      const assessments = records.filter(r => r.kind === 'assessment');
      const mergedAway = new Set<string>();
      for (let i = 0; i < assessments.length; i++) {
        if (mergedAway.has(assessments[i].id)) continue;
        for (let j = i + 1; j < assessments.length; j++) {
          if (mergedAway.has(assessments[j].id)) continue;
          const a = assessments[i], b = assessments[j];
          const ta = String(a.value.title ?? ''), tb = String(b.value.title ?? '');
          const ov = titleOverlap(ta, tb);
          const sameWeight = a.value.weightPercent != null && b.value.weightPercent != null && a.value.weightPercent === b.value.weightPercent;
          const sameDate = a.value.dueDate != null && b.value.dueDate != null && a.value.dueDate === b.value.dueDate;
          const diffWeight = a.value.weightPercent != null && b.value.weightPercent != null && a.value.weightPercent !== b.value.weightPercent;
          const diffDate = a.value.dueDate != null && b.value.dueDate != null && a.value.dueDate !== b.value.dueDate;
          if (diffWeight || diffDate) continue;
          if (ov < 0.65 && !(sameWeight && ov >= 0.45) && !(sameDate && ov >= 0.45)) continue;
          const row0 = a.evidence[0]?.rowIndex, row1 = b.evidence[0]?.rowIndex;
          if (row0 === undefined || row1 === undefined) continue;
          const pairCand = {
            id: `pair-${a.id}-${b.id}`,
            candidate: {
              fact: { kind: 'relation' as const, type: 'same-record' as const, from: a.id, to: b.id },
              state: 'derived' as const,
              evidence: [{ row: row0 }, { row: row1 }],
            },
            original: null,
            originalSource: [],
            reviewed: undefined,
            proposals: [],
            verification: 'proposed' as const,
            verifiedActors: [],
          };
          const inp = semanticInput(pairCand, layout, draft);
          if (!inp) continue;
          const pred = predict(models.reconciliation, inp);
          if (pred.label === 'same-record' && pred.confidence >= thresholds.reconciliationMerge) {
            // Merge non-null fields from b into a and drop b
            if (a.value.weightPercent == null && b.value.weightPercent != null) a.value.weightPercent = b.value.weightPercent;
            if (a.value.dueDate == null && b.value.dueDate != null) {
              a.value.dueDate = b.value.dueDate;
              a.value.deadlineStatus = b.value.deadlineStatus;
            }
            if (a.value.releaseDate == null && b.value.releaseDate != null) a.value.releaseDate = b.value.releaseDate;
            mergedAway.add(b.id);
            actions.duplicatesMerged++;
          }
        }
      }
      records = records.filter(r => !mergedAway.has(r.id));
    }

    // 5. Audit prompt noise suppression (completeness model)
    if (models.completeness) {
      for (const cand of candidates) {
        if (cand.observation.fact.kind !== 'audit') continue;
        actions.auditPromptsTotal++;
        const inp = semanticInput({ id: cand.id, candidate: cand.observation, original: cand.observation, originalSource: [], reviewed: undefined, proposals: [], verification: 'proposed', verifiedActors: [] }, layout, draft);
        if (!inp) continue;
        const pred = predict(models.completeness, inp);
        if ((pred.label === 'false-alarm' || pred.label === 'resolved') && pred.confidence >= thresholds.completenessSuppress) {
          actions.auditPromptsSuppressed++;
        }
      }
    }

    hybridDocs.push(compareDocument(records, gold, preview.resolutionTasks));
  }

  const summarizeEffort = (list: ReturnType<typeof estimateReviewEffort>[]) => {
    const esum = (k: keyof ReturnType<typeof estimateReviewEffort>) => list.reduce((s, d) => s + d[k], 0);
    const unresolved = esum('unresolvedVerifiedFields');
    return {
      averageCorrections: ratio(esum('corrections'), list.length),
      averageInteractions: ratio(esum('interactions'), list.length),
      typingFields: esum('typingFields'),
      noTypingRate: ratio(list.filter(d => !d.typingFields).length, list.length),
      unresolvedFields: unresolved,
      topOne: ratio(esum('topOne'), unresolved),
      topTwo: ratio(esum('topTwo'), unresolved),
      topThree: ratio(esum('topThree'), unresolved),
      suggestionResolutionRate: ratio(esum('suggestedResolutions'), unresolved),
      unsupportedSuggestions: esum('unsupportedSuggestions'),
      incorrectAutomaticValues: esum('incorrectAutomaticValues'),
    };
  };
  const baseline = summarizeDocs(baseDocs);
  const hybrid = summarizeDocs(hybridDocs);
  const result = {
    datasetVersion,
    split,
    documentsEvaluated: baseDocs.length,
    modelsUsed: Object.fromEntries(Object.entries(models).map(([k, v]) => [k, v?.modelVersion ?? null])),
    thresholds,
    actions,
    baseline,
    hybrid,
    reviewEffortComparison: {
      baseline: summarizeEffort(baseEffortDocs),
      hybridSuggestions: summarizeEffort(suggestionEffortDocs),
    },
    deltas: {
      recordPrecision: Math.round((hybrid.records.precision - baseline.records.precision) * 10000) / 10000,
      recordRecall: Math.round((hybrid.records.recall - baseline.records.recall) * 10000) / 10000,
      recordF1: Math.round((hybrid.records.f1 - baseline.records.f1) * 10000) / 10000,
      fabricatedOrDuplicateDelta: hybrid.records.fabricatedOrDuplicate - baseline.records.fabricatedOrDuplicate,
      deadlineAccuracyDelta: hybrid.deadlines.accuracy != null && baseline.deadlines.accuracy != null
        ? Math.round((hybrid.deadlines.accuracy - baseline.deadlines.accuracy) * 10000) / 10000 : null,
      manualCorrectionBurdenDelta: hybrid.manualCorrectionBurden - baseline.manualCorrectionBurden,
      auditPromptReductionRate: ratio(actions.auditPromptsSuppressed, actions.auditPromptsTotal),
    },
    perDocument: baseDocs.map((b, i) => ({
      docId: b.docId,
      base: { matched: b.matched, missing: b.missing, fabricated: b.fabricated, fieldErrors: b.fieldErrors, deadlines: `${b.deadlineCorrect}/${b.deadlineChecked}` },
      hybrid: { matched: hybridDocs[i].matched, missing: hybridDocs[i].missing, fabricated: hybridDocs[i].fabricated, fieldErrors: hybridDocs[i].fieldErrors, deadlines: `${hybridDocs[i].deadlineCorrect}/${hybridDocs[i].deadlineChecked}` },
    })),
    preview: options.rerun === false ? 'cached' : `${motionDeterministic.id}@${motionDeterministic.version}`,
    limitations: 'The Lab hybrid scores draft-record refinements. Audit cue suppression does not modify application review prompts.',
  };
  return options.save === false ? result : saveRun('hybrid-end-to-end', result);
}
