# Pass 9 — First-Time Experience, Accessibility & Interface Simplification

## Overview

Pass 9 audits Motion from the perspective of a student seeing the application for the first time with an empty workspace, then streamlines onboarding, settings, navigation, visual hierarchy, accessibility, and theming without removing any underlying academic intelligence, workload forecasting, syllabus safeguards, or scheduling capabilities.

## 1. New-User Audit Findings (Before Pass 9)

Evaluating a genuinely empty workspace revealed six major usability barriers:

1. **Disorienting empty landing:** An empty semester opened on `Today` with `Daily check-in` and `Report study` buttons, an empty calendar column, an empty deadlines column, and a single banner linking to `Courses` rather than an onboarding flow.
2. **High-friction single-file syllabus setup:** Importing four courses required repeating a 5–7 step single-file wizard four separate times (30+ clicks and 15+ forced prompts, including prompts for optional/unannounced items).
3. **Unwanted automatic study sessions:** Newly created semesters defaulted to `studyPlanning.mode = 'flexible'` and `previewAfterEdit` ran whenever `studyPlanning` existed, silently populating flexible study sessions as soon as syllabi or preferences were saved—before the student had even seen their classes and deadlines or chosen a scheduling style.
4. **Settings overload:** Opening `Settings` confronted every student immediately with a long vertical stack including a 7-day × 3-dropdown availability matrix, internal terms (`Flexible by day`, `Use class gaps on`, `Preferred review limit`), and nested disclosures.
5. **Visual clutter across screens:** Up to five simultaneous top notices on `Today`, redundant toolbar buttons on `Calendar`, auto-expanded secondary sections in `Courses`, and color-only attention indicators (`needs-attention` dot).
6. **Lost visual identity:** Pass 4 replaced Motion's original purple-tinted identity (`#7565d8` / `#edeafa` / `#f0edfb` from commit `0219539`) with generic slate-blue (`#3567b8`).

## 2. Rebuilt Onboarding Flow (4 Steps, Minimum Effort)

Implemented in [OnboardingFlow.tsx](../src/features/academic-ui/OnboardingFlow.tsx) and wired into [App.tsx](../src/features/academic-ui/App.tsx):

1. **Step 1 — Upload syllabi:** Bulk drag-and-drop or multi-file picker (`<input type="file" multiple accept=".pdf,.docx,.txt">`) with a clean styled CTA, optional collapsed semester-date & year-inference controls, and discreet secondary paths (`Add a course manually`, `Skip to empty calendar`). Also resumes any saved IndexedDB draft for the active semester.
2. **Step 2 — Review extracted courses:**
   - Processes each uploaded file independently through the existing read-only `importSyllabus` pipeline.
   - Displays per-course cards with explicit text status badges (`Reading`, `Ready`, `Needs attention`, `Could not read`, `Saved`).
   - Failed files (e.g., corrupted or scanned PDFs) stay isolated with individual recovery controls (`Retry`, `Enter details manually from PDF`, `Remove`) without blocking valid courses.
   - Prioritizes only genuine setup blockers (missing course code/name, duplicate course code, out-of-term class bounds requiring `extendSemester`, or conflicting candidate dates/weights). Undated, unannounced, optional, or grouped items remain safely unresolved and accessible later in `Courses`.
   - Presents extracted classes and deadlines concisely with an explicit per-course class-time confirmation checkbox, expandable item preview, and one-click `"Inspect source & edit"` opening the full source-linked [SyllabusReview.tsx](../src/features/academic-ui/SyllabusReview.tsx) (PDF canvas / formatted DOCX preview, evidence passage jumps, merge tools, contacts, notes).
   - Saves ready courses sequentially through the existing atomic `confirmSyllabus` service, fetching the latest context revision between saves so multi-course batches never fail with false `STALE_REVIEW` conflicts, and automatically assigns distinct course colors from the shared palette (`nextCourseColor` in [shared/studyWorkload.ts](../shared/studyWorkload.ts)).
3. **Step 3 — Optional preferences:** A single concise screen offering quick starting study hours (`Set up later in Settings`, weekday mornings/afternoons/evenings), weekly pace preset, and best focus time of day, with a one-click **`Skip for now`** path.
4. **Step 4 — Enter the semester calendar:** Lands directly on `Calendar` displaying confirmed classes and deadlines with **zero automatically created study sessions**.

### Measured Effort (Empty Workspace + 3 Syllabi + 1 Failed File)
- **Required interactions to reach a usable semester calendar:** 4 focused actions (select files -> remove failed file & confirm class times -> click `Save 3 courses & continue` -> click `Skip for now`).
- **Required decisions for valid syllabi with clear metadata:** Confirming class times (optional; skipping still saves courses) and optionally picking study hours.

## 3. No Automatic Study Sessions & Contextual Opt-In

- **Server safeguard ([server/features/academic/services.ts](../server/features/academic/services.ts)):** `previewAfterEdit` now only auto-proposes/auto-settles when a semester already has an active study plan (`state.sessions.length > 0 || state.proposals.some(p => p.status === 'applied' && p.changes.length > 0)`). Confirming syllabi, saving courses/assessments, adding commitments, or saving onboarding preferences in a new semester never creates study sessions or pending study proposals.
- **Established users protected:** Populated workspaces (including the seeded demo and existing student databases) already satisfy the active-plan check and keep all existing sessions, logs, and planning preferences untouched.
- **Independent workload outlook ([Workload.tsx](../src/features/academic-ui/Workload.tsx)):** `getWorkloadOutlook` operates read-only without any booked sessions. When a student skips setting study hours during onboarding, `WorkloadSummary` shows a calm workload overview (item count + total estimated hours + link to `Settings`) instead of false-alarm shortage warnings, while preserving the expandable per-assessment breakdown.
- **Contextual invitation ([Planner.tsx](../src/features/academic-ui/Planner.tsx), [WorkspacePages.tsx](../src/features/academic-ui/WorkspacePages.tsx), [PlanningActions.tsx](../src/features/academic-ui/PlanningActions.tsx)):** After entering a semester with courses and zero study sessions, a calm, dismissible banner invites the student to **Explore study planning**. The exploration dialog explains `Daily suggestions`, `Scheduled blocks`, and `Manual only` in plain language, offers quick starting study hours if none are set, and previews concrete changes in `ProposalReview` before anything is added to the calendar.

## 4. Progressive Disclosure & Simplified Settings

| Screen | Primary / Always Visible | Progressively Disclosed / Contextual |
|---|---|---|
| **Top bar** | Brand, active semester switcher (with `+ New semester…`), 5 nav destinations, `Quick actions` (`Ctrl K`) | New-semester dialog, Quick actions search |
| **Today** | At most one prioritized contextual notice, calm `WorkloadSummary`, today's calendar & upcoming deadlines | `Daily check-in` button (only when today has planned study), expandable workload breakdown, `Daily summary` disclosure, `View last calendar update` |
| **Calendar** | Date navigation, `Day/Week/Month/Agenda`, `Add to calendar`, `Display` popover | Event filters, `Study hours overlay`, and `Show full 24 hours` grouped inside `Display ▾` (with `Escape` & outside-click close); `Start study timer` hidden on empty semesters |
| **Courses** | `Import syllabi` (primary), `Add manually` (secondary), course list, focused section tabs | `Items awaiting dates or weights (N)`, `Assessment groups (N)`, `Class cancellations and breaks`, `Office hours`, `Upload document` collapsed by default with counts |
| **Progress** | 3-tile summary strip (weekly reported time, completed sessions, weighted average), weekly study & pending grades | Per-course breakdown and graded history in disclosures |
| **Settings** | **Theme** (Original / Light / Dark), **Study planning** (plain-language radio cards + weekly pace + focus time), compact 7-day **Weekly study hours** summary strip | `Edit weekly study hours and campus gaps`, `Protected time & daily limits`, `Variable work schedule`, `Advanced planning & profile` (name, session length, exam lead days, breaks, optional review), `Semester dates, breaks & new term` |

All configurable settings from Passes 1–8 remain intact and save atomically through the existing `saveStudyPreferences`, `updateSemester`, `createSemester`, and `saveTeachingException` services.

## 5. Structural Accessibility

- **Keyboard & focus:** Skip link (`Skip to main content`), `h1` focus on route transitions, native `<dialog>` modal focus trap and opener restoration, `Escape` + outside-click dismissal with focus return on calendar popovers (`planner-menu`), semantic radio-card `<fieldset>` controls for Theme and Planning Style, accessible `day-pill` checkboxes with full screen-reader day names (`<span className="sr-only">Monday</span>`).
- **Never color alone:** Explicit text status badges (`Ready`, `Needs attention`, `Could not read`, `On track`, `Needs time`, `Tight week`, `Workload overview`), explicit `(Needs times)` tag replacing the unlabeled orange dot on Course Timetable tabs, and distinct calendar border styles + category labels (`Due`, `Lecture`, `Suggested`, `Reported`, `Missed`).
- **Accessible targets & motion:** Relative `rem` typography/spacing, `≥ 2.35rem` primary button height, full `prefers-reduced-motion: reduce` support, and verified zero horizontal overflow at `390px` mobile width.

## 6. Restored Visual Identity & Three-Theme System

Implemented in [theme.ts](../src/features/academic-ui/theme.ts), [index.html](../index.html), and [styles.css](../src/features/academic-ui/styles.css):

- **Original (default for new users):** Restores Motion's purple-tinted identity (`#f5f4fa` paper, `#ffffff` surfaces, `#6250c4` primary purple accent with `6.3:1` white-text contrast, `#efecfc` lavender active tints, `#221f33` primary ink, `#59526e` muted ink).
- **Light:** Restrained neutral light (`#f4f5f7` paper, `#2c5da6` calm blue accent, high-contrast muted slate ink).
- **Dark:** Restrained graphite dark (`#15171b` paper, `#1e2127` surface, `#8fa4e8` soft periwinkle accent, `#eaeef4` primary ink).
- **Preference preservation:** Existing users with `localStorage['motion-appearance']` set to `light` or `dark` keep their selection; legacy `system` values continue tracking `prefers-color-scheme` live until the user picks a theme explicitly. PDF and DOCX source previews retain fixed paper/ink tokens across all three themes.

## 7. Verification Results

- **Build:** `npm run build` (`tsc --noEmit && vite build`) — **PASS**.
- **Unit & integration tests:** `npm test` — **68/68 PASS** (0 failed, 0 skipped), including 3 new tests in [tests/onboarding-pass9.test.ts](../tests/onboarding-pass9.test.ts) verifying empty-workspace bulk onboarding with zero auto-populated study sessions, independent read-only workload forecasting, explicit plan opt-in, established-semester preservation, and distinct course color rotation.
- **Adaptation smoke:** `node --import tsx tests/adaptation-smoke.ts` — **PASS** (all 4 HTTP integration checks).
- **Evaluators:** `evaluation/evaluate-scheduling.ts` and `evaluation/evaluate-workload.ts` — **PASS** (realistic 5-course semester: `0` forecastMissing, `0` allocatorUnscheduled, `0` false check-fit/tight/provisional flags).
- **Live browser student-experience evaluation:**
  - **Empty workspace (`MOTION_EMPTY_WORKSPACE=1`, isolated DBs on ports `4191` & `4193`):** Verified default `Original` purple theme, styled bulk dropzone, 4-file bulk upload (3 valid + 1 corrupted PDF), isolated error recovery, undated/grouped item surfacing, class-time confirmation, Step 3 (`Optional preferences`) transition, `Skip for now` -> Step 4 (`Calendar`) with confirmed classes/deadlines and **0** study sessions, independent `Today` workload overview, `Courses` distinct colors, contextual `Explore study planning` -> `Preview study plan` -> explicit `Apply changes`, simplified `Settings`, `Original`/`Light`/`Dark` theme switching and reload persistence, `+ New semester…` dialog, keyboard-only `Ctrl+K` / `Escape` navigation, and `390px` mobile zero horizontal overflow (`375px <= 390px`).
  - **Populated returning workspace (isolated Fall 2026 demo on port `4192`):** Verified direct landing on `Today` with all established sessions/deadlines/workload preserved, zero console/page errors across all 5 destinations, and zero mobile overflow at `390px`.
  - **Bug caught and fixed during live browser evaluation:** Initial browser test caught that saving courses in `OnboardingFlow` flipped `s.courses.length` from `0` to `3`, causing `App.tsx` to unmount `OnboardingFlow` before Step 3 (`Optional preferences`) could render. Fixed with per-semester `activeOnboarding` state and re-verified end-to-end on a fresh empty workspace.

## 8. Known Limitations & Follow-Up Opportunities

- **Inline parenthetical TBA titles:** During browser testing, a plain-text syllabus line `"Seminar Participation: Date TBA (10%)"` parsed cleanly as a 10% group in `Assessment groups and requirements` but retained a trailing `(` in its title (`"Seminar Participation: Date TBA ("`); tightening trailing-punctuation cleanup in `syllabusAssessments.ts` is a clean follow-up.
- **Real student usability & assistive-technology testing:** Screen-reader walkthroughs (NVDA/VoiceOver) and moderated sessions with real students remain valuable future validation beyond automated and scripted keyboard checks.
- **Multi-course draft persistence across page reloads:** Individual courses opened in `Inspect source & edit` persist in IndexedDB across reloads, while the multi-file upload queue itself lives in memory during the active onboarding session.
