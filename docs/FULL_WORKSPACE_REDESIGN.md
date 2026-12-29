# Full workspace redesign

The student workspace fills the browser. The original Motion mark carries through to the navigation and browser tab. The rail can expand to show each page name. On narrow screens it becomes a top navigation with the same expand control.

The student interface uses Aeonik when installed and bundles DM Sans as an offline substitute. Shared type, color, field, control, surface, and motion styles cover Calendar, Today, Courses, Progress, Connections, Settings, setup, and syllabus and timetable review. The same system extends to course subpages, event and study workflows, select menus, popovers, notices, and save confirmations. Original, Light, and Dark keep their theme choices. Source-document previews retain their reading colors.

The semester switcher has search, an active-semester label, separated rows, and a persistent creation action. Quick actions and workflow dialogs use the same panel and keyboard behavior. Page changes, disclosures, and dialogs use short motion. The reduced-motion preference remains supported.

Week and month labels have their own space beside the calendar controls. Today selects the current local or simulated date, brings its column into view where needed, and positions the timed grid near the current hour. A draft, focused slot, and drag preview share the same visual space, so the grid shows at most one of them at any time. Existing editing and approval paths still call their shared services.

## Verification

- Production build, all 215 automated tests, adaptation smoke, and the scheduling evaluator passed.
- Edge checks used isolated databases. The workspace regression covers repeated clicks at one screen coordinate across the September–October boundary, Today after manual scrolling, one active slot marker, persistent navigation labels, semester search, and keyboard focus restoration. Calendar, onboarding, and connection regressions exercise their existing actions.
- A desktop and mobile layout review covered all six main pages, each course tab, connection tabs, both import entry points, the semester dialog, local font loading, and Dark mode.
- The live local server serves `index-BUCQSjuh.js` and the bundled font on port 3001. The backup at `data/backups/db-pre-full-workspace-redesign-20261227-194612-542.json` matched the restarted database byte for byte. All 27 semesters and the active semester were preserved at revision 252.
