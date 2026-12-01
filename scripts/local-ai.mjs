import { existsSync } from 'node:fs';
import models from '../shared/localModels.json' with {type:'json'};
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
if (existsSync('.env')) process.loadEnvFile('.env');
const model = process.env.MOTION_AI_MODEL || models.default;
const origin = new URL(process.env.MOTION_AI_URL || 'http://127.0.0.1:11434');
if (origin.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname) || origin.pathname !== '/' || origin.username || origin.password || origin.search || origin.hash) throw new Error('MOTION_AI_URL must be an HTTP loopback origin.');
if (!models.approved.includes(model)) throw new Error(`Choose an approved local model: ${models.approved.join(', ')}`);
const windowsExecutable = join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe');
let executable = process.platform === 'win32' && existsSync(windowsExecutable) ? windowsExecutable : 'ollama';
const run = (cmd, args) => new Promise((resolve, reject) => {
  const child = spawn(cmd, args, { stdio: 'inherit', windowsHide: true });
  child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`)));
});
export async function ensureAI(setup = false) {
  if (process.env.MOTION_AI === 'off') { console.log('Local AI disabled; deterministic/manual workflows available.'); return false; }
  const tags = async () => {
    const r = await fetch(`${origin.origin}/api/tags`, { signal: AbortSignal.timeout(1500), redirect: 'error' });
    if (!r.ok) throw new Error(`Runtime HTTP ${r.status}`); return r.json();
  };
  let installed;
  try { installed = await tags(); }
  catch {
    if (!existsSync(executable) && executable !== 'ollama') throw new Error('Ollama executable is missing.');
    if (setup && process.platform === 'win32' && !existsSync(executable)) {
      console.log('Installing the official Ollama Windows package using WinGet.');
      await run('winget', ['install', '--id', 'Ollama.Ollama', '--exact', '--source', 'winget', '--accept-source-agreements', '--accept-package-agreements', '--silent', '--disable-interactivity']);
      if (existsSync(windowsExecutable)) executable = windowsExecutable;
    }
    const child = spawn(executable, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true,
      env: { ...process.env, OLLAMA_HOST: origin.host, OLLAMA_NO_CLOUD: '1', OLLAMA_NUM_PARALLEL: '1', OLLAMA_MAX_LOADED_MODELS: '1' } });
    let startError;
    child.on('error', e => { startError = e; }); child.unref();
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 500));
      if (startError) throw new Error('Ollama could not start. Run npm run setup:ai to install the local runtime.');
      try { installed = await tags(); break; } catch {}
    }
    if (!installed) throw new Error('Ollama did not become available on loopback.');
  }
  if (!installed.models?.some(m => m.name === model)) {
    if (!setup) throw new Error(`Model ${model} is missing. Run npm run setup:ai once.`);
    await run(executable, ['pull', model]);
  }
  console.log(`Local AI: ${model} on ${origin.origin} (no API key).`);
  if (setup) {
    const response = await fetch(`${origin.origin}/api/chat`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, stream: false, think: false, keep_alive: '5m', options: { temperature: 0, num_ctx: 8192, num_predict: 100 }, messages: [{ role: 'user', content: 'Return JSON with status equal to ready.' }], format: { type: 'object', properties: { status: { type: 'string', enum: ['ready'] } }, required: ['status'], additionalProperties: false } }) });
    if (!response.ok) throw new Error(`Inference HTTP ${response.status}`);
    const data = await response.json();
    if (JSON.parse(data.message?.content || '{}').status !== 'ready') throw new Error('Structured inference check failed.');
    const show = await fetch(`${origin.origin}/api/show`, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model }) }).then(r => r.json());
    console.log(JSON.stringify({ structuredOutput: 'passed', details: show.details, loadMs: data.load_duration / 1e6, totalMs: data.total_duration / 1e6 }));
  }
  return true;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { await ensureAI(process.argv.includes('--setup')); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
