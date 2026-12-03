import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import { ensureAI } from './local-ai.mjs';
if (process.argv.includes('--demo')) {
  process.env.MOTION_DEMO = '1';
  if (!existsSync(process.env.MOTION_DEMO_DB_PATH || 'data/fall-2026-demo/db.json'))
    throw new Error('Prepare the reviewed Fall 2026 workspace with npm run setup:demo before launching it.');
}
async function free(port) {
  await new Promise((resolve, reject) => {
    const server = createServer(); server.once('error', () => reject(new Error(`Port ${port} is occupied; no second MotionAI writer was started.`)));
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}
await free(Number(process.env.PORT || 3001)); await free(5173);
try { await ensureAI(); } catch (e) { console.warn(`Local AI unavailable: ${e.message} Manual and deterministic features remain available.`); }
const child = spawn(process.execPath, ['node_modules/concurrently/dist/bin/concurrently.js', '-k', '-n', 'api,web', 'tsx watch server/index.ts', 'vite --host 127.0.0.1 --strictPort'], { stdio: 'inherit', windowsHide: true });
child.on('exit', code => { process.exitCode = code || 0; });
