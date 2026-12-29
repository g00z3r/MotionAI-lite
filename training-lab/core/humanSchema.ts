import { z } from 'zod';
import type { LabEvidence, SplitName } from './schemas';
import type { Period } from './interpreters';

export const deadlineStates = ['exact', 'date-time', 'range', 'week', 'recurring', 'relative', 'class', 'tutorial', 'exam-period',
  'registrar', 'tbd', 'unannounced', 'not-specified', 'not-applicable', 'ambiguous', 'insufficient'] as const;
const line = z.string().trim().max(2000);
const id = z.string().min(1).max(100);
const date = z.iso.date();
const time = z.iso.time({ precision: -1 });
const weight = z.number().min(0).max(100).nullable();
const count = z.number().int().min(1).max(500);
export const deadlineSchema = z.object({
  state: z.enum(deadlineStates), date: date.optional(), time: time.optional(), end: date.optional(),
  week: count.optional(), wording: line.optional(), resolved: date.optional(), tentative: z.boolean().optional(),
}).strict().refine(d => {
  if (d.state === 'exact') return !!d.date && !d.time && !d.end;
  if (d.state === 'date-time') return !!d.date && !!d.time && !d.end;
  if (d.state === 'range') return !!d.date && !!d.end && d.date <= d.end && !d.time;
  if (d.date || d.time || d.end) return false;
  if (d.state === 'week') return !!d.week;
  if (d.state === 'relative' || d.state === 'recurring') return !!d.wording;
  return true;
}, 'Enter a complete deadline for the selected date state.');
export type HumanDeadline = z.infer<typeof deadlineSchema>;

export const assessmentSchema = z.object({
  id, title: line.min(1), category: line, weight, deadline: deadlineSchema, release: date.optional(), parent: id.optional(),
  group: z.object({ count: count.optional(), distribution: z.enum(['unknown', 'equal', 'individual']), itemWeight: weight.optional(),
    recurrence: line.optional(), bestOf: count.optional(), drop: count.optional() }).strict().optional(),
  optional: z.boolean().optional(), informational: z.boolean().optional(),
}).strict();
export type HumanAssessment = z.infer<typeof assessmentSchema>;
const assessments = z.array(assessmentSchema).max(500).refine(items => {
  const ids = new Set(items.map(a => a.id));
  const groups = new Set(items.filter(a => a.group && !a.parent).map(a => a.id));
  return ids.size === items.length && items.every(a => !a.parent || !a.group && groups.has(a.parent));
}, 'Each child must belong to a valid parent group and each item must have its own ID.');
const gradingRule = z.object({
  label: line.min(1), kind: z.enum(['standard', 'bestOf', 'dropLowest', 'redistribution', 'bonus', 'minimum', 'conditional', 'other']),
  target: line, weight, keep: count.optional(), of: count.optional(), drop: count.optional(), perItem: weight.optional(),
  condition: line, destination: line,
}).strict();
export type HumanGradingRule = z.infer<typeof gradingRule>;
const grading = z.object({
  mode: z.enum(['weighted', 'schemes', 'passFail', 'informational', 'unknown']), selection: z.enum(['highest', 'studentChoice', 'conditional']).optional(),
  notes: line, schemes: z.array(z.object({ label: line.min(1), rules: z.array(gradingRule).max(200) }).strict()).max(30),
}).strict();
const contacts = z.array(z.object({ name: line, role: z.enum(['instructor', 'ta', 'other']), email: line, office: line, notes: line }).strict()).max(150);
const schedule = z.array(z.object({
  kind: z.enum(['lecture', 'tutorial', 'lab', 'seminar', 'workshop', 'class', 'officeHours', 'review', 'help', 'reading', 'preparation',
    'assessment', 'topic', 'break', 'week', 'cancellation', 'exam-period', 'other']), title: line.min(1),
  start: date.optional(), end: date.optional(), startTime: time.optional(), endTime: time.optional(),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(), week: count.optional(),
  interval: count.optional(), location: line, notes: line,
}).strict().refine(x => !x.start || !x.end || x.start <= x.end, 'End date must follow start date.')).max(500);
export const sectionNames = ['identity', 'assessments', 'grading', 'contacts', 'schedule'] as const;
export const humanKinds = ['deadline', 'weight', ...sectionNames, 'discovery'] as const;
export type HumanKind = typeof humanKinds[number];
export const humanAnswerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('deadline'), value: deadlineSchema }).strict(),
  z.object({ kind: z.literal('weight'), value: weight }).strict(),
  z.object({ kind: z.literal('identity'), code: line, title: line, term: line, academicYear: line }).strict(),
  z.object({ kind: z.literal('assessments'), items: assessments }).strict(),
  z.object({ kind: z.literal('grading'), value: grading }).strict(),
  z.object({ kind: z.literal('contacts'), items: contacts }).strict(),
  z.object({ kind: z.literal('schedule'), items: schedule }).strict(),
  z.object({ kind: z.literal('discovery'), complete: z.boolean(), findings: line, items: assessments,
    schedule: schedule.optional(), grading: grading.optional(), contacts: contacts.optional() }).strict(),
]);
export type HumanAnswer = z.infer<typeof humanAnswerSchema>;
export type AnswerOf<K extends HumanKind> = Extract<HumanAnswer, { kind: K }>;
export type SourceSelection = { row: number; quote?: string };
export const humanActions = ['confirm', 'edit', 'alternative', 'not-specified', 'insufficient', 'skip', 'extraction'] as const;
export const decisionSchema = z.object({
  jobId: id, requestId: z.uuid(), action: z.enum(humanActions), answer: humanAnswerSchema.optional(),
  alternative: z.number().int().min(0).max(49).optional(), note: line.optional(),
  evidence: z.array(z.object({ row: z.number().int().nonnegative(), quote: line.optional() }).strict()).max(30).default([]),
  seconds: z.number().min(0).max(3600).default(0), previous: id.optional(),
}).strict();
export type HumanDecisionInput = z.infer<typeof decisionSchema>;

export interface HumanJob {
  id: string; kind: HumanKind; docId: string; hash: string; filename: string; label: string; institution: string; format: string;
  group?: string; split?: SplitName; eligibility: 'training' | 'evaluation' | 'restricted';
  importer: string; interpretationHash: string; model: string; layoutHash: string; period: Period;
  question: string; explanation: string; confidence: number; priority: number; audit?: boolean;
  target?: string; page?: number; prediction: HumanAnswer; evidence: LabEvidence[];
  alternatives: { label: string; answer: HumanAnswer; evidence: LabEvidence[] }[];
}
export interface HumanDecision {
  id: string; at: string; actor: string; job: HumanJob; action: HumanDecisionInput['action'];
  answer?: HumanAnswer; evidence: LabEvidence[]; note?: string; seconds: number; category?: string; previous?: string;
}
