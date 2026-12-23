# Standalone syllabus deadlines

`15B.3.1+prose-deadlines.1` is staged in the normal PDF import preview. It recovers a standalone `Due` line when it sits in the same aligned assessment description as a uniquely matched title and weight. The importer uses the shared date parser, retains the original title and due line, and sends competing dates to review. The local website still reports `15B.3.1`.

## Paired release evidence

The live API on port 3001 and the workspace default returned identical assessment drafts on all nine frozen validation outlines and three additional Ontario PDFs when previewed with the same semester. Some non-assessment draft fields differed. The API exposes the importer version but no Git revision. The workspace reference is `d633a20` with the pre-existing `15B.3.1` release changes. The live comparison used read-only previews and checked that the workspace revision stayed fixed.

The reruns use nine complete outlines from validation snapshot `ds-b80755cb5c56`. All configurations matched 35 of 36 expected assessment records and verified 32 of 32 weights. No configuration had a fully correct outline.

| Configuration | Exact deadlines | Assessment F1 | Whole outlines |
| --- | ---: | ---: | ---: |
| Website-equivalent workspace default | 10/19 | 92.11% | 0/9 |
| Assessment windows or date-first test lists enabled individually | 10/19 | 92.11% | 0/9 |
| Standalone `Due` prose enabled | 11/19 | 92.11% | 0/9 |
| Registered Lab hybrid | 13/19 | 95.89% | 0/9 |

The hybrid made one incorrect deadline association and reduced unmatched predictions from 16 to 12 across record types. The new prose flag introduced no incorrect deadline associations or unsupported values on these outlines. Its one verified change was April 6, 2026 for the Queen’s PSYC 843 final paper. Page 2 rows 45 and 51 establish the weighted assignment and its deadline. Page 3 row 74 confirms the weight. The strict weekly schedule rules still leave the other uncorroborated dates open.

The focused audit screened 480 eligible, deduplicated, non-test PDF layouts and re-imported 16 outlines from four institutions with a possible standalone due line. PSYC 843 was the only changed outline. McMaster COMMERCE 3FB3 still needs year review because the cover and schedule disagree. The audit source checks cover the Queen’s deadline and four McMaster date decisions. They produced no new fitting examples, and the team retained the nine Lab champions. The locked split was unopened.

On frozen validation, the estimated interactions per syllabus fell from 3.44 to 3.22 and estimated typed fields fell from 11 to 10 across the cohort. These are simulated lower bounds. Student review throughput remains unmeasured. The sequential benchmark observed median imports of 84 ms for the default and 73 ms for the staged flag. Process warming and nine observations limit the timing comparison.

## Verification and activation

The app build, all 157 tests, adaptation smoke and isolated HTTP preview, confirmation and rollback passed. The five available public regression PDFs retained all 53 expected assessments, dates and weights. The full legacy corpus still lacks `biochemistry.pdf`. The isolated HTTP check verified that preview preserved database bytes, confirmation saved the deadline and weight, and restarting with the flag disabled preserved saved records and restored the previous preview behavior.

A synthetic control also exposed a separate default-importer issue. Its nearby-prose heuristic can assign a class-resumption date from a sentence beginning with “Due to” to a following assessment. The new flag rejects that wording in its bounded path. The default heuristic needs its own source-backed regression and release decision.

The shortest path to activation is to obtain an independently checked positive outline group with a distinct layout and rerun the paired benchmark and rollback. At the prior verified review rate of 45 fields in 15–30 minutes, a dozen focused fields plus a second review would take about 10–20 minutes once the outlines and reviewer are available. Evaluation and the isolated smoke checks take a few more minutes. Time to obtain the samples and independent review remains open.

## Reproduction

| Evidence | Run |
| --- | --- |
| Default `15B.3.1` | `2026-12-23T00-54-13-831Z-interpreter` |
| Assessment windows | `2026-12-23T00-54-14-644Z-interpreter` |
| Date-first tests | `2026-12-23T00-54-15-381Z-interpreter` |
| Standalone `Due` prose | `2026-12-23T00-54-16-136Z-interpreter` |
| Registered hybrid | `2026-12-23T00-43-42-872Z-hybrid-end-to-end` |

Run `npm run lab -- evaluate --interpreter motion-prose-deadlines --dataset ds-b80755cb5c56 --split validation --json` for the staged candidate. The hybrid used `assessment-type-9ed37fdb9d`, `teaching-type-ffb16be107`, `date-role-9d384aa449`, `reconciliation-e670ef0933` and `completeness-95a88dde27`. Local row checks, paired scripts and verification logs are under the canonical Lab’s ignored `class-deadlines/` directory.
