# Pass 14 — Flexible Academic Calendar & Intelligent Planning Engine

## Summary of Architectural Changes

### 1. Live Calendar & Shared Clock Architecture (`shared/clock.ts`, `server/core/store.ts`, `App.tsx`, `WorkspacePages.tsx`)
- Workspaces default to the student's real local date and time in `StudentProfile.timezone` (`clock.mode === 'live'`).
- Automatic day rollover: the UI polls `resolveClock` every 30s in live mode and invalidates the workspace context query when the local date advances past `s.today`.
- Current-time indicator (`now-line`) and a functional `Today` button on the Calendar toolbar use the shared clock.
- Added a separate developer/debug clock (`setSimulatedClock({ now: Timestamp | null })`) accessible from Settings → **Developer & debug clock** and surfaced via a clear **Simulated clock** banner with a one-click **Reset to live** action whenever active.
- Historical and future semesters remain accessible without mutating the actual current date; Calendar initially opens on `initialCalendarDate(today, semester)` when `today` lies outside the viewed semester's bounds.

### 2. Natural 24-Hour Calendar Interactions (`HourlyCalendar.tsx`, `Planner.tsx`, `App.tsx`, `styles.css`)
- Replaced locked focused-hour ranges with a full 24-hour scrollable local-time timeline (`00:00`–`24:00`) positioned initially near the current time or earliest visible block without locking out any hour of the day.
- Single click (or mobile tap) on empty calendar space selects and focuses that time slot with a contextual action bar (`+ Study block`, `+ Event`, `Clear`) instead of immediately opening a creation dialog.
- Deliberate creation is supported via double-click, vertical drag-selecting across a range, the contextual slot bar, or the `Add to calendar` menu.
- Study blocks are draggable across both dates and times and resizable from the bottom handle; ordinary direct edits (create, move, resize, convert, remove) apply immediately with a one-click **Undo** toast rather than forcing an approval dialog, while fixed commitments, classes, deadlines, and past/completed history remain protected.

### 3. Flexible Study Block Architecture (`server/features/academic/studyBlocks.ts`, `EventDetails.tsx`, `PlanningActions.tsx`, `StudyReport.tsx`)
- Unified three concurrent planning forms on `StudySession` and the shared workload/capacity model without double-counting:
  1. **General study blocks** (`blockKind: 'general'`): time reserved for academic work without a mandatory course or assessment. `getBlockRecommendations` ranks upcoming tasks fitting the block using the shared `workloadModel` and `forecastWorkload` services.
  2. **Dedicated study blocks** (`blockKind: 'dedicated'`): time explicitly assigned to a course and optional assessment, with optional weekly recurrence (`seriesId`).
  3. **Unscheduled recommendations** (`mode: 'flexible'`): day-level suggestions without a fixed calendar reservation.
- Students can convert freely between General → Dedicated → General → Unscheduled recommendation, move/resize blocks, and report which assessment they worked on inside a general block.
- Capacity accounting: valid general study blocks are unioned into forecast availability slots (never double-counting time already inside weekly availability, and never falsely subtracting reserved study time as unavailable). Reserved blocks never count as completed work until explicitly reported.

### 4. Natural Scheduling Intelligence & Simplified Language (`engine.ts`, `shared/studyWorkload.ts`, `calendarLayout.ts`)
- Enhanced `bestPlacement` to reward timed study placed naturally before or after relevant course classes (in addition to class gaps, preferred windows, spacing, workload intensity, and protected days/evenings) while preserving student-reserved general and dedicated blocks.
- Simplified primary calendar labels (`Study time`, `Exam prep`, `Assignment work`, `<Course> study`, `<Assessment> preparation`) and kept specific learning techniques (active recall, spaced practice) as optional tips inside session details.

### 5. Onboarding Cleanup & MATH 2LA3 Tabular Alternative Grading Scheme (`OnboardingFlow.tsx`, `UnifiedAcademicReview.tsx`, `syllabusGradingPolicy.ts`, `syllabusInterpreter.ts`)
- Defaulted `useSemesterDatesForTimetable` to `true` for ordinary weekly timetable recurrence so cleanly imported timetables proceed automatically without a redundant confirmation hurdle while keeping manual editing and recurrence overrides accessible.
- Investigated the unresolved alternative grading-scheme recognition failure against the actual `MATH 2LA3.pdf` syllabus:
  - **Root cause:** `MATH 2LA3.pdf` presents `Evaluation | Option A | Option B` as a horizontal multi-column table rather than vertically stacked `Option A:` / `Option B:` blocks. Pass 1 missed the table and fell through to Pass 2, which also picked up prose relief sentences on page 7 (`"Its 15% transfers to the final..."`, `"60%. These are the Option B weights..."`), producing a 140% sum, fake weight conflicts on Midterms/Final, and a bogus 60% assessment.
  - **Fix:** Added a general tabular multi-scheme column parser (`Pass 0`) and prose-clause guards in `syllabusGradingPolicy.ts` plus sentence-fragment filtering in `syllabusInterpreter.ts`.
  - **Verified on actual `MATH 2LA3.pdf`:** Extracts executable `Option A` (10% best 5 of 6 assignments + 45% 3 midterms @ 15% + 45% final = 100%) and `Option B` (10% best 5 of 6 assignments + 30% best 2 of 3 midterms + 60% final = 100%) with `selection: "highest"`, zero conflicting assessments, and accurate `evaluateCourseGrade` execution.

## Verification Results

- **Production build:** `npm run build` (`tsc --noEmit && vite build`) — **PASS**.
- **Test suite:** `npm test` — **100 / 100 PASS** (including `tests/calendar-pass14.test.ts`).
- **Adaptation smoke:** `node --import tsx tests/adaptation-smoke.ts` — **4 / 4 PASS**.
- **Evaluators:**
  - `evaluation/evaluate-interpretation.ts --include-holdout`: **23 / 23 (100%)** complete-document correct, **0** unnecessary onboarding actions.
  - `evaluation/evaluate-scheduling.ts`: **PASS** (0 break/deadline violations, 0 churn, 135 min freed on early completion).
  - `evaluation/evaluate-workload.ts`: **PASS** (0 `forecastMissing`, 0 `allocatorUnscheduled`, 0 `checkFit`, 0 `weekendSessions` on full 5-course semester).
- **Browser verification (headless Microsoft Edge):**
  - `tests/browser-calendar-pass14.ts`: **PASS** (desktop `1440×900` + mobile `390×844`, simulated clock banner & Reset to live, debug clock in Settings, 24h timeline, `Today` button, single-click slot focus without modal, general study block creation, ranked recommendations, General ↔ Dedicated conversion, one-click Undo, 0 console/page errors, 0 horizontal overflow).
  - `tests/browser-onboarding-regression.ts`: **PASS** (fresh draft, stale IndexedDB auto-refresh, reimported document, 0 console/page errors).

## Known Limitations
- On `MATH 2LA3.pdf`, the multi-column `Assignment | Release | Due (Friday, 11:59 p.m.)` table still leaves individual `Assignment 1`–`Assignment 6` due dates unset (`null`) because two dates appear on the same row; alternative grading-scheme extraction and execution are fully resolved, while two-date release/due table columns remain tracked for future syllabus parser refinement.
- Touch-drag resizing on physical mobile touchscreens remains unverified; mobile users can tap any block to open `EventDetails` and use `Move / resize`, `Convert`, or `Remove`.
