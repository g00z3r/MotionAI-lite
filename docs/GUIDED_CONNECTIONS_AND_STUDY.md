# Guided connections and study planning

[Approved plan](https://chatgpt.com/space/page_b82b83035b008191a29461615d4edfef)

## Connections and calendar

The Windows school finder starts with verified campus sign-in links for McMaster, Waterloo and York. A student can also choose one of the four supported platforms and paste an HTTPS sign-in link. Course discovery follows the school window sign-in. Motion groups term matches first and uses available recent activity as a hint for courses with incomplete term data. The student approves the course and item selections.

Background checks for eligible Canvas and Brightspace connections use the existing scoped desktop authorization. Connections distinguishes expired sign-in, a different account, temporary or partial availability, and reviews ready to open. Last successful check and pending review remain visible independently. Blackboard and Moodle use manual review. Institution approval still governs direct Microsoft 365 access. Calendar files, allowed feeds, and manual class email remain available.

Calendar file, feed and account reviews use the same focused dialog. It groups new events, source changes and saved entries. If the calendar envelope is readable, a malformed event can be skipped while intact events remain available for review. Dates offered during setup come from the selected registrar and term. The server checks the selected preview before saving the display-only dates. Creating a semester or saving school dates still goes through the shared Store.

The original [Motion calendar icon](https://github.com/kymuella/MotionAI/blob/main/public/icon.ico) is used in the workspace, browser tab and Windows window. Small timed blocks lead with a course code and keep their full title available from details. A themed Window dialog provides zoom and full-screen controls. Native menu commands and shortcuts remain available through the auto-hidden menu.

## Study planning

The shared allocator uses recurring weekday start evidence when available and penalizes avoidable returns to the same course within a short stretch of study. Deadline and capacity constraints continue to constrain placement. The normal planning preview covers fourteen local dates. Approved timed suggestions extend at the far edge while Motion is open on a live clock. Existing sessions stay in place during extension, including the second request for the same date. Outlook shows two weeks of detail and forecasting retains the full term.

Planning previews are temporary and read-only until approved. The shared proposal service checks the active semester, revision and local date before writing. A day off removes automatic planning capacity for that date. The review shows proposed moves and shortfalls, and confirmation applies them together. Reserved study, fixed commitments and history remain protected. Assessment completion releases suggestions without adding replacement work. If newly reported time overfills today, remaining booked work uses the existing capacity repair. Reserved study affected by a completion stays reviewable.

## Verification

- Production build, 220 unit tests, adaptation smoke and the workload evaluator passed. Isolated Edge checks covered dense short calendar blocks, day-off preview and confirmation, grouped calendar import, four LMS adapters and onboarding. The packaged Windows app passed school discovery, Canvas import, account mismatch and recovery.
- The scheduling comparison against `695cc1d` preserved uncovered minutes across the original scenarios. The focused evening fixture eliminated the one return to a prior course without introducing uncovered work. The realistic full-term scenario had zero deadline violations, zero uncovered minutes and zero replan churn. The completion scenario freed 135 minutes and added zero replacement sessions.
- The final bundle on port 3001 returned healthy API 10 and the database matched `data/backups/db-pre-guided-planning-20261228-201740-630.json` byte for byte. All 27 semesters and revision 260 were preserved. Real campus consent remains dependent on access to an authorized account.
