import { z } from 'zod';
import { calendarImportLimit } from './calendarIcs';

const url = z.string().trim().min(1).max(4000);

export const calendarSourceSchema = z.union([
  z.object({ filename: z.string().min(1).max(240).regex(/\.ics$/i), base64: z.string().min(4).max(10_666_668).regex(/^[A-Za-z0-9+/]+={0,2}$/) }).strict(),
  z.object({ url }).strict()
]);

export const calendarSelectionSchema = z.object({
  previewId: z.uuid(), semesterId: z.string().min(1).max(200), sourceRevision: z.number().int().nonnegative(),
  eventIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(calendarImportLimit)
    .refine(ids => new Set(ids).size === ids.length, 'Select each calendar event once.'),
  mode: z.enum(['display', 'busy'])
}).strict();

export const timetableFeedSchema = z.object({ url }).strict();
