import { z } from 'zod';

export const assessmentTypes = ['exam', 'midterm', 'test', 'quiz', 'assignment', 'essay', 'journal', 'project', 'presentation', 'lab-report', 'tutorial-exercise', 'participation', 'attendance', 'discussion', 'practical', 'other'] as const;
export const teachingTypes = ['lecture', 'tutorial', 'lab', 'seminar', 'workshop', 'office-hours', 'help-session', 'other'] as const;
export const entityTypes = ['assessment', 'course-code', 'person', 'date', 'percentage', 'count', 'teaching', 'grading-clause', 'other'] as const;
export const timeRoles = ['release', 'deadline', 'opens', 'closes', 'exam', 'meeting', 'teaching-period', 'reading-week', 'holiday', 'cancellation', 'replacement'] as const;
export const states = ['explicit', 'derived', 'not-provided', 'not-applicable', 'unannounced', 'tentative', 'ambiguous', 'conflict', 'extraction-failure'] as const;
export const relationTypes = ['date-of', 'weight-of', 'contact-of', 'component-of', 'same-record', 'graded-by', 'header-of', 'exception-to', 'milestone-of', 'replaces', 'unrelated'] as const;
export const auditTypes = ['expected-count', 'uncovered-row', 'grading-rule', 'unlinked-contact', 'conflicting-value', 'unresolved-reference'] as const;
export const auditDecisions = ['missing', 'resolved', 'flexible', 'false-alarm'] as const;
export const clauseTypes = ['redistribution', 'missed-assessment', 'bonus', 'threshold', 'pass-fail', 'eligibility', 'substitution', 'other'] as const;
export const gradingTypes = ['weighted', 'points', 'best-of', 'drop-lowest', 'alternative', ...clauseTypes] as const;

const id = z.string().min(1).max(100).regex(/^[\w][\w.:-]*$/);
const short = z.string().trim().min(1).max(300);
const note = z.string().trim().min(1).max(2000);
const date = z.iso.date();
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const count = z.number().int().min(1).max(1000);
const positive = z.number().positive().max(100000);
const refs = z.array(id).min(1).max(100).refine(ids => new Set(ids).size === ids.length, 'References must be distinct');
const row = z.number().int().min(0).max(4999);
const evidence = z.array(z.object({
  row,
  cell: z.number().int().nonnegative().max(1000).optional(),
  quote: z.string().min(1).max(2000).optional(),
}).strict()).max(30);

const expression = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('weighted'), members: refs }).strict(),
  z.object({ kind: z.literal('points'), members: refs }).strict(),
  z.object({ kind: z.literal('best-of'), members: refs.optional(), keep: count, expectedMembers: count.optional(), family: short.optional() }).strict(),
  z.object({ kind: z.literal('drop-lowest'), members: refs.optional(), drop: count, expectedMembers: count.optional(), family: short.optional() }).strict(),
  z.object({ kind: z.literal('alternative'), members: refs, selection: z.enum(['highest', 'student-choice', 'unspecified']) }).strict(),
  z.object({ kind: z.enum(clauseTypes), clause: note, members: refs.optional(), condition: note.optional(), amount: positive.optional(), target: id.optional() }).strict(),
]);

export const semanticKinds = ['assessment', 'teaching', 'time', 'grading', 'mention', 'relation', 'audit', 'coverage'] as const;
export const semanticFactSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('assessment'), title: short, type: z.enum(assessmentTypes), recordId: id.optional(),
    collaboration: z.enum(['individual', 'group', 'mixed']).optional(), setting: z.enum(['in-class', 'independent']).optional(),
    delivery: z.enum(['online', 'in-person', 'hybrid']).optional(), timing: z.enum(['synchronous', 'asynchronous']).optional(),
    submissionWindow: z.enum(['fixed', 'flexible']).optional(), requirement: z.enum(['mandatory', 'optional']).optional(),
    graded: z.boolean().optional(), timed: z.boolean().optional(), platform: short.optional(), scope: note.optional(),
    format: note.optional(), sequence: count.optional(), opportunityCount: count.optional() }).strict(),
  z.object({ kind: z.literal('teaching'), title: short, type: z.enum(teachingTypes), recordId: id.optional(),
    audience: z.enum(['course', 'offered-section', 'enrolled-section']).optional(), section: short.optional(), optional: z.boolean().optional(),
    delivery: z.enum(['online', 'in-person', 'hybrid']).optional(), timing: z.enum(['synchronous', 'asynchronous']).optional(),
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).refine(days => new Set(days).size === days.length).optional(),
    intervalWeeks: count.optional(), dates: z.array(date).min(1).max(100).optional(), location: short.optional(),
    start: clock.optional(), end: clock.optional() }).strict(),
  z.object({ kind: z.literal('time'), subject: id, role: z.enum(timeRoles), date: date.optional(),
    endDate: date.optional(), start: clock.optional(), end: clock.optional(), durationMinutes: count.optional(),
    academicWeek: count.optional(), relativeTo:id.optional(), offsetDays:z.number().int().min(-366).max(366).optional(),
    alternatives: z.array(date).min(2).max(10).optional() }).strict(),
  z.object({ kind: z.literal('grading'), label: short, rule: expression }).strict(),
  z.object({ kind: z.literal('mention'), entity: z.enum(entityTypes), text: note }).strict(),
  z.object({ kind: z.literal('relation'), type: z.enum(relationTypes), from: id, to: id,
    weightPercent: z.number().min(0).max(100).optional(), points: positive.optional() }).strict(),
  z.object({ kind: z.literal('audit'), check: z.enum(auditTypes), decision: z.enum(auditDecisions), description: note,
    expected: count.optional(), observed: z.number().int().nonnegative().max(1000).optional(), records: refs.optional() }).strict(),
  z.object({ kind: z.literal('coverage'), complete: z.boolean(), gaps: z.array(short).max(50).optional() }).strict(),
]);

export const observationSchema = z.object({
  state: z.enum(states),
  evidence,
  note: note.optional(),
  fieldEvidence: z.record(z.string().max(40), z.object({ state: z.enum(states), evidence, note: note.optional() }).strict()).optional(),
  fact: semanticFactSchema,
}).strict();
export type Observation = z.infer<typeof observationSchema>;
export type SemanticFact = Observation['fact'];
export type SemanticKind = SemanticFact['kind'];
export type EvidenceRef = Observation['evidence'][number];
export const fieldsForFact = (kind: SemanticKind) => Object.keys(semanticFactSchema.options.find(schema => schema.shape.kind.value === kind)?.shape ?? {})
  .filter(key => key !== 'kind');

export const semanticIdSchema = id;
export const semanticTasks = ['entity-kind', 'assessment-type', 'teaching-type', 'grading-kind', 'relationship-kind', 'reconciliation', 'completeness'] as const;
export type SemanticTask = typeof semanticTasks[number];

