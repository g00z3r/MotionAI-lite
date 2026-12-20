# Pass 14.3 — Contextual Academic Intelligence

## 1. Goal and starting point

The calendar should hold meaningful academic work and real time commitments. Smaller learning actions, such as reviewing a lecture, revisiting something difficult, recalling earlier material or checking on an assignment, had no home. They either became calendar clutter (`optionalReview` sessions, off by default) or generic `studyTip` strings.

Pass 14.3 adds a lightweight guidance layer. It shows 0–3 evidence-based actions in the existing Today page, and adds **no study demand and no calendar entries**. When relevant study is already planned, the guidance appears inside that block as a one-line focus.

**Starting state:** Pass 14.2 was complete but uncommitted. Its baseline was re-verified before work began: build passed, 105/105 tests, smoke 4/4. This pass was built on that working tree without committing it.

## 2. Architecture

### Guidance engine (`server/features/academic/learningGuidance.ts`)

`learningGuidance(state, date, {nowMs?, skipForecast?})` is pure, deterministic and read-only. It reads only existing records:

| Kind | Evidence required | Category | Lapses |
|---|---|---|---|
| `lecture-review` | A confirmed, required lecture, class or seminar that ended within the last 30 h | opportunity | end of next day |
| `class-prep` | Next class within 24 h **and** a syllabus `reading` fact for that course week | opportunity | at the class |
| `assessment-practice` | Quiz, test, midterm or final in its preparation window with remaining effort **and** planned preparation today or tomorrow | necessary (attached focus only) | at the assessment |
| `assignment-checkin` | Assignment ≥10% due in 3–10 days, with no reports, no remaining correction and no study for it in the next 3 days | checkpoint | 3 days before due |
| `revisit-difficult` | A `struggling` report or confidence ≤2 (report or check-in) in the last 14 days, not since resolved; shown from the next day | opportunity | 7 days after the report |
| `spaced-review` | A `lecture-review` the student marked **done** 5–9 days ago, and an assessment within 21 days, low confidence or recent difficulty in the course | optional | 9 days after the review |

**Topic grounding.** Topics and readings come only from `CourseDocument.knowledge` facts (`kind: 'topic' | 'reading'`, `week`). `courseWeek()` maps a class date to a syllabus week in two ways:
- by counting teaching weeks (weeks containing a class of that course)
- by counting calendar weeks since the course's first class

When the two disagree, which happens after a reading week, the syllabus decides:
- If its numbering skips exactly the class-free week numbers, calendar weeks are used.
- If its numbering is contiguous through those numbers, teaching weeks are used.
- Otherwise the topic is left unnamed.

Wording attributes the source ("Your syllabus lists Week 6: Orthogonality"). Courses without topic facts get generic, honest wording. Lecture content and assessment scope are never inferred.

**Selection policy.**
- At most 3 standalone suggestions, at most 1 per course. Attached focus lines don't count toward the cap.
- `crunch`: either the forecast shows a shortage starting within 7 days, or work due within 2 days has ≥60 min that the plan does not cover. In crunch, at most 1 short (≤10 min), non-optional item is shown.
- `full`: planned plus reported minutes reach the daily limit, or less than 10 min of usable availability remains today. `rest`: a configured rest day. In both cases only attached focus remains.
- Responses:
  - `done` and `dismissed` are final for that suggestion.
  - `later` hides it for the rest of the day, and it lapses at its normal expiry.
  - Two dismissals of one kind for a course within 21 days suppress that kind for that course for 21 days.
- Attachment: a suggestion attaches to a live planned session for the same course before its expiry. Necessary practice requires the same assessment. Otherwise a suggestion can attach to a general block today, with one suggestion per session. Necessary practice never appears on its own.

### Persistence and services

- `StudentContext.learningResponses?: LearningResponse[]` is additive. An absent field reads as empty, so no migration is needed. History is pruned to the latest response per key, the last 120 days and at most 400 entries.
- `getLearningGuidance({date?})` is read-only.
- `respondToLearning({key, action: 'done' | 'dismissed' | 'later' | 'restore'})` writes through `Store.mutate`.
  - It accepts only a key in today's guidance (otherwise `CONFLICT`) and refuses `done` on necessary practice (`INVALID_INPUT`).
  - `restore` removes today's response for the key; this is the UI's Undo.
  - It never calls `previewAfterEdit` and never touches sessions, logs, estimates or proposals.
- **Workload invariant:** `forecastWorkload`, `allocate` and the proposal policy do not read guidance or responses. Only existing assessment work affects mandatory estimates.
- **Known trade-off:** a response advances the global revision like any Store write, so a pending schedule proposal becomes stale and needs the existing refresh. Store revision semantics were deliberately left unchanged.
- The API version stays `8`, because the new services are additive.

### Today and block integration

- `LearningGuidance.tsx` renders a quiet "Worth a few minutes" list under "Suggested for today". It is absent when there is nothing standalone.
- Each row has a title, a one-line reason, and **Done**, **Later** and **×** (Not useful), with Undo in the existing toast.
- **Add to calendar** opens `StudyBlockForm` prefilled as a dedicated block (course, assessment, title, duration). The suggestion then attaches to the new block. Assignment check-ins offer **Update what's left** (the workload editor) instead.
- Attached suggestions show as `Focus: …` inside the matching `EntryRow` and as a `.block-focus` line in `EventDetails`, where they replace the generic study tip.
- There are no streaks, counts, badges or settings.

## 3. Simplicity audit

| Surface | Finding | Action |
|---|---|---|
| Today | "Add block" on unscheduled recommendations opened a blank general form | **Fixed:** `StudyBlockStart` now carries `courseId`, `assessmentId`, `title` and `minutes`; the form prefills a dedicated block |
| Today | Two suggestion areas could compete | Kept separate on purpose: "Suggested for today" is workload, "Worth a few minutes" is learning. The learning list is visually quieter and shows no item for a course that already has a focus in a block |
| Today | Header "Daily check-in" + "Report study" + "Report past study (n)" | Reviewed and kept. They serve distinct flows (all of today's sessions plus confidence, one report, and the backlog) and each appears only when relevant |
| Today | "Daily summary" disclosure | Kept collapsed (progressive disclosure); it provides a grounded narrative not otherwise on screen |
| Progress | "optional review cap" shown with a progress bar even though optional review is off by default | **Fixed:** the weekly review target and its bar appear only when optional review is enabled, worded "N reported of M weekly review" |
| Calendar | Toolbar already grouped (Add menu, Display menu, view switch) | No change; no redundant controls found |
| EventDetails | Generic "Study tip" on every purposed session | **Replaced** by the evidence-based focus when one is attached; the generic tip remains otherwise |

## 4. Verification

- `npm run build`: **PASS**.
- `npm test`: **117/117 PASS**, including 12 new tests in `tests/learning-guidance-pass14-3.test.ts`. They cover:
  - week mapping: agreement, a skipped break number, contiguous numbering, sparse evidence and no class
  - a quiet day with a grounded calculus topic and a generic course
  - several recent lectures, trimmed to the cap with one per course
  - a crunch, limited to ≤1 short item
  - a struggle: no revisit the same evening, a revisit after a night, attachment to a block, and resolution by a confident report
  - expiry across 18 days, Later/tomorrow, and dismissal suppression
  - a full day and a rest day
  - block and general-block attachment
  - the evidence gates for class prep, practice and check-ins
  - spaced recall only after Done
  - service-level invariants: identical forecast and 14-day allocation, unchanged sessions, logs and proposals, Undo, and rejection of stale keys and necessary-done
  - bounded history
- `node --import tsx tests/adaptation-smoke.ts`: **4/4 PASS**.
- `evaluation/evaluate-scheduling.ts` and `evaluation/evaluate-workload.ts`: output is **byte-identical** to the pre-pass baseline apart from timing fields. This confirms no workload inflation, and that the shared-fixture extraction (`evaluation/fall2026-fixture.ts`) is behaviour-preserving.
- `evaluation/evaluate-learning.ts` (new): **PASS**. It samples 08:00 and 17:00 on each weekday of the realistic Fall 2026 semester with the allocator's plan in place. Annotated syllabus evidence: calculus numbers teaching weeks, history numbers calendar weeks around reading week, biology is sparse, CS and philosophy have none.

| Scenario / behaviour | Mean per day | Max | Quiet days | Distribution 0/1/2/3 | Topic accuracy | Crunch max | Duplicates | Expired surfaced |
|---|---:|---:|---:|---|---:|---:|---:|---:|
| Semester / ignores everything | 1.04 | 3 | 31/68 | 31/18/4/15 | 80/80 | 1 | 0 | 0 |
| Semester / does everything | 1.01 | 3 | 32/68 | 32/17/5/14 | 69/69 | 1 | 0 | 0 |
| Semester / dismisses everything | 0.63 | 3 | 40/68 | 40/18/5/5 | 50/50 | 1 | 0 | 0 |
| Midterm crunch with shifts + difficulty | 0.45 | 3 | 13/20 | 13/6/0/1 | 9/9 | 1 | 0 | 0 |
| Limited syllabus (no topics) | 1.00 | 3 | 32/68 | 32/17/6/13 | n/a (0 named) | 1 | 0 | 0 |

  Learning responses left the forecast and a 14-day allocation identical on 4/4 sampled dates. The median guidance call took 3–4 ms.
- **Browser (headless Edge):**
  - `tests/browser-learning-pass14-3.ts` **PASS**. At 390×844 it checked the item count against the service, touch targets ≥33 px and no overflow. At 1440×900 it checked Later then Undo, Done with sessions unchanged, Update what's left, a prefilled Add to calendar followed by the `Focus:` line in Today and `.block-focus` in details, Not useful, that no extra calendar blocks appeared, and 0 console or page errors.
  - Re-runs of `browser-scheduling-pass14-2.ts`, `browser-provisional-pass14-1.ts` and `browser-calendar-pass14.ts` all **PASS**.
- **Live walkthrough** (in-app browser, isolated database, debug clock, desktop and mobile):
  - Wednesday noon showed three generic lecture reviews.
  - Midterm week (Oct 21) switched to `crunch` with one item.
  - At 5 pm every sampled day was `full`, because the demo student's availability ends by 3–5:30 pm. Nothing extra was suggested outside their study hours.

## 5. Decisions and limitations

- **Bug found during the pass:** the first crunch rule counted all remaining work due within 2 days, even when planned sessions covered it, which flagged 70 of 136 samples. It now counts only uncovered work (52 samples, mostly real forecast shortages).
- **Evaluator artifact:** the simulated student never reports study, so remaining effort never falls and shortages build up late in term. That inflates crunch samples relative to a reporting student.
- **Done is not study time.** It records no minutes and does not change assessment progress. The student reports time through the existing Report study flow. Done does inform later spaced recall.
- **Necessary practice** is never standalone. It only reframes planned preparation, so it cannot double count.
- **Topic grounding depends on extracted weekly schedules.** The week-mapping rule was validated on annotated fixtures, not yet on the imported real-syllabus corpus. Courses whose first-week numbering starts on a non-teaching week (orientation week 0), or that meet only every other week, may leave topics unnamed. That is the conservative outcome.
- **Capacity gate.** Guidance respects remaining configured availability. A student who reviews outside their stated study hours will not see suggestions then.
- **Not verified:** real-device touch, screen readers, real-student usefulness, and the topic hit rate on real imported syllabi.
