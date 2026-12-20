# Pass 15A — Autonomous Syllabus Training Lab

**Scope:** a standalone, local-first development environment (`training-lab/`) for collecting
syllabi, recording reviewed ground truth, building versioned datasets, training lightweight
models, evaluating them on held-out documents and managing model versions. It covers the
operator-independence addendum: people, agents and scripts are equal operators over one store.
The student app, its `Store` and the production importer are unchanged. `git diff -- server shared
src evaluation scripts` is empty.

Operator documentation: [TRAINING_LAB_GUIDE.md](TRAINING_LAB_GUIDE.md).

## Decisions

| Decision | Rationale |
| --- | --- |
| **TypeScript-native learner** (sublinear TF-IDF + L2 multinomial logistic regression, full-batch Adam, zero init) | No existing tool extracts syllabus semantics. Layout models (Docling, LayoutLMv3, GROBID) need PyTorch or Java and ship poorly in a Node app on Windows and macOS. Plain-JSON artifacts load with exact feature parity in the production importer if a later pass adopts one. |
| **Pluggable candidate interpreter** (`LAB_EXTERNAL_INTERPRETER`) | Any extractor, in any language, can be benchmarked on the same verified data before adoption, as requested ("if a perfect extractor exists … it should be used"). |
| **Separate store** `data/training-lab/` (gitignored, `LAB_DIR`) | Training documents stay out of Git and away from student records. The Lab calls the real `importSyllabus`, so measurements reflect production. |
| **One core library, three front ends** (CLI, HTTP, React UI); cross-process lock plus per-document `baseRev` | GUI, agents and scripts run identical code and can work concurrently. Three reviewer agents wrote to one store in parallel with no conflicts. |
| **Derived verification levels; actor types that cannot verify** | `external-ai`/`automatic`/`legacy-fixture` output is never verified. Agents propose unless they explicitly pass `--mode verify`. Agreement between two distinct verifiers, or with a legacy fixture, gives `independently-validated`. |
| **Leakage-safe grouped splits, stratified on documents and date mentions** | Grouping uses union-find over identical file, same institution and course, and template similarity ≥ 0.7. Assignments are frozen and test groups locked. Stratification uses only label-free counts. |
| **Promotion gate; training never promotes** | A model must beat the interpreter baseline and the champion on validation macro-F1 with no class-recall regression greater than 5 points. Forcing a promotion records a reason. |

Deviation from plan: evidence for added records is selected by clicking source rows rather than
drawing boxes on the page. The evidence is row-precise, simpler, and identical for PDF and text sources.

## Demo run (real documents, this machine)

1. **Import.** 17 cached files; 15 imported. The two "Toronto" PDFs were HTML challenge pages saved
   as `.pdf`, and validation correctly rejected them. Institution and region were then confirmed
   (8 McMaster, 5 McGill, 1 UBC, 1 unknown).
2. **Queue run.** 15/15 interpreted. Median about 90–120 ms per document. Peak RSS about 670 MB during
   batch evaluation.
3. **Legacy fixtures.** 88 checks from `evaluation/` fixtures, as `legacy-fixture`. Re-running
   adds none (an idempotency bug was found and fixed).
4. **Review.** Three agent reviewers (`agent:claude --mode verify`) checked every record against
   the source text, added omissions, confirmed coverage of all seven record kinds, and labelled
   every date mention and section. 15/15 documents are `complete`. Two convention fixes were then
   applied as logged patches:
   - `deadlineStatus` null → `unknown` on 16 records, where one reviewer had followed a brief that
     omitted the importer's vocabulary.
   - 5 wrong-kind deletions re-tagged from `fabricated` to the new `irrelevant` reason.
5. **Dataset** `ds-450f1df3e2aa`: 366 labels, all agent-verified (no human labels yet).
   - date-role: train 177 / validation 29 / test 37.
   - section-kind: train 57 / validation 21 / test 45.
6. **Training.** Both tasks, C chosen on validation from {0.3, 1, 3, 10}.
7. **Persistence.** The GUI server was restarted and the CLI runs in a new process per command;
   all state was reloaded from disk.
8. **Evaluation.** Validation during development, then one look at test per system (`testPeeks` 1–3).
9. **Gate, export, reproduce.** Both gates **refused promotion** (below). `models export` produced a
   zip with model, metrics, dataset manifest and `REPRODUCE.txt`. `reproduce` retrained both models
   with **identical weight hashes** and identical validation metrics from the reloaded artifact.
10. **Offline.** Nothing calls the network outside the optional collector, which was not run. No
    generative model, paid API or GPU is used.

## Measured results

### Interpreter (`motion-deterministic@13B.2`, document level)

| Split (complete documents) | Records P / R | Fields P / R | Parent links | Grading policy | Complete docs | Unsupported values |
| --- | --- | --- | --- | --- | --- | --- |
| Validation (4) | 0.95 / 0.89 | 0.93 / 0.75 | n/a | 4/4 | 0/4 | 0/15 |
| **Test (4)** | **0.92 / 0.82** | **0.88 / 0.74** | **0.41** (17) | 4/4 | **0/4** | 0/24 |

The weakest test fields were group count (0), activity location (0), group item weight (0), then
group title/weight, assessment due date, exception fields and activity title (about 0.5).
Patterns the reviewers found across documents:
- Group counts are never filled, and children are often not attached to their group.
- Merged items: a paper and its presentation come out as one item. Weighted categories are emitted
  as single items, and single items as groups.
- Activities are the weakest area:
  - multi-slot schedules collapse
  - same-line locations are dropped
  - term-default dates are used instead of stated course dates
- Office locations are misread as extra instructors. Service emails such as SAS become contacts.
- No-class ranges (reading week, recess) are often missed or typed as single-day cancellations.
- Schedules marked "(TENTATIVE)" still yield `stated` deadlines.
- Date detection misparses two-digit numbers beside month names as years (1959, 2028, 2031) and
  misses dates split across rows.

### Bounded tasks (model vs interpreter-derived baseline)

| Task | Split | Model macro-F1 / acc | Baseline macro-F1 / acc |
| --- | --- | --- | --- |
| date-role (`date-role-51865e9497`) | validation (29) | 0.694 / 0.793 | 0.293 / 0.276 |
| date-role | **test (37)** | **0.659 / 0.541** | 0.288 / 0.216 |
| section-kind (`section-kind-8fcd45bda6`) | validation (21) | 0.528 / 0.476 | 0.358 / 0.381 |
| section-kind | **test (45)** | **0.509 / 0.711** | 0.503 / 0.622 |

- **date-role** generalizes: on unseen documents it more than doubles the baseline's macro-F1.
  Deadline recall is 0.67 against 0.44 for the baseline. The baseline's teaching-schedule recall is
  0.04, because the interpreter output carries few schedule dates; the model reaches 0.44. It is
  far from production quality, and teaching-schedule recall falls from 1.0 on validation to 0.44 on
  test, which is the expected effect of only 177 training examples. The strongest features include
  document-specific tokens such as `H:information`, a further sign of overfitting.
- **section-kind** is no better than the keyword rule on test (0.509 vs 0.503), even though it looked
  better on validation. It is not useful yet.
- **The gate refused both models.**
  - date-role: `other` recall is 0.40 against 1.0 for the baseline, which labels almost
    everything `other` (precision 0.19).
  - section-kind: `course-info` recall is 0.2 against 0.4.

  The criteria were fixed before the results and were not relaxed. A model that turns an add/drop
  date into a deadline would harm students, so the regression check is doing its job. More
  verified `other` and `course-info` examples are needed.

### Development changes made in response to evidence (all on validation, before the test look)

- `date-role/v2` adds a label-free "days outside the academic period" feature. Validation errors
  showed `other` dates were Senate approval dates, revision dates and misparsed citations. Validation
  macro-F1 rose from 0.476 to 0.694.
- Macro-F1 now averages over classes present in the gold labels, so model and baseline share a
  denominator. Before, a zero-support class counted only against whichever system predicted it.
- The interpreter adapter now materializes the importer's implicit grading policy (missing mode
  means weighted and executable, mirroring `shared/gradingEngine.ts`). Before, every plain
  weighted course was reported as a missing policy.
- Splits now stratify on date mentions. The first document-count-only assignment put no
  date-bearing documents in test. Splits were reset once, with a backup in
  `data/training-lab/backups/2026-12-20-split-stratification/`, **before any training or test
  evaluation**. From now on they are frozen.

## Collection run (after user approval)

`npm run lab:collect -- --run` processed the 15 approved sources. The 4 candidate index pages were
not run.
- **10 imported:** BIOCHEM 4E03, IBEHS 2EH3, ENGPHYS 4A06, MECH ENG 4B03, 2W04 and 4N03, IBEHS 3A03,
  ENGPHYS 2NE3, BUSADMIN C736 and C722.
- **3 duplicates** of the local corpus (already in it, so not stored again).
- **2 skipped:** `history.humanities.mcmaster.ca` has `User-agent: * / Disallow: /`, so its two PDFs
  were not fetched. This was confirmed manually.

Provenance (URL, retrieval time, last-modified, permission note) is stored on each document, and
the run report is in `data/training-lab/collect-runs/`. The GUI server's background worker
interpreted all 10. New documents joined splits without moving existing groups: 11/7/7 documents,
with no cross-split leaks.

First finding on these unseen outlines: **8 of 10 have no course code**, although the code is the
first line of each. Formats absent from the earlier corpus are not recognized:
- a two-word subject (`MECH ENG 4B03`)
- a number that starts with a letter (`BUSADMIN C736`)
- a code after a template placeholder line (`COURSE CODE` above `ENGPHYS 4A06`)

One document also took its course name from a tab-joined header row. The 10 documents are
`unreviewed`, so they are not yet in any dataset or metric.

## Follow-up 15B.1: course-code recognition (first importer fix driven by the Lab)

`server/features/academic/syllabusIdentity.ts` now handles these cover-identity forms. Each is
general and keyed on the form, never on a course:
- **Two-word subject** at the start of a cover line (`MECH ENG 4B03`).
- **Course number that starts with a letter** (`BUSADMIN C736`, `Business C722`). The subject can be
  upper or title case and is stored upper-cased.
- **Filename evidence filtering.** Document words (`Outline`, `Course`, `Updated` and so on) and
  bare years are no longer read as subject/number pairs. Before, `Course-Outline-4A06` produced
  `OUTLINE 4A06` and `IBEHS3A03_2025` produced `IBEHS3A03 2025`, both false conflicts.
- **Same course written two ways.** The numbers match and one subject's letters appear in order in
  the other (`EP 2NE3` / `ENGPHYS 2NE3`, `ME 4B03` / `MECH ENG 4B03`). This resolves to the fuller
  code instead of a conflict. A different subject with the same number (`ECON 2A03` /
  `HIST 2A03`) still asks the student.
- **Bare cover number.** A cover line holding only a number (`2W04`), together with a filename code
  of the same number (`…-ME-2W04-…`), outranks a code-like room token lower down (`JHE 212A`). A
  repeat of that number line also supplies the course title.
- **Trailing term in a title row.** `Topics in Product Development – Fall 2025` now names the
  course without the term.

`importerVersion` is now `15B.1`. The app re-reads untouched drafts and keeps edited ones, and the
Lab records this as a new interpreter version. The Lab's queue now rebuilds an annotation from a
newer interpretation only while it is untouched (rev 0, `unreviewed`). Reviewed annotations are
never replaced.

**Measured:**

| | 13B.2 | 15B.1 |
| --- | --- | --- |
| Collected outlines with the cover's course code | 2/10 | 10/10 |
| Collected outlines with the right course name | 4/10 | 10/10 |
| Reviewed Lab documents, identity unchanged | — | 15/15 |
| Lab interpreter evaluation on validation | 0.952 / 0.889 records, 0.928 / 0.75 fields | identical |
| `evaluate-interpretation`, `evaluate-syllabus`, `evaluate-syllabus-reliability`, `evaluate-syllabus-resolution` | — | identical output apart from timings |

The 10/10 was checked against each outline's cover text by reading it. Those identity records are
still interpreter proposals in the Lab, not verified labels. `BUSINESS C722` is the code as the
cover prints it; the faculty's catalogue may list the course under another subject.

**Tests:** `tests/course-identity.test.ts` has 6 tests on invented codes, including guards for real
conflicts and for non-course lines like `ROOM B204` and `FALL TERM 2026`. Five of them fail on
`13B.2`. One more Lab test covers the untouched-annotation rule. The real outlines stay out of the
repository.

## Verification

- `npm run build`: passes. `npm run lab:build`: passes.
- `npm test`: 128/128 (117 existing plus 11 Training Lab tests). The new tests cover locks, dedupe,
  queue resume, revisions and conflicts, provenance, migrations, split grouping and freezing,
  learner determinism, reload parity, the gate and rollback, batch rejection, robots parsing and the
  macro-F1 denominator.
- `node --import tsx tests/adaptation-smoke.ts`: passes.
- GUI checked in the built-in browser at 1440×900:
  - Corpus; Review (PDF with evidence highlight, records, coverage, dates).
  - Training (dataset counts, splits, models); Evaluation (saved runs, coverage, per document).
  - Models (inspect, top features, gate failure shown, outdated-feature flag).
  - Values match the CLI.

## Known limitations and risks

- **Small corpus, agent-verified labels.** 15 documents from 3 institutions. Every label is
  agent-verified; none is human-verified yet. Re-verification in the GUI by a person (`human:` actor)
  turns agreeing labels into `independently-validated`. Results above are evidence of the loop
  working, not of production readiness.
- **Collected documents are unreviewed.** They enter datasets only after review (see below).
- **Review conventions.** `deadlineStatus` and exception `kind` vocabularies are now documented
  in the guide. Reviewers should still spot-check labels from the early part of this pass.
- `testPeeks` counts test looks across the whole store, not per model.
- Section blocks follow the importer's heading detection. Running headers and citation fragments
  create noisy blocks, and plain-text sources produce a single block.
- The GUI server must be restarted after Lab code changes; the launcher starts a fresh server.
- Scanned PDFs (no text layer) are imported but not interpreted (no OCR).
- Nothing is wired into the production importer; that needs a separate pass with evidence.
