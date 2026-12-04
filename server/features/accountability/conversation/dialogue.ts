import type { ApplicationServices } from '../../../../shared/services';
import type { StudentContext } from '../../../../shared/types';
import { localParts } from '../../../../shared/calendarTime';
import { schemas } from '../../../core/validation';
import { ServiceError } from '../../../core/errors';
import { capabilities } from './capabilities';
import { createTools, describeProposal, resolveCourse, addDays } from './actions';
import { declaresCommitment, findDateToken, findMatchingCommitments, findMentionedCourse, extractTimeRange, extractSingleTime, splitModificationClauses, addMinutesToLocal, durationMinutesBetween, parseMinutesMention } from './entities';
import { localTimestamp, resolveDate, standaloneDate } from './resolution';
import { understand, recordMatches, type Meaning } from './language';
import { fillSlots } from './slots';
import { say, buildProposalCard, buildBriefingCard, formatReadReply, documentReply } from './responses';
import { runServiceAction, describeChange } from './serviceActions';
import { goalDialogue } from './goalDialogue';
import type { AssistantResponse, SessionState } from './state';
import { plannerRead, routeLocally } from './interpret';
import nlp from 'compromise';
import { planningIntent } from './planningIntent';
import { academicDialogue } from './academicDialogue';
const yes = (s: string) => /^(?:yes|yeah|yep|sure|ok(?:ay)?|go ahead|do it|save it|confirm|cancel it|remove it|move it|apply it)[.! ]*$/i.test(s.trim());
export const isUndoRequest=(text:string)=>/^(?:undo(?: that| last| that change)?|put it back(?: where it was)?|revert that|restore that)[.! ]*$/i.test(text);
function queryRange(text: string, m: Meaning, ctx: StudentContext): Record<string, unknown> {
    if (m.dates.length >= 2)
        return { start: m.dates[0], end: m.dates.at(-1) };
    if (/\bnext week\b/i.test(text)&&m.dates[0])
        return { start:m.dates[0],end:addDays(m.dates[0],6) };
    if (/\b(?:next|coming)\s+(?:few|couple|\d+)\s+days\b|\brest of\b/i.test(text))
        return { start: ctx.today, end: m.dates[0] || addDays(ctx.today, 6) };
    if (/\bweek\b/i.test(text))
        return { start: m.dates[0] || ctx.today };
    return m.dates[0] ? { start: m.dates[0], end: m.dates[0] } : {};
}
export async function completeTask(services: ApplicationServices, ctx: StudentContext, session: SessionState): Promise<AssistantResponse> {
    const task = session.task!, cap = capabilities[task.kind!];
    if(task.revision!==undefined&&task.revision!==ctx.revision){session.task=undefined;return say('The planner changed since that draft. Please describe the change again using the refreshed records.');}
    if (task.pendingHour)
        return say(`Did you mean ${task.pendingHour.hour} AM or PM?`);
    if (task.kind === 'profile' && !Object.keys(task.args.patch as object || {}).length) {
        task.waiting = 'preference';
        return say('Would you like to change your name, preferred session length, or time of day?');
    }
    if (task.waiting) {
        let options = '';
        if (['courseId', 'goalId'].includes(task.waiting))
            options = ctx.courses.map(c => `${c.name} (${c.code})`).join('; ');
        if (task.waiting === 'assessmentId')
            options = ctx.assessments.map(a => `${a.title} (${ctx.courses.find(c => c.id === a.courseId)?.name})`).join('; ');
        if (task.waiting === 'sessionId')
            options = ctx.sessions.filter(s => s.date <= ctx.today && s.status === 'planned').map(s => `${s.title} ${s.date} (${ctx.courses.find(c => c.id === s.courseId)?.name})`).join('; ');
        if (task.waiting === 'id')
            options = (task.kind === 'selectSemester' ? await services.listSemesters({}) : ctx.documents).map(r => 'label' in r ? r.label : r.title).join('; ');
        if (task.kind==='commitment' && task.args.date && task.waiting==='start')
            return say(`What start time should I use for ${task.args.title || 'the commitment'} on ${task.args.date}?`);
        return say(`${task.kind === 'commitment' && task.waiting === 'end' && task.args.startTime ? `Starting at ${task.args.startTime}. ` : ''}${task.kind === 'availability' && task.args.days ? `What time range for ${task.args.days}?` : cap.fields[task.waiting] || 'What value should I use?'}${options ? ` Options: ${options}.` : ''}`);
    }
    const parsed = schemas[cap.service].safeParse(task.args);
    if (!parsed.success) {
        const field = String(parsed.error.issues[0]?.path[0] || '');
        task.waiting = field;
        // Remove invalid values so a correction is validated afresh.
        delete task.args[field];
        return say(`I need a valid ${field}: ${parsed.error.issues[0]?.message}. ${cap.fields[field] || ''}`);
    }
    session.task = undefined;
    const args = parsed.data as Record<string, unknown>;
    const consequential = cap.consequential || task.kind === 'assessment' && !!args.id || task.kind === 'document' && !!args.base64 && !!args.id;
    if (consequential || session.reviewRequested) {
        const summary = `${cap.label}: ${describeChange(cap.service, args, ctx)}. Confirm to save this change.`;
        return say(summary, { status: 'needs_confirmation', tool: 'service_action', pendingAction: { tool: 'service_action', title: cap.label, summary, args: { service: cap.service, input: args } } });
    }
    try {
        return await runServiceAction(services, cap.service, args);
    }
    catch (error) {
        session.task = task;
        if (error instanceof ServiceError && error.code === 'INVALID_DATE' && task.kind === 'assessment') {
            delete task.args.dueDate;
            task.waiting = 'dueDate';
        }
        throw error;
    }
}
function commitmentChoices(records: StudentContext['commitments']) {
    const examples = records.slice(0, 3).map((r, i) => `${i + 1}. ${r.title} (${r.start})`).join(' · ');
    return records.length > 3 ? `${examples} and ${records.length - 3} more` : examples;
}

export async function requestCommitmentCancellation(services: ApplicationServices, ctx: StudentContext, session: SessionState, text: string, m: Meaning) {
    if (m.dates.length > 1) return say('Which single commitment and date should I cancel?');
    const people = m.people.filter(p => !/^mr\.? motion$/i.test(p));
    const matches = findMatchingCommitments(ctx, text, session, m.dates[0])
        .filter(c => people.every(p => c.title.toLowerCase().includes(p.toLowerCase())));
    if (matches.length === 1) return cancelCommitment(services, ctx, session, matches[0].id);
    if (!matches.length) return say('I could not identify that commitment. Which event and day do you mean?');
    session.selection = { ids: matches.map(c => c.id), operation: 'cancel', text, revision: ctx.revision, reviewRequested: session.reviewRequested };
    return say(`Which commitment? ${commitmentChoices(matches)}. You can choose by date, name, time, or the number shown.`);
}

export async function cancelCommitment(services: ApplicationServices, ctx: StudentContext, session: SessionState, id: string) {
    const current = await services.getStudentContext({});
    if (current.revision !== ctx.revision || current.semester.id !== ctx.semester.id || current.clock?.key !== ctx.clock?.key)
        return say('The planner changed since that request. Please name the commitment and date again.');
    const target = current.commitments.find(c => c.id === id);
    if (!target)
        return say('That commitment no longer exists. Nothing was changed.');
    const date = localParts(Date.parse(target.start), current.profile.timezone).date;
    if (date < current.today) return say('That commitment is in the past.');
    session.lastCommitmentId = id;
    if (session.selection?.reviewRequested) session.reviewRequested = true;
    session.selection = undefined;
    if (session.reviewRequested) {
        const summary = `Cancel "${target.title}" on ${target.start}?`;
        return say(summary, { status: 'needs_confirmation', tool: 'remove_commitment', pendingAction: { tool: 'remove_commitment', title: `Cancel ${target.title}`, summary, args: { commitmentId: id } } });
    }
    await services.removeCommitment({ id });
    const updated = await services.getStudentContext({}), proposal = updated.proposals.at(-1);
    const schedule = proposal && proposal.sourceRevision === updated.revision ? describeProposal(updated, proposal) : undefined;
    return say(`Cancelled "${target.title}" on ${date}. ${schedule?.message || ''} You can say undo.`, { tool: 'remove_commitment', mutated: true, ...(schedule ? { schedule, card: buildProposalCard(schedule) } : {}) });
}
export async function moveCommitment(services: ApplicationServices, ctx: StudentContext, session: SessionState, id: string, text: string, m: Meaning) {
    const target = ctx.commitments.find(c => c.id === id);
    if (!target)
        return say('That commitment no longer exists.');
    const destination = splitModificationClauses(text)?.dest || text, range = extractTimeRange(destination), clock = range?.startTime || extractSingleTime(destination);
    const parsed = await understand(destination, ctx), date = parsed.dates.at(-1) || target.start.slice(0, 10);
    if (!parsed.dates.length && !clock) {
        session.selection = undefined;
        session.pendingMove = { id, revision: ctx.revision, expires: Date.now() + 10 * 60000 };
        return say(`What day or time should "${target.title}" move to? I will retain its ${durationMinutesBetween(target.start, target.end)}-minute duration.`);
    }
    const start = localTimestamp(date, clock || target.start.slice(11, 16), ctx.profile.timezone);
    const end = range ? localTimestamp(range.endNextDay ? addDays(date, 1) : date, range.endTime, ctx.profile.timezone) : addMinutesToLocal(start, durationMinutesBetween(target.start, target.end), ctx.profile.timezone);
    session.lastCommitmentId = id;
    session.selection = undefined;
    session.pendingMove = undefined;
    const args = { id, title: target.title, start, end };
    if (session.reviewRequested) {
        const summary = `Move ${target.title} to ${start}–${end}. Confirm?`;
        return say(summary, { status: 'needs_confirmation', tool: 'service_action', pendingAction: { tool: 'service_action', title: 'Move commitment', summary, args: { service: 'editCommitment', input: args } } });
    }
    return runServiceAction(services, 'editCommitment', args);
}
export async function dialogue(services: ApplicationServices, text: string, ctx: StudentContext, session: SessionState, meaning?: Meaning): Promise<AssistantResponse | null> {
    const m = meaning || await understand(text, ctx), lower = text.toLowerCase();
    if (m.question && /\b(?:say|according to|(?:in|from) (?:the|my))\b/i.test(text)) {
        const owner = findMentionedCourse(ctx,text);
        const docs = ctx.documents.filter(doc => doc.title.length > 3 && lower.includes(doc.title.toLowerCase()) || owner && /\b(?:syllabus|outline|course document)\b/i.test(text) && ctx.courses.find(c=>c.id===doc.courseId)?.name===owner);
        if (docs.length === 1) return documentReply(ctx, await services.inspectDocument({id:docs[0].id, question:text}));
        if (docs.length > 1) return say('Which source should I read? ' + docs.map(doc => doc.title).join(', ') + '.');
    }
    const academic=await academicDialogue(services,text,ctx,session,m);if(academic)return academic;
    if (session.importReview && /\b(?:show|read|see)\b.+\b(?:extracted text|upload review|syllabus text|source text)\b/i.test(text))
        return say(`Extracted text from ${session.importReview.filename}. Unknown course and assessment details remain for you to enter.`, { tool: 'import_review', data: { preview: session.importReview } });
    if (/\bcopy\b.*\bmonday\b.*\bweekdays\b/i.test(text)) {
        const source = ctx.availability.filter(w => w.weekday === 1);
        if (!source.length)
            return say('There are no Monday study windows to copy. What hours should weekdays use?');
        return runServiceAction(services, 'updateAvailability', { availability: [...ctx.availability.filter(w => w.weekday > 5), ...[1, 2, 3, 4, 5].flatMap(weekday => source.map(w => ({ ...w, id: crypto.randomUUID(), weekday })))] });
    }
    if (/\b(?:delete|remove|drop)\b/i.test(text) && /\b(?:courses?|assessments?|semesters?)\b/i.test(text) && !/\b(?:documents?|files?)\b/i.test(text))
        return say('Deleting courses, assessments, or semesters is not supported. You can edit their details; study history stays preserved.');
    if (m.question && !session.goalDialogue && !session.selection) {
        if (/\b(?:semesters?|terms?)\b/i.test(text))
            return say((await services.listSemesters({})).map(s => `${s.label}: ${s.start}–${s.end}`).join('; '), { tool: 'listSemesters' });
        if (/\b(?:documents?|files?|syllabus|notes)\b/i.test(text))
            return say(ctx.documents.length ? ctx.documents.map(d => `${d.title}: /api/documents/${encodeURIComponent(d.id)}`).join('\n') : 'No course documents are saved.', { tool: 'documents', data: { documents: ctx.documents } });
        const toolName = plannerRead(text);
        if (!toolName) return null;
        const tool = createTools(services).find(t => t.name === toolName)!;
        const data = await tool.run(toolName === 'get_schedule' ? queryRange(text, m, ctx) : toolName === 'get_daily_briefing' ? {date:m.dates[0]} : {});
        if (toolName === 'get_schedule' && /\b(?:lecture|tutorial|lab|class)(?:es|s)?\b/i.test(text) && !/\b(?:calendar|agenda|schedule)\b/i.test(text)) {
            const course = ctx.courses.find(c=>c.name===findMentionedCourse(ctx,text));
            const kind = text.match(/\b(lecture|tutorial|lab)s?\b/i)?.[1].toLowerCase();
            const classes = (data.classes as {courseId:string;kind:string;title:string;date:string;time:string}[]).filter(a=>(!course||a.courseId===course.id)&&(!kind||a.kind===kind));
            const items = /\bnext\b/i.test(text) && !m.dates.length ? classes.slice(0,1) : classes;
            return say(items.length?items.map(a=>`${a.title} · ${a.date}, ${a.time}`).join('\n'):`No matching class from ${data.start} to ${data.end}.`, {tool:toolName,data:{...data,classes:items}});
        }
        return say(formatReadReply(toolName, data), { tool: toolName, data, ...(toolName === 'get_daily_briefing' ? { card: buildBriefingCard(ctx, String(data.today)) } : {}) });
    }
    if (isUndoRequest(text)) {
        const undo = session.undo;
        if (!undo || undo.expires < Date.now())
            return say('There is no recent reversible edit to undo.');
        await services.undoAcademicEdit({ semesterId: ctx.semester.id, before: undo.before, after: undo.after });
        session.undo = undefined;
        const latest = (await services.getStudentContext({})).proposals.at(-1), schedule = latest ? describeProposal(await services.getStudentContext({}), latest) : undefined;
        return say(`Undid the edit. Your study history is preserved. ${schedule?.message || ''}`, { tool: 'undo', mutated: true, ...(schedule ? { schedule, card: buildProposalCard(schedule) } : {}) });
    }
    if (/^(?:never ?mind|cancel|stop|forget it)[.! ]*$/i.test(text)) {
        session.task = undefined;
        session.selection = undefined;
        session.goalDialogue = undefined;
        session.checkIn = undefined;
        session.personalTime = undefined;
        session.pending = undefined;
        return say('Okay, I have stopped that request.');
    }
    if (/\b(?:resume|back to|continue (?:that|the))\b/i.test(text) && session.suspended?.length) {
        session.task = session.suspended.pop();
        return completeTask(services, ctx, session);
    }
    // A selection stays a question until the student commits to the chosen record.
    if (session.selection) {
        const sel = session.selection, records = sel.ids.map(id => ctx.commitments.find(c => c.id === id)).filter(c => !!c);
        if(sel.revision!==undefined&&sel.revision!==ctx.revision){sel.revision=ctx.revision;sel.index=undefined;sel.ids=records.map(r=>r.id);return say(`The planner changed since that question. Current choices: ${commitmentChoices(records)||'none of the original commitments remain'}. Which one do you mean now?`);}
        const date = sel.operation === 'cancel' && !m.question && !m.hypothetical && !m.uncertain && !m.negative && standaloneDate(text, ctx);
        if (date) {
            sel.index = undefined;
            const matches = records.filter(r => localParts(Date.parse(r.start), ctx.profile.timezone).date === date);
            if (!matches.length) return say(`None of those commitments is on ${date}. Which date do you mean?`);
            if (matches.length === 1) return cancelCommitment(services, ctx, session, matches[0].id);
            sel.ids = matches.map(r => r.id);
            return say(`I found several commitments on ${date}. Which one? ${commitmentChoices(matches)}.`);
        }
        const ordinal = lower.match(/\b(first|second|third|last|1|2|3)\b/)?.[1];
        let index = ordinal ? ({ first: 0, second: 1, third: 2, last: records.length - 1, '1': 0, '2': 1, '3': 2 }[ordinal]) : undefined;
        if (/\bother (?:one|meeting|event)\b/.test(lower)) {
            if (records.length === 2)
                index = sel.index === undefined ? 1 : 1 - sel.index;
            else
                return say(`Which other one? ${commitmentChoices(records)}`);
        }
        if (index === undefined) {
            const matches = recordMatches(text, records, r => [r.title, r.start.slice(11, 16)]);
            if (matches.length === 1)
                return sel.operation === 'edit' ? moveCommitment(services, ctx, session, matches[0].id, sel.text, m) : cancelCommitment(services, ctx, session, matches[0].id);
        }
        if (index !== undefined && records[index]) {
            sel.index = index;
            session.lastCommitmentId = records[index].id;
            return say(`I selected "${records[index].title}" on ${records[index].start}. ${sel.operation === 'edit' ? 'Move' : 'Cancel'} this commitment?`);
        }
        if (yes(text) && sel.index !== undefined && records[sel.index])
            return sel.operation === 'edit' ? moveCommitment(services, ctx, session, records[sel.index].id, sel.text, m) : cancelCommitment(services, ctx, session, records[sel.index].id);
    }
    const lookup = /\b(?:rename|move|change|reschedule|update)\b/i.test(text) ? splitModificationClauses(text)?.source || text.split(/\bto\b/i)[0] : text;
    const courseQuery = findMentionedCourse(ctx, lookup);
    let course = courseQuery ? (() => { try {
        return resolveCourse(ctx, courseQuery);
    }
    catch {
        return undefined;
    } })() : undefined;
    if (course)
        session.lastCourseId = course.id;
    if (session.undo && /\b(?:i meant|make that|actually)\b/i.test(text)) {
        const words = nlp(text);
        words.numbers().toNumber();
        const minutes = parseMinutesMention(words.text());
        if (minutes !== undefined) {
            const { before, after } = session.undo;
            if (before.profile.preferredSessionMinutes !== after.profile.preferredSessionMinutes && ctx.profile.preferredSessionMinutes === after.profile.preferredSessionMinutes)
                return runServiceAction(services, 'updateStudentProfile', { patch: { preferredSessionMinutes: minutes } });
            const changed = after.goals.filter(g => before.goals.find(b => b.id === g.id)?.weeklyMinutes !== g.weeklyMinutes);
            if (changed.length === 1 && ctx.goals.find(g => g.id === changed[0].id)?.weeklyMinutes === changed[0].weeklyMinutes)
                return runServiceAction(services, 'updateAcademicGoal', { goalId: changed[0].id, weeklyMinutes: minutes });
        }
    }
    if (session.undo && course && /\b(?:i meant|no,? i meant|actually)\b/i.test(text) && !session.task) {
        const { before, after } = session.undo;
        const grades = after.assessments.filter(a => before.assessments.find(b => b.id === a.id)?.gradePercent !== a.gradePercent && a.gradePercent !== null);
        if (grades.length === 1 && grades[0].courseId !== course.id) {
            const original = grades[0], candidates = ctx.assessments.filter(a => a.courseId === course.id && a.title.toLowerCase() === original.title.toLowerCase());
            if (candidates.length !== 1)
                return say(`I recorded ${original.gradePercent}% on ${ctx.courses.find(c => c.id === original.courseId)?.name} ${original.title}. I cannot identify one equivalent ${course.name} assessment. You can undo that edit, then name the correct assessment.`);
            await services.undoAcademicEdit({ semesterId: ctx.semester.id, before, after });
            const result = await runServiceAction(services, 'recordGrade', { assessmentId: candidates[0].id, gradePercent: original.gradePercent });
            result.reply = `Corrected the result to ${course.name} ${candidates[0].title}: ${original.gradePercent}%. Restored the previous grade on the original assessment. ${result.schedule?.message || ''}`;
            return result;
        }
    }
    if (session.pendingMove && (m.dates.length || extractTimeRange(text) || extractSingleTime(text))) {
        const pending = session.pendingMove;
        if (pending.revision !== ctx.revision || pending.expires < Date.now()) {
            session.pendingMove = undefined;
            return say('The planner changed since that question. Which commitment should move now?');
        }
        return moveCommitment(services, ctx, session, pending.id, text, m);
    }
    const documentEdit = /\b(?:documents?|files?|syllabus)\b/i.test(text) || /\bnotes\b/i.test(text) && !/\b(?:course|class)\b/i.test(text);
    const creation = declaresCommitment(text);
    const commitmentNoun = /\b(?:meeting|appointment|party|shift|seminar|dentist|doctor|practice)\b/i.test(nlp(text).nouns().out('text'));
    if (!creation && !documentEdit && (/\b(?:move|moved|reschedule|rescheduled|push|pushed|shifted)\b/i.test(text) || /^(?:(?:please|actually)[, ]+)?shift\b/i.test(text) || session.lastCommitmentId && /\b(?:actually|instead|make it)\b/i.test(text)) && (commitmentNoun || !/\b(?:study|studying|sessions?)\b/i.test(text) && !course)) {
        const source = splitModificationClauses(text)?.source || text;
        let matches = findMatchingCommitments(ctx, source, session);
        if (!matches.length && session.lastCommitmentId && /\b(?:it|that|actually|instead)\b/i.test(text))
            matches = ctx.commitments.filter(c => c.id === session.lastCommitmentId);
        if (matches.length === 1)
            return moveCommitment(services, ctx, session, matches[0].id, text, m);
        if (matches.length > 1) {
            session.selection = { operation: 'edit', text, revision:ctx.revision, ids: matches.map(c => c.id) };
            return say(`Which commitment should move? ${matches.map((c, i) => `${i + 1}. ${c.title} ${c.start}`).join('; ')}`);
        }
        if (commitmentNoun)
            return say('Which existing commitment should move? I could not identify it from that description.');
    }
    const assessmentEdit = /\b(?:midterm|quiz|exam|assignment|assessment|essay|project)\b/i.test(text) && !/\b(?:study|session|prep|review)\b/i.test(text);
    const planning = assessmentEdit || documentEdit ? null : planningIntent(ctx, text, m, session);
    if (planning) {
        if ('question' in planning)
            return say(planning.question);
        const result = await runServiceAction(services, 'previewScheduleChanges', planning);
        result.reply = `${planning.reason}. Deadlines and commitments stay fixed. ${result.schedule?.message || ''}`;
        return result;
    }
    const goalStep = await goalDialogue(services, text, ctx, session, m, course);
    if (goalStep)
        return goalStep;
    if (session.task) {
        // A self-contained new topic suspends a form, retaining every collected fact.
        const interruption = !/^["“]/.test(text.trim()) && (/\b(?:show|what|when|briefing|progress|calendar|switch|new course|cancel my)\b/i.test(text) || /^(?:add|create|change|update|rename|remove|delete|record)\b/i.test(text));
        if (interruption) {
            (session.suspended ||= []).push(session.task);
            session.suspended = session.suspended.slice(-3);
            session.task = undefined;
        }
        else {
            if (session.task.kind === 'selectSemester') {
                const matches = recordMatches(text, await services.listSemesters({}), s => [s.label, s.id]);
                if (matches.length === 1)
                    session.task.args.id = matches[0].id;
            }
            fillSlots(session.task, text, ctx, m, session);
            return completeTask(services, ctx, session);
        }
    }
    // Data-specific cancellation must have both an intention and a resolvable target.
    const cancel = /\b(?:cancel(?:led|ed)?|called off|remove|delete|drop|not going|no longer|not have .+ anymore|don't have .+ anymore|clear .+ visit)\b/i.test(text) || m.intent === 'cancel' && m.score >= 0.53 && m.margin >= 0.06 && !/^(?:when|why|what|did|has|is)\b/i.test(text) && !/\b(?:add|book|schedule|i have|i will|i'll|going to a|going to my)\b/i.test(text);
    if (cancel && !/\b(?:documents?|files?|syllabus|courses?|assessments?|semesters?|study|sessions?|availability|window|range)\b/i.test(text))
        return requestCommitmentCancellation(services, ctx, session, text, m);
    // Never let a semantic near-neighbor silently create a new record.
    let kind: string | undefined;
    if (!documentEdit && /\b(?:add|create|new|enrol|taking|edit|update|change)\b/i.test(text) && /\b(?:course|class)\b/i.test(text))
        kind = 'course';
    else if (!documentEdit && (/\b(?:assessments?|assignment|exam|quiz|essay|midterm|project)\b/i.test(text) || !!course && /\b(?:due|worth)\b/i.test(text)) && /\b(?:add|create|have|due|deadline|rename|worth|weight|move|reschedule|change|edit|update)\b/i.test(text) && !/\b(?:grade|scored|percent on|received|mark)\b/i.test(text))
        kind = 'assessment';
    else if (/\b(?:call me|my name is|name to|go by|be called|prefer|session length|study best)\b/i.test(text))
        kind = 'profile';
    else if (/\b(?:semesters?|terms?)\b/i.test(text) || /\b(?:switch|select|return to)\b/i.test(text) && m.intent === 'semester') {
        if (/\b(?:list|show|which|what)\b/i.test(text))
            return say((await services.listSemesters({})).map(s => `${s.label}: ${s.start}–${s.end}`).join('; '), { tool: 'listSemesters' });
        if (/\b(?:switch|select|use|return to)\b/i.test(text))
            kind = 'selectSemester';
        else if (/\b(?:create|add|new)\b/i.test(text))
            kind = 'semester';
        else if (/\b(?:edit|change|update|rename)\b/i.test(text))
            kind = 'editSemester';
    }
    if (!kind && /\b(?:documents?|syllabus|files?|notes)\b/i.test(text)) {
        if (/\b(?:list|show|find|open|download)\b/i.test(text))
            return say(ctx.documents.length ? ctx.documents.map(d => `${d.title} (${ctx.courses.find(c => c.id === d.courseId)?.name}): /api/documents/${encodeURIComponent(d.id)}`).join('\n') : 'No course documents are saved.', { tool: 'documents', data: { documents: ctx.documents } });
        if (/\b(?:delete|remove)\b/i.test(text))
            kind = 'removeDocument';
        else if (/\b(?:rename|replace|upload|attach|save|import|move|transfer|reassign)\b/i.test(text))
            kind = 'document';
    }
    if (!kind && course && /\b(?:set|change|update|rate|make)\b/i.test(text) && /\b(?:confidence|difficulty|color|course name|course code|current grade)\b/i.test(text))
        kind = 'course';
    if (!kind && /\b(?:generate|build|make)\b/i.test(text) && /\bplan\b/i.test(text))
        kind = 'generate';
    const legacyDate = creation && findDateToken(text);
    if (!kind && legacyDate && extractTimeRange(text) && resolveDate(ctx,legacyDate)===m.dates[0])
        return null;
    if (!kind && (creation || !extractTimeRange(text) && /\b(?:have|got|going to|attending)\b/i.test(text) && (/\b(?:party|meeting|appointment|shift|work|practice|event|dinner|lunch)\b/i.test(text) || m.dates.length > 0)))
        kind = 'commitment';
    if (!kind && /\b(?:can study|can't study|cannot study|available|unavailable|free|availability|study hours|range|window)\b/i.test(text) && /\b(?:weekends?|weekdays?|every day|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?)\b/i.test(text))
        kind = 'availability';
    if (!kind && /\b(?:got|scored|mark|score|grade|bombed|failed|came back|received|earned)\b/i.test(text) && (/\b(?:percent|midterm|quiz|exam|assignment|test)\b|%/i.test(text)) && !/\b(?:goal|target|aim|want)\b/i.test(text))
        kind = 'grade';
    if (!kind && course && /\b(?:result|grade|score|mark)\b/i.test(text) && !/\b(?:goal|target|aim|want)\b/i.test(text))
        kind = 'grade';
    if (!kind && m.actionAuthorized && m.intent === 'grade' && m.score >= 0.5) {
        kind = 'grade';
        session.reviewRequested = true;
    }
    if (!kind && /\b(?:target|aim|goal)\b/i.test(text) && /\b(?:set|change|reduce|raise|target|aim|want|like|goal)\b/i.test(text))
        kind = 'goal';
    // Low-score paraphrases can safely select a question, never a write.
    if (!kind && m.actionAuthorized && m.score >= 0.48 && m.margin >= 0.035 && ['course', 'assessment', 'semester', 'profile', 'document'].includes(m.intent)) {
        kind = m.intent;
        session.reviewRequested = true;
    }
    if (kind) {
        const cap = capabilities[kind];
        session.task = { service: cap.service, kind, args: {} };
        const a = session.task.args;
        if (kind === 'selectSemester') {
            const matches = recordMatches(text.split(/\bto\b/i).at(-1)!, await services.listSemesters({}), s => [s.label, s.id]);
            if (matches.length === 1)
                a.id = matches[0].id;
        }
        if (kind === 'course' && !/\b(?:new|add|create|taking)\b/i.test(text) && course)
            Object.assign(a, course);
        if (kind === 'editSemester')
            Object.assign(a, { label: ctx.semester.label, start: ctx.semester.start, end: ctx.semester.end });
        if (kind === 'assessment' && /\b(?:change|move|edit|rename|update)\b/i.test(text)) {
            const matches = recordMatches(lookup, ctx.assessments.filter(r => !course || r.courseId === course.id), r => [r.title]);
            if (matches.length === 1)
                Object.assign(a, matches[0]);
        }
        if (kind === 'document' || kind === 'removeDocument') {
            const matches = recordMatches(lookup, ctx.documents, d => [d.title, d.filename]);
            if (matches.length === 1)
                Object.assign(a, matches[0]);
            if (kind === 'document' && session.attachment) {
                Object.assign(a, { filename: session.attachment.filename, base64: session.attachment.base64 });
                session.attachment = undefined;
            }
        }
        fillSlots(session.task, text, ctx, m, session);
        if (kind === 'document' && a.id && !/\breplace\b/i.test(text))
            session.task.waiting = undefined;
        return completeTask(services, ctx, session);
    }
    if (m.actionAuthorized && m.intent === 'add' && m.score >= 0.48 && m.margin >= 0.04) {
        const legacy = routeLocally(ctx, text, session);
        if (legacy && !('conversational' in legacy))
            return null;
        session.personalTime = undefined;
        session.task = { service: 'addCommitment', kind: 'commitment', args: {} };
        fillSlots(session.task, text, ctx, m, session);
        return completeTask(services, ctx, session);
    }
    return null;
}
