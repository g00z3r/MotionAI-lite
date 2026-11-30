# MotionAI

MotionAI is a student-first academic planner. Mr. Motion is its local assistant and academic coach. The app uses React/Vite/TypeScript, TanStack Query, Express, Zod and lowdb, with one deterministic adaptive scheduling engine.

Read [VISION.md](VISION.md) for product requirements, [AGENTS.md](AGENTS.md) for development rules, and [ROADMAP.md](ROADMAP.md) for progress. [CONTRACTS.md](CONTRACTS.md) describes implemented behavior. [Pass 1 results](docs/PASS1_RESULTS.md) document the reset; [Pass 2 results](docs/PASS2_RESULTS.md) cover the conversational architecture, capability matrix, evaluation, demonstration and remaining limits. [Pass 3 results](docs/PASS3_RESULTS.md) cover syllabus interpretation, academic activities, preservation, evaluation and the full demonstration.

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

Local records live in ignored `data/db.json`, documents in `data/uploads`. Run one API writer per database; use separate DB_PATH and UPLOAD_DIR for another process. Pass 3 adds academic schema version 1 to each existing v2 term: activities, teaching exceptions and import receipts. This additive migration preserves existing records and advances revision once to invalidate stale reviews. Back up the database and uploads together before opening a real workspace; recovery instructions are in the Pass 3 report.

The seed uses October 19, 2026 in America/Toronto as the simulated planner date. Relative requests use that date, not the computer clock. New semesters start on their start date.

- Open the calendar and switch Daily/Weekly/Monthly views. Courses and Settings retain manual academic entry, preferences and availability. Semester creation/selection and document management remain available.
- Open Mr. Motion and type “What's my schedule tomorrow?” or “Give me my daily briefing.” Speech transcription enters the same pipeline where browser SpeechRecognition is available; browser support and vendor speech services vary. Typing always works.
- Try “I have work tomorrow from 2 pm to 6 pm.” A clear reversible commitment saves directly and appears in the shared calendar; say “undo” to reverse the recent edit. Review and approve the separate major schedule proposal.
- Try “I missed calculus today” (review the immutable report), or “I got 70 percent on my calculus midterm” (direct reversible grade edit). Review the resulting adaptation. Use Check-in for the existing multi-turn evening report. Completed/past sessions and logs remain protected.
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

The downloader retrieves six public McMaster PDFs into ignored `data/syllabus-corpus` and checks recorded source hashes. No copyrighted source PDFs or full extracted documents are committed. Sources, annotations, initial held-out results and final regression field results are in `evaluation/syllabus-*` and `evaluation/pass3-*`. Results measure bounded source extraction, not unrestricted document comprehension; read the scoring and remaining limitations in the Pass 3 report. `pdfjs-dist` 5.4.296 is now an explicit dependency; it is the same version already used by pdf-parse. No Python, Java, OCR worker or new model is required for the application.

## Language evaluation

```sh
npm run eval:nlp
npm run eval:local
```

`npm run setup:nlp` downloads the evaluated non-generative MiniLM q8 encoder once (about 23.7 MB) and verifies its asset hashes. Inference runs locally. The application lazily loads verified local assets on its first language turn and never downloads a model during a conversation. The runtime disables remote model loading and opens the verified model directory directly. Missing or mismatched assets use a conservative lexical fallback; `/api/health.nlp` reports the state. Semantic behavior requires the setup step. No student messages or documents are sent to an inference provider.

```sh
npm run eval:brain
```

This runs component probes, development/held-out end-to-end scenarios, safety regressions and complete multi-turn workflows using isolated temporary databases. The original Pass 1 comparison commands above remain available. Raw outputs, first-run failures and scoring limits are in [evaluation](evaluation/README.md) and the [Pass 2 report](docs/PASS2_RESULTS.md).

For a quick conversation demo, add two meetings, say “My meeting's cancelled,” select “the first one,” correct to “the other one,” cancel it and undo. Discuss an unsustainable course goal, compare weekends, and approve the concrete proposal. Try “What if I cancelled my meeting with Rob?” and verify no academic changes. See the report for the complete manual sequence.

Natural conversation now includes retained missing fields, record references, corrections, interruption/resumption, course-specific goal days, read-only simulation and recent conflict-aware undo. Broad conversational coverage remains bounded: difficult slang or complex narratives can need clarification. Syllabus interpretation is evidence-based and still requires review on difficult layouts. Advanced coaching (Pass 4), learned personal memory (Pass 5) and voice synthesis/character redesign (Pass 6) remain future work. Speech transcripts and typing share the same assistant pipeline.
