# Pass 13A — Unified Semester Onboarding

## Overview

Pass 13A redesigns MotionAI's semester creation experience so that semester date setup, timetable import, and bulk syllabus import operate as one continuous, cohesive workflow backed by a shared persistent semester draft and a single atomic commit.

## Before vs. After Workflow

| Aspect | Before Pass 13A (Pass 12) | After Pass 13A |
| --- | --- | --- |
| **Onboarding sequence** | 1) Upload syllabi → 2) Review & commit syllabi to Store → 3) Separate TimetableImport & commit → 4) Preferences → 5) Calendar | 1) Semester setup → 2) Timetable → 3) Syllabi → 4) Unified academic review → 5) Preferences → 6) Finish (Calendar) |
| **Shared draft state** | Disconnected: syllabi were committed before timetable was even uploaded; no shared cross-source draft | One persistent `UnifiedSemesterDraft` in IndexedDB (`unified:<semesterId>`) storing both timetable and syllabus files, extracted results, manual classes, conflict resolutions, preferences, and active stage |
| **Cross-source course matching** | Timetable matched saved courses only after syllabi had already been committed; reverse order could leave placeholder course names (`course.name === course.code`) | Deterministic code normalization (`timetableCodeKey`) merges timetable and syllabus courses in either order (`MATH 2FM3`, `MATH-2FM3`, `COMPSCI2XC3`, etc.) and enriches placeholder names from syllabi |
| **Class-time review** | Students confirmed class times in syllabus review and again in timetable review | Consistent class times across timetable and syllabus reconcile automatically; genuine disagreements surface once as a `class-conflict` with dual source excerpts (`From your timetable` + `From your syllabus`) |
| **Backward navigation & reload** | Committed syllabi could not be undone by stepping back; timetable files did not persist across reload | Lossless backward/forward navigation across all stages, file replacement/removal, and full IndexedDB recovery on page reload |
| **Commit atomicity** | Sequential per-syllabus `confirmSyllabus` calls followed by separate `confirmTimetable` | Single atomic `commitSemesterOnboarding` transaction (`Store.mutate`) with full pre-validation, blob cleanup on failure, idempotent retries, and zero automatic study sessions |
| **Existing semesters** | Standalone syllabus and timetable imports in Courses | Preserved intact (`Import syllabi` and `Import timetable` in Courses remain available) |

## Architectural Decisions

1. **Shared pure reconciliation engine (`shared/semesterDraft.ts`):**
   - `reconcileSemesterDraft` deterministically groups timetable meetings and syllabus extractions into unified courses by normalized course code (`timetableCodeKey`), regardless of upload order.
   - Auto-reconciles matching class times and incomplete syllabus class stubs satisfied by the timetable.
   - Detects genuine class-time conflicts (including section mismatches where the timetable has one section and the syllabus defaulted to another), cross-course class overlaps, timetable OCR/grid uncertainties, out-of-term syllabus class bounds, and blocking syllabus `ResolutionTask`s into one prioritized `UnifiedReviewItem[]` queue.
   - `prepareUnifiedCommitData` emits sanitized syllabus drafts (excluding reconciled or conflict-superseded syllabus class activities) and timetable meetings so the final commit produces zero duplicate courses or class series.
2. **Atomic idempotent backend commit (`server/features/academic/semesterOnboarding.ts`):**
   - Reuses `saveReviewIntoState` (from `syllabusReview.ts`) and `planImport` (from `timetableImport.ts`) inside a single `store.mutate` transaction, avoiding any duplicate domain logic or alternate scheduler.
   - Enriches timetable-created placeholder course names (`key(course.name) === key(course.code)`) when a syllabus supplies the real course title (both in `commitSemesterOnboarding` and standalone `confirmSyllabus`).
   - Validates all syllabus bytes and `importKey` hashes before writing blobs; unlinks all newly written blobs if any validation or conflict check fails.
   - Recognizes retries when all `importKey` receipts and `timetableSources` are already present, making completion strictly idempotent.
   - Bumped `apiVersion` in `shared/runtime.ts` to `'8'`.
3. **Persistent multi-source IndexedDB draft (`src/features/academic-ui/syllabusDraftStorage.ts`):**
   - Stores `SavedUnifiedOnboardingDraft` under `unified:<semesterId>` including original `File` blobs for both timetable and syllabus uploads so reloading at any stage restores the exact step, files, extractions, manual classes, conflict resolutions, and preferences.
4. **Focused UI components (`OnboardingFlow.tsx`, `UnifiedAcademicReview.tsx`):**
   - Keeps `mode === 'import'` as the standalone bulk syllabus importer for existing semesters (`Courses -> Import syllabi`).
   - Reuses `ResolutionQuestion`, `FocusedSyllabusEvidence`, `TimetableImage`, `SyllabusSourcePage`, and `SyllabusReview` (with `draftOnly` mode so deep edits stay inside the unified draft until Finish).
   - Preserves Motion's existing three-theme system (`Original`, `Light`, `Dark`) and responsive layout down to `390px`.

## Verification Results

- **Production build:** `npm run build` (`tsc --noEmit && vite build`) — **PASS**.
- **Test suite:** `npm test` — **87/87 PASS** (including 3 new Pass 13A integration tests in `tests/onboarding-pass13a.test.ts` covering 5-course timetable+syllabus unification with differently formatted codes, consistent class reconciliation, idempotent retry, conflicting class times with dual evidence and bidirectional resolution, syllabi-only, timetable-only, standalone reverse-order name enrichment, atomic rollback with upload blob cleanup, and existing-semester preservation).
- **Adaptation smoke:** `node --import tsx tests/adaptation-smoke.ts` — **PASS** (all 4 HTTP checks).
- **Evaluators:**
  - `evaluation/evaluate-syllabus.ts` (8-document corpus): **75/75** assessment true positives, **0** missed/unmatched, **6/6** groups, **11/11** child links, **9/9** recurrences, **15/15** office entries.
  - `evaluation/evaluate-scheduling.ts`: **PASS** (0 deadline/break violations across all scenarios).
  - `evaluation/evaluate-workload.ts`: **PASS** (5-course semester: 0 forecastMissing, 0 allocatorUnscheduled, 0 checkFit/tight/provisional).
- **Browser walkthroughs (desktop `1440×900` & mobile `390×844` on isolated empty workspace):**
  - Verified full 6-stage flow (`Semester setup → Timetable → Syllabi → Academic review → Preferences → Finish`), ICS timetable upload, bulk syllabus upload with `Matches timetable` badges and isolated `corrupted.pdf` recovery, page reload on Stage 4 restoring the complete unified draft, dual-source `MATH 2FM3` class-time conflict resolution, lossless backward/forward navigation between Stages 4 and 5, atomic commit landing on Calendar with **0** automatic study sessions, enriched course names in Courses, and standalone `Import syllabi` / `Import timetable` preserved.
  - Verified mobile (`390×844`) across Stages 1–6 (including manual class entry) with **0** horizontal overflow (`375px <= 390px`) and **0** console/page errors.
  - **Bug caught and fixed during browser walkthrough:** Removing an unrelated failed syllabus file (`corrupted.pdf`) initially cleared all `conflictResolutions`, resetting an already-resolved conflict on another course. Scoped `removeSyllabusFile` and `replaceSyllabusFile` to clear only resolutions belonging to the removed/replaced `itemId`, then re-verified build, tests, and smoke suite.

## Interpretation Weaknesses Discovered (For Passes 13B & 13C)

In accordance with Pass 13A scope boundaries, these parser weaknesses were **not** patched or concealed; they are documented here for Passes 13B and 13C:

1. **ISO date `MM-DD` misread as time range in syllabus assessments:** A syllabus line containing an ISO date such as `- Project 1: 2026-10-15 (50%)` caused the syllabus parser to interpret `10-15` as a `10:00–15:00` assessment time window (`start`/`end`), which in turn triggered a false class-overlap conflict with a Thursday class on `2026-10-15`. Dates with day > 24 (e.g. `2026-11-30`) did not trigger this.
2. **Hyphenated and lowercase course codes on syllabus cover lines:** Plain-text syllabus headers using hyphenated or lowercase course codes (e.g., `MATH-2FM3: Financial Mathematics`, `math-2fm3: ...`) returned `courseCode: null` in `importSyllabus`, whereas `MATH 2FM3: ...` parsed cleanly.
3. **Specific alphanumeric code patterns missed:** `HIST 2H03: Course Title` returned `courseCode: null` while `MATH 2FM3`, `COMPSCI 2XC3`, `STATS 2D03`, `ECON 2G03`, and `PHIL 2B03` all extracted cleanly.
4. **24-hour / meridiem-less class time ranges in plain-text syllabi:** `Lectures: Tuesday 11:30-12:20 in MDCL 1305` did not extract a schedule unless AM/PM was included (`Tuesday 11:30 AM - 12:20 PM`).

## Remaining Limitations & Recommendations for Pass 13B

- **Syllabus parsing generalization (Pass 13B):** Address the four parser weaknesses listed above (ISO date vs. time-range disambiguation, hyphenated/lowercase cover codes, `HIST 2H03`-style code patterns, and meridiem-less class time ranges) with regression fixtures.
- **Cross-source syllabus-to-timetable section disambiguation:** When a syllabus lists multiple sections (e.g. C01, C02, C03) and the timetable clearly identifies the student's enrolled section (e.g. C02), Pass 13B/13C can automatically pre-select the matching syllabus section and suppress non-matching sections.
- **Native screenshot paste in real-device mobile browsers:** Desktop clipboard paste and file/photo pickers are wired into Stage 2; physical iOS Safari and Android photo pickers remain to be verified on hardware.
