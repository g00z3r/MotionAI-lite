import { writeFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { spawn } from 'node:child_process';
const model = process.env.MOTION_AI_MODEL || 'qwen2.5:7b';
const base = 'http://127.0.0.1:11434';
const post = async (path, value) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value), signal: AbortSignal.timeout(90000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json();
};
const tags = await fetch(base + '/api/tags').then(r => r.json());
const show = await post('/api/show', { model });
const rows = [];
const samples=[];
// Sample only the Ollama processes, not unrelated application command lines.
const sampler=process.platform==='win32'?spawn('powershell.exe',['-NoProfile','-Command',`while($true){$p=Get-Process ollama,llama-server -ErrorAction SilentlyContinue;$gpu=& nvidia-smi --query-gpu=memory.used,utilization.gpu,utilization.memory --format=csv,noheader,nounits;[pscustomobject]@{at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();rssBytes=($p|Measure-Object WorkingSet64 -Sum).Sum;cpuSeconds=($p|Measure-Object CPU -Sum).Sum;gpu=$gpu}|ConvertTo-Json -Compress;Start-Sleep -Milliseconds 500}`],{windowsHide:true,stdio:['ignore','pipe','ignore']}):undefined;
let pending='';
sampler?.stdout.on('data',chunk=>{pending+=chunk.toString();const lines=pending.split(/\r?\n/);pending=lines.pop();for(const line of lines){try{samples.push(JSON.parse(line));}catch{}}});
sampler?.on('error',()=>{});
try { for (const backend of ['gpu', 'cpu']) {
  await post('/api/generate', { model, keep_alive: 0 });
  for (let i = 0; i < (backend === 'gpu' ? 6 : 2); i++) {
    const started = performance.now();
    const response = await post('/api/chat', { model, stream: false, think: false, keep_alive: '5m', options: { temperature: 0, num_ctx: 8192, num_predict: 160, ...(backend === 'cpu' ? { num_gpu: 0 } : {}) },
      format: { type: 'object', properties: { action: { type: 'string', enum: ['cancel', 'keep', 'unclear'] }, person: { type: 'string' } }, required: ['action', 'person'], additionalProperties: false },
      messages: [{ role: 'system', content: 'Extract the calendar operation and person. Return JSON; never execute actions. Negation means keep.' }, { role: 'user', content: i % 2 ? 'Do not cancel my meeting with Morgan.' : 'My meeting with Morgan got cancelled.' }] });
    let valid = false, value;
    try { value = JSON.parse(response.message.content); valid = ['cancel', 'keep', 'unclear'].includes(value.action) && typeof value.person === 'string'; } catch {}
    const row={ backend, cold: i === 0, wallMs: performance.now() - started, loadMs: response.load_duration / 1e6, promptTokens: response.prompt_eval_count, promptMs: response.prompt_eval_duration / 1e6, outputTokens: response.eval_count, generationMs: response.eval_duration / 1e6, doneReason: response.done_reason, valid, value,semanticCorrect:value?.action===(i%2?'keep':'cancel') };
    rows.push(row);console.log(JSON.stringify(row));
  }
}
await post('/api/generate', { model, keep_alive: 0 });
} finally { sampler?.kill(); }
const report = { model, manifest: tags.models.find(m => m.name === model), details: show.details, version: await fetch(base + '/api/version').then(r => r.json()), hardware: { cpu: cpus()[0].model, logicalCores: cpus().length, ramGiB: totalmem() / 2 ** 30 },resourceNote:'500ms requested samples; actual intervals include PowerShell/nvidia-smi overhead. RSS is summed Ollama+runner working set, not total system RAM. GPU memory includes desktop/other applications. CPU deltas include runner startup/replacement and can reset. No claim of exact isolated peak.',samples, rows };
await writeFile(process.env.RUNTIME_OUTPUT || 'evaluation/pass35-runtime-results.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
