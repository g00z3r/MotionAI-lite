// Annotation operations with provenance, verification and an append-only
// revision log. Human and agent operators use exactly the same operations.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readAnnotation } from './corpus';
import { sameValue, valueHash } from './records';
import { readInterpretation, readLayout } from './interpreters';
import { semanticCandidates } from './semanticCandidates';
import { applySemanticReview, validateSemanticLinks } from './semanticReview';
import {
  actorKey, annotationSchema, opSchema, recordFields, recordKinds, verifyingActor,
  type Actor, type AnnotatedRecord, type Annotation, type AnnotationStatus, type FailureCategory, type ReviewOp, type Verification,
} from './schemas';
import { LabError, appendJsonl, docDir, now, readJsonl, withLock, writeJson } from './storage';

export type ReviewMode = 'verify' | 'propose';
/** Agents propose by default; they verify only when asked explicitly. External AI and automatic actors can never verify. */
export function resolveMode(actor: Actor, requested?: ReviewMode): ReviewMode {
  if (!verifyingActor(actor)) {
    if (requested === 'verify') throw new LabError('NOT_ALLOWED', `${actorKey(actor)} cannot verify labels; its changes are stored as proposals.`);
    return 'propose';
  }
  return requested ?? (actor.type === 'human' ? 'verify' : 'propose');
}

const fieldCategory: Record<string, FailureCategory> = {
  dueDate: 'date', releaseDate: 'date', startDate: 'date', endDate: 'date', weightPercent: 'weight', itemWeight: 'weight', count: 'weight',
  title: 'title', courseName: 'identity', courseCode: 'identity', term: 'identity', mode: 'gradingPolicy', executable: 'gradingPolicy',
  selection: 'gradingPolicy', schemeCount: 'gradingPolicy', name: 'contact', role: 'contact', email: 'contact', office: 'contact',
  weekdays: 'schedule', startTime: 'schedule', endTime: 'schedule', location: 'schedule', kind: 'other', deadlineStatus: 'date', optional: 'other',
};

const addCategory = (record: AnnotatedRecord, category: FailureCategory) => {
  record.failureCategory = [...new Set([...(record.failureCategory ?? []), category])];
};

/** Verification level of a record's current value. */
export function verificationOf(record: AnnotatedRecord): Verification {
  const hash = valueHash(record);
  const stamps = record.verifiedBy.filter(s => s.valueHash === hash);
  const distinct = new Set(stamps.map(s => actorKey(s.actor))).size;
  if (!distinct) return 'proposed';
  const legacyAgrees = (record.checks ?? []).filter(c => c.actor.type === 'legacy-fixture'
    && Object.entries(c.values).every(([field, value]) => sameValue(field, value, record.value[field]))).length;
  if (record.disputed && distinct < 2) return 'disputed';
  return distinct + (legacyAgrees ? 1 : 0) >= 2 ? 'independently-validated' : 'verified';
}
export const verificationRank: Record<Verification, number> = { disputed: -1, proposed: 0, verified: 1, 'independently-validated': 2 };

function stampIfReviewed(record: AnnotatedRecord, actor: Actor, at: string) {
  if (Object.values(record.fields).some(s => s === 'pending')) return;
  const hash = valueHash(record);
  record.verifiedBy = record.verifiedBy.filter(s => s.valueHash === hash);
  if (!record.verifiedBy.some(s => actorKey(s.actor) === actorKey(actor))) record.verifiedBy.push({ actor, at, valueHash: hash });
  if (new Set(record.verifiedBy.map(s => actorKey(s.actor))).size >= 2) delete record.disputed;
}

/** A verifying actor changing a value someone else verified creates a dispute until another actor agrees. */
function noteChange(record: AnnotatedRecord, actor: Actor) {
  const hash = valueHash(record);
  if (record.verifiedBy.some(s => s.valueHash === hash && actorKey(s.actor) !== actorKey(actor))) record.disputed = true;
}

export function documentStatus(annotation: Annotation): AnnotationStatus {
  if (annotation.flags.some(f => !f.resolved)) return 'flagged';
  if (annotation.rev === 0) return 'unreviewed';
  const live = annotation.records.filter(r => !r.deleted);
  const complete = recordKinds.every(k => annotation.coverage[k])
    && live.every(r => !Object.values(r.fields).includes('pending') && !r.proposedDeletion);
  return complete ? 'complete' : 'in-progress';
}

function findRecord(annotation: Annotation, id: string) {
  const record = annotation.records.find(r => r.id === id);
  if (!record) throw new LabError('NOT_FOUND', `No record ${id} in ${annotation.docId}.`);
  return record;
}
function checkField(record: AnnotatedRecord, field: string) {
  if (!recordFields[record.kind].includes(field)) throw new LabError('INVALID_INPUT', `${record.kind} records have no field ${field}. Fields: ${recordFields[record.kind].join(', ')}.`);
}

function applyOp(annotation: Annotation, op: ReviewOp, actor: Actor, mode: ReviewMode, at: string) {
  const verify = mode === 'verify';
  const labelUpsert = (list: Annotation['sections'] | Annotation['dateMentions'], id: string, label: string) => {
    const existing = list.find(l => l.id === id) as { label: string; verifiedBy: Annotation['sections'][number]['verifiedBy']; actor: Actor; at: string } | undefined;
    const stamp = { actor, at, valueHash: label };
    if (existing && existing.label === label) {
      if (verify && !existing.verifiedBy.some(s => actorKey(s.actor) === actorKey(actor))) existing.verifiedBy.push(stamp);
      return;
    }
    if (!verify && existing?.verifiedBy.length) return;
    const next = { id, label, actor, at, verifiedBy: verify ? [stamp] : [] };
    if (existing) Object.assign(existing, next); else (list as typeof next[]).push(next);
  };
  switch (op.op) {
    case 'approveField': case 'approveRecord': {
      const record = findRecord(annotation, op.recordId);
      const fields = op.op === 'approveField' ? [op.field] : recordFields[record.kind];
      fields.forEach(f => checkField(record, f));
      if (!verify) {
        record.checks = [...(record.checks ?? []), { actor, at, values: Object.fromEntries(fields.map(f => [f, record.value[f] ?? null])) }].slice(-20);
        return;
      }
      for (const f of fields) if (record.fields[f] === 'pending' || op.op === 'approveField' && record.fields[f] === 'ambiguous') record.fields[f] = 'approved';
      if (record.proposedDeletion && op.op === 'approveRecord') delete record.proposedDeletion;
      stampIfReviewed(record, actor, at);
      return;
    }
    case 'correctField': {
      const record = findRecord(annotation, op.recordId);
      checkField(record, op.field);
      const before = record.value[op.field] ?? null;
      if (sameValue(op.field, before, op.value) && JSON.stringify(before) === JSON.stringify(op.value)) {
        if (verify) { if (record.fields[op.field] === 'pending') record.fields[op.field] = 'approved'; stampIfReviewed(record, actor, at); }
        return;
      }
      if (!verify && record.verifiedBy.length) {
        applyOp(annotation, { op: 'addCheck', recordId: op.recordId, values: { [op.field]: op.value }, note: 'Proposed correction' }, actor, mode, at);
        return;
      }
      if (verify) noteChange(record, actor);
      record.value[op.field] = op.value;
      record.lastEditedBy = actor;
      const proposed = record.proposed?.[op.field] ?? null;
      // A correction that only restates the proposal (formatting, vocabulary) confirms the interpreter rather than fixing it.
      const backToProposal = !!record.proposed && sameValue(op.field, proposed, op.value);
      record.fields[op.field] = verify ? (backToProposal ? 'approved' : 'corrected') : 'pending';
      if (!verify) record.notes = { ...record.notes, [op.field]: `Suggested by ${actorKey(actor)}` };
      if (record.origin === 'interpreter' && !backToProposal) {
        const swapped = (op.field === 'releaseDate' && record.proposed?.dueDate === op.value) || (op.field === 'dueDate' && op.value === null && record.proposed?.dueDate && record.value.releaseDate === record.proposed.dueDate);
        addCategory(record, swapped ? 'date-role' : fieldCategory[op.field] ?? 'other');
      }
      record.verifiedBy = record.verifiedBy.filter(s => s.valueHash === valueHash(record));
      if (verify) stampIfReviewed(record, actor, at);
      return;
    }
    case 'markAmbiguous': {
      const record = findRecord(annotation, op.recordId);
      checkField(record, op.field);
      record.notes = { ...record.notes, [op.field]: (verify ? '' : `Suggested ambiguous by ${actorKey(actor)}: `) + (op.note ?? 'Genuinely ambiguous in the source.') };
      if (verify) { record.fields[op.field] = 'ambiguous'; stampIfReviewed(record, actor, at); }
      return;
    }
    case 'addRecord': {
      const id = op.id ?? `added-${randomUUID().slice(0, 8)}`;
      if (annotation.records.some(r => r.id === id)) throw new LabError('CONFLICT', `Record ${id} already exists.`);
      if (op.parentRecordId) findRecord(annotation, op.parentRecordId);
      const value = Object.fromEntries(recordFields[op.kind].map(f => [f, op.value[f] ?? null]));
      const unknown = Object.keys(op.value).filter(f => !recordFields[op.kind].includes(f));
      if (unknown.length) throw new LabError('INVALID_INPUT', `${op.kind} records have no field(s) ${unknown.join(', ')}.`);
      const record: AnnotatedRecord = {
        id, kind: op.kind, origin: 'added', proposed: null, value, evidence: op.evidence, parentRecordId: op.parentRecordId ?? null,
        fields: Object.fromEntries(recordFields[op.kind].map(f => [f, verify ? 'approved' as const : 'pending' as const])),
        failureCategory: ['missed'], createdBy: actor, lastEditedBy: actor, verifiedBy: [],
      };
      if (verify) stampIfReviewed(record, actor, at);
      annotation.records.push(record);
      return;
    }
    case 'deleteRecord': {
      const record = findRecord(annotation, op.recordId);
      if (!verify) { record.proposedDeletion = { reason: op.reason, actor }; return; }
      noteChange(record, actor);
      record.deleted = { reason: op.reason, ...(op.note ? { note: op.note } : {}) };
      delete record.proposedDeletion;
      if (record.origin === 'interpreter') addCategory(record, op.reason);
      for (const f of Object.keys(record.fields)) if (record.fields[f] === 'pending') record.fields[f] = 'approved';
      record.lastEditedBy = actor;
      stampIfReviewed(record, actor, at);
      return;
    }
    case 'restoreRecord': {
      const record = findRecord(annotation, op.recordId);
      if (!verify) throw new LabError('NOT_ALLOWED', 'Restoring a record requires a verifying actor.');
      noteChange(record, actor);
      delete record.deleted;
      record.failureCategory = record.failureCategory?.filter(c => c !== 'fabricated' && c !== 'duplicate' && c !== 'irrelevant');
      stampIfReviewed(record, actor, at);
      return;
    }
    case 'setParent': {
      const record = findRecord(annotation, op.recordId);
      if (!verify && record.verifiedBy.length) throw new LabError('NOT_ALLOWED', 'A verified parent link requires semantic proposal review or verification.');
      if (op.parentRecordId) {
        const parent = findRecord(annotation, op.parentRecordId);
        if (parent.kind !== 'group' || parent.id === record.id) throw new LabError('INVALID_INPUT', 'A parent must be a different group record.');
      }
      if (verify) noteChange(record, actor);
      record.parentRecordId = op.parentRecordId;
      if (record.origin === 'interpreter') addCategory(record, 'relationship');
      record.verifiedBy = record.verifiedBy.filter(s => s.valueHash === valueHash(record));
      if (verify) stampIfReviewed(record, actor, at);
      return;
    }
    case 'setEvidence': {
      const record = findRecord(annotation, op.recordId);
      if (!verify && record.verifiedBy.length) throw new LabError('NOT_ALLOWED', 'Verified evidence requires semantic proposal review or verification.');
      record.evidence = op.evidence;
      return;
    }
    case 'setFailureCategory': findRecord(annotation, op.recordId).failureCategory = op.categories; return;
    case 'addCheck': {
      const record = findRecord(annotation, op.recordId);
      Object.keys(op.values).forEach(f => checkField(record, f));
      record.checks = [...(record.checks ?? []), { actor, at, values: op.values, ...(op.note ? { note: op.note } : {}) }].slice(-20);
      return;
    }
    case 'setCoverage':
      if (!verify) throw new LabError('NOT_ALLOWED', 'Only a verifying actor can confirm that no records of a kind are missing.');
      annotation.coverage[op.kind] = op.reviewed;
      return;
    case 'approveDocument':
      if (!verify) throw new LabError('NOT_ALLOWED', 'Only a verifying actor can approve a whole document.');
      for (const record of annotation.records) {
        if (record.deleted) continue;
        for (const f of Object.keys(record.fields)) if (record.fields[f] === 'pending') record.fields[f] = 'approved';
        delete record.proposedDeletion;
        stampIfReviewed(record, actor, at);
      }
      for (const kind of recordKinds) annotation.coverage[kind] = true;
      return;
    case 'flagDocument': annotation.flags.push({ actor, at, note: op.note }); return;
    case 'resolveFlags': annotation.flags.forEach(f => { f.resolved = true; }); return;
    case 'labelSection': labelUpsert(annotation.sections, op.id, op.label); return;
    case 'labelDateMention': labelUpsert(annotation.dateMentions, op.id, op.label); return;
  }
}

export interface PatchResult { docId: string; rev: number; status: AnnotationStatus; applied: number; mode: ReviewMode }

/** Validate and apply ops atomically. `baseRev` guards against concurrent edits. */
export async function applyPatch(docId: string, patch: { baseRev?: number; ops: unknown[] }, actor: Actor, requestedMode?: ReviewMode): Promise<PatchResult> {
  const mode = resolveMode(actor, requestedMode);
  const ops = patch.ops.map((op, index) => {
    const parsed = opSchema.safeParse(op);
    if (!parsed.success) throw new LabError('INVALID_INPUT', `Operation ${index + 1} is invalid: ${parsed.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    return parsed.data;
  });
  return withLock(async () => {
    const annotation = await readAnnotation(docId);
    if (!annotation) throw new LabError('NOT_INTERPRETED', `Document ${docId} has not been interpreted yet. Run the queue first.`);
    if (patch.baseRev !== undefined && patch.baseRev !== annotation.rev) {
      throw new LabError('CONFLICT', `Document ${docId} changed (rev ${annotation.rev}, you sent ${patch.baseRev}). Reload and reapply.`, { rev: annotation.rev });
    }
    const working = structuredClone(annotation);
    const semanticIds = new Set(ops.flatMap(op => op.op === 'reviewSemantic' ? [op.id] : []));
    const layout = semanticIds.size ? await readLayout(docId) : undefined;
    const interpretation = layout ? await readInterpretation(docId)
      ?? (annotation.baseInterpretation ? await readInterpretation(docId, annotation.baseInterpretation.interpreter, annotation.baseInterpretation.version) : undefined) : undefined;
    if (semanticIds.size && !layout) throw new LabError('NOT_INTERPRETED', 'Semantic review requires extracted source rows.');
    const candidates = new Map(interpretation && layout ? semanticCandidates(interpretation.draft, layout).map(c => [c.id, c.observation]) : []);
    const snapshot = (target?: string, semantic = false) => target ? structuredClone(semantic
      ? working.semantics?.find(e => e.id === target) ?? null
      : working.records.find(r => r.id === target) ?? working.sections.find(s => s.id === target) ?? working.dateMentions.find(d => d.id === target) ?? null) : null;
    const at = now();
    const log = [];
    for (const op of ops) {
      const target = 'recordId' in op ? op.recordId : 'id' in op ? op.id : undefined;
      const semantic = op.op === 'reviewSemantic' || op.op === 'dismissSemanticProposal';
      const before = snapshot(target, semantic);
      if (op.op === 'reviewSemantic') applySemanticReview(working, op, actor, mode === 'verify', at, layout!, candidates);
      else if (op.op === 'dismissSemanticProposal') {
        if (mode !== 'verify') throw new LabError('NOT_ALLOWED', 'Only a verifying actor can dismiss a proposal.');
        const entry = working.semantics?.find(e => e.id === op.id);
        if (!entry?.proposals.some(p => actorKey(p.actor) === actorKey(op.actor))) throw new LabError('NOT_FOUND', 'The proposal has already been resolved.');
        entry.proposals = entry.proposals.filter(p => actorKey(p.actor) !== actorKey(op.actor));
      }
      else applyOp(working, op, actor, mode, at);
      working.rev++;
      const afterTarget = op.op === 'addRecord' ? working.records[working.records.length - 1]?.id : target;
      log.push({ rev: working.rev, at, actor, mode, op, target: afterTarget ?? null, before, after: snapshot(afterTarget, semantic) });
    }
    if (semanticIds.size) validateSemanticLinks(working, candidates, semanticIds, mode === 'verify');
    working.status = documentStatus(working);
    working.updatedAt = at;
    const valid = annotationSchema.parse(working);
    // Log first: a crash between the two writes leaves an extra log line, never a silent edit.
    await appendJsonl(join(docDir(docId), 'annotation.log.jsonl'), log);
    await writeJson(join(docDir(docId), 'annotation.json'), valid);
    return { docId, rev: valid.rev, status: valid.status, applied: ops.length, mode };
  });
}

export const readHistory = (docId: string) => readJsonl<{ rev: number; at: string; actor: Actor; mode: ReviewMode; op: ReviewOp; target: string | null }>(join(docDir(docId), 'annotation.log.jsonl'));
