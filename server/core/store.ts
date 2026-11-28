import { JSONFilePreset } from 'lowdb/node';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { StudentContext } from '../../shared/types';
import { createSeed } from './seed';
export interface Store { read(): StudentContext; mutate<T>(work: (state: StudentContext) => T): Promise<T> }
export async function openStore(filename = process.env.DB_PATH || 'data/db.json'): Promise<Store> {
  await mkdir(dirname(filename), { recursive: true });
  const db = await JSONFilePreset(filename, createSeed());
  let queue: Promise<unknown> = Promise.resolve();
  return { read: () => structuredClone(db.data), mutate<T>(work: (state: StudentContext) => T): Promise<T> {
    const result = queue.then(async () => {
      const next = structuredClone(db.data);
      const output = work(next); // Validation failures never alter the live database.
      next.revision++;
      const previous = db.data;
      db.data = next;
      try { await db.write(); } catch (error) { db.data = previous; throw error; }
      return structuredClone(output);
    });
    queue = result.catch(() => undefined);
    return result;
  } };
}
