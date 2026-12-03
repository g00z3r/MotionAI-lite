import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { JSONFilePreset } from 'lowdb/node';
import { z } from 'zod';
import { instant, localParts } from '../../shared/calendarTime';
import type { AcademicTime } from '../../shared/types';
import { ServiceError } from './errors';

export const simulationStart = { date: '2026-09-01', time: '09:00', zone: 'America/Toronto' };
export const clockChange = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('real') }),
  z.strictObject({ mode: z.literal('simulation'), date: z.iso.date().optional(), time: z.iso.time({ precision: -1 }).optional() })
]).refine(input => input.mode === 'real' || !!input.date === !!input.time, 'Provide both a date and local time.');

function wallTime(date: string, time: string, zone: string): number {
  const [hour, minute] = time.split(':').map(Number);
  try { return instant(date, hour * 60 + minute, zone); }
  catch { throw new ServiceError('INVALID_DATE', `That local time does not exist in ${zone}.`); }
}

export async function openAcademicClock(controlPath?: string, initial = simulationStart, now = Date.now) {
  const adjustable = !!controlPath;
  const defaults = {
    mode: adjustable ? 'simulation' as const : 'real' as const,
    simulated: wallTime(initial.date, initial.time, initial.zone),
    generation: 'initial'
  };
  if (controlPath) await mkdir(dirname(resolve(controlPath)), { recursive: true });
  const file = controlPath ? await JSONFilePreset(controlPath, defaults) : undefined;
  let state = file?.data || defaults;
  let queue: Promise<unknown> = Promise.resolve();
  return {
    mode: () => state.mode,
    snapshot(zone: string, mode = state.mode): AcademicTime {
      const effective = mode === 'simulation' ? state.simulated : now();
      return { mode, instant: new Date(effective).toISOString(), zone, adjustable,
        key: `${mode}:${state.generation}:${zone}:${localParts(effective, zone).date}` };
    },
    change(input: z.infer<typeof clockChange>, zone: string) {
      const result = queue.then(async () => {
        if (!file) throw new ServiceError('NOT_FOUND', 'The developer clock is disabled.');
        const next = { mode: input.mode, generation: randomUUID(),
          simulated: input.mode === 'simulation' && input.date && input.time ? wallTime(input.date, input.time, zone) : state.simulated };
        file.data = next;
        await file.write();
        state = next;
      });
      queue = result.catch(() => undefined);
      return result;
    }
  };
}
