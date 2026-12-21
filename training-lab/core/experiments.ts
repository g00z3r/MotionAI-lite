// Persistent experiment tracking and resumable session state for AI agents.
// Stored as append-only JSONL in <LAB_DIR>/experiments.jsonl so future agents
// immediately see hypotheses, outcomes, benchmarks, bottlenecks, and next steps.
import { appendFile } from 'node:fs/promises';
import { labPath, now, readJsonl, withLock } from './storage';
import type { TaskName } from './schemas';

export interface ExperimentTaskMetric {
  modelVersion?: string;
  baselineF1: number | null;
  modelF1: number | null;
  fixedBenchmarkF1?: number | null;
  fixedBenchmarkBaselineF1?: number | null;
  accuracy?: number | null;
  ece?: number | null;
  criticalErrors?: number | null;
  validationExamples?: number;
  trainExamples?: number;
  gatePassed?: boolean;
  failedChecks?: string[];
  note?: string;
}

export interface ExperimentRecord {
  id: string;
  at: string;
  iteration: number;
  title: string;
  hypothesis: string;
  changes: string[];
  datasetVersion: string;
  fixedBenchmarkVersion?: string;
  outcome: 'baseline' | 'kept' | 'reverted' | 'inconclusive';
  tasks: Partial<Record<TaskName, ExperimentTaskMetric>>;
  findings: string[];
  bottlenecks: string[];
  nextStep: string;
}

const experimentsPath = () => labPath('experiments.jsonl');

export async function recordExperiment(entry: Omit<ExperimentRecord, 'id' | 'at'>): Promise<ExperimentRecord> {
  const at = now();
  const id = `exp-${String(entry.iteration).padStart(3, '0')}-${at.replace(/[:.]/g, '-').slice(0, 19)}`;
  const record: ExperimentRecord = { id, at, ...entry };
  await withLock(async () => {
    await appendFile(experimentsPath(), `${JSON.stringify(record)}\n`, 'utf8');
  });
  return record;
}

export async function listExperiments(limit?: number): Promise<ExperimentRecord[]> {
  const raw = await readJsonl<Record<string, unknown>>(experimentsPath());
  const all = raw.map((e, index) => normalizeExperiment(e, index));
  return limit ? all.slice(-limit) : all;
}

export function normalizeExperiment(raw: Record<string, unknown>, index: number): ExperimentRecord {
  const iteration = typeof raw.iteration === 'number' ? raw.iteration
    : typeof raw.cycle === 'number' ? raw.cycle
    : index + 1;
  const tasksMap = (raw.tasks && typeof raw.tasks === 'object' ? raw.tasks : {}) as Partial<Record<TaskName, ExperimentTaskMetric>>;
  const taskNames = Object.keys(tasksMap);
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title
    : typeof raw.notes === 'string' && raw.notes.trim() ? raw.notes
    : `Experiment #${iteration} (${taskNames.join(', ') || 'no tasks'})`;
  const rawOutcome = raw.outcome;
  const outcome: ExperimentRecord['outcome'] =
    rawOutcome === 'baseline' || rawOutcome === 'kept' || rawOutcome === 'reverted' || rawOutcome === 'inconclusive'
      ? rawOutcome
      : 'inconclusive';
  return {
    id: typeof raw.id === 'string' ? raw.id : `exp-${String(iteration).padStart(3, '0')}`,
    at: typeof raw.at === 'string' ? raw.at : '',
    iteration,
    title,
    hypothesis: typeof raw.hypothesis === 'string' ? raw.hypothesis : (typeof raw.notes === 'string' ? raw.notes : ''),
    changes: Array.isArray(raw.changes) ? raw.changes.map(String) : [],
    datasetVersion: typeof raw.datasetVersion === 'string' ? raw.datasetVersion : '',
    fixedBenchmarkVersion: typeof raw.fixedBenchmarkVersion === 'string' ? raw.fixedBenchmarkVersion : undefined,
    outcome,
    tasks: tasksMap,
    findings: Array.isArray(raw.findings) ? raw.findings.map(String) : [],
    bottlenecks: Array.isArray(raw.bottlenecks) ? raw.bottlenecks.map(String) : [],
    nextStep: typeof raw.nextStep === 'string' ? raw.nextStep : '',
  };
}

export async function summarizeExperiments() {
  const all = await listExperiments();
  const latest = all.at(-1) ?? null;
  const kept = all.filter(e => e.outcome === 'kept');
  const reverted = all.filter(e => e.outcome === 'reverted');
  const bestByTask: Record<string, { experimentId: string; modelVersion?: string; modelF1: number; fixedBenchmarkF1?: number | null; gatePassed?: boolean; datasetVersion: string }> = {};
  for (const exp of all) {
    if (exp.outcome === 'reverted') continue;
    for (const [task, m] of Object.entries(exp.tasks)) {
      if (!m || m.modelF1 === null || m.modelF1 === undefined) continue;
      const cur = bestByTask[task];
      if (!cur || m.modelF1 > cur.modelF1) {
        bestByTask[task] = {
          experimentId: exp.id,
          modelVersion: m.modelVersion,
          modelF1: m.modelF1,
          fixedBenchmarkF1: m.fixedBenchmarkF1,
          gatePassed: m.gatePassed,
          datasetVersion: exp.datasetVersion,
        };
      }
    }
  }
  return {
    totalExperiments: all.length,
    keptCount: kept.length,
    revertedCount: reverted.length,
    bestByTask,
    latestExperiment: latest,
    history: all.map(e => ({ id: e.id, iteration: e.iteration, at: e.at, title: e.title, outcome: e.outcome, datasetVersion: e.datasetVersion })),
  };
}
