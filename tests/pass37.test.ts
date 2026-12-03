import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import { handleVoiceCommand } from '../server/features/accountability/assistant';
import { academicOccurrences } from '../shared/academicCalendar';
import { useTestInference } from '../server/ai/runtime';
import { positionedPdf } from './pdf-fixture';

test('ambiguous, unsupported and conversational turns stay relevant across a real planner edit', async t => {
  const root = await mkdtemp(join(tmpdir(), 'motion-pass37-'));
  t.after(() => rm(root, { recursive:true, force:true }));
  const store = await openStore(join(root, 'db.json'));
  const services = createServices(store);
  const talk = (text: string) => handleVoiceCommand(services, { text, sessionId:'regression' });
  const classDate = '2026-10-23';
  await services.saveAcademicActivity({activity:{
    courseId:'calculus', title:'Calculus II lecture', kind:'lecture', optional:false, confirmed:false,
    schedule:{startDate:classDate, endDate:'2026-11-30', weekdays:[5], startTime:'09:00', endTime:'10:00'},
  }});
  await services.saveAcademicActivity({activity:{
    courseId:'psych', title:'Cognitive Psychology seminar', kind:'seminar', optional:false, confirmed:false,
    schedule:{startDate:classDate, endDate:'2026-11-30', weekdays:[5], startTime:'10:00', endTime:'11:00'},
  }});
  await services.addCommitment({title:'Dentist', start:'2026-10-23T13:00:00-04:00', end:'2026-10-23T14:00:00-04:00'});
  await services.saveDocument({courseId:'calculus', title:'Lab rubric', filename:'rubric.pdf',
    base64:positionedPdf([{text:'Results: 30%'}, {text:'Discussion: 40%. Explain uncertainty and limitations.'}])});
  const before = store.read();
  const safe: [string, RegExp][] = [
    ['what can you do for me?', /record grades.*check-ins.*PDF import/i],
    ['Hello, what is qwen', /did not catch|unavailable/i],
    ['i finished calculus II. remove all instances of it', /can.t delete a course/i],
    ['Calculus', /did not catch/i],
    ['can you remove my entire week', /bulk calendar removal/i],
    ['remove calc 2 midterm review on wednesday', /direct deletion of an individual study block/i],
    ['okurt', /did not catch/i],
    ['Could you wipe every appointment from my calendar?', /bulk calendar removal/i],
    ['Cancel choir rehearsal on Friday', /which event and day|matching commitment/i],
  ];
  for (const [message, expected] of safe) {
    const response = await talk(message);
    assert.match(response.reply, expected, message);
    assert.equal(response.mutated, false, message);
    assert.equal(response.pendingAction, undefined, message);
    assert.deepEqual(store.read(), before, message);
  }
  const source = await talk('What does my Lab rubric say about the discussion section?');
  assert.equal(source.tool, 'inspectDocument');
  assert.match(source.reply, /Page 1: Discussion: 40%/);
  assert.deepEqual(store.read(), before);

  let response = await talk('Calculus was called off on October 23. Get rid of it.');
  assert.match(response.reply, /cancel calculus II lecture on 2026-10-23/i);
  assert.deepEqual(store.read(), before);
  await talk('What is my schedule on October 23?');
  assert.equal((await talk('yes')).mutated, false, 'a topic change invalidates the old review');
  assert.deepEqual(store.read(), before);

  response = await talk('cognitive psych was cancel on the 23rd. get rid of it');
  assert.ok(response.pendingAction);
  assert.match(response.reply, /cancel cognitive psychology seminar on 2026-10-23/i);
  response = await talk('yes');
  assert.equal(response.mutated, true);
  const after = store.read();
  assert.ok(!academicOccurrences(after, classDate, classDate).some(a => a.title === 'Cognitive Psychology seminar'));
  assert.ok(academicOccurrences(after, classDate, classDate).some(a => a.title === 'Calculus II lecture'));
  assert.ok(academicOccurrences(after, '2026-10-30', '2026-10-30').some(a => a.title === 'Cognitive Psychology seminar'));
  assert.deepEqual(after.commitments, before.commitments);
  assert.deepEqual(after.assessments, before.assessments);
  assert.deepEqual(after.logs, before.logs);
});

test('a model calendar guess cannot run a schedule lookup for a standalone general question', async t => {
  const root = await mkdtemp(join(tmpdir(), 'motion-pass37-model-'));
  const restore = useTestInference({generate:async task => {
    assert.equal(task.name, 'conversation.route');
    return task.schema.parse({intent:'query_schedule'});
  }});
  t.after(async () => {
    restore();
    await rm(root, { recursive:true, force:true });
  });
  const store = await openStore(join(root, 'db.json'));
  const before = store.read();
  const result = await handleVoiceCommand(createServices(store), {text:'How does a sundial work at night?', sessionId:'wrong-model-route'});
  assert.equal(result.tool, undefined);
  assert.equal(result.mutated, false);
  assert.deepEqual(store.read(), before);
});
