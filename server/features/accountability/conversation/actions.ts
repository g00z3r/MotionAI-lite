import { z } from 'zod';
import type { ApplicationServices } from '../../../../shared/services';
import type { Course,StudentContext,StudySession } from '../../../../shared/types';
import { buildMorningBriefing } from '../services';
import { adapt,addDays,codeOf,courseName,dayWindows,describeProposal,editAvailability,localTimestamp,parseDays,parseTime,resolveAssessment,resolveCourse,resolveDate,sessionView,settleProposal,toMin,toTime,weekdayOf,WEEKDAYS,when } from './resolution';

export { ToolError } from './errors';
import { ToolError } from './errors';
import { scheduleIntent } from '../../../core/validation';
import { localParts } from '../../../../shared/calendarTime';

export type ToolPayload = Record<string, unknown>;
export interface ToolDefinition { name: string; title: string; description: string; readOnly: boolean; inputSchema: z.ZodRawShape; run: (args: unknown) => Promise<ToolPayload> }
function defineTool<S extends z.ZodRawShape>(def: { name: string; title: string; description: string; readOnly: boolean; inputSchema: S; handler: (args: z.infer<z.ZodObject<S>>) => Promise<ToolPayload> }): ToolDefinition {
  const schema = z.object(def.inputSchema);
  return { name: def.name, title: def.title, description: def.description, readOnly: def.readOnly, inputSchema: def.inputSchema, run: args => def.handler(schema.parse(args ?? {})) };
}

export * from './resolution';
// ---------- tools ----------
const DATE_NOTE = 'Resolve relative dates from the planner date and student timezone.';
const courseArg = z.string().min(1).max(100).describe('Course name, code or nickname as the student said it, e.g. "calc", "Calculus II", "MATH 201", "physics".');

export function createTools(services: ApplicationServices): ToolDefinition[] {
 let lastCourse:string|undefined,lastSemester:string|undefined;
 function remember(ctx:StudentContext,query?:string):Course {
  if(lastSemester!==ctx.semester.id){lastCourse=undefined;lastSemester=ctx.semester.id;}
  let course=query?resolveCourse(ctx,query):ctx.courses.find(c=>c.id===lastCourse);
  if(!course){const ids=[...new Set(ctx.sessions.filter(s=>s.status==='planned'&&s.date===ctx.today).map(s=>s.courseId))];if(ids.length===1)course=ctx.courses.find(c=>c.id===ids[0]);}
  if(!course)throw new ToolError('AMBIGUOUS',`Which course do you mean? Today's options: ${ctx.courses.map(c=>c.name).join(', ')}. Do not guess.`);
  lastCourse=course.id;return course;
 }
  return [
    defineTool({
      name:'update_confidence',title:'Update subject confidence',readOnly:false,
      inputSchema:{course:courseArg,confidence:z.number().int().min(1).max(5).optional().describe('Explicit rating 1-5. If the student simply says struggling, use 2 (and narrate this); do not invent a study log.')},
      description:'Use when the student says they are struggling with a subject, finding it difficult, feeling lost or more confident. Update confidence without claiming they studied or missed a session. Resolve their existing course. Struggling defaults to 2/5; explicit ratings override it. Reuse the check-in proposal, never request a second preview.',
      async handler({course:query,confidence=2}){const ctx=await services.getStudentContext({});const course=remember(ctx,query);const result=await services.submitCheckIn({date:ctx.today,confidence:{[course.id]:confidence},note:`Confidence in ${course.name}: ${confidence}/5`,reports:[]});const {schedule}=await settleProposal(services,result.proposal);return {saved:{course:course.name,confidence},schedule,message:`I've recorded ${course.name} confidence as ${confidence}/5. ${schedule.message}`,};}
    }),
    defineTool({
      name:'evening_check_in',title:'Evening check-in',readOnly:false,
      inputSchema:{reports:z.array(z.object({course:courseArg,status:z.enum(['completed','missed']),actualMinutes:z.number().int().min(0).max(10080).optional(),sessionId:z.string().optional()})).max(30).optional(),confidence:z.array(z.object({course:courseArg,value:z.number().int().min(1).max(5)})).optional(),note:z.string().max(2000).optional()},
      description:'Start or continue a conversational evening check-in. With no reports, confidence or note, read today\'s actual planned sessions and recorded results and ask about the first unreported session; do not save anything. When the student answers, submit structured reports only for the sessions they actually described. Use known planned duration if they say completed, 0 for missed, and exact actualMinutes for shortened work. Ask only if multiple sessions match; never invent results for the rest. Returns a schedule proposal directly; do not call replan_schedule again.',
      async handler({reports,confidence,note}){
       const ctx=await services.getStudentContext({});const unreported=ctx.sessions.filter(s=>s.date===ctx.today&&s.status==='planned');
       if(!reports?.length&&!confidence?.length&&!note){
        const first=unreported[0];if(first)remember(ctx,courseName(ctx,first.courseId));
        return {sessions:unreported.map(s=>sessionView(ctx,s)),logged:ctx.logs.filter(l=>l.date===ctx.today),message:first?`How did ${courseName(ctx,first.courseId)} go today? You planned ${first.durationMinutes} minutes for ${first.title}. Did you finish, study less, or miss it?`:`You've reported all today's planned sessions. Is there a subject you are struggling with?`,};
       }
       const structured=(reports||[]).map(r=>{const course=remember(ctx,r.course);const candidates=unreported.filter(s=>s.courseId===course.id&&(!r.sessionId||s.id===r.sessionId));if(candidates.length!==1)throw new ToolError('AMBIGUOUS',`Choose the ${course.name} session: ${candidates.map(s=>`${s.id}: ${s.title} ${when(s)}`).join('; ')||'none unreported today'}`);return {sessionId:candidates[0].id,status:r.status,actualMinutes:r.status==='missed'?0:r.actualMinutes??candidates[0].durationMinutes};});
       const ratings=Object.fromEntries((confidence||[]).map(c=>[remember(ctx,c.course).id,c.value]));const result=await services.submitCheckIn({date:ctx.today,confidence:ratings,note:note||'Conversational evening check-in',reports:structured});
       const {schedule}=await settleProposal(services,result.proposal);return {checkIn:result.checkIn,reported:structured,schedule,message:`Saved your check-in: ${structured.map(r=>`${r.actualMinutes} minutes, ${r.status}`).join('; ')||'confidence updated'}. ${schedule.message}`,};
      }
    }),
    defineTool({
      name: 'planner_overview', title: 'Planner overview', readOnly: true, inputSchema: {},
      description: `Read the student's Motion academic planner: today's date, courses with current/target grades and confidence, assessments and due dates, weekly study goals, availability, today's study sessions, commitments and pending schedule approvals. Use when the user asks how they are doing, what is coming up, what to study, about a course or deadline, or before acting when you need exact course or assessment names. ${DATE_NOTE}`,
      async handler() {
        const ctx = await services.getStudentContext({});
        const courses = ctx.courses.map(c => ({ id: c.id, code: c.code, name: c.name, currentGrade: c.currentGrade, targetGrade: c.targetGrade, confidence: c.confidence, difficulty: c.difficulty, weeklyGoalMinutes: ctx.goals.find(g => g.courseId === c.id)?.weeklyMinutes ?? null, studyDays:ctx.goals.find(g=>g.courseId===c.id)?.studyWeekdays?.map(d=>WEEKDAYS[d-1]) }));
        const pending = ctx.proposals.filter(p => p.status === 'pending' && p.sourceRevision === ctx.revision && p.clockKey === ctx.clock?.key).map(p => describeProposal(ctx, p));
        const today = ctx.sessions.filter(s => s.date === ctx.today);
        const average = courses.length ? Math.round(courses.reduce((n, c) => n + c.currentGrade, 0) / courses.length) : 0;
        return {
          today: ctx.today, weekday: WEEKDAYS[weekdayOf(ctx.today) - 1], student: ctx.profile.name, timezone: ctx.profile.timezone, semester: { start: ctx.profile.semesterStart, end: ctx.profile.semesterEnd },
          courses,
          assessments: [...ctx.assessments].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map(a => ({ course: courseName(ctx, a.courseId), title: a.title, dueDate: a.dueDate, weightPercent: a.weightPercent, gradePercent: a.gradePercent, upcoming: a.dueDate >= ctx.today })),
          todaySessions: today.map(s => sessionView(ctx, s)),
          availability: WEEKDAYS.map((day, i) => ({ day, windows: dayWindows(ctx.availability, i + 1) })),
          upcomingCommitments: ctx.commitments.filter(c => c.end.slice(0, 10) >= ctx.today).map(c => ({ title: c.title, start: c.start, end: c.end })),
          pendingApprovals: pending,
          
        };
      }
    }),
    defineTool({
      name: 'get_schedule', title: 'Get schedule', readOnly: true,
      inputSchema: { start: z.string().max(20).optional().describe('"today", "tomorrow" or YYYY-MM-DD. Defaults to today.'), end: z.string().max(20).optional().describe('"today", "tomorrow" or YYYY-MM-DD. Defaults to six days after start.') },
      description: `Read study sessions, assessment deadlines and commitments in a date range from the Motion calendar. Use when the user asks what is on their schedule or calendar, what they have this week, tomorrow, or on a date. ${DATE_NOTE}`,
      async handler({ start, end }) {
        const ctx = await services.getStudentContext({});
        const from = resolveDate(ctx, start); const to = end ? resolveDate(ctx, end) : addDays(from, 6);
        if (to < from) throw new ToolError('INVALID_INPUT', 'The end date must not be before the start date.');
        const schedule = await services.getSchedule({ start: from, end: to });
        const sessions = [...schedule.sessions].sort((a, b) => when(a).localeCompare(when(b))).map(s => sessionView(ctx, s));
        const deadlines = schedule.assessments.map(a => ({ course: courseName(ctx, a.courseId), title: a.title, dueDate: a.dueDate, weightPercent: a.weightPercent }));
        return {
          start: from, end: to, sessions, deadlines, commitments: schedule.commitments.map(c => ({ title: c.title, start: c.start, end: c.end })),
          classes: schedule.activities?.filter(a=>a.confirmed&&!a.optional).map(a=>{
            const format = (value:string) => new Intl.DateTimeFormat('en-CA',{timeZone:ctx.profile.timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));
            return {courseId:a.courseId,kind:a.kind,title:a.title,date:localParts(Date.parse(a.start),ctx.profile.timezone).date,time:`${format(a.start)}–${format(a.end)}`};
          }) || [],
          
        };
      }
    }),
    defineTool({
      name: 'get_daily_briefing', title: 'Daily briefing', readOnly: true, inputSchema: {date:z.string().optional()},
      description: 'Read today\'s Motion morning briefing: what to study today, upcoming deadlines, top course priorities and why, unfinished or missed work from earlier days, upcoming commitments, and recommended study allocations. Use when the user asks for their morning briefing, what to study today, what to prioritize, or their plan for today.',
      async handler({date}) {
        const ctx = await services.getStudentContext({});
        const day = resolveDate(ctx, date);
        const briefing = await services.getDailyBriefing({ date: day });
        const details = buildMorningBriefing(ctx, day);
        const sessions = ctx.sessions.filter(s => s.date === day).map(s => sessionView(ctx, s));
        return {
          briefing,
          today: day,
          priorities: details.priorities,
          upcomingAssessments: details.upcomingAssessments,
          unfinishedWork: details.unfinishedWork,
          upcomingCommitments: details.upcomingCommitments,
          sessions,
          message: briefing.text,
          
        };
      }
    }),
    defineTool({
      name: 'get_progress', title: 'Academic progress', readOnly: true, inputSchema: {},
      description: 'Read overall academic progress: study minutes logged, sessions completed, remaining planned minutes, average grade and each course\'s grade versus target. Use when the user asks how they are doing overall, about progress, study totals or grades.',
      async handler() {
        const [progress, ctx] = await Promise.all([services.getAcademicProgress({}), services.getStudentContext({})]);
        const courses = ctx.courses.map(c => ({ name: c.name, currentGrade: c.currentGrade, targetGrade: c.targetGrade, gap: c.targetGrade - c.currentGrade, confidence: c.confidence }));
        return { progress, courses,  };
      }
    }),
    defineTool({
      name: 'record_grade', title: 'Record grade', readOnly: false,
      inputSchema: { course: courseArg, assessment: z.string().min(1).max(100).describe('Assessment as the student said it, e.g. "midterm", "quiz 1", "final exam".'), gradePercent: z.number().min(0).max(100).describe('Grade as a percentage 0-100. Convert fractions like 42/50 to 84.') },
      description: 'Save a grade the student received on a quiz, midterm, exam or other assessment, then re-plan study time. Use when the user says they got, scored or received a mark or grade, e.g. "I got 85 on my calculus midterm".',
      async handler({ course: courseQuery, assessment: assessmentQuery, gradePercent }) {
        const before = await services.getStudentContext({});
        const course = remember(before, courseQuery); const assessment = resolveAssessment(before, course, assessmentQuery);
        await services.recordGrade({ assessmentId: assessment.id, gradePercent });
        const { schedule, ctx } = await adapt(services, `Grade recorded: ${course.name} ${assessment.title} ${gradePercent}%`, before);
        const updated = ctx.courses.find(c => c.id === course.id)!;
        return {
          saved: { course: course.name, assessment: assessment.title, dueDate: assessment.dueDate, gradePercent, courseGrade: updated.currentGrade, targetGrade: updated.targetGrade },
          schedule, message: `Saved ${gradePercent}% for ${course.name} ${assessment.title}. The course grade is now ${updated.currentGrade}% against a ${updated.targetGrade}% target. ${schedule.message}`,
          
        };
      }
    }),
    defineTool({
      name: 'update_goal', title: 'Update academic goal', readOnly: false,
      inputSchema: { course: courseArg, targetGrade: z.number().min(0).max(100).optional().describe('New target grade percentage 0-100.'), weeklyMinutes: z.number().int().min(0).max(10080).optional().describe('New weekly study goal in minutes, e.g. 5 hours = 300.') },
      description: 'Change a course goal: the target grade and/or weekly study minutes, then re-plan study time. Use when the user says they want or aim to get a grade in a course, or wants to study a course more or less each week.',
      async handler({ course: courseQuery, targetGrade, weeklyMinutes }) {
        if (targetGrade === undefined && weeklyMinutes === undefined) throw new ToolError('INVALID_INPUT', 'Give a target grade, weekly minutes, or both.');
        const before = await services.getStudentContext({});
        const course = remember(before, courseQuery);
        const goal = before.goals.find(g => g.courseId === course.id);
        if (!goal) throw new ToolError('NOT_FOUND', `${course.name} has no goal to update yet.`);
        const saved = await services.updateAcademicGoal({ goalId: goal.id, ...(targetGrade!==undefined?{targetGrade}:{}),...(weeklyMinutes!==undefined?{weeklyMinutes}:{}) });
        const { schedule } = await adapt(services, `Goal updated: ${course.name} target ${saved.targetGrade}%, ${saved.weeklyMinutes} min/week`, before);
        return {
          saved: { course: course.name, targetGrade: saved.targetGrade, weeklyMinutes: saved.weeklyMinutes, previous: { targetGrade: goal.targetGrade, weeklyMinutes: goal.weeklyMinutes } },
          schedule, message: `${course.name} goal is now ${saved.targetGrade}% with ${saved.weeklyMinutes} study minutes a week. ${schedule.message}`,
          
        };
      }
    }),
    defineTool({
      name: 'log_study', title: 'Log study session', readOnly: false,
      inputSchema: {
        course: courseArg.optional(),
        status: z.enum(['completed', 'missed']).describe('"completed" if they studied, "missed" if they skipped it.'),
        actualMinutes: z.number().int().min(0).max(10080).optional().describe('Minutes actually studied. Omit to use the planned length. Ignored for missed sessions.'),
        confidence: z.number().int().min(1).max(5).optional().describe('How confident they now feel in the course, 1 (lost) to 5 (very confident).'),
        date: z.string().max(20).optional().describe('"today", "yesterday" or YYYY-MM-DD. Omit for the most recent unlogged session.')
      },
      description: `Record whether the student did a planned study session for a course, how long they studied and how confident they feel. Missed or shortened sessions trigger re-planning. Use when the user says they studied, finished, skipped or missed studying a course, e.g. "I skipped calculus today" or "I did 30 minutes of physics". ${DATE_NOTE}`,
      async handler({ course: courseQuery, status, actualMinutes, confidence, date }) {
        const before = await services.getStudentContext({});
        const course = remember(before, courseQuery);
        const day = date ? resolveDate(before, date) : undefined;
        if (day && day > before.today) throw new ToolError('FUTURE_SESSION', `${day} is after the planner's today (${before.today}); only past or current sessions can be logged.`);
        const startKey = (s: StudySession) => s.mode === 'timed' ? s.start : '~';
        const session = before.sessions.filter(s => s.courseId === course.id && s.status === 'planned' && s.date <= before.today && (!day || s.date === day))
          .sort((a, b) => b.date.localeCompare(a.date) || startKey(a).localeCompare(startKey(b)))[0];
        if (!session) throw new ToolError('NOT_FOUND', `There is no unlogged ${course.name} session ${day ? `on ${day}` : `on or before ${before.today}`}. It may already be logged or scheduled later.`);
        const minutes = status === 'missed' ? 0 : actualMinutes ?? session.durationMinutes;
        await services.logStudySession({ sessionId: session.id, status, actualMinutes: minutes, ...(confidence !== undefined ? { confidence } : {}) });
        const adapted = await adapt(services, `Study adherence: ${course.name} ${session.date} ${status === 'missed' ? 'missed' : `${minutes} of ${session.durationMinutes} min`}`, before);
        const logged = { course: course.name, session: session.title, date: session.date, status, actualMinutes: minutes, plannedMinutes: session.durationMinutes, ...(confidence !== undefined ? { confidence } : {}) };
        const base = status === 'missed' ? `Logged ${course.name} on ${session.date} as missed.` : `Logged ${minutes} minutes of ${course.name} on ${session.date}.`;
        return {
          logged, ...(adapted ? { schedule: adapted.schedule } : {}),
          message: `${base}${confidence !== undefined ? ` Confidence set to ${confidence}/5.` : ''} ${adapted ? adapted.schedule.message : 'Your plan stays on track.'}`,
          
        };
      }
    }),
    defineTool({
      name: 'set_availability', title: 'Change availability', readOnly: false,
      inputSchema: {
        days: z.string().min(1).max(100).describe('Weekday(s): e.g. "Thursday", "Mon and Wed", "weekdays", "weekends", "every day".'),
        action: z.enum(['set', 'add', 'remove', 'clear']).describe('"set" replaces those days\' study hours with startTime-endTime; "add" adds a free window; "remove" blocks out startTime-endTime (busy); "clear" makes the days fully unavailable.'),
        startTime: z.string().max(10).optional().describe('Start time, 24-hour HH:mm preferred (e.g. 17:00). Required except for clear.'),
        endTime: z.string().max(10).optional().describe('End time, 24-hour HH:mm preferred (e.g. 20:00). Required except for clear.')
      },
      description: 'Change the weekly hours when the student is free to study, then re-plan study time. Use when the user says they are busy, unavailable, free or available at certain times or days, e.g. "I\'m busy Thursdays after 5" or "I can study weekends 10 to 2".',
      async handler({ days: daysText, action, startTime, endTime }) {
        const before = await services.getStudentContext({});
        const days = parseDays(daysText);
        const start = startTime ? parseTime(startTime) : undefined; const end = endTime ? parseTime(endTime) : undefined;
        const next = editAvailability(before.availability, days, action, start, end);
        await services.updateAvailability({ availability: next });
        const label = days.map(d => WEEKDAYS[d - 1]).join(', ');
        const { schedule } = await adapt(services, `Availability changed: ${action} ${label}${start ? ` ${start}-${end}` : ''}`, before);
        const changed = days.map(d => ({ day: WEEKDAYS[d - 1], before: dayWindows(before.availability, d), after: dayWindows(next, d) }));
        return {
          availability: changed, schedule,
          message: `Availability updated: ${changed.map(c => `${c.day} ${c.after}`).join('; ')}. ${schedule.message}`,
          
        };
      }
    }),
    defineTool({
      name: 'approve_schedule_change', title: 'Approve schedule change', readOnly: false,
      inputSchema: { proposalId: z.string().min(1).max(200).optional().describe('Proposal id from an earlier result. Omit to approve the latest pending change.') },
      description: 'Apply a pending schedule change proposal to the student\'s Motion calendar. Use only when the user explicitly approves, e.g. "approve it", "yes, apply the new schedule", "go ahead with the changes".',
      async handler({ proposalId }) {
        const ctx = await services.getStudentContext({});
        const target = proposalId ? ctx.proposals.find(p => p.id === proposalId) : [...ctx.proposals].reverse().find(p => p.status === 'pending');
        if (!target) throw new ToolError('NOT_FOUND', proposalId ? 'That schedule proposal was not found.' : 'There is no pending schedule change to approve.');
        try {
          const applied = await services.applyScheduleChanges({ proposalId: target.id, approved: true });
          const schedule = describeProposal(await services.getStudentContext({}), applied);
          return { applied: true, schedule, message: schedule.changes.length ? `${schedule.message} Motion's calendar now shows the new plan.` : 'Approved. There were no session changes to apply.',  };
        } catch (e) {
          if (codeOf(e) !== 'STALE_PROPOSAL') throw e;
          if(!target.intent&&/\[(?:POSTPONE_DAY|SKIP_COURSE_DAY):/.test(target.reason))throw new ToolError('AMBIGUOUS','That older proposal is stale and its scheduling directions need clarification. Describe the change again so I can build a structured proposal for fresh approval.');
          const { schedule } = await adapt(services, target.reason.startsWith('Refreshed: ') ? target.reason : `Refreshed: ${target.reason}`,undefined,target.intent);
          return { applied: schedule.status === 'applied', regenerated: true, schedule, message: `Your plan changed after that proposal was made, so I generated a fresh one. ${schedule.message}${schedule.needsApproval ? ' Confirm again to apply it.' : ''}`,  };
        }
      }
    }),
    defineTool({
      name: 'add_commitment', title: 'Add commitment', readOnly: false,
      inputSchema: {
        title: z.string().trim().min(1).max(200).describe('Commitment title, e.g. "Dentist appointment", "Work shift", "Lab meeting".'),
        date: z.string().max(30).optional().describe('"today", "tomorrow", a weekday like "Thursday" or "next Monday", or YYYY-MM-DD. Defaults to today.'),
        startTime: z.string().min(1).max(15).describe('Start time, e.g. "14:00", "2pm", "5:30 pm".'),
        endTime: z.string().max(15).optional().describe('End time, e.g. "15:30", "3:30 pm". Omit if durationMinutes is given.'),
        durationMinutes: z.number().int().min(5).max(1440).optional().describe('Length in minutes if endTime is not given, e.g. 60 for one hour.')
      },
      description: `Add a fixed non-study commitment (work shift, appointment, meeting, club event) to the student's Motion calendar, then re-plan study time around it. Use when the user mentions a specific one-off event or commitment at a date and time, e.g. "I have a dentist appointment tomorrow from 2 to 3 pm" or "Add a work shift Thursday 5pm for 2 hours". ${DATE_NOTE}`,
      async handler({ title, date, startTime, endTime, durationMinutes }) {
        const before = await services.getStudentContext({});
        const tz = before.profile.timezone || 'America/Toronto';
        const startDate = resolveDate(before, date);
        const startClock = parseTime(startTime);
        let endDate = startDate;
        let endClock: string;
        if (endTime && endTime.trim()) {
          endClock = parseTime(endTime);
          if (toMin(endClock) <= toMin(startClock)) throw new ToolError('INVALID_INPUT', 'End time must be later than start time.');
        } else if (durationMinutes !== undefined) {
          const total = toMin(startClock) + durationMinutes;
          endDate = addDays(startDate, Math.floor(total / 1440));
          endClock = toTime(total % 1440);
        } else {
          throw new ToolError('INVALID_INPUT', 'Give an end time or a duration in minutes.');
        }
        const start = localTimestamp(startDate, startClock, tz);
        const end = localTimestamp(endDate, endClock, tz);
        const saved = await services.addCommitment({ title, start, end });
        const { schedule } = await adapt(services, `Commitment added: ${saved.title} (${startDate} ${startClock}-${endClock})`, before);
        return {
          saved: { id: saved.id, title: saved.title, date: startDate, startTime: startClock, endTime: endClock, start: saved.start, end: saved.end },
          schedule,
          message: `Added "${saved.title}" on ${startDate} from ${startClock} to ${endClock}. ${schedule.message}`,
          
        };
      }
    }),
    defineTool({
      name: 'replan_schedule', title: 'Re-plan schedule', readOnly: false,
      inputSchema: { reason: z.string().min(1).max(300).describe('Why the student wants a new plan, in their words, e.g. "fell behind in physics".'),intent:scheduleIntent.optional() },
      description: 'Ask Motion\'s scheduling engine to propose an updated study plan. Nothing moves until approved (minor tweaks may apply automatically). Use when the user asks to reschedule, re-plan, rebalance or catch up on their study plan.',
      async handler({ reason,intent }) {
        const { schedule } = await adapt(services, `Voice request: ${reason}`,undefined,intent);
        return { schedule, message: schedule.message,  };
      }
    })
  ];
}
