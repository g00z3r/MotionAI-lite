export const IMPORTER_VERSION = '13B';

export type CorrectionCategory =
  | 'date'
  | 'weight'
  | 'relationship'
  | 'gradingPolicy'
  | 'contact'
  | 'identity'
  | 'duplicate'
  | 'schedule'
  | 'other';

export interface ImporterCorrectionRecord {
  id: string;
  recordedAt: string;
  importerVersion: string;
  category: CorrectionCategory;
  entity: string;
  sourceExcerpt: string;
  originalInterpretation: Record<string, unknown>;
  confirmedCorrection: Record<string, unknown>;
}

const STORAGE_KEY = 'motion-importer-corrections';
const OPT_IN_KEY = 'motion-importer-corrections-enabled';
const MAX_RECORDS = 200;

function hasLocalStorage(): boolean {
  return typeof globalThis !== 'undefined' && typeof (globalThis as { localStorage?: Storage }).localStorage !== 'undefined';
}

export function isCorrectionRecordingEnabled(): boolean {
  if (!hasLocalStorage()) return false;
  try {
    return globalThis.localStorage.getItem(OPT_IN_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setCorrectionRecordingEnabled(enabled: boolean): void {
  if (!hasLocalStorage()) return;
  try {
    globalThis.localStorage.setItem(OPT_IN_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function listCorrectionRecords(): ImporterCorrectionRecord[] {
  if (!hasLocalStorage()) return [];
  try {
    const raw = globalThis.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordImporterCorrection(
  input: Omit<ImporterCorrectionRecord, 'id' | 'recordedAt' | 'importerVersion'>,
  options?: { force?: boolean },
): ImporterCorrectionRecord | null {
  if (!options?.force && !isCorrectionRecordingEnabled()) return null;
  const record: ImporterCorrectionRecord = {
    id: `corr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    recordedAt: new Date().toISOString(),
    importerVersion: IMPORTER_VERSION,
    ...input,
  };
  if (hasLocalStorage()) {
    try {
      const existing = listCorrectionRecords();
      const next = [...existing, record].slice(-MAX_RECORDS);
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }
  return record;
}

export function clearCorrectionRecords(): void {
  if (!hasLocalStorage()) return;
  try {
    globalThis.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function exportCandidateFixturesJson(records: ImporterCorrectionRecord[] = listCorrectionRecords()): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      importerVersion: IMPORTER_VERSION,
      note: 'Local student-confirmed correction candidates. Review and validate before adding to regression fixtures.',
      candidates: records,
    },
    null,
    2,
  );
}
