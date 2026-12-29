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

Use the semester switcher to create a term with published McMaster, Waterloo or York undergraduate dates, or enter your own dates. Setup opens at syllabus upload when you already entered dates. To import a Mosaic timetable, use **Timetable** in setup or **Import timetable** in Courses so confirmed classes reach the academic calendar.

For LMS imports on Windows, run `npm run build` and `npm run build:desktop`, then open the printed **Motion.exe** path. Keep the generated executable and its sibling runtime files together. It opens the local workspace and can launch its Node.js server from this checkout. Course records created twice by older imports can be reviewed under **Courses → Review duplicate courses**.

Set `PORT`, `DB_PATH` and `UPLOAD_DIR` through the shell. To load an environment file, use `node --env-file=.env --import tsx server/index.ts`. The server claims the configured port before opening the database.

Screenshot, photo and scanned PDF interpretation uses local Tesseract OCR 5 with its English language data. Install it on the machine running Motion and make `tesseract` available on PATH. To use an executable outside PATH, set `MOTION_TESSERACT` to its full path before starting Motion. `tesseract --list-langs` should include `eng`. ICS, readable PDF listings and manual entry work independently of OCR.

## Academic workflows

- **Today** opens by default for a populated semester, with today's schedule beside a dedicated two-week deadline pane. Open semester workload for the full view. On an assessment or study block, use **Update progress** to share an outcome and optionally enter actual time. **Progress** shows reported work and recorded grades.
- **Calendar** has Day, Week, Month and Agenda views. Drag over free time, tap a slot, or choose **Add event** to name a draft, reuse a recent title, or choose a study task. Use **Repeat or change event type** for the full editor. A dotted two-week study sketch is available before you choose regular study hours. Confirm suggestions individually to reserve time. When syllabi corroborate a reading week, review the affected classes in Calendar and confirm the break once.
- **Courses** lists each course’s assessments, timetable, documents, contacts and study target. Record grades, set assessment scope or remaining effort, and report independent work from an assessment. Choose **Add manually** to create a course or **Import syllabi** to add one or more PDF, DOCX or UTF-8 text files up to 10 MB each. **Review required details** opens one question at a time beside the linked source. Edit the full draft through the detailed editor, or leave uncertain dates and weights open. Unfinished imports resume in the same browser and semester. An image-only PDF offers manual entry with the original file available. The library keeps originals, reviewed policies, weekly topics and readings, and exact-phrase search for readable sources. A syllabus can be saved without office or class times. Enter missing class times later from the course timetable.
  For a missing or tentative deadline, choose a supported date beside its syllabus excerpt, enter the date yourself, or choose **I don’t have a date yet**. **Review dates together** lists deadlines whose year can come from the semester before you apply them. In semester setup, open the course summary and choose **Add a missing assignment or test** to add an item directly to date review.
- **Import timetable** is available during semester setup and in Courses. Paste a screenshot with Ctrl+V or Cmd+V, drop files, choose photos, or select PNG, JPEG, WebP, PDF or ICS files (up to 8 MB each). Review the weekly calendar, confirm the semester pattern, and save. Saved course codes are reused. The source week stays separate from the semester dates. Review or skip uncertain meetings and enter missing ones in the same screen.
- **Study hours** are offered on the last step of semester setup. Pick weekdays or individual days, choose a time range, and finish. You can skip this step. Quick Actions and Settings let you change the hours or turn off dotted suggestions. More study settings include daily limits, protected time, gaps between classes, and preparation lead times.
- **Quick Actions** opens from the top bar or Ctrl+K / Cmd+K. Search by action or assessment title. Use it to add events or work shifts, change study hours, log progress, record a grade, and open planning tools.
- **Timelapse** is available under **Preview future days** in Quick Actions and in the developer clock settings. Play at a day per minute, pause, or step by a day to see which grade follow-ups would appear. Playback leaves the workspace clock and records untouched.

## Integrations

- **Calendars and schedules.** In **Connections → Calendar and mail**, review an .ics file or use **Review link once** for an HTTPS or `webcal` feed. **Subscribe** periodically checks a feed for updates. The review groups new, changed, and previously saved events. Choose display only or explicitly protect selected events as busy time. Use **Import class schedule** or the timetable step in New Semester to review meetings as classes. During semester setup, select published school dates and choose **Add these dates to my calendar** to display them.
- **Learning platforms.** In **Motion.exe → Connections**, search for your school. If it is missing, choose **Use my school’s sign-in link**, select the platform, and paste its HTTPS sign-in address. Sign in in the school window, open your course list, and return to Motion to find and review courses. Current-term courses appear first. Material links and Brightspace grades are optional.
- **School updates.** For eligible Brightspace and Canvas accounts, enable **Check for updates while Motion is open** under **Import options**. Connections shows the latest successful check, items to review, and sign-in issues. Use **Sign in again** with your original school account and **Sync now** to resume. Direct Outlook access can require school administrator approval. Use a calendar file, an allowed feed, or the manual class email form in the meantime.
- **Study plan.** Open **Calendar → Preview plan** for a comparison of the next two weeks. **Take a day off** shows where suggested study can move and what will still need time. Confirm to protect that date from automatic suggestions.
- **Google and Microsoft accounts.** Register a Google **Desktop app** OAuth client with Calendar and Gmail APIs enabled, or a Microsoft Entra **Mobile and desktop applications** public client for the account types you intend to support. Register `http://localhost:3001/api/integrations/oauth/callback` with Microsoft for the default port. Configure the optional client settings in [.env.example](.env.example) and launch with the environment-file command above. Google receives the `127.0.0.1` desktop loopback callback. Some school tenants require admin approval. Gmail recipient distribution can require restricted-scope verification. [Google desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app), [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes), [Microsoft desktop registration](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-registration).
- **Class email and course updates.** Select current course codes or class senders for Gmail or Outlook Mail. Review matching messages or use **Save a selected class email** to preserve a subject, excerpt, and original link. Today leads with recent announcements and assignment changes. **Connections → Updates** shows more history and links to the originals.

School imports leave files in the LMS and can include links on request. Windows keeps connected provider credentials and private feed URLs in its current-user protected vault beside the database. Other platforms keep the connections in memory for the current server session. Back up academic records independently of the credential vault.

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

## Syllabus Training Lab

Set `MOTION_SYLLABUS_ASSESSMENT_DETAILS=1` on an isolated Motion server to preview cross-section assessment evidence, tagged PDF structure and tutorial-relative deadlines. The default importer remains available with the flag off. [Import contract](CONTRACTS.md)

`training-lab/` is a local tool for improving syllabus interpretation. It opens in **Human Workspace**, where **Quick Work** serves a prepared source-linked review job. Decisions save as you go. Choose **Developer Workspace** for corpus management, semantic review, datasets, evaluation and models. The Lab uses its canonical store under `data/training-lab-2026/`, which stays out of Git. [Human pilot and training workflow](docs/PASS_15C_HUMAN_WORKSPACE.md)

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
