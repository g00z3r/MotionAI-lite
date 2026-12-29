// Derives task examples and gold document records from one reviewed document.
// Shared by dataset builds, the review view and prioritization.
import { readAnnotation, readMeta } from './corpus';
import { readInterpretation, readLayout, type InterpretationFile, type LayoutFile, type Period } from './interpreters';
import { draftRecords, type DraftRecord } from './records';
import { verificationOf, verificationRank } from './review';
import { actorKey, type Annotation, type DateRole, type DocumentMeta, type SectionKind, type Verification } from './schemas';
import { baselineDateRole, dateMentions, deriveDateRole, mentionInput, type DateMention, type DateRoleInput } from './tasks/dateRole';
import { ruleSectionKind, sectionBlocks, sectionInput, type SectionBlock, type SectionInput } from './tasks/sectionKind';
import { verificationFromStamps, type LabelSource } from './tasks/common';
import { semanticCandidates } from './semanticCandidates';
import { semanticItems } from './semanticReview';
import { reviewedTaskLabel, semanticInput, taskLabels, type SemanticInput } from './tasks/semantic';

export interface LabelPolicy { minVerification: 'verified' | 'independently-validated'; requireHuman: boolean }
export const defaultPolicy: LabelPolicy = { minVerification: 'verified', requireHuman: false };

export interface Example<I> { id: string; docId: string; task: string; label: string; baseline: string; labelSource: LabelSource; input: I; failureCategory?: string[] }

export interface LoadedDocument {
  meta: DocumentMeta; annotation?: Annotation; layout?: LayoutFile; interpretation?: InterpretationFile; period?: Period;
}
export async function loadDocument(docId: string): Promise<LoadedDocument> {
  const meta = await readMeta(docId);
  const annotation = await readAnnotation(docId);
  const layout = await readLayout(docId);
  const interpretation = await readInterpretation(docId)
    ?? (annotation?.baseInterpretation ? await readInterpretation(docId, annotation.baseInterpretation.interpreter, annotation.baseInterpretation.version) : undefined);
  return { meta, annotation, layout, interpretation, period: interpretation?.period ?? meta.academicPeriod?.value };
}

const passes = (source: LabelSource, policy: LabelPolicy) =>
  verificationRank[source.verification] >= verificationRank[policy.minVerification]
  && (!policy.requireHuman || source.actors.some(a => a.startsWith('human:')));

const minVerification = (levels: Verification[]): Verification =>
  levels.length ? levels.reduce((a, b) => verificationRank[a] <= verificationRank[b] ? a : b) : 'verified';

export interface MentionView extends DateMention { gold?: { label: DateRole; source: LabelSource }; baseline: DateRole }
export interface SectionView extends SectionBlock { gold?: { label: SectionKind; source: LabelSource }; proposed: SectionKind }

/** Date mentions with derived/explicit gold labels and the interpreter baseline. */
export function mentionViews(doc: LoadedDocument): MentionView[] {
  if (!doc.layout || !doc.period) return [];
  const mentions = dateMentions(doc.layout, doc.period, doc.interpretation?.draft.details?.term ?? doc.meta.term?.value);
  const draft: DraftRecord[] = doc.interpretation ? draftRecords(doc.interpretation.draft, doc.layout.rows) : [];
  const annotation = doc.annotation;
  const live = annotation?.records.filter(r => !r.deleted) ?? [];
  const dated = live.filter(r => r.kind === 'assessment' || r.kind === 'activity' || r.kind === 'exception');
  const complete = !!annotation && ['assessment', 'activity', 'exception', 'group'].every(k => annotation.coverage[k as 'assessment'])
    && dated.every(r => verificationRank[verificationOf(r)] >= 1);
  const verified = live.filter(r => verificationRank[verificationOf(r)] >= 1);
  const mentionIds = new Set(mentions.map(m => m.id));
  return mentions.map(mention => {
    const baseline = baselineDateRole(mention, draft);
    let explicit = annotation?.dateMentions.find(d => d.id === mention.id);
    // Backward-compatible match for previously verified labels saved before upstream week-number / 2-digit-year fixes:
    // matches an unmatched explicit label on the exact same row whose month matches and whose day or 2-digit year equals this mention's day.
    if (!explicit && annotation?.dateMentions.length) {
      const [, mMonth, mDay] = mention.date.split('-');
      const rowMentionCount = mentions.filter(m => m.rowIndex === mention.rowIndex).length;
      const candidates = annotation.dateMentions.filter(d => {
        if (mentionIds.has(d.id)) return false;
        const colon = d.id.indexOf(':');
        if (colon < 0 || Number(d.id.slice(0, colon)) !== mention.rowIndex) return false;
        const [dYear, dMonth, dDay] = d.id.slice(colon + 1).split('-');
        return dMonth === mMonth && (dDay === mDay || dYear?.slice(2) === mDay || rowMentionCount === 1);
      });
      if (candidates.length === 1) explicit = candidates[0];
    }
    if (explicit) {
      return { ...mention, baseline, gold: { label: explicit.label, source: { kind: 'explicit', verification: verificationFromStamps(explicit.verifiedBy), actors: [...new Set(explicit.verifiedBy.map(s => actorKey(s.actor)))] } } };
    }
    const derived = annotation ? deriveDateRole(mention, verified, complete) : undefined;
    if (!derived) return { ...mention, baseline };
    const contributing = derived.records.length ? verified.filter(r => derived.records.includes(r.id)) : dated;
    const ambiguous = contributing.some(r => ['dueDate', 'releaseDate', 'startDate', 'endDate'].some(f => r.fields[f] === 'ambiguous'));
    if (ambiguous) return { ...mention, baseline };
    const source: LabelSource = {
      kind: 'derived', verification: minVerification(contributing.map(verificationOf)), records: derived.records,
      actors: [...new Set(contributing.flatMap(r => r.verifiedBy.map(s => actorKey(s.actor))))],
    };
    return { ...mention, baseline, gold: { label: derived.label, source } };
  });
}

export function sectionViews(doc: LoadedDocument): SectionView[] {
  if (!doc.layout) return [];
  return sectionBlocks(doc.layout).map(block => {
    const proposed = ruleSectionKind(block);
    const explicit = doc.annotation?.sections.find(s => s.id === block.id);
    return explicit
      ? { ...block, proposed, gold: { label: explicit.label, source: { kind: 'explicit' as const, verification: verificationFromStamps(explicit.verifiedBy), actors: [...new Set(explicit.verifiedBy.map(s => actorKey(s.actor)))] } } }
      : { ...block, proposed };
  });
}

export function documentExamples(doc: LoadedDocument, policy: LabelPolicy = defaultPolicy, includeSourceAssessments = false) {
  const dateRole: Example<DateRoleInput>[] = mentionViews(doc).filter(m => m.gold && passes(m.gold.source, policy)).map(m => ({
    id: `${doc.meta.docId}:${m.id}`, docId: doc.meta.docId, task: 'date-role', label: m.gold!.label, baseline: m.baseline,
    labelSource: m.gold!.source, input: mentionInput(m),
  }));
  const sectionKind: Example<SectionInput>[] = sectionViews(doc).filter(s => s.gold && passes(s.gold.source, policy)).map(s => ({
    id: `${doc.meta.docId}:${s.id}`, docId: doc.meta.docId, task: 'section-kind', label: s.gold!.label, baseline: s.proposed,
    labelSource: s.gold!.source, input: sectionInput(s),
  }));
  const semantic: Example<SemanticInput>[] = [];
  if (doc.layout && doc.annotation && doc.interpretation) {
    const items = semanticItems(semanticCandidates(doc.interpretation.draft, doc.layout), doc.annotation);
    for (const item of items) {
      if (!item.reviewed) continue;
      const source: LabelSource = { kind: 'explicit', verification: item.verification, actors: item.verifiedActors };
      if (!passes(source, policy)) continue;
      if (item.reviewed.source?.some(ref => ref.rowIndex !== undefined && doc.layout?.rows[ref.rowIndex]?.text.slice(0,6000) !== ref.text)) continue;
      const observation = item.reviewed.observation;
      const refs = observation?.evidence;
      const anchor = refs?.[0];
      const row = anchor && doc.layout.rows[anchor.row];
      const text = row && (anchor?.cell === undefined ? row.text : row.cells[anchor.cell]?.text);
      if (!item.candidate && includeSourceAssessments && !item.original && observation?.fact.kind === 'assessment' && text && refs?.length) {
        const label = reviewedTaskLabel('assessment-type', item);
        // Train on the source features of missed work. The reviewer's title and
        // type cannot become input features, and validation still uses generated candidates.
        const input = semanticInput({...item, candidate:{state:'explicit', evidence:refs,
          fact:{kind:'assessment', title:text.slice(0, 200), type:'other'}}}, doc.layout, doc.interpretation.draft);
        if (label && input) semantic.push({id:`${doc.meta.docId}:${item.id}`, docId:doc.meta.docId,
          task:'assessment-type', label, baseline:'other', labelSource:source, input});
      }
      if (!item.candidate) continue;
      const input = semanticInput(item, doc.layout, doc.interpretation.draft);
      if (!input) continue;
      for (const [task, baseline] of taskLabels(item.candidate.fact)) {
        const label = reviewedTaskLabel(task, item);
        if (!label) continue;
        semantic.push({ id: `${doc.meta.docId}:${item.id}`, docId: doc.meta.docId, task, label, baseline, labelSource: source, input });
      }
    }
  }
  return { dateRole, sectionKind, semantic };
}

/** Gold records of a complete document, for document-level interpreter evaluation. */
export function goldDocument(doc: LoadedDocument, policy: LabelPolicy = defaultPolicy) {
  const annotation = doc.annotation;
  if (!annotation) return undefined;
  const records = annotation.records.map(r => ({
    id: r.id, kind: r.kind, origin: r.origin, deleted: r.deleted?.reason ?? null, value: r.value, fields: r.fields,
    parentRecordId: r.parentRecordId ?? null, evidence: r.evidence, verification: verificationOf(r),
    actors: [...new Set(r.verifiedBy.map(s => actorKey(s.actor)))], failureCategory: r.failureCategory ?? [],
  }));
  const allPass = records.every(r => passes({ kind: 'derived', verification: r.verification, actors: r.actors }, policy));
  const semantic = semanticItems([],annotation).flatMap(item => item.reviewed &&
    passes({ kind:'explicit',verification:item.verification,actors:item.verifiedActors },policy)
    ? [{ id:item.id,observation:item.reviewed.observation,verification:item.verification }] : []);
  return { docId: annotation.docId, status: annotation.status, coverage: annotation.coverage, usable: annotation.status === 'complete' && allPass, records,
    ...(semantic.length ? { semantic: { annotationRev:annotation.rev, items:semantic } } : {}) };
}
export type GoldDocument = NonNullable<ReturnType<typeof goldDocument>>;
