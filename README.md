# Motion · Adaptive Academic Planner

A local hackathon foundation for three independent developers. React + Vite + TypeScript, one Express API, lowdb JSON persistence, and TanStack Query. The adaptive scheduling engine and VoiceOS MCP integration are connected; syllabus extraction still uses fixture data.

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

PDF upload validates a PDF-shaped payload and returns labeled fixture data without real extraction. JSON persistence supports one API writer and a demo student per semester. Each clone has its own database. VoiceOS requires the desktop app and an active account; browser speech is a limited fallback.

## Semester workspaces and editing

The sidebar now has a unified **Planner** with Day, Week, Month and Semester views, plus **Courses** and **Semester settings**. Use the header selector to switch terms or **+ Semester** to create Fall/Winter/Summer workspaces. New terms start empty; add a course and assignment manually. Existing databases migrate into Fall 2026 without resetting courses, logs or sessions.

**Onboarding** saves profile preferences and weekday availability. **Syllabus** now stores course documents locally with rename/replace/remove actions and download links. It does not claim AI extraction. Uploads are limited to 10 MB; metadata is stored in the database and bytes in ignored `data/uploads` (override with `UPLOAD_DIR`). Removing a document removes its listing; old bytes are retained locally to keep replacement writes safe. No automatic cleanup is included.

Forms retain drafts during polling and failed saves. Leaving a dirty form offers Save / Discard / Stay. The Dashboard shows live Eastern time (EST/EDT), separately from the simulated planning date. Reduced-motion preferences disable decorative animations. Course filters remain optional and are not included.

## Calendar-focused Developer A interface

The current UI opens existing populated semesters directly in a Weekly calendar. Daily/Weekly/Monthly controls, date arrows and Today share one workspace. Upcoming assignments, exams and study sessions appear to the right; narrower screens stack the task panel below the horizontally scrollable calendar.

The sidebar and separate dashboard/check-in/progress/approvals/semester pages have been removed from navigation. Courses, academic preferences and course documents open as compact workspace drawers. Pending major suggestions can still be reviewed inline in Upcoming. All existing backend services and stored data remain available to Developers B and C.

Empty semesters open initial setup: upload syllabuses (creating manually editable course defaults), review courses/assignments and goals/availability, then Create planner. The UI invokes the existing generation and application services. The real engine generates the schedule; syllabus extraction still requires reviewing fixture/manual course details. Completion is a per-semester browser UI flag. Existing sessions always open the workspace directly. Additional syllabuses can be imported later from the top bar.

The floating bottom-center microphone opens the browser speech panel. VoiceOS desktop Agent Mode connects through the local MCP server described below.

## Hourly calendar and speech presentation

Weekly view has a 24-hour grid (64 px per hour) with timed sessions and commitments positioned in the student's timezone, including clipped overnight blocks and side-by-side overlaps. Flexible allocations and date-only deadlines appear in a separate row above the hourly grid.

The floating microphone expands upward into a waveform panel and a transcript region slides from the top. Choose Start listening to request microphone access. Where browser SpeechRecognition is available, interim/final words appear live; Web Audio amplitude drives waveform height. Browser transcription may use the browser vendor's speech service. Unsupported/denied/error states retain a typed report fallback. Stop or close releases the microphone and audio resources. Send interprets supported demo phrases through the shared tool handlers and writes structured updates. VoiceOS desktop provides the broader natural-language experience through MCP.

Browser API references: https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition and https://developer.mozilla.org/en-US/docs/Web/API/AnalyserNode/getByteTimeDomainData

## Integrated real engine and voice commands

The current integration combines scheduling engine commit 9453741 with VoiceOS implementation 54472af. Start `npm run dev`; run `npm run voice:mcp:http` in a second terminal for the localhost MCP URL `http://127.0.0.1:3002/mcp`, or `npm run --silent voice:mcp` for stdio. `npm run voice:verify` verifies the actual stdio protocol against the running API. `npm test` also launches an isolated API and exercises both real MCP transports.

The installed Windows VoiceOS build was connected through **Apps → Custom → Create → paste the MCP URL → Generate**, then renamed Motion Planner via Edit. Its live log reported **Connected — discovered 13 tools**. The URL and acting tools remain local; VoiceOS's normal confirmation toggle stays enabled. No LLM API key or public tunnel is required. VoiceOS desktop Agent Mode uses the user's existing account. Keep both the Motion API and optional MCP URL process running. Older folder-install builds can use `server/features/accountability/voiceos/voiceos.integration.json`.

Working structured commands include morning briefing, upcoming assignments, missed/shortened study, grades, subject confidence, weekday availability, commitments, replan and explicit approval. A new evening_check_in tool reads today's unreported sessions before asking about them, then saves only reported results. update_confidence records a check-in without inventing study history. Both reuse submitCheckIn's returned proposal and never issue a redundant preview. Minor application occurs only after the preview/check-in HTTP call has committed; major changes wait for explicit approval.

The browser microphone retains a limited deterministic fallback for the common demo phrases. It calls the same MCP tool handlers through `/api/voice/command` and performs structured data updates, rather than storing arbitrary transcripts as check-ins. VoiceOS Agent Mode remains the primary natural-language agent; unsupported browser phrasing asks for clarification. Ambiguous course/session references are not guessed. Relative dates use the simulated planning date.
