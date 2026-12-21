import type { LayoutFile } from './interpreters';
import { actorKey, type Actor, type Annotation, type LabEvidence, type ReviewOp, type SemanticEntry, type Verification } from './schemas';
import { fieldsForFact, type Observation } from './semanticSchema';
import type { SemanticCandidate } from './semanticCandidates';
import { LabError, stableHash } from './storage';

type SemanticOp = Extract<ReviewOp, {op: 'reviewSemantic'}>;

function snapshotSource(observation: Observation | null, layout: LayoutFile): LabEvidence[] {
  if (!observation) return [];
  const indexes = [...new Set([...observation.evidence,...Object.values(observation.fieldEvidence ?? {}).flatMap(field => field.evidence)]
    .map(ref => ref.row))].slice(0,100);
  return indexes.flatMap(rowIndex => {
    const row = layout.rows[rowIndex];
    return row ? [{ rowIndex,page:row.page,text:row.text.slice(0,6000),heading:row.heading?.slice(0,300),
      locator:row.locator?.slice(0,160), method:row.method,box:row.box }] : [];
  });
}

function revisionHash(observation: Observation | null) {
  // JSON persistence omits optional undefined values in generated observations.
  return stableHash(JSON.parse(JSON.stringify(observation)));
}

export function semanticVerification(entry?: SemanticEntry): Verification {
  if (!entry?.reviewed) return 'proposed';
  const hash = revisionHash(entry.reviewed.observation);
  const count = new Set(entry.verifiedBy.filter(s => s.valueHash === hash).map(s => actorKey(s.actor))).size;
  if (!count) return 'proposed';
  if (count > 1) return 'independently-validated';
  return entry.disputed ? 'disputed' : 'verified';
}

export function validateObservation(observation: Observation, layout: LayoutFile) {
  const evidence = [...observation.evidence, ...Object.values(observation.fieldEvidence ?? {}).flatMap(field => field.evidence)];
  for (const ref of evidence) {
    const row = layout.rows[ref.row];
    const cell = row?.cells[ref.cell ?? -1];
    if (!row || ref.cell !== undefined && !cell || ref.quote && !(cell?.text ?? row.text).includes(ref.quote)) {
      throw new LabError('INVALID_INPUT', `Evidence row ${ref.row} or its selected cell/quote does not match the source.`);
    }
  }
  for (const [name, field] of Object.entries(observation.fieldEvidence ?? {})) {
    if (!fieldsForFact(observation.fact.kind).includes(name)) throw new LabError('INVALID_INPUT', `Unknown fact field ${name}.`);
    if (!field.evidence.length && !field.note) throw new LabError('INVALID_INPUT', `Add evidence or explain the state of ${name}.`);
  }
  const fact = observation.fact;
  if (fact.kind === 'coverage' && fact.complete && fact.gaps?.length) throw new LabError('INVALID_INPUT', 'Complete coverage cannot have unresolved gaps.');
  if (fact.kind !== 'coverage' && !evidence.length && !observation.note) {
    throw new LabError('INVALID_INPUT', 'Select source evidence or explain why none applies.');
  }
  if (fact.kind === 'mention' && !observation.evidence.some(ref => (ref.cell === undefined ? layout.rows[ref.row].text : layout.rows[ref.row].cells[ref.cell].text).includes(fact.text))) {
    throw new LabError('INVALID_INPUT', 'An entity mention must occur verbatim in its evidence.');
  }
  if (fact.kind === 'relation' && fact.from === fact.to) throw new LabError('INVALID_INPUT', 'A relationship must link two distinct items.');
  if (fact.kind === 'time') {
    if (fact.date && fact.endDate && fact.date > fact.endDate) throw new LabError('INVALID_INPUT', 'The date range ends before it starts.');
    if (fact.date && fact.alternatives?.length) throw new LabError('INVALID_INPUT', 'A resolved date cannot also have competing alternatives.');
    if (fact.offsetDays !== undefined && !fact.relativeTo) throw new LabError('INVALID_INPUT', 'An offset needs the referenced activity or date.');
    if (['not-provided', 'not-applicable', 'unannounced'].includes(observation.state) && (fact.date || fact.endDate || fact.start || fact.end)) {
      throw new LabError('INVALID_INPUT', 'An absent or inapplicable time cannot have a resolved date or time.');
    }
  }
}

export function applySemanticReview(annotation: Annotation, op: SemanticOp, actor: Actor, verify: boolean, at: string,
  layout: LayoutFile, candidates: Map<string, Observation>) {
  if (op.observation) validateObservation(op.observation, layout);
  else if (!op.reason) throw new LabError('INVALID_INPUT', 'Explain why this candidate was rejected.');
  const entries = annotation.semantics ??= [];
  let entry = entries.find(current => current.id === op.id);
  if (!entry) {
    const original = candidates.get(op.id) ?? null;
    if (!original && !op.observation) throw new LabError('NOT_FOUND', `No semantic item ${op.id}.`);
    entry = { id: op.id, original, originalSource:snapshotSource(original,layout), proposals: [], verifiedBy: [] };
    entries.push(entry);
  }
  if ((op.id === 'coverage') !== (op.observation?.fact.kind === 'coverage') && op.observation !== null) {
    throw new LabError('INVALID_INPUT', 'Document completeness uses the reserved coverage item.');
  }
  const revision = { observation: op.observation, actor, at, source:snapshotSource(op.observation,layout), ...(op.reason ? { reason: op.reason } : {}) };
  const hash = revisionHash(op.observation);
  if (!verify) {
    entry.proposals = [...entry.proposals.filter(p => actorKey(p.actor) !== actorKey(actor)), revision].slice(-20);
    return;
  }
  if (entry.reviewed && revisionHash(entry.reviewed.observation) !== hash) {
    entry.disputed = entry.verifiedBy.some(s => actorKey(s.actor) !== actorKey(actor));
    entry.verifiedBy = [];
  }
  entry.reviewed = revision;
  if (!entry.verifiedBy.some(s => actorKey(s.actor) === actorKey(actor))) {
    entry.verifiedBy = [...entry.verifiedBy, { actor, at, valueHash: hash }].slice(-20);
  }
  if (entry.verifiedBy.length >= 2) delete entry.disputed;
  entry.proposals = entry.proposals.filter(p => revisionHash(p.observation) !== hash);
}

export function validateSemanticLinks(annotation: Annotation, candidates: Map<string, Observation>, ids: Set<string>, verify: boolean) {
  const entries = new Map(annotation.semantics?.map(entry => [entry.id, entry]));
  const known = new Set([...candidates.keys(), ...entries.keys(), ...annotation.records.filter(record => !record.deleted).map(r => r.id)]);
  for (const id of ids) {
    const entry = entries.get(id)!;
    const revisions = verify ? [entry.reviewed] : entry.proposals;
    for (const revision of revisions) {
      const fact = revision?.observation?.fact;
      if (!fact) continue;
      const refs = fact.kind === 'relation' ? [fact.from, fact.to] : fact.kind === 'time' ? [fact.subject,...(fact.relativeTo ? [fact.relativeTo] : [])]
        : fact.kind === 'grading' ? [...(fact.rule.members ?? []), ...('target' in fact.rule && fact.rule.target ? [fact.rule.target] : [])]
          : fact.kind === 'audit' ? fact.records ?? []
            : (fact.kind === 'assessment' || fact.kind === 'teaching') && fact.recordId ? [fact.recordId] : [];
      for (const ref of refs) if (!known.has(ref)) throw new LabError('INVALID_INPUT', `Semantic item ${id} refers to unknown item ${ref}.`);
    }
  }
}

export function semanticItems(candidates: SemanticCandidate[], annotation: Annotation) {
  const entries = new Map(annotation.semantics?.map(entry => [entry.id, entry]));
  const ids = new Set([...candidates.map(candidate => candidate.id), ...entries.keys()]);
  const originals = new Map(candidates.map(candidate => [candidate.id, candidate.observation]));
  return [...ids].map(id => {
    const entry = entries.get(id);
    const candidate = originals.get(id) ?? null;
    return { id, candidate, original: entry ? entry.original : candidate, originalSource:entry?.originalSource, reviewed: entry?.reviewed, proposals: entry?.proposals ?? [],
      verification: semanticVerification(entry), verifiedActors: entry?.verifiedBy.map(stamp => actorKey(stamp.actor)) ?? [] };
  });
}

export type SemanticItem = ReturnType<typeof semanticItems>[number];

