// One read model for the review screen and `lab review show`: the same data
// for human and agent operators.
import { championOf } from './registry';
import { loadDocument, mentionViews, sectionViews } from './examples';
import { predict } from './learn/predict';
import { loadModel } from './train';
import { readHistory, verificationOf } from './review';
import { mentionInput } from './tasks/dateRole';
import { sectionInput } from './tasks/sectionKind';
import { LabError } from './storage';
import { semanticCandidates, semanticVersion } from './semanticCandidates';
import { semanticItems } from './semanticReview';
import { semanticTasks } from './semanticSchema';
import { semanticInput, taskLabels } from './tasks/semantic';
import { evaluateSemanticGrade } from './semanticGrades';

export async function reviewView(docId: string, options: { rows?: boolean; history?: boolean } = {}) {
  const doc = await loadDocument(docId);
  if (!doc.annotation) throw new LabError('NOT_INTERPRETED', `Document ${docId} has not been interpreted yet. Run the queue first.`);
  const [dateChampion, sectionChampion] = await Promise.all([championOf('date-role'), championOf('section-kind')]);
  const dateModel = dateChampion ? await loadModel('date-role', dateChampion).catch(() => undefined) : undefined;
  const sectionModel = sectionChampion ? await loadModel('section-kind', sectionChampion).catch(() => undefined) : undefined;
  const records = doc.annotation.records.map(r => ({ ...r, verification: verificationOf(r) }));
  const semanticModels = new Map(await Promise.all(semanticTasks.map(async task => {
    const version = await championOf(task);
    return [task, version ? await loadModel(task, version).catch(() => undefined) : undefined] as const;
  })));
  const semantic = doc.layout && doc.interpretation ? semanticItems(semanticCandidates(doc.interpretation.draft, doc.layout), doc.annotation) : [];
  return {
    meta: doc.meta,
    annotation: { ...doc.annotation, records },
    interpretation: doc.interpretation && {
      interpreter: doc.interpretation.interpreter, version: doc.interpretation.version, period: doc.interpretation.period, milliseconds: doc.interpretation.milliseconds,
      reviewIssues: doc.interpretation.reviewIssues, resolutionTasks: doc.interpretation.resolutionTasks, warnings: doc.interpretation.draft.warnings,
    },
    dateMentions: mentionViews(doc).map(m => ({ ...m, model: dateModel ? predict(dateModel, mentionInput(m)) : undefined })),
    sections: sectionViews(doc).map(s => ({ ...s, model: sectionModel ? predict(sectionModel, sectionInput(s)) : undefined })),
    semanticVersion,
    semantic: semantic.map(item => {
      const input = semanticModels.size && [...semanticModels.values()].some(Boolean) ? semanticInput(item, doc.layout!, doc.interpretation?.draft) : undefined;
      const models = input && item.candidate ? taskLabels(item.candidate.fact).flatMap(([task, baseline]) => {
        const model = semanticModels.get(task);
        if (!model) return [];
        try { return [{ task, baseline, ...predict(model, input) }]; } catch { return []; }
      }) : [];
      return { ...item, models };
    }),
    rows: options.rows === false ? undefined : doc.layout?.rows.map((r, index) => ({ ...r, index })),
    history: options.history ? await readHistory(docId) : undefined,
    models: { dateRole: dateChampion, sectionKind: sectionChampion },
  };
}

export async function semanticGradeView(docId: string, scenario: unknown) {
  const doc = await loadDocument(docId);
  if (!doc.annotation || !doc.layout || !doc.interpretation) throw new LabError('NOT_INTERPRETED', 'Run the queue before evaluating a grading scenario.');
  const items = semanticItems(semanticCandidates(doc.interpretation.draft, doc.layout), doc.annotation);
  return evaluateSemanticGrade(items.flatMap(item => {
    const observation = item.reviewed && item.verification !== 'disputed' ? item.reviewed.observation : item.candidate;
    return observation ? [{ id: item.id, observation }] : [];
  }), scenario);
}
