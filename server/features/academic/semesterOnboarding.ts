import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ApplicationServices } from '../../../shared/services';
import type { CommitSemesterOnboardingInput, CommitSemesterOnboardingResult } from '../../../shared/semesterDraft';
import { reviewedSemesterBounds } from '../../../shared/syllabusReview';
import type { StudentContext } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
import type { Store } from '../../core/store';
import { commitSemesterOnboardingSchema } from '../../core/validation';
import { protectedMeetings, validateClassConflicts } from './activities';
import { syllabusBytes } from './documentLayout';
import { savePlanningAvailability } from './planning';
import { changedBlockDates, previewAfterEdit, syncStudySuggestions } from './services';
import { syllabusKey } from './syllabus';
import { saveReviewIntoState } from './syllabusReview';
import { planImport } from './timetableImport';

function isAlreadyCommitted(state: StudentContext, input: CommitSemesterOnboardingInput): boolean {
  const hasSyllabi = input.syllabi.length > 0;
  const hasTimetable = !!(input.timetable?.meetings.some(m => m.include));
  if (!hasSyllabi && !hasTimetable) return false;
  const allSyllabiPresent = input.syllabi.every(item =>
    state.syllabusImports?.some(receipt => receipt.key === item.importKey)
  );
  if (!allSyllabiPresent) return false;
  const includedMeetings = (input.timetable?.meetings || []).filter(m => m.include);
  const allMeetingsPresent = includedMeetings.every(m =>
    state.academicActivities?.some(a => a.timetableSources?.includes(m.id))
  );
  return allMeetingsPresent;
}

export function semesterOnboardingServices(
  store: Store
): Pick<ApplicationServices, 'commitSemesterOnboarding'> {
  return {
    async commitSemesterOnboarding(raw): Promise<CommitSemesterOnboardingResult> {
      const input = commitSemesterOnboardingSchema.parse(raw) as CommitSemesterOnboardingInput;
      const snapshot = store.read();
      if (input.semesterId !== snapshot.semester.id) {
        throw new ServiceError('SEMESTER_CHANGED', 'This onboarding draft belongs to another semester.');
      }

      // Validate all syllabus bytes and importKeys before touching disk or store state.
      const preparedSyllabi = input.syllabi.map(item => {
        const bytes = syllabusBytes({ filename: item.filename, pdfBase64: item.pdfBase64 });
        if (syllabusKey(bytes) !== item.importKey) {
          throw new ServiceError('INVALID_INPUT', `${item.filename}: source file does not match this review. Extract it again.`);
        }
        const existingReceipt = snapshot.syllabusImports?.find(r => r.key === item.importKey);
        return { item, bytes, alreadyReused: !!existingReceipt };
      });

      // Handle idempotent retry cleanly if the exact same onboarding already committed.
      if (snapshot.revision !== input.sourceRevision && isAlreadyCommitted(snapshot, input)) {
        const courseIds = [
          ...new Set(
            input.syllabi
              .map(item => snapshot.syllabusImports?.find(r => r.key === item.importKey)?.courseId)
              .filter((id): id is string => !!id)
          )
        ];
        return {
          courseIds,
          syllabiSaved: 0,
          syllabiReused: input.syllabi.length,
          meetingsChanged: 0,
          preferencesSaved: false
        };
      }

      // Write non-reused syllabus blobs to upload directory before mutating the store.
      const writtenBlobs: Array<{ blob: string; importKey: string }> = [];
      const blobByKey = new Map<string, string>();
      if (preparedSyllabi.some(p => !p.alreadyReused)) {
        await mkdir(store.uploadDirectory, { recursive: true });
      }
      try {
        for (const entry of preparedSyllabi) {
          if (entry.alreadyReused) continue;
          const blob = randomUUID();
          await writeFile(resolve(store.uploadDirectory, blob), entry.bytes);
          writtenBlobs.push({ blob, importKey: entry.item.importKey });
          blobByKey.set(entry.item.importKey, blob);
        }

        const reusedKeys = new Set<string>();
        const result = await store.mutate(state => {
          if (input.semesterId !== state.semester.id) {
            throw new ServiceError('SEMESTER_CHANGED', 'This onboarding draft belongs to another semester.');
          }
          if (state.revision !== input.sourceRevision) {
            if (isAlreadyCommitted(state, input)) {
              for (const entry of preparedSyllabi) reusedKeys.add(entry.item.importKey);
              return {
                courseIds: [
                  ...new Set(
                    input.syllabi
                      .map(item => state.syllabusImports?.find(r => r.key === item.importKey)?.courseId)
                      .filter((id): id is string => !!id)
                  )
                ],
                syllabiSaved: 0,
                syllabiReused: input.syllabi.length,
                meetingsChanged: 0,
                preferencesSaved: false
              };
            }
            throw new ServiceError(
              'STALE_REVIEW',
              'The semester changed since extraction. Refresh the review before finishing.'
            );
          }

          const protectedBefore = protectedMeetings(state);

          // Apply explicit semester extension if reviewed and valid.
          if (input.extendSemester) {
            let requiredStart = state.semester.start;
            let requiredEnd = state.semester.end;
            for (const entry of preparedSyllabi) {
              const bounds = reviewedSemesterBounds(entry.item.draft, state.semester);
              if (bounds) {
                if (bounds.start < requiredStart) requiredStart = bounds.start;
                if (bounds.end > requiredEnd) requiredEnd = bounds.end;
              }
            }
            if (
              requiredStart === state.semester.start &&
              requiredEnd === state.semester.end
            ) {
              throw new ServiceError('INVALID_DATE', 'Review the semester dates again before extending the term.');
            }
            if (
              input.extendSemester.start !== requiredStart ||
              input.extendSemester.end !== requiredEnd
            ) {
              throw new ServiceError('INVALID_DATE', 'Review the semester dates again before extending the term.');
            }
            state.semester.start = requiredStart;
            state.semester.end = requiredEnd;
            state.profile.semesterStart = requiredStart;
            state.profile.semesterEnd = requiredEnd;
          }

          const courseIds = new Set<string>();
          let syllabiSaved = 0;
          let syllabiReused = 0;

          // 1. Commit syllabi first so full course names, assessments, contacts, and exceptions exist.
          for (const entry of preparedSyllabi) {
            const blob = blobByKey.get(entry.item.importKey) || '';
            const saved = saveReviewIntoState(
              state,
              {
                importKey: entry.item.importKey,
                sourceRevision: state.revision,
                semesterId: state.semester.id,
                courseId: entry.item.courseId,
                filename: entry.item.filename,
                pdfBase64: entry.item.pdfBase64,
                draft: entry.item.draft
              },
              blob,
              entry.bytes.length,
              { skipRevisionCheck: true, skipPreview: true, matchByCode: true }
            );
            courseIds.add(saved.courseId);
            if (saved.reused) {
              syllabiReused++;
              reusedKeys.add(entry.item.importKey);
            } else {
              syllabiSaved++;
            }
          }

          // 2. Commit timetable meetings into the same semester state (matching syllabus courses by normalized code).
          let meetingsChanged = 0;
          if (input.timetable && input.timetable.meetings.length > 0) {
            const coursesBefore = new Set(state.courses.map(c => c.id));
            const plan = planImport(state, {
              semesterId: state.semester.id,
              sourceRevision: state.revision,
              useSemesterDates: input.timetable.useSemesterDates,
              meetings: input.timetable.meetings
            });
            const reviewAction = plan.actions.find(a => a.status === 'review');
            if (plan.conflicts.length > 0) {
              throw new ServiceError('CONFLICT', plan.conflicts[0]);
            }
            if (reviewAction) {
              throw new ServiceError('CONFLICT', reviewAction.message);
            }
            meetingsChanged = plan.actions.filter(a => a.status === 'add' || a.status === 'update').length;
            for (const c of state.courses) {
              if (!coursesBefore.has(c.id)) courseIds.add(c.id);
            }
          }

          // 3. Validate class conflicts across the entire resulting semester.
          validateClassConflicts(state);

          // 4. Apply optional study preferences if provided.
          let preferencesSaved = false;
          if (input.preferences) {
            Object.assign(state.profile, input.preferences.profile);
            savePlanningAvailability(state, { availability: input.preferences.availability }, false);
            preferencesSaved = true;
          }

          // 5. Seed tentative study only when the student has chosen their study hours.
          const changed = syllabiSaved > 0 || meetingsChanged > 0 || preferencesSaved;
          if (input.preferences?.profile.studyPlanning?.availabilityConfirmed) {
            syncStudySuggestions(state, 'Study hours saved during semester setup');
          } else if (changed) {
            previewAfterEdit(
              state,
              'Semester setup updated: reconcile study around classes',
              state.profile.studyPlanning?.mode === 'flexible'
                ? {}
                : { repairDates: changedBlockDates(state, protectedBefore, protectedMeetings(state)) }
            );
          }

          return {
            courseIds: [...courseIds],
            syllabiSaved,
            syllabiReused,
            meetingsChanged,
            preferencesSaved
          };
        });

        // Remove any blobs that turned out to be reused.
        for (const item of writtenBlobs) {
          if (reusedKeys.has(item.importKey)) {
            await unlink(resolve(store.uploadDirectory, item.blob)).catch(() => {});
          }
        }
        return result;
      } catch (error) {
        // Atomic cleanup: remove all newly written blobs if anything failed.
        for (const item of writtenBlobs) {
          await unlink(resolve(store.uploadDirectory, item.blob)).catch(() => {});
        }
        throw error;
      }
    }
  };
}
