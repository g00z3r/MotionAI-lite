import type { StudentContext, ScheduleIntent } from '../../../../shared/types';
import type { Meaning } from './language';
import { recordMatches } from './language';
import { findMentionedCourse } from './entities';
import { resolveCourse, resolveDate, addDays } from './resolution';
import type { SessionState } from './state';
export function planningIntent(ctx: StudentContext, text: string, m: Meaning, session: SessionState): {
    reason: string;
    intent: ScheduleIntent;
} | {
    question: string;
} | null {
    const [positive, except] = text.split(/\bexcept(?: for)?\b/i);
    const query = findMentionedCourse(ctx, positive);
    let course: typeof ctx.courses[number] | undefined;
    try {
        if (query)
            course = resolveCourse(ctx, query);
    }
    catch { /* Unresolved names never authorize a move. */ }
    if (session.studyMove) {
        const draft = session.studyMove, records = ctx.sessions.filter(s => draft.ids.includes(s.id) && s.status === 'planned' && s.date >= ctx.today);
        const matches = recordMatches(text, records, s => [s.id, s.title, s.date]);
        const ordinal = text.match(/\b(first|second|third|last)\b/i)?.[1]?.toLowerCase();
        const index = ordinal ? ({ first: 0, second: 1, third: 2, last: records.length - 1 }[ordinal]) : undefined;
        const selected = matches.length === 1 ? matches[0] : index !== undefined ? records[index] : undefined;
        if (selected) {
            const end = new Date(Date.parse(draft.start) + selected.durationMinutes * 60000).toISOString();
            if (Date.parse(end) > Date.parse(draft.end))
                return { question: `That slot is shorter than the ${selected.durationMinutes}-minute session. Choose another session or another time; I have not changed the study plan.` };
            session.studyMove = undefined;
            return { reason: `Move ${selected.title} into the freed slot`, intent: { moves: [{ sessionId: selected.id, start: draft.start, end }] } };
        }
    }
    if (!/\b(?:move|shift|push|postpone|reschedule)\b/i.test(text))
        return null;
    if (!course && !/\b(?:study|studying|sessions?)\b/i.test(text))
        return null;
    if (course && /\b(?:that slot|freed (?:slot|time)|into it)\b/i.test(text)) {
        const slot = session.lastVacatedSlot;
        if (!slot)
            return { question: 'Which date and time should that study session move to?' };
        const candidates = ctx.sessions.filter(s => s.courseId === course!.id && s.status === 'planned' && s.date >= ctx.today);
        const today = candidates.filter(s => s.date === ctx.today), options = today.length === 1 ? today : candidates;
        if (!options.length)
            return { question: `There is no current or future planned ${course.name} session to move.` };
        session.studyMove = { ids: options.map(s => s.id), ...slot };
        if (options.length === 1)
            return planningIntent(ctx, options[0].id, m, session);
        return { question: `Which ${course.name} session should move? ${options.slice(0, 8).map((s, i) => `${i + 1}. ${s.title} (${s.date}, ${s.durationMinutes} min)`).join('; ')}` };
    }
    const target = m.dates.at(-1) || (/\bweekends?\b/i.test(text) ? resolveDate(ctx, 'Saturday') : undefined);
    if (!target)
        return { question: 'Which day should the study move to?' };
    if (target < ctx.today || target > ctx.semester.end)
        return { question: `Choose a study date between ${ctx.today} and ${ctx.semester.end}.` };
    let courses = course ? [course] : /\b(?:all|studying|study time)\b/i.test(positive) ? ctx.courses : [];
    if (except) {
        const excluded = recordMatches(except, ctx.courses, c => [c.id, c.name, c.code]);
        if (!excluded.length)
            return { question: 'Which course should stay where it is?' };
        courses = courses.filter(c => !excluded.some(e => e.id === c.id));
    }
    if (!courses.length)
        return { question: `Which course's study should move? ${ctx.courses.map(c => c.name).join(', ')}.` };
    const dates: string[] = [];
    for (let date = ctx.today; date < target; date = addDays(date, 1))
        dates.push(date);
    return { reason: `Move ${courses.map(c => c.name).join(', ')} study to ${target} or later as capacity permits${except ? `; keep ${except.trim()} in place` : ''}`, intent: { excludeCourseDates: courses.flatMap(c => dates.map(date => ({ courseId: c.id, date }))) } };
}
