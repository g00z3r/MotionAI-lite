# MotionAI

MotionAI is a student-first academic planner. Mr. Motion is its local assistant and academic coach. The app uses React/Vite/TypeScript, TanStack Query, Express, Zod and lowdb, with one deterministic adaptive scheduling engine.

Read [VISION.md](VISION.md) for product requirements, [AGENTS.md](AGENTS.md) for development rules, and [ROADMAP.md](ROADMAP.md) for progress. [CONTRACTS.md](CONTRACTS.md) describes implemented behavior. [Pass 1 results](docs/PASS1_RESULTS.md) document the reset; [Pass 2 results](docs/PASS2_RESULTS.md) cover the conversational architecture, capability matrix, evaluation, demonstration and remaining limits. [Pass 3 results](docs/PASS3_RESULTS.md) cover syllabus interpretation, academic activities, preservation, evaluation and the full demonstration.

## Run

Use Node 22.12+ (verified on 22.23.4):

```sh
npm ci
npm run dev
```

Open [the planner](http://127.0.0.1:5173). The API listens on localhost:3001. Planning, editing, supported assistant operations and text PDF review are available as soon as the app starts. Stop the app with Ctrl+C.

Run `npm run setup:ai` if you want open-ended conversation and optional model-assisted interpretation and PDF extraction. Setup can install Ollama via Windows WinGet, starts a loopback-only server when needed, downloads the configured model (default `qwen3.5:2b`), and verifies structured inference. Initial downloads require internet. On macOS/Linux install Ollama before running the same command. Once set up, `npm run dev` can start the local runtime. Set `MOTION_AI=off` to skip it. See [Pass 3.7 checkpoint](docs/PASS37_CHECKPOINT.md) for model and runtime evidence.

If inference fails, manual forms, deterministic syllabus review and supported assistant operations remain usable. Review and conversation report when they used model assistance.

```sh
npm run build
npm test
node --import tsx tests/adaptation-smoke.ts
npm start
```

`npm start` serves the built frontend and API at [localhost:3001](http://127.0.0.1:3001). The optional Windows helper `scripts/start-local.ps1` starts API and Vite, checks ports and records its processes for restart.

Optional settings include `PORT`, `DB_PATH`, `UPLOAD_DIR`, `NLP_MODEL_CACHE`, `MOTION_AI_MODEL`, `MOTION_AI_URL` and `MOTION_AI=off`. Use an HTTP loopback origin for local inference. `setup:ai` and `dev` load `.env` when present. Direct `npm start` uses shell variables or `node --env-file=.env --import tsx server/index.ts`. Vite proxies to the configured API port.

Set `MOTION_AI_TRACE=1` during local development to append assistant turn diagnostics to ignored `data/motion-ai-trace.jsonl`. `MOTION_AI_TRACE_PATH` can select a different local file. Traces can contain student text and document excerpts. Use isolated test data and keep traces local. The trace is off by default and disabled in production mode.

## Data and manual verification

The ordinary launch uses the real clock in the profile's timezone. A fresh profile in ignored `data/profile/db.json` starts with an empty planner and keeps documents in `data/profile/uploads`. Set `MOTION_PROFILE_TIMEZONE` to choose an IANA timezone when creating the profile. To reopen an older local profile, point `DB_PATH` and `UPLOAD_DIR` at its existing database and uploads. Keep one API writer per database. The previous October example database is preserved as `data/db.json` on the development PC, with a copy under `data/backups/pass38-original-demo`.

### McMaster Fall 2026 demo

On the prepared development PC, run `npm run dev:demo`. The demo starts September 1, 2026 at 9:00 a.m. in America/Toronto and loads five reviewed McMaster syllabuses. Classes begin September 8. The simulation toolbar can set the date and time, switch to the real profile, and resume the stored simulated time. The demo database, uploads, and clock settings live under ignored `data/fall-2026-demo`.

Stop the demo API before running `npm run setup:demo -- --reset`. The command backs up the existing demo database and clock, then recreates the profile from the local source PDFs and reviewed drafts under `data/fall-2026-sources`. The backup still references its original immutable uploads. Source downloads, an extraction command, and the course selection notes are in the [Pass 3.8 checkpoint](docs/PASS38_CHECKPOINT.md). On a fresh checkout the local PDFs and reviewed drafts need to be restored from that cache or reviewed again.

- Open the calendar and switch Daily/Weekly/Monthly views. Courses and Settings retain manual academic entry, preferences and availability. Semester creation/selection and document management remain available.
- Open Mr. Motion and type “What's my schedule tomorrow?” or “Give me my daily briefing.” Speech transcription enters the same pipeline where browser SpeechRecognition is available; browser support and vendor speech services vary. Typing always works.
- Try “I have work tomorrow from 2 pm to 6 pm.” A clear reversible commitment saves directly and appears in the shared calendar; say “undo” to reverse the recent edit. Review and approve the separate major schedule proposal.
- Try “I’m done studying for today” for a multi-turn check-in. Answer questions and approve a reviewed major change from the same chat. Completed and past sessions remain protected.
- Import a text PDF from Import syllabus or attach one to Mr. Motion with “Review this syllabus.” Review extracted course information, assessments, source evidence, classes and optional opportunities. Unknown dates/weights may remain blank as incomplete academic facts. Select tutorial sections and explicitly confirm protected classes. Review differences before updating an existing course. Generate or approve the separate schedule proposal. Image-only/scanned PDFs need OCR; OCR and DOCX import are not supported.

A confirmed import saves reviewed academic records and document metadata in one Store transaction. The PDF blob is immutable; a failed transaction removes its new blob. Identical source bytes reuse the saved import even after restart. Revised sources compare normalized assessment titles and retain grades/history; changed confirmed facts require explicit replacement approval. Ambiguous matches still require manual review. Re-extract/refresh a stale review rather than silently applying it.

Courses includes academic activities, undated grading facts and the next two weeks of optional help. Add or edit recurring classes, choose one occurrence / future occurrences / the remaining series, or cancel the selected occurrences. Past occurrences remain preserved. Office hours do not block availability; “Attend this session” checks real availability and fixed conflicts and may propose a major study adjustment. The calendar has an Optional opportunities visibility control. No extra preparation workload is created automatically.

Domain records and bounded dialogue live on the server; transcript display, timers and character position remain presentation state in browser storage. Try “When can I meet my calculus professor?”, “Yeah, I’ll go”, “What classes do I have on Mondays?”, or “Which assignments are worth the most?” During import, try “The first midterm is actually October 22, 2026” or “I’m in tutorial section three.” The structured review remains the efficient route for bulk corrections.

## Syllabus evaluation

```sh
node evaluation/download-syllabi.mjs
npm run probe:syllabus
npm run eval:syllabus
```

The downloader retrieves the McMaster/UBC public fixtures into ignored `data/syllabus-corpus` and checks recorded hashes. It reports unavailable/changed sources, preserves existing bytes and continues the others; a failed source still produces a nonzero exit code. HTML verification pages are rejected. No PDFs/full extracted documents are committed. Pass 3.5 compares deterministic, plain-text AI, layout AI, focused AI and hybrid interpretation. Run `node --import tsx evaluation/pass35-syllabus.ts --compare`; `SYLLABUS_SOURCES` can select source IDs and `SYLLABUS_VARIANTS` can select comparison variants. PDF.js 5.4.296 remains the layout parser; page/row-aware local interpretation precedes evidence/date validation and editable review. No Python, Java or OCR worker is required. Scanned documents still need manual entry.

## Language evaluation

```sh
npm run eval:nlp
npm run eval:local
```

`npm run setup:nlp` downloads the optional non-generative MiniLM q8 fallback encoder once (about 23.7 MB) and verifies its asset hashes. The fallback loads verified local assets when needed. Without those assets, the assistant still uses lexical matching, date parsing and application dialogue. `/api/health.nlp` reports encoder status.

```sh
npm run eval:brain
```

This runs the historical Pass 2 baseline with local generative inference off by default, using isolated temporary databases. The original Pass 1 commands remain available. For current real local AI, run `node --import tsx evaluation/pass35-conversation.ts`, `node --import tsx evaluation/pass35-followups.ts`, and `node evaluation/pass35-runtime.mjs`. The [Pass 3.5 report](docs/PASS35_RESULTS.md) describes results, source coverage and scoring limits; earlier baseline evidence remains in [evaluation](evaluation/README.md) and the [Pass 2 report](docs/PASS2_RESULTS.md).

For a quick conversation demo, add two meetings, say “My meeting's cancelled,” select “the first one,” correct to “the other one,” cancel it and undo. Discuss an unsustainable course goal, compare weekends, and approve the concrete proposal. Try “What if I cancelled my meeting with Rob?” and verify no academic changes. See the report for the complete manual sequence.

Natural conversation now includes retained missing fields, record references, corrections, interruption/resumption, course-specific goal days, read-only simulation and recent conflict-aware undo. Broad conversational coverage remains bounded: difficult slang or complex narratives can need clarification. Syllabus interpretation is evidence-based and still requires review on difficult layouts. Advanced coaching (Pass 4), learned personal memory (Pass 5) and voice synthesis/character redesign (Pass 6) remain future work. Speech transcripts and typing share the same assistant pipeline.
