import { isDeepStrictEqual } from 'node:util';
import type { ApplicationServices,ServiceName } from '../../../../shared/services';
import { ServiceError } from '../../../core/errors';
import { schemas } from '../../../core/validation';
import { ToolError } from './actions';
import { executeVoiceCommand } from './execute';
import { getSession,voiceCommandInput,type AssistantResponse,type VoiceCommandInput } from './state';

const queues = new Map<string, Promise<unknown>>();
export async function handleVoiceCommand(rawServices: ApplicationServices, rawInput: VoiceCommandInput): Promise<AssistantResponse> {
  const input = voiceCommandInput.parse(rawInput);
  const key = input.sessionId || input.conversationId || 'default';
  if (!queues.has(key) && queues.size >= 100) throw new ServiceError('BUSY', 'Too many active conversations. Try again shortly.');
  const previous = queues.get(key) || Promise.resolve();
  const operation = previous.catch(() => undefined).then(async (): Promise<AssistantResponse> => {
    const ctx = await rawServices.getStudentContext({});
    const services = Object.fromEntries(Object.entries(rawServices).map(([name, fn]) => [name, (value: unknown) => {
      const parsed = schemas[name as ServiceName].parse(value);
      return fn(parsed as never);
    }])) as unknown as ApplicationServices;
    const session = getSession(key, ctx.semester.id);
    if (input.semesterId && input.semesterId !== ctx.semester.id) throw new ServiceError('SEMESTER_CHANGED', 'Refresh the active semester.');
    if ('confirm' in input) {
      const pending = session.pending;
      // The proposal card is itself a server-issued, revision-bound review.
      const proposal = ctx.proposals.find(p => p.id === input.confirm.args.proposalId);
      const proposalApproval = input.confirm.tool === 'approve_schedule_change' && proposal;
      if (!proposalApproval && (!pending || pending.expires < Date.now() || pending.revision !== ctx.revision || !isDeepStrictEqual(input.confirm, {tool:pending.action.tool,args:pending.action.args}))) {
        throw new ServiceError('STALE_ACTION', 'This action expired or changed. Describe the request again before confirming.');
      }
      session.pending = undefined;
    } else {
      session.pending = undefined;
      // Conservative boundary: these utterances never authorize academic writes.
      if (/\b(?:might|maybe|what if|suppose|hypothetically)\b|\b(?:don['�]?t|do not)\s+(?:cancel|delete|remove|move)\b/i.test(input.text)) {
        session.checkIn = undefined; session.personalTime = undefined;
        return {status:'done',mode:'local',mutated:false,reply:'I have not changed anything. Tell me the definite change you want, or ask about your current schedule.'};
      }
    }
    try {
      const result = await executeVoiceCommand(services, input);
      if (result.pendingAction) session.pending = {action:structuredClone(result.pendingAction),revision:(await services.getStudentContext({})).revision,expires:Date.now()+10*60_000};
      return result;
    } catch (e) {
      if (e instanceof ToolError && ['AMBIGUOUS','NOT_FOUND','INVALID_DATE','INVALID_INPUT'].includes(e.code)) return {status:'done',mode:'local',mutated:false,reply:e.message};
      throw e;
    }
  });
  queues.set(key,operation);
  try { return await operation; } finally { if (queues.get(key) === operation) queues.delete(key); }
}

