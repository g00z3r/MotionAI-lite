import express from 'express';
import { resolve } from 'node:path';
import { ZodError } from 'zod';
import { openWorkspace } from './core/workspace';
import { createServices } from './core/services';
import { schemas } from './core/validation';
import { ServiceError } from './core/errors';
import { clockChange } from './core/academicClock';
import { handleVoiceCommand, voiceCommandInput } from './features/accountability/assistant';
import { ToolError } from './features/accountability/conversation/actions';
import type { ServiceName } from '../shared/services';
import { modelStatus } from './features/accountability/conversation/language';
import { aiStatus, withInferenceSignal } from './ai/runtime';

const workspace = await openWorkspace();

const app = express();
app.use(express.json({ limit: '15mb' }));
app.get('/api/health', (_req, res) => res.json({ ok: true, mode: 'engine', assistant: 'local',nlp:modelStatus, ai:aiStatus }));
app.post('/api/services/:name', async (req, res, next) => {
  try {
    const name = req.params.name as ServiceName;
    if (['getConversation','saveConversation','undoAcademicEdit'].includes(name)) throw new ServiceError('NOT_FOUND','Internal assistant service.');
    if (!Object.hasOwn(schemas, name)) throw new ServiceError('NOT_FOUND', 'Unknown service.');
    const input = schemas[name].parse(req.body);
    // The whitelist and per-method schemas validate the runtime HTTP boundary.
    const refresh = name === 'getStudentContext' || name === 'listSemesters';
    const store = workspace.scope(refresh ? undefined : req.get('X-Semester-Id'), refresh ? undefined : req.get('X-Academic-Clock'));
    const services = createServices(store);
    const service = services[name] as (input: unknown) => Promise<unknown>;
    const cancellation = new AbortController();
    res.once('close', () => { if (!res.writableEnded) cancellation.abort(); });
    res.json({ data: await withInferenceSignal(cancellation.signal, () => service(input)) });
  } catch (error) { next(error); }
});
app.post('/api/voice/command', async (req, res, next) => {
  try {
    const input = voiceCommandInput.parse(req.body);
    const semesterId = input.semesterId || req.get('X-Semester-Id');
    const scoped = workspace.scope(semesterId, req.get('X-Academic-Clock'));
    scoped.read();
    const services = createServices(scoped);
    const cancellation = new AbortController();
    res.once('close', () => { if (!res.writableEnded) cancellation.abort(); });
    res.json({ data: await withInferenceSignal(cancellation.signal, () => handleVoiceCommand(services, input)) });
  } catch (error) { next(error); }
});
app.post('/api/dev/clock', async (req, res, next) => {
  try {
    const before = workspace.scope(undefined, req.get('X-Academic-Clock')).read();
    const input = clockChange.parse(req.body);
    const zone = input.mode === 'simulation' ? workspace.simulationZone() : before.profile.timezone;
    await workspace.clock.change(input, zone);
    res.json({ data: workspace.read().clock });
  } catch (error) { next(error); }
});
app.get('/api/documents/:id', (req, res, next) => {
  try {
    const store = workspace.scope();
    const document = store.read().documents.find(d => d.id === req.params.id) as (import('../shared/types').CourseDocument & { blob: string }) | undefined;
    if (!document || !document.blob) throw new ServiceError('NOT_FOUND', 'Document not found.');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(document.filename)}`);
    res.type('application/octet-stream').sendFile(resolve(store.uploadDirectory, document.blob));
  } catch (e) { next(e); }
});
app.use(express.static(resolve('dist')));
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const code = error instanceof ServiceError || error instanceof ToolError ? error.code : error instanceof ZodError ? 'INVALID_INPUT' : 'INTERNAL_ERROR';
  const message = error instanceof Error ? error.message : 'Request failed.';
  res.status(code === 'INTERNAL_ERROR' ? 500 : code === 'NOT_FOUND' ? 404 : 400).json({ error: { code, message } });
});
const port = Number(process.env.PORT || 3001);
app.listen(port, '127.0.0.1', () => console.log(`Motion API http://127.0.0.1:${port} (real scheduling engine)`));
