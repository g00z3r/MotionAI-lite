import type { StudentContext,StudyReport } from '../../../../shared/types';
import type { ApplicationServices } from '../../../../shared/services';
import { buildMorningBriefing } from '../services';
import { parseDays,parseTime,resolveAssessment,resolveCourse,resolveDate,type ScheduleSummary } from './actions';
import { AssistantCard,ExtraAction,AssistantResponse } from './state';

export function documentReply(ctx: StudentContext, result: Awaited<ReturnType<ApplicationServices['inspectDocument']>>) {
  const heading = result.title + (result.ai.used ? '' : ' (source evidence)');
  const passages = result.passages.map(p => 'Page ' + p.page + ': ' + p.text);
  const body = passages.join('\n\n') || 'I could not find an answer in the selected source passages.';
  const context = result.partial ? '\nThese are selected excerpts. Open the source for full context.' : '';
  return say(heading + ':\n' + body + context, {tool:'inspectDocument', data:{result, documents:ctx.documents.filter(d => d.id === result.documentId)}});
}
export function formatReadReply(toolName: string, data: Record<string, unknown>): string {
  if (typeof data.message === 'string' && data.message) return data.message;
  if (toolName === 'planner_overview') {
    const today = String(data.today ?? '');
    const weekday = String(data.weekday ?? '');
    const courses = (data.courses as Array<{ name: string; code: string; currentGrade: number; targetGrade: number; confidence: number;weeklyGoalMinutes?:number;studyDays?:string[] }>) ?? [];
    const todaySessions = (data.todaySessions as Array<{ course: string; title: string; durationMinutes: number; status: string }>) ?? [];
    const upcoming = ((data.assessments as Array<{ course: string; title: string; dueDate: string; upcoming: boolean }>) ?? []).filter(a => a.upcoming).slice(0, 3);
    const pending = ((data.pendingApprovals as Array<{ needsApproval: boolean }>) ?? []).filter(p => p.needsApproval);
    const courseLine = courses.length
      ? courses.map(c => `${c.name} (${c.currentGrade}% / target ${c.targetGrade}%, confidence ${c.confidence}/5${c.weeklyGoalMinutes!==undefined?`, ${c.weeklyGoalMinutes} min/week`:''}${c.studyDays?`, study days ${c.studyDays.join(', ')||'none'}`:''})`).join('; ')
      : 'No courses added yet.';
    const plannedMin = todaySessions.filter(s => s.status === 'planned').reduce((n, s) => n + s.durationMinutes, 0);
    const nextLine = upcoming.length ? ` Next deadlines: ${upcoming.map(a => `${a.course} ${a.title} on ${a.dueDate}`).join(', ')}.` : '';
    const approvalLine = pending.length ? ` You have ${pending.length} pending schedule ${pending.length === 1 ? 'change' : 'changes'} awaiting approval.` : '';
    return `Today is ${weekday} ${today}. You have ${plannedMin} minutes planned today across ${courses.length} courses: ${courseLine}.${nextLine}${approvalLine}`;
  }
  if (toolName === 'get_schedule') {
    const start = String(data.start ?? '');
    const end = String(data.end ?? '');
    const sessionsList = (data.sessions as Array<{ course: string; title: string; when: string; durationMinutes: number; status: string }>) ?? [];
    const deadlines = (data.deadlines as Array<{ course: string; title: string; dueDate: string }>) ?? [];
    const commitments = (data.commitments as Array<{ title: string; start: string; end: string }>) ?? [];
    const classes = (data.classes as Array<{title:string;date:string;time:string}>) ?? [];
    const rangeLabel = start === end ? `on ${start}` : `from ${start} to ${end}`;
    const parts: string[] = [];
    if (classes.length) parts.push(`Classes and exams: ${classes.slice(0,12).map(a=>`${a.title} (${a.date}, ${a.time})`).join('; ')}${classes.length>12?`; ${classes.length-12} more on the calendar`:''}.`);
    if (sessionsList.length) parts.push(`Study sessions: ${sessionsList.slice(0,10).map(s => `${s.course} "${s.title}" (${s.when}, ${s.durationMinutes} min, ${s.status})`).join('; ')}${sessionsList.length>10?`; ${sessionsList.length-10} more on the calendar`:''}.`);
    if (commitments.length) parts.push(`Commitments: ${commitments.map(c => `${c.title} (${c.start.slice(0, 16).replace('T', ' ')}–${c.end.slice(11, 16)})`).join('; ')}.`);
    if (deadlines.length) parts.push(`Deadlines: ${deadlines.map(d => `${d.course} ${d.title} due ${d.dueDate}`).join('; ')}.`);
    return parts.length ? `Schedule ${rangeLabel}: ${parts.join(' ')}` : `Nothing is scheduled ${rangeLabel}.`;
  }
  if (toolName === 'get_daily_briefing') {
    const b = data.briefing as { text?: string } | undefined;
    return b?.text || 'Daily briefing loaded.';
  }
  if (toolName === 'get_progress') {
    const p = data.progress as { completedMinutes: number; plannedMinutes: number; completedSessions: number; averageGrade: number; gradedCourses?:number } | undefined;
    return p ? `You have logged ${p.completedMinutes} minutes across ${p.completedSessions} completed sessions, with ${p.plannedMinutes} planned minutes remaining. ${p.gradedCourses===0?'No grades are recorded yet.':`Your average grade is ${p.averageGrade}%.`}` : 'Progress loaded.';
  }
  return 'Done.';
}

export function summarizeCheckIn(ctx: StudentContext, args: { reports?: StudyReport[]; confidence?: Record<string, number>; note?: string; extraActions?: ExtraAction[] }): string {
  const courseName = (id: string) => ctx.courses.find(c => c.id === id)?.name ?? id;
  const parts: string[] = [];
  const reports = args.reports ?? [];
  if (reports.length) {
    const lines = reports.map(r => {
      const s = ctx.sessions.find(x => x.id === r.sessionId);
      const name = s ? courseName(s.courseId) : r.sessionId;
      return r.status === 'missed' ? `${name}: missed` : `${name}: ${r.actualMinutes} min completed`;
    });
    parts.push(`Study logs — ${lines.join('; ')}`);
  }
  const confEntries = Object.entries(args.confidence ?? {});
  if (confEntries.length) {
    parts.push(`Confidence — ${confEntries.map(([id, v]) => `${courseName(id)} ${v}/5`).join(', ')}`);
  }
  if (args.extraActions?.length) {
    parts.push(`Schedule updates — ${args.extraActions.map(e => e.summary).join('; ')}`);
  }
  if (args.note && !parts.length) parts.push(`Note: "${args.note}"`);
  return `Here is what I will save for your evening check-in: ${parts.join('. ')}. Confirm to save and re-plan your schedule?`;
}

export function summarizePendingAction(ctx: StudentContext, toolName: string, title: string, args: Record<string, unknown>): string {
  switch (toolName) {
    case 'submit_check_in':
      return summarizeCheckIn(ctx, args as { reports?: StudyReport[]; confidence?: Record<string, number>; note?: string; extraActions?: ExtraAction[] });
    case 'record_grade': {
      const c = resolveCourse(ctx, String(args.course ?? ''));
      const a = resolveAssessment(ctx, c, String(args.assessment ?? ''));
      return `Save ${args.gradePercent}% for ${c.name} ${a.title} and re-plan study time?`;
    }
    case 'add_commitment': {
      const d = resolveDate(ctx, args.date ? String(args.date) : undefined);
      const s = parseTime(String(args.startTime ?? ''));
      const detail = args.endTime ? `${s}–${parseTime(String(args.endTime))}` : `${s} for ${args.durationMinutes} min`;
      return `Add commitment "${String(args.title).trim()}" on ${d} (${detail}) and re-plan study time?`;
    }
    case 'remove_commitment': {
      const c = ctx.commitments.find(x => x.id === String(args.commitmentId ?? ''));
      return c
        ? `Cancel and remove "${c.title}" (${c.start.slice(0, 10)} ${c.start.slice(11, 16)}–${c.end.slice(11, 16)}) and re-plan your study schedule?`
        : 'Remove that commitment and re-plan your study schedule?';
    }
    case 'edit_commitment': {
      return `${String(args.description || 'Update commitment')} and re-plan your study schedule?`;
    }
    case 'log_study': {
      const c = resolveCourse(ctx, String(args.course ?? ''));
      const status = String(args.status);
      const extra = args.confidence !== undefined ? ` (confidence ${args.confidence}/5)` : '';
      return status === 'missed'
        ? `Log today's ${c.name} study session as missed${extra} and re-plan?`
        : `Log ${args.actualMinutes ?? 'planned'} minutes of ${c.name}${extra}?`;
    }
    case 'update_goal': {
      const c = resolveCourse(ctx, String(args.course ?? ''));
      const bits = [args.targetGrade !== undefined ? `target ${args.targetGrade}%` : '', args.weeklyMinutes !== undefined ? `${args.weeklyMinutes} min/week` : ''].filter(Boolean).join(', ');
      return `Update ${c.name} goal (${bits}) and re-plan study time?`;
    }
    case 'set_availability': {
      const days = parseDays(String(args.days ?? '')).map(n => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][n - 1]).join(', ');
      const range = args.startTime && args.endTime ? ` ${parseTime(String(args.startTime))}–${parseTime(String(args.endTime))}` : '';
      return `Update availability (${String(args.action)} ${days}${range}) and re-plan study time?`;
    }
    case 'approve_schedule_change':
      return 'Apply the proposed study session changes to your Motion calendar?';
    case 'replan_schedule':
      return `Ask Motion's scheduler to propose an updated plan (${String(args.reason ?? 'requested')})?`;
    default:
      return `Run ${title}?`;
  }
}

export function buildBriefingCard(ctx: StudentContext, date = ctx.today): AssistantCard {
  const details = buildMorningBriefing(ctx, date);
  const firstName = ctx.profile.name.split(' ')[0] || 'there';
  const plannedToday = details.todaySessions.filter(s => s.status === 'planned');
  const colorOf = (name: string) => ctx.courses.find(c => c.name === name)?.color ?? '#7c65d3';
  const top = details.priorities[0];
  return {
    kind: 'briefing',
    greeting: `Good morning, ${firstName}!`,
    plannedMinutes: details.briefing.plannedMinutes,
    sessionCount: plannedToday.length,
    focus: plannedToday.slice(0, 5).map(s => ({
      course: s.course,
      color: colorOf(s.course),
      title: s.title,
      time: s.time,
      durationMinutes: s.durationMinutes
    })),
    ...(top ? { watchOut: { course: top.course, color: colorOf(top.course), detail: top.reason } } : {}),
    deadlines: details.upcomingAssessments.slice(0, 3)
  };
}

export function buildProposalCard(schedule?: ScheduleSummary): AssistantCard | undefined {
  if (!schedule || (!schedule.changes.length && !schedule.unscheduledMinutes)) return undefined;
  return {
    kind: 'proposal',
    headline: schedule.status === 'applied' ? 'Schedule updated' : 'Proposed schedule change',
    severity: schedule.severity,
    status: schedule.status,
    unscheduledMinutes: schedule.unscheduledMinutes,
    changes: schedule.changes.slice(0, 5)
  };
}

// ---------- Natural-language parsing helpers ----------

export const say=(reply:string,extra:Partial<AssistantResponse>={}):AssistantResponse=>({status:'done',mode:'local',mutated:false,reply,...extra});
