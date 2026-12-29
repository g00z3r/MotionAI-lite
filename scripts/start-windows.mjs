import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

if (existsSync('.env') && typeof process.loadEnvFile === 'function') process.loadEnvFile('.env');

const port = Number(process.env.PORT || 3001);
const url = `http://127.0.0.1:${port}`;
const require = createRequire(import.meta.url);

async function probe() {
  try {
    const response = await fetch(`${url}/api/health`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(1000),
    });
    if (response.ok && response.headers.has('X-Motion-Api-Version')) {
      const health = await response.json();
      if (health?.ok === true && health.mode === 'engine') return 'ready';
    } else if (response.status === 503 && await response.text() === 'MotionAI is starting.') {
      return 'starting';
    } else {
      await response.body?.cancel();
    }
    return 'occupied';
  } catch (error) {
    return error.cause?.code === 'ECONNREFUSED' ? 'free' : 'occupied';
  }
}

async function waitForReady(state, keepWaiting) {
  const deadline = Date.now() + 30_000;
  while (keepWaiting(state) && Date.now() < deadline) {
    await delay(250);
    state = await probe();
  }
  return state;
}

function findDesktopTarget() {
  if (process.env.MOTION_WEB_ONLY === '1' || process.argv.includes('--web')) return undefined;
  try {
    const electronExe = require('electron');
    const mainScript = join(process.cwd(), 'integrations', 'desktop', 'main.cjs');
    if (typeof electronExe === 'string' && existsSync(electronExe) && existsSync(mainScript)) {
      return { command: electronExe, args: [mainScript], label: 'Motion Desktop' };
    }
  } catch {
    // Electron package unavailable; check packaged builds below.
  }
  const buildsDir = join(process.cwd(), 'data', 'desktop-builds');
  if (existsSync(buildsDir)) {
    const dirs = readdirSync(buildsDir).sort().reverse();
    for (const dir of dirs) {
      const exe = join(buildsDir, dir, 'Motion.exe');
      if (existsSync(exe)) return { command: exe, args: [], label: 'Motion.exe' };
    }
  }
  return undefined;
}

function openBrowser(message) {
  console.log(`${message} ${url}`);
  execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], error => {
    if (error) console.error(`Could not open the browser automatically. Open ${url} in your browser.`);
  });
}

function openMotionApp(message) {
  const desktop = findDesktopTarget();
  if (!desktop) {
    openBrowser(message);
    return;
  }
  console.log(`${message} Opening ${desktop.label} (web server: ${url})`);
  const env = { ...process.env, MOTION_DESKTOP_PORT: String(port) };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(desktop.command, desktop.args, {
    cwd: process.cwd(),
    env,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.once('error', error => {
    console.error(`Could not open ${desktop.label}: ${error.message}`);
    openBrowser('Falling back to browser at');
  });
  child.unref();
}

async function main() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 12)) {
    throw new Error('Install Node.js 22.12 or newer, then try again.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a whole number from 1 through 65535.');
  }

  const existing = await waitForReady(await probe(), state => state === 'starting');
  if (existing === 'ready') {
    openMotionApp('MotionAI-lite server is already running.');
    return;
  }
  if (existing === 'starting') {
    throw new Error(`MotionAI-lite is still starting at ${url}. Check its server window and try again.`);
  }
  if (existing === 'occupied') {
    throw new Error(`Port ${port} is occupied by a process the launcher could not identify as MotionAI-lite. Close the app using that port and try again.`);
  }
  if (!existsSync('node_modules/tsx/package.json')) {
    throw new Error('Dependencies are missing. Run npm ci from the MotionAI-lite folder first.');
  }
  if (!existsSync('dist/index.html')) {
    throw new Error('The built website is missing. Run npm run build from the MotionAI-lite folder first.');
  }

  console.log(`Starting MotionAI-lite web server at ${url}. Press Ctrl+C in this window to stop it.`);
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { stdio: 'inherit' });
  let stopped = false;
  const exit = new Promise(resolve => {
    server.once('error', error => {
      console.error(error.message);
      resolve(1);
    });
    server.once('exit', code => resolve(code ?? 1));
  }).then(code => {
    stopped = true;
    return code;
  });
  let state = await waitForReady(await probe(), current => !stopped && current !== 'ready');
  if (stopped && state === 'starting') {
    state = await waitForReady(state, current => current === 'starting');
  }
  if (state === 'ready') {
    openMotionApp(stopped ? 'MotionAI-lite server is already running.' : 'MotionAI-lite server is ready.');
    if (stopped) return;
  } else if (!stopped) {
    console.error(`MotionAI-lite did not become ready within 30 seconds. Check the server output above. When ready, open ${url}.`);
  }
  const code = await exit;
  process.exitCode = code && state === 'ready' && await probe() === 'ready' ? 0 : code;
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
