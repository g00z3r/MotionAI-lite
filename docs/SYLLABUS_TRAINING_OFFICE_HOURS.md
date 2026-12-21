# Training Lab office-hours follow-up

The Lab promoted `teaching-type-ffb16be107` as its ninth champion. It found all 17 office-hours examples and classified 74 of 84 teaching examples correctly on the established validation set. The earlier best found 15 of 17 and got 73 of 84 overall.

Session 5 left `teaching-type` as the only task without a registered champion. The strongest previous model answered 73 of 84 validation examples correctly and found 15 of 17 office-hours entries. The two misses belonged to one outline with weekday-and-time rows under a separate Office Hours heading. In `ds-6f3d10a1016c`, the 48 office-hours training examples included standalone weekday-and-time anchors from just one course. The Lab had additional named and inline examples.

## Source reviews

Read 61 pages across eight eligible training-split PDFs. Visual inspection verified the office-hour lines and table layout. The Lab received 226 verified operations in the focused batch, 72 in a second completion batch, and 34 explicit date-role labels after snapshot verification. Four outlines reached complete status. The other four were read end to end and annotated for teaching and office hours, with other record coverage left open. The table cites zero-based Lab row numbers within each PDF page.

| Outline | Office hours and contrasting teaching evidence | Lab status |
| --- | --- | --- |
| Carleton CLCV 2010A, `e2a2e6df9cd935e1` | Monday 1:35–2:25 or by appointment. The separate Tue/Thu lecture uses 2:35–3:55. Both clock ranges lack a meridiem. p. 1 rows 3–7, 11. | Complete, rev 89 |
| Western COMPSCI 2035B, `2abe7bee00bc5b51` | The instructor table puts Thursday 14:30–15:30 under Office Hours for Dr. Wang. Lecture times are listed separately, and lab sections 002/003 meet on Mondays. p. 1 rows 4–5, 14–19 and p. 3 rows 59–63. | Complete, rev 96 |
| Queen’s PSYC 948, `3e31e9cbeec8f343` | Student hours before/after class and by appointment. The booking site supplies available slots. The class is a Monday seminar with no given clock time. p. 1 rows 2–11, 34–44 and p. 5 rows 190–203. | Complete, rev 39 |
| Queen’s PSYC 802, `4ed08b4f0a547f91` | Instructor slots before/after class or lab and by appointment, with weekly options in the booking system. The TA has Friday 14:00–15:00 student hours. The Thursday 22:00 line is a comprehension-check cutoff. p. 1 rows 2–18 and p. 2 rows 70–75. | Targeted, rev 20 |
| Carleton ELEC 5100, `ba5c50d8c5bdb28d` | Wednesday 14:30–16:00 in ME4144, with arranged alternatives including Zoom. Lecture outline topics under another heading are separate from this offer. p. 1 rows 15–25 and pp. 2–3 rows 49–91. | Targeted, rev 8 |
| Carleton ELEC 4601, `f47381708eda0f4c` | Instructor hours are Tue/Thu 14:35–15:35. The TA table’s separate column says by appointment. Tue/Thu 13:05–14:25 is the lecture in Loeb C264. Exact lab times come from the student’s timetable. p. 4 rows 113–128. | Complete, rev 98 |
| McMaster IBH 2BA3, `f334b9152ebc9361` | Monday and Wednesday 1–2 or by appointment, split over three lines. No meridiem. The two in-person lecture blocks appear separately. p. 1 rows 9–14, 21–24 and p. 4 rows 103–109. | Targeted, rev 10 |
| McMaster COMMERCE 1MA3, `f8384b68f9c4b8d7` | Two columns give Wednesday 09:30–11:30 in DSB 233 for C02/C03/C04 and Thursday 11:00–13:00 in DSB 234 for C01/C05/C06. Both require advance email booking. p. 1 rows 11–20. | Targeted, rev 20 |

The four complete reviews also reconciled coursework and policies. CLCV 2010A had repeated schedule mentions of the essays, quizzes and exam, four missed dates, and a missed participation requirement (pp. 2–3 rows 42–87). COMPSCI 2035B had missing assignment release and due dates, a duplicate Thursday lecture, an omitted lab section, and a lab drop rule (pp. 1–3 rows 4–5, 55–77). PSYC 948 had missing coursework records and performance-ranked weights without numeric percentages. The PDF disagrees with itself on whether the contrarian posts questions (p. 1 rows 42–44 and pp. 2–5 rows 46–204). ELEC 4601 had missing lab work, a missing midterm, missing final exam weight and thresholds read as standalone assessment weights. The source supplies no term year (pp. 2–4 rows 58–128).

The first batch entered snapshot `ds-cc15a65394fc` with 15 additional teaching examples: eleven office-hours offers, three lectures and one rejected coursework cutoff. The best fit with `teaching-type/v4` still got 73/84 overall and 15/17 office-hours examples, on the same 84 validation items. More data exposed the failure without resolving it at that stage. The recurring issue was the scope of bare time rows. Some really were office hours, while rows under a newer class label could retain a stale Office Hours heading in the PDF extraction.

## Feature and benchmark results

The teaching classifier now learns from the relationship between a weekly time row and its closest explicit schedule label. Version 5 added a cue from the existing nearby text. That cue fired on several classroom time rows that had inherited an office-hours heading. Version 6 uses a bounded same-page source lookback and recognizes explicit lecture, lab and tutorial labels separately. The classifier still decides the class, and the feature reads source layout before review. The other eight feature versions and the production importer are unaffected.

| Run | Teaching validation correct | Office hours found | Macro-F1 | Critical errors |
| --- | ---: | ---: | ---: | ---: |
| Interpreter rules | 53/84 | 17/17 | 0.6130 | 27 |
| Previous strongest, `teaching-type-eeaabce0e4` | 73/84 | 15/17 | 0.8719 | 6 |
| Best after adding only labels, `teaching-type-c2d24f0a19` | 73/84 | 15/17 | 0.8697 | 6 |
| Best with the first scope cue, `teaching-type-6156c1b80f` | 73/84 | 15/17 | 0.8697 | 6 |
| Promoted `teaching-type-ffb16be107` | 74/84 | 17/17 | 0.8796 | 6 |

The champion is a linear SVM with minimum document frequency 1, no class weighting and C=30 selected by document-grouped cross-validation. It has one office-hours false positive on the 84 items. The validation row says “Time” beneath a lettered Lectures heading (Western CS 4481A, `866885fbb124c6b8`, p. 1 rows 12–17). Record it as a limitation and seek independent training layouts with the same label pattern before further changes.

Nine new teaching versions were saved, bringing the Lab total to 226 versions and nine registered champions. The strongest version passed the ordinary gate across 84 examples from 55 validation outlines and reproduced exact weights and metrics. Frozen validation IDs and verified labels remained identical. The new model reads an additional layout feature. The locked test set was left unopened.

## Dataset and verification

- Added 105 training examples in total. Fifteen are teaching types, 74 date roles, nine assessment types and seven section kinds. Four outlines became usable as whole-document answer keys. Scope-only reviews train the teaching classifier while full reconciliations also support measuring missing, duplicated and misplaced records across the entire outline.
- The model was fitted on `ds-3a20eed4fda3`. A final dataset check found that coverage had derived `other` for real schedule dates in Queen’s PSYC 948 (p. 5 rows 191–203) and Carleton ELEC 4601 (p. 2 rows 60–86). Explicit role labels in `ds-fbbd6eba6d12` repair those dates without asserting the missing ELEC 4601 year. The final snapshot has byte-identical teaching examples to the fitting snapshot, including the validation examples.
- Lab verification includes two complete-review batch dry runs and the date-role batch dry run, `models gate`, `models promote`, `reproduce`, and validation through `--model champion`. `npm run build`, `npm run lab:build` and `npm test` passed, including 148 tests. The targeted regression covers standalone weekday slots, inline student hours, a newer tutorial or lecture label and date-like strings.
- Local patches, diagnostic output and training logs are under `data/training-lab-2026/session5/` with the `office-` prefix. The Lab history record is `exp-019-2026-12-21T05-19-12`.
