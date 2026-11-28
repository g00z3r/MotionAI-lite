# Motion · Adaptive Academic Planner

A local hackathon foundation for three independent developers. React + Vite + TypeScript, one Express API, lowdb JSON persistence, and TanStack Query. Academic scheduling and syllabus extraction are implemented; voice integration is owned by Developer C.

## Run locally

Install Node.js 22.12+ (supported Node 22 releases), then run from the repository root:

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:5173. The API listens at http://127.0.0.1:3001. No credentials, database installation, or environment file is required. Stop both processes with Ctrl+C.

```sh
npm run build
npm test
# Serve the built frontend and API together on port 3001:
npm start
```

The build includes TypeScript checks. `npm start` requires an existing `dist` from `npm run build`. Development uses Vite's API proxy; keep the default API port 3001 unless you also update vite.config.ts. Optional server overrides: `PORT`, `DB_PATH`. `.env.example` documents these; Node does not load `.env` automatically. Use shell environment variables or `node --env-file=.env --import tsx server/index.ts` for a custom start.

## Try the integration path

1. Dashboard shows Alex Morgan, four courses, study history and today's sessions.
2. Open **Check-in**, set confidence and submit. The demo marks one planned session missed and creates a major proposal.
3. Open **Approvals**. Review the proposed date change, then choose **Approve & apply**.
4. The plan updates; **Progress** keeps completed sessions and logs. Reload or restart the server to verify persistence.
5. Open **Voice** and simulate a voice check-in. It invokes the same application services and refreshes the dashboard. This is not a live VoiceOS connection.

The seeded demo date is October 19, 2026. The development footer advances the date or resets all demo data. These routes are disabled when `NODE_ENV=production`; the built frontend hides the footer. The server binds to localhost.

## Repository and ownership

```text
shared/                         Types and service contracts (freeze after handoff)
server/core/                    Store, seed, validation and service wiring
server/features/academic/       Developer B: academic engine mocks
server/features/accountability/ Developer C: check-in and briefing mocks
src/features/academic-ui/       Developer A: pages, dashboard and styles
src/features/voice/             Developer C: mock voice adapter panel
src/api.ts                      Typed HTTP client
server/index.ts                 HTTP transport and development clock
tests/                          Small service integration checks
data/db.json                    Generated local data, ignored by Git
```

See [CONTRACTS.md](CONTRACTS.md) for exact inputs and behavior, [TASKS.md](TASKS.md) for independent assignments, and [AGENTS.md](AGENTS.md) for working rules.

## Limits

Navigation and planning lists are placeholders. Semester generation and adaptation return a deterministic fixture proposal, not an optimized plan. PDF upload validates a PDF-shaped payload and returns labeled fixture data without extraction or import persistence. VoiceOS transport and credentials are still to be verified. Briefings and progress use simple deterministic calculations. JSON persistence supports one server process and a single demo student. Each clone has its own database. Google Fonts are optional; the interface falls back to system fonts offline.

## Semester workspaces and editing

The sidebar now has a unified **Planner** with Day, Week, Month and Semester views, plus **Courses** and **Semester settings**. Use the header selector to switch terms or **+ Semester** to create Fall/Winter/Summer workspaces. New terms start empty; add a course and assignment manually. Existing databases migrate into Fall 2026 without resetting courses, logs or sessions.

**Onboarding** saves profile preferences and weekday availability. **Syllabus** now stores course documents locally with rename/replace/remove actions and download links. It does not claim AI extraction. Uploads are limited to 10 MB; metadata is stored in the database and bytes in ignored `data/uploads` (override with `UPLOAD_DIR`). Removing a document removes its listing; old bytes are retained locally to keep replacement writes safe. No automatic cleanup is included.

Forms retain drafts during polling and failed saves. Leaving a dirty form offers Save / Discard / Stay. The Dashboard shows live Eastern time (EST/EDT), separately from the simulated planning date. Reduced-motion preferences disable decorative animations. Course filters remain optional and are not included.

## Calendar-focused Developer A interface

The current UI opens existing populated semesters directly in a Weekly calendar. Daily/Weekly/Monthly controls, date arrows and Today share one workspace. Upcoming assignments, exams and study sessions appear to the right; narrower screens stack the task panel below the horizontally scrollable calendar.

The sidebar and separate dashboard/check-in/progress/approvals/semester pages have been removed from navigation. Courses, academic preferences and course documents open as compact workspace drawers. Pending major suggestions can still be reviewed inline in Upcoming. All existing backend services and stored data remain available to Developers B and C.

Empty semesters open initial setup: upload syllabuses (creating manually editable course defaults), review courses/assignments and goals/availability, then Create planner (mock). The UI invokes the existing generation and application services. It does not claim real extraction or generation; an empty fixture may produce an empty calendar. Completion is a per-semester browser UI flag. Existing sessions always open the workspace directly. Additional syllabuses can be imported later from the top bar.

The floating bottom-center microphone opens the existing VoicePanel with the same typed service boundary. It remains a simulation until Developer C connects VoiceOS. No speech SDK or API has been invented.

## Hourly calendar and speech presentation

Weekly view has a 24-hour grid (64 px per hour) with timed sessions and commitments positioned in the student's timezone, including clipped overnight blocks and side-by-side overlaps. Flexible allocations and date-only deadlines appear in a separate row above the hourly grid.

The floating microphone expands upward into a waveform panel and a transcript region slides from the top. Choose Start listening to request microphone access. Where browser SpeechRecognition is available, interim/final words appear live; Web Audio amplitude drives waveform height. Browser transcription may use the browser vendor's speech service. Unsupported/denied/error states retain a typed report fallback. Stop or close releases the microphone and audio resources. Transcript text is not automatically interpreted as an engine command; Submit report calls the existing shared submitCheckIn service. Developer C can replace the browser speech adapter with the verified VoiceOS transport. This UI does not claim a live VoiceOS connection.

Browser API references: https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition and https://developer.mozilla.org/en-US/docs/Web/API/AnalyserNode/getByteTimeDomainData

## AI syllabus import (Developer B)

Run `npm ci` after pulling. Set `OPENAI_API_KEY` in the **API process environment** before `npm run dev` (PowerShell: `$env:OPENAI_API_KEY='your-key'`). Optional `OPENAI_SYLLABUS_MODEL` defaults to `gpt-4o-mini`. The existing dev command does not automatically load `.env`; alternatively start the API with `node --env-file=.env --import tsx server/index.ts` and run Vite separately. Never prefix this key with `VITE_`.

Open **Import syllabus**, choose a text-based university PDF, and select **Extract with AI**. Server-side `pdf-parse` extracts text; OpenAI returns strict structured JSON validated again with Zod. Extracted text is sent to OpenAI; the PDF is stored locally only after confirmation. Missing provider configuration, failed calls, invalid PDFs and scanned PDFs return actionable errors; there is no silent mock fallback.

Review the course and every assessment. Missing dates/weights stay blank; correct them or explicitly exclude the row. Dates outside the active semester must be resolved by selecting the appropriate semester, never silently shifted. **Confirm & save course** uses existing course, assessment and document services. Each new course receives the existing 240 min/week goal, target 85%, and difficulty/confidence 3/5. Set availability in Settings for a new semester, then **Generate & approve semester plan**. Later corrections use Courses & assignments and existing goal services. Confirmation saves sequentially; a partial failure preserves saved IDs for retry in the open review. Do not close the draft after a partial save without checking existing courses.

Verification: `npm run build`, `npm test`, and `node --import tsx tests/syllabus-smoke.ts <pdf-path>`. The smoke script expects the [University of Toronto CSC300 Winter 2025 syllabus](https://www.cs.toronto.edu/dcs/ugdocs/course-outlines/2025/Winter/CSC300H1S-Winter2025.pdf). It parses the real PDF, then uses a labeled provider stub by default; add `--live` with `OPENAI_API_KEY` for a real provider call. It uses an isolated temporary database, confirms a section date, stores the document, generates/applies sessions and verifies restart persistence. The sample requires a Winter 2025 semester; its final exam is TBA.

Provider implementation follows [OpenAI structured output documentation](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=chat); the PDF extraction API follows [pdf-parse documentation](https://www.npmjs.com/package/pdf-parse).

## Final adaptive academic behavior

The real deterministic engine supersedes earlier fixture descriptions. Profile/course/grade/goal/availability edits now save a schedule preview alongside the edit when a calendar exists. Refetch shared context and review the latest proposal; major changes require approval and intervening edits invalidate old proposals. New empty terms still need initial plan generation.

Partial/missed reports create catch-up; extra actual study offsets catch-up first and can reduce future allocations. Lower confidence/grades or higher goals reconsider demand; reduced goals remove work. Fixed commitments block time; a weekday without availability is a rest day. Shorter preferred sessions split future allocations. Valid existing allocations favor stability; study-period preference guides newly placed sessions. Completed history, logs and assessment deadlines remain protected.

Check-ins use the shared academic preview/apply path, including automatic minor/no-change application. Daily briefings now describe sessions, priorities, deadlines and catch-up. VoiceOS remains Developer C's integration; this pass adds no speech transport or AI provider. A must expose the reserved commitment/current-grade inputs and render updated context/proposals. See the final section of CONTRACTS.md and TASKS.md.

Run `npm run build`, `npm test`, and `node --import tsx tests/adaptation-smoke.ts`. The last command uses an isolated temporary database and covers partial/extra work, missed-day recovery, rest days, commitments, profile/grade/goals, no-change outcomes, approvals/history and persistence. It does not verify the integrated frontend or live voice transport.
