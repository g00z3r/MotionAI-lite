> Historical pre-pivot report (November 2026) — retained for provenance. The conversational runtime (`assistant.ts`, `/api/voice/command`) was retired in the post-pivot Pass 1 ([DETERMINISTIC_PIVOT.md](DETERMINISTIC_PIVOT.md)). For current direction and implemented behavior, see [AGENTS.md](../AGENTS.md), [ROADMAP.md](../ROADMAP.md), and [CONTRACTS.md](../CONTRACTS.md).

# Pass 1 implementation results

Completed November 29, 2026, continuing from the uncommitted Pass 0 documentation work on `main` at `d1a933a`. Existing work was retained. No destructive Git operation or student-data reset was performed.

## Architecture and disposition

The application now runs without OpenAI, Gemini, VoiceOS, an MCP process, provider credentials or paid inference. Provider prompts/calls/modes, manifests, syllabus draft bridge, MCP transports/client/verification scripts and the MCP SDK dependency were removed. The unused VoicePanel and older browser-conversation router were removed. Transport-only tests and the provider-stub syllabus script were retired; their useful service/HTTP/PDF assertions are represented by the preserved domain tests and new integration checks.

Mr. Motion has one HTTP entry point for typed text and browser transcripts: `/api/voice/command` (name retained for client compatibility). `assistant.ts` is a small facade. Provider-independent modules under `server/features/accountability/conversation/` own:

| Module | Responsibility |
|---|---|
| controller | Input/service validation, per-conversation serialization, confirmation ownership and conservative no-write guards |
| state | Bounded process-local dialogue, check-in drafts, pending actions and expiry |
| interpret | Retained deterministic intent compatibility baseline |
| entities / resolution | Course/assessment/event resolution, speech-time extraction, dates, availability transformations and shared proposal feedback |
| checkIn | Multi-turn evening reporting |
| execute / actions | Select validated actions and invoke existing application services; no alternate scheduler |
| responses | Grounded dialogue summaries and structured UI cards |

Future coaching and personal learning will consume shared services and context through these boundaries; no empty framework or assistant database was added. The retained rules are a compatibility baseline, not the final language system. Existing schedule reason markers remain until Pass 2 introduces structured intent.

Confirmations now refer to a server-held action, semester and revision, expire after ten minutes and are consumed before execution. Changes to the payload, replay, expiry, intervening mutation, restart or semester change require a fresh request. Explicit proposal cards still approve their stored ID; stale proposal handling regenerates and requires fresh approval. Direct service inputs use the same Zod schemas as HTTP service calls. Conversation turns serialize; up to 100 inactive sessions are retained with a 30-minute idle lifetime and 20 messages per session. Typed/sessionStorage history can outlive server state; expired actions fail honestly.

All 23 application services remain. Timed assessment start/end fields now appear in the shared saveAssessment input type as already supported by HTTP validation. Store, scheduling algorithms, term/history/document structures and proposal approvals remain in place. Only obsolete ownership comments changed in academic/accountability services. Calendar views, courses/goals/grades, reports/check-ins, recovery/work-ahead, availability/commitments, semesters, character/dragging/animations and speech/typed presentation are preserved. The public health field is now `assistant:'local'`.

An explicit person in a meeting request must match the commitment title; a generic event on the same weekday is insufficient. The regression corpus also exposed and fixed the basic “adjust my study plan” phrasing.

## Local syllabus alternative

PDF validation and extraction remain in pdf-parse 2.4.5. `importSyllabus` returns `source:'local'`, extracted `text`, nullable/empty review fields and warnings, without writes or external calls. The mounted review shows the source text, lets the student enter course name/code and add/edit/exclude assessment rows, and saves through the existing course/assessment/document services. Missing dates and weights are never invented. An explicit partial-save message tells students to keep the review open and retry using retained IDs.

This pass deliberately provides local text/manual review. It does not claim semantic syllabus interpretation. Scans still need OCR. The installed parser's getText/getTable APIs were exercised on a synthetic prose PDF: one page of readable text, zero tables. [Raw probe](../evaluation/pdf-probe.json) is committed. Text extraction preserves page association, but this app does not yet retain positions/headings/neighbor relationships. Pass 3 should compare table/layout fixtures using pdf-parse and PDF.js geometry before introducing another parser/runtime. Evidence classification must distinguish assessment dates, office hours/recurrence, readings and exceptions from administrative/revision dates; the current empty draft avoids guessing.

## Practical NLP comparison

Windows, Node 22.23.4, AMD Ryzen 5 5600X. `npm run eval:nlp` executes actual candidate inference with 24 development examples and 16 held-out phrasings. These are a small authored diagnostic, not a statistically representative comprehension claim. No candidate is connected to mutations. Source corpus and per-example outputs are committed under [evaluation](../evaluation/README.md).

| Approach | Held-out intent family | Measured batch time | Decision |
|---|---|---|---|
| wink Naive Bayes with negation/stemming | 10/16 (62.5%) | 12.1 ms for 16 | Useful cheap baseline; insufficient by itself |
| fast-fuzzy nearest development sentence | 10/16 (62.5%) | 12.9 ms for 16 | Useful for bounded record aliases/typos, not broad intent selection |
| MiniLM nearest sentence via Transformers.js | 12/16 (75%) | 24.1 ms for 16 after training vectors | Most promising intent retrieval component for Pass 2 |
| Chrono | 4/4 date probes | Included separately in diagnostic, no isolated timing claim | Added as a date-only fallback to existing resolver |
| Compromise people extraction | 3/3 person probes | Not isolated | More promising than lite wink for people in this small sample |
| wink lite entities | 0/3 person probes; recognized day expressions | Not isolated | Retain as evaluation option for negation/POS, not selected person resolver |

Embedding setup/download took 6.52 seconds; cached files totaled 23,685,047 bytes (about 23.7 MB). End-of-process RSS was 195.9 MiB for the combined comparison, not incremental model RAM. Compare CPU/batching behavior again for real interactive latency. `model-assets.json` records downloaded file hashes; the model name was `Xenova/all-MiniLM-L6-v2`, q8, fetched from its current default revision, so future upstream downloads may differ. App startup does not download or load these assets. The heavy evaluation packages are development dependencies, not runtime imports.

Exact installed candidates: Chrono 2.10.3, Compromise 14.21.0, winkNLP 2.4.0, wink-eng-lite-web-model 1.8.1, wink Naive Bayes 2.2.1, fast-fuzzy 1.12.0, Transformers.js 4.3.2. The initially researched `wink-eng-lite-model` package was unavailable from the registry; the web-compatible lite model installed and ran on Node 22. ESM imports of all selected evaluation packages worked; normal TypeScript build passes. Browser deployment of the evaluation model was not tested.

Primary references: [Chrono](https://github.com/wanasit/chrono), [Compromise](https://github.com/spencermountain/compromise), [winkNLP](https://winkjs.org/wink-nlp/language-models.html), [Naive Bayes](https://winkjs.org/wink-naive-bayes-text-classifier/), [Transformers.js](https://huggingface.co/docs/transformers.js/index), [MiniLM model card](https://huggingface.co/Xenova/all-MiniLM-L6-v2), [fast-fuzzy](https://github.com/EthanRutherford/fast-fuzzy). Chrono, Compromise and wink packages are MIT; fast-fuzzy is ISC; Transformers.js and the MiniLM model card specify Apache-2.0. The evaluation downloads a model, not a paid inference service. No custom implementation is justified merely to avoid these established components.

**Selected Pass 2 direction:** Chrono date parsing, Compromise for candidate people/grammar, compact sentence embeddings for semantic intent retrieval, bounded fuzzy matching against real records and explicit dialogue/negation/uncertainty checks before deterministic service execution. wink's classifier stays a cheap comparison baseline. The encoder misread “don't cancel” as cancellation and “might have work” as a query, proving that similarity cannot authorize a write. Personal vocabulary should augment scoped record aliases, not rewrite classifier behavior silently. Measure rejection thresholds and ambiguous cases on a larger independent corpus before integration.

## Evaluation and verification

- `npm run build`: TypeScript and Vite passed.
- `npm test`: 42 tests passed after adding the behavior corpus and new boundary/HTTP/PDF coverage. No failed or skipped tests.
- Adaptation smoke passed: partial/extra credit, missed recovery, rest days, commitments, confidence/grades/goals, preserved history/deadlines, restart and isolated HTTP check-in → approval rejection → approved application → refreshed context.
- The 11-case supported behavior corpus calls actual controller/services and checks action selection, confirmation effects and no-write cases. Seven basic read/write/preview requests and four uncertainty/negation/hypothetical/unmatched-person cases pass. It is a regression corpus, not held-out classifier accuracy. Existing dialogue tests exercise multi-turn evening reporting, short replies, commitment follow-ups and stale approval.
- Tampered/replayed/expired/revision-stale actions, invalid nested reports, concurrent confirmations and semester changes have explicit state-preservation assertions. PDF extraction makes no writes, confirmed academic/document data survive restart, and legacy v1/v2 migration/isolation tests remain.
- Browser verification on isolated `data/pass1-review` at port 3024: calendar and character rendered, typed commitment → review → save → visible shared event → proposal approval updated calendar. Local PDF upload displayed text and blank fields, accepted manual course details and exclusion of a TBA assessment, saved the document/course and retained them after reload. No student's existing database was used.
- Live microphone recognition was not exercised; speech listener lifecycle tests and typed parity through the same endpoint remain. A second browser walkthrough created/selected a new verification semester, manually saved a course/assessment, set 30-minute sessions and Sunday/Monday availability, generated/approved a plan, completed the multi-turn check-in with partial and missed work, approved recovery and verified it after reload. Switching back restored the original Fall context; Daily/Monthly/Weekly views rendered. No claim of complete visual/accessibility or broad language validation is made.

No schema/data migration was required. Existing local database/upload files were neither reset nor cleaned. Test fixtures use isolated temporary paths; the browser review database and embedding cache are ignored local artifacts. No credentials, personal student data or model weights are committed.

## Remaining limits and next work

The local router understands supported phrasings but not arbitrary indirect requests, full entity corrections, topic resumption or goal negotiation. The hard diagnostic corpus records these gaps instead of treating a generic answer as comprehension. There is no real hypothetical simulation, undo, persistent personal memory, full service/manual parity, automatic syllabus classification, OCR, coaching overhaul or synthesized voice. Import and extra check-in actions remain sequential compound operations; validation happens before check-in, but later domain failures can still follow an earlier commit. Full safe compound results/retries belong in Pass 2.

Start Pass 2 with the selected language components behind an explicit interpretation result (intent candidates, entities, certainty, missing information), an independent evaluation corpus, structured schedule intent, revision-aware undo/simulation and a manual/conversational capability matrix. Preserve the current confirmations until the direct-action/undo policy is implemented with equivalent protections.
