import { z } from 'zod';
import { oauthProviders } from '../../../shared/integrations';

export const oauthProviderSchema = z.enum(oauthProviders);
const id = z.uuid();
const preferences = {
  targets: z.array(z.string().min(1).max(1000)).max(8),
  courseIds: z.array(z.string().min(1).max(200)).max(12),
  senders: z.array(z.email().max(200)).max(12),
  paused: z.boolean()
};
export const connectionSchema = z.object({
  id, semesterId: z.string().min(1).max(200), identity: z.string().min(1).max(1000),
  name: z.string().min(1).max(300), options: z.array(z.object({ id: z.string(), name: z.string() })).max(250),
  ...preferences,
  provider: z.enum([...oauthProviders, 'calendar-feed']),
  feedUrl: z.string().max(4000).optional(),
  token: z.object({ access: z.string(), refresh: z.string().optional(), expires: z.number() }).optional()
}).strict();

export const connectOAuthSchema = z.object({ provider: oauthProviderSchema, replaceId: id.optional() }).strict();
export const connectFeedSchema = z.object({ url: z.string().trim().min(1).max(4000) }).strict();
export const configureConnectionSchema = z.object({ id, ...preferences }).strict();
export const connectionIdSchema = z.object({ id }).strict();
export const syncConnectionsSchema = z.object({ auto: z.literal(true) }).strict();
export const confirmMailSchema = z.object({
  connectionId: id, revision: z.number().int().nonnegative(),
  updateIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(60).refine(ids => ids.length === new Set(ids).size)
}).strict();
export const selectedClassEmailSchema = z.object({
  provider: z.enum(['gmail', 'outlook-mail']), revision: z.number().int().nonnegative(),
  courseId: z.string().min(1).max(200).optional(),
  subject: z.string().trim().min(1).max(200), receivedDate: z.iso.date(),
  excerpt: z.string().trim().max(420).optional(), link: z.url().max(1800).optional()
}).strict();
