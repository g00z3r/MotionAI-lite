# McMaster First · December 22, 2026

The opt-in PDF assessment-window challenger separates explicitly labeled opening and closing dates. On three McMaster outlines with this layout, correct closing dates rose from 19/28 to 28/28 and correct opening dates rose from 0/28 to 28/28. The sole validation outline gained nine opening dates and kept its nine correct closing dates. Two of the three outlines informed development. Keep `15B.3` as the default and use the challenger for isolated staging. Release evidence still needs fresh outlines from more faculties and independent review.

## Corpus and provenance

The canonical Lab held **868 documents and 796 deduplicated syllabi** before and after this pass. It had 446 reviewed documents, including 33 marked complete, and 422 unreviewed. Of the unreviewed documents, 50 train and 34 validation records were eligible after deduplication, split and text checks. The dataset kept 31 usable whole-document answer keys. Nine had validation assignments and three had locked test assignments. The other 19 are training keys.

| Institution | Stored / deduplicated | File formats | Complete / partial / unreviewed | Documents providing fitting examples before and after |
| --- | ---: | --- | ---: | ---: |
| McMaster | 137 / 119 | 137 PDF | 11 / 77 / 49 | 54 |
| Carleton | 414 / 374 | 414 PDF | 6 / 199 / 209 | 142 |
| Western | 227 / 216 | 227 PDF | 5 / 131 / 91 | 95 |
| Queen's | 14 / 14 | 14 PDF | 4 / 6 / 4 | 8 |
| McGill | 5 / 5 | 5 PDF | 5 / 0 / 0 | 1 |
| Michigan State | 69 / 66 | 11 PDF, 58 DOCX | 0 / 0 / 69 | 0 |
| UBC | 1 / 1 | 1 PDF | 1 / 0 / 0 | 1 |
| Unknown | 1 / 1 | 1 TXT | 1 / 0 / 0 | 1 |

The Lab stores discipline metadata and source URLs. McMaster URLs identify 112 DeGroote, 16 Engineering including CAS, and one Health Sciences records by publisher. Eight have no URL. Faculty assignments are unverified. Stored disciplines are business 84, engineering 13, humanities three, history three, computer science two, and one each in life sciences and mathematics, with 30 unmapped. Carleton has 40 engineering and 30 English, with 344 unmapped. Western has 110 sociology and 38 computer science, with 79 unmapped. Queen's has eight psychology and six unmapped. Michigan State has 40 psychology and 29 unmapped. McGill has three health sciences, one geography and environment, and one unmapped.

McMaster has one inferred Winter 2027 record and 75 inferred Fall 2026 records. None of its provenance URLs identifies Simple Syllabus, and no extracted McMaster text contained the platform name. Platform provenance can be missing from PDFs. The earlier departmental collections did not cover the centralized repository. The signed-out repository showed 1,164 listings across Winter 2027 and Fall 2026. The portal supports individual tagged PDF export and role-based visibility. Its terms require written permission for automated collection. The Guelph CourseLeaf host supplied in the brief presented a certificate-name mismatch. The official calendar front end worked and returned course sections in a Winter 2027 subject search. The tested section had no attached outline. The [source registry](ONTARIO_SYLLABUS_SOURCES.md) records counts, historical outcomes, supported discovery and blockers by institution.

The legacy Lab's 25 stored file IDs all exist in the active store. Active dedupe identifies 72 redundant clones. Split checks identify 96 cross-split links and exclude 178 documents under the current split policy. No split assignments or source bytes changed in this pass. New collection should reconcile an intake batch with the standalone corpus as well as both Lab stores before entry. Existing local inference and experimental weights were kept in the Lab.

## Actual learning cycle

The McMaster date-role focus queue scanned 56 eligible train documents, ranking 1,123 unreviewed candidates. Eleven outlines received source-row checks for openings, closing dates, teaching dates, exam windows and accommodation cutoffs. Actor `agent:mcmaster-first` applied 45 verified operations with revision checks. Verified annotations grew from 4,809 to 4,845 and verified date mentions from 1,342 to 1,378. The store also has 496 verified records, 484 verified sections and 2,487 verified semantic items. The dataset incorporated 33 additional train examples across the 11 outlines. All 11 already had partial reviews and remain partial. Validation and locked date-role examples were identical across snapshots.

| Focused source review | Document IDs and source rows |
| --- | --- |
| COMMERCE 2FA3, fall and winter editions | `08aa24f59b31e784` rows 93–116, 254 and 296. `77ec195ad7ba454c` rows 99–110. |
| COMMERCE 4SD3 and 2NG3 | `48097fd6463a5aaf` rows 374–385. `8eea0884803ae24d` rows 400–408. |
| BIOCHEM 4E03 and ME 4H03 | `12cb3b1781a4892c` rows 99–106 and 130–136. `45c66bfe4ca712f0` rows 26–36. |
| COMMERCE 3KA3 and 2KA3 | `67f585201a9ea328` rows 247–256. `34037949303b75d1` rows 183–191. |
| IBH 3BC3 and COMMERCE 4KF3 | `d3560a9fb937d332` rows 231–241. `f5dc41af7c0bdd88` rows 272–284. |
| COMMERCE 4AF3 | `8f6c83bbf1c6f6c1` rows 403–411. |

| Fixed date-role validation · 259 examples in 73 documents | No-new-label control | Refit with new labels | Registered Lab champion |
| --- | ---: | ---: | ---: |
| Train examples fitted | 1,004 | 1,037 | Historical fit |
| Accuracy | 79.15% | 78.38% | 82.24% |
| Macro F1 | 69.69% | 67.50% | 71.83% |
| Deadline F1 · 96 examples | 87.01% | 87.01% | 86.52% |
| Release F1 · 10 examples | 44.44% | 37.04% | 41.67% |

The new fit updates the TF-IDF vocabulary/scales, linear SVM coefficients and out-of-fold temperature. The matched comparison used the champion's architecture and parameters (C 1, 250 epochs, learning rate 0.05, min document frequency 1, square-root class balancing and numeric weight 0.5). Grouped CV is fixed to one C for the controlled comparison. The refit took 2.2 seconds and reproduced exactly as `date-role-6ad28346eb`. Control `date-role-9dc9b967e2` used the original snapshot. The refit failed the champion F1 and per-class recall gates, with teaching-date recall falling from 87.70% to 78.69%. On 72 McMaster validation mentions across 20 documents, macro F1 fell from 76.56% to 66.54% against the champion. The nine Lab champions remain registered. Across all dataset tasks, the independently validated example count grew from three to 12. These are field-level examples. The whole-outline launch benchmark still requires independent answer keys.

Annotation produces labels and answer keys. Fitting uses only eligible examples to change model weights. The nine models classify or rank bounded candidates. The Lab hybrid can filter or reclassify existing draft records and associate some date mentions. Candidate discovery, authority to choose a deadline, and all production interpretation remain in the application's deterministic pipeline. The Lab weights, review records and correction history are outside the production path.

## Candidate and baseline

The new PDF parser looks for two role-specific headings, separated columns, stable assessment-title alignment and at least two rows corroborating both date lanes. An incomplete row can keep its opening date and leave its deadline open. A staggered close date must align to the closing lane and be uniquely adjacent to the named row. The candidate carries header and value-row evidence into the existing draft. It abstains on unsupported tables, implausible ordering and ambiguous row associations. Independent statements can still produce a source conflict. There is no inferred per-item weight, provider-specific override or new schedule writer.

| Whole-document set | Documents | Course code | Assessment F1 | Explicit deadline | Verified weight recall | Entire document correct |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| McMaster validation · both deterministic versions | 3 | 3/3 | 100% (7 matched of 7 expected and 7 predicted) | 1/1 | 7/7 | 0/3 |
| Ontario validation, including McMaster · both versions | 8 | 8/8 | 92.75% (32 matched of 32 expected and 37 predicted) | 13/19 | 29/29 | 0/8 |
| All development validation · both versions | 9 | 9/9 | 92.11% (35 matched of 36 expected and 40 predicted) | 13/19 | 32/32 | 0/9 |
| Historical locked McMaster · champion only | 2 | 2 documentary identities matched | 82.35% (14 matched of 18 expected and 16 predicted) | 3/6 | See earlier locked report | 0/2 |

Ontario validation covers McMaster, Carleton, Western and Queen's. One Ontario weight was falsely assigned on validation, so exact weight precision was 29/30. The whole-document requirement includes checked fields, relations and policies. Deadline denominators now include missing assessment records. A fixed date assigned to a wrong item counts as an incorrect association. The nine validation PDFs contained no target opening/closing table. They exercise fallback and help detect general regressions. Ontario exact deadline accuracy of 13/19 has a roughly 46%–85% Wilson interval if items are treated as independent; the items are clustered within eight outlines and the corpus is institutionally narrow. For zero complete documents in eight, the two-sided 95% binomial upper limit is about 37%. Small perfect McMaster field slices cannot establish launch reliability.

The fresh Lab hybrid using the registered models found the same 85/96 overall records, reduced unmatched predictions from 16 to 12, improved assessment F1 from 92.11% to 95.89% and got 16/19 exact deadlines. It remained at 0/9 fully correct. Replacing the champion date-role model with the refit produced identical measured document scores. The five deadline additions yielded three new exact matches and one incorrect deadline association. The fuzzy attachment rules and unresolved errors make this Lab-only hybrid unsuitable for deployment.

| Focused McMaster assessment-window sample | Assessments checked | Openings before → after | Closing dates before → after | Wrong closes before → after |
| --- | ---: | ---: | ---: | ---: |
| COMMERCE 2FA3 · train, p. 4 rows 102–116 | 9 | 0 → 9 | 0 → 9 | 1 → 0 |
| IBH 2BA3 · train, p. 5 rows 160–170 | 10 | 0 → 10 | 10 → 10 | 0 → 0 |
| COMMERCE 1AA3 · validation, p. 6 rows 189–204 | 9 | 0 → 9 | 9 → 9 | 0 → 0 |

The three groups have no recorded cross-split exclusions. No target assessment was gained or lost. Checked grade weights and parent links stayed the same. Every unrelated assessment was identical in the paired previews. A header-based scan found these three and no other candidate layouts in 496 eligible, deduplicated, non-test PDF layouts. This is narrow layout coverage. The legacy evaluator reported three existing incorrect date associations in both versions on the five available public fixtures, so there is no basis for a zero-hallucination release claim. The full legacy run is blocked by its missing `biochemistry.pdf` fixture.

Fresh validation preview median was 99 ms for the champion and 112 ms for the candidate in separate processes. Peak RSS was about 631 MB in both. Paired warm timings for the three matching PDFs ranged from 119 to 153 ms across both versions. Cold PDF initialization and run order dominate these small measurements. The application and Lab builds, 153 tests and isolated adaptation smoke passed. An isolated HTTP check confirmed the opt-in version header, read-only PDF preview, correct saved deadlines after confirmation, and the champion preview and intact records after restarting with the flag off.

## Benchmark roadmap

1. **Broaden and independently verify the date-window check before enabling it for students.** Preserve the paired results above. Reserve new course/revision groups before viewing contender output. Look for at least three additional table shapes, including reversed columns, different institutional layouts and a cross-page table. Use the current champion on unsupported geometry. Keep source focus on explicit dates and audit false associations outside expected rows.
2. **Grow independent whole-outline validation.** The current McMaster seeds are the three complete validation and two earlier locked outlines. Use separate ordinary and challenging cohorts. Start with 24 outline groups split across approved Simple Syllabus exports and instructor-created PDFs. Score dates, weights, missed and extra assessments, contact links, conditional grading and whole documents. Include separate groups covering alternate schemes, nested work, recurring quizzes/labs, reading-week changes, relative and irregular dates, multiple instructors, no final and unannounced finals, cross-page tables, long scans and contradictory text. Require a second independent verifier on the locked answer keys before scoring release readiness. Keep related revisions and instructors out of fitting. The 69 Michigan State records are reserved for unfamiliar-institution evaluation and lack gold labels. Maintain a separate Ontario set with new institutions once usable sources are approved.
3. **Fix the next high-severity deterministic error.** A numbered test list in ME 4H03 has dates followed by parenthetical test identifiers across a line break (rows 33–34). `15B.3` attaches March 12 and March 30 to the preceding test numbers and misses the last date. Validate diverse examples of date-before-label syntax and mixed class/exam rows before adding a rule. Also prioritize conditional make-up dates and splitting compound paper/presentation headings where source evidence establishes separate submissions.
4. **Acquire approved Hamilton coverage and sample other Ontario institutions.** Ask the McMaster Course Outline Portal office for approved tagged PDFs or a supported structured export with specific permissions for evaluation and any fit. Start with Winter 2027 and Fall 2026 and faculties outside business, then Mohawk and Redeemer. Reserve about 45% of ongoing acquisition and targeted review for McMaster while representation remains narrow. This first review cycle used only McMaster examples. Keep geography targets flexible and avoid labeling identical templates. If platform examples justify a dedicated path, require several signals from headings, documented components and stable layout, then evaluate each field with safe fallback. No Simple Syllabus or CourseLeaf parser is implemented.
5. **Refit when validation is stronger.** The controlled fit's regressions and just 10 validation release labels make more hyperparameter runs lower value than independent release, deadline and non-course-date examples from diverse layouts.

A focused batch of 45 checked labels took minutes and the fit took seconds. Budget roughly 15–30 minutes for another focused batch spanning unfamiliar layouts and its paired evaluation. Full answer keys are a different workload. The prior four completed outlines required 595 verified operations. At that observed operation count, 24 such outlines would require roughly 3,600 operations before the second review. Calendar time depends on source access and reviewer availability. The independently validated McMaster release benchmark and broad launch targets remain open.

## Reproduction and rollback

The process flag `MOTION_SYLLABUS_ASSESSMENT_WINDOWS=1` selects `15B.3+assessment-windows.1`. Start a separate staging process with its own database and uploads. Removing the flag and restarting restores `15B.3` for future previews. Ordinary syllabus review, confirmation and existing-record replacement rules remain authoritative. Opening dates are present in preview and Lab records. The workload editor controls saved study release dates.

```powershell
npm run lab -- overview --json
npm run lab -- focus --task date-role --split train --institution "McMaster University" --limit 20 --max-per-doc 4 --json
npm run lab -- evaluate --interpreter motion-deterministic --dataset ds-b80755cb5c56 --split validation --json
npm run lab -- evaluate --interpreter motion-assessment-windows --dataset ds-b80755cb5c56 --split validation --json
npm run lab -- evaluate --hybrid --dataset ds-b80755cb5c56 --split validation --json
npm run lab -- evaluate --hybrid --date-role-model date-role-6ad28346eb --dataset ds-b80755cb5c56 --split validation --json
npm run lab -- train --task date-role --dataset ds-ecaba6b88e15 --arch linear-svm --grid 1 --epochs 250 --lr 0.05 --min-df 1 --class-weight sqrt-balanced --numeric-weight 0.5 --selection grouped-cv --json
npm run lab -- models gate date-role date-role-6ad28346eb --dataset ds-b80755cb5c56 --json
npm run lab -- reproduce date-role date-role-6ad28346eb --json
node --import tsx data/training-lab-2026/mcmaster-first/focused-compare.mjs
node --import tsx data/training-lab-2026/mcmaster-first/shadow-compare.mjs
node --import tsx data/training-lab-2026/mcmaster-first/http-flag-smoke.mjs
```

Dataset `ds-ecaba6b88e15` contains the new labels and `ds-b80755cb5c56` is the fixed baseline. Local artifacts under `data/training-lab-2026/mcmaster-first/` include the 45-op patch, inventory, source checks, focused and shadow comparisons and fit logs. The final deterministic runs are `2026-12-22T23-16-55-788Z-interpreter` and `2026-12-22T23-16-59-424Z-interpreter`. The hybrid runs are `2026-12-22T23-17-03-291Z-hybrid-end-to-end` and `2026-12-22T23-17-07-115Z-hybrid-end-to-end`. The persistent experiments are `exp-022-2026-12-22T23-16-52` and `exp-023-2026-12-22T23-16-52`. This pass made zero new locked test peeks.
