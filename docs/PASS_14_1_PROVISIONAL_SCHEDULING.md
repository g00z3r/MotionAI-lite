# Pass 14.1 — Provisional Scheduling by Default

## Summary of Changes

### 1. Provisional Scheduling by Default (`shared/studyWorkload.ts`, `shared/types.ts`, `server/features/academic/engine.ts`)
- Changed `defaultStudyPlanning.mode` from `'flexible'` to `'timed'` (keeping `optionalReview: false`) so recommended study sessions are automatically placed into meaningful calendar timeslots by default based on availability, upcoming deadlines, workload, class proximity, and student preferences.
- Distinguished **provisional recommendations** (`mode: 'timed'`, `reserved: undefined`) from **confirmed study blocks** (`reserved: true`), and added `userPlaced?: true` on `StudySession` so dragging or resizing a provisional recommendation preserves its preferred placement across recalculations without forcing confirmation.
- Improved timed slot packing in `engine.ts` (`bestPlacement`) and final-week stub prevention in `studyDemand.ts` so timed provisional placement matches the workload forecast with zero starved deadlines (`0` unscheduled minutes on both the 5-course semester and midterm-crunch workload scenarios).
- Kept learning habits (active recall, lecture note review, spaced repetition, drills) separated from primary scheduled calendar work; primary recommendations target meaningful assessments and course study while specific techniques remain contextual tips inside session details.

### 2. Effortless Confirmation, Contender Switching & Calendar Flexibility (`HourlyCalendar.tsx`, `Planner.tsx`, `ProvisionalChangeMenu.tsx`, `App.tsx`, `EventDetails.tsx`, `studyBlocks.ts`)
- Removed the legacy `"Suggested"` dropdown bar above the calendar grid and the redundant `"Unschedule to suggestion"` action in `EventDetails`.
- Added inline controls directly on provisional study blocks (both on the 24-hour Day/Week grid and mobile Agenda rows):
  - **Primary action (`✓`):** single-click/tap immediately confirms the session at its suggested time with no modal, transitioning from dashed to solid with a subtle confirmation animation (`confirmSettle`, respecting `prefers-reduced-motion`) and unobtrusive one-click **Undo**.
  - **Secondary action (`Change`):** opens a compact contextual menu (`ProvisionalChangeMenu`) ranked via `getBlockRecommendations({ date, durationMinutes, excludeSessionId })` allowing the student to substitute another assessment, study another course, convert to general study time, or dismiss the suggestion. Selecting an alternative updates the provisional block immediately while keeping it provisional until confirmed.
- Extended `createStudyBlock`, `updateStudyBlock`, and `getBlockRecommendations` (`shared/services.ts`, `server/core/validation.ts`, `server/features/academic/studyBlocks.ts`) with `reserved?: boolean` and `excludeSessionId?: string`.
- Preserved accurate workload and capacity accounting with zero double-counting: provisional sessions do not count as confirmed reservations or completed work; confirmed dedicated blocks credit reserved effort once; confirmed general blocks union into availability without double-counting; and updates touching only unconfirmed provisional recommendations (without shortfalls or mode switches) apply smoothly as minor updates while confirmed blocks remain protected.

### 3. Visual Distinction Across Themes (`styles.css`, `calendarLayout.ts`)
- Added dedicated semantic tokens (`--ev-provisional-bg`, `--ev-provisional-border`, `--ev-confirmed-bg`, `--ev-confirmed-border`) across **Original**, **Light**, and **Dark** themes:
  - Provisional recommendations render with dashed borders, soft lightly tinted backgrounds, minimal labels, and responsive touch targets (`>= 34px` on mobile/coarse pointers).
  - Confirmed study blocks render with solid borders and slightly stronger colours.

## Verification Results

- **Production build:** `npm run build` (`tsc --noEmit && vite build`) — **PASS**.
- **Test suite:** `npm test` — **102 / 102 PASS** (including `tests/provisional-pass14-1.test.ts`).
- **Adaptation smoke:** `node --import tsx tests/adaptation-smoke.ts` — **4 / 4 PASS**.
- **Evaluators:**
  - `evaluation/evaluate-scheduling.ts`: **PASS** (0 break/deadline violations, 0 churn, 135 min freed on early completion).
  - `evaluation/evaluate-workload.ts`: **PASS** (0 `forecastMissing`, 0 `allocatorUnscheduled`, 0 `checkFit`, 0 `weekendSessions` on full 5-course semester and midterm crunch).
- **Browser walkthroughs (headless Microsoft Edge):**
  - `tests/browser-provisional-pass14-1.ts`: **PASS** (desktop `1440×900` + mobile `390×844`, automatically positioned dashed provisional blocks with no legacy dropdown, single-click `✓` confirmation with solid border transition and no modal, Undo revert, `Change` contextual contender substitution + confirmation, draggable & resizable provisional blocks, dismissal + Undo, distinct provisional vs confirmed appearance across Original/Light/Dark themes, mobile `>= 34px` touch targets, 0 console/page errors, 0 horizontal overflow).
  - `tests/browser-calendar-pass14.ts`: **PASS** (desktop `1440×900` + mobile `390×844`, 0 console/page errors, 0 horizontal overflow).
