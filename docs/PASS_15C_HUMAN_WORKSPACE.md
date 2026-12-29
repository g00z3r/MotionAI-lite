# Pass 15C Human Workspace

Open the [local Training Lab](http://127.0.0.1:3101/#Human) and click **Quick Work**. To launch it from a stopped state, run `npm run lab:start` or open `training-lab/Start Training Lab.bat`. A reviewer can confirm one sourced answer, correct it, or move on. The Lab saves decisions as they are submitted, advances automatically, and can resume the active job. **Undo** restores the preceding decision and keeps the revision history. Unsubmitted edits are stored in the browser. The existing corpus, source review, training, evaluation and model tools are under **Developer Workspace**.

**Choose Job Type** can narrow the queue by difficulty, field, and institution. **Browse Syllabi** opens a particular source, and **Build Complete Answer Key** gives each section and page its own review step. A fully verified key needs source-backed decisions on all generated sections and explicit page-wide completeness checks. Unresolved or disputed decisions surface for adjudication. Answer-key downloads include the latest reviewed sections, the importer proposals where review is pending, and the separate page findings with their evidence and provenance.

## Frozen pilot

The pilot contains 100 real jobs drawn from 47 eligible syllabi and eight institutions. They include 54 deadline checks, 20 independent page discovery jobs, 16 weight checks, nine grading reviews and one identity review. Twenty-one jobs sample confident predictions. The broader workspace provides assessment grouping, contact and schedule review. Existing frozen splits and annotations were preserved. Two additional evaluation-source permission notes are treated conservatively in the Human Workspace. The pre-participation queue was refreshed with these exclusions and the earlier queue is archived.

The baseline uses the production `15B.5` importer with its full default flags. The immutable validation answer keys are in dataset `ds-fde75bedf47f`. Its 30 outlines were checked against the current split exclusions. The baseline receipt is `2026-12-25T04-06-59-368Z-human-baseline` under the Lab's `evaluations/` directory. `human/pilot.json` contains the source hashes, baseline reference, selected jobs and failure counts.

| Baseline metric | Result |
| --- | ---: |
| Assessment precision | 93.33% |
| Assessment recall | 89.09% |
| Assessment F1 | 91.16% |
| Exact deadlines | 38/39 |
| Incorrect automatic deadline associations | 0 |
| Exact assessment weights | 80/94 |
| Exact group weights | 31/43 |
| Verified assessment relationships | 13/21 |
| Correct grading mode and executability | 23/30 |
| Unsupported automatic values | 0 |
| Invented or duplicate assessment records | 7 |

The validation keys support mode and executability comparisons for grading. A rule-by-rule score for entire schemes needs richer held-out keys or separately verified grading scenarios. The 30 outlines are the established independent validation set. The locked test split is reserved.

## First completed review and model refit

The first review covered 119 submissions across 49 outlines, including work beyond the initial pilot. An independent source pass confirmed 48 as submitted, corrected or supplemented 38, grouped 12 with a duplicate or later answer, and retained 21 as audit findings. The Lab holds check receipts for the 48 confirmations and flags the 38 answers requiring an amendment. `human/source-audit.md` contains the individual verdicts in the canonical Lab store. `human/source-audit.json` includes the original answers, adjudications and source rows.

On 30 distinct, source-verified exact-day answers, 21 supplied days missing from the original importer proposal. This counts dates only, with printed times and tentative flags checked separately. The queue deliberately includes difficult cases, and the source-verified subset does not measure overall reviewer accuracy. Examples of high-value review were aligning continuation-line quiz dates to the correct column, finding missed grading rows and identifying contradictory final-exam percentages. The source pass caught imprecise exam windows, a quiz group incorrectly placed inside an assignment group and placeholder grading targets carried over from the importer. No independent generative reviewer was run on this batch.

The controlled refit used the same recipes and validation examples as the previous permission-clean dataset `ds-d40cf88b1ee6`. The augmented snapshot `ds-b526bf9d91b9` drew 86 verified source observations from 54 submissions. These mapped to 84 distinct training examples after deduplication. The snapshot added 52 examples and corroborated 32 existing examples. Fitting used original source features. Four proposed relabels conflicted with explicit existing labels and were withheld. No validation or locked-test examples entered fitting, and the validation examples were identical between the control and treatment. `human/refit.mjs`, `human/model-dataset-receipt.json` and `human/model-results.json` record the selection, provenance and scores.

| Model | Same recipe without this batch | With audited labels | Installed model |
| --- | ---: | ---: | ---: |
| Date role, macro-F1 | 45.27% | 46.41% | 74.13% |
| Date role, deadline recall | 66.90% | 71.13% | 78.17% |
| Assessment type, macro-F1 | 89.24% | 89.26% | 92.58% |

The candidate artifacts are `date-role-766db0a77d` and `assessment-type-0395b8edb9`. Both fell short of the installed classifiers on macro-F1, critical errors and class recall, so they remain Lab candidates. A structural trial excluded dated Midterm Break labels from assessments and preserved an independently graded break reflection in a focused fixture. The frozen candidate run `2026-12-25T06-32-48-947Z-human-candidate` matched all baseline metrics and showed zero document regressions. Assessment F1 stayed at 91.16%, exact deadlines stayed at 38/39, and incorrect automatic deadline associations stayed at zero. The structural trial yielded no frozen-cohort gain, so the code was removed. The existing 202 tests passed and the live importer returned healthy on `15B.5`. The locked test peek count remained five.

## Next AI training session

1. Run `npm run lab -- human export --limit 100 --json`. The bundle ranks unused source-backed contributions and summarizes failure categories. It includes full decisions, original predictions, source receipts, provenance and previous checks. Held-out, evaluation-only, screened, cross-split and disputed contributions stay out of this training export.
2. Source-check the promising corrections and identify a recurring structural cause. Run `npm run lab -- human validate --ids ID,ID --actor agent:NAME --note "Source check and failure pattern"`. Use `--dispute` for a correction that needs adjudication. Existing Developer Workspace records stay intact.
3. Implement the smallest generalizable parser, evidence retrieval, or review improvement and verify it with isolated regression fixtures. Broad refits require a demonstrated gap. For a specific date-role gap, `npm run lab -- dataset build --human-deadlines` can add independently checked human deadline labels to the train split. It derives inputs from unedited source mentions and preserves existing examples. It does not fit a model by itself.
4. If feasible, run `npm run lab -- human compare --control` on an AI-only candidate developed before reading the human export. Save the output's control run ID. Use the same time budget and benchmark cohort for both development paths.
5. Evaluate the human-informed candidate with `npm run lab -- human compare --ids ID,ID --details "What changed and which evidence led to it" --ai-only CONTROL_RUN`. The control reference is optional. The command reruns the frozen validation cohort, records per-document regressions and review time, and records which checked contributions were used. A passing candidate needs measurable gains, zero document regressions and the Ontario release bar.
6. After the normal release checks, record the code change with `human incorporate RUN --reference NOTE`. After the verified student-app restart, record the deployment with `human deploy RUN --reference NOTE`. Training Impact uses those receipts for its measured and deployed counts.

The workspace uses the local importer and any bundled models already in use. Source PDFs open at the relevant page, and the operator can attach text or structured rows from the cached layout. On opening a catalog syllabus with an older extraction, the workspace reruns the production interpreter and leaves the developer annotation intact. The pilot proposals were generated with the frozen production importer. A prepared job's original prediction remains part of its receipt.

## Verification

The app and Lab builds and all 202 tests passed. Headless Edge verified Quick Work, keyboard confirmation and queue advancement, search and original PDF evidence, a correction that survived a process restart, natural-language and open date states, assessment group and split operations, bulk weights and deadlines, discovery, answer-key completion, and unchanged developer annotations and split bytes. The isolated learning test built a train-only deadline example from a checked correction and rejected an unchanged candidate against its frozen validation baseline. Adaptation smoke and the three-outline development syllabus evaluation passed, with 46/46 expected assessments. The live student app restarted successfully with its 25-term database preserved byte for byte. The locked test peek count stayed at five. The canonical Lab returned 100 prepared jobs and zero completed pilot decisions.

See the [Training Lab guide](TRAINING_LAB_GUIDE.md) and [release protocol](../TRAINING_PROTOCOL.md).
