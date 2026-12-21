# Whole-outline import evaluation

The current Motion importer matched **42 of 52 expected records** on three locked outlines. It produced 47 draft records, five of which did not match the reviewed records. **All three outlines needed corrections.** The most persistent problem was connecting the pieces of a course requirement across a grading table, a schedule and prose. Motion often captured one piece while dropping another or turning the same requirement into multiple draft items.

## Completed Training Lab reviews

Completed the four outlines left at targeted-review status in the office-hours pass. All four are in the training split. All seven review coverage categories were checked against the full outlines. The verified batch applied 595 operations and produced four usable whole-document answer keys. The new snapshot `ds-b80755cb5c56` added 122 date-role examples. New assessments, activities, grading clauses and links are in the answer keys. Validation and test examples and answer keys are identical to `ds-fbbd6eba6d12`. Row numbers below are zero-based Lab source rows.

| Outline | Finished review | Verified decisions |
| --- | --- | --- |
| Queen’s PSYC 802 `4ed08b4f0a547f91` | Rev 126, 24 live records | Recovered ten Friday lab assignments and the best-nine rule. Kept the April 21 project deadline distinct from its April 24 grace-period cutoff. Preserved the April 2 versus April 3 final exam conflict. Recorded the rank-dependent grade weights and completion requirements. pp. 2–3 rows 63–132, p. 4 rows 172–187, p. 6 rows 210–249. |
| Carleton ELEC 5100 `ba5c50d8c5bdb28d` | Rev 125, 17 live records | Recovered the 60% project and its five components, plus participation. Kept week-based deadlines provisional and their calendar dates unresolved. Preserved the printed end-time ambiguity and combined two references to the same October break. p. 1 rows 19–25, pp. 2–3 rows 49–103, p. 4 rows 130–141. |
| McMaster IBH 2BA3 `f334b9152ebc9361` | Rev 216, 23 live records | Recovered the ten January 1 SmartBook releases and their distinct closing dates. Kept one February 28 midterm, one registrar-scheduled final and one Avenue project with the date unresolved. Recorded best ten of eleven quizzes and the conditional midterm redistribution. pp. 4–7 rows 124–226 and pp. 10–11 rows 319–370. |
| McMaster COMMERCE 1MA3 `f8384b68f9c4b8d7` | Rev 186, 38 live records | Kept one midterm and two reports, added the mandatory team contract and attendance, and linked Smartbook chapters to their tentative deadlines and drop rule. Preserved section-specific class/test scheduling and the registrar-scheduled exam as unresolved. p. 1 rows 11–20, pp. 4–8 rows 102–272, pp. 10–11 rows 314–357, p. 17 rows 515–551. |

## Benchmark

The standard evaluator reran `motion-deterministic@15B.2` from the original PDFs through the application’s preview entry point. Nine fully reviewed development-validation outlines were used to diagnose errors. The final test used the three complete outlines in the frozen test split. No document from either cohort appeared in the train examples of any of the nine champion artifacts. The locked result was recorded in one interpreter run and the score was not used to tune an importer or model. The three locked outlines were the complete answer keys available among 146 test-split documents in this dataset. They cover two institutions, so the result has limited breadth.

| Current importer | Development validation | Locked test |
| --- | ---: | ---: |
| Outlines | 9 | 3 |
| Expected records matched | 80/96 (83%) | 42/52 (81%) |
| Draft records matched | 80/100 (80%) | 42/47 (89%) |
| Expected records missing or of the wrong kind | 16 | 10 |
| Draft records with no match | 20 | 5 |
| Exact dates among matched assessments with a verified date | 8/17 | 3/3 |
| Exact dates across all assessments with verified dates, counting missing assessments | 8/19 | 3/6 |
| Grading-policy mode and calculation flag correct | 8/9 | 3/3 |
| Fully correct outlines | 0/9 | 0/3 |

A record match establishes that Motion found the same type of item. Dates, weights, relationships and other fields are scored separately. The whole-outline criterion requires all reviewed records and their checked fields and links to match. An unmatched draft record can be a duplicate, a passage treated as an obligation, or a real item with incompatible kind or schedule fields. Archived draft comparisons reproduced the fresh-run record and field counts and supplied source evidence for the error analysis.

| Locked outline | Expected records found | Exact known assessment dates | Main remaining corrections |
| --- | ---: | ---: | --- |
| McMaster civil engineering `1bf4b4859f339086` | 23/24 | 2/2 | October 14 no-lecture/no-tutorial recess was absent. Some counts and deadline statuses still needed correction. p. 2 row 68. |
| McMaster history `471f4f46cf1f1685` | 8/15 | 1/4 | The first paper and presentation were combined. The second presentation and multiple grade groups were missing. The schedule and detailed grading rules put separate dates and shares on the paper and presentation. p. 2 rows 52, 63, p. 3 rows 74–93, p. 4 rows 119–143 and p. 5 rows 155–161. |
| McGill occupational therapy `df3430d66a8af1ae` | 11/13 | No verified fixed dates | Saunders’s optional Wednesday availability and the combined teaching-format record were missing. Source confirmation is needed for the individual office-hours dates. p. 1 rows 4–7 and 22–24. |

## What broke most often

1. **Components lost their deadlines or weights when information was split across sections.** On the locked test, Motion matched only two of five grade groups and got two of 12 tested parent links right. The history outline puts the first paper and presentation under one 18% heading, then gives them separately as 13% and 5% with an October 29 paper and an October 27 presentation. Both dates were lost as individual obligations. The development set has independent examples of the same failure. An electrical engineering schedule supplies Test 2 on p. 2 row 59 while its weight is on p. 3 row 74. A psychology outline alternates between “Your Graphical Causal Model,” “DAG presentation” and “Your DAGs,” then supplies the date elsewhere. `0fdc9bf16b7e4c36`, p. 2 rows 58–62 and p. 3 rows 71–86. `bfda77f2b398fbec`, p. 1 rows 37–41, p. 2 rows 42–51, p. 3 rows 71–74 and p. 4 rows 87–96.
2. **Policy and schedule prose became draft obligations.** Of the 20 unmatched records in development validation, existing reviews identify nine irrelevant items, five duplicates and three fabricated records. In Western CS 3331A, the make-up final and generic university exam rules appeared as three extra assessment records. A laser course also gained a lab from a lab tour. `827b9b6b919d527e`, p. 3 rows 105–106, p. 4 rows 146–151 and p. 5 row 178. `0fdc9bf16b7e4c36`, p. 2 row 62.
3. **Teaching scope and exact class availability were fragile.** The locked set missed the civil engineering recess and an office-hours statement wrapped across lines in occupational therapy. Development validation also missed a Western office-hours slot split across rows and columns. The labelled teaching model is downstream of candidate discovery. It has nothing to reclassify when a slot or exception never becomes a candidate. `1bf4b4859f339086`, p. 2 row 68. `df3430d66a8af1ae`, p. 1 rows 4–7 and 22–24. `2644948943ecc456`, p. 1 rows 14–19.

The next importer investigation can target cross-section reconciliation on the development examples. It should link each obligation to its grade container, carry titles and aliases across sections, and attach dates only when the source explicitly connects them. The application already handles aligned local table rows in `structuredAssessments`. The cases above require tracking the relationship across sections and preserving alternate schemes, relative times and missing dates. A separate source-boundary check can exclude exam policies and tour mentions from scheduled obligations and preserve explicit no-class rows.

## Model-assisted comparison and verification

The experimental Lab hybrid used five registered task models on the same nine development outlines. It reduced unmatched draft records from 20 to 16 and changed exact dates from 8/17 to 10/17 among matched assessments. It still found 80 of 96 expected records and produced zero fully correct outlines. The student preview uses the deterministic importer. The hybrid result measures the current Lab refinements over its stored baseline draft. That baseline agreed with the fresh interpreter run on the scored records and fields.

- Completion command `review-batch` passed the dry run and applied all four patches in verify mode. The rebuilt dataset marks all four usable for whole-document evaluation.
- Validation interpreter run and model-assisted comparison were saved under `data/training-lab-2026/session5/whole-outline-*`. The final locked interpreter run is `2026-12-21T05-32-07-437Z-interpreter`, with experiment history `exp-020-2026-12-21T05-34-43`. This pass was a data review and evaluation pass.
