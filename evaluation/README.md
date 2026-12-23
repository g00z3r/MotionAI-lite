# Syllabus evaluation

The importer and evaluator run locally. The optional downloader fetches public examples and checks recorded hashes when available. Place private inputs under the ignored `data/syllabus-corpus` directory.

```sh
node evaluation/download-syllabi.mjs
npm run probe:syllabus
npm run eval:syllabus
```

Pass 2 used three supplied PDFs under the IDs `classics`, `problem-solving`, and `adaptability`, plus five cached public syllabi. Copy those PDFs to the matching ID filenames to repeat the comparison.

```sh
npm run eval:syllabus -- --ids=classics,problem-solving,adaptability,calculus,history,civil,laboratory,history769
```

The [source manifest](syllabus-sources.json) records the academic periods and source hashes. The [expected records](syllabus-expected.ts) include page and section evidence for the supplied PDFs. Public source locators are the calculus Fall and Winter teaching schedules and grading table, History 721 course requirements, the civil engineering assessments and weekly schedule, the engineering laboratory evaluation table, and History 769 course evaluation and presentation schedule. The biochemical example in the public manifest was unavailable in the local corpus and is excluded from the comparison.

## Pass 2 results

| Measure | Pass 1 baseline | Pass 2 |
| --- | ---: | ---: |
| Assessment records matched | 59 / 75 | 75 / 75 |
| Matches in the three supplied PDFs | 7 / 22 | 22 / 22 |
| Matches in the five public PDFs | 52 / 53 | 53 / 53 |
| Unmatched extracted records | 8 | 0 |
| Correct dates on matched rows | 56 / 59 | 75 / 75 |
| Correct weights on matched rows | 57 / 59 | 75 / 75 |
| Dated unmatched rows | 3 | 0 |
| Explicit recurrence times and weekdays matched | 4 / 9 | 9 / 9 |
| Minimum assessment corrections | 29 | 0 |

The assessment correction count is the sum of missing rows, unmatched rows, and date or weight edits on matched rows. Expected unknowns count as correct. On the supplied PDFs, the lower bound fell from 24 corrections to zero. The review still needs a course code for Adaptability because its cover and filename disagree. Problem Solving presents two candidate dates for the problem statement, which requires a student decision. The diagnostics do not count those decisions or measure time spent in review. On the comparison run, 72 date or weight fields remained blank where the annotated source did not resolve them.

The additional UBC STAT 302 holdout uses capped points across quizzes, WebWork and homework, with a separate cap on the midterm. The importer recovered the Monday and Friday lecture and retained cap and grading notes. Its course identity and five assessment components still require manual entry. The supplied MATH 2FM3 DOCX informed the review of recurrence, weighted grades and transfer policies. It was inspected in Word format and excluded from PDF scoring.

The synthetic regression tests cover aligned tables, two-column prose, repeated exercises, conflicting date evidence, optional and biweekly recurrence, transactional saves, reloads, malformed PDFs and manual scan review. They run with `npm test` and are outside the real-document counts. The eight-PDF sample is a targeted comparison. A larger unseen sample and observed student review times are needed to assess general coverage and usability.

## Pass 2.5 semantic verification

In addition to row, date, weight and meeting-window checks, the evaluator now checks whether every annotated group has its stated combined weight, has no individual deadline and stays out of the executable assessment preview. It scores component links and checks explicit quiz counts, per-item weights, weekly opportunities and interim requirements on the supplied outlines.

The eight available PDF fixtures matched 75 annotated records, six group containers, 11 component links, two flexible requirements and nine explicit meeting windows. The three supplied outlines accounted for the annotated groups and flexible requirements. The syllabus code conflict in the Adaptability outline remained flagged for review. The biochemistry holdout was unavailable locally and was excluded from this run. The corpus is small and these figures do not measure student review time.

## Pass 6 verification

Run the same eight cached outlines without modifying their evaluation files.

```sh
node --import tsx evaluation/evaluate-syllabus.ts --read-only --details --ids=classics,problem-solving,adaptability,calculus,history,civil,laboratory,history769
node --import tsx evaluation/evaluate-scheduling.ts
```

The eight cached outlines matched all 75 annotated assessments and nine timetable patterns, with no unmatched rows or date and weight corrections. The expected course-code conflict remained flagged. The Pass 6 regressions also use a mixed-size, three-page synthetic PDF with instructor details and tentative midterm dates distributed across pages. It includes a class date outside the selected term and a timetable with three weekday lectures and one tutorial. A separate engineering fixture covers conditional transfers and alternate weighting. These fixtures exercise source preservation and atomic import independently of the eight-document corpus.

## Pass 10 verification

`evaluate-syllabus-resolution.ts` checks the manually annotated public development and challenge papers. It also runs a 12-case constrained correction comparison, where abstention can be the correct answer. `evaluate-syllabus-onboarding.mjs` uses Playwright and an isolated production server to exercise the three public onboarding runs and a multi-format mobile correction and reload. The [Pass 10 report](../docs/PASS_10_SYLLABUS_RESOLUTION.md) gives the source downloads, fixture filenames, comparison commands and measured limits.

## Progressive syllabus review

`npm run lab -- evaluate --interpreter motion-deterministic --dataset ds-b80755cb5c56 --split validation --json` includes `reviewEffort` in its fixed-validation report. It measures simulated corrections, interactions, manual entry, supported choices in the first two or three positions, and incorrect populated values. Its prior-control comparison applies both control designs to the same imported draft. See the [release report](../docs/SYLLABUS_PROGRESSIVE_REVIEW.md) for coverage and limits.

After building Motion, run `node --import tsx evaluation/evaluate-progressive-syllabus.mjs` for the mobile five-file onboarding and persistence check. It needs the three public McGill PDFs named in the [Pass 10 report](../docs/PASS_10_SYLLABUS_RESOLUTION.md) and Playwright. `MOTION_EVAL_PLAYWRIGHT` and `MOTION_EVAL_BROWSER` can point to an existing Playwright `index.mjs` and Chromium-based executable. The harness uses its own temporary database and upload directory.

## Pass 11 verification

`evaluate-syllabus-reliability.ts` compares annotated contact fields, office-hours relationships, policy and weekly passage completeness, review questions, and warmed import wall time. It loads the importer and resolver from each revision. Use the cached source names and checksums embedded in the evaluator. The optional UBC outline is scored separately with `--holdout`. The [Pass 11 report](../docs/PASS_11_IMPORT_RELIABILITY.md) records the result, scope, and reproduction commands.

## Pass 12 timetable verification

Run `node --import tsx evaluation/evaluate-timetable.ts <private-screenshot.png>` with Tesseract 5 and English data available locally. The evaluator creates transformed variants in memory and scores complete meeting records against `data/timetable-eval/mcmaster-expected.json` or the path in `MOTION_TIMETABLE_ANNOTATIONS`. Each annotation is a JSON array containing weekday (Monday is 1), course code, section, meeting type, start, end and location. Three optional path arguments add the Grand Valley State grid, UC San Diego grid and Missouri State holdout in that order. Keep the supplied screenshot and its annotations in ignored storage. The [Pass 12 report](../docs/PASS_12_TIMETABLE_IMPORT.md) has public fixture details and observed limits.

`node --import tsx evaluation/evaluate-timetable-browser.mjs <private-screenshot.png>` runs actual keyboard image paste, ordinary file selection, and end-to-end confirmation against an isolated built server. Set `MOTION_EVAL_PLAYWRIGHT` and `MOTION_EVAL_BROWSER` when using a Playwright installation and browser outside this checkout. The test grants clipboard access to seed the browser's clipboard. Motion consumes a regular paste event.
