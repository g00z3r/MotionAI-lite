import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import type { ApplicationServices } from '../shared/services';
import { createTools, editAvailability, localTimestamp, parseDays, parseTime, resolveAssessment, resolveCourse, resolveDate } from '../server/features/accountability/voiceos/tools';
import { clearVoiceSession, handleVoiceCommand } from '../server/features/accountability/assistant';
import { timedBlocks } from '../src/features/academic-ui/calendarLayout';

const VOICEOS_DIR = resolve('server/features/accountability/voiceos');

async function makeTools() {
  const dir = await mkdtemp(join(tmpdir(), 'motion-voice-'));
  const store = await openStore(join(dir, 'db.json'));
  const services = createServices(store);
  const tools = new Map(createTools(services).map(t => [t.name, t]));
  const call = (name: string, args: Record<string, unknown> = {}) => {
    const tool = tools.get(name);
    if (!tool) throw new Error(`Unknown tool ${name}`);
    return tool.run(args);
  };
  return { dir, store, services, tools, call, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('VoiceOS manifest matches registered tools and follows confirmation & glance rules', async () => {
  const manifest = JSON.parse(await readFile(join(VOICEOS_DIR, 'voiceos.integration.json'), 'utf8'));
  const { tools, cleanup } = await makeTools();
  try {
    assert.equal(manifest.schemaVersion, 1);
    assert.match(manifest.id, /^[a-z0-9]+(\.[a-z0-9-]+)+$/);
    assert.ok(manifest.asr.vocabulary.length <= 50);

    const manifestTools = manifest.tools as Array<{ name: string; description: string; inputSchema: { properties?: Record<string, unknown> }; confirmation?: unknown }>;
    assert.deepEqual(manifestTools.map(t => t.name).sort(), [...tools.keys()].sort());

    for (const mt of manifestTools) {
      const impl = tools.get(mt.name)!;
      assert.ok(mt.description.length >= 20, `${mt.name} needs a routing description`);
      if (impl.readOnly) {
        assert.equal(mt.confirmation, undefined, `read-only tool ${mt.name} must not declare confirmation`);
      } else {
        assert.ok(mt.confirmation, `acting tool ${mt.name} must declare confirmation`);
        // Verify every {{binding}} in confirmation exists in inputSchema.properties
        const props = new Set(Object.keys(mt.inputSchema.properties ?? {}));
        const bindings = [...JSON.stringify(mt.confirmation).matchAll(/\{\{([a-zA-Z0-9_]+)\}\}/g)].map(m => m[1]);
        for (const b of bindings) assert.ok(props.has(b), `${mt.name} confirmation binds unknown arg {{${b}}}`);
      }
    }
  } finally { await cleanup(); }
});

test('name, date, time and availability helpers handle natural language and reject ambiguity', async () => {
  const { services, cleanup } = await makeTools();
  try {
    const ctx = await services.getStudentContext({});
    assert.equal(resolveCourse(ctx, 'calc').id, 'calculus');
    assert.equal(resolveCourse(ctx, 'MATH 201').id, 'calculus');
    assert.equal(resolveCourse(ctx, 'physics').id, 'physics');
    assert.equal(resolveAssessment(ctx, ctx.courses[0], 'midterm').id, 'midterm-calculus');
    assert.throws(() => resolveCourse(ctx, 'biology'), /Options:/);

    assert.equal(resolveDate(ctx, 'today'), '2026-10-19');
    assert.equal(resolveDate(ctx, 'yesterday'), '2026-10-18');
    assert.equal(resolveDate(ctx, 'tomorrow'), '2026-10-20');
    assert.equal(resolveDate(ctx, 'Thursday'), '2026-10-22');
    assert.equal(resolveDate(ctx, 'next Monday'), '2026-10-26');
    assert.equal(resolveDate(ctx, '2026-10-25'), '2026-10-25');
    assert.equal(localTimestamp('2026-10-20', '14:00', 'America/Toronto'), '2026-10-20T14:00:00-04:00');
    assert.throws(() => resolveDate(ctx, 'someday'), /INVALID_DATE|today/);

    assert.equal(parseTime('5pm'), '17:00');
    assert.equal(parseTime('9:30 am'), '09:30');
    assert.equal(parseTime('17:30'), '17:30');
    assert.deepEqual(parseDays('Thursday'), [4]);
    assert.deepEqual(parseDays('Mon and Wed'), [1, 3]);
    assert.deepEqual(parseDays('weekends'), [6, 7]);

    const removed = editAvailability(ctx.availability, [4], 'remove', '17:00', '20:00');
    assert.deepEqual(removed.filter(a => a.weekday === 4).map(a => `${a.startTime}-${a.endTime}`), ['14:00-17:00']);
    const added = editAvailability(removed, [6], 'add', '10:00', '12:00');
    assert.deepEqual(added.filter(a => a.weekday === 6).map(a => `${a.startTime}-${a.endTime}`), ['10:00-12:00', '14:00-20:00']);
    const cleared = editAvailability(added, [7], 'clear');
    assert.equal(cleared.filter(a => a.weekday === 7).length, 0);
  } finally { await cleanup(); }
});

test('voice tools read context, mutate shared state, trigger rescheduling and handle approval/staleness', async () => {
  const { store, call, cleanup } = await makeTools();
  try {
    const before = store.read();

    // Read tools return structured data + 1-3 glance blocks
    for (const name of ['planner_overview', 'get_schedule', 'get_daily_briefing', 'get_progress']) {
      const res = await call(name);
      const blocks = (res._voiceos_glance as { blocks: unknown[] }).blocks;
      assert.ok(blocks.length >= 1 && blocks.length <= 3, `${name} glance blocks`);
    }

    // Record grade -> updates weighted course grade + proposes schedule change
    const gradeRes = await call('record_grade', { course: 'calc', assessment: 'midterm', gradePercent: 84 });
    assert.equal(store.read().assessments.find(a => a.id === 'midterm-calculus')?.gradePercent, 84);
    assert.equal(store.read().courses.find(c => c.id === 'calculus')?.currentGrade, 79); // (72*20 + 84*30)/50 = 79.2 -> 79
    const firstProposal = (gradeRes.schedule as { proposalId: string; needsApproval: boolean; severity: string });
    assert.equal(firstProposal.severity, 'major');
    assert.equal(firstProposal.needsApproval, true);

    // Update goal -> makes earlier proposal stale and creates a fresh proposal
    const goalRes = await call('update_goal', { course: 'physics', targetGrade: 88, weeklyMinutes: 300 });
    assert.equal(store.read().goals.find(g => g.id === 'goal-physics')?.weeklyMinutes, 300);
    assert.equal(store.read().courses.find(c => c.id === 'physics')?.targetGrade, 88);
    assert.ok((goalRes.schedule as { proposalId: string }).proposalId);

    // Approving the stale first proposal regenerates instead of crashing
    const staleRes = await call('approve_schedule_change', { proposalId: firstProposal.proposalId });
    assert.equal(staleRes.regenerated, true);
    assert.equal(staleRes.applied, false);

    // Log missed study session -> records 0 minutes + creates proposal
    const logRes = await call('log_study', { course: 'calculus', status: 'missed', confidence: 1 });
    assert.equal(store.read().sessions.find(s => s.id === 'today-calculus')?.status, 'missed');
    assert.equal(store.read().courses.find(c => c.id === 'calculus')?.confidence, 1);
    assert.ok((logRes.schedule as { proposalId: string }).proposalId);

    // Add commitment with natural-language date/time -> persists in store + creates proposal
    const commitRes = await call('add_commitment', { title: 'Dentist appointment', date: 'tomorrow', startTime: '2pm', endTime: '3:30 pm' });
    const savedCommit = store.read().commitments.find(c => c.title === 'Dentist appointment');
    assert.equal(savedCommit?.start, '2026-10-20T14:00:00-04:00');
    assert.equal(savedCommit?.end, '2026-10-20T15:30:00-04:00');
    assert.equal((commitRes.schedule as { needsApproval: boolean }).needsApproval, true);
    assert.ok(((commitRes._voiceos_glance as { blocks: unknown[] }).blocks).length >= 2);

    // Add commitment using weekday + durationMinutes
    await call('add_commitment', { title: 'Lab meeting', date: 'Thursday', startTime: '17:00', durationMinutes: 90 });
    const labCommit = store.read().commitments.find(c => c.title === 'Lab meeting');
    assert.equal(labCommit?.start, '2026-10-22T17:00:00-04:00');
    assert.equal(labCommit?.end, '2026-10-22T18:30:00-04:00');

    // Invalid commitment times reject cleanly
    await assert.rejects(call('add_commitment', { title: 'Bad time', date: 'today', startTime: '15:00', endTime: '14:00' }), /later than start/);
    await assert.rejects(call('add_commitment', { title: 'No end', date: 'today', startTime: '15:00' }), /end time or a duration/);

    // Change availability -> updates store + creates proposal
    const availRes = await call('set_availability', { days: 'Thursday', action: 'remove', startTime: '17:00', endTime: '20:00' });
    assert.deepEqual(store.read().availability.filter(a => a.weekday === 4).map(a => `${a.startTime}-${a.endTime}`), ['14:00-17:00']);
    const latestProposalId = (availRes.schedule as { proposalId: string }).proposalId;

    // Approve latest proposal -> applies move while preserving completed sessions and logs
    const approveRes = await call('approve_schedule_change', { proposalId: latestProposalId });
    assert.equal(approveRes.applied, true);
    assert.ok(store.read().sessions.length > 12, 'Real engine generates the remaining semester');
    assert.deepEqual(store.read().sessions.filter(s => s.status === 'completed'), before.sessions.filter(s => s.status === 'completed'));
    assert.deepEqual(store.read().logs.slice(0, 4), before.logs);

    // Full study is reconciled too; a stable plan yields an applied no-change proposal.
    const proposalCount=store.read().proposals.length;
    const doneRes = await call('log_study', { course: 'cs', status: 'completed', actualMinutes: 45 });
    assert.equal(store.read().proposals.length,proposalCount+1);
    assert.equal((doneRes.schedule as {status:string}).status,'applied');
    assert.deepEqual((doneRes.schedule as {changes:unknown[]}).changes,[]);
    const logged=store.read().logs.at(-1)!;assert.equal(logged.actualMinutes,45);assert.equal(store.read().sessions.find(s=>s.id===logged.sessionId)?.status,'completed');

    // Duplicate log is rejected
    await assert.rejects(createServices(store).logStudySession({sessionId:logged.sessionId,status:'completed',actualMinutes:45}),/already has/);
  } finally { await cleanup(); }
});

test('minor proposals auto-apply when B classifies a proposal as minor', async () => {
    const { dir, services, cleanup } = await makeTools();
  try {
    let appliedWithApproved: boolean | undefined;
    const minorServices: ApplicationServices = {
      ...services,
      async previewScheduleChanges(input) {
        const p = await services.previewScheduleChanges(input);
        return { ...p, severity: 'minor' };
      },
      async applyScheduleChanges(input) {
        appliedWithApproved = input.approved;
        const p = await services.applyScheduleChanges({ proposalId: input.proposalId, approved: true });
        return { ...p, severity: 'minor' };
      }
    };
    const replan = createTools(minorServices).find(t => t.name === 'replan_schedule')!;
    const res = await replan.run({ reason: 'slight tweak' });
    assert.equal(appliedWithApproved, false);
    assert.equal((res.schedule as { status: string }).status, 'applied');

    appliedWithApproved = undefined;
    const addCommit = createTools(minorServices).find(t => t.name === 'add_commitment')!;
    const commitMinor = await addCommit.run({ title: 'Quick call', date: 'tomorrow', startTime: '11am', durationMinutes: 30 });
    // The real edit has already auto-applied its no-change proposal atomically.
    // The adapter must reuse it without another preview or apply call.
    assert.equal(appliedWithApproved, undefined);
    assert.equal((commitMinor.schedule as { status: string }).status, 'applied');
  } finally { await cleanup(); }
});

test('MCP server exposes all tools over MCP protocol and updates shared state end-to-end', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-mcp-e2e-'));
  const store = await openStore(join(dir, 'db.json'));
  const services = createServices(store);
  const mcpServer = new McpServer({ name: 'motion-planner', version: '0.1.0' });
  for (const tool of createTools(services)) {
    mcpServer.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: { readOnlyHint: tool.readOnly } },
      async (args: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(await tool.run(args)) }] })
    );
  }
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'voiceos-test-client', version: '0.1.0' });

  try {
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 15);

    const overview = await client.callTool({ name: 'planner_overview', arguments: {} });
    const overviewJson = JSON.parse(((overview.content as { text: string }[])[0]).text);
    assert.equal(overviewJson.today, '2026-10-19');

    // End-to-end write -> reschedule -> approve over MCP protocol
    const grade = await client.callTool({ name: 'record_grade', arguments: { course: 'calc', assessment: 'midterm', gradePercent: 90 } });
    const gradeJson = JSON.parse(((grade.content as { text: string }[])[0]).text);
    assert.equal(store.read().assessments.find(a => a.id === 'midterm-calculus')?.gradePercent, 90);
    assert.equal(gradeJson.schedule.needsApproval, true);

    const approved = await client.callTool({ name: 'approve_schedule_change', arguments: { proposalId: gradeJson.schedule.proposalId } });
    const approvedJson = JSON.parse(((approved.content as { text: string }[])[0]).text);
    assert.equal(approvedJson.applied, true);
    assert.ok(store.read().sessions.length > 12, 'Real engine generates the remaining semester');
  } finally {
    await client.close().catch(() => undefined);
    await mcpServer.close().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test('web voice assistant handles all 4 MVP commands with confirmation gating and schedule approval', async () => {
  const { store, services, cleanup } = await makeTools();
  try {
    // 1. Academic overview (read-only -> runs immediately)
    const overview = await handleVoiceCommand(services, { text: "What's my academic overview?" });
    assert.equal(overview.status, 'done');
    assert.equal(overview.tool, 'planner_overview');
    assert.equal(overview.mutated, false);
    assert.match(overview.reply, /Calculus II/);

    // 2. Tomorrow's schedule (read-only -> runs immediately for 2026-10-20)
    const sched = await handleVoiceCommand(services, { text: "What's my schedule tomorrow?" });
    assert.equal(sched.status, 'done');
    assert.equal(sched.tool, 'get_schedule');
    assert.equal(sched.data?.start, '2026-10-20');
    assert.equal(sched.data?.end, '2026-10-20');
    assert.match(sched.reply, /2026-10-20/);

    // 3. Record grade (acting -> requires confirmation before mutating)
    const gradePrompt = await handleVoiceCommand(services, { text: 'I got 55 percent on my calculus midterm.' });
    assert.equal(gradePrompt.status, 'needs_confirmation');
    assert.equal(gradePrompt.pendingAction?.tool, 'record_grade');
    assert.equal(store.read().assessments.find(a => a.id === 'midterm-calculus')?.gradePercent, null);

    const gradeDone = await handleVoiceCommand(services, { confirm: { tool: gradePrompt.pendingAction!.tool, args: gradePrompt.pendingAction!.args } });
    assert.equal(gradeDone.status, 'done');
    assert.equal(gradeDone.mutated, true);
    assert.equal(store.read().assessments.find(a => a.id === 'midterm-calculus')?.gradePercent, 55);
    assert.equal(gradeDone.schedule?.needsApproval, true);

    // 4. Add commitment (acting -> requires confirmation before mutating, then major approval)
    const workPrompt = await handleVoiceCommand(services, { text: 'I have work tomorrow from 2 PM to 6 PM.' });
    assert.equal(workPrompt.status, 'needs_confirmation');
    assert.equal(workPrompt.pendingAction?.tool, 'add_commitment');
    assert.equal(store.read().commitments.some(c => /work/i.test(c.title)), false);

    const workDone = await handleVoiceCommand(services, { confirm: { tool: workPrompt.pendingAction!.tool, args: workPrompt.pendingAction!.args } });
    assert.equal(workDone.status, 'done');
    assert.equal(workDone.mutated, true);
    const added = store.read().commitments.find(c => c.start === '2026-10-20T14:00:00-04:00' && c.end === '2026-10-20T18:00:00-04:00');
    assert.ok(added, 'commitment persisted with exact America/Toronto offset');
    assert.equal(workDone.schedule?.needsApproval, true);

    // Approve the major schedule proposal
    const approved = await handleVoiceCommand(services, { confirm: { tool: 'approve_schedule_change', args: { proposalId: workDone.schedule!.proposalId } } });
    assert.equal(approved.status, 'done');
    assert.ok(store.read().sessions.length > 12, 'Real engine generates the remaining semester');
  } finally { await cleanup(); }
});

test('morning briefing uses real student context including priorities, deadlines, unfinished work and commitments', async () => {
  const { store, services, cleanup } = await makeTools();
  const sid = 'briefing-test';
  try {
    // Add a missed past session so unfinished work is present in real state
    await store.mutate(s => {
      s.sessions.push({ id: 'past-missed-phys', courseId: 'physics', date: '2026-10-18', mode: 'flexible', durationMinutes: 60, status: 'missed', title: 'Problem set 2' });
    });

    const res = await handleVoiceCommand(services, { text: 'Give me my morning briefing.', sessionId: sid });
    assert.equal(res.status, 'done');
    assert.equal(res.tool, 'get_daily_briefing');
    assert.match(res.reply, /180 minutes planned/);
    assert.match(res.reply, /Top priorities:.*Calculus II/);
    assert.match(res.reply, /Upcoming deadlines:.*Midterm/);
    assert.match(res.reply, /Unfinished or missed work.*Problem set 2/);
    assert.match(res.reply, /Upcoming commitments:.*Research seminar/);
  } finally {
    clearVoiceSession(sid);
    await cleanup();
  }
});

test('multi-turn evening check-in understands short contextual replies, confirms before saving, updates confidence & commitments, and handles minor/major rescheduling', async () => {
  const { store, services, cleanup } = await makeTools();
  const sid = 'checkin-e2e';
  try {
    const beforeCompleted = store.read().sessions.filter(s => s.status === 'completed');

    // Greeting works conversationally
    const hi = await handleVoiceCommand(services, { text: 'Hi', sessionId: sid });
    assert.equal(hi.status, 'done');
    assert.match(hi.reply, /morning briefing/i);

    // Start evening check-in
    const t1 = await handleVoiceCommand(services, { text: "I'm done studying for today.", sessionId: sid });
    assert.equal(t1.status, 'done');
    assert.match(t1.reply, /Calculus II/);
    assert.match(t1.reply, /How did Calculus II go\?/);

    // Turn 2: shortened session ("Only 30 minutes")
    const t2 = await handleVoiceCommand(services, { text: 'Only 30 minutes', sessionId: sid });
    assert.equal(t2.status, 'done');
    assert.match(t2.reply, /Data Structures/);

    // Turn 3: completed + confidence increased ("Yeah, and I feel a lot more confident now")
    const t3 = await handleVoiceCommand(services, { text: 'Yeah, and I feel a lot more confident now.', sessionId: sid });
    assert.equal(t3.status, 'done');
    assert.match(t3.reply, /Cognitive Psychology/);

    // Turn 4: contextual "Move it to tomorrow" -> intentional postponement (NOT marked missed!)
    const t4 = await handleVoiceCommand(services, { text: 'Move it to tomorrow', sessionId: sid });
    assert.equal(t4.status, 'done');
    assert.match(t4.reply, /won't mark Cognitive Psychology as missed/);
    assert.match(t4.reply, /Mechanics/);

    // Turn 5: contextual "Not really" -> missed -> moves to wrap-up question
    const t5 = await handleVoiceCommand(services, { text: 'Not really', sessionId: sid });
    assert.equal(t5.status, 'done');
    assert.match(t5.reply, /availability or commitments/i);

    // Turn 6: add a commitment during wrap-up -> triggers confirmation summary before saving
    const t6 = await handleVoiceCommand(services, { text: 'I have work tomorrow from 2 PM to 6 PM', sessionId: sid });
    assert.equal(t6.status, 'needs_confirmation');
    assert.equal(t6.pendingAction?.tool, 'submit_check_in');
    assert.match(t6.reply, /Calculus II: 30 min completed/);
    assert.match(t6.reply, /Data Structures: 45 min completed/);
    assert.doesNotMatch(t6.reply, /Cognitive Psychology: missed/);
    assert.match(t6.reply, /Mechanics: missed/);
    assert.match(t6.reply, /Data Structures 5\/5/);
    assert.match(t6.reply, /Work/);

    // Nothing written to store before confirmation!
    assert.equal(store.read().checkIns.length, 0);
    assert.equal(store.read().sessions.find(s => s.id === 'today-calculus')?.status, 'planned');

    // Confirm check-in -> persists check-in, logs, confidence, commitment, and proposes schedule change
    const saved = await handleVoiceCommand(services, { confirm: { tool: t6.pendingAction!.tool, args: t6.pendingAction!.args }, sessionId: sid });
    assert.equal(saved.status, 'done');
    assert.equal(saved.mutated, true);
    assert.equal(store.read().checkIns.length, 1);
    assert.equal(store.read().sessions.find(s => s.id === 'today-calculus')?.status, 'completed');
    assert.equal(store.read().logs.find(l => l.sessionId === 'today-calculus')?.actualMinutes, 30);
    assert.equal(store.read().courses.find(c => c.id === 'cs')?.confidence, 5);
    assert.equal(store.read().sessions.find(s => s.id === 'today-psych')?.status, 'planned');
    assert.equal(store.read().sessions.find(s => s.id === 'today-physics')?.status, 'missed');
    assert.ok(store.read().commitments.some(c => c.start === '2026-10-20T14:00:00-04:00' && c.end === '2026-10-20T18:00:00-04:00'));
    assert.equal(saved.schedule?.needsApproval, true);

    // Approve the major schedule change -> calendar updates while preserving earlier completed sessions
    const approved = await handleVoiceCommand(services, { confirm: { tool: 'approve_schedule_change', args: { proposalId: saved.schedule!.proposalId } }, sessionId: sid });
    assert.equal(approved.status, 'done');
    assert.ok(store.read().sessions.length > 12, 'Real engine generates the remaining semester');
    for (const prev of beforeCompleted) {
      assert.equal(store.read().sessions.find(s => s.id === prev.id)?.status, 'completed');
    }
  } finally {
    clearVoiceSession(sid);
    await cleanup();
  }
});

test('evening check-in automatically applies minor schedule proposals when B classifies them as minor', async () => {
  const { services, cleanup } = await makeTools();
  const sid = 'checkin-minor';
  try {
    let appliedApprovedFlag: boolean | undefined;
    const minorServices: ApplicationServices = {
      ...services,
      async submitCheckIn(input) {
        const res = await services.submitCheckIn(input);
        return { ...res, proposal: { ...res.proposal, severity: 'minor' } };
      },
      async applyScheduleChanges(input) {
        appliedApprovedFlag = input.approved;
        const p = await services.applyScheduleChanges({ proposalId: input.proposalId, approved: true });
        return { ...p, severity: 'minor' };
      }
    };

    const res = await handleVoiceCommand(minorServices, {
      confirm: { tool: 'submit_check_in', args: { date: '2026-10-19', confidence: { calculus: 3 }, note: 'Quick check-in', reports: [{ sessionId: 'today-calculus', actualMinutes: 30, status: 'completed' }] } },
      sessionId: sid
    });
    assert.equal(appliedApprovedFlag, false);
    assert.equal(res.schedule?.status, 'applied');
    assert.equal(res.schedule?.needsApproval, false);
  } finally {
    clearVoiceSession(sid);
    await cleanup();
  }
});

test('casual bidirectional coaching phrases: caught up, finished everything, falling behind, personal time, and break day', async () => {
  const sid = 'vision-phrases';

  // 1. Caught up with calculus -> proposes replan WITHOUT fabricating completed sessions, study logs, or confidence increases
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const logsBefore = store.read().logs.length;
      const p = await handleVoiceCommand(services, { text: "I'm already caught up with calculus.", sessionId: sid });
      assert.equal(p.status, 'needs_confirmation');
      assert.equal(p.pendingAction?.tool, 'replan_schedule');
      const done = await handleVoiceCommand(services, { confirm: { tool: p.pendingAction!.tool, args: p.pendingAction!.args }, sessionId: sid });
      assert.equal(store.read().courses.find(c => c.id === 'calculus')?.confidence, 2); // unchanged!
      assert.equal(store.read().sessions.find(s => s.id === 'today-calculus')?.status, 'planned'); // not fabricated!
      assert.equal(store.read().logs.length, logsBefore); // no fabricated study minutes!
      assert.ok(done.schedule?.proposalId);

      // Only when student explicitly states improved confidence does confidence change (still zero fabricated study logs)
      const pConf = await handleVoiceCommand(services, { text: "I'm caught up with calculus and feel much more confident.", sessionId: sid });
      assert.equal(pConf.status, 'needs_confirmation');
      assert.equal(pConf.pendingAction?.tool, 'submit_check_in');
      await handleVoiceCommand(services, { confirm: { tool: pConf.pendingAction!.tool, args: pConf.pendingAction!.args }, sessionId: sid });
      assert.equal(store.read().courses.find(c => c.id === 'calculus')?.confidence, 3);
      assert.equal(store.read().logs.length, logsBefore);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 2. Finished everything today -> asks for actual study time first (no fabricated minutes), then logs stated duration
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const ask = await handleVoiceCommand(services, { text: 'I finished everything I needed to do today.', sessionId: sid });
      assert.equal(ask.status, 'done');
      assert.match(ask.reply, /how many minutes/i);

      const p = await handleVoiceCommand(services, { text: 'About 30 minutes each', sessionId: sid });
      assert.equal(p.status, 'needs_confirmation');
      await handleVoiceCommand(services, { confirm: { tool: p.pendingAction!.tool, args: p.pendingAction!.args }, sessionId: sid });
      assert.equal(store.read().sessions.filter(s => s.date === '2026-10-19' && s.status === 'completed').length, 4);
      assert.equal(store.read().logs.find(l => l.sessionId === 'today-calculus')?.actualMinutes, 30);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 3. Falling behind in unknown course ("chemistry") clarifies; known course ("physics") lowers confidence & replans
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const ask = await handleVoiceCommand(services, { text: "I'm falling behind in chemistry.", sessionId: sid });
      assert.equal(ask.status, 'done');
      assert.match(ask.reply, /Which of your courses/);

      const p = await handleVoiceCommand(services, { text: "I'm falling behind in physics.", sessionId: sid });
      assert.equal(p.status, 'needs_confirmation');
      await handleVoiceCommand(services, { confirm: { tool: p.pendingAction!.tool, args: p.pendingAction!.args }, sessionId: sid });
      assert.equal(store.read().courses.find(c => c.id === 'physics')?.confidence, 2);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 4. Personal time ("I want to go out with my friends tonight") -> asks for time -> adds commitment & replans
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const ask = await handleVoiceCommand(services, { text: 'I want to go out with my friends tonight.', sessionId: sid });
      assert.equal(ask.status, 'done');
      assert.match(ask.reply, /what time/i);

      const p = await handleVoiceCommand(services, { text: '6 PM to 10 PM', sessionId: sid });
      assert.equal(p.status, 'needs_confirmation');
      assert.equal(p.pendingAction?.tool, 'add_commitment');
      await handleVoiceCommand(services, { confirm: { tool: p.pendingAction!.tool, args: p.pendingAction!.args }, sessionId: sid });
      assert.ok(store.read().commitments.some(c => c.title === 'Time with friends' && c.start === '2026-10-19T18:00:00-04:00' && c.end === '2026-10-19T22:00:00-04:00'));
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 5. Intentional break ("I just want a break today") -> protects break as commitment, NOT missed sessions
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const p = await handleVoiceCommand(services, { text: 'I just want a break today.', sessionId: sid });
      assert.equal(p.status, 'needs_confirmation');
      assert.equal(p.pendingAction?.tool, 'add_commitment');
      const done = await handleVoiceCommand(services, { confirm: { tool: p.pendingAction!.tool, args: p.pendingAction!.args }, sessionId: sid });
      assert.equal(store.read().sessions.filter(s => s.date === '2026-10-19' && s.status === 'missed').length, 0);
      assert.ok(store.read().commitments.some(c => c.title === 'Personal break' && c.start.startsWith('2026-10-19T')));
      assert.ok(done.schedule?.proposalId);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }
});

test('confidence and evening check-in reuse exactly one committed proposal; morning briefing knows priorities',async()=>{
 const {store,services,cleanup}=await makeTools();
 try{
  let previews=0,checkIns=0;const wrapped:ApplicationServices={...services,async previewScheduleChanges(i){previews++;return services.previewScheduleChanges(i);},async submitCheckIn(i){checkIns++;return services.submitCheckIn(i);}};
  const tools=new Map(createTools(wrapped).map(t=>[t.name,t]));const call=(name:string,args:unknown={})=>tools.get(name)!.run(args);
  const first=await call('get_daily_briefing');assert.match((first.briefing as {text:string}).text,/Alex/);assert.match((first.briefing as {text:string}).text,/goal|Start with/);
  await call('update_confidence',{course:'physics'});assert.equal(store.read().courses.find(c=>c.id==='physics')?.confidence,2);assert.equal(checkIns,1);assert.equal(previews,0);assert.equal(store.read().logs.length,4);
  const start=await call('evening_check_in');assert.match(String(start.message),/How did Calculus/);assert.equal(checkIns,1);
  const before=store.read().proposals.length;const result=await call('evening_check_in',{reports:[{course:'calculus',status:'completed',actualMinutes:20}],note:'Only 20 minutes today'});
  assert.equal(store.read().logs.at(-1)?.actualMinutes,20);assert.equal(store.read().proposals.length,before+1);assert.equal(previews,0);assert.equal(checkIns,2);
  const p=result.schedule as {proposalId:string};assert.equal(store.read().proposals.at(-1)?.sourceRevision,store.read().revision);await call('approve_schedule_change',{proposalId:p.proposalId});assert.ok(store.read().sessions.some(s=>s.title==='Catch-up study'));
 }finally{await cleanup();}
});

test('browser spoken phrases perform structured updates with real engine, including conversation context',async()=>{
 const {services,store,cleanup}=await makeTools();const {createBrowserConversation}=await import('../server/features/accountability/voiceos/browserConversation');const send=createBrowserConversation(services);
 try{
  assert.ok((await send('What should I study today?')).briefing);
  assert.ok((await send('What assignments do I have coming up?')).deadlines);
  await send('I got 55% on my Calculus midterm.');assert.equal(store.read().assessments.find(a=>a.id==='midterm-calculus')?.gradePercent,55);
  await send("I'm struggling with Physics.");assert.equal(store.read().courses.find(c=>c.id==='physics')?.confidence,2);
  await send('I only studied for 20 minutes.');assert.equal(store.read().logs.at(-1)?.actualMinutes,20);assert.equal(store.read().sessions.find(s=>s.id===store.read().logs.at(-1)?.sessionId)?.courseId,'physics');
  await send("I didn't get around to studying Calculus today.");assert.equal(store.read().sessions.find(s=>s.id==='today-calculus')?.status,'missed');
  await send("I can't study on Wednesday anymore.");assert.equal(store.read().availability.some(a=>a.weekday===3),false);
  await send('Can you adjust my study plan?');const result=await send('Approve those changes.');assert.equal(result.applied,true);
 }finally{await cleanup();}
});
import {bindRecognition,type Recognition} from '../src/features/academic-ui/VoiceExperience';

test('manual onboarding and voice adaptation work without OpenAI and create one proposal per update',async()=>{
 const {dir,store,services,cleanup}=await makeTools();const key=process.env.OPENAI_API_KEY;
 delete process.env.OPENAI_API_KEY;
 try{
  await assert.rejects(services.importSyllabus({filename:'syllabus.pdf',pdfBase64:'JVBERi0='}),/OPENAI_API_KEY/);
  const original=store.read();
  const term=await services.createSemester({label:'Manual integration',start:'2026-10-19',end:'2026-11-01'});
  await services.selectSemester({id:term.id});
  await services.updateStudentProfile({patch:{name:'Manual Student',preferredSessionMinutes:45,studyPreference:'afternoon'}});
  const course=await services.saveCourse({code:'TEST101',name:'Integration Course',color:'#123456',difficulty:3,confidence:3,targetGrade:85});
  const assessment=await services.saveAssessment({courseId:course.id,title:'Final',dueDate:'2026-11-01',weightPercent:100});
  await services.updateAvailability({availability:Array.from({length:7},(_,i)=>({id:`day-${i}`,weekday:i+1,startTime:'09:00',endTime:'20:00'}))});
  assert.equal(store.read().goals[0].weeklyMinutes,240);
  assert.equal(store.read().proposals.length,0,'onboarding does not publish intermediate plans');
  const plan=await services.generateSemesterPlan({start:term.start,end:term.end});
  await assert.rejects(services.applyScheduleChanges({proposalId:plan.id,approved:false}),/Approve/);
  await services.applyScheduleChanges({proposalId:plan.id,approved:true});
  const baseline=store.read();assert.ok(baseline.sessions.length>0);
  let previews=0;
  const wrapped:ApplicationServices={...services,async previewScheduleChanges(input){previews++;return services.previewScheduleChanges(input);}};
  const tools=new Map(createTools(wrapped).map(t=>[t.name,t]));
  const once=async(name:string,args:Record<string,unknown>)=>{
   const before=store.read();const result=await tools.get(name)!.run(args);
   const after=store.read();assert.equal(after.proposals.length,before.proposals.length+1,`${name}: exactly one proposal`);
   assert.equal((result.schedule as {proposalId:string}).proposalId,after.proposals.at(-1)!.id);
   return after.proposals.at(-1)!;
  };
  const ahead=baseline.sessions.filter(s=>s.date===baseline.today).sort((a,b)=>(a.mode==='timed'?a.start:'~').localeCompare(b.mode==='timed'?b.start:'~'))[0];assert.ok(ahead);
  const proposal=await once('log_study',{course:course.name,status:'completed',actualMinutes:ahead.durationMinutes+60,date:'today'});
  assert.equal(previews,1,'study logs need one explicit preview');
  const beforeApproval=store.read().sessions;
  assert.deepEqual(beforeApproval.find(s=>s.id===ahead.id),{...ahead,status:'completed'});
  await services.applyScheduleChanges({proposalId:proposal.id,approved:true});
  const remaining=(await services.getSchedule({start:term.start,end:term.end})).sessions.filter(s=>s.status==='planned').reduce((n,s)=>n+s.durationMinutes,0);
  assert.equal(remaining,baseline.sessions.reduce((n,s)=>n+s.durationMinutes,0)-ahead.durationMinutes-60,'working ahead removes actual remaining allocations');
  await once('record_grade',{course:course.name,assessment:'Final',gradePercent:40});
  await once('update_goal',{course:course.name,weeklyMinutes:300});
  await once('set_availability',{days:'Sunday',action:'clear'});
  await once('add_commitment',{title:'Intentional break',date:'tomorrow',startTime:'14:00',endTime:'16:00'});
  await once('update_confidence',{course:course.name,confidence:1});
  await once('evening_check_in',{reports:[],note:'No additional work reported'});
  assert.equal(previews,1,'editing/check-in proposals are reused without extra previews');
  const latest=store.read().proposals.at(-1)!;
  if(latest.severity==='major')await assert.rejects(services.applyScheduleChanges({proposalId:latest.id,approved:false}),/Approve/);
  await services.applyScheduleChanges({proposalId:latest.id,approved:true});
  assert.equal(store.read().assessments.find(a=>a.id===assessment.id)!.dueDate,assessment.dueDate);
  const persisted=await openStore(join(dir,'db.json'));assert.deepEqual(persisted.read(),JSON.parse(JSON.stringify(store.read())));
  await services.selectSemester({id:original.semester.id});
  assert.deepEqual(store.read().sessions,original.sessions,'original semester history survives');
 }finally{if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;await cleanup();}
});

test('consecutive recordings reset final/interim text and detach every old listener',()=>{
 const recording=()=>({continuous:true,interimResults:true,lang:'en-CA',onresult:null,onerror:null,onend:null,start(){},stop(){},abort(){}} as Recognition);
 const result=(text:string,isFinal:boolean)=>({isFinal,0:{transcript:text}});
 const first=recording();let transcript='';let ends=0;
 const detachFirst=bindRecognition(first,{text:value=>transcript=value,end:()=>ends++,error:()=>{}});
 first.onresult!({results:[result('Calculus',true),result('mid',false)]});
 assert.equal(transcript,'Calculus mid');
 first.onresult!({results:[result('Calculus',true),result('midterm',true)]});
 assert.equal(transcript,'Calculus midterm');
 const staleResult=first.onresult!;const staleEnd=first.onend!;
 detachFirst();assert.equal(first.onresult,null);assert.equal(first.onend,null);assert.equal(first.onerror,null);
 transcript='';const second=recording();const detachSecond=bindRecognition(second,{text:value=>transcript=value,end:()=>ends++,error:()=>{}});
 staleResult({results:[result('old speech',true)]});staleEnd();assert.equal(transcript,'');assert.equal(ends,0);
 second.onresult!({results:[result('Physics',false)]});assert.equal(transcript,'Physics');
 second.onresult!({results:[result('Physics today',true)]});assert.equal(transcript,'Physics today');
 second.onresult!({results:[result('Physics today',true)]});assert.equal(transcript,'Physics today');
 detachSecond();
});

test('structured AI cards and extended adaptive phrases (party, busy tomorrow, falling behind follow-up, finished early)', async () => {
  const sid = 'cards-and-phrases';
  const { store, services, cleanup } = await makeTools();
  try {
    // Structured briefing card uses real application state
    const brief = await handleVoiceCommand(services, { text: 'Morning briefing', sessionId: sid });
    assert.equal(brief.card?.kind, 'briefing');
    if (brief.card?.kind === 'briefing') {
      assert.equal(brief.card.plannedMinutes, 180);
      assert.equal(brief.card.sessionCount, 4);
      assert.ok(brief.card.focus.length === 4);
      assert.ok(brief.card.watchOut?.course);
    }

    // "I'm falling behind." -> asks which course -> follow-up "physics" proposes priority boost
    const askCourse = await handleVoiceCommand(services, { text: "I'm falling behind.", sessionId: sid });
    assert.equal(askCourse.status, 'done');
    assert.match(askCourse.reply, /Which of your courses/);
    const behindPhys = await handleVoiceCommand(services, { text: 'physics', sessionId: sid });
    assert.equal(behindPhys.status, 'needs_confirmation');
    assert.equal(behindPhys.pendingAction?.tool, 'submit_check_in');

    // "I wanna party tonight." -> asks time -> "8 PM to 11 PM" -> adds protected commitment + proposal card
    const partyAsk = await handleVoiceCommand(services, { text: 'I wanna party tonight.', sessionId: sid });
    assert.equal(partyAsk.status, 'done');
    assert.match(partyAsk.reply, /what time/i);
    const partyConfirm = await handleVoiceCommand(services, { text: '8 PM to 11 PM', sessionId: sid });
    assert.equal(partyConfirm.status, 'needs_confirmation');
    assert.equal(partyConfirm.pendingAction?.tool, 'add_commitment');
    const partyDone = await handleVoiceCommand(services, { confirm: { tool: partyConfirm.pendingAction!.tool, args: partyConfirm.pendingAction!.args }, sessionId: sid });
    assert.equal(partyDone.card?.kind, 'proposal');
    assert.ok(store.read().commitments.some(c => c.title === 'Party' && c.start === '2026-10-19T20:00:00-04:00'));

    // "I'm busy tomorrow." -> asks time -> "all day" -> protects tomorrow as commitment
    const busyAsk = await handleVoiceCommand(services, { text: "I'm busy tomorrow.", sessionId: sid });
    assert.equal(busyAsk.status, 'done');
    const busyConfirm = await handleVoiceCommand(services, { text: 'all day', sessionId: sid });
    assert.equal(busyConfirm.status, 'needs_confirmation');
    assert.equal(busyConfirm.pendingAction?.tool, 'add_commitment');

    // "I finished my assignment early." -> proposes replan without fabricating logs
    const logsBefore = store.read().logs.length;
    const early = await handleVoiceCommand(services, { text: 'I finished my assignment early.', sessionId: sid });
    assert.equal(early.status, 'needs_confirmation');
    assert.equal(early.pendingAction?.tool, 'replan_schedule');
    assert.equal(store.read().logs.length, logsBefore);
  } finally {
    clearVoiceSession(sid);
    await cleanup();
  }
});

test('P0 regression: exact failing hangout, party follow-up, caught-up, falling-behind and day-off phrases actually adapt calendar', async () => {
  const sid = 'p0-adapt';

  // 1. Exact hangout sentence with "4:00 p.m. to 6:00 p.m." + push down reviews -> adds commitment AND clears 2026-10-20 study sessions
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const p = await handleVoiceCommand(services, {
        text: 'I have a hangout tomorrow from 4:00 p.m. to 6:00 p.m. can you push down all of my reviews to the next day or allocated throughout the weekend',
        sessionId: sid
      });
      assert.equal(p.status, 'needs_confirmation');
      assert.equal(p.pendingAction?.tool, 'add_commitment');
      const done = await handleVoiceCommand(services, { confirm: { tool: p.pendingAction!.tool, args: p.pendingAction!.args }, sessionId: sid });
      assert.ok(store.read().commitments.some(c => c.title === 'Hangout' && c.start === '2026-10-20T16:00:00-04:00' && c.end === '2026-10-20T18:00:00-04:00'));
      assert.equal(done.schedule?.needsApproval, true);
      await handleVoiceCommand(services, { confirm: { tool: 'approve_schedule_change', args: { proposalId: done.schedule!.proposalId } }, sessionId: sid });
      assert.equal(store.read().sessions.filter(s => s.date === '2026-10-20' && s.status === 'planned').length, 0, 'all tomorrow reviews moved off 2026-10-20');
      assert.ok(store.read().sessions.filter(s => s.date > '2026-10-20' && s.status === 'planned').length > 0, 'workload preserved on later days');
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 2. Exact party multi-turn with "from 6:00 p.m. to 10:00 p.m. I'm going to be partying" -> adds commitment AND clears 2026-10-20
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const ask = await handleVoiceCommand(services, { text: 'I want to party tomorrow push back all of my tasks for tomorrow', sessionId: sid });
      assert.equal(ask.status, 'done');
      assert.match(ask.reply, /what time/i);

      const p = await handleVoiceCommand(services, { text: "from 6:00 p.m. to 10:00 p.m. I'm going to be partying", sessionId: sid });
      assert.equal(p.status, 'needs_confirmation');
      assert.equal(p.pendingAction?.tool, 'add_commitment');
      const done = await handleVoiceCommand(services, { confirm: { tool: p.pendingAction!.tool, args: p.pendingAction!.args }, sessionId: sid });
      assert.ok(store.read().commitments.some(c => c.title === 'Party' && c.start === '2026-10-20T18:00:00-04:00' && c.end === '2026-10-20T22:00:00-04:00'));
      await handleVoiceCommand(services, { confirm: { tool: 'approve_schedule_change', args: { proposalId: done.schedule!.proposalId } }, sessionId: sid });
      assert.equal(store.read().sessions.filter(s => s.date === '2026-10-20' && s.status === 'planned').length, 0);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 3. Caught up with calculus -> removes today's calculus study session on approval without fabricating logs
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const logsBefore = store.read().logs.length;
      const p = await handleVoiceCommand(services, { text: "I'm already caught up with calculus, so I don't need to study it today.", sessionId: sid });
      assert.equal(p.status, 'needs_confirmation');
      const done = await handleVoiceCommand(services, { confirm: { tool: p.pendingAction!.tool, args: p.pendingAction!.args }, sessionId: sid });
      await handleVoiceCommand(services, { confirm: { tool: 'approve_schedule_change', args: { proposalId: done.schedule!.proposalId } }, sessionId: sid });
      assert.equal(store.read().sessions.filter(s => s.courseId === 'calculus' && s.date === '2026-10-19' && s.status === 'planned').length, 0);
      assert.equal(store.read().logs.length, logsBefore);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 4. Falling behind in data structures -> lowers confidence and proposes updated schedule
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const p = await handleVoiceCommand(services, { text: "I'm falling behind in data structures. Can you give me more time to study it?", sessionId: sid });
      assert.equal(p.status, 'needs_confirmation');
      const done = await handleVoiceCommand(services, { confirm: { tool: p.pendingAction!.tool, args: p.pendingAction!.args }, sessionId: sid });
      assert.equal(store.read().courses.find(c => c.id === 'cs')?.confidence, 3);
      assert.ok(done.schedule?.proposalId);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 5. Take tomorrow off -> adds Personal break on 2026-10-20 and moves all planned sessions off 2026-10-20
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const p = await handleVoiceCommand(services, { text: 'I want to take tomorrow off.', sessionId: sid });
      assert.equal(p.status, 'needs_confirmation');
      assert.equal(p.pendingAction?.tool, 'add_commitment');
      const done = await handleVoiceCommand(services, { confirm: { tool: p.pendingAction!.tool, args: p.pendingAction!.args }, sessionId: sid });
      await handleVoiceCommand(services, { confirm: { tool: 'approve_schedule_change', args: { proposalId: done.schedule!.proposalId } }, sessionId: sid });
      assert.ok(store.read().commitments.some(c => c.title === 'Personal break' && c.start.startsWith('2026-10-20T')));
      assert.equal(store.read().sessions.filter(s => s.date === '2026-10-20' && s.status === 'planned').length, 0);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }
});

test('action-first intent recognition: cancelling, moving, resizing commitments and handling typos without creating duplicates', async () => {
  const sid = 'cancel-edit-test';
  const { store, services, cleanup } = await makeTools();
  try {
    // Seed a party tomorrow and a personal break today
    const party = await services.addCommitment({ title: 'Party', start: '2026-10-20T18:00:00-04:00', end: '2026-10-20T22:00:00-04:00' });
    const brk = await services.addCommitment({ title: 'Personal break', start: '2026-10-19T14:00:00-04:00', end: '2026-10-19T20:00:00-04:00' });

    // 1. "canncel the party tomorrow" (with typo!) -> proposes remove_commitment, NEVER add_commitment
    const cancelParty = await handleVoiceCommand(services, { text: 'canncel the party tomorrow', sessionId: sid });
    assert.equal(cancelParty.status, 'needs_confirmation');
    assert.equal(cancelParty.pendingAction?.tool, 'remove_commitment');
    assert.equal(cancelParty.pendingAction?.args.commitmentId, party.id);

    // 2. "Cancel that" while a confirmation is pending -> cancels the pending action without deleting party
    const cancelPending = await handleVoiceCommand(services, { text: 'Cancel that', sessionId: sid });
    assert.equal(cancelPending.status, 'done');
    assert.ok(store.read().commitments.some(c => c.id === party.id), 'party preserved when cancelling pending action');

    // 3. "Move my party to Saturday" -> moves party from 2026-10-20 to 2026-10-24 (Saturday)
    const moveParty = await handleVoiceCommand(services, { text: 'Move my party to Saturday', sessionId: sid });
    assert.equal(moveParty.status, 'needs_confirmation');
    assert.equal(moveParty.pendingAction?.tool, 'edit_commitment');
    await handleVoiceCommand(services, { confirm: { tool: moveParty.pendingAction!.tool, args: moveParty.pendingAction!.args }, sessionId: sid });
    assert.ok(store.read().commitments.find(c => c.id === party.id)?.start.startsWith('2026-10-24T18:00'));

    // 4. "Actually, I'm not going out anymore" -> removes the party commitment
    const notGoing = await handleVoiceCommand(services, { text: "Actually, I'm not going out anymore", sessionId: sid });
    assert.equal(notGoing.status, 'needs_confirmation');
    assert.equal(notGoing.pendingAction?.tool, 'remove_commitment');
    await handleVoiceCommand(services, { confirm: { tool: notGoing.pendingAction!.tool, args: notGoing.pendingAction!.args }, sessionId: sid });
    assert.equal(store.read().commitments.some(c => c.id === party.id), false, 'party removed after confirmation');

    // 5. "Cancel my personal break today" -> removes today's personal break
    const cancelBreak = await handleVoiceCommand(services, { text: 'Cancel my personal break today', sessionId: sid });
    assert.equal(cancelBreak.status, 'needs_confirmation');
    assert.equal(cancelBreak.pendingAction?.tool, 'remove_commitment');
    assert.equal(cancelBreak.pendingAction?.args.commitmentId, brk.id);
    await handleVoiceCommand(services, { confirm: { tool: cancelBreak.pendingAction!.tool, args: cancelBreak.pendingAction!.args }, sessionId: sid });
    assert.equal(store.read().commitments.some(c => c.id === brk.id), false);

    // 6. "Don't schedule anything for tomorrow" -> protects tomorrow and clears sessions off 2026-10-20
    const noTom = await handleVoiceCommand(services, { text: "Don't schedule anything for tomorrow", sessionId: sid });
    assert.equal(noTom.status, 'needs_confirmation');
    assert.equal(noTom.pendingAction?.tool, 'add_commitment');
    const noTomDone = await handleVoiceCommand(services, { confirm: { tool: noTom.pendingAction!.tool, args: noTom.pendingAction!.args }, sessionId: sid });
    await handleVoiceCommand(services, { confirm: { tool: 'approve_schedule_change', args: { proposalId: noTomDone.schedule!.proposalId } }, sessionId: sid });
    assert.equal(store.read().sessions.filter(s => s.date === '2026-10-20' && s.status === 'planned').length, 0);

    // 7. "I'm free tomorrow after all" -> finds tomorrow's Personal break (or Seminar) and proposes cancellation/restoration
    const freeTom = await handleVoiceCommand(services, { text: "I'm free tomorrow after all", sessionId: sid });
    assert.ok(freeTom.status === 'needs_confirmation' || /Which commitment/i.test(freeTom.reply));
  } finally {
    clearVoiceSession(sid);
    await cleanup();
  }
});

test('P0 regression: commitment modification time parsing distinguishes source vs destination times, persists accurately, renders on calendar, and guards no-ops', async () => {
  const sid = 'p0-commit-mod-time';
  const durMin = (s: string, e: string) => Math.round((Date.parse(e) - Date.parse(s)) / 60000);

  // 1. "The 2pm–4pm shift on Wednesday got moved to 6pm–10pm."
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const shift = await services.addCommitment({
        title: 'Campus café shift',
        start: '2026-10-21T14:00:00-04:00',
        end: '2026-10-21T16:00:00-04:00'
      });
      const prop = await handleVoiceCommand(services, {
        text: 'The 2pm–4pm shift on Wednesday got moved to 6pm–10pm.',
        sessionId: sid
      });
      assert.equal(prop.status, 'needs_confirmation');
      assert.equal(prop.pendingAction?.tool, 'edit_commitment');
      assert.equal(prop.pendingAction?.args.commitmentId, shift.id);
      assert.match(prop.reply, /14:00–16:00/, 'confirmation card must show original time');
      assert.match(prop.reply, /18:00–22:00/, 'confirmation card must show destination time');

      const done = await handleVoiceCommand(services, {
        confirm: { tool: prop.pendingAction!.tool, args: prop.pendingAction!.args },
        sessionId: sid
      });
      assert.equal(done.mutated, true);
      if (done.schedule?.status === 'pending' && done.schedule.proposalId) {
        await handleVoiceCommand(services, {
          confirm: { tool: 'approve_schedule_change', args: { proposalId: done.schedule.proposalId } },
          sessionId: sid
        });
      }

      const updated = store.read().commitments.find(c => c.id === shift.id);
      assert.ok(updated);
      assert.ok(updated.start.startsWith('2026-10-21T18:00'), `expected 2026-10-21T18:00, got ${updated.start}`);
      assert.ok(updated.end.startsWith('2026-10-21T22:00'), `expected 2026-10-21T22:00, got ${updated.end}`);
      assert.equal(durMin(updated.start, updated.end), 240);

      // Verify calendar layout renders the updated commitment (18:00–22:00 = 1080..1320) and no study session overlaps it
      const ctx = await services.getStudentContext({});
      const blocks = timedBlocks(ctx, '2026-10-21');
      const shiftBlock = blocks.find(b => b.id === shift.id && b.kind === 'Commitment');
      assert.ok(shiftBlock, 'updated commitment must appear in calendar timedBlocks');
      assert.equal(shiftBlock.start, 18 * 60);
      assert.equal(shiftBlock.end, 22 * 60);
      const overlappingStudy = blocks.filter(b => b.kind === 'Study' && b.start < shiftBlock.end && b.end > shiftBlock.start);
      assert.equal(overlappingStudy.length, 0, 'conflicting study sessions must be rescheduled out of 18:00–22:00');

      // No-op guard: requesting the exact same time must NOT mutate or trigger rescheduling
      const propCountBefore = store.read().proposals.length;
      const noop = await handleVoiceCommand(services, {
        text: 'The 6pm–10pm shift on Wednesday got moved to 6pm–10pm.',
        sessionId: sid
      });
      assert.equal(noop.status, 'done');
      assert.equal(noop.mutated, false);
      assert.match(noop.reply, /already scheduled/i);
      assert.equal(store.read().proposals.length, propCountBefore, 'no-op must not trigger unnecessary rescheduling');
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 2. "My party from 6 PM to 10 PM is now from 8 PM to midnight."
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const party = await services.addCommitment({
        title: 'Party',
        start: '2026-10-20T18:00:00-04:00',
        end: '2026-10-20T22:00:00-04:00'
      });
      const prop = await handleVoiceCommand(services, {
        text: 'My party from 6 PM to 10 PM is now from 8 PM to midnight.',
        sessionId: sid
      });
      assert.equal(prop.status, 'needs_confirmation');
      assert.equal(prop.pendingAction?.tool, 'edit_commitment');
      await handleVoiceCommand(services, {
        confirm: { tool: prop.pendingAction!.tool, args: prop.pendingAction!.args },
        sessionId: sid
      });
      const updated = store.read().commitments.find(c => c.id === party.id);
      assert.ok(updated);
      assert.ok(updated.start.startsWith('2026-10-20T20:00'), `expected 2026-10-20T20:00, got ${updated.start}`);
      assert.ok(updated.end.startsWith('2026-10-21T00:00'), `expected 2026-10-21T00:00, got ${updated.end}`);
      assert.equal(durMin(updated.start, updated.end), 240);

      // Calendar displays 20:00–24:00 on 2026-10-20 with zero bleed into 2026-10-21
      const ctx = await services.getStudentContext({});
      const dayBlock = timedBlocks(ctx, '2026-10-20').find(b => b.id === party.id);
      assert.ok(dayBlock);
      assert.equal(dayBlock.start, 20 * 60);
      assert.equal(dayBlock.end, 24 * 60);
      assert.equal(timedBlocks(ctx, '2026-10-21').some(b => b.id === party.id), false);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 3. "Move my work shift from Wednesday to Friday." (uses seeded Wednesday Campus café shift 17:00–20:00)
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const prop = await handleVoiceCommand(services, {
        text: 'Move my work shift from Wednesday to Friday.',
        sessionId: sid
      });
      assert.equal(prop.status, 'needs_confirmation');
      assert.equal(prop.pendingAction?.tool, 'edit_commitment');
      await handleVoiceCommand(services, {
        confirm: { tool: prop.pendingAction!.tool, args: prop.pendingAction!.args },
        sessionId: sid
      });
      const updated = store.read().commitments.find(c => c.id === 'work');
      assert.ok(updated);
      assert.ok(updated.start.startsWith('2026-10-23T17:00'), `expected Friday 2026-10-23T17:00, got ${updated.start}`);
      assert.ok(updated.end.startsWith('2026-10-23T20:00'), `expected Friday 2026-10-23T20:00, got ${updated.end}`);
      assert.equal(durMin(updated.start, updated.end), 180);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 4. "My 2 PM appointment got pushed to 5 PM."
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const appt = await services.addCommitment({
        title: 'Dentist appointment',
        start: '2026-10-20T14:00:00-04:00',
        end: '2026-10-20T15:00:00-04:00'
      });
      const prop = await handleVoiceCommand(services, {
        text: 'My 2 PM appointment got pushed to 5 PM.',
        sessionId: sid
      });
      assert.equal(prop.status, 'needs_confirmation');
      assert.equal(prop.pendingAction?.tool, 'edit_commitment');
      await handleVoiceCommand(services, {
        confirm: { tool: prop.pendingAction!.tool, args: prop.pendingAction!.args },
        sessionId: sid
      });
      const updated = store.read().commitments.find(c => c.id === appt.id);
      assert.ok(updated);
      assert.ok(updated.start.startsWith('2026-10-20T17:00'), `expected 2026-10-20T17:00, got ${updated.start}`);
      assert.ok(updated.end.startsWith('2026-10-20T18:00'), `expected 2026-10-20T18:00, got ${updated.end}`);
      assert.equal(durMin(updated.start, updated.end), 60);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }

  // 5. "My shift got extended by two hours." (uses seeded Wednesday Campus café shift 17:00–20:00 -> 17:00–22:00)
  {
    const { store, services, cleanup } = await makeTools();
    try {
      const prop = await handleVoiceCommand(services, {
        text: 'My shift got extended by two hours.',
        sessionId: sid
      });
      assert.equal(prop.status, 'needs_confirmation');
      assert.equal(prop.pendingAction?.tool, 'edit_commitment');
      await handleVoiceCommand(services, {
        confirm: { tool: prop.pendingAction!.tool, args: prop.pendingAction!.args },
        sessionId: sid
      });
      const updated = store.read().commitments.find(c => c.id === 'work');
      assert.ok(updated);
      assert.ok(updated.start.startsWith('2026-10-21T17:00'), `expected 2026-10-21T17:00, got ${updated.start}`);
      assert.ok(updated.end.startsWith('2026-10-21T22:00'), `expected 2026-10-21T22:00, got ${updated.end}`);
      assert.equal(durMin(updated.start, updated.end), 300);
    } finally { clearVoiceSession(sid); await cleanup(); }
  }
});
