# Motion · Adaptive Academic Planner

React + Vite + TypeScript with one Express API, lowdb persistence and TanStack Query. The adaptive academic engine, VoiceOS MCP integration and optional AI syllabus extraction share the same student context.

## Current synchronization handoff (November 28, 2026)

The latest main frontend and Developer B's `eb50ca2` engine/syllabus contributions are integrated. Read [INTEGRATION_HANDOFF.md](INTEGRATION_HANDOFF.md) for full Git ancestry, changes, test evidence, live verification limits and exact continuation steps. This section supersedes older 13-tool/OpenAI-only setup descriptions below.

There are now **15 MCP tools**. Syllabus upload defaults to **Prepare for VoiceOS**: local PDF parsing ? desktop Agent Mode interpretation ? staged review in the form ? Confirm & save course ? Generate & approve semester plan. No separate OpenAI key is required for this route; the existing optional OpenAI extraction service remains available. Parsed text is shared with VoiceOS when its agent reads the pending upload. Previews expire after 30 minutes or API restart. Scanned PDFs require OCR and are rejected with a useful error.

Windows launch/restart from this repository: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-local.ps1`. Open http://127.0.0.1:5173. In **VoiceOS ? Apps ? Custom ? Create**, paste `http://127.0.0.1:3002/mcp` and Generate; expect 15 tools. Use desktop Agent Mode, not the web microphone. Opening the MCP URL in a browser can return ?Initialize a new MCP session first?; that is not a VoiceOS connection test.

Build and all 25 tests passed. Actual new spoken VoiceOS commands and live syllabus interpretation remain **unverified** at this handoff; protocol tests do not establish live Agent Mode functionality. Browser/desktop visual checking was blocked by the computer-use access barrier. See the handoff for the human demonstration sequence.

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

1. Open the Weekly calendar and check the selected semester and simulated planning date.
2. Connect Motion Planner in VoiceOS using the setup below. Ask what to study today or what deadlines are coming up.
3. Report a grade, missed session, actual study minutes, confidence or changed availability.
4. Review the resulting major proposal inline in Upcoming, or say "Approve those changes". The calendar refreshes through shared context polling.
5. Ask for an evening check-in to review unreported sessions. Existing completed sessions and logs are retained.

The seeded planning date is October 19, 2026. Relative voice dates use that date. The API binds to localhost; development reset/advance routes are disabled in production.

## Repository and ownership

```text
shared/                         Types and service contracts (freeze after handoff)
server/core/                    Store, seed, validation and service wiring
server/features/academic/       Developer B: adaptive scheduling engine
server/features/accountability/ Developer C: check-in, briefing and VoiceOS
src/features/academic-ui/       Developer A: pages, dashboard and styles
src/features/voice/             Developer C: reusable voice panel
src/api.ts                      Typed HTTP client
server/index.ts                 HTTP transport and development clock
tests/                          Small service integration checks
data/db.json                    Generated local data, ignored by Git
```

See [CONTRACTS.md](CONTRACTS.md) for exact inputs and behavior, [TASKS.md](TASKS.md) for independent assignments, and [AGENTS.md](AGENTS.md) for working rules.

## Limits

PDF text extraction is real; optional OpenAI interpretation requires a server-side key and review before saving. Manual academic entry and calendar/voice operation need no OpenAI key. JSON persistence supports one API writer and a demo student per semester. Each clone has its own database. VoiceOS requires the desktop app and an active account; browser speech is a limited fallback.

## Semester workspaces and editing

The sidebar now has a unified **Planner** with Day, Week, Month and Semester views, plus **Courses** and **Semester settings**. Use the header selector to switch terms or **+ Semester** to create Fall/Winter/Summer workspaces. New terms start empty; add a course and assignment manually. Existing databases migrate into Fall 2026 without resetting courses, logs or sessions.

**Onboarding** saves profile preferences and weekday availability. **Syllabus** now stores course documents locally with rename/replace/remove actions and download links. AI extraction is available separately through Import syllabus, with review before saving. Uploads are limited to 10 MB; metadata is stored in the database and bytes in ignored `data/uploads` (override with `UPLOAD_DIR`). Removing a document removes its listing; old bytes are retained locally to keep replacement writes safe. No automatic cleanup is included.

Forms retain drafts during polling and failed saves. Leaving a dirty form offers Save / Discard / Stay. The Dashboard shows live Eastern time (EST/EDT), separately from the simulated planning date. Reduced-motion preferences disable decorative animations. Course filters remain optional and are not included.

## Calendar-focused Developer A interface

The current UI opens existing populated semesters directly in a Weekly calendar. Daily/Weekly/Monthly controls, date arrows and Today share one workspace. Upcoming assignments, exams and study sessions appear to the right; narrower screens stack the task panel below the horizontally scrollable calendar.

The sidebar and separate dashboard/check-in/progress/approvals/semester pages have been removed from navigation. Courses, academic preferences and course documents open as compact workspace drawers. Pending major suggestions can still be reviewed inline in Upcoming. All existing backend services and stored data remain available to Developers B and C.

Empty semesters open initial setup: upload syllabuses (creating manually editable course defaults), review courses/assignments and goals/availability, then Create planner. The UI invokes the existing generation and application services. The real engine generates the schedule; syllabus extraction is optional and requires review; manual course/assessment entry also works. Completion is a per-semester browser UI flag. Existing sessions always open the workspace directly. Additional syllabuses can be imported later from the top bar.

The floating bottom-center microphone opens the browser speech panel. VoiceOS desktop Agent Mode connects through the local MCP server described below.

## Hourly calendar and speech presentation

Weekly view has a 24-hour grid (64 px per hour) with timed sessions and commitments positioned in the student's timezone, including clipped overnight blocks and side-by-side overlaps. Flexible allocations and date-only deadlines appear in a separate row above the hourly grid.

The floating microphone expands upward into a waveform panel and a transcript region slides from the top. Choose Start listening to request microphone access. Where browser SpeechRecognition is available, interim/final words appear live; Web Audio amplitude drives waveform height. Browser transcription may use the browser vendor's speech service. Unsupported/denied/error states retain a typed report fallback. Stop or close releases the microphone and audio resources. Send interprets supported demo phrases through the shared tool handlers and writes structured updates. VoiceOS desktop provides the broader natural-language experience through MCP.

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

## Integrated real engine and voice commands

The current integration combines scheduling engine commit 9453741 with VoiceOS implementation 54472af. Start `npm run dev`; run `npm run voice:mcp:http` in a second terminal for the localhost MCP URL `http://127.0.0.1:3002/mcp`, or `npm run --silent voice:mcp` for stdio. `npm run voice:verify` verifies the actual stdio protocol against the running API. `npm test` also launches an isolated API and exercises both real MCP transports.

The installed Windows VoiceOS build was connected through **Apps → Custom → Create → paste the MCP URL → Generate**, then renamed Motion Planner via Edit. Its live log reported **Connected — discovered 13 tools**. The URL and acting tools remain local; VoiceOS's normal confirmation toggle stays enabled. No LLM API key or public tunnel is required. VoiceOS desktop Agent Mode uses the user's existing account. Keep both the Motion API and optional MCP URL process running. Older folder-install builds can use `server/features/accountability/voiceos/voiceos.integration.json`.

Working structured commands include morning briefing, upcoming assignments, missed/shortened study, grades, subject confidence, weekday availability, commitments, replan and explicit approval. A new evening_check_in tool reads today's unreported sessions before asking about them, then saves only reported results. update_confidence records a check-in without inventing study history. Both reuse submitCheckIn's returned proposal and never issue a redundant preview. Academic edits/check-ins apply minor/no-change proposals atomically; adapters settle explicit previews after the HTTP call commits. Major changes wait for explicit approval.

The browser microphone retains a limited deterministic fallback for the common demo phrases. It calls the same MCP tool handlers through `/api/voice/command` and performs structured data updates, rather than storing arbitrary transcripts as check-ins. VoiceOS Agent Mode remains the primary natural-language agent; unsupported browser phrasing asks for clarification. Ambiguous course/session references are not guessed. Relative dates use the simulated planning date.
