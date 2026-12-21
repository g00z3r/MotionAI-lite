# Pass 15B academic semantic intelligence

The Training Lab now supports source-backed semantic review, proposal exchange, local grading scenarios, an independent completeness audit and reproducible training for seven additional tasks. The student app gains clearer assessment contributions and stricter grading-scheme selection. The experimental semantic candidate and model artifacts stay in the Lab.

## Baseline and final validation

The local corpus contained 25 documents across three institutions. Fifteen documents had complete legacy reviews, all agent-verified. The original validation dataset used four documents. It matched 40 of 45 records, with 92.81% field precision, 75.00% field recall and zero fully correct documents. This corpus exposed omissions and schedule errors that the narrower Pass 13B fixture checks did not exercise.

The expanded split check found a shared instructor across validation and locked test. It excluded both documents from new snapshots and preserved their existing split assignments. The table compares 15B.1 with 15B.2 on the three remaining validation documents. The final snapshot is `ds-da3d34e590da`. The locked test split remains reserved for final evaluation.

| Measurement | Baseline | Final |
| --- | ---: | ---: |
| Legacy records matched | 31/35 | 31/35 |
| Legacy record precision and recall | 93.94%, 88.57% | 93.94%, 88.57% |
| Assessment precision and recall | 7/7, 7/8 | 7/7, 7/8 |
| Teaching activity precision and recall | 8/10, 8/9 | 8/10, 8/9 |
| Complete legacy imports | 0/3 | 0/3 |
| Verified gaps surfaced in existing questions or the audit | 0/4 | 4/4 |
| Audit findings | — | 23 |
| Confirmed missing information among the findings | — | 5/23 |
| Repeated or already accounted-for findings | — | 10/23 |
| False alarms | — | 8/23 |
| Verified new semantic coverage | — | 0/3 |

Audit recall uses evidence-row overlap against verified legacy gaps. It includes one teaching record present as an incomplete stub. An agent checked all 23 findings against the source and the existing draft. Five identified missing information, including an additional pass threshold. Ten repeated information already represented or called attention to an intentionally unresolved external schedule. Eight were false alarms, such as a total row, a late-work percentage presented as an assessment cue and a university service email. The result measures reviewer effort on these documents. Generalization to a new institution remains unmeasured.

The final audit run was `2026-12-20T21-33-11-137Z-semantic-audit`. Candidate generation took 14.8 ms across the three cached layouts and emitted 24,009 serialized bytes. The full audit command sampled 141 MB process RSS. Production import evaluated the same documents in a median 131 ms, a maximum of 1,139 ms and sampled 615 MB peak RSS. PDF reading and the Node process dominate those totals. The workflow skipped the seven new learners because the demonstrations supplied validation labels only. Controlled regressions exercise training, the validation comparison, artifact reload and exact reproduction for each new task with independently specified synthetic labels.

## Real-document demonstrations

| PDF | What the reviewer can inspect |
| --- | --- |
| McGill GEOG 202 | The source describes a presentation within the project and assigns it 5%. The audit links to page 2, and the added record cites the explicit presentation and five-minute requirement. A browser walkthrough opened the original PDF passage and saved a finding in a disposable copy. |
| McMaster HISTORY 721 | The original draft had a seminar stub without its meeting pattern and missed the midterm recess entry. Two audit items retain separate passages for the course format and for the recess. |
| McMaster MECHENG 4P03 | A row says no regularly scheduled labs during a cross-term interval. The audit flags the exception without inventing its bounds or turning scheduled labs into a second series. |

The CLI exported focused source context, evidence and a machine-readable response schema from a copied corpus. Verified demonstrations used `agent:codex` with explicit verify mode after checking their passages. All three documents kept their legacy annotation records byte-equivalent after reprocessing. The original corpus and student records were not edited.

## Implemented boundaries

| Area | Represented | Candidate recognition or execution |
| --- | --- | --- |
| Assessment and teaching | Composable assessment traits, offering versus enrollment, flexible opportunities, unusual activity types and dates | Types and some characteristics derive from existing drafts and bounded source cues. Draft schedules provide recurrence and exceptions. Unfamiliar titles and complex delivery or enrollment arrangements still need review. |
| Time and relationships | Release, deadlines, windows, exam and teaching times, multiple dates, replacements, milestones, repeated and nested references | Draft date roles and competing values become time candidates. Matching evidence supports some date, grading, parent, contact and header links. Same-title references are proposed for reconciliation and never merge student records. Arbitrary cross-page references and footnotes can be linked manually. |
| Grading | Weighted, point-based, nested, best-of, drop-lowest and alternative schemes plus typed conditional clauses | Explicit contributions and fully resolved group membership can execute in the Lab. Unsupported conditions retain source and affected IDs. Existing production scheme extraction supplies some alternatives and groups. Point and conditional cues often require reviewers to resolve exact rules. |
| Document representation | Pages, reading order, headings, paragraph and table locators, cell roles and positions, original excerpts | Lab snapshots retain row metadata and add available cell geometry and original text. A full document hierarchy, structured footnote resolution and OCR for scanned syllabi remain outside this implementation. |
| Learning | Candidate-level entity kind, assessment type, teaching type, grading kind, relationship kind, reconciliation and completeness | Each task uses verified labels, frozen datasets, TF-IDF with layout features, logistic regression, a one-split tree validation comparator, diagnostics, versioning and rollback. Sequence and boosting methods need a larger reviewed corpus for a meaningful comparison. Entity detection outside the candidate set and generalization to unfamiliar institutional layouts remain unverified. |

Alternative grading requires source language to select the highest grade automatically. Otherwise the shared engine requires a selected scheme and withholds evaluation in the app, which has no persisted scheme choice. The Lab accepts an explicit selection in a hypothetical grade scenario. Tests independently calculate both schemes and check nested best-of and drop-lowest rules, point maxima, cycles, incomplete inputs and unsupported thresholds.

The optional semantic collection on version 1 annotations opens old stores unchanged and uses their existing revision log. Semantic writes retain original and reviewed source receipts. New snapshots freeze verified labels and exclude linked clusters that cross frozen splits. Local model training and review require no GPU, external model or paid service.

## Verification

- Production and Training Lab builds, 140 application tests and all four adaptation smoke checks pass. Scheduling and workload evaluators pass.
- Non-holdout syllabus, interpretation, reliability and resolution evaluators pass. The public syllabus evaluator covers 46 expected assessments across three PDFs. The interpretation fixture checks report 21/21 documents against their assertions. The three-document Lab result above measures materially different, fully verified records.
- Copied corpus checks cover existing annotations and datasets, rebuilding snapshots, instructor leakage detection, semantic labeling, focused bundle export, independent audit evaluation and the insufficient-data path.
- Desktop browser review covered the corpus, semantic categories, evidence navigation, verification and the Training task list. The new external exchange and grading calculations were exercised through the shared CLI and tests.

See the [semantic review protocol](ACADEMIC_SEMANTIC_REVIEW.md) and [operating guide](TRAINING_LAB_GUIDE.md).
