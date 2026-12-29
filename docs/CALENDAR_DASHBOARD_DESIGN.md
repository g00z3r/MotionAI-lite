# Calendar dashboard redesign

The supplied dashboard references guided the compact navigation, pastel canvas, timed cards, and calendar tools beside the week. The layout uses Motion’s own mark, academic labels, and actions. It uses Aeonik when installed and system fonts as a local fallback.

Returning students open Calendar after the app checks for an unfinished setup draft. Today remains accessible from the navigation. A fresh semester or saved setup continues at its appropriate step. The same workspace shell serves Today, Courses, Progress, Connections, Settings and import review.

The desktop calendar pairs a scrollable time grid with a month navigator, the next three visible events, and shortcuts to the existing study plan and study hours. Browsing a month changes only the navigator until the student chooses a date. The right panel reads the same calendar entries and filters as the grid. Events still open their existing details. Study suggestions keep their dashed outline, explicit confirmation, and undo. The original event, study, assessment and timetable services remain the entry points.

On smaller screens the navigation is labelled, Agenda remains the initial calendar view, and the tools below it stay available. Desktop and mobile retain Day, Week, Month and Agenda, date jump, semester switching, calendar filters, study overlay, and time-slot creation. Themes retain their distinct palettes.

Navigation uses a short fade. Hover feedback highlights an available slot, and calendar changes use the existing move and confirmation animations. Reduced-motion mode removes transitions and movement from the redesign.

## Verification

- The production build and all 215 unit tests passed. The adaptation smoke test and scheduling evaluator passed against isolated data.
- Edge checks covered the calendar landing, mini month, all calendar views, slot dragging, short and overlapping blocks, confirmation and undo, study hours and reporting, desktop and mobile layouts, dark mode, reduced motion, and navigation to course and Settings pages. New and restored onboarding and the LMS companion workflows passed.
- The live server serves `index-Bp9WbC1R.js` on port 3001. The restart preserved all 27 semesters and revision 251 byte for byte. Backup `data/backups/db-pre-calendar-dashboard-20261227-191656-363.json`.
