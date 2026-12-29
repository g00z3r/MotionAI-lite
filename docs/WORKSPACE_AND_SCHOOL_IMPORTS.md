# Workspace and school imports

## What changed

- Desktop pages share a sidebar, calmer cards and pastel calendar categories. A two-row header serves narrower screens. The active-semester control opens a short scrollable list. Long select menus are bounded in browsers with customizable select support. Course colour uses a labelled swatch, and Course info shows one office-hours row per weekday.
- Application dates use the weekday, full month, day and year. Wall times use AM/PM. Native input editing remains available. The Today calendar can show an open stretch before the next appointment. Its suggested assessment work stays within fourteen dates, and the workload forecast is available below the day.
- New semesters accept reviewed registrar dates for McMaster, Waterloo and York. Live public pages are parsed from fixed source URLs with a bounded read and a published-term fallback. Manual dates remain editable throughout. A semester created with dates starts at Syllabi. Timetable files, weekly calendar links and syllabus files feed the same semester review. Saving an LMS course no longer hides a persisted setup draft after reload.
- LMS course keys normalize before matching. Existing legacy duplicates can be combined from Courses after review. The Store checks the semester and revision, preserves the original LMS course in the consolidation record and links both sources to the saved course. Same-date or undated unweighted LMS copies are archived only when a unique saved assessment matches and the imported copy has no separate study history or reviewed workload fields. Course-specific exceptions retain their existing series, and the transaction checks that class occurrences are identical.
- Brightspace looks through authorized course content listings and announcement links for course outlines. When none is identified, it surfaces a few introductory links for review. It keeps inaccessible and unpublished content out of the result and creates no deadlines from these links.
- Companion 0.3.0 receives the expiring connection from the local page. Approved Brightspace and Canvas checks run on the browser alarm while the local server and signed-in browser are running. They may use an inactive school tab for an approved account. Windows saves approved LMS connection credentials in the existing protected vault. The connection remains tied to the selected semester and account.

## Verification scope

- The saved Adaptability and Resiliency outline describes an asynchronous course with no live meeting. It states that recorded lectures are released by 4:00 PM on Thursdays. The timetable reads this cadence even for a syllabus uploaded before the field was added.
- The isolated student database copy consolidated all seven legacy LMS course pairs. Checks preserved scheduled and completed study sessions, grades, documents, logs and class occurrences.
- The November date labels and the duplicate-course transaction have regression tests, including a cancellation scoped to one of two distinct class series.
- The frozen Ontario validation set stayed at 91.16% assessment F1, 38 of 39 exact deadlines and zero incorrect automatic deadline associations. Run `2026-12-27T23-52-12-650Z-interpreter` used `ds-fde75bedf47f`.
- The production build and 215 tests passed. Adaptation smoke, scheduling and workload evaluators, public syllabus evaluation, and desktop and mobile Edge onboarding and companion workflows passed. The live service responded healthy with the production bundle and importer `15B.5.2`. The 27-semester database at revision 251 remained byte-identical to `data/backups/db-pre-workspace-school-final-20261227-185910-378.json`.
- The companion browser test verifies real extension handoff in an isolated Edge profile and scans provider fixtures. It does not establish access to a live campus account. Introductory slide and note links are candidates for student review. The original Mosaic screenshot from the reported semester was not included with the feedback, so the specific OCR result could not be replayed.

## Sources

- [McMaster registrar dates](https://registrar.mcmaster.ca/dates-and-deadlines/)
- [Waterloo undergraduate important dates](https://uwaterloo.ca/important-dates/undergraduate)
- [York registrar dates](https://registrar.yorku.ca/enrol/dates)
- [Ronas IT dashboard reference](https://dribbble.com/shots/27796983-SaaS-Dashboard-Web-Admin-Panel)
