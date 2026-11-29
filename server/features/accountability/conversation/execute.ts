import { z } from 'zod';
import type { ApplicationServices } from '../../../../shared/services';
import type { StudyReport } from '../../../../shared/types';
import { ServiceError } from '../../../core/errors';
import { createTools,describeProposal,resolveCourse,type ScheduleSummary,type ToolDefinition } from './actions';
import { advanceCheckIn,startCheckIn } from './checkIn';
import { durationMinutesBetween,extractTimeRange,findMentionedCourse,formatClockRange,parseMinutesMention } from './entities';
import { routeLocally } from './interpret';
import { buildBriefingCard,buildProposalCard,formatReadReply,summarizePendingAction } from './responses';
import { AssistantResponse,ExtraAction,getSession,recordTurn,VoiceCommandInput } from './state';
export async function executeCheckInConfirmation(services: ApplicationServices, tools: Map<string, ToolDefinition>, args: Record<string, unknown>): Promise<AssistantResponse> {
  const mode = 'local';
  const date = String(args.date ?? '');
  const confidence = (args.confidence as Record<string, number>) ?? {};
  const note = String(args.note ?? 'Evening check-in');
  const reports = (args.reports as StudyReport[]) ?? [];
  const extraActions = (args.extraActions as ExtraAction[] | undefined) ?? [];

  // Validate every additional action before committing the atomic check-in.
  for (const extra of extraActions) {
    if (!['add_commitment','set_availability'].includes(extra.tool) || !tools.has(extra.tool)) throw new ServiceError('INVALID_INPUT','Unsupported check-in action.');
    z.object(tools.get(extra.tool)!.inputSchema).parse(extra.args);
  }
  const checkInResult = await services.submitCheckIn({ date, confidence, note, reports });
  let proposal = checkInResult.proposal;

  // Apply any additional commitment/availability updates gathered during the check-in, then refresh proposal cleanly.
  if (extraActions.length) {
    for (const extra of extraActions) {
      const t = tools.get(extra.tool);
      if (t) await t.run(extra.args);
    }
    proposal = await services.previewScheduleChanges({ reason: 'Adaptation after evening check-in and schedule updates' });
  }

  // Auto-apply minor schedule changes per CONTRACTS.md; leave major changes pending explicit approval.
  if (proposal.severity === 'minor' && proposal.status === 'pending') {
    try {
      proposal = await services.applyScheduleChanges({ proposalId: proposal.id, approved: false });
    } catch (e) {
      if ((e as { code?: string })?.code !== 'STALE_PROPOSAL') throw e;
    }
  }

  const ctx = await services.getStudentContext({});
  const schedule = describeProposal(ctx, proposal);
  const reply = `Saved your evening check-in (${reports.length} session ${reports.length === 1 ? 'report' : 'reports'}${Object.keys(confidence).length ? `, ${Object.keys(confidence).length} confidence update(s)` : ''}${extraActions.length ? `, ${extraActions.length} schedule update(s)` : ''}). ${schedule.message}`;
  const card = buildProposalCard(schedule);
  return { status: 'done', mode, reply, tool: 'submit_check_in', mutated: true, schedule, ...(card ? { card } : {}), data: { checkIn: checkInResult.checkIn, schedule } };
}

export async function executeVoiceCommand(services: ApplicationServices, input: VoiceCommandInput): Promise<AssistantResponse> {
  const tools = new Map(createTools(services).map(t => [t.name, t]));
  const ctx = await services.getStudentContext({});
  const session = getSession(input.sessionId || input.conversationId, ctx.semester.id);

  // Confirmation execution path: user explicitly approved a pending acting tool.
  if ('confirm' in input) {
    session.hasPendingConfirm = false;
    if (input.confirm.tool === 'submit_check_in') {
      const res = await executeCheckInConfirmation(services, tools, input.confirm.args);
      session.checkIn = undefined;
      recordTurn(session, 'assistant', res.reply);
      return res;
    }
    if (input.confirm.tool === 'remove_commitment' || input.confirm.tool === 'edit_commitment') {
      const mode = 'local';
      const id = String(input.confirm.args.commitmentId ?? '');
      const existing = ctx.commitments.find(c => c.id === id);
      if (!existing) throw new ServiceError('NOT_FOUND', 'That commitment was not found.');

      if (input.confirm.tool === 'edit_commitment') {
        const nextTitle = String(input.confirm.args.title ?? existing.title);
        const nextStart = String(input.confirm.args.start ?? existing.start);
        const nextEnd = String(input.confirm.args.end ?? existing.end);
        // No-op guard: never report success or trigger unnecessary rescheduling if nothing actually changed.
        if (nextTitle === existing.title && nextStart === existing.start && nextEnd === existing.end) {
          const reply = `No change was made because "${existing.title}" is already scheduled for ${formatClockRange(existing.start, existing.end)}.`;
          recordTurn(session, 'assistant', reply);
          return { status: 'done', mode, reply, tool: 'edit_commitment', mutated: false };
        }
      }

      const nextCommitments = input.confirm.tool === 'remove_commitment'
        ? ctx.commitments.filter(c => c.id !== id)
        : ctx.commitments.map(c => c.id === id ? { ...c, title: String(input.confirm.args.title ?? c.title), start: String(input.confirm.args.start ?? c.start), end: String(input.confirm.args.end ?? c.end) } : c);
      await services.updateAvailability({ availability: ctx.availability, commitments: nextCommitments });
      if (input.confirm.tool === 'remove_commitment') {
        if (session.lastCommitmentId === id) session.lastCommitmentId = undefined;
      } else {
        session.lastCommitmentId = id;
      }
      const updatedCtx = await services.getStudentContext({});
      const persisted = updatedCtx.commitments.find(c => c.id === id);
      if (input.confirm.tool === 'edit_commitment') {
        const expectedStart = String(input.confirm.args.start ?? existing.start);
        const expectedEnd = String(input.confirm.args.end ?? existing.end);
        if (!persisted || persisted.start !== expectedStart || persisted.end !== expectedEnd) {
          throw new ServiceError('CONFLICT', `Could not verify the updated time for "${existing.title}".`);
        }
      }
      const latestProp = updatedCtx.proposals.at(-1);
      const proposal = latestProp && latestProp.sourceRevision === updatedCtx.revision
        ? latestProp
        : await services.previewScheduleChanges({ reason: input.confirm.tool === 'remove_commitment' ? `Removed commitment "${existing.title}"` : `Updated commitment "${existing.title}"` });
      const finalCtx = await services.getStudentContext({});
      const schedule = describeProposal(finalCtx, proposal);
      const actionMsg = input.confirm.tool === 'remove_commitment'
        ? `Cancelled "${existing.title}" and freed up that time.`
        : `Updated "${persisted!.title}" from ${formatClockRange(existing.start, existing.end)} (${durationMinutesBetween(existing.start, existing.end)} min) to ${formatClockRange(persisted!.start, persisted!.end)} (${durationMinutesBetween(persisted!.start, persisted!.end)} min).`;
      const reply = `${actionMsg} ${schedule.message}`;
      const card = buildProposalCard(schedule);
      recordTurn(session, 'assistant', reply);
      return { status: 'done', mode, reply, tool: input.confirm.tool, mutated: true, schedule, ...(card ? { card } : {}) };
    }
    const tool = tools.get(input.confirm.tool);
    if (!tool) throw new ServiceError('NOT_FOUND', `Unknown tool "${input.confirm.tool}".`);
    const { postponeDay, ...toolArgs } = input.confirm.args as Record<string, unknown> & { postponeDay?: boolean };
    let data = await tool.run(toolArgs);
    if (tool.name === 'add_commitment' && (data.saved as { id?: string } | undefined)?.id) {
      session.lastCommitmentId = (data.saved as { id: string }).id;
    }
    // If the student also asked to push back / clear all flexible work on that commitment's day,
    // trigger the real scheduling engine with [POSTPONE_DAY:YYYY-MM-DD] so all sessions on that day redistribute!
    if (tool.name === 'add_commitment' && postponeDay) {
      const savedDate = (data.saved as { date?: string } | undefined)?.date;
      if (savedDate) {
        const refreshed = await services.previewScheduleChanges({
          reason: `Protected "${String(toolArgs.title)}" and moved flexible study sessions off ${savedDate} [POSTPONE_DAY:${savedDate}]`
        });
        const updatedCtx = await services.getStudentContext({});
        const schedule = describeProposal(updatedCtx, refreshed);
        data = { ...data, schedule, message: `Added "${String(toolArgs.title)}" on ${savedDate} and proposed moving that day's study sessions to upcoming days. ${schedule.message}` };
      }
    }
    const schedule = data.schedule as ScheduleSummary | undefined;
    const reply = typeof data.message === 'string' ? data.message : formatReadReply(tool.name, data);
    const card = buildProposalCard(schedule);
    recordTurn(session, 'assistant', reply);
    return {
      status: 'done',
      mode: 'local',
      reply,
      tool: tool.name,
      mutated: !tool.readOnly,
      ...(schedule ? { schedule } : {}),
      ...(card ? { card } : {}),
      data
    };
  }

  recordTurn(session, 'user', input.text);

  // 2a. Local fallback: complete a pending "finished everything" actual-minutes follow-up
  if (session.awaitingFinishMinutes) {
    session.awaitingFinishMinutes = undefined;
    const lowerReply = input.text.trim().toLowerCase();
    const plannedToday = ctx.sessions.filter(s => s.date === ctx.today && s.status === 'planned');
    if (/\b(just replan|without logging|don't log|no minutes)\b/i.test(lowerReply)) {
      const args = { reason: `Student completed today's academic workload (${ctx.today}) without logging study minutes.` };
      const summary = summarizePendingAction(ctx, 'replan_schedule', 'Re-plan schedule', args);
      recordTurn(session, 'assistant', summary);
      return { status: 'needs_confirmation', mode: 'local', reply: summary, tool: 'replan_schedule', mutated: false, pendingAction: { tool: 'replan_schedule', title: 'Re-plan schedule', summary, args } };
    }
    const perSessionMins = parseMinutesMention(input.text);
    const usePlanned = perSessionMins === undefined && /\b(yes|yeah|yep|full|planned|all of it)\b/i.test(lowerReply);
    if (perSessionMins !== undefined || usePlanned) {
      const args = {
        date: ctx.today,
        confidence: {},
        note: `Student finished today's planned work (${perSessionMins !== undefined ? `${perSessionMins} min per session` : 'full planned times'}).`,
        reports: plannedToday.map(s => ({ sessionId: s.id, actualMinutes: perSessionMins ?? s.durationMinutes, status: 'completed' as const }))
      };
      const summary = summarizePendingAction(ctx, 'submit_check_in', 'Save completed study sessions', args);
      recordTurn(session, 'assistant', summary);
      return { status: 'needs_confirmation', mode: 'local', reply: summary, tool: 'submit_check_in', mutated: false, pendingAction: { tool: 'submit_check_in', title: 'Save completed study sessions', summary, args } };
    }
  }

  // 2b. Local fallback: complete a pending "falling behind" course follow-up
  if (session.awaitingBehindCourse) {
    session.awaitingBehindCourse = undefined;
    const courseQuery = findMentionedCourse(ctx, input.text);
    if (courseQuery) {
      const course = resolveCourse(ctx, courseQuery);
      const nextConf = Math.max(1, course.confidence - 1);
      const args = { date: ctx.today, confidence: { [course.id]: nextConf }, note: `Student is falling behind in ${course.name}; increase academic priority and allocate more study time.`, reports: [] };
      const summary = summarizePendingAction(ctx, 'submit_check_in', `Boost ${course.name} priority`, args);
      recordTurn(session, 'assistant', summary);
      return { status: 'needs_confirmation', mode: 'local', reply: summary, tool: 'submit_check_in', mutated: false, pendingAction: { tool: 'submit_check_in', title: `Boost ${course.name} priority`, summary, args } };
    }
  }

  // 2c. Local fallback: complete a pending personal-time follow-up ("from 6:00 p.m. to 10:00 p.m." or "all day")
  if (session.personalTime) {
    const tr = extractTimeRange(input.text);
    const allDay = /\ball day\b|\bwhole day\b/i.test(input.text);
    if (tr || allDay) {
      const { title, date, postponeDay } = session.personalTime;
      session.personalTime = undefined;
      const args: Record<string, unknown> = tr
        ? { title, date, startTime: tr.startTime, endTime: tr.endTime, ...(postponeDay ? { postponeDay: true } : {}) }
        : { title, date, startTime: '09:00', endTime: '21:00', ...(postponeDay ? { postponeDay: true } : {}) };
      const summary = summarizePendingAction(ctx, 'add_commitment', 'Add commitment', args);
      recordTurn(session, 'assistant', summary);
      return { status: 'needs_confirmation', mode: 'local', reply: summary, tool: 'add_commitment', mutated: false, pendingAction: { tool: 'add_commitment', title: 'Add commitment', summary, args } };
    }
    if (/^(cancel|never ?mind|no)$/i.test(input.text.trim())) {
      session.personalTime = undefined;
      const reply = 'Okay, I won\'t block off that time.';
      recordTurn(session, 'assistant', reply);
      return { status: 'done', mode: 'local', reply, mutated: false };
    }
  }

  // 2b. Local fallback: continue active multi-turn evening check-in if one is in progress.
  if (session.checkIn) {
    const step = advanceCheckIn(ctx, session, input.text);
    if (step) {
      recordTurn(session, 'assistant', step.reply);
      return step;
    }
  }

  // 3. Local standalone / coaching router.
  const routed = routeLocally(ctx, input.text, session);
  if (!routed) {
    const reply = 'I did not catch a specific planner action there. You can ask for your morning briefing, say "I\'m done studying for today" for an evening check-in, ask about your schedule, record a grade, or add a commitment.';
    recordTurn(session, 'assistant', reply);
    return { status: 'done', mode: 'local', reply, mutated: false };
  }
  if ('startCheckIn' in routed) {
    const res = startCheckIn(ctx, session);
    recordTurn(session, 'assistant', res.reply);
    return res;
  }
  if ('directCheckIn' in routed) {
    const summary = summarizePendingAction(ctx, 'submit_check_in', routed.directCheckIn.title, routed.directCheckIn.args);
    recordTurn(session, 'assistant', summary);
    return {
      status: 'needs_confirmation',
      mode: 'local',
      reply: summary,
      tool: 'submit_check_in',
      mutated: false,
      pendingAction: { tool: 'submit_check_in', title: routed.directCheckIn.title, summary, args: routed.directCheckIn.args }
    };
  }
  if ('customAction' in routed) {
    const summary = summarizePendingAction(ctx, routed.customAction.tool, routed.customAction.title, routed.customAction.args);
    session.hasPendingConfirm = true;
    recordTurn(session, 'assistant', summary);
    return {
      status: 'needs_confirmation',
      mode: 'local',
      reply: summary,
      tool: routed.customAction.tool,
      mutated: false,
      pendingAction: { tool: routed.customAction.tool, title: routed.customAction.title, summary, args: routed.customAction.args }
    };
  }
  if ('conversational' in routed) {
    recordTurn(session, 'assistant', routed.conversational);
    return { status: 'done', mode: 'local', reply: routed.conversational, mutated: false };
  }

  const tool = tools.get(routed.name);
  if (!tool) throw new ServiceError('NOT_FOUND', `Selected tool "${routed.name}" is not registered.`);
  if (tool.readOnly) {
    const data = await tool.run(routed.args);
    const reply = formatReadReply(tool.name, data);
    const card = tool.name === 'get_daily_briefing' ? buildBriefingCard(ctx) : undefined;
    recordTurn(session, 'assistant', reply);
    return { status: 'done', mode: 'local', reply, tool: tool.name, mutated: false, ...(card ? { card } : {}), data };
  }
  const summary = summarizePendingAction(ctx, tool.name, tool.title, routed.args);
  session.hasPendingConfirm = true;
  recordTurn(session, 'assistant', summary);
  return {
    status: 'needs_confirmation',
    mode: 'local',
    reply: summary,
    tool: tool.name,
    mutated: false,
    pendingAction: { tool: tool.name, title: tool.title, summary, args: routed.args }
  };
}
