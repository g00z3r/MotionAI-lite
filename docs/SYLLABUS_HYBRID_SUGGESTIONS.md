# Supervised syllabus model refits & staged hybrid suggestions

This Train Deep session shifted emphasis from single-layout deterministic rules to multi-cycle supervised annotation, model refitting, root-cause diagnosis of why the Lab hybrid had not translated into production, and staging a source-backed candidate-suggestion and policy-prose guard behind `MOTION_SYLLABUS_HYBRID_SUGGESTIONS=1` (`15B.3.1+hybrid-suggestions.1`, default off).

The local site on `127.0.0.1:3001` was offline during checks; all comparisons use committed `15B.3.1` (`fca205a`) on the frozen validation snapshot `ds-b80755cb5c56` (nine complete outlines) and the immutable training snapshots `ds-7d977729e221` and `ds-6a07f601190b`. Zero locked test documents were inspected or opened (`testPeeks` unchanged at 5).

## 1. Multi-cycle supervised annotation & refitting

Two full annotation -> immutable dataset -> matched-control refit -> promotion-gate cycles were executed strictly on eligible, deduplicated `train`-split documents across McMaster, Western, Carleton, and Queen's:

- **Cycle 1 (`ds-7d977729e221`)**: Applied **101** source-verified `date-role` labels across **51** train documents targeting five failure families: `release` vs `deadline` open/close windows, material-coverage date ranges (`other`), schedule-table rows with embedded tests/presentations, sessional/exam-period dates (`teaching-schedule`), and historical/URL/non-date (`24/7`) tokens (`other`). `date-role` train examples rose from `1,037 -> 1,138`. Refit `date-role-d90240150c` (`linear-svm`, `sqrt-balanced`, `C=0.3`, `minDf=1`) beat both the matched control `date-role-5a3d09c27d` on `ds-ecaba6b88e15` (`0.6738 -> 0.7312` macro-F1, `+0.0574`) and prior champion `date-role-9d384aa449` (`0.7183 -> 0.7312`), passing all gate checks and exact reproduction.
- **Cycle 2 (`ds-6a07f601190b`)**: Slice diagnostics exposed a single-document training skew (`e2a2e6df9cd935e1` contributed 23 `isTable=true` rows auto-derived as `other` because numbered class dates had no explicit label). Applying **97** additional source-verified operations across **55** train documents — correcting **21** mis-derived class-lecture table rows in `e2a2e6df9cd935e1`, adding **20** new table `date-role` examples across 7 courses, and adding **56** verified semantic examples (**22** `assessment-type`, **17** `teaching-type`, **17** `completeness`) — produced **198** total verified operations (**177** net new fitting examples plus 21 corrected derived labels) across ~90 distinct train documents.

### Learned parameter changes & champion decisions

| Task | Train examples consumed (before -> after) | Val examples (73/57/55/29 docs) | Prior champion macro-F1 (acc) | Matched control macro-F1 | New challenger macro-F1 (acc) | Critical errors (prior -> new) | Decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `date-role` | 1,037 -> 1,158 (+121 net, +21 table relabeled) | 259 | 0.7183 (82.24%) | 0.6738 (`ds-ecaba6b88e15`) | **0.7732 (86.49%)** (`date-role-83f35021b1`) | 24 -> **22** | **Promoted** (exact repro passed) |
| `assessment-type` | 367 -> 389 (+22) | 151 | 0.9161 (92.05%) | 0.8915 (`ds-ecaba6b88e15`) | **0.9235 (92.72%)** (`assessment-type-77ba705d31`) | 5 -> **4** | **Promoted** (exact repro passed) |
| `teaching-type` | 277 -> 294 (+17) | 84 | **0.8796 (88.10%)** | — | 0.8656 (86.90%) (`teaching-type-d1ed0ff3d9`) | 6 -> 7 | **Retained** `teaching-type-ffb16be107` |
| `completeness` | 328 -> 345 (+17) | 82 | **0.5492 (65.85%)** | — | 0.5328 (63.41%) (`completeness-a30b255aa4`) | 12 -> 13 | **Retained** `completeness-95a88dde27` |

On held-out `date-role` validation, `date-role-83f35021b1` improved every class (`deadline` F1 `0.8652 -> 0.8791`, `release` F1 `0.4167 -> 0.5000`, `teaching-schedule` F1 `0.8526 -> 0.8941`, `other` F1 `0.7385 -> 0.8197`), improved calibration (Brier `0.2622 -> 0.2418`, ECE `0.0758 -> 0.0693`), and lifted McMaster accuracy from `81.94% -> 90.28%` (`0.7656 -> 0.8145` macro-F1), Western macro-F1 `0.7453 -> 0.8038`, and Carleton accuracy `79.22% -> 81.82%`.

## 2. Why the Lab hybrid had not translated into production

Root-cause investigation identified three blockers:

1. **Boundary isolation**: `training-lab/core/hybridEvaluate.ts` operated only on Lab `DraftRecord[]` using gitignored `data/training-lab-2026/models/` artifacts, with no server inference bridge or fallback.
2. **Cross-assessment spillover & conflicting overwrites**: The prior hybrid matcher scanned `${m.previous} ${m.text}` with unranked `.find(...)`, causing titles mentioned 1–3 rows earlier (e.g., `Final Project` above `Assignment 1: Due: Feb 3` in CS 4452B, `Mid-year Exam`/`Final Exam` in ARTSSCI 1D06, `In-class test` in COMMERCE 1MA3) to attach to another assessment's deadline and overwriting explicitly `conflicting` dates (`HISTORY 721`).
3. **Auto-acceptance risk**: Even after fixing row-scoped ownership, auto-accepting model predictions at `P(deadline) >= 0.60` increased false deadline associations from `16 -> 28` on the 19 complete train outlines. Auto-accepting uncertain predictions violates Motion's student-autonomy contract.

## 3. Source-backed hybrid suggestions & paired evaluation

`server/features/academic/syllabusHybridSuggestions.ts` bridges the two promoted local linear-SVM models (`date-role-83f35021b1`, `assessment-type-77ba705d31`) into the production preview behind `MOTION_SYLLABUS_HYBRID_SUGGESTIONS=1` (`15B.3.1+hybrid-suggestions.1`):

- **Ranked source-backed date suggestions (never auto-accepted)**: For undated non-aggregate assessments (excluding `unannounced` and `conflicting`), `rankDateSuggestions` scores all layout date mentions with `date-role-83f35021b1`, enforces strict numbered-item disjointness and row/block ownership, rejects strong `release`/`other` mentions, attaches exact `SourceEvidence` and `inferredYear` flags, and surfaces top-3 choices through `shared/syllabusResolution.ts` (which independently verifies `matchingDateEvidence`, term bounds, and `>= releaseDate`).
- **Conservative policy-prose hallucination guard**: Only standalone unweighted, undated, non-aggregate, parentless draft assessments predicted as `reject` at confidence `>= 0.85` by `assessment-type-77ba705d31` are suppressed.
- **Graceful fallback**: If the flag is off or model artifacts are absent, previews run the standard deterministic `15B.3.1` path unchanged.

### Frozen validation (`ds-b80755cb5c56`, 9 complete outlines)

| Configuration | Assessment F1 (P / R) | Fabricated recs | Exact auto deadlines | False auto deadlines | Top-1 / Top-2 / Top-3 candidate acc. | Typing fields | Est. interactions / syllabus | Est. corrections / syllabus | Unsupported suggestions | Median latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Default `15B.3.1` (`2026-12-23T01-28-44-080Z-interpreter`) | 92.10% (87.5% / 97.2%) | 16 | 10/19 (52.6%) | 0 | 33.3% / 33.3% / 33.3% (4/12) | 11 | 3.44 | 2.33 | 0 | 92 ms |
| Staged `prose-deadlines.1` (`2026-12-23T01-28-47-535Z-interpreter`) | 92.10% (87.5% / 97.2%) | 16 | 11/19 (57.9%) | 0 | 36.4% / 36.4% / 36.4% (4/11) | 10 | 3.22 | 2.22 | 0 | 93 ms |
| **Staged `hybrid-suggestions.1`** (`2026-12-23T01-28-51-152Z-interpreter`) | **95.89% (94.6% / 97.2%)** | **13 (-3)** | 10/19 (52.6%) | **0** | **41.7% / 41.7% / 41.7% (5/12)** | **10 (-1)** | **2.89 (-0.56)** | **2.00 (-0.33)** | **0** | 97 ms |
| Fixed Lab Hybrid (`2026-12-23T01-28-54-922Z-hybrid-end-to-end`) | 95.89% (94.6% / 97.2%) | 12 (-4) | 14/19 (73.7%) | **0** (was 1) | 41.7% / 41.7% / 41.7% | 10 | 2.89 | 2.00 | 0 | — |

### Complete train generalization (`ds-6a07f601190b`, 19 complete outlines) & broad 80-syllabus audit

- **19 complete train outlines** (`2026-12-23T01-29-32-862Z-interpreter` vs `2026-12-23T01-29-37-986Z-interpreter`): Top-1/Top-2/Top-3 candidate accuracy rose from **5.56% (1/18) -> 44.44% (8/18)** (8×), typing fields fell **92 -> 85**, no-typing syllabi rose **15.8% -> 21.1%**, estimated interactions/syllabus fell **9.37 -> 8.79**, fabricated records fell **90 -> 87**, false automatic deadlines remained unchanged (**0 new**), and median latency stayed **118 ms**.
- **80-syllabus deduplicated non-test cross-institution audit** (25 McMaster, 25 Carleton, 25 Western, 5 Queen's): **43/80 (53.8%)** syllabi improved — **29/80** gained **83** undated assessments with **105** source-backed date suggestions (12/25 McMaster, 8/25 Carleton, 8/25 Western, 1/5 Queen's) and **25/80** had **40** unweighted/undated policy-prose hallucinations cleanly suppressed — with **0** automatic due-date mutations, **0** unsupported date suggestions, and median latency **97 ms -> 103 ms**.

## 4. Verification & activation criteria

- Passed: `npm run build`, `npm run lab:build`, **159/159** `npm test` (including new hybrid-suggestion and candidate-gating tests), `tests/adaptation-smoke.ts`, five public/provided PDFs (`57/57` expected records, dates, weights, and `0` wrong dates both with flag off and with `MOTION_SYLLABUS_HYBRID_SUGGESTIONS=1`), and isolated HTTP preview/confirmation/rollback smoke on `bfda77f2b398fbec` (verifying byte-preserving preview, `dueDate: null` + top-1 `dateSuggestion: 2026-04-06`, click-to-resolve confirmation through `Store`, and clean rollback to `15B.3.1` preserving saved records).
- Checkpoint: `exp-028-2026-12-23T01-33-22`.
- Remaining before default activation: independent source verification of a sample of the 43 improved non-test syllabi and a release packaging decision for distributing the two pinned JSON model artifacts (~1.1 MB and ~1.8 MB) outside gitignored `data/`.
