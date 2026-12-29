import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { DraftAssessment, SourceEvidence, StudentContext, SyllabusDraft } from '../../../shared/types';
import { academicTitleKey } from '../../../shared/syllabusReview';
import type { PdfLayout } from './pdfLayout';
import { syllabusDates } from './syllabusDates';
import type { LayoutFile } from '../../../training-lab/core/interpreters';
import { FEATURE_SPEC, predict, type ModelArtifact } from '../../../training-lab/core/learn/predict';
import { dateMentions, mentionInput } from '../../../training-lab/core/tasks/dateRole';
import { semanticCandidates } from '../../../training-lab/core/semanticCandidates';
import { semanticInput } from '../../../training-lab/core/tasks/semantic';
import { draftRecords } from '../../../training-lab/core/records';

export type HybridTask = 'date-role' | 'assessment-type' | 'teaching-type';

export interface HybridModelBundle {
  dateRole?: ModelArtifact;
  assessmentType?: ModelArtifact;
  teachingType?: ModelArtifact;
}

export interface RankedDateSuggestion {
  value: string;
  evidence: SourceEvidence[];
  inferredYear?: true;
  score: number;
  pDeadline: number;
  matchKind: 'evidence-row' | 'same-row-exact' | 'same-row-tokens' | 'adjacent-line-due' | 'block-due';
}

export interface RankedWeightSuggestion {
  value: number;
  evidence: SourceEvidence[];
  score: number;
  matchKind: 'evidence-row' | 'same-row-exact' | 'adjacent-row';
}

export interface HybridSuggestionOptions {
  models?: HybridModelBundle;
  minProbGeneral?: number;
  minProbSameRowExact?: number;
  assessmentRejectThreshold?: number;
  teachingRejectThreshold?: number;
}

export const PINNED_MODELS: Record<HybridTask, string> = {
  'date-role': 'date-role-07f608af26',
  'assessment-type': 'assessment-type-77ba705d31',
  'teaching-type': 'teaching-type-ffb16be107',
};

const BUNDLED_MODELS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'models');

let cachedKey: string | null = null;
let cachedBundle: HybridModelBundle | null = null;

function readArtifact(path: string, expectedTask: HybridTask): ModelArtifact | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const raw = readFileSync(path);
    const text = path.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8');
    const parsed = JSON.parse(text) as ModelArtifact;
    if (parsed?.kind !== 'motion-training-lab-model' || parsed.task !== expectedTask) return undefined;
    if (parsed.featureSpec !== FEATURE_SPEC[expectedTask]) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

export function resolveModelPath(task: HybridTask): string | undefined {
  const customDir = process.env.MOTION_SYLLABUS_MODEL_DIR;
  if (customDir) {
    for (const candidate of [
      join(customDir, `${task}.json.gz`),
      join(customDir, `${task}.json`),
      join(customDir, task, PINNED_MODELS[task], 'model.json'),
    ]) {
      if (existsSync(candidate)) return candidate;
    }
  }
  for (const bundled of [
    join(BUNDLED_MODELS_DIR, `${task}.json.gz`),
    join(BUNDLED_MODELS_DIR, `${task}.json`),
  ]) {
    if (existsSync(bundled)) return bundled;
  }
  const labDir = process.env.LAB_DIR || join(process.cwd(), 'data', 'training-lab-2026');
  const pinnedPath = join(labDir, 'models', task, PINNED_MODELS[task], 'model.json');
  if (existsSync(pinnedPath)) return pinnedPath;
  const registryPath = join(labDir, 'models', 'registry.json');
  if (existsSync(registryPath)) {
    try {
      const reg = JSON.parse(readFileSync(registryPath, 'utf8')) as { tasks?: Record<string, { champion?: string }> };
      const champ = reg.tasks?.[task]?.champion;
      if (champ) {
        const champPath = join(labDir, 'models', task, champ, 'model.json');
        if (existsSync(champPath)) return champPath;
      }
    } catch {
      // Ignore invalid registry and fall back gracefully.
    }
  }
  return undefined;
}

export function loadHybridModels(): HybridModelBundle {
  const key = `${process.env.MOTION_SYLLABUS_MODEL_DIR ?? ''}|${process.env.LAB_DIR ?? ''}`;
  if (cachedBundle && cachedKey === key) return cachedBundle;
  const datePath = resolveModelPath('date-role');
  const assessPath = resolveModelPath('assessment-type');
  const teachPath = resolveModelPath('teaching-type');
  cachedKey = key;
  cachedBundle = {
    dateRole: datePath ? readArtifact(datePath, 'date-role') : undefined,
    assessmentType: assessPath ? readArtifact(assessPath, 'assessment-type') : undefined,
    teachingType: teachPath ? readArtifact(teachPath, 'teaching-type') : undefined,
  };
  return cachedBundle;
}

export function clearHybridModelCache() {
  cachedKey = null;
  cachedBundle = null;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'your', 'our', 'part', 'course', 'class',
  'final', 'term', 'in', 'of', 'on', 'to', 'due', 'exam',
]);
const NUMBERED_FAMILY = /\b(assignments?|quiz(?:zes)?|tests?|term\s+tests?|mid[- ]?terms?|exams?|labs?|lab\s+reports?|reports?|essays?|projects?|presentations?|papers?|problem\s+sets?|homeworks?|hw)\s*#?\s*(\d{1,2})\b/gi;
const normFamily = (s: string) => s.toLowerCase()
  .replace(/^mid[- ]?terms?/, 'midterm')
  .replace(/^term\s+tests?/, 'test')
  .replace(/^quizzes/, 'quiz')
  .replace(/^homeworks?/, 'hw')
  .replace(/s$/, '');

function extractNumbered(text: string): { fam: string; num: number }[] {
  const out: { fam: string; num: number }[] = [];
  for (const m of text.matchAll(NUMBERED_FAMILY)) out.push({ fam: normFamily(m[1]), num: Number(m[2]) });
  return out;
}

function broadFamily(title: string): string | null {
  const t = title.toLowerCase();
  if (/\bmid[- ]?term\b/.test(t)) return 'midterm';
  if (/\bfinal\s+exam/.test(t)) return 'final-exam';
  if (/\bquiz(?:zes)?\b/.test(t)) return 'quiz';
  if (/\bassignment\b/.test(t)) return 'assignment';
  if (/\bproposal\b/.test(t)) return 'proposal';
  if (/\boutline\b/.test(t)) return 'outline';
  if (/\bpresentation\b/.test(t)) return 'presentation';
  if (/\bpaper\b|\bessay\b/.test(t)) return 'paper';
  if (/\bproject\b/.test(t)) return 'project';
  if (/\blab\b/.test(t)) return 'lab';
  if (/\btest\b/.test(t)) return 'test';
  return null;
}

function stemToken(w: string) {
  return w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
}
function contentTokens(text: string): string[] {
  return academicTitleKey(text).split(/\s+/).filter(w => w.length >= 3 && !STOP_WORDS.has(w)).map(stemToken);
}
function allTokens(text: string): string[] {
  return academicTitleKey(text).split(/\s+/).filter(w => w.length >= 2).map(stemToken);
}
function tokenRecall(title: string, text: string): number {
  const ct = contentTokens(title);
  const use = ct.length ? ct : allTokens(title);
  if (!use.length) return 0;
  const bag = new Set(allTokens(text));
  let hit = 0;
  for (const w of use) if (bag.has(w)) hit++;
  return hit / use.length;
}
function isMidtermAlias(title: string, text: string): boolean {
  return /\bmid[- ]?term\b/i.test(title) && !/\d/.test(title) && /\bmid[- ]?term\b/i.test(text);
}

const standaloneDueLine = /^\s*(?:[•▪●*-]\s*)?(?:due(?!\s+to\b)(?:\s+date)?|deadline|submit(?:ted|ssion)?(?:\s+by|\s+on)?)\b/i;
const inlineDuePhrase = /\b(?:due(?!\s+to\b)(?:\s+date|\s+on|\s+by|\s+in)?|deadline|submit(?:ted|ssion)?\s+(?:by|on|via|to)|held\s+(?:in\s+class\s+)?on|will\s+be\s+(?:held|written)\s+on|in[- ]class\s+on)\b/i;
const releaseOnlyCue = /\b(?:opens?|opened|opening|release[ds]?|posted|available|distributed|handed\s+out|assigned\s+on)\b/i;
const explicitDueOrCloseCue = /\b(?:due|deadline|submit|closes?|closing|end[sd]?|until|by)\b/i;
const nonWeightPercentContext = /\b(?:late|penalty|deduct\w*|per\s+day|must\s+(?:pass|achieve|obtain|earn|score)|at\s+least|minimum\s+(?:of|grade|mark)|feedback\s+must\s+equal|passing\s+grade|pass\s+threshold|total\s*:?\s*100|overall\s+grade\s+of|attendance\s+(?:is\s+)?less\s+than|at\s+most|bonus\s+cap|rounded)\b/i;

export function toLabLayout(layout: PdfLayout): LayoutFile {
  return {
    schemaVersion: 1,
    pages: layout.pages,
    tables: layout.tables,
    text: layout.text,
    extractedAt: '',
    rows: layout.rows.slice(0, 5000).map(row => ({
      page: row.page,
      text: row.text,
      box: row.originalBox ?? row.box,
      heading: row.heading,
      method: row.method,
      locator: row.locator,
      column: row.column,
      furniture: row.furniture,
      pageHeight: row.pageHeight,
      originalText: row.originalText,
      cells: row.cells.map(c => ({
        text: c.text, x: c.x, y: c.y, width: c.width, height: c.height,
        ...(c.font ? { font: c.font } : {}),
      })),
      ...(row.tableColumns ? { tableColumns: row.tableColumns.map(c => ({ x: c.x, role: c.role })) } : {}),
    })),
  };
}

interface LiveItem {
  a: DraftAssessment;
  index: number;
  title: string;
  key: string;
  nums: { fam: string; num: number }[];
  fam: string | null;
  toks: string[];
  evRows: Set<number>;
}

function buildLiveItems(draft: SyllabusDraft, layout: LayoutFile): LiveItem[] {
  return draft.assessments
    .map((a, index) => {
      const evRows = new Set<number>();
      for (const e of a.evidence ?? []) {
        const idx = layout.rows.findIndex(r => r.page === e.page && (
          e.locator ? r.locator === e.locator
            : e.box ? r.box?.x === e.box.x && r.box?.y === e.box.y
              : r.text === e.text
        ));
        if (idx >= 0) evRows.add(idx);
      }
      return {
        a,
        index,
        title: a.title,
        key: academicTitleKey(a.title),
        nums: extractNumbered(a.title),
        fam: broadFamily(a.title),
        toks: contentTokens(a.title),
        evRows,
      };
    })
    .filter(x => x.a.include !== false && !x.a.aggregate);
}

function rowMatchStrength(target: Pick<LiveItem, 'title' | 'key' | 'nums' | 'toks'>, text: string): number {
  const rNums = extractNumbered(text);
  if (target.nums.length === 1) {
    const { fam, num } = target.nums[0];
    const sameFam = rNums.filter(x => x.fam === fam);
    if (sameFam.length) return sameFam.some(x => x.num === num) ? 1.0 : 0;
    return 0;
  }
  const rKey = academicTitleKey(text);
  if (target.key.length >= 4 && rKey.includes(target.key)) return 1.0;
  if (isMidtermAlias(target.title, text)) return 0.9;
  const rec = tokenRecall(target.title, text);
  if (rec >= 0.67 && target.toks.length >= 2) return 0.78 * rec;
  if (rec >= 0.5 && target.toks.length >= 2) return 0.56 * rec;
  if (rec >= 1.0 && target.toks.length === 1 && target.toks[0].length >= 5) return 0.7;
  return 0;
}

/**
 * Determines whether another live assessment truly owns `text` rather than being
 * an unweighted duplicate/echo of the same unnumbered assessment family
 * (e.g. unweighted "Midterm: chapters 1, 2" should not block weighted "Midterm Exam").
 */
function competingStrength(item: LiveItem, live: LiveItem[], text: string): number {
  let best = 0;
  for (const o of live) {
    if (o.index === item.index) continue;
    const s = rowMatchStrength(o, text);
    if (s <= best) continue;
    const sameUnnumberedFamily = !item.nums.length && !o.nums.length && item.fam && item.fam === o.fam;
    if (sameUnnumberedFamily && item.a.weightPercent != null && o.a.weightPercent == null) {
      continue;
    }
    best = s;
  }
  return best;
}

function rowToEvidence(row: LayoutFile['rows'][number]): SourceEvidence {
  return {
    page: row.page,
    text: row.text,
    heading: row.heading,
    method: row.method,
    locator: row.locator,
    box: row.box,
  };
}

/**
 * Ranks up to 3 source-supported deadline suggestions per undated assessment
 * using the trained date-role classifier and multi-tier row/block association scoring.
 * Never auto-accepts uncertain predictions as authoritative due dates.
 */
export function rankDateSuggestions(
  draft: SyllabusDraft,
  layout: LayoutFile,
  period: { start: string; end: string },
  docTerm: string | null | undefined,
  dateModel: ModelArtifact,
  options: { minProbGeneral?: number; minProbSameRowExact?: number } = {},
): Map<number, RankedDateSuggestion[]> {
  const minProbGeneral = options.minProbGeneral ?? 0.35;
  const minProbSameRowExact = options.minProbSameRowExact ?? 0.08;
  const state = { semester: { id: 'review', label: 'review', start: period.start, end: period.end } } as StudentContext;
  const mentions = dateMentions(layout, period, docTerm);
  const scored = mentions.map(m => {
    const pred = predict(dateModel, mentionInput(m));
    const explicitDates = syllabusDates(layout.rows[m.rowIndex]?.text ?? m.text, docTerm ?? null, state, false).dates;
    return { m, pred, inferredYear: !explicitDates.includes(m.date) };
  });

  const live = buildLiveItems(draft, layout);
  const out = new Map<number, RankedDateSuggestion[]>();

  for (const item of live) {
    const { a, index, evRows } = item;
    if (a.dueDate || a.relativeDeadline || a.deadlineStatus === 'unannounced' || a.deadlineStatus === 'conflicting') continue;

    const byDate = new Map<string, RankedDateSuggestion>();

    for (const { m, pred, inferredYear } of scored) {
      if (m.date < period.start || m.date > period.end) continue;
      if (a.releaseDate && m.date < a.releaseDate) continue;
      const pDead = pred.probabilities.deadline ?? 0;
      const pRel = pred.probabilities.release ?? 0;
      const pOther = pred.probabilities.other ?? 0;
      if (pRel >= 0.45 || pOther >= 0.65) continue;
      if (releaseOnlyCue.test(m.before || m.text) && !explicitDueOrCloseCue.test(m.before)) continue;

      const row = layout.rows[m.rowIndex];
      if (!row || row.furniture) continue;
      if (/\bdue to\b/i.test(m.text) && !inlineDuePhrase.test(m.before)) continue;

      const selfStrength = rowMatchStrength(item, m.text);
      const otherBest = competingStrength(item, live, m.text);

      let matchKind: RankedDateSuggestion['matchKind'] | null = null;
      let alignScore = 0;

      if (evRows.has(m.rowIndex) && otherBest <= selfStrength + 0.05) {
        if (pDead >= 0.12 && pOther < 0.60) {
          matchKind = 'evidence-row';
          alignScore = 1.0;
        }
      } else if (selfStrength >= 0.9 && otherBest <= selfStrength) {
        if (pDead >= minProbSameRowExact && pOther < 0.60) {
          matchKind = 'same-row-exact';
          alignScore = 0.95;
        }
      } else if (selfStrength >= 0.45 && otherBest <= selfStrength) {
        // Schedule-table or multi-column deliverable rows (e.g. "11: 3/18 Paper proposals  Paper Outline")
        // allow lower pDead when distinctive title tokens align strongly, surfacing rank-1/2/3 alternatives.
        const threshold = selfStrength >= 0.65 ? 0.06 : 0.22;
        if (pDead >= threshold && pOther < 0.58) {
          matchKind = 'same-row-tokens';
          alignScore = 0.76 * selfStrength;
        }
      } else if (otherBest === 0 && pDead >= 0.25 && pOther < 0.55) {
        // Check immediate wrapped 1-2 line neighbor above (e.g. "Assignment #4 Due" / "Mar. 20")
        let matchedAdjacent = false;
        for (let r = m.rowIndex - 1; r >= Math.max(0, m.rowIndex - 2); r--) {
          const prev = layout.rows[r];
          if (!prev || prev.furniture) continue;
          if (prev.page !== row.page || prev.column !== row.column) break;
          const pSelf = evRows.has(r) ? 1.0 : rowMatchStrength(item, prev.text);
          const pOtherMax = competingStrength(item, live, prev.text);
          if (pOtherMax > pSelf && pOtherMax >= 0.7) break;
          if (pSelf >= 0.75 && pSelf >= pOtherMax) {
            matchKind = 'adjacent-line-due';
            alignScore = 0.84;
            matchedAdjacent = true;
            break;
          }
        }
        // Check prose/block due lines up to 12 rows below a matching heading/title row
        if (!matchedAdjacent && (standaloneDueLine.test(m.text) || inlineDuePhrase.test(m.text)) && pDead >= minProbGeneral) {
          for (let r = m.rowIndex - 1; r >= Math.max(0, m.rowIndex - 12); r--) {
            const prev = layout.rows[r];
            if (!prev || prev.furniture) continue;
            if (prev.page !== row.page || prev.column !== row.column) break;
            const pSelf = rowMatchStrength(item, prev.text);
            const pOtherMax = competingStrength(item, live, prev.text);
            if (pOtherMax > pSelf && pOtherMax >= 0.7) break;
            if (pSelf >= 0.80 && pSelf >= pOtherMax) {
              matchKind = 'block-due';
              alignScore = standaloneDueLine.test(m.text) ? 0.86 : 0.78;
              break;
            }
          }
        }
      }

      if (!matchKind) continue;

      const score = Math.round((alignScore * 0.55 + pDead * 0.35 + (1 - pOther) * 0.10) * 10000) / 10000;
      const ev = rowToEvidence(row);
      const existing = byDate.get(m.date);
      if (!existing || score > existing.score) {
        byDate.set(m.date, {
          value: m.date,
          score,
          pDeadline: pDead,
          matchKind,
          ...(inferredYear ? { inferredYear: true as const } : {}),
          evidence: existing ? [...existing.evidence, ev] : [ev],
        });
      }
    }

    const ranked = [...byDate.values()]
      .sort((x, y) => y.score - x.score || y.pDeadline - x.pDeadline)
      .slice(0, 3);
    if (ranked.length) out.set(index, ranked);
  }

  return out;
}

/**
 * Ranks up to 3 source-supported weight suggestions per unweighted assessment
 * from matching layout rows, strictly excluding policy/threshold/penalty percentages.
 * Never auto-populates weightPercent.
 */
export function rankWeightSuggestions(
  draft: SyllabusDraft,
  layout: LayoutFile,
): Map<number, RankedWeightSuggestion[]> {
  const live = buildLiveItems(draft, layout);
  const out = new Map<number, RankedWeightSuggestion[]>();
  const parentByKey = new Map<string, DraftAssessment>();
  const childCountByParent = new Map<string, number>();
  for (const a of draft.assessments) {
    if (a.include === false) continue;
    if (a.aggregate) parentByKey.set(academicTitleKey(a.title), a);
    if (a.parentTitle && !a.optional) {
      const pk = academicTitleKey(a.parentTitle);
      childCountByParent.set(pk, (childCountByParent.get(pk) ?? 0) + 1);
    }
  }

  for (const item of live) {
    const { a, index, evRows } = item;
    if (a.weightPercent != null || a.informational || a.weightOptions?.length) continue;
    const parentKey = a.parentTitle ? academicTitleKey(a.parentTitle) : '';
    const parent = parentKey ? parentByKey.get(parentKey) : undefined;
    const siblingCount = parentKey ? (childCountByParent.get(parentKey) ?? 0) : 0;
    const parentWeight = parent?.weightPercent ?? null;

    const byPct = new Map<number, RankedWeightSuggestion>();

    for (let r = 0; r < layout.rows.length; r++) {
      const row = layout.rows[r];
      if (!row || row.furniture) continue;
      if (nonWeightPercentContext.test(row.text)) continue;

      const pcts = [...row.text.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:%|percent\b)/gi)]
        .map(m => Number(m[1]))
        .filter(n => Number.isFinite(n) && n > 0 && n <= 95)
        // Never suggest a parent group's combined weight as a child's weight.
        .filter(n => {
          if (parentWeight == null) return true;
          if (Math.abs(n - parentWeight) < 0.01) return false;
          if (siblingCount >= 2 && !a.optional && n >= parentWeight) return false;
          return true;
        });
      if (!pcts.length) continue;

      // If this row names the parent group without naming this child, do not leak parent weights onto the child.
      if (parent && academicTitleKey(row.text).includes(parentKey) && rowMatchStrength(item, row.text) < 0.65) {
        continue;
      }

      const selfStrength = rowMatchStrength(item, row.text);
      const otherBest = competingStrength(item, live, row.text);

      let matchKind: RankedWeightSuggestion['matchKind'] | null = null;
      let score = 0;

      if (evRows.has(r) && otherBest <= selfStrength + 0.05) {
        matchKind = 'evidence-row';
        score = 0.95;
      } else if (selfStrength >= 0.85 && otherBest <= selfStrength) {
        matchKind = 'same-row-exact';
        score = 0.88 * selfStrength;
      } else if (otherBest === 0 && (evRows.has(r - 1) || evRows.has(r + 1))) {
        const neighbor = layout.rows[evRows.has(r - 1) ? r - 1 : r + 1];
        if (neighbor && neighbor.page === row.page && neighbor.column === row.column && pcts.length === 1) {
          matchKind = 'adjacent-row';
          score = 0.72;
        }
      }

      if (!matchKind) continue;

      const ev = rowToEvidence(row);
      const roundedScore = Math.round(score * 10000) / 10000;
      for (const pct of pcts) {
        const existing = byPct.get(pct);
        if (!existing || roundedScore > existing.score) {
          byPct.set(pct, {
            value: pct,
            score: roundedScore,
            matchKind,
            evidence: existing ? [...existing.evidence, ev] : [ev],
          });
        }
      }
    }

    const ranked = [...byPct.values()]
      .sort((x, y) => y.score - x.score)
      .slice(0, 3);
    if (ranked.length) out.set(index, ranked);
  }

  return out;
}

/**
 * Applies bounded, source-backed model assistance to a SyllabusDraft:
 * 1. Filters high-confidence unweighted/undated policy-prose hallucinations via assessment-type.
 * 2. Filters high-confidence unscheduled policy-prose teaching hallucinations via teaching-type.
 * 3. Attaches ranked, source-supported dateSuggestions to undated assessments via date-role.
 * 4. Attaches ranked, source-supported weightSuggestions to unweighted assessments.
 * Never auto-populates dueDate or weightPercent from model predictions.
 */
export function applyHybridSuggestions(
  draft: SyllabusDraft,
  layout: PdfLayout,
  state: StudentContext,
  options: HybridSuggestionOptions = {},
): {
  suppressedAssessments: number;
  suppressedActivities: number;
  assessmentsWithDateSuggestions: number;
  assessmentsWithWeightSuggestions: number;
} {
  const models = options.models ?? loadHybridModels();
  if (!models.dateRole && !models.assessmentType && !models.teachingType) {
    return {
      suppressedAssessments: 0,
      suppressedActivities: 0,
      assessmentsWithDateSuggestions: 0,
      assessmentsWithWeightSuggestions: 0,
    };
  }

  const labLayout = toLabLayout(layout);
  let suppressedAssessments = 0;
  let suppressedActivities = 0;

  if ((models.assessmentType && draft.assessments.length) || (models.teachingType && draft.activities?.length)) {
    const assessThreshold = options.assessmentRejectThreshold ?? 0.85;
    const teachThreshold = options.teachingRejectThreshold ?? 0.85;
    const recs = draftRecords(draft, labLayout.rows);
    const semCands = semanticCandidates(draft, labLayout);
    const semById = new Map(semCands.map(c => [c.id, c]));
    const dropAssessIndices = new Set<number>();
    const dropActIndices = new Set<number>();

    for (const r of recs) {
      if (r.kind === 'assessment' && models.assessmentType) {
        const idx = Number(r.id.split('-').at(-1));
        const a: DraftAssessment | undefined = draft.assessments[idx];
        // Guard: only suppress standalone unweighted, undated non-aggregate fragments
        if (!a || a.weightPercent != null || a.dueDate != null || a.aggregate || a.parentTitle) continue;
        const cand = semById.get(r.id);
        if (!cand) continue;
        const inp = semanticInput({
          id: cand.id,
          candidate: cand.observation,
          original: cand.observation,
          originalSource: [],
          reviewed: undefined,
          proposals: [],
          verification: 'proposed',
          verifiedActors: [],
        }, labLayout, draft);
        if (!inp) continue;
        const pred = predict(models.assessmentType, inp);
        if (pred.label === 'reject' && pred.confidence >= assessThreshold) {
          dropAssessIndices.add(idx);
        }
      } else if (r.kind === 'activity' && models.teachingType && draft.activities?.length) {
        const idx = Number(r.id.split('-').at(-1));
        const act = draft.activities[idx];
        // Guard: only suppress unscheduled, non-appointment policy-prose activity hallucinations
        if (!act || act.schedule?.weekdays?.length || act.appointmentOnly) continue;
        const cand = semById.get(r.id);
        if (!cand) continue;
        const inp = semanticInput({
          id: cand.id,
          candidate: cand.observation,
          original: cand.observation,
          originalSource: [],
          reviewed: undefined,
          proposals: [],
          verification: 'proposed',
          verifiedActors: [],
        }, labLayout, draft);
        if (!inp) continue;
        const pred = predict(models.teachingType, inp);
        if (pred.label === 'reject' && pred.confidence >= teachThreshold) {
          dropActIndices.add(idx);
        }
      }
    }

    if (dropAssessIndices.size) {
      draft.assessments = draft.assessments.filter((_, i) => !dropAssessIndices.has(i));
      suppressedAssessments = dropAssessIndices.size;
    }
    if (dropActIndices.size && draft.activities) {
      draft.activities = draft.activities.filter((_, i) => !dropActIndices.has(i));
      suppressedActivities = dropActIndices.size;
    }
  }

  let assessmentsWithDateSuggestions = 0;
  if (models.dateRole && draft.assessments.length) {
    const period = { start: state.semester.start, end: state.semester.end };
    const ranked = rankDateSuggestions(
      draft,
      labLayout,
      period,
      draft.details?.term,
      models.dateRole,
      { minProbGeneral: options.minProbGeneral, minProbSameRowExact: options.minProbSameRowExact },
    );
    for (const [idx, suggestions] of ranked.entries()) {
      const a = draft.assessments[idx];
      if (!a) continue;
      a.dateSuggestions = suggestions.map(s => ({
        value: s.value,
        evidence: s.evidence,
        ...(s.inferredYear ? { inferredYear: true as const } : {}),
        score: s.score,
      }));
      assessmentsWithDateSuggestions++;
    }
  }

  let assessmentsWithWeightSuggestions = 0;
  if (draft.assessments.length) {
    const rankedWeights = rankWeightSuggestions(draft, labLayout);
    for (const [idx, suggestions] of rankedWeights.entries()) {
      const a = draft.assessments[idx];
      if (!a) continue;
      a.weightSuggestions = suggestions.map(s => ({
        value: s.value,
        evidence: s.evidence,
        score: s.score,
      }));
      assessmentsWithWeightSuggestions++;
    }
  }

  return {
    suppressedAssessments,
    suppressedActivities,
    assessmentsWithDateSuggestions,
    assessmentsWithWeightSuggestions,
  };
}
