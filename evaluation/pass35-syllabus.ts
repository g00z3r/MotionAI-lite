import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createSeed } from '../server/core/seed';
import { extractPdfLayout } from '../server/features/academic/pdfLayout';
import { interpretSyllabus } from '../server/features/academic/syllabusInterpreter';
import { interpretSyllabusAI } from '../server/features/academic/syllabusAI';
import { syllabusExpected } from './syllabus-expected';
import { aiStatus } from '../server/ai/runtime';
import type { SyllabusDraft } from '../shared/types';
const sources = JSON.parse(await readFile('evaluation/syllabus-sources.json', 'utf8'));
sources.push(...JSON.parse(await readFile('evaluation/pass35-syllabus-sources.json', 'utf8')));
const annotations = { ...syllabusExpected, 'ubc-stat302': { code: 'STAT 302', assessments: [
  { name: 'Quizzes', pattern: 'quiz', date: null, weight: null },
  { name: 'WebWork', pattern: 'webwork|problem sets', date: null, weight: null },
  { name: 'Homework assignments', pattern: 'homework|assignment', date: null, weight: null },
  { name: 'Midterm', pattern: 'midterm', date: null, weight: null },
  { name: 'Final exam', pattern: 'final', date: null, weight: null }
], recurrences: [{ kind: 'lecture', days: [1,5], start: '10:30', end: '12:00' }], officeEntries: 2 } };
const variants = process.env.SYLLABUS_VARIANTS?.split(',')||(process.argv.includes('--compare') ? ['baseline', 'plain', 'layout', 'focused', 'hybrid'] : ['baseline', 'hybrid']);
if(variants.some(v=>!['baseline','plain','layout','focused','hybrid'].includes(v)))throw new Error('Unknown extraction comparison variant.');
const selected = process.env.SYLLABUS_SOURCES?.split(',');
const rows: Record<string, unknown>[] = [];
const implementationHash=createHash('sha256').update((await Promise.all(['server/ai/runtime.ts','server/features/academic/pdfLayout.ts','server/features/academic/syllabusInterpreter.ts','server/features/academic/syllabusAI.ts'].map(p=>readFile(p)))).map(b=>b.toString()).join('\n')).digest('hex');
for (const source of sources.filter((s: {id:string}) => !selected || selected.includes(s.id)).sort((a:{id:string},b:{id:string})=>selected?selected.indexOf(a.id)-selected.indexOf(b.id):0)) {
  let bytes;
  try { bytes = await readFile(`data/syllabus-corpus/${source.id}.pdf`); }
  catch { rows.push({ id: source.id, error: 'Source unavailable locally; excluded from metrics.' }); continue; }
  const state = createSeed(); state.semester = { id: source.id, label: source.id, start: source.start, end: source.end }; state.today = source.start;
  const layout = await extractPdfLayout({ filename: `${source.id}.pdf`, pdfBase64: bytes.toString('base64') });
  const baselineStarted=performance.now(),baseline = interpretSyllabus(layout, state),baselineMs=performance.now()-baselineStarted, expected = annotations[source.id as keyof typeof annotations];
  for (const variant of variants) {
    const started = performance.now(); let draft: SyllabusDraft, tasks = 0;
    try {
      if (variant === 'baseline') draft = baseline;
      else { const result = await interpretSyllabusAI(layout, state, baseline, variant); draft = result.draft; tasks = result.tasks; }
      const matched = new Set<number>();
      const fields = expected.assessments.map(label => {
        const i = draft.assessments.findIndex((a, i) => !matched.has(i) && new RegExp(label.pattern, 'i').test(a.title));
        if (i >= 0) matched.add(i);
        const a = draft.assessments[i];
        return { label: label.name, found: !!a, dateCorrect: !!a && a.dueDate === label.date, weightCorrect: !!a && a.weightPercent === label.weight, date: a?.dueDate, expectedDate: label.date, weight: a?.weightPercent, expectedWeight: label.weight };
      });
      const stageMs=variant==='baseline'?baselineMs:performance.now()-started;
      const row = { id: source.id, variant, sha256: createHash('sha256').update(bytes).digest('hex'), tasks, milliseconds: Math.round(stageMs),preprocessingMs:layout.milliseconds,deterministicMs:Math.round(baselineMs),measuredPhaseSumMs:Math.round(layout.milliseconds+baselineMs+(variant==='baseline'?0:stageMs)), pages: layout.pages, courseCodeCorrect:draft.courseCode?.replace(/\s/g,'')===expected.code.replace(/\s/g,''),extracted: draft.assessments.length, expected: expected.assessments.length, truePositives: matched.size, fields,
        falsePositives: draft.assessments.filter((_,i) => !matched.has(i)).map(a => ({ titleHash: createHash('sha256').update(a.title).digest('hex'), date: a.dueDate, weight: a.weightPercent })),
        recurrences: expected.recurrences.map(e => ({ ...e, found: draft.activities?.some(a => a.kind === e.kind && a.schedule?.startTime === e.start && a.schedule.endTime === e.end && JSON.stringify([...a.schedule.weekdays].sort()) === JSON.stringify([...e.days].sort())) || false })),
        officeExpected: expected.officeEntries, officeFound: draft.activities?.filter(a => a.kind === 'officeHours').length || 0,
        flagged: draft.assessments.filter(a => a.quality?.status !== 'confident').length,
        missingFields: draft.assessments.reduce((n,a) => n + Number(a.dueDate === null) + Number(a.weightPercent === null), 0) };
      rows.push(row); console.log(JSON.stringify(row));
      await writeFile(`data/syllabus-corpus/${source.id}-${variant}-pass35.json`, JSON.stringify(draft, null, 2));
    } catch (e) { const row = { id: source.id, variant, error: String(e), milliseconds: performance.now() - started }; rows.push(row); console.log(JSON.stringify(row)); }
    await writeFile(process.env.PASS35_SYLLABUS_OUTPUT || 'evaluation/pass35-syllabus-results.json', JSON.stringify({ model:aiStatus.model,implementationHash,evaluatedAt:new Date().toISOString(),note: 'Small source-based regression corpus from Pass 3; copyrighted full texts/drafts stay in ignored data. Unknown=null counts as correct when annotated. Office count is not person/time association accuracy. Flagged/missing counts are review-effort proxies, not measured student usability. Errors excluded, never silently scored as AI success. Plain/layout use a common metadata header task; bulk extraction differs in row formatting. Focused splits tasks; hybrid also retrieves sections and preserves parser facts.', rows }, null, 2));
  }
}
