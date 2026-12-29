# Train Marathon — Multi-Cycle Supervised Learning, Expanded Evaluation & Bundled Hybrid Suggestions

**Session checkpoint:** `exp-029-2026-12-23T02-47-57` (continuing from `exp-028-2026-12-23T01-33-22` / `ds-6a07f601190b`)  
**Final dataset:** `ds-eac12a10a24f` (`4,799` total examples: `3,638` train / `1,083` val / `78` locked test; `48` usable complete outlines: `25` train / `20` val / `3` locked test)  
**Locked test discipline:** `testPeeks: 5` (zero new locked test peeks)

## 1. Session Annotation & Corpus Gains

All reviews were verified against exact PDF source rows with `--actor agent:antigravity-marathon --mode verify` (agent-verified, distinct from independent human validation). No new PDFs were collected; work focused on the existing 796-unique-syllabus corpus.

| Metric | Start (`exp-028`) | End (`exp-029`) | Session Gain |
| --- | ---: | ---: | ---: |
| Distinct syllabi reviewed in session | — | — | **247** (`233` field-reviewed, `21` complete) |
| Reviewed syllabi in corpus | 455 | **498** | +43 newly opened |
| Complete answer keys (total / usable val / usable train) | 33 / 9 / 19 | **54 / 20 / 25** | **+21 / +11 / +6** |
| Verified annotation operations applied | 5,957 logs | **7,184 logs** | **+1,227 ops** (`648` complete + `579` field) |
| Total verified annotations | 5,043 | **5,858** | +815 |
| Net fitting examples consumed (`ds-eac12a10a24f`) | 4,276 | **4,799** | **+523 net** (`+462` train, `+61` val) |

## 2. Hard-Syllabus Failure Families (61% Train vs 96% Legacy Val Discrepancy)

Auditing the 19 complete train outlines against the 9 legacy validation outlines revealed why the 9-outline benchmark overstated readiness:
1. **Recurring schedule-table assessments missed** (`COMMERCE 1MA3` 4/22 — 13 Smartbook chapters) and **prose/bulleted or points-based grading** (`PSYC 802` 0/12, `PSYC 948` 0/2, `ubc-stat302.pdf`).
2. **PDF ligature / font-encoding corruption** (`ELEC 5100` `reflec3on`/`presenta3on`; Western Sociology `Ɵ`/`Ʃ`).
3. **Fabricated/duplicate assessments** from release-date rows (`COMPSCI 2035B`), policy/threshold prose (`ELEC 4601`, `IBH 2BA3`, Western Senate 15% feedback rule), and numbered row indices (`IBEHS 2EH3` titles `"1"`..`"8"`).
4. **Parent-child grouping failures** (`0/17` on expanded validation, `17/49` on train).
5. **Unscheduled policy-prose teaching hallucinations** (Western's boilerplate `"practical laboratory and performance tests"` spawning phantom `Lab` activities across dozens of syllabi).

Expanding leak-free validation from **9 → 20 complete outlines** (pre-registered before any code/model tuning, covering McMaster, Western, Carleton, Queen's, McGill, Toronto) confirmed the realistic difficulty: default `15B.3.1` drops from 92.10% → **71.43%** assessment F1 and 52.6% → **46.2%** exact deadlines.

## 3. Supervised Learning Cycles, Weak-Model Diagnostics & Matched Controls

### Model Outcomes

| Task | Prior Champion | Best Marathon Challenger | Dataset | Val Macro-F1 (Acc) | Decision |
| --- | --- | --- | --- | --- | --- |
| `date-role` | `date-role-83f35021b1` (`0.7748` on 320 val) | **`date-role-07f608af26`** (`linear-svm/none/C=3`, `min-df=1`) | `ds-eac12a10a24f` (1,327 train / 320 val) | **0.8065 (88.13%)**, 25 crit err vs 26 | **Promoted** (passed all strict gates) |
| `assessment-type` | **`assessment-type-77ba705d31`** (`0.9235`, 92.72%) | `assessment-type-fb621cd750` (503 train) | `ds-eac12a10a24f` (503 train / 151 val) | 0.8907 (92.05%), CV 0.6656 | **Rejected** — preserved champion (3 val `quiz`→`lab-report` confusions pulled `lab-report` P to 0.40) |
| `teaching-type` | **`teaching-type-ffb16be107`** (`v6`, `0.8796`, 88.10%) | `teaching-type-4ae35d0634` (`v7` features) | `ds-634acbf25a30` (369 train / 84 val) | 0.8590 (85.71%), CV 0.7851 (+4.0 pts CV) | **Rejected** — preserved v6 champion & reverted `FEATURE_SPEC` to `v6` |
| `completeness` | **`completeness-95a88dde27`** (`v4`, `0.5492`, 65.85%) | `completeness-60c804c946` (`v5` compact features) | `ds-634acbf25a30` (423 train / 82 val) | **0.6263 (67.07%)**, `flexible` F1 **0.6000** (+37.8 pts) | **Rejected on gate** — blocked only by `missing` recall `0.6296` vs `0.70` catch-all floor; reverted `FEATURE_SPEC` to `v4` to keep champion current |

### Key Scientific Findings from Matched Controls
- **Data-hygiene bug fixed:** Completing 17 new outlines caused `deriveDateRole` to auto-label 65 weekly-schedule and multi-date test rows as `other` (dropping `date-role` `other` recall to 41.8%). Source-verifying all 65 mentions lifted `date-role` validation macro-F1 by +15.5 points and established clean 320-example validation ground truth.
- **Why `completeness` was weak:** A single-feature decision stump beat the 7,641-feature `completeness/v4` linear model on `flexible` (0.5455 vs 0.2222 F1), proving high-dimensional `C:` context words and `A1B:` bigrams drowned out `OVR:` overlap signals. Compact `completeness/v5` (1,444 features) + Cycle 2 data lifted macro-F1 from `0.5492` → **`0.6263`** (+7.71 pts, vs `0.4950` on old data and `0.5143` for v4 on new data — proving features and data were jointly necessary). Reverted to `v4` only so the strict 70% `missing`-recall gate was never bypassed.
- **`min-df=1` vs `min-df=2`:** For `date-role`, `min-df=2` cut rare `release` recall from 80% → 40%, proving `min-df=1` is required.

## 4. Upgraded Student-Facing Hybrid Candidate Intelligence (`15B.3.1+hybrid-suggestions.2`)

- **Bundled standalone runtime artifacts:** Packaged `date-role-07f608af26` (206 KB), `assessment-type-77ba705d31` (297 KB), and `teaching-type-ffb16be107` (120 KB) as `.json.gz` files in `server/features/academic/models/` (**623 KB total**), loaded via `zlib.gunzipSync` with zero dependency on a developer's local `LAB_DIR`.
- **Why `topOne === topTwo === topThree`:** Auditing every unresolved field showed the ranker already placed every retrieved gold answer at rank #1, while misses had `0` candidates due to unweighted same-family echoes blocking weighted assessments, strict `pOther`/schedule-table cutoffs, and missing wrapped-line/prose-due fallback paths.
- **Upgrades in `syllabusHybridSuggestions.ts` & `shared/syllabusResolution.ts`:**
  1. Smarter competing-assessment blocking + multi-tier date candidate generation (`evidence-row`, `same-row-exact`, `same-row-tokens`, `adjacent-line-due`, `block-due`), surfacing 2–3 diverse source-backed options on multi-date assessments while never auto-populating `dueDate`.
  2. New source-supported `weightSuggestions` for unweighted assessments (verified via `matchingWeightEvidence`, never auto-populated).
  3. High-confidence `teaching-type` guard (`reject >= 0.85`) suppressing only unscheduled, non-appointment policy-prose activity hallucinations.

### End-to-End Benchmarks (Individual & Combined)

| Benchmark Slice | Configuration | Run ID | Rec F1 | Assess F1 | Activity F1 | Fab | Deadlines (Err) | Top-1 | Inter/syl | Typing |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Expanded Val (`n=20`, `ds-eac12a10a24f`)** | `15B.3.1` (default) | `2026-12-23T02-40-40-002Z-interpreter` | 75.32% | 71.43% | 67.47% | 66 | 18/39 (2) | 18.5% | 6.40 | 51 |
| **Expanded Val (`n=20`)** | `+prose-deadlines.1` | `2026-12-23T02-40-44-279Z-interpreter` | 75.32% | 71.43% | 67.47% | 66 | 19/39 (2) | 19.2% | 6.30 | 50 |
| **Expanded Val (`n=20`)** | `+hybrid-suggestions.2` | `2026-12-23T02-40-48-749Z-interpreter` | **76.13%** | **72.63%** | **69.14%** | **61** | 18/39 (2) | **40.7%** | 5.90 | **45** |
| **Expanded Val (`n=20`)** | **Combined** (`+prose+hybrid.2`) | `2026-12-23T02-40-53-277Z-interpreter` | **76.13%** | **72.63%** | **69.14%** | **61** | **19/39 (2)** | 38.5% | **5.85** | **45** |
| **Legacy Val (`n=9`, `ds-b80755cb5c56`)** | `15B.3.1` (default) | `2026-12-23T02-41-07-943Z-interpreter` | 86.29% | 92.10% | 66.66% | 16 | 10/19 (0) | 33.3% | 3.44 | 11 |
| **Legacy Val (`n=9`)** | **Combined** (`+prose+hybrid.2`) | `2026-12-23T02-41-18-106Z-interpreter` | **88.08%** | **95.89%** | **68.42%** | **12** | **11/19 (0)** | 36.4% | **2.78** | **10** |
| **Complete Train (`n=25`, `ds-eac12a10a24f`)** | `15B.3.1` (default) | `2026-12-23T02-41-23-143Z-interpreter` | 68.52% | 60.81% | 53.33% | 107 | 57/109 (19) | 4.2% | 8.44 | 107 |
| **Complete Train (`n=25`)** | **Combined** (`+prose+hybrid.2`) | `2026-12-23T02-41-33-683Z-interpreter` | **69.26%** | **61.39%** | **55.39%** | **99** | 57/109 (19) | **37.5%** | **7.96** | **99** |

Zero new unsupported suggestions and zero new incorrect automatic values across all 54 evaluated outlines.

## 5. Verification & Deployment Status

- `npm run build`: PASS (`tsc --noEmit` + Vite production build)
- `npm run lab:build`: PASS
- `npm test`: **162/162 PASS** (including bundled `.json.gz` loading with nonexistent `LAB_DIR`, `weightSuggestions` validation/clearing, and combined `prose-deadlines + hybrid-suggestions`)
- `node --import tsx tests/adaptation-smoke.ts`: PASS
- Public regression PDFs (`evaluation/evaluate-syllabus.ts`): **46/46 TP (100% P/R/Date/Weight, 0 edits)** under default, `hybrid-suggestions.2`, and `combined`
- Isolated HTTP preview → confirm → Store persistence → rollback with `LAB_DIR` nonexistent: PASS (`staged-combined` produced `15B.3.1+prose-deadlines.1+hybrid-suggestions.2` with live suggestions and persisted `rev=0->1`; unsetting flags rolled back cleanly to `15B.3.1`)
- **Production vs staging:** Default remains `15B.3.1` (flags off; local site on `127.0.0.1:3001` was offline; no unapproved production deployment). Standalone packaged `15B.3.1+prose-deadlines.1+hybrid-suggestions.2` is ready in local staging pending independent human validation for default activation.
