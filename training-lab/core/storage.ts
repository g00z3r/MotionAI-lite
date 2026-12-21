// File-based storage for the Training Lab. Writes are atomic (temp + rename);
// a cross-process lock file serializes writers (GUI server, CLI runs, agents).
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export const DEFAULT_LAB_DIR = 'data/training-lab-2026';
export const labDir = () => resolve(process.env.LAB_DIR || DEFAULT_LAB_DIR);
export const isDefaultLabDir = () => !process.env.LAB_DIR || resolve(process.env.LAB_DIR) === resolve(DEFAULT_LAB_DIR);
export const labPath = (...parts: string[]) => join(labDir(), ...parts);
export const docDir = (docId: string) => labPath('documents', safeId(docId));

export function safeId(value: string) {
  if (!/^[\w.@-]{1,120}$/.test(value) || value.includes('..')) throw new LabError('INVALID_ID', `Invalid identifier: ${value}`);
  return value;
}

export class LabError extends Error {
  constructor(public code: string, message: string, public details?: unknown) { super(message); }
}

export const now = () => new Date().toISOString();
export const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

/** Stable JSON: object keys sorted, so hashes do not depend on insertion order. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}
export const stableHash = (value: unknown) => sha256(stableJson(value));

export async function exists(path: string) {
  try { await stat(path); return true; } catch { return false; }
}

export async function readJson<T>(path: string, fallback?: T): Promise<T> {
  try { return JSON.parse(await readFile(path, 'utf8')) as T; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
}

/** Atomic write: a crash leaves either the old or the new file, never a torn one. */
export async function writeFileAtomic(path: string, data: string | Uint8Array) {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(temp, data);
  for (let attempt = 0; ; attempt++) {
    try { await rename(temp, path); return; }
    catch (error) {
      // Windows can briefly refuse to replace a file another process is reading.
      if (attempt >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        await rm(temp, { force: true });
        throw error;
      }
      await new Promise(r => setTimeout(r, 25 * (attempt + 1)));
    }
  }
}
export const writeJson = (path: string, value: unknown) => writeFileAtomic(path, JSON.stringify(value, null, 2) + '\n');

export async function appendJsonl(path: string, entries: unknown[]) {
  if (!entries.length) return;
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, entries.map(e => JSON.stringify(e)).join('\n') + '\n');
}

export async function readJsonl<T>(path: string): Promise<T[]> {
  try {
    const text = await readFile(path, 'utf8');
    // A torn trailing line (crash mid-append) is ignored rather than fatal.
    return text.split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line) as T]; } catch { return []; } });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export async function listDirs(path: string) {
  try { return (await readdir(path, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name).sort(); }
  catch { return []; }
}

// ---------- Cross-process write lock ----------

const lockContext = new AsyncLocalStorage<true>();
let processQueue: Promise<unknown> = Promise.resolve();
const STALE_MS = 30_000;

function alive(pid: number) {
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

async function acquire(lockPath: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  await mkdir(dirname(lockPath), { recursive: true });
  for (;;) {
    try {
      const handle = await open(lockPath, 'wx');
      await handle.writeFile(JSON.stringify({ pid: process.pid, host: hostname(), at: now() }));
      await handle.close();
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const holder = await readJson<{ pid?: number; host?: string }>(lockPath, {}).catch(() => ({} as { pid?: number; host?: string }));
      const info = await stat(lockPath).catch(() => undefined);
      const stale = !info || Date.now() - info.mtimeMs > STALE_MS || (holder.host === hostname() && holder.pid !== undefined && !alive(holder.pid));
      if (stale) { await rm(lockPath, { force: true }); continue; }
      if (Date.now() > deadline) throw new LabError('LOCKED', `The Training Lab store is busy (lock held by pid ${holder.pid ?? 'unknown'}). Retry shortly.`);
      await new Promise(r => setTimeout(r, 50));
    }
  }
}

/**
 * Run `fn` holding the store's exclusive write lock. Re-entrant within one async
 * call chain; serialized within the process; exclusive across processes.
 */
export async function withLock<T>(fn: () => Promise<T>, timeoutMs = 30_000): Promise<T> {
  if (lockContext.getStore()) return fn();
  const lockPath = labPath('.lock');
  const run = async () => {
    await acquire(lockPath, timeoutMs);
    const heartbeat = setInterval(() => { void writeFile(lockPath, JSON.stringify({ pid: process.pid, host: hostname(), at: now() })).catch(() => undefined); }, 5_000);
    heartbeat.unref();
    try { return await lockContext.run(true, fn); }
    finally { clearInterval(heartbeat); await rm(lockPath, { force: true }); }
  };
  const result = processQueue.then(run, run);
  processQueue = result.catch(() => undefined);
  return result;
}

let commitCache: string | undefined;
export function codeCommit() {
  if (commitCache) return commitCache;
  try {
    const head = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain', '--', 'training-lab', 'server', 'shared'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    commitCache = dirty ? `${head}+dirty` : head;
  } catch { commitCache = 'unknown'; }
  return commitCache;
}
