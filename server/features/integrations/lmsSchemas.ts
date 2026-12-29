import { z } from 'zod';
import { lmsProviders } from '../../../shared/integrations';

const id = z.string().min(1).max(200);
const sourceDate = z.iso.datetime({ offset: true });
const unique = (rows: { id: string }[]) => new Set(rows.map(row => row.id)).size === rows.length;
export const lmsProviderSchema = z.enum(lmsProviders);
export const beginLmsSchema = z.object({ provider: lmsProviderSchema }).strict();
export const reviewLmsSchema = z.object({ pairId: z.uuid() }).strict();
export const confirmLmsSchema = z.object({
  pairId: z.uuid(), sourceRevision: z.number().int().nonnegative(),
  selections: z.array(z.object({
    id, courseId: id.optional(), code: z.string().trim().min(1).max(30).optional(),
    items: z.array(z.object({ id, matchId: id.optional(), changeDate: z.boolean().optional() }).strict()).max(300).refine(unique)
  }).strict()).min(1).max(18).refine(unique)
}).strict();

export const lmsScanSchema = z.object({
  provider: lmsProviderSchema, origin: z.string().max(255),
  account: id.optional(), watch: z.boolean().optional(),
  warnings: z.array(z.string().max(240)).max(25),
  courses: z.array(z.object({
    id, code: z.string().trim().max(100).optional(), name: z.string().trim().min(1).max(200),
    items: z.array(z.object({
      id, kind: z.enum(['assignment', 'announcement', 'material', 'grade', 'syllabus']), title: z.string().trim().min(1).max(200),
      link: z.url().max(1800).optional(), dueAt: sourceDate.optional(), postedAt: sourceDate.optional(),
      excerpt: z.string().trim().max(500).optional()
    }).strict()).max(300).refine(unique)
  }).strict()).min(1).max(18).refine(unique)
}).strict();

export const updateLmsWatchSchema = z.object({
  id: z.uuid(), action: z.enum(['pause', 'resume', 'disconnect', 'refresh'])
}).strict();
