# Pass 12 — Semester timetable import

Motion now opens the same timetable import during onboarding and from Courses. Screenshot paste, file selection, drag and drop, and the photo chooser all use one file interpretation path. Students can compare the weekly calendar with their sources and correct or leave out individual rows. Visual imports ask for one semester-wide recurrence confirmation. The November 30–December 6 label on the supplied calendar stays attached to the source preview.

## Interpretation and persistence

The image interpreter uses local Tesseract 5 English OCR with bounding boxes. Day headings establish columns. Color runs identify probable cards, and column text supplies a fallback for timetable layouts with no distinct card fill. The parser reads each meeting's grouped text, including course identifiers, sections, types, locations and time ranges. Explicit times take priority. A consistent time axis can supply a review-only time estimate or disambiguate a printed range's meridiem. Comparing aligned blocks can expose conflicting reads. The axis can be unreliable in portals that expand a row to fit its text.

PDF listings reuse the syllabus PDF text and layout reader. Calendar-shaped pages render into the visual interpreter, and review can show their marked PDF regions. ICS supports same-day events and bounded weekly recurrence, including intervals, `BYDAY`, `UNTIL`, `COUNT`, and timed `EXDATE` entries. Cancelled events are skipped. Recurrence overrides, unsupported rules, and cross-zone weekly patterns require manual review.

Confirmation runs in the same revision-checked Store transaction as other academic changes. Normalized course codes reconcile screenshots with syllabi and protect existing course IDs, goals, and documents. A bounded structured calendar series can supply recurrence for a corresponding visual meeting. Saved series changes are explicit, future-only, and retain per-date cancellations. The planner uses the same saved activities and teaching exceptions to protect class time and preserve open gaps. Source bytes are processed in memory. Saved activities retain their meeting excerpt, region when available, and import identity. The supplied student image and local evaluation inputs are outside tracked files.

## Meeting-level evaluation

A complete match requires the annotated course code, section, meeting type, weekday, exact start and end, and location, ignoring location capitalization. Preselected records are eligible for the student's overall confirmation and can contain errors that require correction. Only explicit confirmation writes records.

| Fixture | Complete records | Correct preselected | Incorrect preselected |
| --- | ---: | ---: | ---: |
| McMaster original PNG | 15/15 | 15 | 0 |
| McMaster enlarged to 130% | 15/15 | 14 | 0 |
| McMaster compressed JPEG | 15/15 | 15 | 0 |
| McMaster with most of the left time axis cropped | 15/15 | 15 | 0 |
| McMaster at 78%, WebP | 11/15 | 11 | 3 |
| McMaster at 56%, PNG | 0/15 | 0 | 0 |
| McMaster dark-inverted PNG | 15/15 | 15 | 0 |
| McMaster mildly skewed and compressed JPEG | 2/15 | 2 | 4 |
| Grand Valley State older column listing | 4/9 | 4 | 2 |
| UC San Diego small-text calendar | 0/9 | 0 | 0 |
| Missouri State holdout | 10/10 | 10 | 0 |

The original matched all six distinct course codes and all three tutorials. Reimporting the original yielded no duplicate course or meeting. The Missouri State screenshot was held out during parser development. Grand Valley State and UC San Diego were inspected during development. UC San Diego yielded nine tentative class regions, but its small text and card borders prevented exact, complete records. Missouri State produced an extra source-coverage warning despite matching all ten visible meetings.

On the development Windows machine with Tesseract 5.5, the original took about 2.8 seconds in the dedicated run and 7.4 seconds while build and tests also ran. The dedicated run's process RSS change for the original was 6 MB. The RSS delta measures the Node process at the start and end of OCR.

## Verification and reproduction

- `npm run build` and `npm test` passed with 84 tests. New integration coverage checks atomic preview and confirmation, normalized course matching, parallel confirmations, existing missing activities, idempotence, future-only updates, preserved cancellations, semester breaks, conflicts, alternating ICS events, PDF listings and shared scheduling capacity.
- The isolated adaptation smoke and scheduling evaluator passed. The eight-document syllabus regression retained 75/75 assessment matches and 9/9 explicit timetable patterns.
- Edge at 390 px exercised actual keyboard paste and file upload with the supplied screenshot. It compared interpretation fields, exercised multiple files, drag and drop, replacement, removal and ordinary text paste, and verified 15 saved activities, six courses and an empty study plan. The browser test seeded its clipboard through Playwright permissions. The running app handles the native paste event.
- The syllabus onboarding walkthrough passed with the new optional timetable step. The constructed visual regression kept the printed times of a misplaced block, flagged its conflict with the grid, and required review of a grid-only estimate.
- A scanned PDF made from the public Missouri State screenshot produced ten preselected meeting rows with ten source regions. The scan test verified page rendering and region coverage.

Pass the private PNG as the first argument to `node --import tsx evaluation/evaluate-timetable.ts`. The script generates its image variants in memory and reads the locally annotated meetings from the ignored `data/timetable-eval/mcmaster-expected.json` or `MOTION_TIMETABLE_ANNOTATIONS`. The [evaluation notes](../evaluation/README.md) describe the record order. To add public fixtures, give it the following three image paths in order. PDFs can be rendered with `pdftoppm` using the stated page, resolution and pixel crop.

1. Grand Valley State PDF page 7 at 150 dpi, cropped to x 301, y 387, width 537, height 428. The reference counts nine fully visible meeting rows. The incomplete 11:00 rows at the bottom are outside the expected count. [My Banner registration guide](https://www.gvsu.edu/cms4/asset/DDB8F2A7-E9A0-CF97-225E7903D7DEDD24/bannerdirections%282%29.pdf#page=7)
2. UC San Diego PDF page 12 at 300 dpi, cropped to x 704, y 736, width 1132, height 742. The reference counts nine visible meeting blocks. [First-year enrollment webinar](https://seventh.ucsd.edu/_files/academics-files/how-to-enroll-first-year.pdf#page=12)
3. Missouri State's full ATLAS Calendar View image from the article. The reference counts ten visible meeting blocks. [Week at a Glance in ATLAS](https://blogs.missouristate.edu/studentinformationapplications/2026/09/08/week-at-a-glance-and-major-college-information-in-atlas/)

## Remaining limitations

Severe downscaling, low-contrast letterforms, photographic perspective and compressed text can lose whole meetings or corrupt locations and times. Skew testing used a transformed screenshot. Physical photographs, iOS Safari and Android device pickers remain unverified. Week snapshots leave alternating weeks, teaching breaks, and midterm schedule changes uncertain. Term dates and holidays come from the saved semester and the student's review. Cross-zone weekly ICS series, irregular recurrence overrides, and sources with information outside the visible page still require review or manual entry.
