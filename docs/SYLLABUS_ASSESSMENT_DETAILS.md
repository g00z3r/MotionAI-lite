# Cross-section evidence and deferred deadlines

Motion stages assessment detail extraction with `MOTION_SYLLABUS_ASSESSMENT_DETAILS=1`. The reference website served `15B.3.3+assessment-windows.2+prose-deadlines.1+hybrid-suggestions.2` at the start of this pass. The staged importer adds `+assessment-details.1`. The live student database and running website stayed outside the verification environment.

## Extraction and review

- A grading summary and an assignment detail can describe the same work using different title lengths. The importer joins a unique ordered title subset when the shared terms are distinctive and the stated weights corroborate the match. Numbered and named milestones remain separate. An attached deadline or detailed assignment passage leads the source panel. The grading summary is available under **Other passages**.
- A final scheduled by the Registrar, a date marked TBA or TBD, or an examination window stays open and skips required date review. A tutorial, lab or other class-relative deadline retains the source rule in the reviewed draft and in the undated academic assessment fact. A single confirmed occurrence within a stated week supplies an optional date choice. Multiple sections, missing meetings, out-of-term dates and cancellations give an open choice. Numbered weeks acquire a calendar anchor from a labeled week-start lane with a unique value.
- Tagged PDF headings contribute section boundaries. Tagged table cells retain their separation even when the printed gap is small. Visual parsing continues to handle untagged content. A generated tagged-PDF regression verified those signals. McMaster documents that individual downloads carry accessibility tags and browser printing removes them. The canonical Lab has no McMaster portal export available for independent verification. [McMaster PDF export guidance](https://courseoutlinehelp.mcmaster.ca/exec/printing-and-exporting-outlines/)

## Frozen validation

The runs used 30 complete outlines from `ds-fde75bedf47f`. The website flags were verified from localhost's health response. The reference rerun used the working source at `fca205a` plus the existing guided-deadline changes from `exp-032`. The evaluation runner could not record the Git revision in its run metadata.

| Run | Exact deadlines | Relationships | Wrong deadline associations | Review questions | Unnecessary questions |
| --- | ---: | ---: | ---: | ---: | ---: |
| Website configuration `2026-12-23T19-49-53-139Z-interpreter` | 30/39 | 13/20 | 0 | 90 | 49 |
| Registered Lab hybrid `2026-12-23T19-49-53-375Z-hybrid-end-to-end` | 31/39 | — | 0 | — | — |
| Staged details `2026-12-23T20-13-15-169Z-interpreter` | 30/39 | 13/20 | 0 | 79 | 44 |

The staged parser matched 83 of 110 verified assessments and produced zero unsupported values across 143 checked automatic values. Simulated review interactions decreased from 6.00 to 5.67 per outline. The focused checks verified an added exact deadline through a title variation, the correct primary excerpt, an optional confirmed-tutorial date, and separation of similar milestones. Frozen exact-deadline and relationship recall stayed level.

## Training and provenance

Five source-review batches applied 338 verified operations across 173 outlines. The Lab includes the selected evidence, date role labels, section labels, relationship checks and graded attendance, discussion and tutorial-work annotations. The pass added no complete answer keys. Local scripts and review packets are under `data/training-lab-2026/marathon3/`.

The promotion audit identified evaluation-only material in the earlier fitting snapshots. The exploratory assessment-type model scored 0.9287 macro-F1 against 0.9211 for its matched control. The best date-role fit scored 0.7803 on the earlier control snapshot. Those trials are ineligible for release or model promotion. The registered and bundled artifacts remain in service. Relationship and section trials also fell short of their regular recall or champion gates. Section-kind labels do not currently distinguish grading summaries from assignment instructions as separate classes.

The filtered snapshot `ds-609d0b30fe9d` excluded 338 train-assigned outlines marked evaluation only from fitting examples. The prepared pool has no retained, explicitly fitting-cleared set with coverage of the targeted rare classes. Dataset creation now retains evaluation-only outlines for document evaluation and removes their fitting examples. Fitting and promotion check available source notes on older snapshots.

## Verification and next checkpoint

The application and Lab builds, 183 tests, adaptation smoke and six public PDF regressions passed. Isolated HTTP and Edge checks at 390 px and 1,440 px verified a read-only preview, primary and alternate passages, save of the original syllabus and open relative rule, and flag rollback with byte-identical student state. The locked-test peek counter stayed at five.

Resume at `exp-033-2026-12-23T20-13-46`. The next release pass needs permission-cleared outlines with explicit relative rules and component relationships, complete evaluation keys, and independently reviewed Simple Syllabus exports. Refit matched controls on the allowed inputs and compare the strongest candidates with the frozen validation reference before activation.
