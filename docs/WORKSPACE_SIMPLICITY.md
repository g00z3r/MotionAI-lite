# Workspace simplicity overhaul

The calendar event composer, study hours, and assignment progress now provide direct entry points for the actions students use most. [Planning brief](https://chatgpt.com/space/page_51e99ecba39c81918d9c90453e97c474)

## Product changes

- A calendar range creates a regular event with both times filled in and focus on the title. Event type, all-day status, and weekly repeat are available in Event options. Study blocks, work shifts, and time off still have explicit entry points.
- Semester setup offers a skippable study-hours step. Select weekdays or individual days and set the hours. Quick Actions opens the same control, and Settings keeps advanced scheduling options accessible. The adopted hours can carry into a new term.
- The allocator starts a provisional plan after hours are explicitly confirmed and timed suggestions are enabled. Ordinary events can move untouched suggestions without review in this mode. Confirmed and student-placed blocks continue to require review when affected. Disabling suggestions removes untouched timed suggestions and preserves student placements, commitments, and history.
- Today shows deadlines, upcoming work, and grade follow-ups. Assessment progress uses the same actual time, outcome, and remaining work services as before. Quick Actions can search by assessment name and open progress or grade entry directly. The generic timer and summary were retired from the workspace.
- Grade follow-ups start seven days after a firm deadline, expire after six weeks, and show up to two at a time. Not back yet snoozes the entry for seven days in that browser.
- Timelapse plays the same follow-up rules against an independent clock in the browser. One day per minute is the default. Pause, resume, step a local day, and reset are available. Playback writes no student data.
- The original theme uses neutral surfaces, a green primary accent, and a clearer distinction between the main calendar and secondary lists. Light and dark selections remain supported.

## Engineering decisions

- Use the existing Store, allocator, proposals, work logging, and grade APIs. `availabilityConfirmed` distinguishes explicit study hours from older default availability and protects the existing approval experience on older plans.
- Store grade prompt snoozes as browser presentation state. Grade values and completion remain explicit Store records.
- Test playback with a simulated date and compare the isolated database byte for byte. Keep the separate fixed developer clock available for intentional workspace date changes.

## Verification

- `npm test` passed 200 tests. The two new cases cover study-hours activation, ordinary events around suggestions, opting out, term rollover, and grade follow-up eligibility.
- The adaptation smoke test passed all four scenarios. Scheduling and workload evaluators passed, including zero unscheduled minutes, deadline violations, and churn in the full five-course scheduling fixture.
- The isolated browser walkthrough checks exact drag times, focus, text selection, study hours, progress, timelapse, grade snooze, and layout at 1440 and 390 pixels.
- The onboarding browser regression passed with three courses committed and no study sessions when preferences were skipped. The existing responsive calendar walkthrough passed for 15- and 30-minute blocks, dense overlaps, resize, confirmation, and optional Today suggestions.
- The live server was restarted on port 3001 and served the verified build. Its API and importer versions matched the pre-restart values. The database retained its 24 semesters byte for byte. The pre-release copy is `data/backups/db-pre-workspace-simplicity-20261224-175203-232.json`.
