import type { ApplicationServices } from '../../../../shared/services';
import type { StudentContext, SimulationEdit } from '../../../../shared/types';
import type { SessionState } from './state';
import { understand, recordMatches, type Meaning } from './language';
import { addDays, describeProposal, localTimestamp, resolveCourse } from './resolution';
import { findMatchingCommitments, findMentionedCourse, splitModificationClauses, extractTimeRange, extractSingleTime, addMinutesToLocal, durationMinutesBetween } from './entities';
import { buildProposalCard } from './responses';
import { say } from './responses';
import nlp from 'compromise';
import { planningIntent } from './planningIntent';
export async function simulate(services: ApplicationServices, text: string, ctx: StudentContext, session: SessionState, m: Meaning) {
    const edits: SimulationEdit[] = [];
    let detail = '';
    const old = session.simulation;
    let targetId: string | undefined;
    if (old && !m.hypothetical) {
        const records = ctx.commitments.filter(c => old.ids.includes(c.id)), matches = recordMatches(text, records, r => [r.title]);
        const index = /\b(?:second|other)\b/i.test(text) ? 1 : /\bfirst\b/i.test(text) ? 0 : undefined;
        targetId = matches.length === 1 ? matches[0].id : index !== undefined ? records[index]?.id : undefined;
        if (!targetId) {
            session.simulation = undefined;
            return null;
        }
        text = old.text;
        m = await understand(text, ctx);
    }
    const courseQuery = findMentionedCourse(ctx, text);
    const course = courseQuery ? resolveCourse(ctx, courseQuery) : undefined;
    const verbs = nlp(text).verbs();
    verbs.toInfinitive();
    const actionText = verbs.out('text');
    if (!course && /\b(?:cancel|remove|delete|drop|move|shift|reschedule)\b/i.test(actionText)) {
        const source = splitModificationClauses(text)?.source || text;
        const matches = targetId ? ctx.commitments.filter(c => c.id === targetId) : findMatchingCommitments(ctx, source, session);
        if (matches.length !== 1) {
            if (matches.length > 1)
                session.simulation = { text, ids: matches.map(c => c.id) };
            return say(matches.length ? `Which commitment should I simulate changing? ${matches.map((c, i) => `${i + 1}. ${c.title} (${c.start})`).join('; ')}. Nothing has been saved.` : 'Which existing commitment should I simulate changing? Nothing has been saved.');
        }
        const target = matches[0];
        if (/\b(?:cancel|remove|delete|drop)\b/i.test(actionText)) {
            edits.push({ kind: 'removeCommitment', id: target.id });
            detail = `Removing ${target.title} on ${target.start.slice(0, 10)}`;
        }
        else {
            const dest = splitModificationClauses(text)?.dest || text, dates = (await understand(dest, ctx)).dates;
            const range = extractTimeRange(dest), clock = range?.startTime || extractSingleTime(dest), date = dates.at(-1) || target.start.slice(0, 10);
            if (!dates.length && !clock)
                return say('Which day or time should I simulate moving it to? Nothing has been saved.');
            const start = localTimestamp(date, clock || target.start.slice(11, 16), ctx.profile.timezone), end = range ? localTimestamp(range.endNextDay ? addDays(date, 1) : date, range.endTime, ctx.profile.timezone) : addMinutesToLocal(start, durationMinutesBetween(target.start, target.end), ctx.profile.timezone);
            edits.push({ kind: 'editCommitment', id: target.id, title: target.title, start, end });
            detail = `Moving ${target.title} to ${start}–${end}`;
        }
    }
    session.simulation = undefined;
    const planning = planningIntent(ctx, text, m, structuredClone({ ...session, studyMove: undefined }));
    if (planning && 'question' in planning)
        return say(`${planning.question} Nothing has been saved.`);
    if (!course && !edits.length && !planning)
        return say('Which course or existing commitment should I simulate changing? Nothing has been saved.');
    const target = m.dates.at(-1), dates: string[] = [];
    if (course && target && target >= ctx.today)
        for (let date = ctx.today; date < target && dates.length < 366; date = addDays(date, 1))
            dates.push(date);
    const proposal = await services.simulateScheduleChanges({ reason: `Simulation: ${text}`.slice(0, 500), edits, intent: planning && 'intent' in planning ? planning.intent : course ? { excludeCourseDates: dates.map(date => ({ courseId: course.id, date })) } : undefined });
    const summary = describeProposal(ctx, proposal), card = buildProposalCard(summary);
    if (card?.kind === 'proposal')
        card.headline = 'Simulation only — nothing saved';
    return say(`Simulation only; nothing saved. ${detail || course && target && `Moving ${course.name} study to ${target} or later as capacity permits` || 'Current planning constraints'}: ${proposal.changes.length} session changes; ${proposal.unscheduledMinutes} minutes could not fit.`, { tool: 'simulateScheduleChanges', data: { proposal }, card });
}
