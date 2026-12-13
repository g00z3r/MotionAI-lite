# Implementation roadmap

## Pass 1 — Deterministic product pivot

The working branch started at Pass 3.6 (`0f62817`). The [audit](docs/DETERMINISTIC_PIVOT.md) maps the active features and their replacements. Earlier pass reports and hackathon handoffs record decisions from the prior product direction.

- Removed the model runtime, model setup, language classification, prompt and dialogue code, chat transport, companion UI, model dependencies and executable AI evaluations.
- Mounted a command centre with briefings, check-in, study logging, grades, study targets, time off, commitments, plan adjustments and complete proposal review. Existing editors handle courses, assignments, availability, recurrence, term and document workflows.
- Retained one Store, one allocator and existing academic IDs and history. Previewing time off operates on a draft. Approving a current proposal commits the protected block and approved plan together. Stale proposals keep their structured inputs on refresh.
- Retained PDF layout extraction, nullable drafts, evidence and manual confirmation. Saved PDF excerpts use exact-phrase search. Existing document notes are retained.
- Verified a clean `npm ci --offline`, production build, 21 application tests and the isolated HTTP adaptation smoke. Test fixtures cover model-free health, stale/major approval, time-off rollback, work-ahead, read-only simulation, legacy data preservation, review correction and PDF search. Headless Edge verified check-in through approval, time-off booking, read-only postponement simulation, grade entry, corrected syllabus import, saved PDF search, reload and the mobile command centre.

## Pass 2 — Syllabus parsing overhaul

- Extended the PDF.js pipeline with bounded text streaming, reading-order heuristics, typed table columns and source excerpts. Split course identity, dates, assessment structures and recurring meetings into focused extraction modules. Review retains conflicting candidates, unannounced dates, nested weights, repeated exercises and grading notes.
- Replaced the long review form with course, assessment, schedule, notes and confirmation views beside the original PDF. Students can jump to evidence, edit or merge rows, select class sections, preview deadlines and protect reviewed recurrence. Image-only PDFs can enter the same review manually.
- Kept the Store transaction and scheduler. Reviewed deadlines with incomplete weights now appear in the calendar and command-centre briefing. Confirmed classes share capacity with the existing planner. Pass/fail and informational schemes retain component results and source notes without a course percentage calculation.
- The same eight PDFs improved from 59 of 75 annotated assessment matches to 75 of 75. Unmatched rows fell from eight to zero. Explicit meeting windows improved from four of nine to nine of nine. The UBC holdout showed gaps in courses that describe assessment structure entirely as capped points. See the [evaluation notes](evaluation/README.md) for evidence and scope.
- Verified the production build, 25 application tests and the HTTP check-in through approval and refreshed context. Headless Edge exercised original PDF passage highlighting, deadline conflict correction, recurring class protection, saved source search, reload and manual scan import at mobile width.
- The starting branch remains based on `0f62817`. Its locally known tracking ref contains two later pre-pivot commits, `8368c0e` and `b6cd6bc`, touching overlapping areas. The comparison was read-only and Pass 2 continued on top of the working Pass 1 implementation.

## Pass 2.5 — Functional corrections and student usability

- Assessment groups preserve their total weight and link each component by ID after confirmation. Only individual records can supply a deadline, grade or assessment-specific study demand. Course controls support group creation, merging, splitting, membership changes and editing incomplete components. Flexible requirements store reviewable opportunity frequency, optional participation, counts, per-item weight, windows, interim minimums and actual completion dates.
- Import contacts are editable individually and office hours can link to a contact in the same course. An unresolved address stays separate. DOCX and UTF-8 sources share PDF's academic interpreter and the atomic import receipt. DOCX presents paragraph and table references. The review distinguishes candidate conflicts and saved-record replacements from fields that can remain unknown.
- Add course offers syllabus import and manual creation. The navigation guard now saves the owning draft. The earlier drawer submitted the first form in document order, which could be the upload form while the library form held the unsaved document. Browser checks reproduced that failure and verified Save & continue, Discard, Stay, stale import recovery and navigation after confirmation.
- A sole labeled class section is included for review. Competing sections still require a choice, and students can confirm included timetables together. The originals exposed different cases. The Problem Solving PDF contains a Tuesday lecture time. The Classics PDF states three one-hour lectures per week and omits their wall-clock times. The latter now prompts for timetable details. A stated date on a named reading week can be expanded to a reviewed Sunday–Saturday range. Course and semester teaching exceptions preserve personal events, optional help and study availability.
- Calendar entry and the command centre reuse the same event preview. Work shifts, appointments and personal events can be timed, all day or weekly. Time off has a separate workflow. Availability copying supports any source day, selected destinations and explicit add or replace behavior. Keyboard entry accepts four-digit times and AM/PM, and profile plus availability edits save atomically.
- An 11-second idle capture in headless Edge went from six full context responses to one on the same demo state. Weekly layout on a 120-session fixture with 10 class series went from 142.2 to 2.1 ms median over 30 warm runs, with 43 placed blocks in both runs. The benchmark covers weekly layout computation. It excludes browser painting and document extraction. The app refreshes on writes, focus and reconnect.
- Verified the production build, 28 application tests and the isolated HTTP check-in through proposal approval and refreshed context. Headless Edge covered both course entry paths, document ownership in Save & continue, DOCX correction, PDF review during onboarding, reading-week confirmation, class visibility, availability copying and timed, all-day and weekly events. The eight available PDF fixtures matched 75 annotated records, 6 assessed groups, 11 component links, 2 flexible requirements and 9 explicit meeting windows. See the [evaluation notes](evaluation/README.md).

## Runtime and timetable-aware scheduling

- Confirmed the old API served both the PDF-only upload validator and the missing preferences route through the development proxy. The built and development launch commands now each run one same-origin server. Startup binds before loading the Store, and the browser detects an API version mismatch.
- Added a profile opt-in for existing workspaces and a default for new profiles. The scheduler unions buffered class gaps with manual windows, protects fixed events, and prefers placing new course review after a relevant class when priority and capacity allow. Existing course activity controls accept confirmed times missing from a syllabus.
- Verified the production build and all 30 application tests. The isolated running app accepted a DOCX through upload and confirmation, saved availability and returned it in refreshed context, and completed check-in through proposal approval. Both launch modes shared the frontend/API origin, rejected a duplicate listener before opening its database, and released the port on shutdown. The updated local app replaced both old listeners with the student database bytes preserved.
- Follow-up opportunities include showing derived gap windows in the calendar background and comparing possible study days across a whole week. The calendar continues to render confirmed class blocks and scheduled study.

## Course timetable editor

- Added **Edit timetable** on each course card. Students can add or edit recurring classes, complete imported entries in place, cancel a single class, or remove and restore the remaining series. Syllabus review shares the recurrence fields and allows courses to be saved with missing class times.
- The calendar and allocator expand the same saved class series. The regression covers calendar blocks and buffered study capacity after completing an incomplete series, editing its time and removing it. It also checks stable IDs, past times, reading week and individual cancellations. Verified the production build, all 30 tests and the isolated HTTP check-in through proposal approval and refreshed context.

## Syllabus review hotfix

- Moved course contacts into their own section and sized review inputs from their available width. DOCX review now opens a selectable formatted preview with linked evidence and excerpt actions. Raw text and the original file remain available.
- MATH 2FM3 now pairs Traian Pirvu with his address. The Student Accessibility Services passage stays in the source. Previously saved contacts are preserved. Full Word page layout, images and advanced formatting remain outside the preview.
- Headless Edge exercised all five review sections at viewport widths of 320, 390, 850, 1,024 and 1,440 px. It checked the original MATH 2FM3 DOCX, raw and formatted views, evidence jumps, excerpt saving and the PDF canvas. A separate import verified weighted and unweighted deadlines, recurring classes and a teaching exception with zero study sessions or proposals. The production build, all 31 application tests and the isolated HTTP check-in through approval and refreshed context passed.

## Pass 3 — Remaining syllabus work

Measure review time with students using new courses and unfamiliar layouts. Prioritize source-backed individual weights and assessment dates in point-based or conditional schemes, and collect a more diverse holdout corpus before expanding executable grading. Improve reading order where columns have staggered baselines and expand linked recurrence exceptions. Legacy DOC, OCR, complex Word layouts and broader format coverage remain future work. Weekly personal events can be changed occurrence by occurrence. Whole-series editing and recurring assessment grade formulas remain future work.

Pass 1 uses the existing simulated workspace date. The allocator still reports unplaced demand, and high-impact reconciliation still requires a decision. Review old schedule changes with a new preview when historical proposals lack structured inputs. Applied time off can be reversed through a reviewed commitment removal, which recalculates the current plan.

## Pass 4 — Student workspace and calendar

- Today, Calendar, Courses, Progress and Settings replace the command drawer as primary destinations. Today hosts the briefing. Quick actions gives reporting, grades, booking and planning a searchable entry point. Calendar and course items open their relevant actions directly.
- Day and Week share a timed calendar, with Month and Agenda alternatives. Overlap lanes respond to visibility filters, and separate untimed entries retain their original dates. A slot opens a prefilled event form. Study movement and timed commitment resizing show a destination and enter the existing preview and approval flow. Keyboard controls cover those actions. Confirmed timetable gaps use the same calculation as the allocator.
- Course workspaces group assessments, class times, documents, contacts and goals. Syllabus review keeps formatted originals and evidence. Weekly availability has weekday summaries, keyboard time entry and copying. The workspace uses native modal focus restoration, local save feedback and reduced motion.
- The production build, 32 tests and isolated HTTP adaptation smoke passed. Scripted Edge walkthroughs covered calendar navigation and filtering, drag, resize, move back, an invalid move, recurring work, atomic time off, contextual grades, a scoped class edit, availability draft recovery, target edits, study and check-in, PDF and DOCX source review, and responsiveness from 320 to 1,440 px. See the [interaction audit](docs/PASS_4_UX.md) for findings, measurement and follow-up.
- Real student walkthroughs, assistive-technology coverage and dense calendar sessions remain to be evaluated. Series-wide personal edits and corrections to previously reported study remain outside this pass.

- Settings availability now uses native hour, minute and AM/PM dropdowns, with quarter-hour options grouped separately and all minutes available. Copying, multiple windows and save validation use the existing flow. The production build, 32 tests and the isolated HTTP availability save and adaptation smoke passed. Native dropdown interactions were not exercised in a browser.

## Workspace appearance

- Added Light, Dark and System under Settings. The browser restores the preference at startup. The calendar has separate event palettes and subdued availability colours, and document previews keep fixed source colours.
- The production build, all 32 tests and the isolated HTTP adaptation smoke passed. Headless Edge verified keyboard selection, reload and browser restart, startup before React, live System changes, reduced motion, the calendar and event dialog, PDF and DOCX previews, and Settings at 390 px. The minimum event text contrast across the six calendar categories was 7.34:1 in Light and 9.15:1 in Dark. Browser verification used Edge.

## Pass 5 — Adaptive learning and sustainable scheduling

- Added a configurable weekly study budget, daily limits, protected days and evenings, finish time and recovery breaks. The shared allocator compares opportunities across the week and discounts days already occupied by work, classes and other commitments. Assessment preparation and regular study share the same budget.
- Added purposeful sessions and explicit progress outcomes. The planner spaces applicable work, uses campus gaps, keeps valid existing blocks where practical and reports assessment shortfalls. Missed optional review expires. Unfinished assessment work stays within available study time, and early completion releases later preparation.
- Rebuilt the original demo with recurring classes and work, personal commitments, assessments and study generated by the engine. Upgrade checks recognize only the untouched fixture. Copied legacy workspaces retained goals, history and documents, and older plans transition through review.
- The production build, all 40 tests and the isolated HTTP check-in through approval and refreshed context passed. Headless Edge verified the study purpose, check-in, approval, persisted workload, dark mode after reload and calendar navigation at 390 px.
- Five before-and-after scenarios showed zero break and deadline violations after the change. The competing-deadline fixture fell from a 900-minute peak day to 120 minutes, and the repeated-miss fixture fell from 180 catch-up minutes to zero. See the [research, migration notes and benchmark](docs/PASS_5_SCHEDULING.md).
- Student evaluation remains open for adherence, appropriate session lengths, the workload presets and the stress of competing deadlines. The simulation results cover schedule characteristics and runtime.
