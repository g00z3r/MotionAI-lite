// Developer C owns this file. Scheduling stays in B's academic services.
import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import type { DailyBriefing, StudentContext, StudyLog, StudyReport } from '../../../shared/types';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';
import { preview } from '../academic/services';

export function recordStudy(state: StudentContext, input: StudyReport): StudyLog {
  const session = requireRecord(state.sessions.find(s => s.id === input.sessionId), 'Session');
  if (session.date > state.today) throw new ServiceError('FUTURE_SESSION', 'Advance the demo date before logging a future session.');
  if (session.status !== 'planned') throw new ServiceError('ALREADY_LOGGED', 'This session already has a study result.');
  session.status = input.status;
  if (input.confidence !== undefined) requireRecord(state.courses.find(c => c.id === session.courseId), 'Course').confidence = input.confidence;
  const log: StudyLog = { ...input, id: randomUUID(), date: state.today };
  state.logs.push(log);
  return log;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface BriefingDetails {
  briefing: DailyBriefing;
  todaySessions: Array<{ id: string; course: string; title: string; durationMinutes: number; status: string; time: string }>;
  upcomingAssessments: Array<{ course: string; title: string; dueDate: string; weightPercent: number }>;
  priorities: Array<{ course: string; code: string; reason: string }>;
  unfinishedWork: Array<{ course: string; title: string; date: string; status: string; durationMinutes: number }>;
  upcomingCommitments: Array<{ title: string; start: string; end: string }>;
  pendingProposals: number;
}

/** Build a rich, state-grounded morning briefing from StudentContext (zero fabricated data). */
export function buildMorningBriefing(state: StudentContext, date: string): BriefingDetails {
  const courseName = (id: string) => state.courses.find(c => c.id === id)?.name ?? id;
  const horizon = addDays(date, 14);
  const nearHorizon = addDays(date, 7);
  const commitmentHorizon = addDays(date, 2);

  const plannedMinutes = state.sessions.filter(s => s.date === date && s.status === 'planned').reduce((n, s) => n + s.durationMinutes, 0);
  const completedMinutes = state.logs.filter(l => l.date === date).reduce((n, l) => n + l.actualMinutes, 0);

  const todaySessions = state.sessions
    .filter(s => s.date === date)
    .sort((a, b) => (a.mode === 'timed' ? a.start : '~').localeCompare(b.mode === 'timed' ? b.start : '~'))
    .map(s => ({
      id: s.id,
      course: courseName(s.courseId),
      title: s.title,
      durationMinutes: s.durationMinutes,
      status: s.status,
      time: s.mode === 'timed' ? s.start.slice(11, 16) : 'flexible'
    }));

  const upcomingAssessments = state.assessments
    .filter(a => a.dueDate >= date && a.dueDate <= horizon)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.weightPercent - a.weightPercent)
    .map(a => ({ course: courseName(a.courseId), title: a.title, dueDate: a.dueDate, weightPercent: a.weightPercent }));

  // Rank courses by real signals: low confidence, grade gap below target, and imminent weighted deadlines.
  const scoredCourses = state.courses.map(c => {
    const gap = Math.max(0, c.targetGrade - c.currentGrade);
    const soon = state.assessments
      .filter(a => a.courseId === c.id && a.dueDate >= date && a.dueDate <= nearHorizon)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
    const score = (6 - c.confidence) * 15 + gap * 1.5 + (soon ? soon.weightPercent : 0);
    const reasons: string[] = [];
    if (c.confidence <= 2) reasons.push(`low confidence (${c.confidence}/5)`);
    if (gap > 0) reasons.push(`${c.currentGrade}% vs ${c.targetGrade}% target`);
    if (soon) reasons.push(`${soon.title} due ${soon.dueDate} (${soon.weightPercent}%)`);
    if (!reasons.length) reasons.push(`currently at ${c.currentGrade}% with ${c.confidence}/5 confidence`);
    return { course: c.name, code: c.code, score, reason: reasons.join(', ') };
  }).sort((a, b) => b.score - a.score);

  const priorities = scoredCourses.slice(0, 2).map(({ course, code, reason }) => ({ course, code, reason }));

  const unfinishedWork = state.sessions
    .filter(s => s.date < date && (s.status === 'missed' || s.status === 'planned'))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(s => ({ course: courseName(s.courseId), title: s.title, date: s.date, status: s.status, durationMinutes: s.durationMinutes }));

  const upcomingCommitments = state.commitments
    .filter(c => c.end.slice(0, 10) >= date && c.start.slice(0, 10) <= commitmentHorizon)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map(c => ({ title: c.title, start: c.start, end: c.end }));

  const pendingProposals = state.proposals.filter(p => p.status === 'pending' && p.sourceRevision === state.revision && p.changes.length > 0).length;

  const firstName = state.profile.name.split(' ')[0] || 'There';
  const parts: string[] = [];

  if (!state.courses.length) {
    parts.push(`Good morning, ${firstName}. You don't have any courses set up in ${state.semester.label} yet — start by adding a course or importing a syllabus.`);
  } else {
    const plannedToday = todaySessions.filter(s => s.status === 'planned');
    if (plannedToday.length) {
      const list = plannedToday.map(s => `${s.course} (${s.durationMinutes} min, ${s.time})`).join(', ');
      parts.push(`Good morning, ${firstName}. For ${date}, you have ${plannedMinutes} minutes planned (${completedMinutes} min logged so far): ${list}.`);
    } else {
      parts.push(`Good morning, ${firstName}. You have no remaining planned study sessions for ${date} (${completedMinutes} min logged today).`);
    }

    if (priorities.length) {
      parts.push(`Top priorities: ${priorities.map(p => `${p.course} (${p.reason})`).join('; ')}.`);
    }

    if (upcomingAssessments.length) {
      const top = upcomingAssessments.slice(0, 3).map(a => `${a.course} ${a.title} on ${a.dueDate} (${a.weightPercent}%)`).join(', ');
      parts.push(`Upcoming deadlines: ${top}.`);
    }

    if (unfinishedWork.length) {
      const top = unfinishedWork.slice(0, 3).map(u => `${u.course} "${u.title}" from ${u.date} (${u.status})`).join(', ');
      parts.push(`Unfinished or missed work to catch up on: ${top}.`);
    }

    if (upcomingCommitments.length) {
      const top = upcomingCommitments.slice(0, 3).map(c => `${c.title} (${c.start.slice(0, 16).replace('T', ' ')}–${c.end.slice(11, 16)})`).join(', ');
      parts.push(`Upcoming commitments: ${top}.`);
    }

    if (pendingProposals > 0) {
      parts.push(`You also have ${pendingProposals} pending schedule ${pendingProposals === 1 ? 'change' : 'changes'} ready for your approval.`);
    }
  }

  return {
    briefing: { id: `briefing-${date}`, date, plannedMinutes, completedMinutes, text: parts.join(' ') },
    todaySessions,
    upcomingAssessments,
    priorities,
    unfinishedWork,
    upcomingCommitments,
    pendingProposals
  };
}

export function accountabilityServices(store: Store): Pick<ApplicationServices, 'logStudySession' | 'submitCheckIn' | 'getDailyBriefing'> {
  return {
    logStudySession: input => store.mutate(state => recordStudy(state, input)),
    submitCheckIn: input => store.mutate(state => {
      if (input.date !== state.today) throw new ServiceError('INVALID_DATE', 'Check in for the simulated current date.');
      if (new Set(input.reports.map(r => r.sessionId)).size !== input.reports.length) throw new ServiceError('DUPLICATE_REPORT', 'Report each session once.');
      input.reports.forEach(report => recordStudy(state, report));
      for (const [id, confidence] of Object.entries(input.confidence)) requireRecord(state.courses.find(c => c.id === id), 'Course').confidence = confidence;
      const checkIn = { id: randomUUID(), date: input.date, confidence: input.confidence, note: input.note };
      state.checkIns.push(checkIn);
      return { checkIn, proposal: preview(state, 'Adaptation after evening check-in') };
    }),
    async getDailyBriefing({ date }) {
      return buildMorningBriefing(store.read(), date).briefing;
    }
  };
}
