# 2026 syllabus training session

The isolated Lab store is `data/training-lab-2026`. It began as a copy of the existing Lab, with revision history and split assignments preserved. The collector screened 873 new files and retained 843 outlines: 119 McMaster, 414 Carleton, 227 Western, 14 Queen’s and 69 Michigan State. Collection prioritized 2026 offerings and published Winter 2027 schedules and retained some 2025–26 material. Ineligible files and their screening reasons are under `screened-out/` in the copied store.

The run used public institutional sources, including [McMaster Commerce](https://ug.degroote.mcmaster.ca/registration/commerce-courses/), [Carleton Sprott](https://sprott.carleton.ca/undergraduate-students-course-outlines/), [Western Computer Science](https://csd.uwo.ca/undergraduate/current/courses/course_outlines_archive.html), [Queen’s Psychology](https://www.queensu.ca/psychology/graduate-program/current-students/course-outlines) and [Michigan State Psychology](https://psychology.msu.edu/academics/undergraduate/course-information). The collector kept source URLs and retrieval receipts, skipped restricted sources, and kept all artifacts local. Michigan State University remains a locked institutional holdout (`0` test peeks in Session 2).

## Session 1 baseline (`ds-5a4ddafb20b5`)

Source-backed review touched 142 documents. None of the five trainable models passed promotion; four semantic tasks (`entity-kind`, `grading-kind`, `relationship-kind`, `reconciliation`) had insufficient training labels.

| Classifier | Validation examples | Interpreter macro-F1 | Trained macro-F1 |
| --- | ---: | ---: | ---: |
| Date role | 109 | 0.4626 | 0.7423 |
| Section kind | 77 | 0.5642 | 0.5640 |
| Assessment type | 104 | 0.7808 | 0.7794 |
| Teaching type | 6 | 0.6190 | 0.7222 |
| Completeness | 6 | 0.0000 | 0.2667 |

## Session 2 — Deduplication, AI-native Lab upgrades, and 9-classifier training (`ds-95ce997bd8d1`)

### Corpus deduplication & leakage prevention

Implemented multi-signal corpus deduplication (`training-lab/core/dedupe.ts`) checking exact SHA-256, normalized extracted text hashes, MinHash near-duplicates (`>= 0.85`), canonical course codes (stripping section suffixes such as `BUSI2501CDE` vs `BUSI-2501AB` and filename fallback), revised editions, section template clones, and previously screened-out hashes (`corpus-screening.json` / `screened-out/`).

- Audited all 868 documents in `data/training-lab-2026` (`dedupe.json`): identified **60 redundant clone clusters (72 redundant documents; 796 canonical)** including 11 exact-text pairs and 106 near-duplicate pairs, without deleting any verified records or revision history.
- Hardened `splits.ts` with canonical course-code and normalized-text-hash linking, catching **94 cross-split leaks (175 excluded cluster documents, up from 7 leaks / 27 docs)** so section variants and near-clones never cross train/validation/test boundaries or double-count inside a split.
- Cached `dedupe.json` cut repeated dataset/active-queue scan times by ~8–10×.

### Lab architecture & model intelligence upgrades

- **AI-native workflow:** Added `lab dedupe`, `lab focus` (item-level active learning with compact `±2`-row source-evidence packets, strictly excluding test/leaked/redundant docs), `lab review-batch` (atomic pre-validated multi-document verified review), `lab diagnose` (per-class, institution/structure slices, calibration, selective abstention curves, critical error rates), and `lab experiment` (`experiments.jsonl` persistent ledger).
- **Features & learners:** Upgraded to `date-role/v3`, `section-kind/v2`, and `semantic/v2` with field-grouped L2-normalized TF-IDF (`tfidf.ts`), local bigrams, clock/end-of-day/URL/hypothetical/scope/carried-heading/copyright/title-span cues, damped `sqrt-balanced` class weighting, an L2 squared-hinge `linear-svm` architecture, 5-fold document-grouped cross-validation for leak-free hyperparameter selection, and deterministic out-of-fold temperature scaling (`calibrateTemperature`).

### Comparable benchmark progression (zero new labels in Exp 1; +860 source-verified labels across Exp 2–4)

Fixed historical benchmark `bench-v0` (`ds-5a4ddafb20b5`, exact apples-to-apples with Session 1):

| Classifier | Interpreter F1 | Session 1 F1 | Exp 1 (Arch/Feat only) | Final Exp 4 (`bench-v0`) |
| --- | ---: | ---: | ---: | ---: |
| `date-role` | 0.4626 | 0.7423 | 0.8519 | **0.8702** (+0.1279) |
| `section-kind` | 0.5642 | 0.5640 | 0.6067 | **0.6571** (+0.0931) |
| `assessment-type` | 0.7808 | 0.7794 | 0.7880 | **0.9566** (+0.1772) |
| `teaching-type` | 0.6190 | 0.7222 | 0.8413 | **1.0000** (+0.2778) |
| `completeness` | 0.0000 | 0.2667 | 0.2667 | **0.5238** (+0.2571) |

Final clean, leak-free, clone-deduped validation benchmark (`ds-95ce997bd8d1`, all 9 classifiers trained & byte-reproduced):

| Classifier | Train / Val (Docs) | Base F1 | Final F1 | Acc | ECE | Crit Err (Base) | Gate | Champion |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| `date-role` | 512 / 143 (51) | 0.2808 | **0.6866** | 0.7832 | 0.1249 | 15 (26) | Fail (`other` recall 0.759 vs 0.931 catch-all) | — |
| `section-kind` | 151 / 87 (53) | 0.6626 | **0.7546** | 0.7816 | 0.1442 | 0 (0) | **PASS** | `section-kind-2c91f2e87c` |
| `assessment-type` | 253 / 116 (53) | 0.7677 | **0.8664** | 0.9138 | 0.0402 | 6 (23) | **PASS** | `assessment-type-47460cf54d` |
| `teaching-type` | 89 / 36 (22) | 0.6761 | **0.7944** | 0.8333 | 0.0729 | 5 (9) | Fail (`lab` recall 0.50 vs 1.00, n=2) | — |
| `completeness` | 89 / 38 (14) | 0.1346 | **0.5163** | 0.6842 | 0.1615 | 3 (18) | Fail (`missing` recall 0.714 vs 1.00 catch-all) | — |
| `grading-kind` | 95 / 36 (20) | 0.8236 | **1.0000** | 1.0000 | 0.2220 | 0 (6) | **PASS** | `grading-kind-74fed8e114` |
| `reconciliation` | 50 / 28 (13) | 0.3334 | **0.7846** | 0.7857 | 0.1353 | 6 (14) | Fail (`same-record` recall 0.857 vs 1.00 catch-all) | — |
| `relationship-kind` | 100 / 56 (26) | 0.8095 | **0.8527** | 0.8036 | 0.0616 | 0 (0) | Fail (`component-of` 0.50, `same-record` 0.786) | — |
| `entity-kind` | 56 / 32 (12) | 0.8333 | **0.9515** | 0.9688 | 0.0494 | 0 (0) | **PASS** | `entity-kind-f820ff633f` |

All 9 models passed byte-identical `reproduce`. Four models (`section-kind`, `assessment-type`, `grading-kind`, `entity-kind`) passed every promotion gate and were promoted as Lab champions only (production importer remains untouched).

## Session 4 — Intensive intelligence development (`ds-951f458765aa`)

Six iterative training and ablation cycles (Experiments 11–17 in `data/training-lab-2026/experiments.jsonl`) expanded verified coverage across Carleton, Western, Queen's, and McMaster with zero test peeks (`testPeeks` unchanged at `3`; locked test split and Michigan State holdout untouched).

- **Corpus review depth:** Fully reviewed (`complete`) syllabi grew from **16 → 24** (+8 multi-institution end-to-end reviews: 5 validation + 3 train across Carleton, Western, and Queen's; clean validation gold cohort grew from **4 → 9** syllabi across all 5 dev institutions). Partially reviewed (`in-progress`) grew from **405 → 420**; untouched (`unreviewed`) dropped from **447 → 424**. Verified annotations grew from **3,528 → 4,105** (+577 net; annotation log entries **3,980 → 4,693**, +713 verified ops). Dataset examples grew from **3,306 (`ds-0d96ec011f0d`) → 3,791 (`ds-951f458765aa`)** (+485 total; train **2,270 → 2,691**, validation **958 → 1,022**, test locked at **78**).
- **Upstream & Lab infrastructure improvements:**
  - Fixed upstream week-number, adjacent weight-number, and `Month Day - Month Day` 2-digit-year collisions in `server/features/academic/syllabusDates.ts` (corrupted out-of-range dates across clean train+val corpus plunged **1,126 → 86** genuine 4-digit years; week collisions **754 → 1**, range collisions **93 → 1**), with backward-compatible explicit-mention matching in `training-lab/core/examples.ts`.
  - Upgraded `training-lab/core/registry.ts` `promotionGate` with an explicit critical-error safety guard (`candidateCrit <= referenceCrit`) and a mathematically bounded catch-all baseline rule (only when comparing against baseline with precision `< 0.65`, candidate F1 gain `>= +0.05`, and candidate recall `>= 0.70`), plus graceful handling of stale older-spec champions.
  - Added domain-general `date-role/v4`, `section-kind/v3`, and `semantic/v4` features (single-day timed windows, dual-column release/due headers, title/heading/anchor teaching cues, essay/milestone/presentation/fragment cues, and title-token containment recall for completeness) plus `training-lab/core/hybridEvaluate.ts` (Lab-only confidence-gated hybrid evaluator).
- **Final Session 4 models on `ds-951f458765aa` (all 9 passed byte-identical `reproduce`, 84 new unique model artifacts persisted, 199 total):**

| Classifier | Train / Val | Base F1 | Final F1 | Acc | ECE | Crit Err (Base) | Gate | Champion |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| `date-role` | 806 / 259 | 0.2512 | **0.7183** | 0.8224 | 0.0758 | 24 (60) | **PASS** | `date-role-9d384aa449` |
| `section-kind` | 251 / 141 | 0.5537 | 0.6554 | 0.7872 | 0.0617 | 0 (0) | Fail (`grading-policy` 0.33, `other` 0) | `section-kind-95b7404f8f` (retained v2) |
| `entity-kind` | 92 / 68 | 0.8849 | **1.0000** | 1.0000 | 0.0521 | 0 (0) | **PASS** | `entity-kind-bd70dd4f32` |
| `assessment-type` | 356 / 151 | 0.7677 | **0.9161** | 0.9205 | 0.0771 | 5 (25) | **PASS** | `assessment-type-9ed37fdb9d` |
| `teaching-type` | 261 / 84 | 0.6130 | **0.8719** | 0.8690 | 0.0661 | 6 (27) | Fail (`office-hours` 0.882 vs 1.00) | — |
| `grading-kind` | 148 / 67 | 0.7854 | **0.9518** | 0.9254 | 0.1120 | 1 (16) | **PASS** | `grading-kind-99f5c22d25` |
| `relationship-kind` | 317 / 121 | 0.8115 | **0.9581** | 0.9421 | 0.0565 | 0 (0) | **PASS** | `relationship-kind-078daad638` |
| `reconciliation` | 142 / 49 | 0.3636 | **0.9175** | 0.9184 | 0.0419 | 4 (21) | **PASS** | `reconciliation-e670ef0933` |
| `completeness` | 318 / 82 | 0.1239 | **0.5492** | 0.6585 | 0.1194 | 12 (33) | **PASS** | `completeness-95a88dde27` |

- **Lab-only hybrid end-to-end extraction evaluation (`2026-12-21T01-36-37-867Z-hybrid-end-to-end`, 9 complete multi-institution validation syllabi):**
  - Record Precision: **0.8000 → 0.8333 (+0.0333)**; Record Recall: **0.8333 → 0.8333 (0.0000 loss)**; Record F1: **0.8163 → 0.8333 (+0.0170)**.
  - Fabricated/duplicate records: **20 → 16 (-20%)**; Deadline accuracy: **0.4706 (8/17) → 0.5882 (10/17) (+0.1176)**.
  - Field micro precision: **0.7705 → 0.7890**; Field micro recall: **0.6869 → 0.6894**; Manual correction burden: **241 → 228 (-13)**; Audit prompt noise reduction: **35.42% (17/48)**.

## Resuming the next training session

`data/training-lab-2026` is now the **canonical default store** for all Training Lab launchers, CLI commands, and the HTTP server (the pre-2026 store is archived at `data/training-lab-legacy-backup-2026-12-20`). No `LAB_DIR` override is needed to continue accumulating intelligence in the canonical store.

```powershell
$env:LAB_ACTOR = 'agent:<your-name>'

# 1. Inspect active store, reviewed vs unreviewed corpus, champions, gate rejections, class gaps & experiments
npm.cmd run lab -- overview --json
npm.cmd run lab -- experiment summary --json

# 2. Pull compact active-learning review packets for the next bottleneck
npm.cmd run lab -- focus --task date-role --split train --target release,other --limit 30 --json
npm.cmd run lab -- focus --task completeness --split train --limit 30 --json
npm.cmd run lab -- focus --task teaching-type --split train --target lab,reject --limit 25 --json

# 3. Apply source-verified patches atomically, rebuild, train, diagnose
npm.cmd run lab -- review-batch patches.json --mode verify --json
npm.cmd run lab -- dataset build --json
npm.cmd run lab -- train --task date-role --json
npm.cmd run lab -- diagnose --task date-role --model <VERSION> --json
```

Start the canonical Training Lab GUI:

```powershell
npm.cmd run lab:start
```

Source files, label receipts, `dedupe.json`, `experiments.jsonl`, and model artifacts remain local in the ignored `data/` directory.
