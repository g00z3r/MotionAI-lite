# First weeks and everyday workflow

[Approved plan](https://chatgpt.com/space/page_c15ec87a09588191ae11796a60cb4998)

## Planning and calendar

Today defaults to fourteen calendar dates and retains the full term workload view. Before a student has set weekly hours, Calendar can show a fourteen-day tentative sketch. The server allocates it on a copy through the shared engine, using a window around the usual local start time. Reading the sketch does not advance the academic revision. Confirming a suggestion creates a regular study block through the same checks as manual creation.

The engine favors half-hour starts and draws evidence for a regular time from student-placed or reserved sessions on separate days. It can use exact boundaries where the work needs them. An inline draft covers the common calendar action. Existing commitment review and study block validation handle the final action.

Assessment and session reporting accepts an outcome with optional actual time. An untimed report marks the absence of a time measurement explicitly. The workload may change after a report without adding minutes to Progress. Reminder timing and desktop notifications remain to be evaluated with actual daily use.

## Course evidence

The importer recognizes names next to email addresses while retaining contact role and source boundaries. Office-hour shorthand uses a unique plausible daytime interpretation in office-hours context. Existing saved records can show source-backed contact names and office times and let the student save or edit them. The UI uses 12-hour office times and normalizes building and room spacing. A short building code remains useful on its own until the full name is supported by a campus source.

The term break preview uses named break evidence on corroborating dates from distinct courses. It asks once with the affected meetings and uses the existing teaching exception service. The service checks that the academic revision still matches. Personal commitments, assessment deadlines and optional help retain their own calendar entries.

## Connections and updates

Connections exposes LMS, calendar and mail actions. Motion offers the companion as a local ZIP, opens a school link when the student supplies one, and keeps course selection and approval in the existing signed-in tab flow. Local installation uses the browser's unpacked-extension action. Browser store packaging and publication were outside this pass. [Chrome extension setup](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

Updates leads with announcements and assignment changes and shows the saved deadline when a deadline announcement clearly names one assessment. Selected Brightspace material with an explicit due date and a reading title can enter the existing workload as unweighted reading. The optional Brightspace grade scan uses the signed-in student's own grade view and shows published display values and feedback as updates. Campus-specific permissions and live school consent require an authorized account. Crowdmark remains a candidate for a later connector. [Brightspace course content API](https://docs.valence.desire2learn.com/res/content.html), [Brightspace grades API](https://docs.valence.desire2learn.com/res/grade.html)

## Verification

- The original history document extracted three named contacts. The original classics document yielded a Wednesday office-hour window from 12:30 to 1:30 PM. The existing semester showed 12 regular class meetings affected by the corroborated reading week.
- Frozen Ontario validation `ds-fde75bedf47f`, run `2026-12-26T06-42-32-350Z-interpreter`, retained 91.16% assessment F1, 38 of 39 exact deadlines, and zero incorrect automatic associations across 30 reviewed outlines.
- The public syllabus evaluator matched all 62 assessments across six outlines and all 10 expected office-hour entries. One of seven expected recurrence records remains missing in that benchmark.
- Build, 213 unit tests, adaptation smoke, scheduling and workload evaluators passed. Isolated Edge runs passed for semester setup, desktop and mobile calendar and progress interactions, and Brightspace replay through Connections, including a deadline announcement, a dated reading, and grade feedback.
- The live app serves importer `15B.5.1` on API 10. Startup verified the production bundle, the companion download, and byte-for-byte preservation of all 26 semesters at revision 232. Backup `data/backups/db-pre-everyday-workflow-20261226-015147-713.json`.
