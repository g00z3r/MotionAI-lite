> Historical Pass 0 snapshot. Runtime changed in Pass 1; see [PASS1_RESULTS.md](PASS1_RESULTS.md) and current [CONTRACTS.md](../CONTRACTS.md). Findings below describe the pre-reset baseline.

# Repository audit — Pass 0

Inspection date: November 29, 2026. Scope: tracked source, shared types, persistence, HTTP/MCP transports, frontend, tests, scripts, configuration, lockfile and development documents. This is an architecture audit and executable baseline, not a security certification or a claim of exhaustive behavioral verification.

## Git and baseline

Started on clean `main` at `d1a933a` (rename companion to Mr. Motion and add dragging), matching the local `origin/main` tracking ref. No fetch was performed, so remote freshness is unverified. Recent commits also contain commitment interpretation fixes and timed assessment/backfill behavior; old handoff test counts and architecture claims are stale. No branch/history operation, application refactor or live-data reset was performed.

| Check | Result |
|---|---|
| Runtime | Windows PowerShell; Node 22.23.4; npm 10.9.9; package requires Node >=22.12.0 |
| Locked dependencies | `npm ci --offline=false --no-audit --no-fund` succeeded; 214 packages installed; manifests/lockfile unchanged |
| `npm run build` | Passed TypeScript and Vite production build; 84 modules |
| `npm test` | 31 passed, 0 failed, 0 skipped; about 10.4 seconds |
| `node --import tsx tests/adaptation-smoke.ts` | Passed service scenarios and isolated HTTP check-in/approval/persistence path |
| Live provider / VoiceOS account / microphone / visual UI | Not exercised in this pass |
| `tests/syllabus-smoke.ts` | Not run: requires an external specific syllabus PDF not bundled in the repository; its default provider result is a stub, and `--live` requires an external provider |

Initial build/test attempts found missing local dependencies. The sandbox-only install failed with `ENOTCACHED`; the network-enabled retry succeeded. Sandboxed build/test execution then encountered child-process `EPERM`; approved execution outside the sandbox passed. These were environment failures, not failing application assertions. Tests used temporary databases; the adaptation smoke also used an isolated upload directory and an ephemeral HTTP port. MCP transport tests use fixed ports 3011/3012, a possible test-environment collision. No dependency vulnerability audit was run.

The test suite covers Store migration/isolation, history, proposals and staleness, deterministic allocation, recovery, DST, timed demo assessments, action helpers, local dialogue regressions, speech listener cleanup and both real MCP transports. Passing fixed phrase tests does not establish broad natural-language comprehension. MCP protocol coverage does not establish live VoiceOS speech quality. There is no general browser end-to-end or held-out language evaluation suite.

## Current execution paths

```text
React App → src/api.ts → Express /api/services/:name
                       → createServices → academic/accountability services → Store
                                                    ↓
                                         deterministic academic engine

VoiceExperience (typed/browser speech) → /api/voice/command → assistant.ts
  → configured OpenAI/Gemini OR local router → reusable voiceos/tools + direct services

VoiceOS desktop → MCP stdio/HTTP → tools → HTTP services → same API writer

SetupUpload → PDF text bridge → VoiceOS interpretation → editable review
  → saveCourse / saveAssessment / saveDocument → generate / apply plan
Optional importSyllabus service → local PDF extraction → OpenAI → preview
```

React 19/Vite/TypeScript, TanStack Query, Express 5, Zod, lowdb and pdf-parse are already installed. The server binds to localhost and serves `dist`; Vite proxies `/api` during development. This is a single-student local application without authentication or multi-user isolation. Keep that scope unless a demonstrated need changes it.

## Disposition of existing systems

| Surface | Evidence and useful behavior | Direction |
|---|---|---|
| [shared types/services](../shared/services.ts), [validation](../server/core/validation.ts), [service composition](../server/core/services.ts), [HTTP](../server/index.ts) | 23 application services, runtime whitelist/Zod schemas, typed client, common service wiring | Preserve the boundary; evolve types deliberately; retire the 14-service freeze |
| [Store](../server/core/store.ts), seed/errors | lowdb v2 terms, global revision, serialized clone-before-write transactions, scoped semester checks, legacy migration, ignored uploads | Preserve; strengthen migrations and revision handling when touched; one writer per DB |
| [engine](../server/features/academic/engine.ts), [academic services](../server/features/academic/services.ts), planning | One deterministic greedy allocator; capacity, deadlines, grade/confidence weighting, rest days, stable allocations, recovery and surplus credit; preview/apply and major approval | Preserve and extend; do not replace with an assistant scheduler |
| [editing](../server/features/academic/editing.ts) | Semesters, courses/goals, assessments, documents and edit-triggered previews | Preserve; future specific actions should reuse domain behavior |
| [accountability services](../server/features/accountability/services.ts) | Actual study logs, atomic structured check-ins, grounded morning briefing | Preserve; consolidate duplicate briefing construction; later expand reflection/coaching |
| [assistant](../server/features/accountability/assistant.ts) | Local multi-turn check-in, personal-time follow-ups, course/event resolution, confirmation summaries and response cards; also provider tool calling | Replace provider routing; split the large mixed module into focused responsibilities; retain useful scenarios |
| [VoiceOS tools](../server/features/accountability/voiceos/tools.ts) | 13 planner tools plus 2 syllabus tools; validation, resolution, actual service calls and proposal settlement are reusable | Extract useful actions before removing transport coupling, glance cards and manifests |
| `voiceos/{mcp,httpServer,server,httpServices,verify,syncManifest}.ts`, manifests | Optional stdio/Streamable HTTP transport and a second typed HTTP client; no second DB writer | Remove obsolete integration in Pass 1 after preserving needed tests/actions |
| [old browser conversation](../server/features/accountability/voiceos/browserConversation.ts), [VoicePanel](../src/features/voice/VoicePanel.tsx) | Older serialized command router referenced by tests, not the active endpoint; unmounted VoiceOS UI | Consolidate useful tests, then remove inactive implementations |
| [syllabus](../server/features/academic/syllabus.ts), `voiceos/syllabusBridge.ts` / `syllabusTools.ts` | Real PDF validation/extraction; nullable draft fields; temporary review bridge; optional OpenAI interpretation | Keep extraction/review/document handling; replace interpretation and bridge |
| [App](../src/features/academic-ui/App.tsx), Editors, Planner, HourlyCalendar, calendarLayout | Calendar, setup, semester selection/creation, course/assessment/profile/availability editing, documents, approvals and two-second context polling | Preserve end-to-end UI; close manual/action gaps without redesign |
| [VoiceExperience](../src/features/academic-ui/VoiceExperience.tsx), StudySession | Typed and browser speech input, check-in controls, briefing/reminder cards, transcript/session UI storage | Preserve input and useful presentation; move domain memory/proactivity into shared state as required |
| [Companion](../src/features/academic-ui/Companion.tsx), useAdaptiveMotion, styles | Existing expressive character, draggable viewport-clamped position, schedule animation and reduced-motion support | Preserve identity; defer visual consolidation and meaningful emotional states to Pass 6 |
| tests, package/config files, startup script | Runnable build and isolated domain/transport tests; startup script starts API, MCP and Vite and checks ports | Retain domain tests/config; remove obsolete MCP startup/dependency assumptions during Pass 1 |
| README/CONTRACTS/TASKS/handoffs | Accumulated mock, 14/22/23-service and 13/15-tool descriptions, old ownership and completed-handoff claims | Current summaries consolidated; originals archived or explicitly labeled historical |

## Risks and technical debt

These are source-based findings; no runtime change is claimed here.

1. **Active assistant boundary — Pass 1 priority.** `voiceCommandInput` accepts arbitrary records inside `confirm.args`. The active controller directly casts some nested check-in fields and bypasses the per-service HTTP validation route. Commitment edits are also assembled directly. A pending confirmation is not bound to a server-held action/revision; `hasPendingConfirm` is only a boolean. Validate before services, bind consequential confirmations, and test tampering/replay. This is a local correctness boundary, not a reason to add production infrastructure.
2. **Conversation concurrency and lifetime — Pass 1.** Active `assistant.ts` holds a process-local Map, keeps 20 messages per session but does not bound the number of sessions or serialize turns. Browser busy flags are not server concurrency control. The old test-only router and MCP serialize calls, explaining the incorrect historical documentation. Restart loses server dialogue while sessionStorage can retain a pending response.
3. **Compound writes — Passes 1–2.** Structured `submitCheckIn` is atomic, but assistant check-in extra actions run afterward in separate calls. Import confirmation also saves course, assessments and document sequentially, retaining retry IDs only in the open UI. A later failure can follow successful writes. Preserve honest partial-result feedback; design safe retries/transactions where needed rather than assuming every multi-action flow is atomic.
4. **Scheduler intent encoded in prose — Pass 2.** `allocate` reads `[POSTPONE_DAY:...]` and `[SKIP_COURSE_DAY:...]` from proposal reason strings. These are behavior-bearing markers, not just explanations. Replace them with validated structured intent while retaining one allocator. `previewScheduleChanges` writes a proposal/revision, so it is not a mutation-free hypothetical API.
5. **Contract drift and action gaps — Passes 1–2.** `Assessment` and HTTP validation support optional timed `start/end`; `ApplicationServices.saveAssessment` does not expose them. Direct services assume portions of validation happened upstream. Commitment edit/remove exist as assistant-specific logic over full-list `updateAvailability`, not first-class services. The mounted manual UI lacks equivalent commitment management, grade reporting, weekly-minute goal editing and structured study-log forms; it also does not expose every existing service (for example semester editing). Full conversational/manual parity is future work.
6. **Academic evidence limits — Passes 3–4.** Session status is only planned/completed/missed; partial work is expressed through actual minutes, and unreported past work remains planned. No durable postponement facts, assessment-completion ledger, recurrence, instructor/office-hour model, source evidence or personal knowledge exists. `currentGrade=0` can mean an ungraded new course, yet risk weighting sees it as a grade gap. In some local phrases “falling behind” reduces confidence; that is an inference, not an explicit confidence report.
7. **Time inconsistencies — targeted fixes as touched.** The hourly calendar uses the student's IANA zone; some day/month/sidebar/briefing paths slice ISO timestamps, potentially displaying UTC as local time or classifying overnight records incorrectly. Current `today` is a simulated date, not a running real-day clock. A separate real clock appears in presentation. Document the reference date before expanding language date parsing.
8. **Persistence and revision limits — migrations.** Opening an old database migrates it immediately; there is no comprehensive stored-data schema validation. Demo midterm backfill changes assessment times without incrementing revision. A preexisting pending proposal can therefore remain nominally current after backfill. Review/invalidate proposals when future migrations change scheduling inputs. Single-writer guarantees are in-process; separate API processes cannot safely share a JSON file.
9. **UI state is not personal memory — Passes 2, 4–5.** Transcript/pending response is in sessionStorage; onboarding, timer, briefing/reminder dismissals and mascot position use localStorage. Timer elapsed time is not logged study. Preserve presentation preferences, but do not promote these flags into authoritative academic results. Current celebration triggers on any mutation/schedule change, and “speaking” is an animation timer: no actual TTS implementation was found.
10. **Maintenance and test scope.** Assistant logic, compressed editor code and accumulated CSS are difficult to change safely. Refactor only along touched responsibilities. Tests include some simulated services and exact known phrases, not measured generalization. No CI workflow is tracked. Retire obsolete transport checks only after retaining domain coverage.

## Data preservation and migration considerations

- Preserve the v2 envelope `{version, activeId, revision, terms}`, every term/record ID, history/logs, grades/goals, original dates and document references. Student name is synchronized across terms; preferences and availability are term-local. Active semester is server-wide, so scoped writes must remain guarded.
- Back up the database **and** associated upload directory before any future migration, with the writer stopped. Restore both together if verification fails. Run migrations against copied fixtures first and reopen to verify persistence; never test reset/migration against live student data.
- Documents have runtime `blob` metadata not declared on the public `CourseDocument` type. File replacement uses new immutable blobs; removal drops metadata but retains old bytes. Do not delete apparent orphan files during this reset; cleanup needs its own reference/recovery policy.
- No schema migration is needed in Pass 0. Pass 1 should avoid unnecessary data-shape changes; retire provider labels at API boundaries without dropping historical records. Later conversation state, knowledge/provenance, recurrence and reporting distinctions need explicit versioned migration and default/unknown semantics.
- Preserve missing information as unknown. Do not backfill completed/missed/postponed outcomes, instructor details, grades or deadlines from assumptions. Migration tests should compare all old terms/history/documents, check IDs and proposal invalidation, and exercise restart and semester switching.
- Pending syllabus previews currently expire after 30 minutes or API restart and are not persisted; at most ten are retained. Explain expired drafts during transition and let users re-upload rather than silently creating partial academic records.

## Initial dependency research

Primary documentation reviewed November 29, 2026. This is a shortlist and evaluation plan, not a benchmark, installed dependency change or model selection. Check exact package/model versions and licenses again when implementing. Library-reported capabilities do not establish performance on MotionAI language.

| Candidate | Evidence and fit | Evaluation / limitation |
|---|---|---|
| [winkNLP](https://winkjs.org/wink-nlp/language-models.html) | English model pipelines include entities, POS, negation and sentiment; small published model sizes; MIT-listed models | Compare entity/negation coverage and Node 22 ESM compatibility; no sentence vectors in the listed lite models; not a dialogue manager |
| [Compromise](https://github.com/spencermountain/compromise) | JavaScript English text tagging, normalization and matching | Lightweight alternative for entity/grammar features; prove slang/correction coverage; avoid recreating the regex router with a different syntax |
| [Chrono](https://github.com/wanasit/chrono) | Natural-language date ranges, supplied reference time/timezone and known versus implied components | Strong first date-parser experiment; preserve uncertainty and test Toronto DST, “next Tuesday,” source/destination times and missing years; never use a default date as syllabus evidence |
| [wink Naive Bayes classifier](https://winkjs.org/wink-naive-bayes-text-classifier/) | Intent classification with cross-validation/confusion-matrix facilities | Small trainable baseline; measure held-out performance and rejection calibration; published example accuracy is not MotionAI accuracy |
| [Transformers.js](https://huggingface.co/docs/transformers.js/index) and [supported tasks](https://github.com/huggingface/transformers.js/blob/main/README.md) | ONNX-backed non-generative feature extraction, classification and sentence similarity | Evaluate a compact pretrained sentence encoder such as a compatible MiniLM export against the lightweight baseline; record model revision/license/download/RAM, CPU fallback and cold/warm latency; do not enable text generation |
| [pdf-parse](https://github.com/mehmet-kozan/pdf-parse) and [PDF.js text API](https://mozilla.github.io/pdf.js/api/draft/api.js.html) | Already using pdf-parse 2.4.5; upstream exposes text/table facilities; PDF.js exposes text geometry | Prefer existing stack experiments before a new runtime; evaluate layout/table accuracy, page provenance and multi-column reading order. These are extraction primitives, not semantic syllabus interpretation |
| [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) | Local speech candidate with an Apache-2.0 model card | Pass 6 listening/latency experiment; verify chosen runtime, phonemizer and voice assets separately; model card alone does not prove suitable Windows/JS packaging |
| [Piper](https://github.com/OHF-Voice/piper1-gpl) | Local neural synthesis; current maintained project uses GPL-3.0 | Pass 6 alternative; assess packaging and runtime/voice licenses before choosing it. No distribution/license conclusion is assumed here |

Suggested first comparison: Chrono plus either lightweight NLP/classification or a compact sentence encoder for intent/entity retrieval, feeding the same deterministic action path. This is an engineering hypothesis to test, not a commitment to install all candidates. Context, negation and uncertainty still require explicit evaluation; embeddings alone cannot decide whether to act.

No new service, vector database or general agent framework is justified by this audit. Revisit document/OCR and speech alternatives within their relevant passes only when the existing stack or shortlisted options prove insufficient.
