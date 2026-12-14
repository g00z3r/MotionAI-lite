# Pass 8 · Workload before scheduling

A student can now open Today and see a shortage weeks before the affected assignment appears in a daily plan. An ungraded reading can use the pace of its own book. A student who worked without reserving a session can report the work, correct what remains and keep the original deadline. All three paths use the active semester in the local Store.

## Competitive comparison

The six requested Shovel pages were accessible. The comparison below describes published behavior. Shovel's homepage demonstrates the product and its positioning. The lessons give more precise boundaries, particularly about missed sessions and preferences that may yield under pressure. This evaluation used the written lessons and their worked examples. It has no private Shovel code, student records or head-to-head timings. [Shovel product overview](https://shovelapp.io/)

| Capability | Shovel's published behavior | Motion in this pass |
|---|---|---|
| Feasibility and competition | Cushion compares effort and study time inside each task's window. Its worked example deducts earlier competing work before assessing a later deadline. [Cushion](https://courses.shovelapp.io/lessons/the-cushion-procrastination-curve/) · [worked example](https://courses.shovelapp.io/lessons/cushion-example/) | All dated, ungraded individual assessments share time slices, daily limits and weekly limits. The outlook works with an empty calendar of study sessions. It gives the missing minutes, the deadline and a reason. |
| Task estimates and preparation dates | Tasks have a course, deadline, estimated effort and a lead time. Readings can also have a source. [Task entry](https://courses.shovelapp.io/lessons/create-new-tasks/) | An assessment starts with a category estimate. Students can supply scope, total minutes, an earliest study date, a preferred finish or a corrected remainder. Dates missing from a syllabus stay unknown. |
| Source-specific reading | Page count and source pace determine reading time. Students can compare reported pace with their starting pace and apply a change to further readings. [Reading tasks](https://courses.shovelapp.io/lessons/reading-tasks/) · [pace adjustment](https://courses.shovelapp.io/lessons/adjust-time-per-page/) | A source rate belongs to its course. Shared rates respond to edits. Reported pages and minutes update a bounded estimate for that source. A task can disregard history or use the student's own estimate. |
| Work distribution and preferences | Auto-plan supports front-loaded, even and later study, a preferred finish, daily limits and ranked preferences. Its documented relaxation order can use a day off. [Auto-plan](https://courses.shovelapp.io/lessons/how-auto-plan-works-in-shovel/) | Pacing and finish preferences affect recommendations. Release dates, protected days, available openings, course study days and automatic workload caps constrain them. A preferred finish can be flagged separately from a deadline shortage. |
| Automatic planning and reservations | Shovel previews new or revised sessions, distinguishes work left for later from shortages, and normally preserves sessions the student arranged. [Auto-plan](https://courses.shovelapp.io/lessons/how-auto-plan-works-in-shovel/) · [calendar movement](https://courses.shovelapp.io/lessons/how-bumpers-work-in-shovel/) | Motion keeps flexible, timed and on-request modes, the existing proposal review and local repair of displaced work. A valid reservation consumes capacity once and covers its own assessment. A competing calendar change can require a new decision. |
| Small openings and remaining effort | The minimum usable block excludes small gaps. Used time counts toward progress. An unreported block can be replanned. [Minimum block](https://courses.shovelapp.io/lessons/minimum-study-time-block/) · [progress and replanning](https://courses.shovelapp.io/lessons/check-things-off-or-replan/) | The forecast filters unusable gaps and checks whether its minute allocation needs closer session fitting. Students can report partial progress, struggle, remaining effort or completion. Optional missed review expires. |

Shovel offers detailed ranking of soft preferences and more ways to distribute a shortage. Motion gives priority to deadlines, uses grade importance as a tie-break and keeps a small set of personal limits binding. Its additions include course/category calibration outside reading, sensitivity to estimate uncertainty, explicit independent study reports and advance warning while timed planning is off. Real student comparisons are needed to judge overall usefulness.

## Evidence informing the design

- Reading and writing time vary with the material, instructions and work involved. Scope inputs therefore include pages, problems, words, milestones, topics and parts. A research essay can include extra work. The numerical starting rates in Motion are product assumptions. [Rice University workload analysis](https://cte.rice.edu/blog/2016/workload) · [Wake Forest workload estimator](https://cat.wfu.edu/resources/workload2/)
- People can underestimate completion times even with experience. Comparable prior work provides a reference for the next estimate. A different course or reading source can be a poor reference. [Buehler, Griffin and Ross](https://web.mit.edu/curhan/www/docs/Articles/biases/67_J_Personality_and_Social_Psychology_366%2C_1994.pdf)
- Distributed practice has evidence for retention. Motion retains spaced exam preparation and retrieval suggestions. Essays and projects can use longer periods, and an empty week can stay open. [Cepeda and colleagues](https://pubmed.ncbi.nlm.nih.gov/16719566/)
- Student workload also depends on perceived difficulty, other obligations and the quality of the recorded time. Personal limits, roster uncertainty and explicit feedback remain inputs in their own right. [University of Antwerp workload guidance](https://www.uantwerpen.be/en/centres/centre-expertise-higher-education/didactic-information/teaching-tips/curriculum/student-workload/)
- Preemptive scheduling can model work competing within release/deadline intervals as flow through shared intervals. The integral flow formulation fits a budget of minutes and admits an independent exhaustive check on small cases. [Gharbi, interval-based feasibility formulation](https://faculty.ksu.edu.sa/sites/default/files/thesis_anis_gharbi.pdf#page=49)

## Architecture and decisions

**Estimation.** Each assessment resolves to an activity, a source of evidence and a finite number of minutes. An entered total takes precedence. Supplied quantities scale with activity-specific rates. Writing includes setup, exams use type and confidence, and students can mark non-reading work as familiar or demanding. Without scope the starting estimates are deliberately coarse. Grade weight influences ordering. It does not enter the duration formula.

**Learning.** For reading with a named source, positive page reports contribute minutes per page. For other work, explicitly finished assignments with recorded time contribute actual minutes divided by their starting estimate. Comparison stays within a course and category, and within a source for reading. The model retains the latest twelve comparable observations, takes their median, bounds the adjustment and blends it with two observations' worth of starting evidence. One observation has a tighter bound. New reports snapshot the estimate basis. Historical records without this snapshot use the available assessment fields. Students can disregard historical calibration per assessment without removing reports.

**Remaining work.** Reporting time alone leaves demand unchanged. Explicit progress gives provisional credit in pages or minutes and retains a small unfinished remainder. A reported positive remainder replaces that inference. Reporting struggle consumes real capacity and leaves the work open. Explicit completion releases outstanding demand. A correction in the workload editor records the latest included report ID, so subsequent reports can advance the corrected estimate once. Reporting independent work writes one completed flexible history entry and its report in the same transaction. A stale retry cannot duplicate it.

**Forecast.** Each task connects to eligible segments of usable time, each segment to its day, and each day to its week. Segment boundaries include timed deadlines. Residual paths can move flexible demand away from the only day another course can use. The existing calendar capacity calculation supplies the union of free windows after protected events and class gaps. The forecast and allocator share the busy-day adjustment, cutoff and prorated week budget. Reservations and actual study already charged to the week reduce outstanding capacity.

A plain weekly sum fails for work released after most of the week's free time. Earliest-deadline greedy placement can also consume the sole eligible day for a later task. Maximum flow allows reassignment in both situations. A minimum-cost solver would add placement preferences to this calculation. Motion already handles preferences, identity preservation and concrete times in its scheduler. The forecast returns a possible distribution of minutes. Its by-date and by-week totals are planning evidence, never saved study sessions.

**Risk and recommendations.** The outlook solves the shared problem at the central estimate and, where applicable, at lower and higher estimates. The default sensitivity range is roughly 40% in each direction, narrowing to 20% with at least four comparable observations. A consistently higher observed total can also inform the upper scenario for an entered estimate. A separate 15% reduction in capacity checks how much leeway remains. These are sensitivity checks with explicit assumptions. They have no statistical probability interpretation.

When feasible minutes require work in an earlier week, the corresponding total informs the existing allocator. The preferred finish and pace influence placement within the eligible window. In tight competition, dates from the forecast can guide placement, while the existing continuity preference favors a valid saved arrangement. A report that changes an already-planned estimate or one actionable within a week by at least 15 minutes requests reconciliation through the same proposal policy. Manual moves and major proposals keep their established approval behavior. In on-request mode the outlook remains available without automatic bookings.

## Baseline and evaluation

The starting point was the existing Pass 7 working tree, including its uncommitted changes. Before application edits, the scheduling evaluator ran against that tree. Two additional in-memory probes used its estimator and allocator.

| Measured case | Starting result | Pass 8 result |
|---|---|---|
| Same calculus reading, grade weight changed from 10% to 40% | Automatic estimate rose from 85 to 205 minutes | Varying grade weight has zero effect on estimated effort. The scope-free reading prior is 45 minutes. |
| 180-minute task due four weeks away, one eligible 60-minute window | The current week's allocation returned no shortfall. Full-term allocation found 120 missing minutes. | Today can show the 120-minute shortage four weeks ahead without generating a plan. Moving the deadline to allow two more hours clears it. |
| Quiet legacy week | 125 study minutes, three days | 125 minutes, three days. The modern quiet-term fixture produces zero recommendations. |
| Repeated missed optional review and early finish | Zero catch-up minutes. Finishing the essay released 135 minutes. | Both results retained. A new independent report can also finish an assessment without a prior appointment. |
| Six legacy scheduling fixtures | Zero deadline violations, break violations and repeat-preview changes | All three counts remained zero. The concurrent fixture rose from 700 to 720 planned minutes and exposed 80 estimated minutes of shortage under the new priors. |
| 61-day legacy planning benchmark | 59 sessions, 21.89 ms median | 58 sessions, 22.19 ms median on the comparison run. |

The independent oracle enumerates feasible choices for each 15-minute slot, including leaving it free. It varies the release dates, deadlines, course weekdays, time openings and shared week limit. Across **400 cases**, it found **146 feasible and 254 infeasible**. Motion matched the optimal missing-minute count in every case. There were zero false capacity shortages and zero missed capacity shortages **on this oracle**. Caution about a high estimate, provisional shifts or session packing is a different signal.

For calibration, the held-out synthetic observations were 80 minutes for ten textbook pages, 20 for ten novel pages and 90 for four problems. The cold estimates were 40, 40 and 60 minutes. After ten comparable assignments in each category, the estimates were 75, 25 and 85 minutes. Mean absolute error fell from **30 to 5 minutes**. One unusually long 900-minute reading left the next textbook estimate at 75. This is a within-model synthetic comparison. Actual student estimation error remains unmeasured.

| Other scenario | Check |
|---|---|
| Overlapping weeks and a distant project | The first week receives the full 120 project minutes when the lab needs all 120 available minutes in week two. Both fit. |
| Cluster of later deadlines | Three successive weeks each expose their independently calculated 30-minute shortage. |
| Intraday exam and competing reading | A 30-minute opening before the exam and 15 minutes after it yield a 45-minute total shortage. Reserving the latter 15 for reading keeps the shortage unchanged. |
| Irregular shifts and recovery | A newly occupied hour changes the forecast by 60 minutes. Protected weekends, evening cutoffs and subminimum gaps supply zero ineligible capacity. A roster horizon marks dependent work provisional. |
| Work already done | 45 reported minutes earlier in a 60-minute week leave 15 for a later assignment. An elapsed session without an explicit progress outcome cannot finish the work. |
| Breaks and indivisibility | Two 30-minute sittings with a required five-minute break cannot fill a single hour. A witness that fits minutes but requires incompatible task breaks prompts a session-fit check. |
| Repeated postponement, reservation and mode switches | Existing integrated tests postpone twice, reserve the session, switch modes and reopen the Store. Today links repeatedly moved work to its own remaining estimate. |
| Unknown dates and state preservation | Undated individual items are counted separately. Forecast reads preserve database bytes. Reviewed source evidence and IDs survive workload edits and reopen. |

The synthetic stress benchmark includes 74 remaining days, 80 upcoming assessments, 100 completed assessments, 400 reports and the demo's teaching and work commitments. Fifteen warm in-process runs measured the forecast and a two-week allocation separately. The final standalone run measured 14.3 ms median (16.3 ms maximum) for the forecast and 29.4 ms median (39.2 ms maximum) for the two-week plan. The forecast response was 41,926 bytes. These are machine-specific measurements, excluding storage, HTTP and painting.

From Today, seeing the primary outlook takes zero additional actions. The walkthrough opened the detailed outlook, selected an assessment, set its reading scope and source pace, saved, reloaded, and verified the stored values at 390 px in Edge. On mobile it also reported three pages of independent study and verified the corrected 85-minute remainder after reload. The browser reported no uncaught page errors or horizontal document overflow. These interaction counts and checks do not measure student comprehension or time saved.

### Reproduce

```sh
npm run build
npm test
node --import tsx tests/adaptation-smoke.ts
node --import tsx evaluation/evaluate-scheduling.ts
node --import tsx evaluation/evaluate-workload.ts
```

The oracle, learning fixtures, report correction and transaction tests live in [the Pass 8 suite](../tests/workload-pass8.test.ts). The existing scheduling and HTTP suites also exercise fresh proposals, explicit approval, changed commitments, semester scope and refreshed context. Measurements use synthetic data or isolated temporary databases.

## Limits and integration readiness

- A divisible-minute forecast is exact for its network. Useful session lengths, short residual periods, strict recovery breaks and an exam's start time can require a concrete placement check. A date suggested by the flow belongs to one feasible allocation. Other start dates may also work.
- The outlook considers upcoming dated assessments through semester end. Empty spans between preparation windows are skipped. It identifies undated work and later deadlines separately. Overdue ungraded work remains accessible in the course and report forms. Revision-triggered reads use Motion's stored workspace date.
- Future availability uses entered windows and known commitments. The roster flag identifies uncertainty. It cannot predict the length or date of an unknown shift. Optional course review uses spare planning capacity after assessment demand.
- Sparse self-reports, omitted off-app time, very different assignments in the same category and nonrepresentative examples can bias learned estimates. The working ranges and margin need calibration with consenting students. Reading pace follows a named source within its course and semester. The system has no cross-semester identity matching.
- Scope, evidence, stable IDs, reports and dated windows are ordinary local records. An importer can populate the same records after validation. A reported observation records its original basis, and a forecast is derived from a single Store snapshot. No network or model dependency, background writer, imported student data or database-wide migration was added. LMS and external calendar ingestion remain future work.

## Independent audit, defect resolution and realistic semester verification

An independent audit after commit `a0ef86c` traced Pass 8 end-to-end across UI, validation, persistence, estimation, forecasting and scheduling against realistic multi-course semesters and edge cases.

### Defects identified and fixed

1. **Forecast-vs-allocator starvation in crunch weeks (`studyDemand.ts`, `engine.ts`):** On the realistic 5-course Fall 2026 semester (31 assessments, 190 classes, reading week, timed midterms and finals), `forecastWorkload` reported `0` missing minutes while `allocate` left `161` minutes unscheduled (`computing-project` 106m, `philosophy-essay` 50m, `biology-phylogeny` 5m) because heavily weighted December finals consumed late-November weekly budget ahead of assignments due that week. Prioritizing non-deferrable weekly demand (work due that week or required by the joint capacity floor) and excluding timed exam due dates from flexible-mode `dayWeight` eliminated the contradiction (`0` unscheduled minutes, `0` repeat-preview churn).
2. **Right-aligned flow false warnings (`workloadForecast.ts`):** Reverse-chronological flow filled exam due dates and packed trailing openings first, triggering 10 false `check-fit` alerts on the 31-item Fall 2026 semester (all 7 timed exams plus 3 sliver splits) and false `provisional` flags on work that fit confirmed roster days. Explicit no-due-day checks (for flexible mode), confirmed-only checks (for work rosters), and local witness rebalancing for sub-minimum slivers and break collisions reduced false `check-fit` alerts on Fall 2026 from `10` to `0` while keeping genuine tight packing and due-day constraints flagged.
3. **Capacity accounting and stale/conflicting reservations (`workloadForecast.ts`):** Conflicting reservations and reservations on completed/graded assessments remained in `fixed`, double-penalizing weekly and daily budgets; raw `physical` capacity also counted sub-minimum fragments (`< 15 min`) against untimed completed study. Reservations are now classified as `valid`, `conflict`, or `stale`, and `physical` sums only usable openings.
4. **Study reporting capacity-overflow crash and reservation preservation (`services.ts`):** Reporting independent study (`reportAssessmentWork`) or extra actual minutes (`logStudySession`) on `today` when another planned flexible session existed on `today` could overflow remaining flexible capacity and throw `Flexible allocations exceed remaining capacity` inside `validateSchedule`, rolling back the student's report. `reportAdjustment` now detects today-capacity overflow and reconciles `today` safely (using `repairDates: [today]` in `on-request` mode so no new bookings are invented). `retainRemainingStudy` also preserves student-reserved sessions ahead of unreserved auto-planned sessions when trimming partial progress.
5. **Category parity, unnamed reading pace and stale remaining overrides (`shared/studyWorkload.ts`, `workloadEstimate.ts`, `workloadServices.ts`, `editing.ts`, `StudyReport.tsx`):** Shared `workloadCategory` aligned frontend `StudyReport` and `WorkloadEditor` with server `workloadBasis`, eliminating HTTP 400 rejections on reading quizzes and general course reading sessions. Unnamed readings now calibrate their own remaining pace from their own reported pages without leaking across separate readings, and explicitly changing `estimatedStudyMinutes` clears stale `remainingCorrection`.
6. **Student-facing UX and Courses integration (`Workload.tsx`, `CourseWorkspace.tsx`, `AcademicActivities.tsx`, `AssessmentGroups.tsx`, `StudyReport.tsx`, `planning.ts`):** Added direct **Workload** access from Courses (including undated reviewed assessments and group components); added course codes, natural `hr / min` durations, working ranges, multi-shortage counts, and `'too few available minutes'` explanations in `WorkloadSummary`; auto-revealed scope/reading inputs in `WorkloadEditor` from inferred activity; sorted and dated independent-study options in `StudyReport`; and extended `academicBriefing` to surface active shortages whose `startBy` falls within the 6-day horizon.

### Realistic semester evaluation (`evaluation/evaluate-workload.ts`)

| Scenario | Open items | Forecast missing (min) | Allocator unscheduled (min) | `check-fit` | Provisional | Week-1 study (min) | Weekend sessions |
|---|---:|---:|---:|---:|---:|---:|---:|
| Full 5-course semester (quiet start → midterms → crunch → finals) | 31 | 0 | 0 | 0 | 0 | 30 | 0 |
| Midterm crunch with irregular shifts and roster horizon | 20 | 0 | 15 | 0 | 15 | 716 | 0 |
| Reduced availability & 480m weekly cap (early shortage detection) | 15 | 163 | 219 | 1 | 3 | 470 | 0 |
| Unexpectedly slow reading source & struggling assignment | 2 | 80 | 90 | 0 | 0 | 230 | 0 |

Stress benchmark (74 days, 80 open tasks, 400 reports): forecast `15.3 ms` median (`17.3 ms` max), 2-week allocation `31.5 ms` median (`36.2 ms` max), response `41,441` bytes.

### Final verification

- `npm run build` (`tsc --noEmit && vite build`): passed.
- `npm test`: **65/65 passed** (`tests/workload-pass8.test.ts` expanded with 5 integrated regression tests covering report-overflow safety, conflicting/stale reservations, false-alarm elimination, realistic 5-course semester alignment, category parity, unnamed reading learning, estimate-override clearing, overdue/undated handling, and semester isolation).
- `node --import tsx tests/adaptation-smoke.ts`: passed (in-process + isolated HTTP smoke).
- `node --import tsx evaluation/evaluate-scheduling.ts`: passed (`0` deadline violations, `0` break violations, `0` repeat-preview churn).
- `node --import tsx evaluation/evaluate-workload.ts`: passed (realistic scenarios + stress benchmark).
- Isolated browser walkthrough (`http://127.0.0.1:3199`, desktop 1280px and mobile 390px): verified `WorkloadSummary` course codes, natural `hr/min` formatting, working ranges, `Courses -> WorkloadEditor` auto-recognized scope inputs and persistence across reload, `Report study` independent reading report with pages + remaining estimate and persistence across reload, absence of `Pages read` on non-reading assessments, zero console/page errors, and zero horizontal overflow at 390px.
