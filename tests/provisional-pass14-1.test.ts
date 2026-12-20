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
import { instant } from '../shared/calendarTime';

test('Pass 14.1: provisional timed recommendations by default with no automatic learning-habit sessions', () => {
  const seed = createSeed();
  const planned = seed.sessions.filter(s => s.status === 'planned' && s.date >= seed.today);
  assert.ok(planned.length > 0, 'Expected automatically placed provisional recommendations');
  assert.ok(planned.every(s => s.mode === 'timed'), 'Expected all default recommendations to be timed on the calendar');
  assert.ok(planned.every(s => !s.reserved), 'Expected default recommendations to start provisional (unconfirmed)');
  assert.ok(planned.every(s => !!s.assessmentId), 'Expected default recommendations to focus on meaningful academic work, not micro-habits');
  assert.ok(
    planned.every(s => !/active recall|lecture notes|spaced repetition|drill/i.test(s.title)),
    'Expected no habit-named calendar sessions'
  );
});

test('Pass 14.1: confirm, undo, change contender, drag/resize stability, dismiss, and zero double-counting', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-pass14-1-'));
  try {
    const store = await openStore(join(dir, 'db.json'));
    const api = createServices(store);
    const initial = await api.getStudentContext({});
    const zone = initial.profile.timezone;

    const planned = initial.sessions.filter(s => s.status === 'planned' && s.mode === 'timed' && s.date >= initial.today);
    assert.ok(planned.length >= 2, 'Expected at least two provisional study recommendations');
    const first = planned[0];
    const second = planned[1];
    assert.equal(first.reserved, undefined);

    // Baseline workload forecast before confirming anything
    const outlookProvisional = forecastWorkload(store.read());
    const firstItemBefore = outlookProvisional.items.find(i => i.id === first.assessmentId)!;
    const completedBefore = (await api.getAcademicProgress({})).completedMinutes;
    assert.equal(firstItemBefore.reserved, 0, 'Provisional sessions must not count as confirmed reservations');

    // 1. Single-click confirm transitions provisional -> confirmed, and undo reverts cleanly
    const confirmed = await api.updateStudyBlock({ sessionId: first.id, reserved: true });
    assert.equal(confirmed.reserved, true);
    const outlookConfirmed = forecastWorkload(store.read());
    const firstItemConfirmed = outlookConfirmed.items.find(i => i.id === first.assessmentId)!;
    assert.equal(firstItemConfirmed.reserved, first.durationMinutes, 'Confirmed session credits reserved work once');
    assert.equal(firstItemConfirmed.minutes, firstItemBefore.minutes, 'Confirming does not change total remaining effort');
    assert.equal((await api.getAcademicProgress({})).completedMinutes, completedBefore, 'Confirmed session must not count as completed work');

    // Undo confirmation
    const reverted = await api.updateStudyBlock({ sessionId: first.id, reserved: false });
    assert.equal(reverted.reserved, undefined);

    // Re-confirm first so we can verify stability across recalculation
    await api.updateStudyBlock({ sessionId: first.id, reserved: true });

    // 2. Alternative study contenders via Change menu (excludes current session's assessment)
    const contenders = await api.getBlockRecommendations({
      date: second.date,
      durationMinutes: second.durationMinutes,
      excludeSessionId: second.id
    });
    assert.ok(contenders.length >= 1, 'Expected alternative study contenders');
    assert.ok(
      contenders.every(c => !(c.assessmentId && c.assessmentId === second.assessmentId && c.courseId === second.courseId)),
      'Expected current assessment to be excluded from alternatives'
    );

    // Select an alternative contender -> updates provisional block immediately and stays provisional
    const alt = contenders[0];
    const substituted = await api.updateStudyBlock({
      sessionId: second.id,
      blockKind: 'dedicated',
      courseId: alt.courseId,
      assessmentId: alt.assessmentId ?? null,
      title: alt.title,
      reserved: false
    });
    assert.equal(substituted.reserved, undefined, 'Substituted contender remains provisional until confirmed');
    assert.equal(substituted.courseId, alt.courseId);
    assert.equal(substituted.title, alt.title);

    // Convert provisional block to general study time -> stays provisional and does not double-count
    const asGeneral = await api.updateStudyBlock({
      sessionId: second.id,
      blockKind: 'general',
      reserved: false
    });
    assert.equal(asGeneral.blockKind, 'general');
    assert.equal(asGeneral.reserved, undefined);

    // 3. Move & resize provisional block -> respects new placement, stays provisional, marks userPlaced
    const movedStart = new Date(instant('2026-10-21', 8 * 60, zone)).toISOString();
    const movedEnd = new Date(instant('2026-10-21', 9 * 60, zone)).toISOString();
    const moved = await api.updateStudyBlock({
      sessionId: second.id,
      date: '2026-10-21',
      start: movedStart,
      end: movedEnd
    });
    assert.equal(moved.date, '2026-10-21');
    assert.equal(moved.durationMinutes, 60);
    assert.equal(moved.reserved, undefined, 'Moving a provisional block keeps it provisional');
    assert.equal(moved.userPlaced, true, 'Moving a provisional block records user placement preference');

    // 4. Stability after recalculation: adding a new deadline preserves confirmed & user-placed blocks
    await api.saveAssessment({
      courseId: initial.courses[2].id,
      title: 'Pop quiz',
      dueDate: '2026-10-29',
      weightPercent: 10,
      estimatedStudyMinutes: 45
    });
    const afterRecalc = allocate(store.read(), initial.today, '2026-11-01');
    const keptConfirmed = afterRecalc.sessions.find(s => s.id === first.id);
    const keptMoved = afterRecalc.sessions.find(s => s.id === second.id);
    assert.ok(keptConfirmed && keptConfirmed.mode === 'timed' && first.mode === 'timed');
    assert.equal(keptConfirmed.start, first.start, 'Confirmed session stays stable after recalculation');
    assert.equal(keptConfirmed.reserved, true);
    assert.ok(keptMoved && keptMoved.mode === 'timed');
    assert.equal(keptMoved.start, movedStart, 'User-placed provisional session stays at preferred slot after recalculation');

    // 5. Dismiss removes the provisional block cleanly, and undo restores it as provisional
    const removed = await api.deleteStudyBlock({ sessionId: second.id });
    assert.equal(removed.removed, 1);
    assert.equal(store.read().sessions.some(s => s.id === second.id), false);

    const restored = await api.createStudyBlock({
      date: moved.date,
      start: movedStart,
      end: movedEnd,
      blockKind: 'general',
      title: moved.title,
      reserved: false
    });
    assert.equal(restored.created[0].reserved, undefined, 'Restored dismissed provisional block stays provisional');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
