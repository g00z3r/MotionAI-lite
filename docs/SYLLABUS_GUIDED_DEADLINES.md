# PDF assessment schedules and guided deadline review

## MATH 2LA3, Fall 2026

The live importer reproduced zero dated assessments from the original upload. It found numbered assignment names and the final exam. The assignment page distinguishes `Release` from `Due` using a time qualifier in the closing header. The midterm table leaves its first header cell blank and identifies the date column under a separate schedule heading. The older parser required fuller opening and closing labels and did not recognize that midterm table.

The staged parser linked six assignment due dates from PDF page 8 and three midterm dates from page 6. The assignment dates are September 18, October 2, October 23, October 30, November 20 and December 4. The midterm dates are October 9, November 6 and November 25. Page 7 gives the university’s scheduling window for the final and supplies evidence for the open date. Page 10 identifies Assignment 0 as optional practice. The alternative grading schemes still supply two executable options and one assignment group with six linked children. The parser retains release dates as source evidence and leaves the midterm time unset because the table omits AM/PM.

## Review and release

Semester setup and Courses import ask about missing or tentative dates for the included assignments and tests. Each question offers date entry or a source-backed choice and an explicit open-date answer. Semester setup can add a missed assessment from the course summary and take it directly to date review. A browser reload preserves both a corrected date and a decision to keep a date open. Office hours, policy and contacts stay available as course details.

The verified localhost instance serves `15B.3.3+assessment-windows.2+prose-deadlines.1+hybrid-suggestions.2`. The schedule parser is opt-in with `MOTION_SYLLABUS_ASSESSMENT_WINDOWS=1`. Guided review ships with the frontend in either parser configuration. The live read-only preview and restart preserved the database bytes and revision 206. An isolated confirmation persisted all nine dates and the source document without creating a study plan. Restarting with `MOTION_SYLLABUS_ASSESSMENT_WINDOWS=0` restores the standard behavior for future previews.

## Evidence

| Comparison on `ds-fde75bedf47f` validation | Exact deadlines | Incorrect associations | Run |
| --- | ---: | ---: | --- |
| Website configuration, workspace reference | 30/39 | 0 | `2026-12-23T19-13-14-980Z-interpreter` |
| Earlier assessment-window parser alone | 29/39 | 0 | `2026-12-23T19-13-14-976Z-interpreter` |
| Registered-model Lab hybrid | 31/39 | 0 | `2026-12-23T19-13-15-093Z-hybrid-end-to-end` |
| Website configuration with staged parser | 30/39 | 0 | `2026-12-23T19-25-08-004Z-interpreter` |

The candidate and website reference both matched 83 of 110 assessment records and 13 of 20 checked relationships, with zero unsupported values. The frozen validation set contains no annotated release dates. Focused checks therefore also covered nine McMaster COMM 2FA3 quiz windows, four Western CS 4481A assignment windows, and two Western CS 1027A tentative test dates. The candidate matched all 15 of those checks. Two Western CS 2214B test rows still require a year because the source identity lacks a usable term. These were targeted development checks. Independent source validation remains pending for enabling the parser by default.

The first cycle tested explicit column roles on the MATH 2LA3 source. The second checked differently aligned columns, numbered rows, a tentative exam date header, and an outline without a usable year. The focused Lab sources are recorded for local evaluation. No new fitting examples were consumed. The bundled models and canonical snapshot stayed current, and the locked-test peek counter stayed at five.

The Training Lab checkpoint is `exp-032-2026-12-23T19-32-33`.

The application and Lab builds, 177 automated tests, adaptation smoke, and isolated HTTP preview, confirmation and flag rollback passed. Both parser configurations matched 62/62 public assessment records, 55/62 exact date values and 62/62 weights. At 390 px and 1,440 px, browser runs checked the deadline question and original passage, then added an omitted assessment, entered its date, left the final open, reloaded the draft, and confirmed the import. The next release check should measure missing-year and recurring deadline prompts on independently reviewed sources before considering default activation.
