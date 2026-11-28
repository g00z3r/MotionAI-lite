import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { Store } from '../../../core/store';
import { schemas } from '../../../core/validation';
import { ServiceError } from '../../../core/errors';
import { extractPdfText, syllabusResult, validatedSchema } from '../../academic/syllabus';
import type { SyllabusImport, SyllabusResult } from '../../../../shared/types';

// Temporary import previews only. Student records still use the existing Store services.
export function syllabusBridge(store: Store) {
  const router = Router();
  const drafts = new Map<string, { semesterId: string; filename: string; text: string; expires: number; result?: SyllabusResult }>();
  const identity = z.object({ semesterId: z.string().min(1), draftId: z.string().uuid() });
  function prune() { for (const [id, draft] of drafts) if (draft.expires < Date.now()) drafts.delete(id); }
  function context(semesterId: string) { return store.scope(semesterId).read(); }
  function find(input: z.infer<typeof identity>) {
    prune(); context(input.semesterId);
    const draft = drafts.get(input.draftId);
    if (!draft || draft.semesterId !== input.semesterId) throw new ServiceError('NOT_FOUND', 'Syllabus preview expired or belongs to another semester. Upload it again.');
    return draft;
  }
  router.post('/upload', async (req, res, next) => {
    try {
      const { semesterId } = z.object({ semesterId: z.string().min(1) }).parse(req.body);
      context(semesterId); prune();
      if (drafts.size >= 10) throw new ServiceError('INVALID_INPUT', 'Too many pending syllabus previews. Retry after old previews expire.');
      const input = schemas.importSyllabus.parse(req.body) as SyllabusImport;
      const text = await extractPdfText(input);
      context(semesterId);
      const draftId = randomUUID();
      drafts.set(draftId, { semesterId, filename: input.filename, text, expires: Date.now() + 30 * 60_000 });
      res.json({ data: { draftId, filename: input.filename } });
    } catch (error) { next(error); }
  });
  router.post('/read', (req, res, next) => {
    try {
      const input = z.object({ semesterId: z.string().min(1), draftId: z.string().uuid().optional() }).parse(req.body);
      prune(); context(input.semesterId);
      const matches = [...drafts.entries()].filter(([, d]) => d.semesterId === input.semesterId && !d.result);
      const draftId = input.draftId ?? (matches.length === 1 ? matches[0][0] : undefined);
      if (!draftId) throw new ServiceError('INVALID_INPUT', 'Upload one syllabus in MotionAI, or specify its preview ID when multiple uploads are pending.');
      const draft = find({ ...input, draftId });
      res.json({ data: { draftId, filename: draft.filename, text: draft.text, semester: context(input.semesterId).semester } });
    } catch (error) { next(error); }
  });
  router.post('/review', (req, res, next) => {
    try {
      const input = identity.extend({ draft: validatedSchema }).parse(req.body);
      const draft = find(input);
      draft.result = syllabusResult(input.draft, context(input.semesterId));
      draft.result.warnings.unshift('Interpreted by VoiceOS Agent Mode. Verify every field against the syllabus before confirming.');
      res.json({ data: { staged: true, message: 'Preview sent to MotionAI. Ask the student to review, correct or exclude incomplete rows and click Confirm & save course. No student records or calendar sessions have changed.' } });
    } catch (error) { next(error); }
  });
  router.post('/status', (req, res, next) => {
    try { const draft = find(identity.parse(req.body)); res.json({ data: { result: draft.result ?? null } }); }
    catch (error) { next(error); }
  });
  return router;
}
