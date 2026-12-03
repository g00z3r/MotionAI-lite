import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import type { ApplicationServices, ServiceName } from '../../../../shared/services';
import { ServiceError } from '../../../core/errors';
import { schemas } from '../../../core/validation';
import { ToolError } from './actions';
import { executeVoiceCommand } from './execute';
import { getSession, voiceCommandInput, rememberReceipt, type AssistantResponse, type VoiceCommandInput } from './state';
import { dialogue } from './dialogue';
import { runServiceAction } from './serviceActions';
import { say } from './responses';
import { understand } from './language';
import { simulate } from './simulation';
import { capabilities } from './capabilities';
import { academicDialogue, importSummary } from './academicDialogue';
import { interpretTurn, aiAction, type AITurn } from './intelligence';
import { aiStatus, checkInferenceCancellation } from '../../../ai/runtime';
import { converse, conversationalControl } from './conversation';
import { academicAnswer, needsAcademicFacts } from './academicAnswer';
import { resolveRemoval } from './removal';
import { plannerRead } from './interpret';
import { declaresCommitment } from './entities';
import { trace, turnInferenceCount, withTurnTrace } from '../../../ai/trace';
const queues = new Map<string, Promise<unknown>>();
const readTopics: Record<string,string> = {getSchedule:'get_schedule', getAcademicProgress:'get_progress', getDailyBriefing:'get_daily_briefing'};

function hasReadTopic(turn: AITurn, text: string) {
    const expected = readTopics[turn.service];
    if (!expected || expected === plannerRead(text)) return true;
    trace('override', {service:turn.service, reason:'No matching read topic'});
    return false;
}

export async function handleVoiceCommand(rawServices: ApplicationServices, rawInput: VoiceCommandInput): Promise<AssistantResponse> {
    return withTurnTrace(() => processTurn(rawServices, rawInput));
}

async function processTurn(rawServices: ApplicationServices, rawInput: VoiceCommandInput): Promise<AssistantResponse> {
    let input = voiceCommandInput.parse(rawInput);
    trace('input', 'text' in input ? {text:input.text, attachment:!!input.attachment} : {confirm:input.confirm});
    const key = input.sessionId || input.conversationId || 'default';
    if (!queues.has(key) && queues.size >= 100)
        throw new ServiceError('BUSY', 'Too many active conversations. Try again shortly.');
    const previous = queues.get(key) || Promise.resolve();
    const operation = previous.catch(() => undefined).then(async (): Promise<AssistantResponse> => {
        const ctx = await rawServices.getStudentContext({});
        const services = Object.fromEntries(Object.entries(rawServices).map(([name, fn]) => [name, (value: unknown) => {
                const noisy = ['getStudentContext', 'getConversation', 'saveConversation'].includes(name);
                try {
                    const parsed = schemas[name as ServiceName].parse(value);
                    if (!noisy) trace('service.invoke', {name, args:name === 'undoAcademicEdit' ? undefined : parsed});
                    return fn(parsed as never);
                } catch (error) {
                    trace('service.validation', {name, error});
                    throw error;
                }
            }])) as unknown as ApplicationServices;
        const session = getSession(key, ctx.semester.id);
        const saved = await services.getConversation({ id: key });
        for (const field of Object.keys(session)) delete (session as unknown as Record<string, unknown>)[field];
        if (saved && saved.semesterId === ctx.semester.id && saved.clockKey === ctx.clock?.key) {
            Object.assign(session, saved);
        } else {
            Object.assign(session, { semesterId: ctx.semester.id, clockKey: ctx.clock?.key, messages: [],
                ...(saved?.semesterId === ctx.semester.id ? {receipts: saved.receipts} : {}) });
        }
        session.touched = Date.now();
        if (input.semesterId && input.semesterId !== ctx.semester.id)
            throw new ServiceError('SEMESTER_CHANGED', 'Refresh the active semester.');
        const requestId = 'text' in input ? input.requestId : undefined;
        const requestHash = requestId && 'text' in input ? createHash('sha256').update(JSON.stringify({ text: input.text, attachment: input.attachment || null })).digest('hex') : undefined;
        const receipt = requestId ? session.receipts?.find(r => r.id === requestId) : undefined;
        if (receipt) {
            if (receipt.hash !== requestHash)
                throw new ServiceError('CONFLICT', 'That request ID was already used for different input.');
            trace('receipt', {tool:receipt.response.tool, reply:receipt.response.reply});
            return receipt.response;
        }
        if (requestId) {
            rememberReceipt(session, requestId, requestHash, say('This request started earlier and may have saved changes before it was interrupted. I have not run it again. Review the planner before sending a new request.', { data: { interrupted: true } }));
            await services.saveConversation({ id: key, state: session as unknown as Record<string, unknown> });
        }
        let confirmed = false;
        let text = 'text' in input ? input.text : '';
        let aiTurn: AITurn | undefined, inferenceFailure: string | undefined;
        const originalText = text;
        const combined = /;|\band then\b|\b(?:and|but)\s+(?:I\b|my\b|add\b|set\b|record\b|show\b|change\b|cancel\b|update\b|create\b|move\b|open\b)/i.test(text);
        const originalMeaning = 'text' in input ? await understand(text, ctx, false) : undefined;
        const control = originalMeaning && !combined && 'text' in input && !input.attachment
            ? conversationalControl(text) || resolveRemoval(text, ctx, originalMeaning, session) : null;
        const explicitPlannerRead = originalMeaning?.question && (
            !!plannerRead(text) && /\b(?:my|today|tomorrow|yesterday|next|this week)\b/i.test(text) ||
            /\b(?:syllabus|outline|rubric)\b/i.test(text) && /\b(?:say|according to)\b/i.test(text));
        const localRoute = !combined && (explicitPlannerRead || originalMeaning?.actionAuthorized && declaresCommitment(text));
        trace('context', {revision:ctx.revision, recent:session.messages.slice(-4), draft:session.task?.kind, selection:session.selection, pending:session.pending?.action.tool});
        if ('text' in input && !input.attachment && !control && !localRoute) {
            try {
                const guard = originalMeaning!;
                aiTurn = await interpretTurn(text, ctx, session, guard);
                trace('interpretation', {turn:aiTurn, guard});
                if (guard.negative) aiTurn.mode = 'deny';
                if (guard.uncertain) aiTurn.mode = 'uncertain';
                if (guard.hypothetical) aiTurn.mode = 'hypothetical';
                if (guard.question && ['request','problem'].includes(aiTurn.mode)) aiTurn.mode='read';
                if(guard.dissatisfied&&!guard.uncertain)aiTurn.mode='problem';
                text = aiTurn.utterance;
                const activeQuestion = session.pending || session.reviewedProposal || session.selection || session.goalDialogue || session.academicSuggestion || session.checkIn;
                if (aiTurn.followup === 'affirm' && activeQuestion && aiTurn.mode === 'request') text = 'yes';
                if (aiTurn.followup === 'reject' || aiTurn.followup === 'abandon') text = 'never mind';
                if (aiTurn.followup === 'other') text = 'the other one';
                if (aiTurn.followup === 'undo' && aiTurn.mode==='request') text = 'undo';
                if (aiTurn.followup === 'resume' && aiTurn.mode==='request') text = 'resume';
            } catch (error) { inferenceFailure = error instanceof Error ? error.message : 'Inference failed'; trace('fallback', {reason:inferenceFailure}); }
        }
        if (control) {
            trace('control', {reply:control.reply, pending:control.pendingAction?.args});
            session.selection = undefined;
        }
        session.reviewRequested = /^review before saving:\s*/i.test(text);
        text = text.replace(/^review before saving:\s*/i, '');
        let pausedCheckIn = false;
        if (session.checkIn && (/^(?:resume|continue|back to)\b/i.test(text) || /^i'm done studying for today[.! ]*$/i.test(text))) {
            if (session.task) {
                (session.suspended ||= []).push(session.task);
                session.task = undefined;
            }
            session.checkInPaused = false;
            text = 'resume check-in';
        }
        else if (session.checkIn && !session.checkInPaused && (/\b(?:show|what|when|briefing|progress|calendar)\b/i.test(text) || /^(?:add|create|update|change|rename|switch)\b.*\b(?:course|assessment|semester|document|goal|profile)\b/i.test(text))) {
            session.checkInPaused = true;
            pausedCheckIn = true;
        }
        const abandoned = text.match(/^(?:(?:actually|okay)[, ]+)?(?:never ?mind|scratch that|forget it|don't do that|do not do that|actually don't(?=[.! ]*$))[.! ,]*(.*)$/i);
        if (abandoned) {
            session.aiTask = undefined;
            session.aiSuspended = undefined;
            session.task = undefined;
            session.selection = undefined;
            session.pending = undefined;
            session.personalTime = undefined;
            session.checkIn = undefined;
            session.simulation = undefined;
            session.agenda = undefined;
            session.goalDialogue = undefined;
            session.suspended = undefined;
            session.studyMove = undefined;
            session.pendingMove = undefined;
            session.classCancellation = undefined;
            session.reviewedProposal = undefined;
            text = abandoned[1] || 'cancel';
        }
        if (session.pending && /^no[.! ]*$/i.test(text))
            text = 'cancel';
        if ('confirm' in input) {
            const pending = session.pending;
            // The proposal card is itself a server-issued, revision-bound review.
            const confirmation = input.confirm;
            const proposal = ctx.proposals.find(p => p.id === confirmation.args.proposalId);
            const proposalApproval = input.confirm.tool === 'approve_schedule_change' && proposal;
            if (!proposalApproval && (!pending || pending.expires < Date.now() || pending.revision !== ctx.revision || !isDeepStrictEqual(input.confirm, { tool: pending.action.tool, args: pending.action.args }))) {
                throw new ServiceError('STALE_ACTION', 'This action expired or changed. Describe the request again before confirming.');
            }
            session.pending = undefined;
            confirmed = true;
        }
        else {
            // Short approvals refer only to the server-held reviewed action.
            if (session.pending && /^(?:yes|yeah|yep|confirm|go ahead|do it|save it|okay|sure)[.! ]*$/i.test(text)) {
                if (session.pending.expires < Date.now() || session.pending.revision !== ctx.revision)
                    throw new ServiceError('STALE_ACTION', 'The reviewed action is stale. Describe it again.');
                input = { sessionId: key, confirm: { tool: session.pending.action.tool, args: session.pending.action.args } };
                session.pending = undefined;
                confirmed = true;
            }
            else if (!session.pending && session.reviewedProposal && /^(?:yes|yeah|yep|go ahead|do it|okay|sure)[.! ]*$/i.test(text)) {
                const offered = session.reviewedProposal;
                session.reviewedProposal = undefined;
                if (offered.expires < Date.now())
                    throw new ServiceError('STALE_ACTION', 'That proposal review expired. Ask for a fresh plan.');
                input = { sessionId: key, confirm: { tool: 'approve_schedule_change', args: { proposalId: offered.id } } };
                confirmed = true;
            }
            else {
                session.reviewedProposal = undefined;
                const pending = session.pending;
                if (pending && pending.revision === ctx.revision && pending.expires > Date.now() && pending.action.tool === 'service_action' && /^(?:actually|no[, ]|i meant|instead)/i.test(text)) {
                    const entry = Object.entries(capabilities).find(([, c]) => c.service === pending.action.args.service);
                    if (entry) {
                        session.task = { kind: entry[0], service: entry[1].service, args: structuredClone(pending.action.args.input as Record<string, unknown>) };
                        session.reviewRequested = true;
                    }
                }
                session.pending = undefined;
            }
        }
        const completedSteps: Array<{
            text: string;
            tool?: string;
            mutated: boolean;
            reply: string;
        }> = [];
        try {
            checkInferenceCancellation();
            let result: AssistantResponse;
            if (confirmed && 'confirm' in input && input.confirm.tool === 'service_action') {
                result = await runServiceAction(services, String(input.confirm.args.service), input.confirm.args.input as Record<string, unknown>);
            }
            else if (confirmed)
                result = await executeVoiceCommand(services, input);
            else {
                const meaning = aiTurn && text === originalText ? originalMeaning! : await understand(text, ctx);
                if (aiTurn) {
                    meaning.source = aiTurn.source==='control'?'dialogue-control':'local-llm';
                    meaning.negative = aiTurn.mode === 'deny';
                    meaning.uncertain = aiTurn.mode === 'uncertain';
                    meaning.hypothetical = aiTurn.mode === 'hypothetical';
                    meaning.dissatisfied = aiTurn.mode === 'problem';
                    meaning.question = aiTurn.mode === 'read';
                    meaning.actionAuthorized = aiTurn.mode === 'request';
                }
                const compound = aiTurn ? aiTurn.clauses.length > 1 : /;|\b(?:and then|(?:and|but)\s+(?:I\b|my\b|add|set|record|show|change|cancel|update|create|move))\b/i.test(text);
                const activeLegacyDialogue = session.simulation || session.academicCreate || session.academicSuggestion || session.academicEdit || session.syllabusReview || session.task || session.selection || session.goalDialogue || session.personalTime || session.checkIn && !session.checkInPaused || session.studyMove || session.pendingMove || session.awaitingBehindCourse || session.awaitingFinishMinutes;
                let intelligentResult = control;
                if (aiTurn?.service === 'conversation' && !compound) {
                    try { intelligentResult = await converse(originalText, ctx, session); }
                    catch (error) { inferenceFailure = error instanceof Error ? error.message : 'Conversation unavailable'; intelligentResult = say('Local conversation is unavailable right now. You can still use the planner controls or try again shortly.'); }
                }
                if (!intelligentResult && aiTurn?.mode === 'read' && !activeLegacyDialogue && needsAcademicFacts(aiTurn.service,originalText,ctx)) {
                    try { intelligentResult = await academicAnswer(services, originalText, ctx); } catch (error) { inferenceFailure = error instanceof Error ? error.message : 'Explanation unavailable'; }
                }
                const supportedRead = !aiTurn || hasReadTopic(aiTurn, originalText);
                if (!intelligentResult && aiTurn && supportedRead && !activeLegacyDialogue && !compound && !aiTurn.clauses.length && !['undo', 'abandon', 'reject'].includes(aiTurn.followup)) {
                    try { intelligentResult = await aiAction(services, originalText, aiTurn, ctx, session); }
                    catch (error) {
                        inferenceFailure = error instanceof Error ? error.message : 'Action interpretation failed';
                        // Never replay a service through another route after it may
                        // have saved an effect. The outer handler reports partials.
                        if ((await services.getStudentContext({})).revision !== ctx.revision) throw error;
                    }
                }
                if (intelligentResult) result = intelligentResult;
                else if ((meaning.negative || meaning.uncertain) && !compound) {
                    if (meaning.negative) {
                        session.aiTask = undefined;
                        session.goalDialogue = undefined;
                        session.selection = undefined;
                        session.task = undefined;
                        session.pendingMove = undefined;
                        session.studyMove = undefined;
                        session.personalTime = undefined;
                        if (/\b(?:save|log|check.?in)\b/i.test(text))
                            session.checkIn = undefined;
                    }
                    result = session.syllabusReview&&/don.t add.*readings|exclude.*readings/i.test(text)?(await academicDialogue(services,text,ctx,session,meaning))!:say(meaning.negative ? 'Understood. I have not changed anything.' : 'That sounds uncertain. I have not saved anything. Tell me when the details are definite.');
                }
                else if (meaning.hypothetical && !compound || session.simulation) {
                    result = await simulate(services, text, ctx, session, meaning) || await dialogue(services, text, ctx, session, meaning) || await executeVoiceCommand(services, { text, sessionId: key });
                }
                else {
                    if ('text' in input && input.attachment) {
                        session.attachment = input.attachment;
                        if (/\.pdf$/i.test(input.attachment.filename) && /\b(?:syllabus|review|read|analy[sz]e|extract|import|understand)\b/i.test(text)) {
                            const preview = await services.importSyllabus({ filename: input.attachment.filename, pdfBase64: input.attachment.base64 });
                            session.importReview = { text: preview.text, filename: input.attachment.filename };
                            session.syllabusReview={preview,source:input.attachment};
                            session.task = undefined;
                            session.attachment = undefined;
                            result = importSummary(session);
                        }
                        else {
                            if (session.task?.kind === 'document') {
                                Object.assign(session.task.args, input.attachment);
                                session.attachment = undefined;
                            }
                            result = (await dialogue(services, text, ctx, session, meaning)) || say('Which document should I save this attachment to?');
                        }
                    }
                    else {
                        const parts = /^(?:continue|next)[.! ]*$/i.test(text) && session.agenda?.length ? session.agenda.splice(0) : session.checkIn && !session.checkInPaused ? [text] : aiTurn ? (aiTurn.clauses.length ? aiTurn.clauses : [text]) : text.split(/\s*(?:;|\band then\b|\b(?:and|but)\s+(?=(?:add|set|record|show|change|cancel|update|create|move|I\b|my\b)\b))\s*/i).filter(Boolean);
                        const replies: string[] = [];
                        let mutated = false;
                        result = say('');
                        for (let i = 0; i < Math.min(parts.length, 5); i++) {
                            const part = parts[i], current = await services.getStudentContext({});
                            const partMeaning = parts.length === 1 ? meaning : await understand(part, current);
                            const activeDialogue = session.academicCreate || session.academicSuggestion || session.academicEdit || session.syllabusReview || session.task || session.selection || session.goalDialogue || session.personalTime || session.checkIn && !session.checkInPaused || session.studyMove || session.pendingMove || session.awaitingBehindCourse || session.awaitingFinishMinutes || /^(?:undo\b|resume\b|continue\b|back to\b)/i.test(part);
                            const effectWord = /\b(?:cancel|delete|remove|move|save|record|apply|add)\b/i.test(part);
                            const unlicensed = !partMeaning.actionAuthorized && !partMeaning.dissatisfied && !partMeaning.question && effectWord;
                            const activeLegacy = !session.task && (session.checkIn && !session.checkInPaused || session.personalTime || session.awaitingFinishMinutes || session.awaitingBehindCourse) && !/\b(?:what|show|briefing|progress|calendar)\b/i.test(part);
                            let directPart = parts.length > 1 ? conversationalControl(part) || resolveRemoval(part, current, partMeaning, session) : null;
                            if (!directPart && aiTurn && parts.length > 1 && !activeDialogue) {
                                try {
                                    const interpreted = await interpretTurn(part, current, session);
                                    partMeaning.negative ||= interpreted.mode === 'deny'; partMeaning.uncertain ||= interpreted.mode === 'uncertain'; partMeaning.hypothetical ||= interpreted.mode === 'hypothetical';
                                    if (partMeaning.negative) interpreted.mode='deny';
                                    else if (partMeaning.uncertain) interpreted.mode='uncertain';
                                    else if (partMeaning.hypothetical) interpreted.mode='hypothetical';
                                    if (hasReadTopic(interpreted, part))
                                        directPart = interpreted.service === 'conversation' ? await converse(part,current,session) : await aiAction(services, part, interpreted, current, session);
                                } catch(error) { if ((await services.getStudentContext({})).revision !== current.revision) throw error; }
                            }
                            result = directPart || (partMeaning.negative || partMeaning.uncertain ? say(`I left that part unchanged${partMeaning.uncertain ? ' because its details are uncertain' : ''}.`) : partMeaning.hypothetical ? (await simulate(services, part, current, session, partMeaning))! : unlicensed ? say('Are you asking me to change the planner, or discussing a possibility? I have not saved anything.') :
                                ((!session.reviewRequested || session.task) && !activeLegacy ? await dialogue(services, part, current, session, partMeaning) : null) || await executeVoiceCommand(services, { sessionId: key, text: part }));
                            if (result.pendingAction && !session.reviewRequested && ['add_commitment', 'edit_commitment', 'remove_commitment', 'record_grade', 'update_goal', 'set_availability', 'replan_schedule', 'approve_schedule_change'].includes(result.pendingAction.tool))
                                result = await executeVoiceCommand(services, { sessionId: key, confirm: { tool: result.pendingAction.tool, args: result.pendingAction.args } });
                            const updated = await services.getStudentContext({});
                            const removed = current.commitments.filter(c => !updated.commitments.some(a => a.id === c.id));
                            if (removed.length === 1)
                                session.lastVacatedSlot = { start: removed[0].start, end: removed[0].end };
                            replies.push(result.reply);
                            mutated ||= result.mutated;
                            trace('step', {text:part, tool:result.tool, before:current.revision, after:updated.revision, mutated:result.mutated});
                            completedSteps.push({ text: part, tool: result.tool, mutated: result.mutated, reply: result.reply });
                            if (result.pendingAction || session.task || session.selection || session.personalTime || session.checkIn || session.studyMove || session.pendingMove) {
                                session.agenda = parts.slice(i + 1);
                                if (session.agenda.length)
                                    replies.push(`${session.agenda.length} request(s) remain. After finishing this, say continue.`);
                                break;
                            }
                        }
                        result = { ...result, reply: replies.join('\n\n'), mutated };
                        if (parts.length > 1)
                            result.data = { ...result.data, steps: completedSteps };
                    }
                    // Compatibility actions use the same direct-action policy. A request to
                    // review first retains the old review flow; reporting history stays reviewed.
                    if (result.pendingAction && !session.reviewRequested && ['add_commitment', 'edit_commitment', 'remove_commitment', 'record_grade', 'update_goal', 'set_availability', 'replan_schedule', 'approve_schedule_change'].includes(result.pendingAction.tool)) {
                        result = await executeVoiceCommand(services, { sessionId: key, confirm: { tool: result.pendingAction.tool, args: result.pendingAction.args } });
                    }
                }
                result.data = { ...result.data, understanding: { ...meaning, decision: result.pendingAction ? 'confirm' : meaning.hypothetical ? 'simulate' : result.mutated ? 'execute' : session.goalDialogue ? 'suggest' : session.task || session.selection || session.pendingMove || session.studyMove ? 'clarify' : 'read', tone: meaning.dissatisfied ? 'concerned' : 'neutral' } };
            }
            const calls = turnInferenceCount();
            result.data = { ...result.data, intelligence: { used: calls > 0, calls, model: calls ? aiStatus.model : undefined, interpretedService: aiTurn?.service, disposition: aiTurn?.mode, fallback: !!inferenceFailure, detail: inferenceFailure } };
            if (result.pendingAction)
                session.pending = { action: structuredClone(result.pendingAction), revision: (await services.getStudentContext({})).revision, expires: Date.now() + 10 * 60000 };
            if (result.schedule?.needsApproval)
                session.reviewedProposal = { id: result.schedule.proposalId, revision: (await services.getStudentContext({})).revision, expires: Date.now() + 10 * 60000 };
            const after = await services.getStudentContext({});
            if (pausedCheckIn)
                result.reply += ' Your check-in is paused. Say resume check-in when you are ready.';
            if (after.semester.id !== ctx.semester.id) {
                for (const field of Object.keys(session))
                    delete (session as unknown as Record<string, unknown>)[field];
                Object.assign(session, { semesterId: after.semester.id, clockKey: after.clock?.key, messages: [] });
            }
            if (result.mutated && result.tool !== 'undo' && after.semester.id === ctx.semester.id && !['log_study', 'submit_check_in', 'evening_check_in', 'logStudySession', 'approve_schedule_change', 'applyScheduleChanges', 'confirmSyllabus'].includes(result.tool || '') && ['profile', 'courses', 'assessments', 'goals', 'availability', 'commitments', 'documents', 'academicActivities', 'academicExceptions'].some(k => JSON.stringify(ctx[k as keyof typeof ctx]) !== JSON.stringify(after[k as keyof typeof after]))) {
                session.undo = { before: ctx, after, expires: Date.now() + 10 * 60000 };
                if (!result.reply.includes('undo'))
                    result.reply += ' You can say undo.';
            }
            else if (result.mutated)
                session.undo = undefined;
            const touchedCommitments = after.commitments.filter(c => JSON.stringify(c) !== JSON.stringify(ctx.commitments.find(b => b.id === c.id)));
            if (touchedCommitments.length === 1)
                session.lastCommitmentId = touchedCommitments[0].id;
            const touchedCourses = after.courses.filter(c => JSON.stringify(c) !== JSON.stringify(ctx.courses.find(b => b.id === c.id)));
            if (touchedCourses.length === 1)
                session.lastCourseId = touchedCourses[0].id;
            const touchedGoals = after.goals.filter(g => JSON.stringify(g) !== JSON.stringify(ctx.goals.find(b => b.id === g.id)));
            if (touchedGoals.length === 1)
                session.lastGoalId = touchedGoals[0].id;
            if ('text' in rawInput)
                session.messages.push({ role: 'user', content: originalText });
            session.messages.push({ role: 'assistant', content: result.reply });
            session.messages = session.messages.slice(-20);
            if (requestId)
                rememberReceipt(session, requestId, requestHash, result);
            await services.saveConversation({ id: key, state: session as unknown as Record<string, unknown> });
            trace('result', {tool:result.tool, before:ctx.revision, after:after.revision, mutated:result.mutated, reply:result.reply});
            return result;
        }
        catch (e) {
            trace('turn.error', e);
            const current = await services.getStudentContext({});
            if (current.revision !== ctx.revision) {
                const partial = say(`${completedSteps.filter(s => s.mutated).map(s => s.reply).join('\n')}\nSome changes were saved, but the request did not finish: ${e instanceof Error ? e.message : 'Action failed'}. Review the current planner before retrying the remaining work.`, { mutated: true, data: { partial: true, steps: completedSteps } });
                if (requestId)
                    rememberReceipt(session, requestId, requestHash, partial);
                await services.saveConversation({ id: key, state: session as unknown as Record<string, unknown> });
                return partial;
            }
            await services.saveConversation({ id: key, state: session as unknown as Record<string, unknown> });
            if ((e instanceof ToolError || e instanceof ServiceError) && ['AMBIGUOUS', 'NOT_FOUND', 'INVALID_DATE', 'INVALID_INPUT', 'UNDO_CONFLICT', 'HISTORY_PROTECTED'].includes(e.code))
                return { status: 'done', mode: 'local', mutated: (await services.getStudentContext({})).revision !== ctx.revision, reply: e.message };
            throw e;
        }
    });
    queues.set(key, operation);
    try {
        return await operation;
    }
    finally {
        if (queues.get(key) === operation)
            queues.delete(key);
    }
}
