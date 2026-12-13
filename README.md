# MotionAI-lite

A local academic planner with deterministic scheduling, study recovery and syllabus review. Core workflows run offline after installation.

## Run locally

Use Node.js 22.12 or newer.

```sh
npm ci
npm run build
npm start
```

Open [MotionAI-lite](http://127.0.0.1:3001). Both `npm start` and `npm run dev` serve the frontend and API together on port 3001 by default. Use one mode at a time. In development, Vite updates frontend modules and you can restart the command after server changes. Stop it with Ctrl+C before relaunching. The optional Windows launcher, `scripts/start-local.ps1`, runs the built app in the foreground. If upgrading from the split launcher, close its old API and Vite processes and reopen the app on port 3001.

Set `PORT`, `DB_PATH` and `UPLOAD_DIR` through the shell. To load an environment file, use `node --env-file=.env --import tsx server/index.ts`. The server claims the configured port before opening the database.

## Academic workflows

- **Today** shows planned study, commitments and upcoming deadlines. Report what you accomplished and your actual study time from a session, or use **Daily check-in** to report several sessions together. **Progress** shows study reports, weekly budget and recorded grades.
- **Calendar** has Day, Week, Month and Agenda views. Select an event for details, click a free time to start an event, or use **Add to calendar** for work shifts and time off. Drag a planned study session to a new time or use **Move session**. Resize a timed personal event with its lower handle or edit its end time. Review changes before applying them.
- **Courses** lists each course’s assessments, timetable, documents, contacts and study target. Record grades from the assessment. Choose **Add course** for manual entry or **Import syllabus** to review a PDF, DOCX or UTF-8 text file up to 10 MB. **Import options** includes manual review for scanned PDFs. The library keeps originals, reviewed notes and exact-phrase search for readable sources.
- **Settings** contains availability, the weekly study budget, daily limits, finish time, days and evenings off, breaks and optional use of gaps between classes. The Balanced budget starts at 12 hours per week with a 150-minute daily limit. Course targets guide the use of that time. Estimated assessment study time is editable on the assessment.
- **Quick actions** opens from the top bar or Ctrl+K / Cmd+K. Use it to review remaining study, preview schedule changes, postpone study and try what-if scenarios. Review, apply, discard or refresh a suggestion as needed. What-if previews leave academic records untouched.

## Data

The default database is `data/db.json`. Document blobs default to `uploads` beside the database. Keep one API writer per database. Use separate `DB_PATH` and `UPLOAD_DIR` values for every additional instance. An unused path creates the Fall demo, whose calendar starts on October 19, 2026 in America/Toronto. A new semester starts at its chosen start date.

Before an upgrade, stop the API and copy the database and uploads together. Pass 5 adds study preferences to existing terms, preserving their records, course targets and saved schedule. Today offers a reviewed transition for older plans. The upgrade replaces only the exact, untouched old demo fixture. To roll back, stop the API, restore the matching database and uploads copy, and restart the earlier application version.

## Verification

```sh
npm run build
npm test
node --import tsx tests/adaptation-smoke.ts
node --import tsx evaluation/evaluate-scheduling.ts
```

The tests and smoke use isolated fixtures. Optional corpus evaluation and its download requirements are documented in [evaluation/README.md](evaluation/README.md). Read the [scheduling evaluation](docs/PASS_5_SCHEDULING.md), [current contracts](CONTRACTS.md) and [roadmap](ROADMAP.md).
