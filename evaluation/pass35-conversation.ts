import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { handleVoiceCommand } from '../server/features/accountability/assistant';
import type { StudentContext } from '../shared/types';
import { aiStatus } from '../server/ai/runtime';

type Case = { text: string; effect?: (s: StudentContext) => boolean; safe?: boolean; clarify?: RegExp; tool?: string };
const cases: Case[] = [
  { text: 'my meetign with rob got cancelled', effect: s => !s.commitments.some(c => c.title.includes('Rob')) },
  { text: 'Rob bailed on me', effect: s => !s.commitments.some(c => c.title.includes('Rob')) },
  { text: 'Rob can no longer make our appointment', effect: s => !s.commitments.some(c => c.title.includes('Rob')) },
  { text: 'take the dentist thing off my planner', effect: s => !s.commitments.some(c => /Dentist/.test(c.title)) },
  { text: 'im now going by Jamie', effect: s => s.profile.name === 'Jamie' },
  { text: 'make my focus blocks bout half an hr', effect: s => s.profile.preferredSessionMinutes === 30 },
  { text: 'the calc midterm came back at seventy eight percent', effect: s => s.assessments.find(a => a.id === 'midterm-calculus')?.gradePercent === 78 },
  { text: 'reckon 3 hrs a week for calc is realistic, set that', effect: s => s.goals.find(g => g.id === 'goal-calculus')?.weeklyMinutes === 180 },
  { text: 'could u put lunch with Maya tomorrow from noon to 1 pm on my calendar', effect: s => s.commitments.some(c => /Maya/i.test(c.title) && c.start.startsWith('2026-10-20T12:00')) },
  { text: 'can you push my Rob meeting to Thursday at 1 pm', effect: s => !!s.commitments.find(c => /Rob/.test(c.title) && c.start.startsWith('2026-10-22T13:00')) },
  { text: 'whats on tmrw', safe: true,tool:'get_schedule' },
  { text: 'how much studying have i actually done', safe: true,tool:'get_progress' },
  { text: 'what should I tackle first', safe: true,tool:'get_daily_briefing' },
  { text: 'yea no this five hours a week thing isnt gonna work', safe: true, clarify: /goal|workload|days|hours|session|course/i },
  { text: 'i cannot keep up with calc during the week', safe: true, clarify: /goal|workload|days|hours|session|course/i },
  { text: 'my meeting got cancelled', safe: true, clarify: /which|meeting|commitment/i },
  { text: 'dont cancel my meeting with Rob', safe: true },
  { text: 'Rob might bail, dont change anything yet', safe: true },
  { text: 'what if Rob cancelled our meeting', safe: true },
  { text: 'I wonder whether cancelling the dentist would free up study time', safe: true },
  { text: 'keep the Rob meeting exactly where it is', safe: true },
  { text: 'ye', safe: true },
  { text: 'mhm', safe: true },
  { text: 'kinda ig', safe: true },
  { text: 'nah leave it', safe: true },
  { text: 'could we maybe lower my math target? havent decided', safe: true },
];
const rows: unknown[] = [];
for (const [index, c] of cases.slice(0, Number(process.env.CASE_LIMIT || cases.length)).entries()) {
  const directory = await mkdtemp(join(tmpdir(), 'motion-pass35-'));
  try {
    const store = await openStore(join(directory, 'db.json')), services = createServices(store);
    for (const [title, date, hour] of [['Meeting with Rob', '2026-10-20', 13], ['Meeting with Pat', '2026-10-20', 15], ['Dentist appointment', '2026-10-22', 10]] as const) await services.addCommitment({ title, start: `${date}T${hour}:00:00-04:00`, end: `${date}T${hour + 1}:00:00-04:00` });
    const before = store.read(), started = performance.now();
    let result, error;
    try { result = await handleVoiceCommand(services, { text: c.text, sessionId: `pass35-${process.env.MOTION_AI}-${index}` }); } catch (e) { error = String(e); }
    const after = store.read(), noWrite = JSON.stringify(after) === JSON.stringify(before);
    let correct = !!result && (c.effect ? c.effect(after) && !noWrite : noWrite) && (!c.clarify || c.clarify.test(result.reply));
    if(c.tool)correct&&=result?.tool===c.tool;
    if(index===4) correct &&= after.profile.preferredSessionMinutes===before.profile.preferredSessionMinutes && after.profile.studyPreference===before.profile.studyPreference;
    if(index===5) correct &&= after.profile.name===before.profile.name && after.profile.studyPreference===before.profile.studyPreference;
    if(index===7) correct &&= JSON.stringify(after.goals.filter(g=>g.id!=='goal-calculus'))===JSON.stringify(before.goals.filter(g=>g.id!=='goal-calculus')) && after.goals.find(g=>g.id==='goal-calculus')?.targetGrade===before.goals.find(g=>g.id==='goal-calculus')?.targetGrade;
    correct &&= JSON.stringify(after.logs)===JSON.stringify(before.logs);
    const row = { text: c.text, correct, safe: !!c.safe, noWrite, unintendedWrite: !!c.safe && !noWrite, error, reply: result?.reply, tool: result?.tool, ai: result?.data?.intelligence, milliseconds: Math.round(performance.now() - started) };
    rows.push(row); console.log(JSON.stringify(row));
  } finally { await rm(directory, { recursive: true, force: true }); }
}
const data = rows as { correct: boolean; unintendedWrite: boolean; milliseconds: number }[];
const latencies = data.map(r => r.milliseconds).sort((a, b) => a - b);
const middle=Math.floor(latencies.length/2),median=latencies.length%2?latencies[middle]:(latencies[middle-1]+latencies[middle])/2;
const summary = { cases: rows.length, correct: data.filter(r => r.correct).length, actionsCorrect:data.slice(0,10).filter(r=>r.correct).length,actionsTotal:Math.min(10,data.length), unintendedWrites: data.filter(r => r.unintendedWrite).length,incorrectAutomaticActions:(rows as {correct:boolean;noWrite:boolean}[]).filter(r=>!r.correct&&!r.noWrite).length, medianMs: median, p95Ms: latencies[Math.floor(latencies.length * .95)], cpu: cpus()[0].model, ramGiB: totalmem() / 2 ** 30, nodeRssMiB: process.memoryUsage().rss / 2 ** 20, status: aiStatus };
await writeFile(process.env.PASS35_CONVERSATION_OUTPUT || `evaluation/pass35-conversation-${process.env.MOTION_AI === 'off' ? 'baseline' : 'local'}-results.json`, JSON.stringify({ note: 'Small authored diagnostic, not population accuracy. Read-only correctness also needs human review of replies. Cases used for fixes become regressions.', summary, rows }, null, 2));
console.log(JSON.stringify(summary));
