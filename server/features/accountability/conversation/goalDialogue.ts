import type { ApplicationServices } from '../../../../shared/services';
import type { StudentContext, Course } from '../../../../shared/types';
import type { SessionState, AssistantResponse } from './state';
import { ServiceError } from '../../../core/errors';
import nlp from 'compromise';
import { resolveDate, editAvailability } from './resolution';
import { extractTimeRange } from './entities';
import { fillSlots } from './slots';
import { understand, type Meaning } from './language';
import { runServiceAction } from './serviceActions';
import { say } from './responses';
const yes = (s: string) => /^(?:yes|yeah|yep|sure|ok(?:ay)?|go ahead|do it|save it|confirm|cancel it|remove it|move it|apply it)[.! ]*$/i.test(s.trim());
async function weekendComparison(services: ApplicationServices, ctx: StudentContext, courseId: string, availability = ctx.availability) {
    const goal = ctx.goals.find(g => g.courseId === courseId);
    if (!goal)
        throw new ServiceError('NOT_FOUND', 'That course has no study goal.');
    const proposal = await services.simulateScheduleChanges({ reason: 'Compare course-specific weekend study', edits: [{ kind: 'availability', availability }, { kind: 'goalDays', goalId: goal.id, days: [6, 7] }] });
    const first = resolveDate(ctx, 'Saturday');
    const deadline = ctx.assessments.find(a => a.courseId === courseId && a.gradePercent === null && a.dueDate >= ctx.today && a.dueDate < first);
    const summary = `${ctx.courses.find(c => c.id === courseId)?.name}: ${proposal.unscheduledMinutes ? `${proposal.unscheduledMinutes} minutes cannot fit across the remaining term with this alternative.` : 'The engine can fit the remaining study demand in available capacity.'}${deadline ? ` ${deadline.title} is due ${deadline.dueDate}, before the next weekend; weekend-only study provides no preparation before that deadline.` : ''}`;
    return { goal, summary };
}
export async function goalDialogue(services: ApplicationServices, text: string, ctx: StudentContext, session: SessionState, m: Meaning, course: Course | undefined): Promise<AssistantResponse | null> {
    const lower = text.toLowerCase();
    if (m.dissatisfied && !(m.intent === 'goal' || /\b(hours?|week|study|workload|goal)\b/.test(lower)) && session.lastGoalId) {
        const goal = ctx.goals.find(g => g.id === session.lastGoalId);
        if (goal) {
            session.goalDialogue = { courseId: goal.courseId, stage: 'subject' };
            return say(`Do you mean the ${ctx.courses.find(c => c.id === goal.courseId)?.name} study goal we were discussing?`);
        }
    }
    if (m.dissatisfied && (m.intent === 'goal' || /\b(hours?|week|study|workload|goal)\b/.test(lower))) {
        const numbers = nlp(text);
        numbers.numbers().toNumber();
        const hours = numbers.text().match(/\b(\d+)\s+hours?\b/i)?.[1];
        const candidates = hours ? ctx.goals.filter(g => g.weeklyMinutes === Number(hours) * 60) : [];
        const previous=ctx.goals.find(g=>g.id===session.lastGoalId);
        const id = course?.id || (candidates.length === 1 ? candidates[0].courseId : previous&&(!hours||candidates.some(g=>g.id===previous.id))?previous.courseId:!hours?session.lastCourseId:undefined);
        if (id)
            session.lastGoalId = ctx.goals.find(g => g.courseId === id)?.id;
        session.goalDialogue = { courseId: id, stage: 'problem' };
        const goal=ctx.goals.find(g=>g.courseId===id);
        return say(`${id ? `${ctx.courses.find(c => c.id === id)?.name}: your saved goal is ${goal?.weeklyMinutes} min/week toward ${goal?.targetGrade}%. ` : ''}What is making the plan difficult: the total workload, the days, or the session length? We can consider fewer hours, weekends, or shorter sessions. I have not changed your goal.`);
    }
    if (session.goalDialogue) {
        const draft = session.goalDialogue;
        if (draft.stage === 'subject') {
            if (yes(text) || course) {
                draft.courseId = course?.id || draft.courseId;
                draft.stage = 'problem';
                return say('Is the total workload too much, or are the days or session length getting in the way?');
            }
            return say(`Which goal or part of the plan do you mean? Your courses are ${ctx.courses.map(c => c.name).join(', ')}.`);
        }
        if (draft.stage === 'weekendCourse') {
            if (!course)
                return say(`Which course should study on weekends? ${ctx.courses.map(c => c.name).join(', ')}.`);
            draft.courseId = course.id;
            draft.stage = 'alternative';
            return goalDialogue(services, 'Weekends sound good', ctx, session, await understand('Weekends sound good', ctx), course);
        }
        if (/\b(?:during the week|weekdays?|timing|days)\b/.test(lower) && !/weekends?/.test(lower)) {
            if (!draft.courseId) {
                draft.stage = 'weekendCourse';
                return say('Which course goal is getting in the way during the week?');
            }
            const windows = ctx.availability.filter(a => a.weekday >= 6);
            draft.stage = 'alternative';
            if (!windows.length) {
                draft.stage = 'weekendTime';
                return say('There are no weekend study windows saved. What hours on Saturday and Sunday would actually be available? I would update those shared availability windows and put this course on weekends.');
            }
            const comparison = await weekendComparison(services, ctx, draft.courseId);
            return say(`${comparison.summary} Your saved weekend windows are ${windows.map(w => `${w.weekday === 6 ? 'Saturday' : 'Sunday'} ${w.startTime}–${w.endTime}`).join(', ')}. We can move this course to weekends while preserving other courses' study days, or try shorter weekday sessions. Which would you prefer?`);
        }
        if (/weekends?/.test(lower) || draft.stage === 'alternative' && yes(text)) {
            if (!draft.courseId) {
                draft.stage = 'weekendCourse';
                return say('Which course should study on weekends?');
            }
            const windows = ctx.availability.filter(a => a.weekday >= 6);
            if (!windows.length) {
                draft.stage = 'weekendTime';
                return say('What hours on Saturday and Sunday can you actually study? I would update those shared availability windows and put this course on weekends; other courses keep their study-day settings.');
            }
            const comparison = await weekendComparison(services, ctx, draft.courseId);
            session.goalDialogue = undefined;
            const result = await runServiceAction(services, 'updateAcademicGoal', { goalId: comparison.goal.id, studyWeekdays: [6, 7] });
            result.reply = `${comparison.summary} Set this course to weekend study while preserving its grade and weekly-minute targets. Other courses' study days and shared availability are unchanged. ${result.schedule?.message || ''}`;
            return result;
        }
        if (draft.stage === 'weekendTime' && extractTimeRange(text)) {
            if (!draft.courseId) {
                draft.stage = 'weekendCourse';
                return say('Which course goal should use those weekend hours?');
            }
            const range = extractTimeRange(text)!;
            const availability = editAvailability(ctx.availability, [6, 7], 'set', range.startTime, range.endTime);
            const comparison = await weekendComparison(services, ctx, draft.courseId, availability);
            await services.updateAvailability({ availability });
            session.goalDialogue = undefined;
            const result = await runServiceAction(services, 'updateAcademicGoal', { goalId: comparison.goal.id, studyWeekdays: [6, 7] });
            result.reply = `${comparison.summary} Saved Saturday/Sunday availability ${range.startTime}–${range.endTime} for all courses, and weekend-only study for this course. ${result.schedule?.message || ''}`;
            return result;
        }
        if (/\b(?:shorter|length|sessions)\b/.test(lower)) {
            session.task = { service: 'updateStudentProfile', kind: 'profile', args: { patch: {} }, waiting: 'preference' };
            session.goalDialogue = undefined;
            return say('How many minutes would work for a study session?');
        }
        if (/\b(?:total|workload|fewer|less|hours|minutes)\b/.test(lower)) {
            session.task = { service: 'updateAcademicGoal', kind: 'goal', args: {}, waiting: 'goalId' };
            if (draft.courseId)
                session.lastCourseId = draft.courseId;
            session.goalDialogue = undefined;
            fillSlots(session.task, text, ctx, m, session);
            session.task.waiting = session.task.args.goalId ? 'weeklyMinutes' : 'goalId';
            return say(session.task.waiting === 'goalId' ? 'Which course goal should we adjust?' : 'How many hours or minutes per week would be realistic?');
        }
    }
    return null;
}
