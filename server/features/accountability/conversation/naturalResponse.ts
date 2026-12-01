import { z } from 'zod';
import { intelligence } from '../../../ai/runtime';
import type { AssistantResponse } from './state';
import nlp from 'compromise';

// The model can add a conversational introduction, but the authoritative result,
// review question, capacity figures and undo instructions remain verbatim.
// This deliberately bounds a small model's ability to claim effects or progress.
export async function naturalResponse(message: string, result: AssistantResponse) {
  if (result.pendingAction || result.status === 'needs_confirmation' || result.reply.length < 120) return result;
  const { tone, lead } = await intelligence.generate({ name: 'conversation.response', maxTokens: 100,
    schema: z.object({ tone: z.enum(['direct', 'support', 'curious', 'steady']), lead:z.string().max(160).optional() }).strict(),
    instruction: 'Select Mr. Motion\'s tone and optionally write one short, natural, prospective introduction. direct=ordinary request (use empty lead); support=frustration/difficulty; curious=investigate a problem; steady=respect a considered choice. A lead must begin "Let\'s", "We can" or "I can help" and suggest working together. No names, dates, numbers, progress claims or claims of saved/completed actions. Never assert how the student feels or performed. The application appends the verified result unchanged. Do not repeat it. Return JSON.',
    input: { student: message, verifiedResult: result.reply.slice(0, 4000), mutated: result.mutated } });
  const candidate=(lead||'').trim();
  const roots=(nlp(candidate).verbs().toInfinitive().out('text') as string);
  const safe=/^(?:let['’]s|we can|i can help)\b/i.test(candidate)&&!/[0-9\n!?]/.test(candidate)&&candidate.split('.').filter(Boolean).length<=1&&!/\b(?:save|cancel|move|record|log|complete|finish|study|achieve|pass|fail|approve|schedule|delete|remove|confirm)\b/i.test(roots)&&!nlp(candidate).people().found;
  const line = safe?candidate:{ direct: '', support: 'Let’s make this manageable.', curious: 'Let’s look at what’s getting in the way.', steady: 'Okay, let’s work with your decision.' }[tone];
  if (!line) return result;
  return { ...result, reply: `${line}\n\n${result.reply}` };
}
