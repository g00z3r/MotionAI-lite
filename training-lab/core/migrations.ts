// Schema migrations. Each persisted kind declares step functions vN -> vN+1.
// Readers call migrate(); `lab migrate` rewrites stored files after a backup.
import { cp, mkdir } from 'node:fs/promises';
import { LAB_SCHEMA_VERSION } from './schemas';
import { LabError, exists, labPath, now } from './storage';

export type FileKind = 'annotation' | 'meta' | 'queue' | 'settings' | 'splits' | 'registry' | 'dataset' | 'model';
type Step = (data: Record<string, unknown>) => Record<string, unknown>;

/**
 * v0 means a file written before versioning (no schemaVersion). Only annotations
 * existed in that shape during development; the step fills the later defaults.
 */
const steps: Partial<Record<FileKind, Record<number, Step>>> = {
  annotation: {
    0: data => ({
      ...data,
      schemaVersion: 1,
      sections: data.sections ?? [],
      dateMentions: data.dateMentions ?? [],
      flags: data.flags ?? [],
      coverage: data.coverage ?? {},
      records: ((data.records as Record<string, unknown>[] | undefined) ?? []).map(r => ({ verifiedBy: [], ...r })),
      updatedAt: data.updatedAt ?? now(),
    }),
  },
};

export function migrate<T>(kind: FileKind, data: unknown): T {
  if (!data || typeof data !== 'object') throw new LabError('INVALID_FILE', `Unreadable ${kind} file.`);
  let current = data as Record<string, unknown>;
  let version = typeof current.schemaVersion === 'number' ? current.schemaVersion : 0;
  if (version > LAB_SCHEMA_VERSION) {
    throw new LabError('NEWER_SCHEMA', `This ${kind} file uses schema v${version}; this Training Lab supports up to v${LAB_SCHEMA_VERSION}. Update the code before opening it.`);
  }
  while (version < LAB_SCHEMA_VERSION) {
    const step = steps[kind]?.[version];
    if (!step) throw new LabError('NO_MIGRATION', `No migration for ${kind} v${version} -> v${version + 1}.`);
    current = step(current);
    version = current.schemaVersion as number;
  }
  return current as T;
}

/** Copy the whole store (except datasets/models, which are immutable) before rewriting. */
export async function backupStore(reason: string) {
  const target = labPath('backups', `${now().replace(/[:.]/g, '-')}-${reason}`);
  await mkdir(target, { recursive: true });
  for (const part of ['documents', 'queue.json', 'splits.json', 'lab.json', 'models/registry.json']) {
    if (await exists(labPath(part))) await cp(labPath(part), `${target}/${part}`, { recursive: true });
  }
  return target;
}
