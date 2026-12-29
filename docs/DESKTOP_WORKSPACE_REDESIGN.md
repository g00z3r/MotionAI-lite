# Desktop workspace redesign

[Approved brief](https://chatgpt.com/space/page_30a1bd8dadd4819195d0d543e3b98398)

## Workspace

Today opens after the saved setup check. On desktop, its main column holds the daily schedule, workload, and recent class updates. A dedicated pane shows the next two weeks of deadlines and can expand to the rest of the term. On narrow screens the pane follows the schedule. Deadline dates wrap in the row, with a stacked layout when the pane itself is narrow. Course tabs and the course picker keep their full labels available in small windows.

The navigation toggle sits at a fixed anchor below the brand on desktop. The rail and toolbar use translucent surfaces. Reading panels use solid fills and borders, with shadows reserved for floating controls. The Original theme uses sky, blush, and lilac in the workspace and a quieter indigo action color. The Dark theme uses stable graphite fills. The three appearance choices and the stored navigation preference still apply.

Calendar keeps its date navigator, upcoming items, and study actions beside the grid when space allows. Shared styles also cover course sections, progress and workload, settings, onboarding, import review, and dialogs. Class updates use a flat list so the page can scroll with the rest of Today.

## Connections

Calendar and mail puts account availability and saved source controls first. The next section offers ICS review and a single feed field with **Review link once** and **Subscribe**. The first two paths open the same import review. A subscription creates a connection that can check for later changes. All three use the existing services. The manual class email form is available below calendar tools.

The school platform tiles bundle the source logos and identify the existing companion pairing actions. Brightspace is the D2L logo image from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:D2L_Brightspace_Logo.png), unmodified, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Canvas uses the unmodified [Canvas LMS logo](https://commons.wikimedia.org/wiki/File:Logo_of_Canvas.svg) sourced from Instructure. Blackboard uses the dark horizontal mark from its [brand guidance](https://www.blackboard.com/company/brand-guidance). Moodle uses the unmodified [Moodle logo](https://commons.wikimedia.org/wiki/File:Moodle-logo.svg) under GPL version 2 or later. Moodle and the Moodle logo are trademarks of Moodle Pty Ltd.

## Verification

- Build, 215 automated tests, adaptation smoke, and the scheduling evaluator passed.
- Edge covered the Today landing and deadline pane, fixed toggle position, selector alignment, zoom and text bounds, the three themes, and desktop and narrow screenshots. The workspace checklist covered the six navigation pages, each course tab, syllabus import, timetable import, and the calendar and mail view.
- The calendar, scheduling, guidance, onboarding, and integration browser suites passed on isolated databases. Integration checks exercised review and save of an ICS file, manual class email, and four LMS fixtures. Provider consent and campus-specific live access still require the matching credentials and account.
- The restarted app at `http://127.0.0.1:3001` serves `index-BXABe_KO.js`. Its database matched `data/backups/db-pre-desktop-workspace-20261228-162713-263.json` byte for byte. The API confirmed the same active semester and all 27 semesters at revision 252.
