# MotionAI

MotionAI is a student-first academic planner. Mr. Motion is its local assistant and academic coach. The app uses React/Vite/TypeScript, TanStack Query, Express, Zod and lowdb, with one deterministic adaptive scheduling engine.

Read [VISION.md](VISION.md) for product requirements, [AGENTS.md](AGENTS.md) for development rules, and [ROADMAP.md](ROADMAP.md) for progress. [CONTRACTS.md](CONTRACTS.md) describes implemented behavior. [Pass 1 results](docs/PASS1_RESULTS.md) document the reset; [Pass 2 results](docs/PASS2_RESULTS.md) cover the conversational architecture, capability matrix, evaluation, demonstration and remaining limits.

## Run

Use Node 22.12+ (verified on 22.23.4):

```sh
npm ci
npm run setup:nlp
npm run dev
```

Open [the planner](http://127.0.0.1:5173). The API listens on localhost:3001. No AI credentials, account, paid inference, MCP server or voice integration is needed. Stop with Ctrl+C.

```sh
npm run build
npm test
node --import tsx tests/adaptation-smoke.ts
npm start
```

`npm start` serves the built frontend and API at [localhost:3001](http://127.0.0.1:3001). The optional Windows helper `scripts/start-local.ps1` starts API and Vite, checks ports and records its processes for restart.

Optional server settings are `PORT`, `DB_PATH`, `UPLOAD_DIR`, `NLP_MODEL_CACHE`. The encoder cache defaults to ignored `data/evaluation-models`. Node does not load `.env` automatically; use shell variables or `node --env-file=.env --import tsx server/index.ts`. Vite proxies to port 3001; update that proxy if changing the API port for development.

## Data and manual verification

Local records live in ignored `data/db.json`, documents in `data/uploads`. Run one API writer per database; use separate DB_PATH and UPLOAD_DIR for another process. Pass 2 adds optional conversation, goal-day and proposal-intent fields without resetting or migrating academic records. Back up database and uploads together; copied-data recovery instructions are in the Pass 2 report.

The seed uses October 19, 2026 in America/Toronto as the simulated planner date. Relative requests use that date, not the computer clock. New semesters start on their start date.

- Open the calendar and switch Daily/Weekly/Monthly views. Courses and Settings retain manual academic entry, preferences and availability. Semester creation/selection and document management remain available.
- Open Mr. Motion and type “What's my schedule tomorrow?” or “Give me my daily briefing.” Speech transcription enters the same pipeline where browser SpeechRecognition is available; browser support and vendor speech services vary. Typing always works.
- Try “I have work tomorrow from 2 pm to 6 pm.” A clear reversible commitment saves directly and appears in the shared calendar; say “undo” to reverse the recent edit. Review and approve the separate major schedule proposal.
- Try “I missed calculus today” (review the immutable report), or “I got 70 percent on my calculus midterm” (direct reversible grade edit). Review the resulting adaptation. Use Check-in for the existing multi-turn evening report. Completed/past sessions and logs remain protected.
- Import a text-based PDF. Inspect its locally extracted text, enter course name/code, add assessment rows, and correct or exclude missing dates/weights before Confirm & save course. Generate and approve the semester plan separately. No automatic syllabus interpretation is claimed. Image-only PDFs need OCR, which is not implemented.

Import saves course, assessments and document sequentially. Keep a partially saved review open and retry: saved IDs prevent duplicates within that review. Closing it loses retry context; inspect saved records before importing again. Domain records and bounded dialogue live on the server; transcript display, timers and character position remain presentation state in browser storage. Mr. Motion also supports file attachments and extracted-source review; course/assessment facts still require explicit entry.

## Language evaluation

```sh
npm run eval:nlp
npm run eval:local
```

`npm run setup:nlp` downloads the evaluated non-generative MiniLM q8 encoder once (about 23.7 MB) and verifies its asset hashes. Inference runs locally. The application lazily loads verified local assets on its first language turn and never downloads a model during a conversation. Missing or mismatched assets use a conservative lexical fallback; `/api/health.nlp` reports the state. Semantic behavior requires the setup step. No student messages or documents are sent to an inference provider.

```sh
npm run eval:brain
```

This runs component probes, development/held-out end-to-end scenarios, safety regressions and complete multi-turn workflows using isolated temporary databases. The original Pass 1 comparison commands above remain available. Raw outputs, first-run failures and scoring limits are in [evaluation](evaluation/README.md) and the [Pass 2 report](docs/PASS2_RESULTS.md).

For a quick conversation demo, add two meetings, say “My meeting's cancelled,” select “the first one,” correct to “the other one,” cancel it and undo. Discuss an unsustainable course goal, compare weekends, and approve the concrete proposal. Try “What if I cancelled my meeting with Rob?” and verify no academic changes. See the report for the complete manual sequence.

Natural conversation now includes retained missing fields, record references, corrections, interruption/resumption, course-specific goal days, read-only simulation and recent conflict-aware undo. Broad conversational coverage remains bounded: difficult slang or complex narratives can need clarification. Automatic syllabus interpretation (Pass 3), advanced coaching (Pass 4), learned personal memory (Pass 5) and voice synthesis/character redesign (Pass 6) remain future work. Speech transcripts and typing share the same assistant pipeline.
