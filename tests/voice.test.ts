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
    assert.equal(tools.length, 13);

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
