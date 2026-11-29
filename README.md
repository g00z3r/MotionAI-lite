# MotionAI

MotionAI is a student-first academic planner. Mr. Motion is its local assistant and academic coach. The app uses React/Vite/TypeScript, TanStack Query, Express, Zod and lowdb, with one deterministic adaptive scheduling engine.

Read [VISION.md](VISION.md) for product requirements, [AGENTS.md](AGENTS.md) for development rules, and [ROADMAP.md](ROADMAP.md) for progress. [CONTRACTS.md](CONTRACTS.md) describes implemented behavior. [Pass 1 results](docs/PASS1_RESULTS.md) cover architecture, evaluation, preservation and limitations.

## Run

Use Node 22.12+ (verified on 22.23.4):

```sh
npm ci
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

Optional server settings are `PORT`, `DB_PATH`, `UPLOAD_DIR`. Node does not load `.env` automatically; use shell variables or `node --env-file=.env --import tsx server/index.ts`. Vite proxies to port 3001; update that proxy if changing the API port for development.

## Data and manual verification

Local records live in ignored `data/db.json`, documents in `data/uploads`. Run one API writer per database; use separate DB_PATH and UPLOAD_DIR for another process. No schema migration or reset is required by Pass 1. Back up database and uploads together before future migrations.

The seed uses October 19, 2026 in America/Toronto as the simulated planner date. Relative requests use that date, not the computer clock. New semesters start on their start date.

- Open the calendar and switch Daily/Weekly/Monthly views. Courses and Settings retain manual academic entry, preferences and availability. Semester creation/selection and document management remain available.
- Open Mr. Motion and type “What's my schedule tomorrow?” or “Give me my daily briefing.” Speech transcription enters the same pipeline where browser SpeechRecognition is available; browser support and vendor speech services vary. Typing always works.
- Try “I have work tomorrow from 2 pm to 6 pm,” review the confirmation, and confirm. The event appears in the shared calendar. Review and approve the resulting major schedule proposal.
- Try “I missed calculus today,” or “I got 70 percent on my calculus midterm.” Confirm the reported details and review adaptation. Use Check-in for the existing multi-turn evening report. Completed/past sessions and logs remain protected.
- Import a text-based PDF. Inspect its locally extracted text, enter course name/code, add assessment rows, and correct or exclude missing dates/weights before Confirm & save course. Generate and approve the semester plan separately. No automatic syllabus interpretation is claimed. Image-only PDFs need OCR, which is not implemented.

Import saves course, assessments and document sequentially. Keep a partially saved review open and retry: saved IDs prevent duplicates within that review. Closing it loses retry context; inspect saved records before importing again. Domain state lives on the server; transcript, timers and character position remain presentation state in browser storage.

## Language evaluation

```sh
npm run eval:nlp
npm run eval:local
```

Evaluation-only dependencies are development dependencies. The first NLP evaluation downloads the compact MiniLM sentence encoder into ignored `data/evaluation-models`; model inference then runs locally. Normal app startup never loads/downloads that model. Results and the split development/held-out corpus are in [evaluation](evaluation/README.md).

Pass 1 retains useful deterministic phrases and multi-turn check-in, with bounded session memory, serialized turns and server-bound confirmations. Broad natural conversation, full manual/conversational parity, undo, durable personal knowledge, advanced coaching and natural speech output remain later-pass work. The character and animation are preserved.
