// AI-native active learning queue and atomic batch-verified review engine.
// Selects the highest-value unreviewed items across train/validation (strictly
// excluding locked test split, cross-split leaks, and redundant clones) and
// returns compact source-evidence packets so agents never read full PDFs.
import { listDocIds, readMeta } from './corpus';
import { getDedupeReport } from './dedupe';
import { latestDataset, readManifest } from './dataset';
import { loadDocument, mentionViews, sectionViews } from './examples';
import { FEATURE_SPEC, predict } from './learn/predict';
import { championOf, listModels } from './registry';
import { applyPatch, type ReviewMode } from './review';
import { opSchema, type Actor, type ReviewOp, type SplitName, type TaskName } from './schemas';
import { reviewContext, semanticCandidates } from './semanticCandidates';
import { semanticItems } from './semanticReview';
import { checkSplits, readSplits } from './splits';
import { LabError } from './storage';
import { semanticInput, taskLabels } from './tasks/semantic';
import { mentionInput } from './tasks/dateRole';
import { sectionInput } from './tasks/sectionKind';
import { loadModel } from './train';

export interface ActiveQueueItem {
  docId: string;
  split: 'train' | 'validation';
  institution: string;
  courseCode?: string;
  filename: string;
  task: TaskName;
  itemId: string;
  baseline: string;
  modelPrediction?: { label: string; confidence: number; runnerUp?: { label: string; confidence: number } };
  score: number;
  reasons: string[];
  anchor: {
    rowIndex?: number;
    page?: number;
    heading?: string;
    cellRole?: string;
    date?: string;
    text: string;
    candidateFact?: unknown;
  };
  contextRows: { row: number; page: number; heading?: string; text: string }[];
  existingRecords?: { id: string; kind: string; title?: string; dueDate?: unknown; releaseDate?: unknown; weightPercent?: unknown }[];
}

export interface FocusOptions {
  task: TaskName;
  split?: 'train' | 'validation' | 'both';
  limit?: number;
  maxPerDoc?: number;
  targetClasses?: string[];
  modelVersion?: string;
  institution?: string;
  onlyDisagreements?: boolean;
}

function shannonEntropy(probs: Record<string, number>): number {
  let h = 0;
  for (const p of Object.values(probs)) {
    if (p > 1e-12) h -= p * Math.log2(p);
  }
  const maxH = Math.log2(Math.max(2, Object.keys(probs).length));
  return maxH > 0 ? h / maxH : 0;
}

function topTwo(probs: Record<string, number>) {
  const sorted = Object.entries(probs).sort((a, b) => b[1] - a[1]);
  return {
    best: sorted[0] ? { label: sorted[0][0], confidence: Math.round(sorted[0][1] * 1000) / 1000 } : undefined,
    runnerUp: sorted[1] ? { label: sorted[1][0], confidence: Math.round(sorted[1][1] * 1000) / 1000 } : undefined,
    margin: sorted.length >= 2 ? sorted[0][1] - sorted[1][1] : 1,
  };
}

// Domain-general lexical heuristics purely for prioritizing high-learning-value items to inspect (NEVER for auto-labeling!).
const highValueDateCue = /\b(?:open(?:s|ed|ing)?|available|posted|released?|distributed|assigned|opt[- ]?out|withdraw(?:al)?|drop date|effective|revised|version|exam period|leading to|through|until|senate|policy|make[- ]?up|classes? begin|last day|reading week|recess|holiday|no class)\b/i;
const hardAssessmentCue = /\b(?:bonus|minimum|at least|must (?:pass|achieve|obtain|complete)|exam period|travel|equivalent|lab|tutorial|journal|reflection|discussion|attendance|participation|proposal|practical|pre[- ]?lab|report|term paper|essay|seminar|workshop)\b/i;
const hardAuditCue = /\b(?:reading week|recess|no (?:class|lecture|lab|tutorial)|cancel|worth|%|minimum|pass|drop|best \d+ of|redistribut|scheme|option [ab]|bonus)\b/i;

/**
 * Active learning queue: ranks unreviewed items by uncertainty, model/baseline
 * disagreement, underrepresented-class cues, and critical-error risk.
 * Strictly excludes the locked test split, cross-split leaks, and redundant clones.
 */
export async function activeFocusQueue(options: FocusOptions): Promise<{
  task: TaskName;
  split: string;
  modelUsed: string | null;
  scarcityByClass: Record<string, number>;
  scannedDocs: number;
  totalCandidates: number;
  items: ActiveQueueItem[];
}> {
  const splitFilter = options.split ?? 'both';
  const limit = options.limit ?? 30;
  const maxPerDoc = options.maxPerDoc ?? 4;

  // Load splits, leak exclusions, and canonical dedupe map so we NEVER spend review effort on leaked or redundant docs.
  const splits = await readSplits();
  const leakCheck = await checkSplits();
  const excluded = new Set(leakCheck.excluded);
  const dedupe = await getDedupeReport();
  const redundant = new Set(dedupe.redundantDocIds);

  // Load latest dataset counts to automatically identify underrepresented classes!
  const latest = await latestDataset().catch(() => undefined);
  const manifest = latest ? await readManifest(latest.version).catch(() => undefined) : undefined;
  const currentCounts: Record<string, number> = {};
  if (manifest?.counts[options.task]) {
    const bucket = splitFilter === 'validation' ? manifest.counts[options.task].validation
      : splitFilter === 'train' ? manifest.counts[options.task].train
      : Object.fromEntries(
        [...new Set([
          ...Object.keys(manifest.counts[options.task].train ?? {}),
          ...Object.keys(manifest.counts[options.task].validation ?? {}),
        ])].map(k => [k, (manifest.counts[options.task].train?.[k] ?? 0) + (manifest.counts[options.task].validation?.[k] ?? 0)]),
      );
    Object.assign(currentCounts, bucket);
  }

  // Load model for uncertainty / disagreement sampling if available (champion, explicit version, or latest trained non-stale model).
  const modelVersion = options.modelVersion ?? await championOf(options.task);
  let artifact = modelVersion ? await loadModel(options.task, modelVersion).catch(() => undefined) : undefined;
  if (artifact?.featureSpec !== FEATURE_SPEC[options.task]) {
    const listed = (await listModels(options.task)).models.filter(m => !m.stale);
    artifact = listed[0] ? await loadModel(options.task, listed[0].version).catch(() => undefined) : undefined;
  }
  const disagreementsOnly = options.onlyDisagreements && !!artifact;

  const targetSet = new Set(options.targetClasses ?? []);
  const allCandidates: ActiveQueueItem[] = [];
  let scannedDocs = 0;

  for (const docId of await listDocIds()) {
    if (excluded.has(docId) || redundant.has(docId)) continue;
    const g = splits.docGroup[docId];
    if (!g) continue;
    const docSplit = splits.groups[g].split;
    if (docSplit === 'test') continue; // NEVER inspect locked test split!
    if (splitFilter !== 'both' && docSplit !== splitFilter) continue;

    const meta = await readMeta(docId).catch(() => undefined);
    if (!meta?.characteristics?.hasText) continue;
    const institution = meta.institution?.value ?? 'unknown';
    if (options.institution && institution.toLowerCase() !== options.institution.toLowerCase()) continue;

    const doc = await loadDocument(docId);
    if (!doc.layout || !doc.annotation || !doc.interpretation) continue;
    scannedDocs++;

    const layout = doc.layout;
    const contextSlice = (rowIndex: number, radius = 2) => {
      const start = Math.max(0, rowIndex - radius);
      const end = Math.min(layout.rows.length - 1, rowIndex + radius);
      const rows: { row: number; page: number; heading?: string; text: string }[] = [];
      for (let r = start; r <= end; r++) {
        if (layout.rows[r].furniture) continue;
        rows.push({ row: r, page: layout.rows[r].page, heading: layout.rows[r].heading, text: layout.rows[r].text.slice(0, 320) });
      }
      return rows;
    };

    const scoreModel = (input: unknown, baseline: string) => {
      if (!artifact) return { pred: undefined, bonus: 0, reasons: [] as string[] };
      try {
        const res = predict(artifact, input);
        const t2 = topTwo(res.probabilities);
        const entropy = shannonEntropy(res.probabilities);
        const reasons: string[] = [];
        let bonus = entropy * 1.2 + (1 - t2.margin) * 0.8;
        if (entropy > 0.55) reasons.push(`high uncertainty (H=${entropy.toFixed(2)})`);
        if (t2.margin < 0.25 && t2.runnerUp) reasons.push(`close margin (${res.label} vs ${t2.runnerUp.label})`);
        if (res.label !== baseline) {
          bonus += 1.0;
          reasons.push(`model(${res.label}) != baseline(${baseline})`);
        }
        return {
          pred: { label: res.label, confidence: Math.round(res.confidence * 1000) / 1000, runnerUp: t2.runnerUp },
          bonus,
          reasons,
        };
      } catch {
        return { pred: undefined, bonus: 0, reasons: [] as string[] };
      }
    };

    if (options.task === 'date-role') {
      const mentions = mentionViews(doc);
      for (const m of mentions) {
        if (m.gold) continue;
        const input = mentionInput(m);
        const { pred, bonus, reasons } = scoreModel(input, m.baseline);
        if (disagreementsOnly && (!pred || pred.label === m.baseline)) continue;
        let score = bonus;
        const baseCount = currentCounts[m.baseline] ?? 0;
        if (baseCount < 25) { score += 0.6; reasons.push(`scarce baseline class ${m.baseline} (${baseCount})`); }
        if (pred && (currentCounts[pred.label] ?? 0) < 25) { score += 0.8; reasons.push(`scarce predicted class ${pred.label}`); }
        if (highValueDateCue.test(m.text) || highValueDateCue.test(m.previous)) {
          score += 0.9;
          reasons.push('high-value date cue (release/opt-out/policy/window)');
        }
        if (m.datesInRow >= 2) { score += 0.35; reasons.push(`multi-date row (${m.datesInRow})`); }
        if ((m.outsideDays ?? 0) > 30) { score += 0.4; reasons.push(`outside period (${m.outsideDays}d)`); }
        if (targetSet.size) {
          const matchesTarget = targetSet.has(m.baseline) || (pred && targetSet.has(pred.label))
            || (targetSet.has('release') && /\b(?:open|available|posted|release|distributed|assigned)\b/i.test(`${m.text} ${m.previous}`))
            || (targetSet.has('other') && /\b(?:opt[- ]?out|withdraw|effective|revised|version|senate|leading to|policy|refund|fee|holiday|survivors|http)/i.test(`${m.text} ${m.previous}`));
          if (!matchesTarget) continue;
          score += 0.8;
        }
        allCandidates.push({
          docId, split: docSplit, institution, courseCode: meta.courseCode?.value, filename: meta.filename,
          task: 'date-role', itemId: m.id, baseline: m.baseline, modelPrediction: pred,
          score: Math.round(score * 1000) / 1000, reasons,
          anchor: { rowIndex: m.rowIndex, page: m.page, heading: m.heading, cellRole: m.cellRole, date: m.date, text: m.text.slice(0, 320) },
          contextRows: contextSlice(m.rowIndex, 2),
        });
      }
    } else if (options.task === 'section-kind') {
      const blocks = sectionViews(doc);
      for (const b of blocks) {
        if (b.gold) continue;
        const input = sectionInput(b);
        const { pred, bonus, reasons } = scoreModel(input, b.proposed);
        if (disagreementsOnly && (!pred || pred.label === b.proposed)) continue;
        let score = bonus;
        const baseCount = currentCounts[b.proposed] ?? 0;
        if (baseCount < 20) { score += 0.7; reasons.push(`scarce baseline class ${b.proposed} (${baseCount})`); }
        if (pred && (currentCounts[pred.label] ?? 0) < 20) { score += 0.7; reasons.push(`scarce predicted class ${pred.label}`); }
        if (b.heading && !b.body.trim().toLowerCase().startsWith(b.heading.trim().toLowerCase().slice(0, 16))) {
          score += 0.6;
          reasons.push('carried-over heading differs from body opening');
        }
        if (b.percents > 0 && b.proposed !== 'grading-policy') { score += 0.4; reasons.push('contains percentages'); }
        if (b.dates >= 3 && b.proposed !== 'schedule') { score += 0.4; reasons.push('contains multiple dates'); }
        if (targetSet.size && !targetSet.has(b.proposed) && !(pred && targetSet.has(pred.label))) continue;
        allCandidates.push({
          docId, split: docSplit, institution, courseCode: meta.courseCode?.value, filename: meta.filename,
          task: 'section-kind', itemId: b.id, baseline: b.proposed, modelPrediction: pred,
          score: Math.round(score * 1000) / 1000, reasons,
          anchor: { rowIndex: b.firstRow, page: b.page, heading: b.heading, text: b.body.slice(0, 480) },
          contextRows: contextSlice(b.firstRow, 1),
        });
      }
    } else {
      // Semantic tasks
      const items = semanticItems(semanticCandidates(doc.interpretation.draft, layout), doc.annotation);
      const draftSummary = doc.annotation.records.filter(r => !r.deleted && (r.kind === 'assessment' || r.kind === 'activity' || r.kind === 'exception' || r.kind === 'gradingPolicy'))
        .slice(0, 20)
        .map(r => ({ id: r.id, kind: r.kind, title: String(r.value.title ?? r.value.mode ?? ''), dueDate: r.value.dueDate, releaseDate: r.value.releaseDate, weightPercent: r.value.weightPercent }));
      for (const item of items) {
        if (!item.candidate || item.reviewed) continue;
        const pairs = taskLabels(item.candidate.fact).filter(([t]) => t === options.task);
        if (!pairs.length) continue;
        const input = semanticInput(item, layout, doc.interpretation.draft);
        if (!input) continue;
        const baseline = pairs[0][1];
        const { pred, bonus, reasons } = scoreModel(input, baseline);
        if (disagreementsOnly && (!pred || pred.label === baseline)) continue;
        let score = bonus;
        const baseCount = currentCounts[baseline] ?? 0;
        if (baseCount < 15) { score += 0.8; reasons.push(`scarce baseline class ${baseline} (${baseCount})`); }
        if (pred && (currentCounts[pred.label] ?? 0) < 15) { score += 0.8; reasons.push(`scarce predicted class ${pred.label}`); }

        const anchorText = input.anchors.join(' | ').slice(0, 360);
        if (options.task === 'assessment-type') {
          if (baseline === 'other') { score += 0.9; reasons.push('baseline fell back to other'); }
          if (hardAssessmentCue.test(anchorText)) { score += 0.7; reasons.push('hard assessment/reject cue'); }
          if (anchorText.length > 90) { score += 0.5; reasons.push('long sentence (potential policy false positive)'); }
        } else if (options.task === 'teaching-type') {
          if (['tutorial', 'lab', 'seminar', 'workshop'].includes(baseline)) { score += 0.8; reasons.push(`rare teaching type ${baseline}`); }
          if (/room|building|lab(?:oratory)?\s+[A-Z0-9]|computer/i.test(anchorText)) { score += 0.5; reasons.push('potential room/facility false positive'); }
        } else if (options.task === 'completeness') {
          const check = item.candidate.fact.kind === 'audit' ? item.candidate.fact.check : '';
          if (['expected-count', 'grading-rule', 'unresolved-reference'].includes(check)) { score += 0.7; reasons.push(`high-value audit check ${check}`); }
          if (hardAuditCue.test(anchorText)) { score += 0.5; reasons.push('substantive academic cue'); }
        } else if (options.task === 'grading-kind') {
          if (['best-of', 'drop-lowest', 'alternative', 'points', 'substitution', 'weighted', 'bonus', 'threshold', 'pass-fail', 'redistribution'].includes(baseline)) {
            score += 0.7;
            reasons.push(`structured grading kind ${baseline}`);
          }
        } else if (options.task === 'reconciliation') {
          score += 0.8;
          reasons.push('duplicate/distinct obligation reconciliation pair');
        }

        if (targetSet.size) {
          const matchesTarget = targetSet.has(baseline)
            || (pred && targetSet.has(pred.label))
            || (options.task === 'assessment-type' && targetSet.has('lab-report') && /\blab\b/i.test(anchorText))
            || (options.task === 'assessment-type' && targetSet.has('reject') && anchorText.length > 75);
          if (!matchesTarget) continue;
          score += 0.8;
        }

        const ctx = reviewContext(layout, item.candidate.evidence, 1).slice(0, 8)
          .map(r => ({ row: r.index, page: r.page, heading: r.heading, text: r.text.slice(0, 300) }));

        allCandidates.push({
          docId, split: docSplit, institution, courseCode: meta.courseCode?.value, filename: meta.filename,
          task: options.task, itemId: item.id, baseline, modelPrediction: pred,
          score: Math.round(score * 1000) / 1000, reasons,
          anchor: {
            rowIndex: item.candidate.evidence[0]?.row,
            page: item.candidate.evidence[0] ? layout.rows[item.candidate.evidence[0].row]?.page : undefined,
            heading: input.headings[0],
            text: anchorText,
            candidateFact: item.candidate.fact,
          },
          contextRows: ctx,
          ...(options.task === 'completeness' ? { existingRecords: draftSummary } : {}),
        });
      }
    }
  }

  // Diversified selection: highest score first, capped per document and balanced across institutions.
  allCandidates.sort((a, b) => b.score - a.score || a.docId.localeCompare(b.docId) || a.itemId.localeCompare(b.itemId));
  const selected: ActiveQueueItem[] = [];
  const docTaken = new Map<string, number>();
  const instTaken = new Map<string, number>();

  // Two-pass selection: first pass encourages institutional diversity (max 40% from one institution if others exist), second pass fills remaining slots.
  const distinctInsts = new Set(allCandidates.map(c => c.institution)).size;
  const instSoftCap = distinctInsts > 1 ? Math.max(4, Math.ceil(limit * 0.45)) : limit;
  const pickedKeys = new Set<string>();

  for (const pass of [1, 2]) {
    for (const c of allCandidates) {
      if (selected.length >= limit) break;
      const key = `${c.docId}:${c.itemId}`;
      if (pickedKeys.has(key)) continue;
      if ((docTaken.get(c.docId) ?? 0) >= maxPerDoc) continue;
      if (pass === 1 && (instTaken.get(c.institution) ?? 0) >= instSoftCap) continue;
      pickedKeys.add(key);
      docTaken.set(c.docId, (docTaken.get(c.docId) ?? 0) + 1);
      instTaken.set(c.institution, (instTaken.get(c.institution) ?? 0) + 1);
      selected.push(c);
    }
  }

  return {
    task: options.task,
    split: splitFilter,
    modelUsed: artifact?.modelVersion ?? null,
    scarcityByClass: currentCounts,
    scannedDocs,
    totalCandidates: allCandidates.length,
    items: selected,
  };
}

export interface BatchReviewPatch {
  docId: string;
  baseRev?: number;
  ops: ReviewOp[];
}

/**
 * Validate and apply verified review patches across multiple documents atomically per document.
 * Strictly blocks writes to locked test-split documents unless allowTest is explicitly passed.
 */
export async function applyReviewBatch(
  patches: BatchReviewPatch[],
  actor: Actor,
  mode: ReviewMode = 'verify',
  options: { allowTest?: boolean; dryRun?: boolean } = {},
) {
  const splits = await readSplits();
  const validated: { docId: string; baseRev?: number; ops: ReviewOp[] }[] = [];
  const errors: { docId: string; error: string }[] = [];

  for (const patch of patches) {
    try {
      const g = splits.docGroup[patch.docId];
      const sp = g ? splits.groups[g].split : undefined;
      if (sp === 'test' && !options.allowTest) {
        throw new LabError('TEST_SPLIT', `Document ${patch.docId} is in the locked test split.`);
      }
      const ops = patch.ops.map(op => opSchema.parse(op));
      if (!ops.length) throw new LabError('INVALID_INPUT', 'Patch must include at least one op.');
      validated.push({ docId: patch.docId, baseRev: patch.baseRev, ops });
    } catch (error) {
      errors.push({ docId: patch.docId, error: (error as Error).message });
    }
  }

  if (errors.length && !options.dryRun) {
    throw new LabError('BATCH_VALIDATION', `Batch pre-validation failed on ${errors.length} document(s); nothing was written.`, errors);
  }
  if (options.dryRun) {
    return { dryRun: true, validDocuments: validated.length, totalOps: validated.reduce((s, p) => s + p.ops.length, 0), errors };
  }

  const results: { docId: string; applied: number; rev: number; status: string }[] = [];
  const failed: { docId: string; error: string }[] = [];
  for (const patch of validated) {
    try {
      const annotation = await applyPatch(patch.docId, { baseRev: patch.baseRev, ops: patch.ops }, actor, mode);
      results.push({ docId: patch.docId, applied: patch.ops.length, rev: annotation.rev, status: annotation.status });
    } catch (error) {
      failed.push({ docId: patch.docId, error: (error as Error).message });
    }
  }
  return {
    appliedDocuments: results.length,
    failedDocuments: failed.length,
    totalOpsApplied: results.reduce((s, r) => s + r.applied, 0),
    results,
    failed,
  };
}
