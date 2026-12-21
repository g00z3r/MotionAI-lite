# Active Pass Handoff

## Current status

- **Status** `IDLE`. Training Lab consolidation and visibility are complete and recorded in [ROADMAP.md](ROADMAP.md). `data/training-lab-2026` is the canonical default `LAB_DIR` (pre-2026 backup preserved at `data/training-lab-legacy-backup-2026-12-20`). The 2026 corpus training session and local artifacts are documented in [docs/SYLLABUS_TRAINING_2026.md](docs/SYLLABUS_TRAINING_2026.md). Pass 15B implementation and verification are recorded in [ROADMAP.md](ROADMAP.md) and [docs/PASS_15B_SEMANTIC_INTELLIGENCE.md](docs/PASS_15B_SEMANTIC_INTELLIGENCE.md).
- **Base** `main` at `d9e72ff`. The Pass 15B and Training Lab consolidation/visibility changes are in the working tree. The application importer reports `15B.2`.
- **Verification** Production and Lab builds passed, 146/146 application & Lab tests passed (including `tests/training-lab-visibility.test.ts`), and the canonical Lab launched via `npm run lab:start` was verified live on `http://127.0.0.1:3101` (API + browser UI exposing 868 documents, 3,980 annotation log entries, 14 dataset snapshots, 115 model artifacts, 4 champions, and 10 experiments).
- **Next development work** Start any future training session with `npm run lab -- overview --json` to inspect reviewed coverage, underrepresented classes, promotion gate blockers, and prior experiments without duplicating work. Keep the Lab isolated from production deployment and preserve frozen split assignments.

## Latest completed whole-outline evaluation

- PSYC 802, ELEC 5100, IBH 2BA3 and COMMERCE 1MA3 reached complete status after 595 verified operations. Dataset `ds-b80755cb5c56` has four additional complete-document answer keys and 122 additional date-role examples. The applied patch is `data/training-lab-2026/session5/whole-completion-patches.json`.
- The standard interpreter matched 80/96 expected records in nine development outlines and 42/52 in three locked outlines. Whole-document correctness was 0/9 and 0/3. The locked run is `2026-12-21T05-32-07-437Z-interpreter`. All nine champion artifacts were checked for training overlap with these outlines and had none.
- [Whole-outline results and source-level diagnosis](docs/SYLLABUS_WHOLE_OUTLINE_EVALUATION.md) record the date denominator, missed groups and parent links, and scope errors. Resume cross-section reconciliation on the development examples. Keep the locked result as a benchmark and leave its examples out of fitting and tuning.

## Latest completed Training Lab follow-up

- The teaching task now has its first Lab champion, `teaching-type-ffb16be107`. All nine tasks have registered champions. It found all 17 office-hours validation examples and got 74/84 correct overall, up from 15/17 and 73/84 in the previous session. Every standard promotion check passed and exact reproduction succeeded.
- Eight training outlines were source-reviewed, four of them completed, with 105 additional verified task examples. The final dataset `ds-fbbd6eba6d12` has identical teaching examples to the champion's fitting dataset `ds-3a20eed4fda3`. Experiment `exp-019-2026-12-21T05-19-12` records the results.
- The [office-hours follow-up](docs/SYLLABUS_TRAINING_OFFICE_HOURS.md) has the row citations, metrics, and one remaining false positive on a generic Time row below a lettered Lectures heading. Consider independent examples of that layout in the next review batch. The application build, Lab build and all 148 tests passed.

## Last completed Training Lab session

- Western Sociology 4471G-200 is complete at annotation revision 94. Dataset `ds-6f3d10a1016c` contains its 48 verified training examples. The inventory, row citations and commands are in the [Session 5 report](docs/SYLLABUS_TRAINING_SESSION_5.md).
- Eighteen new model versions were trained and tested against unchanged validation examples. No candidate passed promotion. Eight champions remain registered. Teaching-type has no champion because the strongest new fit found 15 of 17 office-hours examples. The Lab recorded experiment `exp-018-2026-12-21T05-00-24` and a successful exact reproduction of that fit.
- For subsequent reviews, `review show` may fail with the registered v2 section model on v3 code. `semantic export --whole` and the saved Session 5 dossier helper read the source and annotations without loading the stale model. The verified review commands still work.

## Continuation template

During an active pass, record the status, authorized scope, Git base, completed and remaining work, verified commands, consequential decisions and immediate resume step. Mark it idle after recording completed work in the roadmap.
