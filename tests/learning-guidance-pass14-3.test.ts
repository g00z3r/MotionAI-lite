import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSeed } from '../server/core/seed';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { allocate } from '../server/features/academic/engine';
import { forecastWorkload } from '../server/features/academic/workloadForecast';
import { courseWeek, learningGuidance, MAX_GUIDANCE_ITEMS, pruneLearningResponses } from '../server/features/academic/learningGuidance';
import { calendarDay } from '../shared/academicCalendar';
import { instant } from '../shared/calendarTime';
import type { LearningRecommendation, LearningResponse, StudentContext, StudySession } from '../shared/types';

const zone = 'America/Toronto';
const at = (date: string, hour: number, minute = 0) => instant(date, hour * 60 + minute, zone);
const iso = (date: string, hour: number, minute = 0) => new Date(at(date, hour, minute)).toISOString();

/** A calm workspace: classes from the demo timetable, no planned study, no deadlines, no reports. */
function calm(today = '2026-10-12'): StudentContext {
  const s = createSeed();
  s.today = today;
  s.sessions = [];
  s.logs = [];
  s.checkIns = [];
  s.proposals = [];
  s.assessments = [];
  s.commitments = [];
  s.learningResponses = [];
  s.profile.studyWorkload = { ...s.profile.studyWorkload!, restDays: [7], protectedEvenings: [], latestFinish: '21:00' };
  s.availability = [1, 2, 3, 4, 5, 6].map(w => ({ id: 'w' + w, weekday: w, startTime: '08:00', endTime: '21:00' }));
  return s;
}

function withSyllabus(s: StudentContext, courseId: string, weeks: number[], kind: 'topic' | 'reading' = 'topic') {
  const topics = ['Limits', 'Derivatives', 'Integration', 'Series', 'Sequences', 'Orthogonality', 'Eigenvalues', 'Review', 'Taylor polynomials', 'Polar curves', 'Vectors', 'Final review'];
  s.documents.push({
    id: `doc-${courseId}-${kind}`, courseId, title: 'Syllabus', filename: 'syllabus.pdf', size: 1, uploadedAt: '2026-09-01T12:00:00Z',
    knowledge: weeks.map(week => ({ kind, week, text: kind === 'topic' ? `Week ${week} — ${topics[week - 1] ?? 'Topic ' + week}` : `Week ${week} — Chapter ${week} · pp. ${week * 10}–${week * 10 + 12}`, evidence: [] }))
  });
  return s;
}

const standalone = (items: LearningRecommendation[]) => items.filter(item => !item.attachedSessionId);
const timed = (id: string, courseId: string, date: string, from: number, to: number, extra: Partial<StudySession> = {}): StudySession => ({
  id, courseId, date, mode: 'timed', start: iso(date, from), end: iso(date, to), durationMinutes: (to - from) * 60,
  status: 'planned', title: 'Study', blockKind: 'dedicated', ...extra
} as StudySession);

test('Pass 14.3: syllabus week mapping names a topic only when the evidence agrees', () => {
  const mondays = ['2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05', '2026-10-12'];
  assert.equal(courseWeek(mondays, [1, 2, 3, 4, 5, 6], '2026-10-12'), 6, 'continuous teaching weeks');
  // A break week (Oct 5) with no classes.
  const withBreak = mondays.filter(d => d !== '2026-10-05');
  assert.equal(courseWeek(withBreak, [1, 2, 3, 4, 6, 7], '2026-10-12'), 6, 'syllabus skips the break number: count calendar weeks');
  assert.equal(courseWeek(withBreak, [1, 2, 3, 4, 5, 6, 7], '2026-10-12'), 5, 'contiguous numbering through the break: count teaching weeks');
  assert.equal(courseWeek(withBreak, [1, 3, 9], '2026-10-12'), undefined, 'sparse evidence leaves the topic unnamed');
  assert.equal(courseWeek(mondays, [1, 2], '2026-10-20'), undefined, 'no class this week means no mapping');
});

test('Pass 14.3: a quiet day offers a few grounded lecture reviews, attributed to the syllabus', () => {
  const s = withSyllabus(calm('2026-10-12'), 'calculus', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const guidance = learningGuidance(s, '2026-10-12', { nowMs: at('2026-10-12', 17) });
  assert.equal(guidance.mode, 'normal');
  assert.ok(guidance.items.length > 0 && guidance.items.length <= MAX_GUIDANCE_ITEMS);
  assert.ok(guidance.items.every(item => item.kind === 'lecture-review'));
  const calc = guidance.items.find(item => item.courseId === 'calculus')!;
  assert.equal(calc.title, "Review today's Calculus II lecture");
  assert.equal(calc.topicWeek, 6);
  assert.match(calc.reason, /Your syllabus lists Week 6: Orthogonality/);
  const cs = guidance.items.find(item => item.courseId === 'cs')!;
  assert.equal(cs.topic, undefined, 'a course without syllabus topics stays generic');
  assert.doesNotMatch(cs.reason, /syllabus/i);
  assert.ok(guidance.items.every(item => item.suggestedMinutes <= 20));
});

test('Pass 14.3: several recent lectures yield at most three suggestions, one per course', () => {
  const s = calm('2026-10-15');
  const guidance = learningGuidance(s, '2026-10-15', { nowMs: at('2026-10-15', 16) });
  const items = standalone(guidance.items);
  assert.equal(items.length, MAX_GUIDANCE_ITEMS, 'four recent classes are trimmed to the cap');
  assert.equal(new Set(items.map(item => item.courseId)).size, items.length);
});

test('Pass 14.3: approaching deadlines quiet the guidance to one short item', () => {
  const s = calm('2026-10-15');
  s.assessments = [
    { id: 'essay', courseId: 'psych', title: 'Essay', dueDate: '2026-10-16', weightPercent: 25, gradePercent: null, estimatedStudyMinutes: 240 },
    { id: 'set', courseId: 'cs', title: 'Problem set 4', dueDate: '2026-10-17', weightPercent: 10, gradePercent: null, estimatedStudyMinutes: 180 }
  ];
  const guidance = learningGuidance(s, '2026-10-15', { nowMs: at('2026-10-15', 16) });
  assert.equal(guidance.mode, 'crunch');
  const items = standalone(guidance.items);
  assert.ok(items.length <= 1);
  assert.ok(items.every(item => item.suggestedMinutes <= 10 && item.category !== 'optional'));
});

test('Pass 14.3: reported difficulty brings a spaced revisit, attached to existing study when there is some', () => {
  const s = calm('2026-10-16');
  s.sessions.push({ id: 'psych-done', courseId: 'psych', date: '2026-10-14', mode: 'flexible', durationMinutes: 40, status: 'completed', title: 'Psych reading' });
  s.logs.push({ id: 'log-hard', sessionId: 'psych-done', date: '2026-10-14', actualMinutes: 40, status: 'completed', outcome: 'struggling', confidence: 2 });
  const sameDay = learningGuidance(s, '2026-10-14', { nowMs: at('2026-10-14', 20) });
  assert.ok(!sameDay.items.some(item => item.kind === 'revisit-difficult'), 'no revisit on the same evening');
  const later = learningGuidance(s, '2026-10-16', { nowMs: at('2026-10-16', 8) });
  const revisit = later.items.find(item => item.kind === 'revisit-difficult')!;
  assert.ok(revisit, 'revisit appears after a night');
  assert.match(revisit.reason, /You marked it difficult on Wednesday/);
  assert.equal(revisit.expires, '2026-10-21');

  s.sessions.push(timed('psych-block', 'psych', '2026-10-16', 15, 16));
  const attached = learningGuidance(s, '2026-10-16', { nowMs: at('2026-10-16', 8) });
  const focus = attached.items.filter(item => item.courseId === 'psych');
  assert.equal(focus.length, 1);
  assert.equal(focus[0].attachedSessionId, 'psych-block');
  assert.ok(focus[0].focus.length > 0);

  // A later confident report resolves the difficulty.
  s.sessions.push({ id: 'psych-ok', courseId: 'psych', date: '2026-10-15', mode: 'flexible', durationMinutes: 30, status: 'completed', title: 'Psych review' });
  s.logs.push({ id: 'log-ok', sessionId: 'psych-ok', date: '2026-10-15', actualMinutes: 30, status: 'completed', outcome: 'progress', confidence: 4 });
  assert.ok(!learningGuidance(s, '2026-10-16', { nowMs: at('2026-10-16', 8) }).items.some(item => item.kind === 'revisit-difficult'));
});

test('Pass 14.3: ignored suggestions lapse, later hides for the day, repeated dismissals suppress the kind', () => {
  const s = calm('2026-10-12');
  const monday = learningGuidance(s, '2026-10-12', { nowMs: at('2026-10-12', 17) });
  const calc = monday.items.find(item => item.courseId === 'calculus')!;
  // Ignored: nothing older than its window ever resurfaces.
  for (let date = '2026-10-13'; date <= '2026-10-30'; date = calendarDay(date, 1)) {
    s.today = date;
    const day = learningGuidance(s, date, { nowMs: at(date, 7) });
    assert.ok(day.items.every(item => item.expires >= date), `expired item on ${date}`);
    assert.ok(!day.items.some(item => item.key === calc.key) || date <= calc.expires);
    assert.ok(standalone(day.items).length <= MAX_GUIDANCE_ITEMS);
  }
  s.today = '2026-10-12';
  s.learningResponses = [{ key: calc.key, courseId: 'calculus', kind: 'lecture-review', action: 'later', date: '2026-10-12' }];
  assert.ok(!learningGuidance(s, '2026-10-12', { nowMs: at('2026-10-12', 18) }).items.some(item => item.key === calc.key), 'later hides today');
  s.today = '2026-10-13';
  assert.ok(learningGuidance(s, '2026-10-13', { nowMs: at('2026-10-13', 8) }).items.some(item => item.key === calc.key), 'later returns tomorrow while still current');

  const dismissals: LearningResponse[] = [
    { key: 'lecture-review:calculus:a', courseId: 'calculus', kind: 'lecture-review', action: 'dismissed', date: '2026-10-07' },
    { key: 'lecture-review:calculus:b', courseId: 'calculus', kind: 'lecture-review', action: 'dismissed', date: '2026-10-09' }
  ];
  s.today = '2026-10-12';
  s.learningResponses = dismissals;
  const suppressed = learningGuidance(s, '2026-10-12', { nowMs: at('2026-10-12', 17) });
  assert.ok(!suppressed.items.some(item => item.courseId === 'calculus' && item.kind === 'lecture-review'));
  assert.ok(suppressed.items.some(item => item.courseId === 'cs'), 'other courses are unaffected');
});

test('Pass 14.3: with no remaining capacity or on a rest day only attached focus remains', () => {
  const s = calm('2026-10-12');
  s.sessions.push(timed('long', 'cs', '2026-10-12', 15, 20, { durationMinutes: 300 }));
  const full = learningGuidance(s, '2026-10-12', { nowMs: at('2026-10-12', 14, 30) });
  assert.equal(full.mode, 'full');
  assert.equal(standalone(full.items).length, 0);
  assert.ok(full.items.every(item => item.attachedSessionId === 'long'));

  const sunday = calm('2026-10-18');
  assert.equal(learningGuidance(sunday, '2026-10-18', { nowMs: at('2026-10-18', 12) }).mode, 'rest');
});

test('Pass 14.3: an existing block hosts the suggestion instead of a duplicate', () => {
  const s = calm('2026-10-12');
  s.sessions.push(timed('cs-evening', 'cs', '2026-10-12', 18, 19));
  const guidance = learningGuidance(s, '2026-10-12', { nowMs: at('2026-10-12', 17) });
  const cs = guidance.items.filter(item => item.courseId === 'cs');
  assert.equal(cs.length, 1);
  assert.equal(cs[0].attachedSessionId, 'cs-evening');
  // A general block with no course can host one item for the day.
  const g = calm('2026-10-12');
  g.sessions.push(timed('general', '', '2026-10-12', 18, 19, { blockKind: 'general' }));
  const hosted = learningGuidance(g, '2026-10-12', { nowMs: at('2026-10-12', 17) });
  assert.equal(hosted.items.filter(item => item.attachedSessionId === 'general').length, 1);
});

test('Pass 14.3: class preparation, assessment practice and assignment check-ins need their evidence', () => {
  const noReading = calm('2026-10-13');
  assert.ok(!learningGuidance(noReading, '2026-10-13', { nowMs: at('2026-10-13', 12) }).items.some(item => item.kind === 'class-prep'),
    'no reading listed means no preparation suggestion');
  const prep = withSyllabus(calm('2026-10-13'), 'calculus', [1, 2, 3, 4, 5, 6, 7, 8], 'reading');
  const shown = learningGuidance(prep, '2026-10-13', { nowMs: at('2026-10-13', 12) }).items;
  assert.ok(shown.some(item => item.kind === 'lecture-review' && item.courseId === 'calculus'), 'one suggestion per course: the fresher review wins');
  prep.learningResponses = [{ key: 'lecture-review:calculus:math-lecture@2026-10-12', courseId: 'calculus', kind: 'lecture-review', action: 'done', date: '2026-10-13' }];
  const prepItem = learningGuidance(prep, '2026-10-13', { nowMs: at('2026-10-13', 12) }).items.find(item => item.kind === 'class-prep')!;
  assert.ok(prepItem);
  assert.match(prepItem.title, /Week 6 reading before today's Calculus II tutorial/);
  assert.match(prepItem.reason, /Chapter 6/);

  const quiz = calm('2026-10-14');
  quiz.assessments = [{ id: 'quiz', courseId: 'psych', title: 'Quiz 3', dueDate: '2026-10-16', weightPercent: 5, gradePercent: null, estimatedStudyMinutes: 45 }];
  assert.ok(!learningGuidance(quiz, '2026-10-14', { nowMs: at('2026-10-14', 8) }).items.some(item => item.kind === 'assessment-practice'),
    'practice only appears inside planned preparation');
  quiz.sessions.push(timed('quiz-prep', 'psych', '2026-10-14', 16, 17, { assessmentId: 'quiz' }));
  const practice = learningGuidance(quiz, '2026-10-14', { nowMs: at('2026-10-14', 8) }).items.find(item => item.kind === 'assessment-practice')!;
  assert.equal(practice.attachedSessionId, 'quiz-prep');
  assert.equal(practice.category, 'necessary');
  assert.equal(practice.suggestedMinutes, 0);
  assert.match(practice.title, /before Friday's Quiz 3/);

  const report = calm('2026-10-17');
  report.assessments = [{ id: 'report', courseId: 'physics', title: 'Motion lab report', dueDate: '2026-10-26', weightPercent: 15, gradePercent: null, estimatedStudyMinutes: 100 }];
  const checkin = learningGuidance(report, '2026-10-17', { nowMs: at('2026-10-17', 9) }).items.find(item => item.kind === 'assignment-checkin')!;
  assert.match(checkin.reason, /Due Mon Oct 26 · 15% · nothing reported yet/);
  report.sessions.push(timed('report-work', 'physics', '2026-10-19', 15, 16, { assessmentId: 'report' }));
  assert.ok(!learningGuidance(report, '2026-10-17', { nowMs: at('2026-10-17', 9) }).items.some(item => item.kind === 'assignment-checkin'),
    'the plan already handles it');
});

test('Pass 14.3: spaced recall follows only a review the student marked done', () => {
  const s = withSyllabus(calm('2026-10-14'), 'calculus', [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(!learningGuidance(s, '2026-10-14', { nowMs: at('2026-10-14', 7) }).items.some(item => item.kind === 'spaced-review'));
  s.learningResponses = [{ key: 'lecture-review:calculus:math-lecture@2026-10-07', courseId: 'calculus', kind: 'lecture-review', action: 'done', date: '2026-10-07', topicWeek: 5 }];
  const spaced = learningGuidance(s, '2026-10-14', { nowMs: at('2026-10-14', 7) }).items.find(item => item.kind === 'spaced-review')!;
  assert.ok(spaced, 'calculus has low confidence, so a short recall is worthwhile');
  assert.equal(spaced.title, 'Quick recall: Week 5: Sequences');
  // A confident course with no assessment soon does not get one.
  s.courses.find(c => c.id === 'calculus')!.confidence = 4;
  assert.ok(!learningGuidance(s, '2026-10-14', { nowMs: at('2026-10-14', 7) }).items.some(item => item.kind === 'spaced-review'));
});

test('Pass 14.3: guidance responses never change workload, sessions, logs or proposals', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-pass14-3-'));
  process.env.UPLOAD_DIR = join(dir, 'uploads');
  try {
    const store = await openStore(join(dir, 'db.json'));
    const api = createServices(store);
    await api.setSimulatedClock({ now: iso('2026-10-19', 17) });
    const before = store.read();
    const forecastBefore = JSON.stringify(forecastWorkload(before));
    const allocationBefore = JSON.stringify(allocate(structuredClone(before), before.today, calendarDay(before.today, 13)).sessions);
    const guidance = await api.getLearningGuidance({});
    const item = guidance.items.find(entry => entry.category !== 'necessary');
    assert.ok(item, 'demo Monday evening offers at least one suggestion');
    assert.ok(guidance.items.length - guidance.items.filter(i => i.attachedSessionId).length <= MAX_GUIDANCE_ITEMS);

    await api.respondToLearning({ key: item.key, action: 'done' });
    let after = store.read();
    assert.equal(after.learningResponses?.length, 1);
    assert.deepEqual(after.sessions, before.sessions);
    assert.deepEqual(after.logs, before.logs);
    assert.deepEqual(after.proposals, before.proposals);
    assert.equal(JSON.stringify(forecastWorkload(after)), forecastBefore);
    assert.equal(JSON.stringify(allocate(structuredClone(after), after.today, calendarDay(after.today, 13)).sessions), allocationBefore);
    assert.ok(!(await api.getLearningGuidance({})).items.some(entry => entry.key === item.key));

    // Undo restores today's response; a second undo has nothing to restore.
    await api.respondToLearning({ key: item.key, action: 'restore' });
    assert.equal(store.read().learningResponses?.length, 0);
    assert.ok((await api.getLearningGuidance({})).items.some(entry => entry.key === item.key));
    await assert.rejects(api.respondToLearning({ key: item.key, action: 'restore' }), /no response to undo/);

    await assert.rejects(api.respondToLearning({ key: 'lecture-review:nope:x', action: 'done' }), /no longer current/);
    const necessary = (await api.getLearningGuidance({})).items.find(entry => entry.category === 'necessary');
    if (necessary) await assert.rejects(api.respondToLearning({ key: necessary.key, action: 'done' }), /study block/);

    await api.respondToLearning({ key: item.key, action: 'dismissed' });
    after = store.read();
    assert.deepEqual(after.sessions, before.sessions);
    assert.equal(after.learningResponses?.at(-1)?.action, 'dismissed');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Pass 14.3: response history stays bounded and keeps the latest response per suggestion', () => {
  const many: LearningResponse[] = Array.from({ length: 600 }, (_, i) => ({
    key: 'k' + (i % 450), courseId: 'c', kind: 'lecture-review', action: i < 450 ? 'later' : 'dismissed', date: calendarDay('2026-08-01', Math.floor(i / 5))
  }));
  const pruned = pruneLearningResponses(many, '2026-12-01');
  assert.ok(pruned.length <= 400);
  assert.ok(pruned.every(r => r.date >= calendarDay('2026-12-01', -120)));
  assert.equal(new Set(pruned.map(r => r.key)).size, pruned.length);
});
