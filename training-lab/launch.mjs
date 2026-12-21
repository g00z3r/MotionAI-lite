// Launches the Training Lab: builds the UI when it is missing or stale, starts
// the server (unless it is already running) and opens the browser.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const port = Number(process.env.LAB_PORT || 3101);
const url = `http://127.0.0.1:${port}`;
const targetStore = resolve(process.env.LAB_DIR || 'data/training-lab-2026');

if (!existsSync('node_modules/tsx') || !existsSync('node_modules/vite')) {
  console.log('Installing dependencies (first run)…');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  if (spawnSync(npm, ['install'], { stdio: 'inherit', shell: process.platform === 'win32' }).status !== 0) { console.error('npm install failed.'); process.exit(1); }
}

const newest = dir => readdirSync(dir, { withFileTypes: true }).reduce((latest, entry) => {
  const path = join(dir, entry.name);
  return Math.max(latest, entry.isDirectory() ? newest(path) : statSync(path).mtimeMs);
}, 0);
const built = 'training-lab/dist/index.html';
const sources = Math.max(newest('training-lab/ui'), statSync('src/features/academic-ui/SyllabusSourcePage.tsx').mtimeMs);
if (!existsSync(built) || statSync(built).mtimeMs < sources) {
  console.log('Building the Training Lab interface…');
  const result = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'training-lab/vite.config.ts', '--logLevel', 'warn'], { stdio: 'inherit' });
  if (result.status !== 0) { console.error('The interface build failed.'); process.exit(1); }
}

async function health() {
  try {
    const r = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) });
    if (!r.ok) return null;
    const payload = await r.json();
    return payload?.ok ? (payload.result ?? payload) : null;
  } catch { return null; }
}

function openBrowser() {
  const [command, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  execFile(command, args, error => { if (error) console.log(`Open ${url} in your browser.`); });
}

const existing = await health();
if (existing) {
  console.log(`The Training Lab is already running at ${url} (store ${existing.store ?? 'unknown'}).`);
  if (existing.store && resolve(existing.store) !== targetStore) {
    console.warn(`Warning: running server uses ${existing.store}, but this launcher targets ${targetStore}. Stop the running server and relaunch to switch stores.`);
  }
  openBrowser();
  process.exit(0);
}
const server = spawn(process.execPath, ['--import', 'tsx', 'training-lab/server.ts'], { stdio: 'inherit', env: process.env });
server.on('exit', code => process.exit(code ?? 0));
for (let i = 0; i < 120 && !(await health()); i++) await delay(250);
if (await health()) { openBrowser(); console.log(`Training Lab store: ${targetStore}\nPress Ctrl+C to stop the Training Lab.`); }
else console.error(`The server did not respond at ${url}.`);
process.on('SIGINT', () => { server.kill('SIGINT'); });
