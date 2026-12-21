# Training Lab Session 5 — Western Sociology 4471G-200

## Independent source inventory

Western University, Winter 2026, document `4931eba381dc13bf`. Read the seven original PDF pages and the 246 corresponding Lab rows. Row numbers below are zero-based, as in the Lab CLI. The cover identifies the PDF as a draft and directs students to the course site for the final version (p. 1 rows 2–8). The review describes this PDF as supplied.

| Item | Course requirement and timing | Evidence |
| --- | --- | --- |
| Participation | 15%. Ongoing seminar contributions are graded on quality and frequency. Weekly preparation includes the assigned readings. No individual submission deadline is stated. | p. 2 rows 45, 50–55 |
| Two reflection papers | 30% total, 15% each. Each is a 3–4 page application of the relevant week's readings to a current issue. A citation and working link to the chosen news source are required for grading. Submit through Brightspace by class time in the chosen week. At least one is due before Reading Week. An upcoming week can be chosen if circumstances prevent submission, with the chosen week's due time firm. Exact dates and clock times are unresolved. | p. 2 rows 41, 46, 56–66 and p. 3 rows 67–73 |
| Class presentation and discussion leader | 15%. Each student chooses their presentation date at the beginning of term. The date remains unresolved. Notes or slides go to Brightspace after the presentation as part of the same assessment. The outline gives no clock deadline or separate weight for the upload. Documentation is required for consideration, with a separately scheduled presentation to the instructor for an approved medical absence. | p. 2 row 47 and p. 3 rows 74–86 |
| Final project | 40%. Due March 23, 2026 at 11:59 p.m. per the draft. Submit the approximately 3,500-word paper through the OWL course site with Turnitin. Illness, extenuating circumstances or applicable accommodation allow up to 72 hours without penalty. Beyond 72 hours, 5% per day is deducted from the assessed grade. | p. 1 rows 3, 8, p. 2 row 49 and p. 3 rows 87–100 |
| Regular teaching | One blended seminar for section 200, mixing lecture and student-led discussion. Brightspace holds the weekly schedule and reading list. The outline supplies no meeting days, times, room or dated Reading Week exception. | p. 1 rows 2–4, p. 2 rows 33–41, 50–55, 56–58 |
| Instructor | Dr. Kim Shuey, with course correspondence directed to the same email on pp. 1–2. No office-hours offer is specified. | p. 1 rows 5–6 and p. 2 rows 35–39 |

The four grade categories total 100%. The reflection eligibility condition, presentation absence policy and conditional final-project late penalty attach to their respective coursework. The rest of the outline covers writing and source-use rules (p. 4 rows 111–129), university-wide academic integrity and absence policies (pp. 5–6 rows 130–193), an emergency switch to online delivery with the same grading scheme (p. 6 rows 194–200), and conduct, registration and support services (pp. 6–7 rows 201–245). These passages supply policy context. The evaluation breakdown and the seminar description establish which obligations actually belong to this course.

## Comparison with Motion 15B.2

| Motion draft | Verified Lab edit | Source |
| --- | --- | --- |
| Created a lab from a university-wide absence-policy example and missed the actual class. | Retained the lab rejection and added one blended seminar for section 200. The meeting schedule stays unresolved in Brightspace. The Reading Week reference has no calendar date in the PDF. | False lab at p. 5 rows 159–161. Course delivery at p. 1 rows 2–4 and p. 2 rows 40–41, 50–51, 56–58. |
| Listed the reflections twice and left the weights and count blank. | Kept a single reflection group with two required papers at 15% each and 30% total. Recorded the class-time deadline in the selected weeks, at least one before Reading Week, the later-week option and the citation/link condition. | p. 2 rows 46, 56–66 and p. 3 rows 67–73. |
| Captured participation as a weighted aggregate with no semantic participation record. | Kept the 15% aggregate and recorded the recurring assessment as seminar participation, graded by quality and frequency. | p. 2 rows 45, 50–55. |
| Captured the 15% presentation and left the date blank. Omitted its follow-up upload and attached its make-up instructions to the final project evidence. | Kept the chosen presentation date unresolved, tied the notes/slides upload to the same presentation, and placed the documentation and approved medical make-up rules with the presentation. | p. 2 row 47 and p. 3 rows 74–86. The original final-project evidence included p. 3 rows 85–86. |
| Captured the 40% final project and March 23 date, with the time and submission method empty. A detached policy excerpt began partway through the grace clause. | Added 23:59 to the semantic deadline and attached OWL/Turnitin instructions and the complete conditional late rule to the project. Both printed date mentions still refer to the single deadline. | p. 1 rows 3, 8, p. 2 row 49 and p. 3 rows 87–100. |
| Defaulted to weighted grading without named contributions in the semantic review. | Recorded the four weights and their coursework links, with the per-paper split recorded in the reflection group. | p. 2 rows 44–49, 56 and p. 3 rows 74, 87. |
| Treated a fragment about absence requests as a grading rule and surfaced generic exam language and unchanged emergency grading as missing course records. | Rejected the grading fragment and the generic assessment mention. Marked the corresponding audits as false alarms. | p. 5 rows 152–168 and p. 6 rows 188–200. |

The recurring error was applying text to the wrong scope. Within this outline, general policy produced a lab and an exam cue, the presentation make-up instructions landed on the final project, and the final project's late rule appeared as an unlinked fragment. The repeated reflection mentions were a separate duplication error.

The two section labels cover the Course Description and Evaluation Breakdown heading anchors (rows 9 and 44). The generated `s0` block mixes administrative cover and contact information. The generated `s58` starts at a wrapped fragment of the reflection deadline and spans several unrelated sections through page 7. Both were left unlabeled to avoid giving a mixed block a misleading class. The complete source review includes their contents.

## Review provenance

- Started at revision 8, with the earlier Session 5 scratch patch already logged under `agent:codex`. Its lab rejection, two March 23 labels and reflection consolidation were checked against the PDF and preserved. The scratch file `session5/dossier-0b88.txt` concerns a different document.
- Confirmed the document was in the unlocked training split, outside cross-split exclusions and canonical deduplication exclusions. `review show` failed because the registered section model uses `section-kind/v2` and the current code expects `v3`. Used the existing `semantic export --whole`, original draft and saved Session 5 dossier helper to read the same annotations and candidates.
- `review-batch --dry-run` accepted all 86 operations. Applied the same file with `--actor agent:codex-session5 --mode verify`. The Lab confirmed revision 94, all seven record coverage kinds reviewed, eight live records, zero pending records and zero flags. Semantic coverage is also complete. The 63 semantic decisions in this patch and the earlier lab rejection are attributable to their recorded verifying actors.
- Local files under `data/training-lab-2026/session5/` include `4471g-verified-review.json` and `4471g-dataset-build.log`. Source rows, generated reviews and training artifacts remain in the local Lab store.

## Verified examples in dataset `ds-6f3d10a1016c`

The new snapshot adds 48 training examples from this syllabus, increasing the training split from 2,691 to 2,739. Validation and locked test example files are byte-for-byte identical at the row level to those in `ds-951f458765aa`. The source also enters the complete-document answer key with eight live records and 64 semantic decisions. Of the 48 examples, 45 come from this patch and three come from the preserved Session 5 review.

| Task | Examples entering the training split |
| --- | --- |
| Entity kind | 28. Fourteen coursework references, nine percentages, one course code, one person, one date and one generic exam reference labeled `other`. |
| Completeness | 10. Four missing details, two flexible opportunities, four false alarms. |
| Date role | 2. The final project's March 23 deadline on p. 2 row 49 and p. 3 row 87. Both mentions refer to the same project. |
| Section kind | 2. Course Description and Evaluation Breakdown. |
| Assessment type | 2. The class presentation and the final project. |
| Relationship kind | 2. Instructor contact to person and final-project date to assessment. |
| Grading kind | 1. The generic absence-policy fragment at p. 5 row 168 rejected as a course grading rule. |
| Teaching type | 1. The unsupported lab inferred from p. 5 row 160 rejected. |
| Reconciliation | 0. The reflection duplicate was corrected in the record review. This draft did not generate a corresponding semantic candidate for that pair. |

The newly found seminar, structured reflection rules, complete late policy and corrected 23:59 deadline are in the reviewed answer key. The task datasets teach the current classifiers from generated candidates, so manually added facts without a matching candidate contribute to whole-document evaluation and do not become classifier training examples.

## Training and promotion results

Ran the nine-task default fit, seven replays of previous task settings on the new snapshot, and two focused teaching-type fits. The local registry grew from 199 to 217 saved model versions. The table shows the strongest new version per task by macro-F1 on the unchanged validation set. Accuracy is the fraction of examples answered correctly. Macro-F1 gives each label equal weight when combining precision and recall.

| Task | Best new candidate | Validation examples | Accuracy | Macro-F1 | Promotion result |
| --- | --- | ---: | ---: | ---: | --- |
| Date role | `date-role-0a3923c885` | 259 | 82.24% | 0.7183 | Tied incumbent. |
| Section kind | `section-kind-94cd21ecf5` | 141 | 78.72% | 0.6506 | Missed the grading-policy and other recall checks. Previous v2 champion remains registered. |
| Entity kind | `entity-kind-44e3380733` | 68 | 100.00% | 1.0000 | Tied incumbent. |
| Assessment type | `assessment-type-b82707c943` | 151 | 90.73% | 0.8941 | Incumbent scored 0.9161, with fewer critical errors. |
| Teaching type | `teaching-type-eeaabce0e4` | 84 | 86.90% | 0.8719 | Found 15 of 17 office-hours examples. The existing rules found all 17. The task still has no champion. |
| Grading kind | `grading-kind-01ec28c5fd` | 67 | 89.55% | 0.9405 | Incumbent scored 0.9518, with fewer critical errors and higher missed-assessment recall. |
| Relationship kind | `relationship-kind-f0411861b9` | 121 | 92.56% | 0.9468 | Incumbent scored 0.9581. |
| Reconciliation | `reconciliation-b48b967429` | 49 | 91.84% | 0.9175 | Tied incumbent. The training examples for this task were identical to the preceding snapshot. |
| Completeness | `completeness-e9e7c1b0ab` | 82 | 60.98% | 0.5499 | Slightly higher macro-F1 than the incumbent's 0.5492, with lower accuracy (60.98% vs. 65.85%), two more critical errors and lower recall for missing items. |

Zero promotions. Eight tasks retain a registered champion. Teaching validation matched the previous best result and reduced critical errors versus the rules from 27 to six, but the office-hours recall gate still blocked promotion. `reproduce` verified the strongest new teaching candidate's exact weights and metrics. Both office-hours misses are standalone weekday/time rows under an Office Hours heading (validation doc `077353878cd73b5b`, p. 1 rows 8–10). The next source review can look for that layout on eligible training syllabi and for underrepresented grading-policy and other heading blocks.

The run and checks are recorded in Lab experiment `exp-018-2026-12-21T05-00-24`. Training logs are under `data/training-lab-2026/session5/4471g-*.log`. This was a Lab-only data and documentation pass using validation for promotion checks.
