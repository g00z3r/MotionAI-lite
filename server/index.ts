import express from 'express';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import AdmZip from 'adm-zip';
import { ZodError } from 'zod';
import { openStore } from './core/store';
import { createServices } from './core/services';
import { schemas } from './core/validation';
import { ServiceError } from './core/errors';
import { isPristineDemo } from './core/seed';
import type { ServiceName } from '../shared/services';
import { apiVersion, apiVersionHeader, importerVersionHeader } from '../shared/runtime';
import { syllabusImporterVersion } from './features/academic/syllabus';
import { lmsBrowserSession, quietLmsSession, recordQuietLmsIssue, restoreLmsWatches, stageLmsScan, stageQuietLmsScan } from './features/integrations/lmsImport';
import { finishProviderConnection } from './features/integrations/connections';
import { schools } from '../shared/registrarDates';
import { registrarTerms } from './features/academic/registrarDates';

const app = express();
const port = Number(process.env.PORT || 3001);
const development = process.argv.includes('--dev');
const integrationServices = new Set<ServiceName>([
  'extractTimetableFeed', 'previewCalendarImport', 'confirmCalendarImport', 'beginLmsImport', 'getLmsReview', 'confirmLmsImport',
  'listLmsWatches', 'updateLmsWatch', 'listConnections', 'connectOAuth', 'connectCalendarFeed', 'configureConnection', 'disconnectConnection',
  'syncConnection', 'syncConnections', 'reviewConnectedCalendar', 'reviewConnectedMail', 'confirmConnectedMail', 'saveSelectedClassEmail'
]);
if (!development) {
  await access(resolve('dist/index.html')).catch(() => {
    throw new Error('The built frontend is missing. Run npm run build before npm start.');
  });
}
let ready = false;
const server = createServer((req, res) => {
  if (ready) app(req, res);
  else { res.writeHead(503); res.end('MotionAI is starting.'); }
});
server.listen(port, '127.0.0.1');
try {
  await once(server, 'listening');
} catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Stop the old MotionAI server or choose a free port with a separate DB_PATH and UPLOAD_DIR.`);
    process.exit(1);
  }
  throw error;
}

let vite: import('vite').ViteDevServer | undefined;
let closing: Promise<void> | undefined;
const closeHttp = () => closing ??= new Promise<void>(resolve => server.close(() => resolve()));

async function stopOnSignal() {
  if (closing) return;
  const closed = closeHttp();
  try {
    await startup;
    await Promise.all([closed, vite?.close()]);
    process.exit(0);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
}
process.once('SIGINT', stopOnSignal);
process.once('SIGTERM', stopOnSignal);

async function start() {
  const store = await openStore();
  await restoreLmsWatches(store).catch(() => console.warn('Could not restore saved LMS connections.'));
  app.use('/api', (req, res, next) => {
    res.set(apiVersionHeader, apiVersion);
    res.set(importerVersionHeader, syllabusImporterVersion());
    const clientVersion = req.get(apiVersionHeader);
    if (clientVersion && clientVersion !== apiVersion) {
      res.status(409).json({error:{code:'API_VERSION_MISMATCH',message:'Reload MotionAI to use the current API.'}});
      return;
    }
    next();
  });
  app.use(express.json({ limit: '15mb' }));
  app.get('/api/health', (_req, res) => res.json({ ok: true, mode: 'engine' }));
  app.get('/api/registrar-dates/:id', async (req, res) => {
    const school = schools.find(row => row.id === req.params.id);
    if (!school) { res.sendStatus(404); return; }
    const terms = await registrarTerms(school.id);
    res.json(terms);
  });
  app.get('/downloads/motion-lms-companion.zip', (_req, res, next) => {
    try {
      const archive = new AdmZip();
      const folder = resolve('integrations/companion');
      for (const file of ['manifest.json', 'background.js', 'handoff.js', 'popup.css', 'popup.html', 'popup.js', 'scan.js']) {
        archive.addLocalFile(resolve(folder, file), 'motion-lms-companion');
      }
      res.attachment('motion-lms-companion.zip').send(archive.toBuffer());
    } catch (error) { next(error); }
  });
  app.use('/api/integrations/lms', (req, res, next) => {
    const origin = req.get('origin');
    if (req.get('host') === `127.0.0.1:${port}` && req.method === 'POST' &&
        !origin && !req.get('sec-fetch-site') && req.get('x-motion-desktop') === 'school-import' &&
        ['/session', '/complete', '/quiet/session', '/quiet/complete', '/quiet/issue'].includes(req.path)) {
      res.locals.lmsClient = 'motion-desktop';
      next();
      return;
    }
    if (req.get('host') !== `127.0.0.1:${port}` || !origin || !/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) {
      res.status(403).json({ error: { code: 'INVALID_ORIGIN', message: 'Send LMS results from the paired Motion companion.' } });
      return;
    }
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.set('Access-Control-Allow-Methods', 'POST');
    res.vary('Origin');
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
    next();
  });
  app.post('/api/integrations/lms/session', (req, res, next) => {
    try { res.json({ data: lmsBrowserSession(store, req.get('authorization'), res.locals.lmsClient ?? req.get('origin')) }); }
    catch (error) { next(error); }
  });
  app.post('/api/integrations/lms/complete', (req, res, next) => {
    try { res.json({ data: stageLmsScan(store, req.body, req.get('authorization'), res.locals.lmsClient ?? req.get('origin')) }); }
    catch (error) { next(error); }
  });
  app.post('/api/integrations/lms/quiet/session', (req, res, next) => {
    try { res.json({ data: quietLmsSession(store, req.get('authorization'), res.locals.lmsClient ?? req.get('origin')) }); }
    catch (error) { next(error); }
  });
  app.post('/api/integrations/lms/quiet/complete', (req, res, next) => {
    try { res.json({ data: stageQuietLmsScan(store, req.body, req.get('authorization'), res.locals.lmsClient ?? req.get('origin')) }); }
    catch (error) { next(error); }
  });
  app.post('/api/integrations/lms/quiet/issue', (req, res, next) => {
    try { res.json({ data: recordQuietLmsIssue(store, req.body, req.get('authorization'), res.locals.lmsClient ?? req.get('origin')) }); }
    catch (error) { next(error); }
  });
  app.get('/api/integrations/oauth/callback', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    try {
      await finishProviderConnection(store, req.get('host'), req.query.state, req.query.code);
      res.type('text/plain').send('Account connected. You can close this tab and return to Motion.');
    } catch {
      res.status(400).type('text/plain').send('The account was not connected. If your school requires administrator approval, you can still use Calendar files and links or add a class email manually in Motion.');
    }
  });
  app.post('/api/services/:name', async (req, res, next) => {
    try {
      const name = req.params.name as ServiceName;
      if (!Object.hasOwn(schemas, name)) throw new ServiceError('NOT_FOUND', 'Unknown service.');
      if (integrationServices.has(name)) {
        const host = req.get('host');
        const origin = req.get('origin');
        if ((host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) || (origin && origin !== `http://${host}`)) {
          throw new ServiceError('INVALID_INPUT', 'Open Motion on localhost before using integrations.');
        }
      }
      const input = schemas[name].parse(req.body);
      // The whitelist and per-method schemas validate the runtime HTTP boundary.
      const services = createServices(store.scope(name === 'getStudentContext' || name === 'listSemesters' ? undefined : req.get('X-Semester-Id')));
      const service = services[name] as (input: unknown) => Promise<unknown>;
      res.json({ data: await service(input) });
    } catch (error) { next(error); }
  });
  if (process.env.NODE_ENV !== 'production') {
    app.post('/api/dev/advance-day', async (_req, res, next) => {
      try {
        const current = store.read();
        const baseMs = current.clock?.mode === 'simulated' && current.clock.simulatedNow
          ? Date.parse(current.clock.simulatedNow)
          : Date.now();
        const nextIso = new Date(baseMs + 86_400_000).toISOString();
        const updated = await store.setSimulatedClock(nextIso);
        res.json({ data: updated.today });
      } catch (e) { next(e); }
    });
    app.post('/api/dev/reset', (_req, res, next) => {
      const state = store.read();
      if (!isPristineDemo(state)) {
        next(new ServiceError('INVALID_INPUT', 'Use a separate demo database to start with a fresh example.'));
        return;
      }
      res.json({data:state.today});
    });
  }
  app.get('/api/documents/:id', (req, res, next) => {
    try {
      const document = store.read().documents.find(d => d.id === req.params.id) as (import('../shared/types').CourseDocument & { blob: string }) | undefined;
      if (!document || !document.blob) throw new ServiceError('NOT_FOUND', 'Document not found.');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(document.filename)}`);
      res.type('application/octet-stream').sendFile(resolve(store.uploadDirectory, document.blob));
    } catch (e) { next(e); }
  });
  if (development) {
    const { createServer: createVite } = await import('vite');
    vite = await createVite({ server: { middlewareMode: true, hmr: { server } } });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(resolve('dist')));
  }
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const code = error instanceof ServiceError ? error.code : error instanceof ZodError ? 'INVALID_INPUT' : 'INTERNAL_ERROR';
    const message = error instanceof Error ? error.message : 'Request failed.';
    res.status(code === 'INTERNAL_ERROR' ? 500 : code === 'NOT_FOUND' ? 404 : 400).json({ error: { code, message } });
  });
  if (!closing) {
    ready = true;
    console.log(`Motion API http://127.0.0.1:${port} (${development ? 'development' : 'built frontend'})`);
  }
}
const startup = start();
try {
  await startup;
} catch (error) {
  await Promise.all([closeHttp(), vite?.close()]);
  throw error;
}
