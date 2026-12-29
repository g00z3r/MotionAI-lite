// Optional collector for permitted, publicly posted course outlines.
// Plans by default; downloads only with --run. Respects robots.txt, waits between
// requests to a host, sends no cookies or credentials, skips 401/403, accepts
// PDF/DOCX up to the size cap, records provenance, and imports through core/corpus.
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { importDocument, type ImportResult } from '../core/corpus';
import { labPath, now, writeJson } from '../core/storage';
import { parseActor } from '../core/schemas';

const USER_AGENT = 'MotionTrainingLab/1.0 (local academic research collector)';
const sourceSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/), status: z.enum(['approved', 'candidate', 'disabled']), kind: z.enum(['direct', 'index']),
  institution: z.string(), region: z.string().optional(), url: z.string().url(), linkPattern: z.string().optional(),
  maxFiles: z.number().int().positive().max(50).optional(), permissionNote: z.string().min(5), discipline: z.string().optional(),
}).strict();
const manifestSchema = z.object({
  schemaVersion: z.literal(1), note: z.string().optional(),
  defaults: z.object({ region: z.string(), maxFiles: z.number().int().positive(), maxBytes: z.number().int().positive().max(25 * 1024 * 1024), minIntervalMs: z.number().int().min(1000) }),
  sources: z.array(sourceSchema),
}).strict();
type Source = z.infer<typeof sourceSchema>;
type Manifest = z.infer<typeof manifestSchema>;

export interface CollectOptions { manifest?: string; run?: boolean; includeCandidates?: boolean; only?: string[]; limit?: number; log?: (line: string) => void }
interface Outcome { sourceId: string; url: string; status: 'imported' | 'duplicate' | 'rejected' | 'skipped' | 'failed'; reason?: string; docId?: string; bytes?: number }

const lastRequest = new Map<string, number>();
async function politeFetch(url: string, interval: number) {
  const host = new URL(url).host;
  const wait = (lastRequest.get(host) ?? 0) + interval - Date.now();
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
  lastRequest.set(host, Date.now());
  return fetch(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/html;q=0.8' }, redirect: 'follow', credentials: 'omit', signal: AbortSignal.timeout(30000) });
}

const robotsCache = new Map<string, string[]>();
/** Disallow prefixes from the `User-agent: *` group (and any group naming this collector). */
export function parseRobots(text: string) {
  const disallow: string[] = [];
  let applies = false, inAgents = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const [, key, value] = match;
    if (key.toLowerCase() === 'user-agent') {
      const agent = value.trim().toLowerCase();
      applies = (inAgents && applies) || agent === '*' || agent.startsWith('motiontraininglab');
      inAgents = true;
    } else { inAgents = false; if (applies && key.toLowerCase() === 'disallow' && value.trim()) disallow.push(value.trim()); }
  }
  return disallow;
}
function matchRobotsPattern(path: string, rule: string) {
  const endAnchor = rule.endsWith('$');
  const core = endAnchor ? rule.slice(0, -1) : rule;
  const regex = '^' + core.split('*').map(part => part.replace(/[.+?^{}()|[\]\\]/g, '\\$&')).join('.*') + (endAnchor ? '$' : '');
  return new RegExp(regex).test(path);
}
async function allowedByRobots(url: string, interval: number) {
  const { origin, pathname, search } = new URL(url);
  if (!robotsCache.has(origin)) {
    try {
      const response = await politeFetch(`${origin}/robots.txt`, interval);
      robotsCache.set(origin, response.ok ? parseRobots(await response.text()) : []);
    } catch { robotsCache.set(origin, []); }
  }
  const path = pathname + search;
  return !robotsCache.get(origin)!.some(rule => matchRobotsPattern(path, rule));
}

function indexLinks(html: string, base: string, pattern: RegExp) {
  const links = new Set<string>();
  for (const match of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
    try { const url = new URL(match[1].replace(/&amp;/g, '&'), base); if (/^https?:$/.test(url.protocol) && pattern.test(url.pathname + url.search)) links.add(url.href); } catch { /* ignore malformed */ }
  }
  return [...links];
}

const isPdf = (bytes: Uint8Array) => bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
const isZip = (bytes: Uint8Array) => bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;

async function readBody(response: Response, maxBytes: number) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error(`larger than ${maxBytes} bytes`);
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) { await reader.cancel(); throw new Error(`larger than ${maxBytes} bytes`); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function loadManifest(path?: string): Promise<Manifest> {
  const file = path ?? join(dirname(fileURLToPath(import.meta.url)), 'ontario-sources.json');
  return manifestSchema.parse(JSON.parse(await readFile(file, 'utf8')));
}

export function plan(manifest: Manifest, options: CollectOptions = {}) {
  return manifest.sources.map(source => ({
    id: source.id, institution: source.institution, kind: source.kind, url: source.url, status: source.status,
    willRun: selected(source, options), permissionNote: source.permissionNote,
  }));
}
const selected = (source: Source, options: CollectOptions) => source.status !== 'disabled'
  && (source.status === 'approved' || !!options.includeCandidates)
  && (!options.only?.length || options.only.includes(source.id));

export async function collect(options: CollectOptions = {}) {
  const manifest = await loadManifest(options.manifest);
  const log = options.log ?? (() => {});
  if (!options.run) return { planned: plan(manifest, options), ran: false };
  const { maxBytes, minIntervalMs, region, maxFiles } = manifest.defaults;
  const actor = parseActor('automatic:collector');
  const outcomes: Outcome[] = [];
  let imported = 0;
  const startedAt = now();
  for (const source of manifest.sources.filter(s => selected(s, options))) {
    if (options.limit && imported >= options.limit) break;
    let targets = [source.url];
    if (source.kind === 'index') {
      try {
        if (!(await allowedByRobots(source.url, minIntervalMs))) { outcomes.push({ sourceId: source.id, url: source.url, status: 'skipped', reason: 'robots.txt disallows the index page' }); continue; }
        const response = await politeFetch(source.url, minIntervalMs);
        if (!response.ok) { outcomes.push({ sourceId: source.id, url: source.url, status: 'skipped', reason: `index returned HTTP ${response.status}` }); continue; }
        targets = indexLinks(await response.text(), response.url, new RegExp(source.linkPattern ?? '\\.(pdf|docx)(\\?|$)', 'i')).slice(0, source.maxFiles ?? maxFiles);
        log(`${source.id}: ${targets.length} linked file(s)`);
      } catch (error) { outcomes.push({ sourceId: source.id, url: source.url, status: 'failed', reason: (error as Error).message }); continue; }
    }
    for (const url of targets) {
      if (options.limit && imported >= options.limit) break;
      const outcome: Outcome = { sourceId: source.id, url, status: 'failed' };
      try {
        if (!(await allowedByRobots(url, minIntervalMs))) { outcomes.push({ ...outcome, status: 'skipped', reason: 'robots.txt disallows this path' }); continue; }
        const response = await politeFetch(url, minIntervalMs);
        if (response.status === 401 || response.status === 403) { outcomes.push({ ...outcome, status: 'skipped', reason: `HTTP ${response.status}: access is restricted` }); continue; }
        if (!response.ok) { outcomes.push({ ...outcome, status: 'skipped', reason: `HTTP ${response.status}` }); continue; }
        const bytes = await readBody(response, maxBytes);
        const format = isPdf(bytes) ? 'pdf' : isZip(bytes) ? 'docx' : null;
        if (!format) { outcomes.push({ ...outcome, status: 'skipped', reason: `not a PDF or DOCX (${response.headers.get('content-type') ?? 'unknown type'})` }); continue; }
        let filename = decodeURIComponent(basename(new URL(response.url).pathname)) || `${source.id}.${format}`;
        if (!filename.toLowerCase().endsWith(`.${format}`)) filename += `.${format}`;
        const result: ImportResult = await importDocument(filename, bytes, {
          actor, institution: source.institution, region: source.region ?? region, permissionNote: source.permissionNote,
          source: { kind: 'collector', url: response.url, retrievedAt: now(), permissionNote: source.permissionNote,
            ...(response.headers.get('last-modified') ? { lastModified: response.headers.get('last-modified')! } : {}) },
        });
        Object.assign(outcome, { status: result.status, docId: result.docId ?? result.duplicateOf, reason: result.error, bytes: bytes.length });
        if (result.status === 'imported') imported++;
        log(`${result.status}: ${filename}`);
      } catch (error) { outcome.reason = (error as Error).message; }
      outcomes.push(outcome);
    }
  }
  const report = { startedAt, finishedAt: now(), userAgent: USER_AGENT, imported, outcomes,
    counts: outcomes.reduce<Record<string, number>>((acc, o) => ({ ...acc, [o.status]: (acc[o.status] ?? 0) + 1 }), {}) };
  await writeJson(labPath('collect-runs', `${startedAt.replace(/[:.]/g, '-')}.json`), report);
  return { ran: true, ...report };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const value = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const json = args.includes('--json');
  collect({
    manifest: value('--manifest'), run: args.includes('--run'), includeCandidates: args.includes('--include-candidates'),
    only: value('--only')?.split(','), limit: value('--limit') ? Number(value('--limit')) : undefined,
    log: json ? line => console.log(JSON.stringify({ event: 'progress', message: line })) : console.log,
  }).then(result => {
    if (json) console.log(JSON.stringify({ ok: true, result }));
    else if (!result.ran) {
      console.log('Plan only (nothing downloaded). Add --run to collect; candidates also need --include-candidates.\n');
      for (const item of (result as { planned: ReturnType<typeof plan> }).planned) console.log(`${item.willRun ? 'RUN ' : 'skip'}  [${item.status}] ${item.id}  ${item.url}`);
    } else console.log(JSON.stringify((result as { counts: unknown }).counts), `— report in ${labPath('collect-runs')}`);
  }).catch(error => { console.error(json ? JSON.stringify({ ok: false, error: { message: error.message } }) : error.message); process.exit(1); });
}
