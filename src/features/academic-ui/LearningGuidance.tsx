import { useQuery } from '@tanstack/react-query';
import { resolveClock } from '../../../shared/clock';
import type { LearningAction, LearningRecommendation, StudentContext } from '../../../shared/types';
import { services } from '../../api';
import type { Save, Workflow } from './CommandCentre';
import type { StudyBlockStart } from './Planner';

/** Shared read of today's contextual guidance (one cached query for Today and block details). */
export function useLearningGuidance(s: StudentContext, enabled = true) {
  return useQuery({
    queryKey: ['learning-guidance', s.semester.id, s.revision, s.today],
    queryFn: () => services.getLearningGuidance({}),
    enabled: enabled && s.courses.length > 0 && s.today >= s.semester.start && s.today <= s.semester.end,
    staleTime: 60_000
  });
}

/** Focus lines keyed by the study session they attach to. */
export function focusBySession(items?: LearningRecommendation[]) {
  return new Map((items ?? []).filter(item => item.attachedSessionId).map(item => [item.attachedSessionId!, item.focus]));
}

const messages: Record<LearningAction, string> = {
  done: 'Marked as done.',
  later: 'Hidden until tomorrow.',
  dismissed: 'Suggestion removed.'
};

function suggestedStart(s: StudentContext, minutes: number): StudyBlockStart {
  const clock = resolveClock(s.profile.timezone, s.clock);
  const next = Math.ceil((clock.minutes + 5) / 15) * 15;
  const fits = clock.date === s.today && next + minutes <= 22 * 60;
  return fits ? { date: s.today, minute: next, endMinute: next + minutes } : { date: s.today };
}

export function LearningGuidanceSection({ s, items, save, busy, addStudyBlock, openWorkflow }: {
  s: StudentContext;
  items: LearningRecommendation[];
  save: Save;
  busy: boolean;
  addStudyBlock?: (start: StudyBlockStart) => void;
  openWorkflow: (workflow: Workflow) => void;
}) {
  const standalone = items.filter(item => !item.attachedSessionId);
  if (!standalone.length) return null;

  function respond(item: LearningRecommendation, action: LearningAction) {
    void save(
      () => services.respondToLearning({ key: item.key, action }),
      messages[action],
      { run: async () => { await services.respondToLearning({ key: item.key, action: 'restore' }); } }
    ).catch(() => {});
  }

  return <section className="learning-guidance" aria-labelledby="learning-guidance-heading">
    <h2 id="learning-guidance-heading">Worth a few minutes</h2>
    <ul>
      {standalone.map(item => {
        const minutes = Math.max(15, item.suggestedMinutes);
        return <li key={item.key} className="learning-item" data-kind={item.kind}>
          <div className="learning-text">
            <strong>{item.title}</strong>
            <small>{item.reason}{item.suggestedMinutes > 0 && ` · ~${item.suggestedMinutes} min`}</small>
            {item.kind === 'assignment-checkin' && item.assessmentId
              ? <button type="button" className="text-button learning-link" onClick={() => openWorkflow({ view: 'workload', id: item.assessmentId })}>Update what's left</button>
              : addStudyBlock && <button type="button" className="text-button learning-link" onClick={() => addStudyBlock({
                  ...suggestedStart(s, minutes), courseId: item.courseId, assessmentId: item.assessmentId, title: item.title.slice(0, 150), minutes
                })}>Add to calendar</button>}
          </div>
          <div className="learning-actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => respond(item, 'done')}>Done</button>
            <button type="button" className="text-button" disabled={busy} onClick={() => respond(item, 'later')}>Later</button>
            <button type="button" className="text-button learning-dismiss" disabled={busy} aria-label={`Not useful: ${item.title}`}
              title="Not useful" onClick={() => respond(item, 'dismissed')}>×</button>
          </div>
        </li>;
      })}
    </ul>
  </section>;
}
