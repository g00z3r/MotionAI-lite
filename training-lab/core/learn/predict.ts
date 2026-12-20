// Dependency-free inference over a saved model artifact. This module (plus the
// task featurizers) is all a future production integration would need.
import { dateRoles, sectionKinds, type TaskName } from '../schemas';
import { featurizeDateRole, dateRoleNumeric, type DateRoleInput } from '../tasks/dateRole';
import { featurizeSection, sectionNumeric, type SectionInput } from '../tasks/sectionKind';
import type { Featurized } from '../tasks/common';
import { softmaxScores, type LinearModel } from './logistic';
import { transform, type Vectorizer } from './tfidf';

export const FEATURE_SPEC: Record<TaskName, string> = { 'date-role': 'date-role/v2', 'section-kind': 'section-kind/v1' };

export interface TaskDefinition<I> { name: TaskName; classes: readonly string[]; numeric: string[]; featurize(input: I): Featurized }
export const taskDefinitions: { 'date-role': TaskDefinition<DateRoleInput>; 'section-kind': TaskDefinition<SectionInput> } = {
  'date-role': { name: 'date-role', classes: dateRoles, numeric: dateRoleNumeric, featurize: featurizeDateRole },
  'section-kind': { name: 'section-kind', classes: sectionKinds, numeric: sectionNumeric, featurize: featurizeSection },
};
export const featurize = (task: TaskName, input: unknown) => (taskDefinitions[task] as TaskDefinition<unknown>).featurize(input);

export interface ModelArtifact {
  schemaVersion: number;
  kind: 'motion-training-lab-model';
  task: TaskName;
  modelVersion: string;
  featureSpec: string;
  vectorizer: Vectorizer;
  model: LinearModel;
  hyperparameters: { C: number; epochs: number; learningRate: number; minDf: number; classWeight: 'balanced' | 'none'; numericWeight: number };
  selection: { grid: number[]; validationMacroF1: Record<string, number> };
  seed: number;
  datasetVersion: string;
  trainedAt: string;
  codeCommit: string;
  trainCounts: Record<string, number>;
  weightsHash: string;
}

export function predict(artifact: ModelArtifact, input: unknown): { label: string; confidence: number; probabilities: Record<string, number> } {
  if (artifact.featureSpec !== FEATURE_SPEC[artifact.task]) throw new Error(`Model feature spec ${artifact.featureSpec} does not match this code (${FEATURE_SPEC[artifact.task]}). Retrain the model.`);
  const probabilities = softmaxScores(artifact.model, transform(artifact.vectorizer, featurize(artifact.task, input)));
  let best = 0;
  probabilities.forEach((p, k) => { if (p > probabilities[best]) best = k; });
  return { label: artifact.model.classes[best], confidence: probabilities[best], probabilities: Object.fromEntries(artifact.model.classes.map((c, k) => [c, probabilities[k]])) };
}
