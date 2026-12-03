import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

type TraceEvent = {event: string; ms: number; data: unknown};
const turns = new AsyncLocalStorage<{events?:TraceEvent[]; inferenceCalls:number}>();
const excluded = /^(?:base64|pdfBase64|blob|beforeState|afterState|uploadDirectory)$/i;

export function trace(event: string, data: unknown) {
  const events = turns.getStore()?.events;
  if (!events || events.length >= 80) return;
  try {
    events.push({event, ms:Math.round(performance.now()), data:JSON.parse(JSON.stringify(data, traceValue))});
  } catch {
    // Some development diagnostics may carry unserializable transport errors.
  }
}

export function recordTurnInference() {
  const turn = turns.getStore();
  if (turn) turn.inferenceCalls++;
}

export const turnInferenceCount = () => turns.getStore()?.inferenceCalls || 0;

function traceValue(key: string, value: unknown) {
  if (excluded.test(key)) return '[redacted]';
  if (value instanceof Error) return value.message;
  return typeof value === 'string' && value.length > 48_000 ? value.slice(0,48_000) + ' [truncated]' : value;
}

export async function withTurnTrace<T>(work: () => Promise<T>): Promise<T> {
  if (process.env.MOTION_AI_TRACE !== '1' || process.env.NODE_ENV === 'production')
    return turns.run({inferenceCalls:0},work);
  const events: TraceEvent[] = [];
  const started = performance.now(), startRss = process.memoryUsage.rss();
  try {
    return await turns.run({events,inferenceCalls:0},work);
  } catch (error) {
    events.push({event:'error', ms:performance.now(), data:error});
    throw error;
  } finally {
    try {
      const filename = process.env.MOTION_AI_TRACE_PATH || 'data/motion-ai-trace.jsonl';
      await mkdir(dirname(filename), {recursive:true});
      const line = JSON.stringify({
        at:new Date().toISOString(), durationMs:Math.round(performance.now()-started),
        rssBytes:process.memoryUsage.rss(), rssDeltaBytes:process.memoryUsage.rss()-startRss,
        events:events.map(event => ({...event, ms:Math.round(event.ms-started)})),
      }, traceValue);
      if (line.length <= 512_000) await appendFile(filename, line+'\n', {mode:0o600});
    } catch {
      // Diagnostics should never interfere with a student operation.
    }
  }
}
