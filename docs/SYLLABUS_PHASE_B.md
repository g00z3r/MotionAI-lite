# Phase B syllabus structure

Phase B changes the importer to `15B.3.2`. The local site serves `15B.3.2+prose-deadlines.1+hybrid-suggestions.2`. The Training Lab recorded `exp-030-2026-12-23T04-02-34` after the three frozen benchmarks and the read-only application preview.

## Parser and Lab changes

- PDF interpretation repairs recognized ligatures and bounded broken-font substitutions. Source excerpts, document search and PDF coordinates still use the original extracted row.
- Grading tables retain the deliverable title beside a numeric row index. Explicit counts and item shares stay with their grouping. Numbered items link to a unique grading parent when their source corroborates the relationship. A contextual week stays open unless a due column or an explicit timing statement establishes the date.
- Evaluation prose supplies named tasks and stated percentages. A points or marks scale supplies percentages only when its denominator is explicit. Capped schemes remain informational. Release-only rows and institutional grading thresholds are filtered before they can create assessments.
- Future Lab snapshots skip unmatched weekly schedule dates when deriving gold date roles. Focus uses the newest compatible model if the requested model or champion is stale, then falls back to its baseline ranking when necessary. A training-only focus run requested stale `teaching-type-4ae35d0634` and returned three items using `teaching-type-6a2d7f8c01`.

## Frozen benchmarks

| Slice | Assessment F1 | Correct relationship checks | Fabricated or duplicate records | Exact deadlines | Incorrect associations | Review interactions per outline |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Expanded validation, 20 outlines | 72.63% → **87.12%** | 0/19 → **13/19** | 61 → **37** | 19/39 → **23/39** | 2 → **0** | 5.85 → **3.65** |
| Legacy validation, 9 outlines | **95.89%** | 0/3 | **12** | **11/19** | **0** | **2.78** |
| Complete train, 25 outlines | 61.39% → **76.36%** | 17/49 → **55/79** | 99 → **87** | 57/109 → **67/109** | 19 → **19** | 7.96 → **7.24** |

The Lab checks relationships when a matched assessment has a reviewed or predicted parent. Train recovered additional child records and changed the number of relationships scored. Review interactions are simulated lower bounds. The expanded validation report still flags one unsupported suggestion and five incorrect automatic values across fields. Both counts were present in the reference run. Its deadline association count is zero. The train slice still has 19 incorrect deadline associations.

| Slice | Dataset | Phase A reference | Phase B run |
| --- | --- | --- | --- |
| Expanded validation | `ds-eac12a10a24f` | `2026-12-23T02-40-53-277Z-interpreter` | `2026-12-23T04-01-16-009Z-interpreter` |
| Legacy validation | `ds-b80755cb5c56` | `2026-12-23T02-41-18-106Z-interpreter` | `2026-12-23T04-01-09-775Z-interpreter` |
| Complete train | `ds-eac12a10a24f` | `2026-12-23T02-41-33-683Z-interpreter` | `2026-12-23T04-01-14-898Z-interpreter` |

Before editing, the live version and expanded reference were confirmed in `2026-12-23T03-43-16-022Z-interpreter`. The Lab-only hybrid comparison `2026-12-23T03-43-16-032Z-hybrid-end-to-end` reached 75.14% assessment F1, 55 fabricated records, and 25/39 exact dates with 10 incorrect associations. The release uses the application importer. The existing snapshots, labels and champion models were retained. Locked `testPeeks` stayed at 5.

## Verification

- `npm run build` and `npm run lab:build` passed. Vite reported its existing bundle-size and dependency-comment warnings.
- `npm test` passed all 165 tests, including the 162 existing cases. The new cases cover font repair and original evidence, indexed groups and recurring children, and points and policy prose.
- `node --import tsx tests/adaptation-smoke.ts` passed the isolated scheduling, persistence and HTTP checks.
- `npx tsx evaluation/evaluate-syllabus.ts` matched all 46 assessments across three public PDFs with exact dates and weights where expected.
- `npm start` restored the local site on port 3001. Its read-only syllabus preview returned the new version, an original PDF excerpt and a linked recurring assessment with the source count. The database checksum and academic revision stayed the same.
