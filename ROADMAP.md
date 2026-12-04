# Implementation roadmap

Last updated December 3, 2026. Product authority is in [VISION.md](VISION.md), and current behavior is in [CONTRACTS.md](CONTRACTS.md).

This roadmap replaces independent A/B/C assignments. Work through integrated passes, each ending with a runnable demonstration. Check an item only when its acceptance criteria have evidence; record limitations beside the result. Later passes are planned, not implemented or authorized by the Pass 0 documentation work.

| Pass | Outcome | Status |
|---|---|---|
| 0 | Repository audit and durable development direction | Complete; evidence below |
| 1 | Remove obsolete providers/transports, preserve workflows, evaluate NLP | Implemented; verification and limits in Pass 1 results |
| 2 | Natural conversation, contextual dialogue and full action access | Implemented; verification and limits below |
| 3 | Evidence-based syllabus interpretation and academic relationships | Implemented with bounded extraction/review; evidence and limits below |
| 3.5 | Shared local generative intelligence and improved document/conversation understanding | Implemented with bounded extraction/review; evidence and limits in Pass 3.5 results |
| 3.6 | Smaller default model, typed routing, optional conversation and document excerpts | Landed in `0f62817` with reliability gaps documented in the Pass 3.7 checkpoint |
| 3.7 | Reuse, simplification and conversation reliability | Implemented for the initial reliability scope. See below for evidence and remaining work. |
| 3.8 | Practical intelligence and a realistic Fall 2026 environment | Implemented. See the Pass 3.8 checkpoint for verification and model limits. |
| 4 | Constructive resistance and proactive accountability | Planned |
| 5 | Persistent personal learning and personalization | Planned |
| 6 | Voice quality, character expression and visual cohesion | Planned |

## Pass 0 — Establish the direction

- [x] Inspect Git state and tracked application, transport, test, configuration and documentation surfaces. Baseline: clean `main` at `d1a933a`; local tracking ref `origin/main` matched. No remote fetch or history changes.
- [x] Identify reusable systems and replacement boundaries; document risks, migrations and dependency candidates in the audit.
- [x] Establish VISION.md, practical AGENTS.md and this roadmap with acceptance criteria.
- [x] Reconcile README/CONTRACTS; replace TASKS with a pointer; archive superseded instructions and mark handoffs historical.
- [x] Establish baseline on Node 22.23.4 / npm 10.9.9: build passed; 31/31 tests passed; adaptation smoke passed, including isolated HTTP check-in → rejected unapproved major change → approved application → refreshed context. See audit for environment details and unverified paths.
- [x] Leave runtime code, package manifests, lockfile and student data unchanged. No later-pass implementation.

## Pass 1 — Architectural reset and language evaluation

**Outcome:** the existing planner works without generative providers or VoiceOS. Reusable actions and local conversation survive behind ordinary application boundaries. Language technology is selected from measured results, not installed speculatively.

### Ordered work and acceptance criteria

- [x] **P1.1 Capture behavior and isolate preservation fixtures.** Inventory the 23 application services, active assistant actions, manual controls and legacy-only behavior. Record the intended fate of each. Use synthetic/copied v1/v2 databases and uploads to verify preservation, never the student's live database. Keep existing positive scenarios and add meaningful boundary cases for malformed confirmations, concurrent turns and semester changes before changing the relevant code.
- [x] **P1.2 Separate application actions from VoiceOS.** Move reusable resolution, validation, action execution and proposal handling out of `voiceos/tools.ts`; keep one service-backed action path. Split the active assistant only along concrete responsibilities (interpretation, conversation state, execution, response construction). Resolve the test-only `browserConversation.ts` and unmounted `VoicePanel.tsx` duplication. Acceptance: preserved actions use the same Store and scheduler; no runtime manifest read or VoiceOS payload is needed for the browser assistant; moved behavior has equivalent coverage.
- [x] **P1.3 Repair the active action boundary.** Validate all action arguments, including nested check-in reports and commitment edits, before direct service calls. Retain a server-side pending action bound to conversation, semester and relevant revision when confirmation is required; reject altered, expired or replayed confirmations. Serialize turns per conversation, bound inactive memory and handle restart/semester changes explicitly. Acceptance: invalid or concurrent requests cannot create unintended/duplicate academic writes; a stale approval regenerates a proposal for a fresh decision. Preserve the current major-change gate during this pass.
- [x] **P1.4 Remove generative and VoiceOS paths deliberately.** Remove OpenAI/Gemini routing and syllabus calls, provider prompts/configuration/modes, VoiceOS manifests/transports/bridge, launch-script assumptions and MCP dependency when no remaining runtime consumer needs it. Replace transport-specific tests with relevant action/HTTP tests before retiring obsolete ones. Acceptance: setup, build and supported application flows need no provider keys or VoiceOS process; no runtime call to a generative endpoint or stale VoiceOS import instruction remains. Historical documents may retain references explicitly as history.
- [x] **P1.5 Preserve a useful local syllabus workflow.** Keep PDF validation/text extraction, document storage, editable fields and explicit save. Replace the VoiceOS waiting flow with local extracted-text review and manual entry of course/assessment details. Unknown fields stay blank. Update `SyllabusResult.source` and associated contracts to describe the actual local result. Acceptance: a student can upload a text PDF, inspect it, enter/correct details, save once and generate a plan without external interpretation. Do not claim full automatic extraction; that is Pass 3. Retries must not duplicate already-saved records, and partial success must be visible.
- [x] **P1.6 Evaluate language candidates.** Compare existing local behavior with Chrono plus at least one lightweight NLP/classifier approach and one non-generative embedding approach from the audit shortlist. Use an evaluation-only experiment, not a second production assistant. Measure held-out intent/entity correctness, clarification behavior, multi-turn success, unintended mutations, latency, RAM and model/download size on the documented Windows/Node baseline. Test negation, slang, source/destination times, ambiguous names and out-of-domain input. Record exact versions/models, licenses, CPU/browser compatibility, measurements and a justified selection or rejection. No unmeasured claim of production readiness.
- [x] **P1.7 Close the reset with a working demo.** Run build, application tests and adaptation smoke; exercise the rendered manual and typed paths with isolated data: create/select semester → course/assessment/preferences → generate/approve → report partial or missed work → approve recovery → reload. Check browser speech fallback behavior where available and state what was not verified. Update README, CONTRACTS and this progress record.

Pass 1 must retain the calendar, current character and dragging, semester isolation, manual editing/documents, study reports, check-ins, briefings, goals/grades/availability/commitments, planning and approval protections. Existing local commands are a temporary compatibility layer, not the final comprehension architecture. Full manual/conversational parity is a Pass 2 requirement; record existing gaps rather than pretending they are preserved features.

**Boundaries:** no scheduler rewrite, broad UI redesign, new hosting/service infrastructure, comprehensive syllabus classifier, long-term personal-memory system, coaching overhaul or speech-model integration. Fix contract discrepancies needed by touched paths, including timed assessment input typing. Preserve unrelated limitations in the audit instead of expanding this pass indefinitely.

**Exit evidence:** updated capability inventory, no-provider execution check, preservation/restart results, test results, rendered demo outcome and language evaluation decision. If a candidate is unsuitable, reject it with measurements and choose the next workable approach; do not weaken correctness to satisfy a dependency preference.

### Pass 1 completion record

Implemented the architectural reset, provider/transport removal, local PDF text/manual review, shared-input validation, serialized bounded conversations and server-bound confirmations. All 23 services and existing academic data structures remain; no migration/reset was needed. The detailed implementation, dependency comparison and capability disposition are in [PASS1_RESULTS.md](docs/PASS1_RESULTS.md).

Build, 42/42 tests and adaptation smoke pass. Browser checks verified typed commitment/approval, local PDF upload/edit/exclude/save/reload, and new semester → manual course/assessment → preferences/availability → generation/approval → partial/missed check-in → approved recovery → reload. Switching back to Fall verified term isolation; Daily/Monthly/Weekly views rendered. Live microphone was not exercised; speech-listener regressions pass.

The practical comparison measured MiniLM retrieval at 12/16 held-out intent families versus 10/16 for Naive Bayes and fuzzy matching; all four Chrono date probes passed. Full raw outputs are committed under evaluation. Compromise recognized three tested people; wink lite recognized dates but missed those people. The selected Pass 2 direction combines semantic retrieval, Chrono, Compromise and bounded record matching with explicit context/negation/uncertainty handling. Candidate scores alone never authorize writes.

## Pass 2 — Natural language, dialogue and action coverage

**Outcome:** students can use varied language to complete application tasks without a command vocabulary.

- [x] Integrate the selected NLP, entity/date parsing and semantic/classification components with confidence-aware interpretation and grounded replies. Explicitly handle negation, uncertainty, hypotheticals and dissatisfaction; intent similarity alone must not authorize a write.
- [x] Implement chainable dialogue for missing information, record references, candidate selection, “the other one,” corrections, topic interruption/resumption and multiple related requests. Persist useful conversation state through the shared persistence boundary with expiry and restart behavior. Keep this separate from the richer personal-memory work in Pass 5.
- [x] Establish a capability matrix mapping every manual operation to a conversational action and shared service. Cover courses/assessments, semester lifecycle, profile, documents/import review, commitments, availability, grades, goals, logs/check-ins, briefings/progress and schedule operations. Add focused services for missing domain operations rather than controller-specific whole-state edits.
- [x] Implement the VISION action policy: direct execution for clear reversible requests, clarification for ambiguity, confirmation for consequential effects, explicit outcome feedback and revision-aware undo. Provide a true hypothetical simulation that leaves persisted state and revision unchanged; the current persisted `previewScheduleChanges` is not that API.
- [x] Replace scheduling instructions hidden inside `reason` strings with validated structured intent shared by all callers. Preserve one allocator and honest capacity reporting. Compound actions need explicit transaction or partial-result semantics and safe retries.

**Acceptance:** the meeting/correction and five-hours/week/weekend conversations in VISION pass with unseen paraphrases; “don't cancel,” hypothetical moves and uncertain references make no unintended writes. Manual and conversation operations produce equivalent domain outcomes. Undo preserves intervening changes and history. Restart and semester-switch tests retain or invalidate context appropriately. Every capability-matrix row has an executable scenario. Preserve build, scheduler and check-in baselines.

**Demo:** identify an ambiguous meeting, correct the selection, cancel it, undo it; investigate an unsustainable goal and apply an offered weekend alternative; run a hypothetical change without mutation. Advanced risk negotiation remains Pass 4.

### Pass 2 completion record

Implemented November 29; final verification November 30, 2026. [PASS2_RESULTS.md](docs/PASS2_RESULTS.md) contains the architecture, dependency rationale, service-by-service evidence, demonstration and recovery procedure. The MiniLM q8 encoder, Compromise, Chrono and fast-fuzzy now work together with contextual entity resolution and authorization checks; similarity alone cannot authorize an edit. Runtime uses verified local model files and no generative provider.

All 26 public services have conversational routes through shared validation and persistence. Three assistant-internal services persist bounded dialogue and perform conflict-aware undo; HTTP cannot call them directly. Missing fields, first/other selections, corrections, suspended forms, paused check-ins, restart, semester invalidation, bounded compound agendas and request retry journals are covered. Clear reversible actions save directly; consequential effects receive review and major schedule application retains explicit approval. Simulations use copied state and the same allocator without academic writes. Structured schedule intent replaces instructions encoded in reason strings. Accepted weekend alternatives constrain only the selected course, preserving shared availability and other courses.

Final `npm run build`, **63/63 tests**, `node --import tsx tests/adaptation-smoke.ts` and `npm run eval:brain` pass. The smoke check exercises check-in -> major approval rejection -> approved application -> refreshed context/briefing, plus history, persistence and recovery. The language driver checks >=85% labelled action/entity correctness, every targeted clarification/suggestion/refusal, zero incorrect automatic actions/unintended safety writes, and all final dialogue outcomes.

Final measured regression outcomes: development **34/34 cases**, including **20/20 actions**, **11/11 labelled entity/field checks**, **3/3 targeted clarifications**, one suggestion and one refusal; initially held-out end-to-end set **24/24**, including **15/15 actions**, **7/7 labelled entity/field checks**, **3/3 targeted clarifications**. Safety writes: **0/28** across development, end-to-end and additional safety sets; incorrect automatic actions: **0** in the final 70-case run. Nine acceptance workflows completed **9/9 across 37 turns**, requiring actual domain outcomes and protected history. Raw semantic intent retrieval remains **30/38 probes (78.9%)**, with **8/8 date, 6/6 time-range and 6/6 bounded course probes**. These small authored sets do not establish population-level accuracy. Initial safety/misrouting failures and the old clarification scorer's limitations are retained and explained; sets used to fix failures are now regressions, not fresh blind evidence. Exact per-case outputs and CPU latency/RSS measurements are in `evaluation/pass2-*-results.json` and the report.

Rendered verification used an isolated database/uploads on port 3025: meetings created in the shared calendar; ambiguous first/other selection; cancellation and undo; unsustainable goal discussion; real capacity/deadline feedback; accepted Calculus-only weekend days; explicit approval and refreshed calendar; hypothetical and reload. Final UI checks also verified attachment -> extracted source -> existing course -> document title -> save -> download link, and persisted course-day display. All seven availability days, other course rules, four study logs, commitments and assessment records were retained. A long response covering Send on a narrow viewport was fixed; pointer submission and grounded progress feedback were verified afterward. Existing manual onboarding/import/scheduling workflows remain covered by the preserved tests and prior rendered walkthroughs. Live microphone/audio-device behavior was not exercised; speech transcripts share the endpoint and listener lifecycle tests pass.

Remaining limits: bounded academic language and clause decomposition; conservative fallback when the encoder cache is unavailable; latest-edit undo with conflict/expiry rules; no arbitrary narrative understanding or all-services atomic transaction. Syllabus semantics/OCR, advanced risk negotiation, learned personal memory and voice/character redesign remain later passes. Existing narrow-screen calendar overflow is not resolved by the focused conversation-control fix. No student database was reset and no destructive Git operation was performed.

## Pass 3 — Syllabus interpretation and academic knowledge

**Outcome:** a local, evidence-based import turns syllabus information into reviewed academic records.

- [x] Evaluate the installed PDF parser's layout/table facilities and PDF.js text positions before adopting alternatives. Build a varied, legally usable fixture set: prose, tables, multiple columns, different terms/sections, ambiguous dates, aggregate weights, exceptions and image-only documents. Decide whether OCR is warranted; until supported, explain the limitation and preserve manual entry.
- [x] Extract the fields and academic categories in VISION with source page/span or table evidence and uncertainty. Separate revision/example dates from academic dates. Measure field-level precision/recall and false assessment detection on held-out documents, including missing-field behavior.
- [x] Extend shared records with instructors, recurring lectures/tutorials/labs, optional office hours, tasks and exceptions as needed. Define recurrence expansion, timezone/DST handling, term boundaries, stable occurrence IDs and edited occurrences. Add versioned migrations and restart tests.
- [x] Guide upload, correction, inclusion/exclusion and confirmation through manual and conversational interfaces. Preserve unknown dates/weights, distinguish category totals, and make retry/import duplication handling explicit.

**Acceptance:** no invented dates, years or grading weights in the fixture suite; every extracted fact is traceable; uncertainty is reviewable. Reimport/retry does not duplicate saved work. Office hours consume no capacity until chosen; choosing attendance checks availability and can propose preparation through the shared scheduler. Scanned/unsupported inputs fail usefully. Old semesters, logs, documents and IDs survive migration.

**Demo:** import a syllabus with table-based assessments, TBA final, recurring labs and office hours; resolve ambiguity, save, plan and choose an office-hour visit.

Implemented November 30, 2026. [PASS3_RESULTS.md](docs/PASS3_RESULTS.md) records architecture, libraries, measured source results, migrations/recovery, verification and the complete manual walkthrough. PDF.js geometry, Chrono and Compromise now produce evidence-backed course/assessment/activity drafts without generative inference. The installed pdf-parse text/table API was compared on six public McMaster outlines (40 pages); getTable returned zero tables in that corpus, supporting direct geometry for reviewed interpretation. No source PDFs, full source text or model caches are committed.

The shared review and atomic confirm service retain unknown facts, section choices, provenance, source hashes and existing-record differences. Four new public services bring the total to 30 public plus three assistant-internal methods. Confirmed classes share the existing allocator's capacity/proposals; optional office hours remain unreserved until a checked single attendance request. A shared recurrence expansion supports weekday/interval patterns, teaching/term bounds, exceptions, stable occurrence IDs, DST and one/future/remaining-series edits without rewriting history. Courses and the existing calendar expose these categories; Mr. Motion guides import/correction, academic queries and bounded actions through the existing dialogue/services.

Six-document final regression: 61/64 extracted assessment rows match (95.3% precision), 61/62 annotated components detected (98.4% recall), 59/61 matched date fields correct (96.7%) and 61/61 matched weight fields correct, including correctly retained unknowns. Course codes 6/6, annotated complete recurrence groups 7/7, office/consultation entry counts 10/10. Zero incorrect non-null dates among matched records; three unmatched dated rows still need relationship/review attention. Initial held-out precision/date accuracy were lower (65.2% / 33.3%); original outputs remain. These small single-university sets became regression data after fixes and are not population accuracy claims. See the report for per-document weaknesses, false positives and edit-count review proxies.

Validation: npm run build, 70/70 tests, the required isolated HTTP adaptation smoke, and the Pass 2 brain evaluation passed (34/34 development, 24/24 end-to-end, 12/12 additional safety, 9/9 multi-turn workflows; 0/28 safety writes). Targeted source tests passed after final extraction refinements. An additive per-term academic schema v1 migration preserves prior records and invalidates stale revisions once. The two initially failing legacy dialogue checks were reproduced on the starting revision and repaired by loading the verified encoder directory with remote loading disabled. No student database was reset.

Remaining limitations: OCR/DOCX are unsupported; some wrapped/multiple-column/relative deadlines, grading relationships and metadata still need manual correction. Ambiguous different time ranges remain unscheduled; single-occurrence time/location/cancellation is supported, but moving an anchored occurrence to another local date is not. Preparation suggestions do not auto-add workload. Browser visual verification was blocked by the available browser/native-window controls; the API/build/domain walkthrough is verified and a manual UI walkthrough remains required. No Pass 4/5/6 work was started.

## Pass 3.5 — Local AI intelligence overhaul

The former generative-model prohibition is superseded by local operation without paid inference, subscriptions, API keys or mandatory cloud AI. The existing web/Node application remains; desktop conversion and advanced Pass 4 coaching are outside this pass.

- [x] Inspect official runtime/model requirements and licenses; install a trusted Windows Ollama distribution, configure local-only operation and provide automated model setup/launch checks.
- [x] Implement one reusable typed inference boundary with loopback enforcement, constrained JSON, Zod validation, bounded queue/context/output, deadlines, cancellation and idle reuse/unloading.
- [x] Route primary conversation interpretation and scoped action extraction through local AI while retaining structured dialogue, shared services, confirmation, undo, revision/semester checks and deterministic fallback.
- [x] Use semantic selection for grounded academic explanations and bounded natural introductions; preserve authoritative result/review text.
- [x] Add page/row-aware document prompts, focused metadata/assessment/activity tasks, complete overlapping chunk coverage, source validation, nullable facts and editable explicit confirmation.
- [x] Complete real model comparison against conversational and syllabus baselines, document failures and performance, fix significant regressions and verify integrated workflows.
- [x] Complete final build/tests/adaptation smoke and demonstrate the rendered local application with preserved student data.

See [Pass 3.5 results](docs/PASS35_RESULTS.md) for implementation and measured results. Checked implementation items do not establish unrestricted comprehension or extraction accuracy.

Implemented November 30, 2026. Official signed Ollama 0.40.19 and four quantized model candidates were installed/tested; Qwen2.5 7B Q4_K_M is the shared default after LFM3's inadequate action completion. One-command development startup was exercised. The 26-case comparison completed 10/10 requested actions with Qwen versus 5/10 deterministic and 1/10 LFM3, with zero unintended writes/incorrect automatic actions. Contextual scenarios passed 24/24 versus 9/24 deterministic; existing dialogues passed 9/9 (37 turns). Six affected read scenarios passed after constraining academic answers to actual fact IDs. Final build, 95/95 tests and the required isolated HTTP adaptation smoke passed. A copied-store preservation check retained all original records; original database bytes/hash are unchanged.

Six-outline scripted hybrid extraction detected 58/58 annotated components versus 52/58 baseline, with zero versus two extras; deadline fields were correct for 57/58 versus 50/58, including annotated unknowns. These development reruns are not blind accuracy estimates. A separate rendered UBC import found 4/5 components, mislabelled the title and needed activity cleanup. Manual correction, source review, explicit class protection, atomic save, refreshed assistant facts and return to the existing test calendar were demonstrated. Missing dates/percentages stayed unknown; office hours stayed optional. Remaining work includes extraction repeatability, wrapped dates, metadata/activity relationships and review usability; OCR/DOCX, microphone quality, desktop packaging and advanced coaching remain outside this pass. Full performance, source provenance, model licenses and limitations are in the report.

## Pass 3.7 — Reuse, simplification and conversation reliability

- [x] Make library and algorithm evaluation, partial reuse, conventional software and measured AI value permanent development requirements.
- [x] Reproduce failure modes against the committed baseline and test the repair against the shared Store. Remove similarity-only briefing fallback and date-only commitment matching. Provide grounded capability answers and constrain ambiguous or unsupported removals.
- [x] Review a resolved academic cancellation with its actual class and date. Verify confirmation changes one occurrence and preserves other occurrences, commitments, grades and logs.
- [x] Exercise model-free source lookup and compare PDF.js against Xberg on two public outlines. Keep PDF.js, remove the unused PDF wrapper and retain editable review with evidence.
- [x] Test pretrained FunctionGemma locally and record adoption decisions for runtimes, NLU and document candidates. Keep models optional.
- [x] Add opt-in local diagnosis of interpretation, inference, validation and actual changes.
- [ ] Expand unseen multi-turn qualification on the installed optional model and add a source-labeled assignment or rubric with conditional grading. Prioritize measured regressions before considering a wider interpreter or parser replacement.

See the [Pass 3.7 checkpoint](docs/PASS37_CHECKPOINT.md) for the baseline, measurements, candidate decisions and next experiment.

## Pass 3.8 — Practical intelligence and Fall 2026 simulation

- [x] Use a shared server clock with isolated profiles and persisted simulation controls.
- [x] Assemble the McMaster demo through the reviewed import and scheduling services. Preserve the old demo and verify an offline recreation from reviewed sources.
- [x] Preserve chat context for dates, commitment creation, clarification and cancellation. Put typed input and action review in the same conversation. Verify that a standalone date resolves an already authorized cancellation against the saved candidates without another inference call.
- [x] Exercise Qwen3.5 2B against genuine course data. Keep clear planner requests on validated deterministic paths and retain supplementary local inference.

[Pass 3.8 checkpoint](docs/PASS38_CHECKPOINT.md) records the selected sections, source decisions, practical checks and model limits.

## Pass 4 — Constructive resistance and proactive accountability

**Outcome:** Mr. Motion helps students make informed academic decisions and closes the Plan → Act → Reflect → Adapt loop.

- [ ] Define explainable risk from deadlines/weights, preparation/adherence, performance versus goals, recovery capacity, available time, repeated postponement, difficulty and confidence. Expose missing evidence and uncertainty; do not equate an unrecorded grade with proven failure.
- [ ] Add the minimum durable facts needed to distinguish planned, partial/completed, missed, postponed and unreported work and to count postponements. Do not defer this evidence requirement to Pass 5 or infer it from prose proposal reasons.
- [ ] Negotiate feasible alternatives proportionately; recognize illness/rest/responsibilities and challenge impossible goals. Honor an informed final refusal and accurately show remaining risk.
- [ ] Deliver morning priorities, evening reporting and weekly reflection using shared state. Add timing, quiet/dismissal controls and deduplication without introducing a background service unless demonstrated necessary. Recognize improvement and success.

**Acceptance:** scenario pairs show different responses for an easy move, repeated avoidance, imminent high-weight exam, legitimate rest and an impossible target. Final informed cancellation is respected. Event end never creates completion or missed-work facts automatically. Weekly reflections cite actual records; proactive prompts respect timing and dismissal across reloads. Shared-state tests verify reports, negotiation and adaptation.

**Demo:** negotiate a shorter calculus session, accept a final cancellation with an honest recovery plan, then perform an evening check-in and a weekly reflection.

## Pass 5 — Persistent personal learning

**Outcome:** interpretation and scheduling improve for the individual student, with inspectable knowledge.

- [ ] Persist explicit preferences, vocabulary/aliases, strengths/weaknesses, favored durations/times, recurring commitments, corrections and suggestion outcomes. Reuse conversation and accountability facts from earlier passes.
- [ ] Distinguish explicit statements from inferred patterns with provenance, scope, uncertainty and applicable expiry. Use repeated observations to propose a preference; do not silently enforce an inference.
- [ ] Build “What Mr. Motion knows about you” with inspect/edit/delete and clear effects on interpretation and scheduling. Support corrections and conflicts without losing original academic history.

**Acceptance:** “the boys,” “no study after work” and morning-math preferences survive restart and affect appropriate future requests. Repeated Friday postponement produces an explainable suggestion; a rejected suggestion does not become a restriction. Editing/removing knowledge changes subsequent behavior and derived caches; deleting knowledge leaves academic logs intact. Migrations preserve prior data and semester scope.

**Demo:** teach an alias/preference, observe its use, correct it and remove it from the knowledge interface.

## Pass 6 — Voice, personality and visual cohesion

**Outcome:** the existing character communicates naturally and accessibly, with expression grounded in real events.

- [ ] Compare Kokoro, Piper and any stronger suitable local alternative on actual dialogue, names/numbers, intelligibility, expression, first-audio latency, RAM/download size, Windows packaging and licenses. Evaluate speech recognition with typed parity. Keep reasoning independent of speech technology.
- [ ] Implement acceptable local natural speech, or an original expressive syllable/chirp voice synchronized with readable dialogue if speech quality is insufficient. Offer both modes when useful; support mute, interruption, replay and denied/unavailable audio.
- [ ] Tie expressions to meaningful events, not generic mutations. Preserve the recognizable character and draggable placement; improve keyboard access, readable conversation, responsive layout and reduced motion.

**Acceptance:** spoken and typed versions of the same requests produce equivalent actions; no voice path owns scheduling state. Audio failure preserves the full typed experience. Listening/speaking/concern/success states correspond to actual activity, and interrupted speech stops promptly. Record comparative listening and device results rather than asserting quality from a model name.

**Demo:** a complete spoken briefing → interrupted request → clarified action → evening reflection, followed by the same workflow with audio disabled.

## Regression and progress discipline

For each pass, record completed criteria, changed contracts/migrations, checks and demonstrations, known failures and the next concrete task here. No separate task bureaucracy is needed.

Grow scenario fixtures containing initial context/date/timezone, conversation turns, expected interpretation or clarification, expected service effects and prohibited mutations. Include informal and indirect language, profanity, spelling/transcription errors, negation, corrections, conflicting records, ambiguous times, DST, topic shifts, multi-action requests and unsupported requests. Split evaluation by scenario/paraphrase family so near-duplicate training sentences do not inflate results.

Report action/entity correctness, clarification precision, completed multi-turn tasks and unintended mutations separately. Track latency and memory on named hardware. Pass 1 sets and records numerical comprehension targets after measuring the baseline and before choosing the winning approach; do not invent an accuracy claim now. For explicit negative/ambiguous/hypothetical safety scenarios, require zero unintended academic writes. When retiring legacy tests, retain the useful domain assertion or explain why the behavior is deliberately replaced.

Pass 3.5 is implemented and verified within the documented limits. Start Pass 4 only when authorized, using the shared local intelligence and deterministic academic facts/engine for explainable accountability.
