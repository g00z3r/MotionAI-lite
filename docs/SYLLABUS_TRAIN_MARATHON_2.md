# Post-Phase-B deadline precision and supervised refits

This pass started at `exp-030-2026-12-23T04-02-34` with the Phase B working tree and dataset `ds-eac12a10a24f`. The Lab recorded the release as `exp-031-2026-12-23T04-41-24`. Phase A, Phase B, and this pass are uncommitted.

## Deadline and record recovery

- The importer reads each numbered assessment and its dates within the same cell. It pairs labeled test dates in order across an aligned list and suppresses an unweighted duplicate group derived solely from that list. A row with an explicit release and due date uses the due clause. “Due to” clauses and supporting-documentation policy text cannot supply an assessment deadline.
- A named deadline can wrap into an adjacent aligned source row. An exam date can wrap inside its open parenthetical. Competing dates remain available for review. A teaching week can supply a named test date when the corresponding entry in a separate grading date list agrees. Other week starts remain context.
- Schedule aliases with a matching date and unique weighted counterpart merge into that record. A contradictory named project phase stays open. A summary date with an unidentified deliverable stays a review option. The interpreter does not split conflicting date options into extra deliverables.
- This recovered seven exact deadlines on the frozen 20-outline validation slice. The 19 train deadline false positives included two shifted test dates and dates carried by unmatched duplicate or policy records. The final result was zero. The train deadline gain also includes recovering the date of a project from its explicitly named wrapped deadline.

## Benchmarks

Assessment F1 scores records. The fabricated or duplicate column covers all record kinds. Exact deadlines include missing assessments in the denominator. Interactions are estimated review actions per outline.

| Slice | Assessment F1 | Relationships | Fabricated or duplicate | Exact deadlines | Incorrect associations | Interactions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Legacy validation, 9 outlines | 95.89% → **95.89%** | 0/3 → 0/3 | 12 → 12 | 11/19 → **14/19** | 0 → 0 | 2.78 → **2.56** |
| Frozen validation, 20 outlines | 87.12% → **90.12%** | 13/19 → 13/19 | 37 → **33** | 23/39 → **30/39** | 0 → 0 | 3.65 → **3.00** |
| Expanded validation, 30 outlines | 75.70% → **77.93%** | 13/20 → 13/20 | 53 → **49** | 23/39 → **30/39** | 0 → 0 | 4.33 → **3.90** |
| Frozen train, 25 outlines | 76.36% → **81.90%** | 55/79 → 56/80 | 87 → **66** | 67/109 → **75/109** | 19 → **0** | 7.24 → **6.08** |
| Complete train, 35 outlines | 76.55% → **82.02%** | 55/79 → 56/80 | 91 → **69** | 67/109 → **75/109** | 19 → **0** | 6.23 → **5.34** |

The before values on the new slices use a preserved copy of the Phase B code and bundles on the final answer keys. The 20 new outlines emphasize compact preliminary grading and course requirements. They widen assessment coverage but add no exact dates to these benchmarks. Expanded validation still reports eight incorrect automatic values across fields and five unsupported suggestions under the Lab metric.

| Slice | Dataset | Phase B reference | Release run |
| --- | --- | --- | --- |
| Legacy validation | `ds-b80755cb5c56` | `2026-12-23T04-15-56-741Z-interpreter` | `2026-12-23T04-38-47-350Z-interpreter` |
| Frozen validation | `ds-eac12a10a24f` | `2026-12-23T04-15-58-920Z-interpreter` | `2026-12-23T04-38-56-057Z-interpreter` |
| Frozen train | `ds-eac12a10a24f` | `2026-12-23T04-16-00-019Z-interpreter` | `2026-12-23T04-38-56-396Z-interpreter` |
| Expanded validation | `ds-fde75bedf47f` | `2026-12-23T04-33-10-151Z-marathon2-phase-b-control` | `2026-12-23T04-38-51-717Z-interpreter` |
| Complete train | `ds-fde75bedf47f` | `2026-12-23T04-33-11-029Z-marathon2-phase-b-control` | `2026-12-23T04-38-59-010Z-interpreter` |

The Lab-only hybrid control `2026-12-23T04-15-58-973Z-hybrid-end-to-end` reached 88.20% assessment F1, 27/39 exact dates, four incorrect associations, and 35 fabricated or duplicate records on the same frozen validation keys. The application release retained the existing source-backed suggestion models.

## Supervised review and fitting

This pass applied 756 agent-source-verified operations across 171 unique documents. The reviews covered 81 Carleton, 56 Western, 32 McMaster and two Queen’s outlines. Twenty complete keys from the existing Carleton collection account for 457 operations. The focused review added 299 operations covering assessment type, teaching type, completeness and date role. It included separate release, meeting, exam-window and deadline mentions. No PDFs were collected and no new labels were independently human-verified.

| Fitting checkpoint | Work |
| --- | --- |
| `ds-172053851296` | Ten complete keys and a date-role refit |
| `ds-95450a53335b` | Ten more complete keys and 125 focused semantic labels. Refit completeness and assessment type. |
| `ds-c2de6f5d6834` | 150 source-checked date mentions saved before the final rare-class batch |
| `ds-fde75bedf47f` | 24 more rare-class reviews, final refits for all four tasks, and a matched compact completeness comparison |

The Lab checked split grouping and excluded related documents that crossed frozen splits. The final dataset contains 5,111 examples, up from 4,799. Training rose from 3,638 to 3,775 and validation from 1,083 to 1,258. The four refits used 2,807 training examples, up 137 from the prior snapshot. The individual gains were 72 date-role, 40 assessment-type, five teaching-type, and 20 completeness examples. The final validation set has 30 usable complete outlines and train has 35. The legacy snapshot is preserved. The locked test peek count remained at five.

| Task | Validation examples | Champion → refit macro-F1 | Accuracy | Critical errors | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| Date role | 411 | 0.7410 → 0.7158 | 82.24% → 82.24% | 40 → 42 | Kept `date-role-07f608af26`. |
| Assessment type | 206 | 0.9258 → 0.9221 | 92.72% → 92.23% | 5 → 6 | Kept `assessment-type-77ba705d31`. Essay recall fell. |
| Teaching type | 85 | 0.8433 → 0.8021 | 87.06% → 82.35% | 6 → 10 | Kept `teaching-type-ffb16be107`. Rejection recall fell. |
| Completeness, v4 | 110 | 0.5865 → 0.5226 | 60.91% → 57.27% | 14 → 14 | Kept `completeness-95a88dde27`. Missing, resolved and flexible recall fell. |
| Completeness, compact | 110 | 0.5865 → 0.4955 | 60.91% → 54.55% | 14 → 15 | Missing recall was 55.88%, below the 70% catch-all gate. |

The runtime still bundles the date-role, assessment-type and teaching-type champions. Completeness remains a Lab classifier. Review patches, matched gate results, and the compact feature recipe are under the ignored Lab `marathon2/` directory.

## Verification and remaining work

- Application and Lab builds passed. All 171 tests passed, including six new importer regressions.
- The adaptation smoke test passed. The three public outlines matched all 46 assessments, with exact dates and weights where expected.
- An isolated server with an absent `LAB_DIR` loaded the three packaged models. A preview wrote no bytes. Confirmation saved the reviewed assessments and document. Restarting the same isolated workspace with Phase B left the confirmed records and database bytes intact.
- `npm start` restored the local site at `http://127.0.0.1:3001` with importer `15B.3.3+prose-deadlines.1+hybrid-suggestions.2` and an absent `LAB_DIR`. Health returned HTTP 200. The read-only import preview retained original source evidence and the recurring assessment link. The live database SHA-256 remained `4FB3FD853E9C8479F3765893A1616FB206D74CE0ACFD6C40F15905332A582C9B` and academic revision remained 200.
- The biggest remaining weakness is recognizing and dating recurring coursework when the source expresses timing as a rule or refers students to another system. The frozen train slice still has 34 missed exact dates, including a large cluster of weekly reading assignments. Several covered classes, especially help sessions, practical work and tutorial exercises, still have little or no fitting evidence.
