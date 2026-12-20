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

export async function reviewView(docId: string, options: { rows?: boolean; history?: boolean } = {}) {
  const doc = await loadDocument(docId);
  if (!doc.annotation) throw new LabError('NOT_INTERPRETED', `Document ${docId} has not been interpreted yet. Run the queue first.`);
  const [dateChampion, sectionChampion] = await Promise.all([championOf('date-role'), championOf('section-kind')]);
  const dateModel = dateChampion ? await loadModel('date-role', dateChampion).catch(() => undefined) : undefined;
  const sectionModel = sectionChampion ? await loadModel('section-kind', sectionChampion).catch(() => undefined) : undefined;
  const records = doc.annotation.records.map(r => ({ ...r, verification: verificationOf(r) }));
  return {
    meta: doc.meta,
    annotation: { ...doc.annotation, records },
    interpretation: doc.interpretation && {
      interpreter: doc.interpretation.interpreter, version: doc.interpretation.version, period: doc.interpretation.period, milliseconds: doc.interpretation.milliseconds,
      reviewIssues: doc.interpretation.reviewIssues, resolutionTasks: doc.interpretation.resolutionTasks, warnings: doc.interpretation.draft.warnings,
    },
    dateMentions: mentionViews(doc).map(m => ({ ...m, model: dateModel ? predict(dateModel, mentionInput(m)) : undefined })),
    sections: sectionViews(doc).map(s => ({ ...s, model: sectionModel ? predict(sectionModel, sectionInput(s)) : undefined })),
    rows: options.rows === false ? undefined : doc.layout?.rows.map((r, index) => ({ index, page: r.page, text: r.text, box: r.box, heading: r.heading, method: r.method, locator: r.locator })),
    history: options.history ? await readHistory(docId) : undefined,
    models: { dateRole: dateChampion, sectionKind: sectionChampion },
  };
}
