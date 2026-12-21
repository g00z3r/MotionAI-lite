// Dependency-free inference over a saved model artifact. This module (plus the
// task featurizers) is all a future production integration would need.
import { dateRoles, sectionKinds, type TaskName } from '../schemas';
import { featurizeDateRole, dateRoleFieldWeights, dateRoleNumeric, type DateRoleInput } from '../tasks/dateRole';
import { featurizeSection, sectionFieldWeights, sectionNumeric, type SectionInput } from '../tasks/sectionKind';
import type { Featurized } from '../tasks/common';
import { softmaxScores, type ClassWeightMode, type LinearModel, type ModelArchitecture } from './logistic';
import { transform, type Vectorizer } from './tfidf';
import { semanticTasks } from '../semanticSchema';
import { featurizeSemantic, featurizeTeaching, semanticClasses, semanticFieldWeights, semanticNumeric, teachingFieldWeights, type SemanticInput } from '../tasks/semantic';

export const FEATURE_SPEC = Object.fromEntries([
  ['date-role', 'date-role/v4'], ['section-kind', 'section-kind/v3'],
  ...semanticTasks.map(task => [task, `${task}/${task === 'teaching-type' ? 'v6' : 'v4'}`]),
]) as Record<TaskName, string>;

export interface TaskDefinition<I> {
  name: TaskName;
  classes: readonly string[];
  numeric: string[];
  fieldWeights?: Record<string, number>;
  featurize(input: I): Featurized;
}

export const taskDefinitions: Record<TaskName, TaskDefinition<unknown>> = {
  ...Object.fromEntries(semanticTasks.map(task => [task, {
    name: task, classes: semanticClasses[task], numeric: semanticNumeric, fieldWeights: semanticFieldWeights,
    featurize: (input: unknown) => featurizeSemantic(input as SemanticInput),
  }])) as Record<typeof semanticTasks[number], TaskDefinition<unknown>>,
  'teaching-type': { name: 'teaching-type', classes: semanticClasses['teaching-type'], numeric: semanticNumeric, fieldWeights: teachingFieldWeights, featurize: input => featurizeTeaching(input as SemanticInput) },
  'date-role': { name: 'date-role', classes: dateRoles, numeric: dateRoleNumeric, fieldWeights: dateRoleFieldWeights, featurize: input => featurizeDateRole(input as DateRoleInput) },
  'section-kind': { name: 'section-kind', classes: sectionKinds, numeric: sectionNumeric, fieldWeights: sectionFieldWeights, featurize: input => featurizeSection(input as SectionInput) },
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
  architecture?: ModelArchitecture;
  calibration?: { temperature: number; method: 'oof-temperature' | 'none' };
  hyperparameters: {
    C: number;
    epochs: number;
    learningRate: number;
    minDf: number;
    classWeight: ClassWeightMode;
    numericWeight: number;
    architecture?: ModelArchitecture;
  };
  selection: {
    grid: number[];
    validationMacroF1: Record<string, number>;
    method?: 'grouped-cv' | 'validation';
    candidates?: { architecture: ModelArchitecture; classWeight: ClassWeightMode; C: number; score: number }[];
  };
  seed: number;
  datasetVersion: string;
  trainedAt: string;
  codeCommit: string;
  trainCounts: Record<string, number>;
  weightsHash: string;
}

export function predict(artifact: ModelArtifact, input: unknown): { label: string; confidence: number; probabilities: Record<string, number> } {
  if (artifact.featureSpec !== FEATURE_SPEC[artifact.task]) {
    throw new Error(`Model feature spec ${artifact.featureSpec} does not match this code (${FEATURE_SPEC[artifact.task]}). Retrain the model.`);
  }
  const temp = artifact.calibration?.temperature ?? 1;
  const probabilities = softmaxScores(artifact.model, transform(artifact.vectorizer, featurize(artifact.task, input)), temp);
  let best = 0;
  probabilities.forEach((p, k) => { if (p > probabilities[best]) best = k; });
  return {
    label: artifact.model.classes[best],
    confidence: probabilities[best],
    probabilities: Object.fromEntries(artifact.model.classes.map((c, k) => [c, probabilities[k]])),
  };
}
