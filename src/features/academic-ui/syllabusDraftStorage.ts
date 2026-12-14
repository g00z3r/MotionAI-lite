import type { SyllabusDraft, SyllabusResult } from '../../../shared/types';

export type SetupStep = 'Course' | 'Schedule' | 'Assessments' | 'Check details' | 'Contacts' | 'Notes' | 'Confirm';

export interface SetupProgress {
  draft: SyllabusDraft;
  section: SetupStep;
  advanced: boolean;
  checked: number[];
  courseId: string;
  revision: number;
  acceptedBounds?: {start: string; end: string};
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
