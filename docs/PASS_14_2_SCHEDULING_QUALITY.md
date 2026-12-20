# Pass 14.2 — Practical, Sustainable Scheduling Quality & Responsive Calendar Interactions

## 1. Root-Cause Audit Findings

Auditing the Pass 14.1 engine (`engine.ts`, `studyDemand.ts`, `workloadForecast.ts`), planning modes (`Editors.tsx`, `PlanningActions.tsx`, `WorkspacePages.tsx`), and calendar rendering (`HourlyCalendar.tsx`, `EventDetails.tsx`, `styles.css`) against realistic 5-course semesters revealed six concrete root causes:

1. **Derived-gap shrink trap (`engine.ts`):** `bestPlacement` merged manual availability with `derived` campus gaps, never added `derived.start` to candidate start times, and awarded `+2.0` for fitting inside a derived gap — outweighing the `(33 − 18) / 12 = +1.25` duration score. This caused substantial tasks to shrink into 15–18 min fragments inside campus gaps and emit an immediate back-to-back 15 min stub right beside them (`12:05–12:20` + `12:20–12:38`).
2. **Proportional weekly slicing & greedy max-carving (`studyDemand.ts`, `engine.ts`):** `Math.ceil(size * throughWeek / all)` produced odd 15–25 min weekly slivers, while `desired = min(available, preferredLength, studyPurpose[purpose].minutes)` left 15 min remainders (e.g., 80 min split into `65m + 15m`; 100 min split into `85m + 15m`; 200 min into `65 + 55 + 65 + 15`). On the full 5-course Fall 2026 semester, **38 of 119 sessions (32%) were fragmented under 30 min** with 5 same-day same-task splits.
3. **Clustering onto already-busy days (`engine.ts`):** An unconditional `+2` bonus for already-occupied days (`day.sessions.length && !sameTask ? 2 : 0`), a `+9` reverse-chronological max-flow bonus (`forecastDays`), and no soft penalty for daily fixed class/work load (`busyMinutes`) or back-to-back zero-break switches caused multiple short blocks to stack on heavy days while lighter weekdays remained open.
4. **User-placed repair overwrite (`engine.ts`, `studyBlocks.ts`, `services.ts`):** `repairDates` checked regular weekly availability instead of `occupied` for student-created/user-placed blocks, displacing non-overlapping custom blocks when an unrelated commitment was added on the same day. Toggling display-only preferences could also unnecessarily trigger plan regeneration.
5. **Confusing mutually exclusive planning modes (`Editors.tsx`, `PlanningActions.tsx`):** Settings and the first-plan dialog still forced students to choose among three mutually exclusive philosophies (*Provisional calendar suggestions* / *Daily suggestions* / *Manual only*).
6. **Inaccessible small/narrow calendar blocks (`HourlyCalendar.tsx`, `styles.css`):** Blocks `< 30 min` hid `.resize-event` completely; on 30 min blocks (`26px` tall), `.resize-event` (`min-height: 24px`) covered 92% of the block; hardcoded `padding-inline-end: 82px` (104px on mobile) crushed titles to `0px` in narrow Week columns and multi-lane overlaps; and `EventDetails` lacked a `Change task` contender fallback.

## 2. Implemented Changes

### Scheduling Intelligence & Meaningful Sessions (`server/features/academic/engine.ts`, `server/features/academic/studyDemand.ts`)
- **Daily academic load & multi-day balancing:** Track `day.busyMinutes` (classes + commitments + timed exams) alongside `day.used`, replace the `+2` busy-day clustering bonus with convex load penalties when adding additional sessions to already-loaded days, strengthen same-day subject-switching and same-task penalties, and add soft natural-breather and consecutive-streak (`> 90 min`) scoring without breaking tight single-window feasibility.
- **Meaningful session lengths without artificial inflation:** Round non-final weekly chunks in `studyDemand.ts` to clean 5-minute increments and defer tiny sub-30-minute slivers on substantial tasks (`>= 45 min`) when future weeks have capacity, while preserving exact total task minutes and keeping genuinely short tasks (e.g., 20 min quizzes) untouched. In `engine.ts`, absorb small stubs into clean sessions within `preferredSessionMinutes`, generate balanced multi-session splits (e.g., `50 + 50` instead of `85 + 15`), heavily penalize tiny fragments unless capacity genuinely requires them, add `derived`/class-adjacent/post-breather/15-min-aligned candidate starts, and consolidate adjacent same-assessment provisional timed blocks within `preferredSessionMinutes`.
- **User ownership protection (`engine.ts`, `studyBlocks.ts`, `services.ts`):** Preserve `general`, `dedicated`, and `userPlaced` blocks during `repairDates` whenever they do not overlap `occupied` fixed events; mark explicitly created provisional study blocks `userPlaced: true`; and avoid unnecessary schedule churn when toggling Today display preferences.

### Simplified Planning Modes & Safe Migration (`shared/types.ts`, `shared/studyWorkload.ts`, `server/core/validation.ts`, `Editors.tsx`, `PlanningActions.tsx`, `WorkspacePages.tsx`, `Planner.tsx`, `App.tsx`)
- Replaced the three mutually exclusive radio modes in Settings and the first-plan dialog with one coherent default experience:
  - **Automatically suggest study times on my calendar** (ON by default; toggling OFF disables automatic scheduling via `mode: 'on-request'`).
  - **Show unscheduled recommendations in Today** (`StudyPlanning.unscheduledSuggestions`, optional; displays non-duplicate ranked recommendations in Today with `Add block` and `Report` actions).
  - Manual general and dedicated study blocks always remain available.
- Added safe migration helpers (`autoSchedulingEnabled`, `todaySuggestionsEnabled`): existing `mode: 'flexible'` records continue working without mutating saved sessions or reservations and automatically preserve Today recommendations until updated.
- Wired inline provisional `Confirm` / `Change` / `Dismiss` actions directly into Today's calendar list.

### Responsive Calendar Block Interactions (`HourlyCalendar.tsx`, `ProvisionalChangeMenu.tsx`, `EventDetails.tsx`, `styles.css`)
- Added `ResizeObserver`-measured block width + chronological height adaptive density tiers (`full`, `compact`, `micro`) without distorting the 24-hour linear scale (`hourHeight = 56px`):
  - **Full (`>= 46px` tall, `>= 150px` wide):** Full title, time label, `Change` pill + `✓` confirm button.
  - **Compact (`>= 26px` tall, `>= 82px` wide):** Concise title, recognizable `⇄` icon + `✓` confirm button.
  - **Micro (`< 26px` tall or `< 82px` wide):** Abbreviated label + ultra-compact inline controls inside a flex row (zero overlap against text, zero overflow beyond block bounds).
- Replaced hardcoded `padding-inline-end: 82px` + absolutely positioned controls with a flex `.time-event` layout so controls can never collide with block titles.
- Enabled `.resize-event` for **all** resizable blocks (including 15-minute blocks) with an enlarged `10px` invisible hit zone anchored at the bottom border (`bottom: -5px`), leaving the upper block body and controls unobstructed.
- Added edge-aware `ProvisionalChangeMenu` alignment (`align-left` on Mon/Tue columns, `open-upward` in evening hours) and a `Change task` contender list inside `EventDetails` for full keyboard/mobile/narrow-lane accessibility.

## 3. Before-vs-After Human-Centered Evaluation (`evaluation/evaluate-scheduling.ts`)

Identical workloads evaluated on the Pass 14.1 engine (`Before`) vs. the Pass 14.2 engine (`After`):

| Scenario | Sessions | Fragmented (`<30m`) | Same-day splits | Peak study / academic (min) | Max consec. (min) | Break hits | Subject switches | Free days | Unsched. / Churn |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Quiet week (5-course start) | 1 → 1 | 0 → 0 | 0 → 0 | 30/240 → 30/210 | 30 → 30 | 0 → 0 | 0 → 0 | 6 → 6 | 0 / 0 |
| Clustered Friday deadlines | 10 → 9 | **3 → 0** | 0 → 0 | **145/475 → 115/460** | 75 → 75 | 0 → 0 | **5 → 4** | 2 → 2 | 0 / 0 |
| Midterm period (irregular shifts) | 26 → 22 | **10 → 0** | **1 → 0** | 175/380 → 175/380 | **130 → 80** | **5 → 1** | **12 → 9** | 8 → 8 | 0 / 0 |
| Fragmented availability | 18 → 15 | **6 → 0** | **2 → 1** | **150/150 → 125/125** | **90 → 80** | **3 → 0** | **6 → 4** | 4 → 4 | 0 / 0 |
| **Full 5-course semester (Fall 2026)** | **119 → 104** | **38 → 2 (-95%)** | **5 → 0** | 163/490 → 165/480 | 80 → 80 | **9 → 0** | **49 → 41** | **46 → 49** | **0 / 0** |
| Legacy: difficult concurrent | 13 → 11 | **3 → 0** | 0 → 0 | **150 → 135** | 70 → 70 | 0 → 0 | **8 → 5** | 2 → 1* | **85→80** / 0 |
| Legacy: severely insufficient | 2 → 1 | **2 → 0** | 0 → 0 | 45 → 45 | 25 → 45 | 0 → 0 | **1 → 0** | 6 → 6 | 575 / 0 |

*\*Documented trade-offs:*
- On the legacy `difficult courses and concurrent deadlines` fixture (where weekends are NOT protected rest days and Mon–Fri reach 130–135 min/day against a 150 min cap), the engine placed one clean 55 min Sunday session (`weekend: 0 → 1`, `freeDays: 2 → 1`) rather than stuffing three 15–20 min fragments onto saturated weekdays, reducing unscheduled work (`85 → 80`), peak day (`150 → 135`), subject switches (`8 → 5`), and shortest session (`15 → 55 min`). Whenever weekends are protected rest days (e.g., Fall 2026), weekend sessions remain `0`.
- On the legacy `wide windows, no imminent deadlines` optional-review fixture, removing the `+2` busy-day clustering bonus spread the 6 optional 15–30 min review sessions across 5 weekdays (`days: 3 → 5`, `switches: 3 → 1`, `peak: 55 → 45`).
- In `evaluation/evaluate-workload.ts`, two-week stress allocation median rose slightly from `47.2 ms` to `63.4 ms` (`87.5 ms` max across 80 tasks) due to evaluating clean class-adjacent and post-breather start candidates; full-term Fall 2026 planning remained ~`33 ms`.

## 4. Verification Results

- **Production build:** `npm run build` (`tsc --noEmit && vite build`) — **PASS**.
- **Test suite:** `npm test` — **105 / 105 PASS** (including `tests/scheduling-quality-pass14-2.test.ts`).
- **Adaptation smoke:** `node --import tsx tests/adaptation-smoke.ts` — **4 / 4 PASS**.
- **Evaluators:**
  - `evaluation/evaluate-scheduling.ts`: **PASS** (`0` deadline violations, `0` churn across all 11 scenarios; 95% reduction in fragmented sessions on full 5-course semester).
  - `evaluation/evaluate-workload.ts`: **PASS** (`0` `forecastMissing`, `0` `allocatorUnscheduled`, `0` `checkFit`, `0` `weekendSessions` on full 5-course semester and midterm crunch).
- **Browser walkthroughs (headless Microsoft Edge):**
  - `tests/browser-scheduling-pass14-2.ts`: **PASS** (desktop `1440×900` + mobile `390×844`; verified simplified Settings toggles with zero legacy 3-way radios, optional Today unscheduled recommendations, 15 min & 30 min blocks in Day and Week views with unobstructed enlarged resize handles, non-overlapping controls, left-edge safe Change menu, Confirm + Undo, dense 2-lane overlap with `EventDetails` `Change task` fallback, accessible resize of a 15 min block to 30 min without distorting chronological scale, 0 console/page errors, 0 horizontal overflow).
  - `tests/browser-provisional-pass14-1.ts`: **PASS** (desktop `1440×900` + mobile `390×844`, Original/Light/Dark themes, 0 errors, 0 overflow).
  - `tests/browser-calendar-pass14.ts`: **PASS** (desktop `1440×900` + mobile `390×844`, 0 errors, 0 overflow).
