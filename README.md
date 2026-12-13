# MotionAI-lite

A local academic planner with deterministic scheduling, study recovery, syllabus review and a command centre. Core workflows run offline after installation.

## Run locally

Use Node.js 22.12 or newer.

```sh
npm ci
npm run build
npm start
```

Open [MotionAI-lite](http://127.0.0.1:3001). During development, `npm run dev` starts the API and Vite at [port 5173](http://127.0.0.1:5173). The optional Windows launcher is `scripts/start-local.ps1`. Set `PORT`, `DB_PATH` and `UPLOAD_DIR` through the shell. To load an environment file when launching the API directly, use `node --env-file=.env --import tsx server/index.ts`. Coordinating a non-default API port with Vite also requires changing the proxy in `vite.config.ts`.

## Academic workflows

- **Command centre.** Review today's briefing, log actual study minutes or missed sessions, complete an evening check-in, record grades and set course study targets. Past unreported sessions remain available in Log study. The workspace timer records elapsed time for display.
- **Study plan.** Preview a regenerated plan, catch up on reported shortfalls, postpone selected study, or move a session to an exact earlier or later slot. A what-if move does not write to the workspace. Review the full before/after list, approve or discard the proposal, or refresh it if records have changed.
- **Calendar.** Use **Add to calendar** to create a personal event, work shift, appointment or weekly commitment. Events can be timed or all day. Book time off separately to protect study time and optionally move one affected session earlier. Preview and confirm changes before the event and updated plan are saved together.
- **Courses and settings.** Choose **Add course** to import a syllabus or create a course manually. Manage contacts, assessment groups, flexible completions and class times in Courses. In Settings, copy availability from any day and add semester-wide teaching breaks. Confirmed classes, timed assessments and fixed events share the same study capacity.
- **Syllabus import.** Upload a PDF, DOCX or UTF-8 text file up to 10 MB. Review the course, assessments and class timetable with the source open beside them. Choose and confirm your class sections before importing. For scanned PDFs, select **Enter records manually from your source**. The library keeps originals, reviewed notes and exact-phrase search for readable sources. Legacy DOC and OCR are outside the importer.

## Data

The default database is `data/db.json`. Document blobs default to `uploads` beside the database. Keep one API writer per database. Use separate `DB_PATH` and `UPLOAD_DIR` values for every additional instance and back up the database and uploads together. The deterministic pivot uses the existing database format. On a fresh install, the Fall demo begins on October 19, 2026 in America/Toronto. A new semester starts at its chosen start date.

## Verification

```sh
npm run build
npm test
node --import tsx tests/adaptation-smoke.ts
```

The tests and smoke use isolated fixtures. Optional corpus evaluation and its download requirements are documented in [evaluation/README.md](evaluation/README.md). See [CONTRACTS.md](CONTRACTS.md) for current behavior and [ROADMAP.md](ROADMAP.md) for the next pass.
