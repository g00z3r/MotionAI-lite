import type { StudentContext,StudyReport } from '../../../../shared/types';
import { resolveCourse } from './actions';
import { extractCommitmentOrAvailability,findMentionedCourse,parseConfidenceChange,parseMinutesMention } from './entities';
import { summarizeCheckIn } from './responses';
import { AssistantResponse,CheckInDraft,ExtraAction,SessionState } from './state';
export function startCheckIn(ctx: StudentContext, session: SessionState): AssistantResponse {
  session.checkInPaused=false;
  const planned = ctx.sessions
    .filter(s => s.date === ctx.today && s.status === 'planned')
    .sort((a, b) => (a.mode === 'timed' ? a.start : '~').localeCompare(b.mode === 'timed' ? b.start : '~'))
    .map(s => ({
      sessionId: s.id,
      courseId: s.courseId,
      courseName: ctx.courses.find(c => c.id === s.courseId)?.name ?? s.courseId,
      title: s.title,
      plannedMinutes: s.durationMinutes
    }));

  const draft: CheckInDraft = {
    date: ctx.today,
    queue: planned,
    index: 0,
    stage: planned.length ? 'sessions' : 'wrapup',
    reports: [],
    confidence: {},
    notes: [],
    extraActions: []
  };
  session.checkIn = draft;

  if (!planned.length) {
    const reply = `All of today's planned sessions (${ctx.today}) are already logged. Did you work ahead, want to update confidence in any course, or add any commitments/availability changes for tomorrow?`;
    return { status: 'done', mode: 'local', reply, mutated: false };
  }

  const list = planned.map(p => `${p.plannedMinutes} minutes of ${p.courseName}`).join(', ');
  const reply = `You had ${list} planned today. How did ${planned[0].courseName} go?`;
  return { status: 'done', mode: 'local', reply, mutated: false };
}

export function buildCheckInConfirmation(ctx: StudentContext, draft: CheckInDraft): AssistantResponse {
  const args: Record<string, unknown> = {
    date: draft.date,
    confidence: draft.confidence,
    note: draft.notes.join(' | ') || `Evening check-in on ${draft.date}`,
    reports: draft.reports,
    ...(draft.extraActions.length ? { extraActions: draft.extraActions } : {})
  };
  const summary = summarizeCheckIn(ctx, args as { reports?: StudyReport[]; confidence?: Record<string, number>; note?: string; extraActions?: ExtraAction[] });
  return {
    status: 'needs_confirmation',
    mode: 'local',
    reply: summary,
    tool: 'submit_check_in',
    mutated: false,
    pendingAction: { tool: 'submit_check_in', title: 'Save evening check-in', summary, args }
  };
}

export function advanceCheckIn(ctx: StudentContext, session: SessionState, text: string): AssistantResponse | null {
  const draft = session.checkIn;
  if (!draft || draft.date !== ctx.today) return null;
  const lower = text.trim().toLowerCase();

  // Allow cancelling the check-in explicitly
  if (/^(cancel|never ?mind|stop check-?in|exit)$/i.test(lower)) {
    session.checkIn = undefined;
    return { status: 'done', mode: 'local', reply: 'Okay, I cancelled the check-in without saving anything.', mutated: false };
  }

  // Allow jumping straight to summary if student wants to finish early
  if (/\b(that's all|thats all|skip the rest|wrap up|save it|summarize|finish check-?in)\b/i.test(lower)) {
    return buildCheckInConfirmation(ctx, draft);
  }

  if (draft.stage === 'sessions') {
    const current = draft.queue[draft.index];
    if (!current) {
      draft.stage = 'wrapup';
      return buildCheckInConfirmation(ctx, draft);
    }

    const course = ctx.courses.find(c => c.id === current.courseId);
    const mins = parseMinutesMention(text);
    const conf = course ? parseConfidenceChange(text, course.confidence) : undefined;
    const isPostpone = /\b(move it to tomorrow|postpone|push it to tomorrow|reschedule it)\b/i.test(lower);
    const isNegative = !isPostpone && /\b(no|nope|not really|didn't|did not|skipped|missed|couldn't|could not)\b/i.test(lower);
    const isPositive = /\b(yes|yeah|yep|yup|done|finished|completed|all of it|went well|good|great|did it)\b/i.test(lower);

    let report: StudyReport | null = null;
    if (isPostpone) {
      // Intentional postponement is distinct from missed adherence: leave session planned (not logged as missed)
      // and record the postponement request for Developer B's scheduling engine.
      draft.notes.push(`Intentional postponement: move ${current.courseName} (${current.sessionId}) to tomorrow.`);
      if (conf !== undefined) draft.confidence[current.courseId] = conf;
      draft.index++;
      if (draft.index < draft.queue.length) {
        const next = draft.queue[draft.index];
        return { status: 'done', mode: 'local', reply: `Got it — I won't mark ${current.courseName} as missed; I'll ask the scheduler to move it. Did you complete your ${next.courseName} session?`, mutated: false };
      }
      draft.stage = 'wrapup';
      return { status: 'done', mode: 'local', reply: `Got it — I won't mark ${current.courseName} as missed; I'll ask the scheduler to move it. Any extra study ahead of schedule, or availability/commitment changes for tomorrow? Otherwise say "no" and I'll summarize your check-in.`, mutated: false };
    }
    if (mins !== undefined && mins > 0) {
      report = { sessionId: current.sessionId, actualMinutes: mins, status: 'completed', ...(conf !== undefined ? { confidence: conf } : {}) };
    } else if (isNegative) {
      report = { sessionId: current.sessionId, actualMinutes: 0, status: 'missed', ...(conf !== undefined ? { confidence: conf } : {}) };
    } else if (isPositive) {
      report = { sessionId: current.sessionId, actualMinutes: current.plannedMinutes, status: 'completed', ...(conf !== undefined ? { confidence: conf } : {}) };
    }

    if (!report) {
      return {
        status: 'done',
        mode: 'local',
        reply: `Did you finish your ${current.plannedMinutes}-minute ${current.courseName} session, do part of it, or skip it today?`,
        mutated: false
      };
    }

    draft.reports.push(report);
    if (conf !== undefined) draft.confidence[current.courseId] = conf;
    if (/\b(worked ahead|extra|ahead of schedule)\b/i.test(lower)) draft.notes.push(text.trim());
    draft.index++;

    if (draft.index < draft.queue.length) {
      const next = draft.queue[draft.index];
      const ack = report.status === 'missed'
        ? `Got it, I'll mark ${current.courseName} as missed.`
        : report.actualMinutes < current.plannedMinutes
          ? `Okay, ${report.actualMinutes} minutes for ${current.courseName}.`
          : `Nice work on ${current.courseName}.`;
      return {
        status: 'done',
        mode: 'local',
        reply: `${ack} Did you complete your ${next.courseName} session?`,
        mutated: false
      };
    }

    draft.stage = 'wrapup';
    return {
      status: 'done',
      mode: 'local',
      reply: `Got it. Any extra study ahead of schedule, or changes to your availability or commitments for tomorrow? Otherwise say "no" and I'll summarize your check-in.`,
      mutated: false
    };
  }

  // stage === 'wrapup'
  if (/^(no|nope|nothing|none|all good|that's it|thats it|not really|save|confirm)\b/i.test(lower)) {
    return buildCheckInConfirmation(ctx, draft);
  }

  const extra = extractCommitmentOrAvailability(ctx, text);
  if (extra) {
    draft.extraActions.push(extra);
  } else {
    const mentioned = findMentionedCourse(ctx, text);
    if (mentioned) {
      const c = resolveCourse(ctx, mentioned);
      const conf = parseConfidenceChange(text, c.confidence);
      if (conf !== undefined) draft.confidence[c.id] = conf;
    }
    draft.notes.push(text.trim());
  }
  return buildCheckInConfirmation(ctx, draft);
}

