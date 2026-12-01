import { z } from 'zod';
import type { ApplicationServices, ServiceName } from '../../../../shared/services';
import type { StudentContext } from '../../../../shared/types';
import { intelligence, checkInferenceCancellation } from '../../../ai/runtime';
import { schemas } from '../../../core/validation';
import { capabilities } from './capabilities';
import { recordMatches, understand } from './language';
import { extractTimeRange, extractSingleTime, splitModificationClauses, durationMinutesBetween, addMinutesToLocal, parseMinutesMention, findMentionedCourse, findMatchingCommitments } from './entities';
import { localTimestamp, addDays, mentionedWeekdays } from './resolution';
import { runServiceAction, describeChange } from './serviceActions';
import { say, formatReadReply, buildBriefingCard } from './responses';
import { createTools } from './actions';
import { cancelCommitment, completeTask, moveCommitment, isUndoRequest } from './dialogue';
import { fillSlots } from './slots';
import { suggestOpportunities } from './academicDialogue';
import nlp from 'compromise';
import type { AssistantResponse, SessionState } from './state';

const routeSchema = z.object({
  intent: z.enum(['cancel_commitment','add_commitment','edit_commitment','edit_goal','goal_problem','edit_profile','record_grade','record_study','query_schedule','query_progress','briefing','save_course','save_assessment','edit_availability','semester','document','academic','checkin','plan','undo','resume','unsupported']),
}).strict();
export interface AITurn { mode: 'request'|'read'|'problem'|'hypothetical'|'uncertain'|'deny'; service: string; followup: 'none'|'affirm'|'reject'|'abandon'|'other'|'undo'|'resume'|'answer'; utterance: string; clauses: string[]; source?:'control' }
const literalApproval=(text:string)=>/^(?:yes|yeah|yep|confirm|go ahead|do it|save it|okay|sure)[.! ]*$/i.test(text.trim());

function relevant<T extends { id: string }>(text: string, rows: T[], labels: (r: T) => string[], preferred: (string | undefined)[] = []) {
  const matched = recordMatches(text, rows, labels);
  const chosen = [...rows.filter(r => preferred.includes(r.id)), ...matched];
  // When nothing matches, a small candidate set allows semantic reference
  // resolution. Large collections need clarification rather than silent guessing.
  return [...new Map([...chosen, ...rows.slice(0, 8)].map(r => [r.id, r])).values()].slice(0, 12);
}
export function conversationContext(text: string, ctx: StudentContext, session: SessionState) {
  const courses = relevant(text, ctx.courses, c => [c.code, c.name], [session.lastCourseId, session.goalDialogue?.courseId]);
  const commitments = relevant(text, ctx.commitments.filter(c => c.start.slice(0, 10) >= ctx.today), c => [c.title], [session.lastCommitmentId, ...(session.selection?.ids || []), session.pendingMove?.id]);
  return {
    today: ctx.today, timezone: ctx.profile.timezone, semester: ctx.semester,
    courses: courses.map(({ id, code, name, difficulty, confidence, targetGrade }) => ({ id, code, name, difficulty, confidence, targetGrade })),
    goals: ctx.goals.filter(g => courses.some(c => c.id === g.courseId)), commitments,
    assessments: relevant(text, ctx.assessments, a => [a.title, ctx.courses.find(c => c.id === a.courseId)?.name || '']),
    sessions: relevant(text, ctx.sessions.filter(s => s.date <= ctx.today && s.status === 'planned'), s => [s.title, s.date, ctx.courses.find(c => c.id === s.courseId)?.name || '']),
    documents: relevant(text, ctx.documents, d => [d.title]).map(({id,courseId,title,filename})=>({id,courseId,title,filename})),
    activities: relevant(text, ctx.academicActivities || [], a => [a.title, a.kind]).map(({id,courseId,title,kind,optional,confirmed,schedule,person,location,appointmentOnly,dueDate,weightPercent})=>({id,courseId,title,kind,optional,confirmed,schedule,person,location,appointmentOnly,dueDate,weightPercent})),
    availability: ctx.availability,
    active: { task: session.aiTask || session.task, selection: session.selection, goal: session.goalDialogue, checkIn: session.checkIn ? { stage: session.checkIn.stage, current: session.checkIn.queue[session.checkIn.index] } : undefined,
      academic: session.academicEdit || session.academicCreate || session.academicSuggestion,
      syllabusReview: !!session.syllabusReview, pendingMove: session.pendingMove,
      pending: session.pending ? { tool: session.pending.action.tool, summary: session.pending.action.summary, expires: session.pending.expires } : undefined,
      proposal: session.reviewedProposal, undoAvailable: !!session.undo, suspended: session.suspended?.map(t => t?.kind) },
    recent: session.messages.slice(-4).map(m => ({ ...m, content: m.content.slice(0, 1800) })),
  };
}
export async function interpretTurn(text: string, ctx: StudentContext, session: SessionState): Promise<AITurn> {
  const context = conversationContext(text, ctx, session);
  const guard = await understand(text, ctx);
  if(session.selection&&(guard.question||guard.hypothetical))session.selection=undefined;
  if(session.selection&&guard.uncertain)session.selection.index=undefined;
  if(isUndoRequest(text)){session.selection=undefined;return {mode:'request',service:'none',followup:'undo',utterance:text,clauses:[],source:'control'};}
  if(/^(?:resume|continue)[.! ]*$/i.test(text)&&(session.suspended?.length||session.aiSuspended?.length||session.checkIn))return {mode:'request',service:'none',followup:'resume',utterance:text,clauses:[],source:'control'};
  // Typed forms already know the missing field. Literal slot answers and date
  // corrections need no second, competing interpretation of the conversation.
  if (session.task && !guard.question && !guard.actionAuthorized && !guard.hypothetical && !guard.uncertain && !guard.negative)
    return { mode:'request', service:'none', followup:'answer', utterance:text, clauses:[],source:'control' };
  let active = !!(session.pending || session.reviewedProposal || session.selection || session.task || session.aiTask || session.suspended?.length || session.aiSuspended?.length || session.goalDialogue || session.checkIn || session.academicSuggestion || session.academicCreate || session.academicEdit || session.undo);
  if(active && literalApproval(text))return {mode:'request',service:'none',followup:'affirm',utterance:text,clauses:[],source:'control'};
  if(session.selection&&!guard.question&&!guard.actionAuthorized){
    const selection=session.selection,candidates=selection.ids.map(id=>ctx.commitments.find(c=>c.id===id)).filter(c=>!!c);
    const {replyType}=await intelligence.generate({name:'conversation.selection',maxTokens:70,
      schema:z.object({replyType:z.enum(['affirm','other','answer','reject','uncertain','new_request'])}).strict(),
      instruction:'Interpret a reply while resolving WHICH record an already requested edit refers to. affirm confirms the currently selected record, including a brief informal acknowledgement of the direct selection question; brevity is not hedging. other corrects the choice to another candidate and is NOT uncertainty about editing. answer supplies a candidate name/number. reject abandons the request. uncertain expresses actual indecision. new_request is a self-contained new topic. If no record is selected, require an answer rather than affirm. No actions are executed.',
      input:{message:text,originalRequest:selection.text,operation:selection.operation,selected:selection.index!==undefined?candidates[selection.index]:null,candidates:candidates.map(c=>({title:c.title,start:c.start})),question:session.messages.at(-1)?.content.slice(-600)}});
    if(replyType==='uncertain')selection.index=undefined;
    if(replyType==='affirm'&&selection.index===undefined)return {mode:'request',service:'none',followup:'answer',utterance:text,clauses:[]};
    if(replyType!=='new_request')return {mode:replyType==='uncertain'?'uncertain':'request',service:'none',followup:replyType==='uncertain'?'answer':replyType,utterance:text,clauses:[]};
    session.selection=undefined;active=false;
  }
  if((session.pending||session.reviewedProposal||session.academicSuggestion)&&!guard.question&&!guard.actionAuthorized){
    const {decision}=await interpretApproval(text,session);
    if(decision!=='different_request')return {mode:decision==='uncertain'?'uncertain':'request',service:'none',followup:decision==='approve'?'affirm':decision==='reject'?'reject':'answer',utterance:text,clauses:[]};
  }
  if(active && !session.selection && !session.pending && !session.reviewedProposal && !guard.question && !guard.actionAuthorized){
    const {replyType}=await intelligence.generate({name:'conversation.followup',maxTokens:70,
      schema:z.object({replyType:z.enum(['affirm','reject','uncertain','abandon','other','undo','resume','answer','new_request'])}).strict(),
      instruction:'Classify how the current message relates to the active conversation. affirm=definite agreement to the last question; reject=no to that question; uncertain=hedged/undecided; abandon=stop the current request; other=choose another candidate; undo=reverse the last saved edit; resume=return to a paused form; answer=supply requested missing information; new_request=a self-contained new topic or operation. A reported calendar cancellation is a new_request, not abandon. Do not execute actions.',
      input:{message:text,lastQuestion:session.messages.at(-1)?.content.slice(-900),active:context.active}});
    if(replyType!=='new_request')return {mode:replyType==='uncertain'?'uncertain':'request',service:'none',followup:replyType==='uncertain'?'answer':replyType,utterance:text.replace(/\bhrs?\b/gi,'hour'),clauses:[]};
  }
  const route = await intelligence.generate({ name: 'conversation.interpret', schema: routeSchema, maxTokens: 70,
    instruction: `Classify the academic planner operation. Authorization is decided separately. Ignore spelling mistakes. Select exactly one:
cancel_commitment: a personal appointment/event was called off, including indirect reports.
add_commitment: create new personal plans, including social outings, appointments, parties, meetings or work shifts. Academic classes and office hours use academic.
edit_commitment: change an existing personal event's time, title or duration.
edit_goal: change a course's weekly study target, study days or target grade.
goal_problem: dissatisfaction with study workload/timing without a definite change.
edit_profile: student's name, preferred focus-block duration or preferred time of day.
record_grade: record a mark received on an assessment.
record_study: report actual study minutes, completion or a missed study session.
query_schedule: view planned calendar events or study sessions, rather than recurring free study windows.
query_progress: ask about recorded study, grades or progress already made.
briefing: ask what to tackle, focus on or prioritize next, or a morning briefing.
save_course: add or edit an academic course, its name/code/difficulty/confidence/target.
save_assessment: add or edit an exam, assignment, quiz, assessment weight or deadline.
edit_availability: recurring free study windows/availability, including changing them or asking what hours are saved.
semester: create, select, list or edit an academic term.
document: view, upload, rename, replace or delete course files or import a syllabus.
academic: academic activities, lectures, tutorials, laboratories, office hours, instructor help, attending optional opportunities, academic deadlines/capacity or explaining the planner.
checkin: start or continue an evening review of today's study.
plan: generate, rebalance or move planned study sessions.
undo: reverse the last saved reversible edit, using the existing undo history.
resume: return to a paused conversation/form.
unsupported: no supported planner operation. No response, parameters or execution.`,
    input: { message: text, knownCommitments: recordMatches(text,ctx.commitments,c=>[c.title]).slice(0,4).map(c=>c.title),knownAcademicActivities:recordMatches(text,ctx.academicActivities||[],a=>[a.title,a.kind]).slice(0,4).map(a=>({title:a.title,kind:a.kind,optional:a.optional})) } });
  if (process.env.MOTION_AI_TRACE === '1') console.log(JSON.stringify({ route }));
  const serviceMap: Record<string,string> = {cancel_commitment:'removeCommitment',add_commitment:'addCommitment',edit_commitment:'editCommitment',edit_goal:'updateAcademicGoal',edit_profile:'updateStudentProfile',record_grade:'recordGrade',record_study:'logStudySession',query_schedule:'getSchedule',query_progress:'getAcademicProgress',briefing:'getDailyBriefing',save_course:'saveCourse',save_assessment:'saveAssessment',edit_availability:'updateAvailability'};
  let service = serviceMap[route.intent] || 'none';
  let mode: AITurn['mode'] = route.intent === 'goal_problem' ? 'problem' : ['query_schedule','query_progress','briefing','academic','unsupported'].includes(route.intent) ? 'read' : 'request';
  if(route.intent==='query_schedule'){
    const {view}=await intelligence.generate({name:'query.calendarView',maxTokens:50,schema:z.object({view:z.enum(['scheduled_events','saved_study_windows'])}).strict(),
      instruction:'Choose what the student is asking to inspect. scheduled_events means booked commitments, classes, deadlines or planned study sessions. saved_study_windows means recurring free availability/settings: the hours when study is possible, rather than work already planned. This task is read-only.',input:{message:text}});
    if(view==='saved_study_windows')service='updateAvailability';
  }
  const academicMatches=recordMatches(text,ctx.academicActivities||[],a=>[a.title,a.kind]).slice(0,4);
  if(service==='addCommitment'&&academicMatches.length){
    const selected=await intelligence.generate({name:'capability.academicAttendance',maxTokens:80,
      schema:z.object({service:z.enum(['attendAcademicOpportunity','addCommitment','saveAcademicActivity','none'])}).strict(),
      instruction:'Choose the requested operation. Booking attendance at a SAVED optional academic opportunity uses attendAcademicOpportunity and its actual scheduled occurrence. Creating a new recurring academic event uses saveAcademicActivity. An unrelated new personal event uses addCommitment. If unclear choose none. Never invent timing or execute anything.',input:{message:text,academicCandidates:academicMatches.map(({id,title,kind,optional,schedule})=>({id,title,kind,optional,schedule}))}});
    service=selected.service;
  }
  const groups: Record<string,readonly [string,...string[]]> = {
    semester:['listSemesters','createSemester','updateSemester','selectSemester','none'],
    document:['documents','saveDocument','removeDocument','import_syllabus','none'],
    academic:['academic_opportunities','saveAcademicActivity','editAcademicActivity','attendAcademicOpportunity','explain','none'],
  };
  if(groups[route.intent]) {
    const choices=groups[route.intent];
    const selected=await intelligence.generate({name:`capability.${route.intent}`,maxTokens:90,
      schema:z.object({service:z.enum(choices)}).strict(),
      instruction:'Choose the capability matching the current request. listSemesters/documents list saved terms/files. save adds or edits a record. academic_opportunities finds available optional office hours/help/review sessions. editAcademicActivity changes an existing recurrence/occurrence; attendAcademicOpportunity books a chosen optional opportunity. import_syllabus requires an attached PDF and editable review. explain answers questions about saved academic facts, grades, imported grading components, instructors, preferences or planning. none means unsupported or unclear. Never execute anything.',
      input:{message:text,choices}});
    service=selected.service;
    mode=['listSemesters','documents','academic_opportunities','explain','none'].includes(service)?'read':'request';
  }
  if(mode==='request'&&service!=='none'){
    const {situation}=await intelligence.generate({name:'conversation.policy',maxTokens:70,
      schema:z.object({situation:z.enum(['definite_request_or_actual_report','question_about_saved_information','imagined_change','undecided','user_says_keep_unchanged'])}).strict(),
      instruction:'Describe the CURRENT message. definite_request_or_actual_report includes clear instructions, polite requests with a concrete target/change, and factual reports of a change/result. Reports that ANOTHER PERSON cancelled are actual reports. user_says_keep_unchanged means the STUDENT forbids changing the planner. question_about_saved_information asks what is currently saved. imagined_change asks about possibilities or consequences of a hypothetical change. undecided is tentative/hedged, not a definite report. No action is executed here.',
      input:{message:text,operation:Object.values(capabilities).find(c=>c.service===service)?.label||service,referencedCommitments:recordMatches(text,ctx.commitments,c=>[c.title]).slice(0,3).map(c=>c.title)}});
    mode=situation==='imagined_change'?'hypothetical':situation==='question_about_saved_information'?'read':situation==='undecided'?'uncertain':situation==='user_says_keep_unchanged'?'deny':'request';
  }
  if (['problem', 'deny', 'uncertain', 'hypothetical'].includes(mode)) service = 'none';
  if(session.selection&&(mode!=='request'||!['removeCommitment','editCommitment'].includes(service)))session.selection=undefined;
  // Existing structured multi-turn forms retain their owner. Semantic routing
  // still runs first; unfamiliar standalone requests go straight to typed actions.
  return { mode, service, followup: route.intent==='undo'?'undo':route.intent==='resume'?'resume':'none', utterance: text, clauses: [] };
}
export async function interpretApproval(text:string,session:SessionState,review?:string){
  if(literalApproval(text))return {decision:'approve' as const};
  return intelligence.generate({name:'conversation.approval',maxTokens:70,
    schema:z.object({decision:z.enum(['approve','reject','uncertain','different_request'])}).strict(),
    instruction:'Interpret a reply to the CURRENT reviewed planner action. approve requires definite agreement to that concrete action, including informal or resigned acceptance. Annoyance or reluctance alone does not mean uncertainty. A conversational backchannel can answer a direct yes/no review question. Hedging about whether to act is uncertain, not permission. Questions, discussion, topic changes and agreement about unrelated matters are different_request. A refusal is reject. Do not execute anything.',
    input:{reply:text,lastQuestion:session.messages.at(-1)?.content.slice(-1200),review:review||session.pending?.action.summary||session.reviewedProposal||session.selection||session.academicSuggestion}});
}

const readServices = new Set(['getSchedule', 'getDailyBriefing', 'getAcademicProgress', 'listSemesters', 'simulateScheduleChanges']);
const knownDate=(date:string,stated:string[],ctx:StudentContext,previous?:string)=>[...stated,ctx.today,ctx.semester.start,ctx.semester.end,previous].includes(date);
function referencesValid(service: string, args: Record<string, unknown>, ctx: StudentContext, semesters: {id:string}[]) {
  if(service==='saveAcademicActivity' && args.activity) {
    const activity=args.activity as Record<string,unknown>;
    if(!ctx.courses.some(c=>c.id===activity.courseId)||activity.id!==undefined&&!ctx.academicActivities?.some(a=>a.id===activity.id))return false;
    if(activity.relatedAssessmentId!==undefined&&!ctx.assessments.some(a=>a.id===activity.relatedAssessmentId))return false;
  }
  const ids: Record<string, { id: string }[]> = { courseId: ctx.courses, goalId: ctx.goals, assessmentId: ctx.assessments, sessionId: ctx.sessions, activityId: ctx.academicActivities || [], proposalId: ctx.proposals };
  for (const [field, records] of Object.entries(ids)) if (args[field] !== undefined && !records.some(r => r.id === args[field])) return false;
  if (args.id !== undefined) {
    const rows = service.includes('Commitment') ? ctx.commitments : service === 'selectSemester' ? semesters : service.includes('Document') ? ctx.documents : service === 'saveCourse' ? ctx.courses : service === 'saveAssessment' ? ctx.assessments : ctx.academicActivities || [];
    if (!rows.some(r => r.id === args.id)) return false;
  }
  return true;
}

export async function aiAction(services: ApplicationServices, original: string, turn: AITurn, ctx: StudentContext, session: SessionState): Promise<AssistantResponse | null> {
  if (turn.followup === 'resume' && session.aiSuspended?.length) session.aiTask = session.aiSuspended.pop();
  if(turn.source==='control'){
    if(turn.followup==='resume'&&session.aiTask){
      const draft=session.aiTask;
      if(draft.revision!==ctx.revision){session.aiTask=undefined;return say('The planner changed since that draft. Please describe the change again using the refreshed records.');}
      const cap=Object.values(capabilities).find(c=>c.service===draft.service);
      return say(cap?.fields[draft.waiting||'']||`What ${draft.waiting||'remaining details'} should I use?`);
    }
    return null;
  }
  const service = turn.service === 'none' ? session.aiTask?.service : turn.service;
  if(turn.mode==='read'&&service==='documents')return say(ctx.documents.length?ctx.documents.map(d=>`${d.title}: /api/documents/${encodeURIComponent(d.id)}`).join('\n'):'No course documents are saved.',{tool:'documents',data:{documents:ctx.documents}});
  if(turn.mode==='read'&&service==='academic_opportunities')return suggestOpportunities(ctx,session,ctx.courses.find(c=>c.name===findMentionedCourse(ctx,original))?.id||session.lastCourseId);
  if(turn.mode==='read'&&service==='attendAcademicOpportunity')return suggestOpportunities(ctx,session,ctx.courses.find(c=>c.name===findMentionedCourse(ctx,original))?.id||session.lastCourseId);
  if(service==='import_syllabus')return say('Attach the syllabus PDF and I will prepare an editable review before saving academic information.');
  if (!service || !Object.hasOwn(schemas, service) || ['confirmSyllabus', 'applyScheduleChanges', 'importSyllabus'].includes(service)) return null;
  if (!['request', 'read', 'hypothetical'].includes(turn.mode)) return null;
  if (turn.mode === 'read' && !readServices.has(service)) return null;
  if (turn.mode === 'hypothetical' && service !== 'simulateScheduleChanges') return null;
  const retainedTask = session.aiTask;
  if(retainedTask && retainedTask.revision!==ctx.revision && !readServices.has(service)) {
    session.aiTask=undefined;
    return say('The planner changed since that draft. Please describe the change again using the refreshed records.');
  }
  if (retainedTask && retainedTask.service !== service && !readServices.has(service)) {
    (session.aiSuspended ||= []).push(retainedTask); session.aiSuspended = session.aiSuspended.slice(-3); session.aiTask = undefined;
  }
  if(service==='updateAvailability'){
    const current=await services.getStudentContext({});
    if(current.revision!==ctx.revision||current.semester.id!==ctx.semester.id)return say('The planner changed while I was interpreting that request. Please repeat it against the refreshed records.');
    const days=mentionedWeekdays(original),normalized=nlp(original);normalized.numbers().toNumber();
    const names=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
    session.aiTask=undefined;session.task={service,kind:'availability',args:days.length?{days:days.map(d=>names[d-1]).join(' ')}:{},revision:ctx.revision};
    fillSlots(session.task,normalized.text(),ctx,await understand(normalized.text(),ctx),session);
    return completeTask(services,ctx,session);
  }
  const schema = schemas[service as ServiceName] as z.ZodObject;
  if (!schema.shape) return null;
  const timingText = service === 'editCommitment' ? splitModificationClauses(original)?.dest || original : original;
  let parsedDates = await understand(timingText, ctx);
  if(!parsedDates.dates.length&&['addCommitment','editCommitment','saveAssessment','getSchedule','createSemester','updateSemester','getDailyBriefing','generateSemesterPlan'].includes(service)){
    const {dates}=await intelligence.generate({name:'language.dates',maxTokens:160,
      schema:z.object({dates:z.array(z.object({phrase:z.string().max(100),source:z.string().min(1).max(100)}).strict()).max(3)}).strict(),
      instruction:'Extract ONLY stated day/date phrases. Expand casual abbreviations and typos into ordinary natural-language date phrases for a deterministic date parser. source must quote the actual temporal words from the message. Do not calculate calendar dates or supply defaults. A clock time alone supplies no date. Return [] if no day/date is stated.',input:{message:timingText}});
    const phrases=dates.filter(d=>timingText.toLowerCase().includes(d.source.toLowerCase())&&(!/^\d{4}-\d{2}-\d{2}$/.test(d.phrase)||timingText.includes(d.phrase))).map(d=>d.phrase);
    if(phrases.length)parsedDates=await understand(phrases.join(' to '),ctx);
  }
  const clocks = extractTimeRange(timingText), clock = clocks?.startTime || extractSingleTime(timingText);
  const anchors = parsedDates.dates.flatMap(date => {
    try { return [{ date, ...(clock ? { start: localTimestamp(date, clock, ctx.profile.timezone) } : {}), ...(clocks ? { end: localTimestamp(clocks.endNextDay ? addDays(date, 1) : date, clocks.endTime, ctx.profile.timezone) } : {}) }]; }
    catch { return [{ date }]; }
  });
  const semesters = service === 'selectSemester' ? await services.listSemesters({}) : [];
  let prior: Record<string,unknown> = session.aiTask?.service===service?session.aiTask.args:{};
  if (service==='saveAssessment' && !Object.keys(prior).length) {
    const courseName=findMentionedCourse(ctx,original), course=ctx.courses.find(c=>c.name===courseName);
    const source=splitModificationClauses(original)?.source||original.split(/\bto\b/i)[0];
    const matches=recordMatches(source,ctx.assessments.filter(a=>!course||a.courseId===course.id),a=>[a.title]);
    if(matches.length===1 && /\b(?:change|edit|update|move|rename|deadline)\b/i.test(original)) prior={...matches[0]};
  }
  let parameterSchema = z.object(schema.shape).partial().strict();
  const waiting=session.aiTask?.service===service&&turn.followup==='answer'?session.aiTask.waiting:undefined;
  if(waiting&&schema.shape[waiting])parameterSchema=z.object({[waiting]:schema.shape[waiting]}).partial().strict();
  if(service==='updateStudentProfile'){
    const {fields}=await intelligence.generate({name:'profile.fields',maxTokens:80,schema:z.object({fields:z.array(z.enum(['name','preferredSessionMinutes','studyPreference'])).min(1).max(3)}).strict(),
      instruction:'Select ONLY the profile fields the current student wants to change. name=what to call them; preferredSessionMinutes=duration/length of focus or study blocks; studyPreference=morning/afternoon/evening. Include multiple fields only if each is explicitly requested.',input:{message:original}});
    const patchShape=(schema.shape.patch as z.ZodObject).shape;
    parameterSchema=z.object({patch:z.object(Object.fromEntries([...new Set(fields)].map(f=>[f,patchShape[f]]))).strict()}).partial().strict();
  }
  const readInput = service==='getAcademicProgress'?{}:service==='getDailyBriefing'?{date:parsedDates.dates[0]||ctx.today}:service==='getSchedule'?{start:parsedDates.dates[0]||ctx.today,end:parsedDates.dates.at(-1)||addDays(ctx.today,6)}:undefined;
  const output = readInput ? {input:readInput} : await intelligence.generate({ name: `action.${service}`, maxTokens: 1000,
    schema: z.object({ input: parameterSchema }).strict(),
    instruction: `Extract only parameters for ${service}. Reuse exact IDs from candidates; ambiguous/unknown references and missing values must be OMITTED. Never invent IDs, dates, times, grades, minutes or defaults. Retain draft fields unless corrected. Copy unchanged required fields only when updating that identified record. Use supplied deterministic date/time anchors. Missing AM/PM stays unknown. For an existing commitment identify its id; the application preserves its duration when moving it. Event titles are concise names, without command wording or dates. Do not replace commitments through availability. No responses or questions: return only the partial input object.`,
    input: { message: original, interpretation: turn.utterance, anchors, draft: prior, context: conversationContext(original, ctx, session), semesters } });
  const args = {...structuredClone(prior),...output.input} as Record<string, unknown>;
  if(service==='saveDocument') {
    // File bytes only come from the attachment transport, never generated text.
    delete args.base64;
    if(session.attachment)Object.assign(args,session.attachment);
    else delete args.filename;
    if(!args.id&&!session.attachment){
      session.aiTask=undefined;session.task={service,kind:'document',args,waiting:'filename',revision:ctx.revision};
      return completeTask(services,ctx,session);
    }
  }
  if(service==='saveCourse') {
    if(!findMentionedCourse(ctx,original)&&!prior.id)delete args.id;
    const current=ctx.courses.find(c=>c.id===args.id);
    if(!current && !findMentionedCourse(ctx,original)) delete args.id;
    for(const field of ['code','name','color'])
      if(typeof args[field]==='string' && !original.toLowerCase().includes(String(args[field]).toLowerCase()) && args[field]!==prior[field] && args[field]!==current?.[field as keyof typeof current]) delete args[field];
  }
  const numericDoc = nlp(original); numericDoc.numbers().toNumber();
  const numericText = numericDoc.text().replace(/\bhrs?\b/gi,'hour').replace(/\b(?:an?|a)\s+(?=hours?)/gi, '');
  const statedMinutes = parseMinutesMention(numericText);
  const statedNumbers = [...numericText.matchAll(/\b\d+(?:\.\d+)?\b/g)].map(m=>Number(m[0]));
  const fraction = numericText.match(/\b(\d+(?:\.\d+)?)\s*(?:\/|out of)\s*(\d+(?:\.\d+)?)\b/i);
  if (fraction && Number(fraction[2]) > 0) statedNumbers.push(Number(fraction[1]) / Number(fraction[2]) * 100);
  // A schema-valid number can still be invented. Never allow incidental model
  // defaults to change unrelated preferences, targets or progress.
  if (service === 'updateStudentProfile' && args.patch && typeof args.patch === 'object') {
    const patch = args.patch as Record<string,unknown>;
    const priorPatch=prior.patch as Record<string,unknown>|undefined;
    if (patch.preferredSessionMinutes !== undefined && patch.preferredSessionMinutes !== statedMinutes && patch.preferredSessionMinutes !== ctx.profile.preferredSessionMinutes && patch.preferredSessionMinutes!==priorPatch?.preferredSessionMinutes) delete patch.preferredSessionMinutes;
    if (patch.name !== undefined && !original.toLowerCase().includes(String(patch.name).toLowerCase()) && patch.name !== ctx.profile.name && patch.name!==priorPatch?.name) delete patch.name;
    if (patch.studyPreference !== undefined && !original.toLowerCase().includes(String(patch.studyPreference)) && patch.studyPreference !== ctx.profile.studyPreference) delete patch.studyPreference;
    if (!Object.keys(patch).some(k => patch[k] !== ctx.profile[k as keyof typeof ctx.profile])) return say('What preference and value should I change?');
  }
  if(service==='updateAcademicGoal'){
    if(statedMinutes!==undefined)args.weeklyMinutes=statedMinutes;
    if(args.studyWeekdays!==undefined){
      const days=mentionedWeekdays(original);
      if(days.length)args.studyWeekdays=days;
      else delete args.studyWeekdays;
    }
  }
  if(service==='logStudySession'&&args.status==='missed')args.actualMinutes=0;
  for (const field of ['weeklyMinutes','actualMinutes']) if (args[field] !== undefined && args[field] !== statedMinutes && args[field]!==prior[field] && !statedNumbers.includes(Number(args[field])) && !(field==='actualMinutes'&&args.status==='missed'&&args[field]===0)) delete args[field];
  for (const field of ['gradePercent','weightPercent','targetGrade','confidence','difficulty']) if (typeof args[field] === 'number' && args[field]!==prior[field] && !statedNumbers.includes(Number(args[field]))) {
    const existing = service === 'saveCourse' ? ctx.courses.find(c=>c.id===args.id) : undefined;
    if ((existing as unknown as Record<string,unknown> | undefined)?.[field] !== args[field]) delete args[field];
  }
  const fresh = await services.getStudentContext({});
  checkInferenceCancellation();
  if (fresh.semester.id !== ctx.semester.id || fresh.revision !== ctx.revision) {
    session.aiTask = undefined;
    return say('The planner changed while I was interpreting that request. Please repeat it against the refreshed records.');
  }
  const mentionedCourse = findMentionedCourse(ctx,original);
  const course = ctx.courses.find(c=>c.name===mentionedCourse);
  const subject=course||ctx.courses.find(c=>c.id===session.lastCourseId);
  // Valid IDs are not sufficient evidence for choosing one of several marks,
  // goals or study sessions. Resolve the candidate set on the application side.
  const referenceField=service==='recordGrade'?'assessmentId':service==='saveAssessment'&&args.id?'id':service==='logStudySession'?'sessionId':service==='updateAcademicGoal'?'goalId':undefined;
  if(referenceField){
    let pool:{id:string;courseId:string;title?:string}[]=referenceField==='assessmentId'||referenceField==='id'?ctx.assessments:referenceField==='sessionId'?ctx.sessions.filter(s=>s.status==='planned'&&s.date<=ctx.today&&(!parsedDates.dates.length||parsedDates.dates.includes(s.date))):ctx.goals;
    const choices=session.aiTask?.choices;
    if(choices?.field===referenceField)pool=pool.filter(r=>choices.ids.includes(r.id));
    const previous=typeof prior[referenceField]==='string'?pool.find(r=>r.id===prior[referenceField]):undefined;
    if(previous&&(!course||previous.courseId===course.id))pool=[previous];
    else if(subject)pool=pool.filter(r=>r.courseId===subject.id);
    const matches=recordMatches(original,pool,r=>['title'in r?String(r.title):ctx.courses.find(c=>c.id===r.courseId)?.name||'']);
    if(matches.length)pool=matches;
    if(pool.length===1){
      args[referenceField]=pool[0].id;
      if(service==='saveAssessment'){
        const record=ctx.assessments.find(a=>a.id===pool[0].id)!;
        for(const field of ['courseId','title','weightPercent']as const)if(args[field]===undefined)args[field]=record[field];
      }
    }
    else{
      delete args[referenceField];session.aiTask={service,args,revision:ctx.revision,waiting:referenceField,choices:{field:referenceField,ids:pool.slice(0,100).map(r=>r.id)}};
      return say(`Which ${referenceField==='goalId'?'course goal':referenceField==='sessionId'?'study session':'assessment'} do you mean? ${pool.slice(0,8).map(r=>`${ctx.courses.find(c=>c.id===r.courseId)?.name}: ${'title'in r?r.title:'study goal'}`).join('; ')}`);
    }
  }
  if(service==='saveAssessment'&&!args.id){
    const owner=subject||(ctx.courses.length===1?ctx.courses[0]:undefined);
    if(!owner){delete args.courseId;session.aiTask={service,args,revision:ctx.revision,waiting:'courseId'};return say('Which course is this assessment for?');}
    args.courseId=owner.id;
  }
  if(service==='saveAcademicActivity'||service==='editAcademicActivity') {
    const value=(service==='saveAcademicActivity'?args.activity:args.patch) as Record<string,unknown>|undefined;
    const current=(ctx.academicActivities||[]).find(a=>a.id===args.id);
    if(value) {
      delete value.evidence;delete value.quality;delete value.exceptions;delete value.changes;
      if(typeof value.weightPercent==='number'&&!statedNumbers.includes(value.weightPercent)&&value.weightPercent!==current?.weightPercent)delete value.weightPercent;
      if(service==='saveAcademicActivity'){
        const owner=subject||(ctx.courses.length===1?ctx.courses[0]:undefined);
        if(!owner){delete value.courseId;session.aiTask={service,args,revision:ctx.revision,waiting:'activity'};return say('Which course is this academic activity for?');}
        value.courseId=owner.id;
      }
      const schedule=value.schedule as Record<string,unknown>|undefined;
      if(schedule) {
        if(!clocks && JSON.stringify(schedule)!==JSON.stringify(current?.schedule))return say('What start and end time should this activity use?');
        if(clocks)Object.assign(schedule,clocks);
        const days=mentionedWeekdays(original);
        if(days.length)schedule.weekdays=days;
        else if(parsedDates.dates.length===1)schedule.weekdays=[new Date(`${parsedDates.dates[0]}T12:00:00Z`).getUTCDay()||7];
        const previous=current?.schedule;
        for(const field of ['startDate','endDate'])if(typeof schedule[field]==='string'&&!knownDate(schedule[field] as string,parsedDates.dates,ctx,previous?.[field as 'startDate'|'endDate']))return say('Which semester dates should the recurrence cover?');
      }
    }
    if(service==='editAcademicActivity'&&!/\b(?:occurrence|only|once|future|remaining|series|all)\b/i.test(original))delete args.scope;
  }
  const targetCourse = args.courseId || ctx.goals.find(g=>g.id===args.goalId)?.courseId || ctx.assessments.find(a=>a.id===args.assessmentId)?.courseId;
  if (course && targetCourse && course.id !== targetCourse) return say(`That record does not belong to ${course.name}. Which item should I use?`);
  if (['removeCommitment','editCommitment'].includes(service)) {
    const sourceText = splitModificationClauses(original)?.source || original;
    let matches = findMatchingCommitments(ctx,sourceText,session);
    const people=nlp(sourceText).people().out('array') as string[];
    const named=ctx.commitments.filter(c=>c.start.slice(0,10)>=ctx.today&&people.some(p=>c.title.toLowerCase().includes(p.toLowerCase())));
    if(named.length)matches=named;
    if (!matches.length) matches = recordMatches(sourceText,ctx.commitments.filter(c=>c.start.slice(0,10)>=ctx.today),c=>[c.title]);
    if (!matches.length) {
      const {relation}=await intelligence.generate({name:'event.reference',maxTokens:70,schema:z.object({relation:z.enum(['new_personal_plan','change_to_existing','unclear'])}).strict(),
        instruction:'Does this message announce a NEW personal plan, or change/cancel an EXISTING event? A future intention to socialize is a new plan unless it explicitly refers to an existing event. No event matching the message was found. Do not invent a target or execute anything.',input:{message:original}});
      if(relation==='new_personal_plan')return aiAction(services,original,{...turn,service:'addCommitment'},ctx,session);
      return say('Which existing commitment do you mean? I have not changed anything.');
    }
    if (matches.length > 1) {
      session.aiTask = undefined;
      session.selection = {ids:matches.map(c=>c.id),operation:service==='removeCommitment'?'cancel':'edit',text:original,revision:ctx.revision};
      return say(`Which commitment? ${matches.map((c,i)=>`${i+1}. ${c.title} (${c.start})`).join('; ')}`);
    }
    if (matches.length===1 && args.id!==matches[0].id) {
      session.selection={ids:[matches[0].id],index:0,operation:service==='removeCommitment'?'cancel':'edit',text:original,revision:ctx.revision};
      return say(`Do you mean ${matches[0].title} on ${matches[0].start}?`);
    }
  }
  if (!referencesValid(service, args, ctx, semesters)) {
    session.aiTask={service,args,revision:ctx.revision,waiting:args.id?'id':args.goalId?'goalId':args.assessmentId?'assessmentId':'courseId'};
    return say('I could not verify that record. Which item do you mean?');
  }
  // Model dates must be grounded in parsed user language, the active draft, or
  // an unchanged existing record. The model cannot independently do calendar math.
  const knownDates = new Set([ctx.today, ...parsedDates.dates, ctx.semester.start, ctx.semester.end,...Object.values(readInput||{}).filter((v):v is string=>typeof v==='string')]);
  const record = [...ctx.commitments, ...ctx.assessments].find(r => r.id === args.id) as unknown as Record<string, unknown> | undefined;
  if (service === 'editCommitment' && record) {
    if (!clock && !parsedDates.dates.length && (!args.title || args.title === record.title)) {
      session.aiTask = undefined;
      return moveCommitment(services, ctx, session, String(record.id), original, parsedDates);
    }
    if (clock || parsedDates.dates.length) {
      const date = parsedDates.dates.at(-1) || String(record.start).slice(0, 10);
      args.start = localTimestamp(date, clock || String(record.start).slice(11, 16), ctx.profile.timezone);
      args.end = clocks ? localTimestamp(clocks.endNextDay ? addDays(date, 1) : date, clocks.endTime, ctx.profile.timezone) : addMinutesToLocal(String(args.start), durationMinutesBetween(String(record.start), String(record.end)), ctx.profile.timezone);
    } else if (args.start !== record.start || args.end !== record.end) {
      delete args.start; delete args.end;
    }
  }
  if (service === 'addCommitment') {
    const anchor = anchors.at(-1), duration = parseMinutesMention(timingText);
    if (anchor && 'start' in anchor && anchor.start) {
      args.start = anchor.start;
      if ('end' in anchor && anchor.end) args.end = anchor.end;
      else if (duration) args.end = addMinutesToLocal(anchor.start, duration, ctx.profile.timezone);
      else if (args.end !== prior.end) delete args.end;
    } else {
      if (args.start !== prior.start) delete args.start;
      if (args.end !== prior.end) delete args.end;
    }
  }
  for (const key of ['start', 'end', 'date', 'dueDate']) {
    const value = args[key];
    if (typeof value === 'string' && !knownDates.has(value.slice(0, 10)) && prior[key] !== value && record?.[key] !== value) {
      delete args[key];
    }
  }
  const parsed = schema.safeParse(args);
  if (!parsed.success) {
    const field = String(!parsed.success ? parsed.error.issues[0]?.path[0] || '' : '');
    if(['addCommitment','saveCourse','saveAssessment','recordGrade','updateAcademicGoal'].includes(service)){
      const kind=service==='addCommitment'?'commitment':service==='saveCourse'?'course':service==='saveAssessment'?'assessment':service==='recordGrade'?'grade':'goal';
      session.aiTask=undefined;session.task={service,kind,args,revision:ctx.revision};
      if(kind==='commitment'&&parsedDates.dates.length)session.task.args.date=parsedDates.dates.at(-1);
      fillSlots(session.task,original,ctx,parsedDates,session);
      return completeTask(services,ctx,session);
    }
    session.aiTask = { service, args, revision: ctx.revision, waiting:field||undefined };
    const question=Object.values(capabilities).find(c=>c.service===service)?.fields[field]||`What ${field || 'remaining details'} should I use?`;
    return say(question, { data: { intelligence: { used: true, task: service }, missing: field } });
  }
  if (!readServices.has(service) || session.aiTask?.service === service) session.aiTask = undefined;
  if (readServices.has(service)) {
    const tool = ({ getSchedule: 'get_schedule', getDailyBriefing: 'get_daily_briefing', getAcademicProgress: 'get_progress' } as Record<string, string>)[service];
    const data = tool ? await createTools(services).find(t => t.name === tool)!.run(service === 'getSchedule' ? parsed.data as Record<string, unknown> : {}) : await (services[service as ServiceName] as (input: unknown) => Promise<unknown>)(parsed.data);
    if(service==='listSemesters')return say((data as StudentContext['semester'][]).map(s=>`${s.label}: ${s.start}–${s.end}`).join('\n'),{tool:service,data:{result:data}});
    return say(tool ? formatReadReply(tool, data as Record<string, unknown>) : JSON.stringify(data), { tool: tool || service, data: { result: data }, ...(service === 'getDailyBriefing' ? { card: buildBriefingCard(ctx) } : {}) });
  }
  const cap = Object.values(capabilities).find(c => c.service === service);
  const consequential = cap?.consequential || ['logStudySession','submitCheckIn','saveAcademicActivity','editAcademicActivity','attendAcademicOpportunity'].includes(service) || service === 'saveAssessment' && !!args.id || service === 'saveDocument' && !!args.id && !!args.base64;
  if (consequential || session.reviewRequested) {
    const semesterTarget=service==='selectSemester'?semesters.find(s=>s.id===args.id):undefined;
    const detail=semesterTarget?`${semesterTarget.label}: ${semesterTarget.start}–${semesterTarget.end}`:describeChange(service,args,ctx);
    const summary = `${cap?.label || service}: ${detail}. Confirm to save this change.`;
    const action = { tool: service === 'removeCommitment' ? 'remove_commitment' : 'service_action', title: cap?.label || service, summary,
      args: service === 'removeCommitment' ? { commitmentId: args.id } : { service, input: parsed.data } };
    return say(summary, { status: 'needs_confirmation', pendingAction: action });
  }
  if (service === 'removeCommitment') {
    return cancelCommitment(services,ctx,session,String(args.id));
  }
  return runServiceAction(services, service, parsed.data as Record<string, unknown>);
}
