// Versioned Training Lab schemas. Every persisted file carries `schemaVersion`;
// readers pass through `migrate()` (migrations.ts) before validation.
import { z } from 'zod';
import { observationSchema, semanticIdSchema, semanticTasks } from './semanticSchema';

export const LAB_SCHEMA_VERSION = 1;

export const actorTypes = ['human', 'agent', 'automatic', 'external-ai', 'legacy-fixture'] as const;
export const actorSchema = z.object({ type: z.enum(actorTypes), id: z.string().trim().min(1).max(80).regex(/^[\w.@-]+$/) }).strict();
export type Actor = z.infer<typeof actorSchema>;
export const actorKey = (actor: Actor) => `${actor.type}:${actor.id}`;
export function parseActor(value: string): Actor {
  const at = value.indexOf(':');
  return actorSchema.parse(at < 0 ? { type: value, id: 'default' } : { type: value.slice(0, at), id: value.slice(at + 1) });
}
/** Only these actor types can verify a label. Others only propose. */
export const verifyingActor = (actor: Actor) => actor.type === 'human' || actor.type === 'agent';

export const verificationLevels = ['proposed', 'verified', 'independently-validated', 'disputed'] as const;
export type Verification = typeof verificationLevels[number];

export const evidenceSchema = z.object({
  page: z.number().int().min(1).max(500),
  text: z.string().max(6000),
  heading: z.string().max(300).optional(),
  method: z.enum(['row', 'table', 'paragraph', 'manual']),
  locator: z.string().max(160).optional(),
  box: z.object({ x: z.number(), y: z.number(), width: z.number().nonnegative(), height: z.number().nonnegative() }).optional(),
  rowIndex: z.number().int().nonnegative().optional(),
}).strip();
export type LabEvidence = z.infer<typeof evidenceSchema>;

export const recordKinds = ['identity', 'assessment', 'group', 'gradingPolicy', 'contact', 'activity', 'exception'] as const;
export type RecordKind = typeof recordKinds[number];

/** Fields reviewed for each record kind. Values are JSON scalars or arrays. */
export const recordFields: Record<RecordKind, readonly string[]> = {
  identity: ['courseCode', 'courseName', 'term'],
  assessment: ['title', 'dueDate', 'releaseDate', 'weightPercent', 'deadlineStatus', 'optional'],
  group: ['title', 'weightPercent', 'count', 'itemWeight'],
  gradingPolicy: ['mode', 'executable', 'selection', 'schemeCount'],
  contact: ['name', 'role', 'email', 'office'],
  activity: ['kind', 'title', 'weekdays', 'startTime', 'endTime', 'startDate', 'endDate', 'location'],
  exception: ['title', 'startDate', 'endDate', 'kind'],
};

export const fieldStatuses = ['pending', 'approved', 'corrected', 'ambiguous'] as const;
export type FieldStatus = typeof fieldStatuses[number];

export const failureCategories = ['date', 'date-role', 'weight', 'title', 'relationship', 'gradingPolicy', 'contact', 'identity',
  'duplicate', 'fabricated', 'irrelevant', 'missed', 'schedule', 'section', 'other'] as const;
/** Why a record was removed: not in the source, a repeat of another record, or present in the source but not a course record of this kind (e.g. a university service email listed as a course contact). */
export const deleteReasons = ['fabricated', 'duplicate', 'irrelevant'] as const;
export type FailureCategory = typeof failureCategories[number];

const scalar = z.union([z.string().max(2000), z.number(), z.boolean(), z.null(), z.array(z.union([z.string().max(200), z.number()])).max(50)]);
export const recordValueSchema = z.record(z.string().max(40), scalar);
export type RecordValue = z.infer<typeof recordValueSchema>;

const stamp = z.object({ actor: actorSchema, at: z.string(), valueHash: z.string() }).strict();
const semanticRevision = z.object({
  observation: observationSchema.nullable(), actor: actorSchema, at: z.string(),
  reason: z.string().min(1).max(1000).optional(),
  source: z.array(evidenceSchema).max(100).optional(),
}).strict();
export const semanticEntrySchema = z.object({
  id: semanticIdSchema,
  original: observationSchema.nullable(),
  originalSource: z.array(evidenceSchema).max(100).optional(),
  reviewed: semanticRevision.optional(),
  proposals: z.array(semanticRevision).max(20),
  verifiedBy: z.array(stamp).max(20),
  disputed: z.boolean().optional(),
}).strict();
export type SemanticEntry = z.infer<typeof semanticEntrySchema>;
export const annotatedRecordSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(recordKinds),
  origin: z.enum(['interpreter', 'added']),
  proposed: recordValueSchema.nullable(),
  value: recordValueSchema,
  fields: z.record(z.string(), z.enum(fieldStatuses)),
  notes: z.record(z.string(), z.string().max(1000)).optional(),
  deleted: z.object({ reason: z.enum(deleteReasons), note: z.string().max(1000).optional() }).optional(),
  proposedDeletion: z.object({ reason: z.enum(deleteReasons), actor: actorSchema }).optional(),
  evidence: z.array(evidenceSchema).max(30),
  parentRecordId: z.string().max(80).nullable().optional(),
  failureCategory: z.array(z.enum(failureCategories)).max(10).optional(),
  createdBy: actorSchema,
  lastEditedBy: actorSchema,
  /** Verifying actors (human/agent) who confirmed the current value. */
  verifiedBy: z.array(stamp).max(20),
  /** Independent proposals/checks (legacy fixtures, external AI) that agree or disagree with the current value. */
  checks: z.array(z.object({ actor: actorSchema, at: z.string(), values: recordValueSchema, note: z.string().max(500).optional() }).strict()).max(20).optional(),
  disputed: z.boolean().optional(),
  confidence: z.number().min(0).max(1).optional(),
}).strict();
export type AnnotatedRecord = z.infer<typeof annotatedRecordSchema>;

export const sectionKinds = ['course-info', 'contacts', 'schedule', 'assessments', 'grading-policy', 'topics-readings', 'policies-admin', 'other'] as const;
export type SectionKind = typeof sectionKinds[number];
export const dateRoles = ['deadline', 'release', 'teaching-schedule', 'other'] as const;
export type DateRole = typeof dateRoles[number];

const explicitLabel = <T extends z.ZodTypeAny>(label: T) => z.object({
  id: z.string().max(80), label, actor: actorSchema, at: z.string(), verifiedBy: z.array(stamp).max(20),
}).strict();
export const sectionLabelSchema = explicitLabel(z.enum(sectionKinds));
export const dateLabelSchema = explicitLabel(z.enum(dateRoles));

export const annotationStatuses = ['unreviewed', 'in-progress', 'complete', 'flagged'] as const;
export type AnnotationStatus = typeof annotationStatuses[number];

export const annotationSchema = z.object({
  schemaVersion: z.literal(LAB_SCHEMA_VERSION),
  docId: z.string(),
  rev: z.number().int().nonnegative(),
  status: z.enum(annotationStatuses),
  baseInterpretation: z.object({ interpreter: z.string(), version: z.string(), hash: z.string() }).nullable(),
  coverage: z.record(z.enum(recordKinds), z.boolean()),
  records: z.array(annotatedRecordSchema).max(1000),
  sections: z.array(sectionLabelSchema).max(2000),
  dateMentions: z.array(dateLabelSchema).max(4000),
  semantics: z.array(semanticEntrySchema).max(12000).optional(),
  flags: z.array(z.object({ actor: actorSchema, at: z.string(), note: z.string().max(2000), resolved: z.boolean().optional() }).strict()).max(100),
  updatedAt: z.string(),
}).strict();
export type Annotation = z.infer<typeof annotationSchema>;

const inferred = <T extends z.ZodTypeAny>(value: T) => z.object({ value, source: z.enum(['inferred', 'confirmed']) }).strict();
export const documentMetaSchema = z.object({
  schemaVersion: z.literal(LAB_SCHEMA_VERSION),
  docId: z.string(),
  sha256: z.string().length(64),
  filename: z.string().max(260),
  format: z.enum(['pdf', 'docx', 'txt']),
  size: z.number().int().nonnegative(),
  importedAt: z.string(),
  importedBy: actorSchema,
  source: z.object({
    kind: z.enum(['upload', 'folder', 'collector', 'legacy']),
    path: z.string().max(500).optional(),
    url: z.string().max(1000).optional(),
    retrievedAt: z.string().optional(),
    lastModified: z.string().optional(),
    permissionNote: z.string().max(1000).optional(),
  }).strict(),
  institution: inferred(z.string().max(200)).optional(),
  region: inferred(z.string().max(100)).optional(),
  courseCode: inferred(z.string().max(40)).optional(),
  courseName: inferred(z.string().max(200)).optional(),
  term: inferred(z.string().max(150)).optional(),
  discipline: inferred(z.string().max(100)).optional(),
  academicPeriod: inferred(z.object({ start: z.string(), end: z.string() }).strict()).optional(),
  characteristics: z.object({
    pages: z.number().int().nonnegative(), rows: z.number().int().nonnegative(), tables: z.number().int().nonnegative(),
    hasText: z.boolean(), twoColumn: z.boolean(), tableHeavy: z.boolean(),
  }).strict().optional(),
  fingerprint: z.array(z.number().int()).max(256).optional(),
  textHash: z.string().length(16).optional(),
  tags: z.array(z.string().max(60)).max(30).optional(),
}).strict();
export type DocumentMeta = z.infer<typeof documentMetaSchema>;

export const jobSchema = z.object({
  id: z.string(), docId: z.string(), kind: z.enum(['interpret']),
  status: z.enum(['pending', 'running', 'done', 'failed']),
  attempts: z.number().int().nonnegative(),
  enqueuedAt: z.string(), startedAt: z.string().optional(), finishedAt: z.string().optional(),
  error: z.string().max(4000).optional(), result: z.record(z.string(), z.unknown()).optional(),
  worker: z.string().max(120).optional(),
}).strict();
export type QueueJob = z.infer<typeof jobSchema>;
export const queueSchema = z.object({ schemaVersion: z.literal(LAB_SCHEMA_VERSION), jobs: z.array(jobSchema) }).strict();
export type QueueFile = z.infer<typeof queueSchema>;

export const labSettingsSchema = z.object({
  schemaVersion: z.literal(LAB_SCHEMA_VERSION),
  createdAt: z.string(),
  reviewPicks: z.number().int().nonnegative(),
  auditEvery: z.number().int().min(2).max(100),
  templateThreshold: z.number().min(0.3).max(1),
  seed: z.number().int(),
  holdoutInstitutions: z.array(z.string().trim().min(1).max(200)).max(30).optional(),
}).strict();
export type LabSettings = z.infer<typeof labSettingsSchema>;

export const splitNames = ['train', 'validation', 'test'] as const;
export type SplitName = typeof splitNames[number];
export const splitsSchema = z.object({
  schemaVersion: z.literal(LAB_SCHEMA_VERSION),
  ratios: z.object({ train: z.number(), validation: z.number(), test: z.number() }).strict(),
  groups: z.record(z.string(), z.object({ split: z.enum(splitNames), locked: z.boolean(), docIds: z.array(z.string()), reasons: z.array(z.string()).max(50) }).strict()),
  docGroup: z.record(z.string(), z.string()),
  updatedAt: z.string(),
}).strict();
export type SplitsFile = z.infer<typeof splitsSchema>;

/** One reviewer operation. Ops are validated, applied and logged atomically. */
const field = z.string().min(1).max(40);
export const semanticOpSchema = z.object({ op: z.literal('reviewSemantic'), id: semanticIdSchema, observation: observationSchema.nullable(), reason: z.string().min(1).max(1000).optional() }).strict();
const dismissSemanticOpSchema = z.object({ op: z.literal('dismissSemanticProposal'), id: semanticIdSchema, actor: actorSchema, reason: z.string().trim().min(1).max(1000) }).strict();
export const opSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('approveField'), recordId: z.string(), field }).strict(),
  z.object({ op: z.literal('approveRecord'), recordId: z.string() }).strict(),
  z.object({ op: z.literal('correctField'), recordId: z.string(), field, value: scalar }).strict(),
  z.object({ op: z.literal('markAmbiguous'), recordId: z.string(), field, note: z.string().max(1000).optional() }).strict(),
  z.object({ op: z.literal('addRecord'), kind: z.enum(recordKinds), value: recordValueSchema, evidence: z.array(evidenceSchema).max(30).default([]), parentRecordId: z.string().nullable().optional(), id: z.string().max(80).optional() }).strict(),
  z.object({ op: z.literal('deleteRecord'), recordId: z.string(), reason: z.enum(deleteReasons), note: z.string().max(1000).optional() }).strict(),
  z.object({ op: z.literal('restoreRecord'), recordId: z.string() }).strict(),
  z.object({ op: z.literal('setParent'), recordId: z.string(), parentRecordId: z.string().nullable() }).strict(),
  z.object({ op: z.literal('setEvidence'), recordId: z.string(), evidence: z.array(evidenceSchema).max(30) }).strict(),
  z.object({ op: z.literal('setFailureCategory'), recordId: z.string(), categories: z.array(z.enum(failureCategories)).max(10) }).strict(),
  z.object({ op: z.literal('setCoverage'), kind: z.enum(recordKinds), reviewed: z.boolean() }).strict(),
  z.object({ op: z.literal('approveDocument') }).strict(),
  z.object({ op: z.literal('flagDocument'), note: z.string().min(1).max(2000) }).strict(),
  z.object({ op: z.literal('resolveFlags') }).strict(),
  z.object({ op: z.literal('labelSection'), id: z.string(), label: z.enum(sectionKinds) }).strict(),
  z.object({ op: z.literal('labelDateMention'), id: z.string(), label: z.enum(dateRoles) }).strict(),
  z.object({ op: z.literal('addCheck'), recordId: z.string(), values: recordValueSchema, note: z.string().max(500).optional() }).strict(),
  semanticOpSchema,
  dismissSemanticOpSchema,
]);
export type ReviewOp = z.infer<typeof opSchema>;
export const patchSchema = z.object({ baseRev: z.number().int().nonnegative().optional(), ops: z.array(opSchema).min(1).max(2000) }).strict();

export const tasks = ['date-role', 'section-kind', ...semanticTasks] as const;
export type TaskName = typeof tasks[number];
