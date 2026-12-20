import type {
  ClassConflictChoice,
  OnboardingStage,
  UnifiedOnboardingPreferences
} from '../../../shared/semesterDraft';
import type { TimetableExtraction, TimetableMeeting } from '../../../shared/timetable';
import type { SyllabusDraft, SyllabusResult } from '../../../shared/types';

export type SetupStep = 'Resolve' | 'Course' | 'Schedule' | 'Assessments' | 'Contacts' | 'Notes';

export interface SetupProgress {
  draft: SyllabusDraft;
  section: SetupStep;
  advanced: boolean;
  checked: number[];
  courseId: string;
  revision: number;
  acceptedBounds?: {start: string; end: string};
  reviewedQuestions?: string[];
}

export interface SavedCourseSetup {
  source: {file: File; base64: string};
  preview: SyllabusResult;
  progress?: SetupProgress;
}

async function withDraft<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve,reject) => {
    const request = indexedDB.open('motion-course-setup',1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve,reject) => {
      const transaction = database.transaction('drafts',mode);
      const operation = work(transaction.objectStore('drafts'));
      transaction.oncomplete = () => resolve(operation.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export const loadCourseSetup = (semester: string) =>
  withDraft<SavedCourseSetup | undefined>('readonly',store=>store.get(semester));
export const saveCourseSetup = (semester: string, setup: SavedCourseSetup) =>
  withDraft('readwrite',store=>store.put(setup,semester));
export const discardCourseSetup = (semester: string) =>
  withDraft('readwrite',store=>store.delete(semester));

export interface SavedImportItem {
  id: string;
  file: File;
  preview?: SyllabusResult;
  draft?: SyllabusDraft;
  progress?: SetupProgress;
  acceptedBounds?: SetupProgress['acceptedBounds'];
  error?: string;
}

export const readCourseSource = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
  reader.onerror = () => reject(new Error('Could not read the selected file.'));
  reader.readAsDataURL(file);
});

export const loadImportQueue = (semester: string) =>
  withDraft<SavedImportItem[] | undefined>('readonly',store=>store.get(`batch:${semester}`));
export const saveImportQueue = (semester: string, items: SavedImportItem[]) =>
  items.length ? withDraft('readwrite',store=>store.put(items,`batch:${semester}`)) : withDraft('readwrite',store=>store.delete(`batch:${semester}`));

export interface SavedTimetableFile {
  id: string;
  file: File;
  status: 'reading' | 'ready' | 'error';
  error?: string;
  extraction?: TimetableExtraction;
}

export interface SavedUnifiedSyllabusItem {
  id: string;
  file: File;
  status: 'reading' | 'ready' | 'error';
  error?: string;
  preview?: SyllabusResult;
  draft?: SyllabusDraft;
  acceptedBounds?: SetupProgress['acceptedBounds'];
  progress?: SetupProgress;
  importerVersion?: string;
  userEdited?: boolean;
}

export interface SavedUnifiedOnboardingDraft {
  version: 1;
  semesterId: string;
  stage: OnboardingStage;
  semesterConfirmed?: boolean;
  useSemesterYear: boolean;
  timetableFiles: SavedTimetableFile[];
  timetableMeetings: TimetableMeeting[];
  timetableSourceByMeetingId: Record<string, string>;
  useSemesterDatesForTimetable: boolean;
  syllabusFiles: SavedUnifiedSyllabusItem[];
  conflictResolutions: Record<string, ClassConflictChoice>;
  preferences?: UnifiedOnboardingPreferences;
}

export const loadUnifiedDraft = (semester: string) =>
  withDraft<SavedUnifiedOnboardingDraft | undefined>('readonly', store => store.get(`unified:${semester}`));

export const saveUnifiedDraft = (semester: string, draft: SavedUnifiedOnboardingDraft | undefined) =>
  draft
    ? withDraft('readwrite', store => store.put(draft, `unified:${semester}`))
    : withDraft('readwrite', store => store.delete(`unified:${semester}`));

export const discardUnifiedDraft = (semester: string) =>
  withDraft('readwrite', store => store.delete(`unified:${semester}`));
