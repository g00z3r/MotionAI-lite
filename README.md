# MotionAI-lite

A local academic planner with deterministic scheduling, study recovery and syllabus review. Core workflows run offline after installation.

## Run locally

Use Node.js 22.12 or newer.

On Windows, double-click [start.bat](start.bat) to launch the built site in your default browser. Install [Node.js LTS](https://nodejs.org/en/download) yourself if it is missing. For a fresh checkout, also run `npm ci` and `npm run build` once during setup.

Keep the launcher window open while using the site. Press Ctrl+C in that window to stop the server. Double-clicking again opens the MotionAI-lite instance already listening on the configured port. If another app occupies the port, the launcher leaves it running and keeps the error visible. The launcher can find Node on PATH or through fnm, and accepts a full path to `node.exe` in `MOTION_NODE`.

To run from a terminal:

```sh
npm ci
npm run build
npm start
```

Open [MotionAI-lite](http://127.0.0.1:3001). Both `npm start` and `npm run dev` serve the frontend and API together on port 3001 by default. Use one mode at a time. In development, Vite updates frontend modules and you can restart the command after server changes. Stop it with Ctrl+C before relaunching. If upgrading from the split launcher, close its old API and Vite processes and reopen the app on port 3001.

Set `PORT`, `DB_PATH` and `UPLOAD_DIR` through the shell. To load an environment file, use `node --env-file=.env --import tsx server/index.ts`. The server claims the configured port before opening the database.

Screenshot, photo and scanned PDF interpretation uses local Tesseract OCR 5 with its English language data. Install it on the machine running Motion and make `tesseract` available on PATH. To use an executable outside PATH, set `MOTION_TESSERACT` to its full path before starting Motion. `tesseract --list-langs` should include `eng`. ICS, readable PDF listings and manual entry work independently of OCR.

## Academic workflows

- **Today** shows the semester workload outlook, appointments, recommendations for the day and upcoming deadlines. Report what you accomplished and your actual study time from a session, report independent study directly on an assessment without a reserved block, or use **Daily check-in** to report several sessions together. **Progress** shows study reports, weekly budget and recorded grades.
- **Calendar** has Day, Week, Month and Agenda views. Day and Week fit around the visible schedule and offer a 24-hour timeline. Open the daily plan total to see recommendations or reserve time. Select an event for details, click a free time to start an event, or use **Add to calendar** for work shifts and time off. Drag a planned study session to a new time or use **Move session**. Resize a timed personal event with its lower handle or edit its end time. Review changes before applying them.
- **Courses** lists each course’s assessments, timetable, documents, contacts and study target. Record grades, set assessment scope or remaining effort, and report independent work from an assessment. Choose **Add manually** to create a course or **Import syllabi** to add one or more PDF, DOCX or UTF-8 text files up to 10 MB each. **Review required details** opens one question at a time beside the linked source. Edit the full draft through the detailed editor, or leave uncertain dates and weights open. Unfinished imports resume in the same browser and semester. An image-only PDF offers manual entry with the original file available. The library keeps originals, reviewed policies, weekly topics and readings, and exact-phrase search for readable sources. A syllabus can be saved without office or class times. Enter missing class times later from the course timetable.
  Choose a supported date or weight beside its syllabus excerpt, or use **Enter another value**. Under optional details, **Review dates together** lists deadlines whose year can come from the semester before you apply them. Open **Preview assessments** to edit an imported assessment directly, including details that were filled in confidently.
- **Import timetable** is available during semester setup and in Courses. Paste a screenshot with Ctrl+V or Cmd+V, drop files, choose photos, or select PNG, JPEG, WebP, PDF or ICS files (up to 8 MB each). Review the weekly calendar, confirm the semester pattern, and save. Saved course codes are reused. The source week stays separate from the semester dates. Review or skip uncertain meetings and enter missing ones in the same screen.
- **Settings** contains availability, the weekly study budget, daily limits, finish time, days and evenings off, breaks and optional use of gaps between classes. Choose flexible days, timed calendar suggestions or planning on request. The Balanced limit is 12 hours per week with a 150-minute daily limit. Preparation lead times live under Preparation and optional review. Edit the estimate or preparation lead time for an individual weighted assessment from Courses.
- **Quick actions** opens from the top bar or Ctrl+K / Cmd+K. Use it to review remaining study, preview schedule changes, postpone study and try what-if scenarios. Review, apply, discard or refresh a suggestion as needed. What-if previews leave academic records untouched.

## Data

The default database is `data/db.json`. Document blobs default to `uploads` beside the database. Keep one API writer per database. Use separate `DB_PATH` and `UPLOAD_DIR` values for every additional instance. An unused path creates the Fall demo, whose calendar starts on October 19, 2026 in America/Toronto. A new semester starts at its chosen start date.

Before an upgrade, stop the API and copy the database and uploads together. Pass 5 adds study preferences to existing terms, preserving their records, course targets and saved schedule. Pass 7 keeps the existing plan for older terms. Choose a new planning style in Settings when ready. The upgrade replaces only the exact, untouched old demo fixture. To roll back, stop the API, restore the matching database and uploads copy, and restart the earlier application version.

### Fall 2026 semester demo

The standalone semester demo starts on September 1 in America/Toronto. It includes five courses, a recurring timetable, weighted assessments and a full semester of study generated by the current engine. Run the generator once from the repository root. It requires a new directory. Pass another directory under `data` to generate a second copy.

```powershell
node --import tsx scripts/generate-fall-2026-demo.ts
$env:DB_PATH = 'data/fall-2026-demo/db.json'
$env:UPLOAD_DIR = 'data/fall-2026-demo/uploads'
$env:PORT = '3002'
npm start
```

Open [Fall 2026 Demo](http://127.0.0.1:3002). To reopen the saved demo, reuse the same environment settings and start command.

## Syllabus Training Lab (developer tool)

`training-lab/` is a local development tool for improving syllabus interpretation. In **Progress**, inspect the canonical store, corpus coverage, annotation history, dataset growth, champion performance, gate rejections and experiment logs. In **Review → Semantics**, inspect and correct source-backed assessments, teaching activities, grading rules, relationships and completeness findings. Build datasets from verified reviews and train local models through the GUI or CLI. The Lab uses its canonical store under `data/training-lab-2026/`, which stays out of Git.

- Run `npm run lab:start` or open the launcher in `training-lab/`.
- Run `npm run lab -- help` for the CLI and `npm run lab -- train-all` to build a dataset and run each eligible training task.
- Run `npm run lab:collect` to preview permitted sources. Add `-- --run` to collect them.

See the [deployment-first training protocol](TRAINING_PROTOCOL.md), [Training Lab guide](docs/TRAINING_LAB_GUIDE.md) and [academic semantic review protocol](docs/ACADEMIC_SEMANTIC_REVIEW.md). **Train** starts the benchmark, source review and release cycle from the last saved checkpoint.

The [deployment-first session report](docs/SYLLABUS_DEPLOYMENT_FIRST.md) gives the release comparison and staging flags. Check the [Ontario source registry](docs/ONTARIO_SYLLABUS_SOURCES.md) for collection and reuse permission before adding a source or running an existing acquisition plan.

## Verification

```sh
npm run build
npm test
node --import tsx tests/adaptation-smoke.ts
node --import tsx evaluation/evaluate-scheduling.ts
node --import tsx evaluation/evaluate-workload.ts
node --import tsx evaluation/evaluate-learning.ts
```

The tests and smoke use isolated fixtures. The scheduling, workload and learning-guidance evaluators share the realistic Fall 2026 fixture in `evaluation/fall2026-fixture.ts`. Optional corpus evaluation and its download requirements are documented in [evaluation/README.md](evaluation/README.md). Read the [scheduling evaluation](docs/PASS_5_SCHEDULING.md), [workload evaluation](docs/PASS_8_WORKLOAD.md), [current contracts](CONTRACTS.md) and [roadmap](ROADMAP.md).
