# Deployment-first syllabus training · December 22, 2026

`15B.3.1` is wired into the website importer in the working tree and ready for isolated release staging. It retains the cross-section assessment and weight gains while correcting the three false deadlines introduced by the previous workspace version on the public Civil Engineering fixture. The narrower test-list and opening/closing date improvements have independent staging flags. The default local site was offline during the health check. The comparison uses the last locally known published revision, `origin/main` at `d633a20`, and no live runtime was changed.

## Paired benchmark

Nine complete validation outlines from `ds-b80755cb5c56`. Assessment counts are matches of 36 expected. Deadline and weight denominators include missing records. The committed evaluator's deadline headline omits two missed records, so its row below uses its exact due-date field counts, on the same 19 expected deadlines.

| Importer | Assessments | Assessment F1 | Exact deadlines | Exact weights | Whole outlines correct |
| --- | ---: | ---: | ---: | ---: | ---: |
| Committed website reference `15B.2` | 31 | 82.67% | 8/19 | 27/32 | 0/9 |
| Opening workspace `15B.3` | 35 | 92.11% | 13/19 | 32/32 | 0/9 |
| Opening registered-model hybrid | 35 | 95.89% | 16/19 | 32/32 | 0/9 |
| Release candidate `15B.3.1` | 35 | 92.11% | 10/19 | 32/32 | 0/9 |
| Either deterministic staging flag | 35 | 92.11% | 10/19 | 32/32 | 0/9 |
| Registered-model hybrid on `15B.3.1` | 35 | 95.89% | 13/19 | 32/32 | 0/9 |

The release candidate matched 85/96 records versus 80/96 in the committed reference and produced 16 unmatched predictions versus 20. Weight false positives fell from three to one. All three hybrid deadline gains on the current benchmark came from one Western outline with a missing document term. Its assignment deadlines have month and day, and its separate sessional dates establish the year. The hybrid also made one wrong deadline association. The audit's 15 fewer estimated corrections describe the Lab's draft scoring. They are neither observed student edits nor a change to the website's review questions.

The five available public regression PDFs distinguish a course week from a deadline. The opening workspace version attached three Civil Engineering assignments to the dates in a tentative week column. `15B.3.1` preserved all 53 records and weights and restored all 53 expected date values, including unknowns. A named exam or numbered test may still use a meeting date from a week column. The stricter rule leaves three Queen's dates open that previously matched because the weekly schedule places an assessment beside a date. The source also contains stronger timing cues in presentation and submission prose. A narrow join to that independent evidence is a deployable follow-up. The full legacy evaluation needs the missing `biochemistry.pdf`.

## Focused learning and release checks

- **Wrapped test dates.** On McMaster ME 4H03, exact test dates rose from 0/3 to 3/3 and wrong dates fell from two to zero. PDF page 1 rows 33–34 list the dates. Page 3 rows 91–93 corroborate the three titles and weights. The parser pairs each date with its parenthetical test label, requires unique existing assessments and retains the source lines. The audit screened 496 deduplicated, non-test PDF layouts. Two reached paired fresh preview in about 2.5 seconds. ME 4H03 was the sole positive case and other draft facts matched. A Western validation outline was an unchanged fallback case. The nine source-checked values are local evaluation examples. No classifier was refit and no fitting dataset changed.
- **Opening and closing dates.** Rechecking the previous three McMaster PDFs against the new base reproduced 19/28 to 28/28 exact closing dates and 0/28 to 28/28 opening dates. Unrelated assessments matched. Two samples informed development. Both flags need independently checked positive layouts and ambiguous controls before default activation. The matching example count is too small to estimate generalization.
- **Verification.** The app build, Lab build, 155 tests and isolated adaptation smoke passed. The new flag's isolated HTTP smoke confirmed the version header, a read-only preview, correct dates and weights after confirmation, and saved-record preservation when the flag was removed. Validation import medians varied across processes and under concurrent verification. Focused warm imports for assessment windows ranged from about 111–151 ms across both configurations. No locked Lab test was opened.

## Next release steps and effort

Start with the `15B.3.1` reconciliation build with both flags off. It improves over the committed reference on covered validation fields and matches its public PDF regression results. Confirm the actual release target and use the previous build as rollback. Once the target is available, the build, smoke checks and rollback rehearsal are minutes of execution.

For either flag, independently check fresh source groups for its affected layout and recent near misses. For assessment windows, prioritize differently ordered columns, cross-page evidence and distinct institutional layouts. For test lists, prioritize same-line and wrapped test lists alongside opening-only and competing dates. Apply the frozen, paired release check before activating a flag. The earlier McMaster batch checked 45 fields in a 15–30 minute workflow. At that rate, 12–18 focused fields and a second pass are roughly 10–25 minutes of source review, plus a few minutes of evaluation and staging. The time to obtain fresh eligible outlines and a reviewer is open. Whole-outline answer keys would take longer and are unnecessary for rehearsing the narrow staging releases.

## Checkpoints

The canonical Lab holds 868 documents, 796 unique syllabi, 446 reviewed documents and 33 complete reviews. McMaster contributes 137 PDFs, 119 unique. The latest fitting snapshot remains `ds-ecaba6b88e15` and the fixed benchmark is `ds-b80755cb5c56`. The nine registered models and split assignments stayed in place. The Lab recorded experiments `exp-024-2026-12-22T23-41-28` and `exp-025-2026-12-22T23-46-13`.

| Evidence | Run |
| --- | --- |
| Committed `15B.2` archive of `d633a20` | `2026-12-22T23-37-18-736Z-interpreter` |
| Opening workspace and its strongest hybrid | `2026-12-22T23-33-09-733Z-interpreter`, `2026-12-22T23-33-21-151Z-hybrid-end-to-end` |
| Release candidate | `2026-12-22T23-42-59-752Z-interpreter` |
| Test lists and assessment windows | `2026-12-22T23-43-04-840Z-interpreter`, `2026-12-22T23-43-07-995Z-interpreter` |
| Hybrid with the release candidate | `2026-12-22T23-43-56-623Z-hybrid-end-to-end` |

Local comparison scripts and checks live under `data/training-lab-2026/deployment-first/`. The website flags are `MOTION_SYLLABUS_DATE_FIRST_TESTS=1` and `MOTION_SYLLABUS_ASSESSMENT_WINDOWS=1`. For confirmation and rollback checks, use an isolated database and upload directory. See the [training protocol](../TRAINING_PROTOCOL.md) for the default cycle and [import contracts](../CONTRACTS.md) for flag behavior.
