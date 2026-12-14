> Historical pre-pivot report (November 2026) — retained for provenance. The conversational NLP runtime (MiniLM, Compromise, `conversation/language.ts`) was retired in the post-pivot Pass 1 ([DETERMINISTIC_PIVOT.md](DETERMINISTIC_PIVOT.md)). For current direction and implemented behavior, see [AGENTS.md](../AGENTS.md), [ROADMAP.md](../ROADMAP.md), and [CONTRACTS.md](../CONTRACTS.md).

# Pass 2 — Mr. Motion's conversational brain

Implemented November 29; final verification November 30, 2026. This pass builds on Pass 1's shared services and local NLP evaluation. No generative model, external reasoning endpoint, student-data reset, destructive Git operation or alternate scheduler was introduced.

## Implementation

`conversation/language.ts` retrieves intent candidates with the evaluated MiniLM sentence encoder, analyzes grammar/people/numbers with Compromise, recognizes dates with Chrono and matches only real application records with fast-fuzzy. Similarities are ranking signals, not probabilities or permission to write. Grammatical request/fact evidence, negation, uncertainty, questions and hypothetical handling run before actions. Explicit entity type and source/destination information take precedence over a semantic near-neighbor.

`capabilities.ts` and `slots.ts` collect and validate service inputs. `matching.ts` ranks real record labels and noun roles; `dialogue.ts` resolves selections/corrections, `goalDialogue.ts` investigates alternatives, and `serviceActions.ts` validates and executes shared capabilities. `planningIntent.ts` constructs structured scheduling requests; `simulation.ts` evaluates changes on copies. The controller owns serialization, durable dialogue, request journals, server-held confirmations and outcome reporting. The existing check-in and compatibility action modules remain useful service adapters, rather than a separate assistant or planner.

Responses contain grounded text, optional cards and diagnostic `data.understanding` (candidates, cosine score/margin, entities, grammatical negation, certainty, urgency, decision and tone). This is an extension point for later expression/coaching work, not a generative reasoning trace. The UI displays action feedback alongside cards, distinguishes simulations, and offers a file attachment control and extracted-text review.

### Libraries and model

| Component | Version/model | Use and reason |
|---|---|---|
| Transformers.js | 4.3.2 | Local CPU feature extraction; no decoder or generated language |
| MiniLM | `Xenova/all-MiniLM-L6-v2`, q8 | Best measured Pass 1 retrieval candidate; compact local encoder |
| Compromise | 14.21.0 | People, numbers, verb structure, infinitives and negation |
| Chrono | 2.10.3 | Relative/absolute dates and date ranges anchored to planner `today` |
| fast-fuzzy | 1.12.0 | Bounded record-name/typo matching with ties left unresolved |
| Zod | 4.6.7 | The same service schemas at HTTP and assistant boundaries |

The encoder's four assets total **23,685,047 bytes**. Setup and runtime verify the Pass 1 SHA-256 manifest; runtime loads only local files and never downloads a model during a conversation. Missing/mismatched assets select a conservative lexical fallback, visible in `/api/health.nlp`; full semantic behavior requires `npm run setup:nlp`. Compromise/Chrono are MIT, fast-fuzzy ISC, and Transformers.js/MiniLM Apache-2.0. Primary documentation: [Transformers.js local loading](https://huggingface.co/docs/transformers.js/api/utils/hub), [Compromise](https://github.com/spencermountain/compromise), [Chrono](https://github.com/wanasit/chrono), [fast-fuzzy](https://github.com/EthanRutherford/fast-fuzzy), [MiniLM card](https://huggingface.co/Xenova/all-MiniLM-L6-v2).

The existing wink negation candidate was also probed against four difficult clauses during this pass. It propagated “never intended” through a cancellation clause, but missed the action's negation in a comma-separated “Don't, under any circumstances, remove…” and did not interpret preservation/indecision. That did not justify another runtime NLP dependency. The implementation instead uses the original Compromise verb analysis (reparsing a fragment can lose its grammatical tags), preservation/uncertainty checks and explicit authorization evidence. Rules here constrain effects and extract fields; they are not the sole intent classifier.

## Dialogue and action policy

- Dialogue retains collected slots, missing fields, selected/candidate records, the active goal discussion, suspended forms, paused check-ins, recent record references, import source text and offered proposals. Forms can resume after an interruption or process restart. Named disambiguation can finish the original request directly; ordinal/“other one” selection supports reviewing a candidate before acting.
- Short hours retain a pending commitment. Party context can resolve eight to 20:00, which is stated before asking for the end; ambiguous meeting hours ask AM/PM. A corrected date preserves the time. Shared timezone conversion rejects nonexistent DST wall times and asks about repeated times.
- Clear reversible edits execute directly. Missing/ambiguous facts produce focused questions. Dissatisfaction investigates workload, days or duration without saving a goal. Deadline edits, term changes, document replacement/removal and study-history reporting retain appropriate review. Major schedule application always retains its separate approval gate. A short “yes” can approve the concrete proposal just offered; unrelated topics invalidate that conversational offer, and stale proposals regenerate.
- Weekend goal discussion identifies the relevant course, compares the alternative through the allocator, reports remaining unscheduled demand and identifies a deadline before the next weekend. Accepting weekends saves **that course's** explicit `studyWeekdays`, retaining grade/weekly-minute targets, other course settings and shared availability. Missing physical availability is requested rather than invented. Subsequent generation, edits and recovery honor the same stored constraint.
- Compound requests run validated shared actions in sequence, retain unresolved work and expose completed steps/partial failure. They are not an all-services database transaction. The latest proposal is authoritative; earlier edit proposals may become stale. Recent request IDs are bound to their exact input and journaled before execution. Completed retries return the recorded result; interrupted retries stop for inspection instead of duplicating a possible prior write.
- Undo compares only the original edit's changed records/profile fields, validates restored availability, preserves unrelated later edits, IDs, immutable document blobs, sessions and logs, and previews necessary reconciliation. A changed affected record causes a conflict with an explanation. Undo covers the latest reversible edit for ten minutes; it does not erase study-history reports, semester changes or an applied schedule. Those consequential actions clear the previous undo offer.
- Simulations use a cloned context, the same commitment/availability/goal helpers and the same allocator. They can remove/move commitments, compare availability/goal days, or evaluate structured study moves without saving a proposal, academic revision or database bytes. Conversational turns may separately persist dialogue state; that is not an academic mutation.

Conversation state lives in the optional `conversations` field of the existing v2 Store envelope, not browser student storage or another database. Entries expire after 30 idle minutes, confirmations/undo after ten minutes; at most 100 conversations, 20 messages, three suspended forms and ten recent request receipts are retained. Expiry is checked/pruned on access/write, without a background service. Semester changes invalidate prior dialogue. Single-writer deployment remains required.

## Capability inventory and executable evidence

The audit checked the mounted `App`, `Editors`, `Planner`, `StudySession` and `VoiceExperience`, all shared services, and preserved action adapters. There are **26 public services and three assistant-internal services**. Each meaningful academic manual operation has a conversational route. Visual navigation, character position, elapsed-time presentation and unsaved manual form buffers remain UI concerns; elapsed time never creates study results.

| Capability | Shared service(s) / boundary | Executable evidence |
|---|---|---|
| Current academic context, goals, deadlines and grades | `getStudentContext` / overview | `voice.test.ts` read tools; language corpus |
| Calendar day/range/week | `getSchedule` | Language corpora, source/destination and rendered calendar checks |
| Morning priorities | `getDailyBriefing` | Check-in dialogue evaluation → refreshed briefing; adaptation smoke |
| Academic progress | `getAcademicProgress` | Interruption/resumption tests and held-out queries |
| Name, preferred minutes and study time | `updateStudentProfile` | Profile edits, duration correction and compound retry tests |
| New/edit course, code/name/color, difficulty/confidence/target | `saveCourse` | Persistent interrupted course form; course-field editing scenarios |
| New/edit assessment, title/date/weight and paired times | `saveAssessment` | Assessment creation/deadline correction, service contract/time tests |
| Grade and weighted course-grade update | `recordGrade` | Held-out score/entity assertions; HTTP and domain regressions |
| Weekly/grade goal and course study days | `updateAcademicGoal` | Goal negotiation, partial patch, persistence, allocation and undo tests |
| Availability set/add/subtract/clear and copy Monday | `updateAvailability` | Range-control/copy parity test and legacy availability adapter tests |
| New commitment | `addCommitment` | Short-hour/date-correction dialogue; rendered shared event |
| Move/resize/rename commitment | `editCommitment` | Preserved source/destination scenarios; same-time and missing-destination dialogue |
| Cancel commitment | `removeCommitment` | Named/candidate correction tests and rendered cancel/undo |
| Actual study, missed/partial/ahead reports | `logStudySession` | Existing tool/adaptation scenarios; manual parity test |
| Multi-turn evening check-in and confidence | `submitCheckIn` | Pause/resume, full check-in dialogue, HTTP check-in → approval → refreshed context |
| Initial plan | `generateSemesterPlan` | Empty-term/manual onboarding preservation and plan lifecycle tests |
| Adaptation, exception scope and exact freed slot | `previewScheduleChanges` | Structured exclusions, dependent compound action and pinned move tests |
| Review/approve/stale regeneration | `applyScheduleChanges` | Bound confirmations, short proposal approval and adaptation smoke |
| Read-only hypothetical | `simulateScheduleChanges` | Commitment/availability/goal copies, database-byte equality and safety cases |
| List/create/select/edit semester | `listSemesters`, `createSemester`, `selectSemester`, `updateSemester` | Semester lifecycle, stale header, restart/isolation and range preservation tests |
| Local PDF upload/extracted-source review | `importSyllabus` | Conversational attachment/review test; preserved manual PDF workflow |
| Attach/rename/replace course documents | `saveDocument` | Document parity and immutable-blob restart tests |
| Remove document | `removeDocument` | Reviewed removal and conflict-aware undo test |
| Read/download documents | Context plus existing `/api/documents/:id` | Document listing/link assertions and rendered manual library |
| Durable bounded dialogue | Internal `getConversation`, `saveConversation` | Restart, expiry, interrupted request and semester-invalidated context tests |
| Reversible edit restoration | Internal `undoAcademicEdit` | Intervening edit, same-record conflict, history and compound undo tests |

The three internal service endpoints reject public HTTP calls. Assistant confirmations cannot substitute arbitrary service names/inputs. Natural course/assessment/semester deletion is explicitly unsupported because no corresponding meaningful manual deletion exists; document removal is supported.

## Evaluation and verification

Evaluation sources and complete per-case outputs are saved in `evaluation/pass2-*`. The 34-case development challenge was expanded during implementation. A separate 24-case end-to-end set and 38-intent/8-date/6-time/6-entity component set were held out when first run. A further twelve safety phrasings exposed additional failures. Once failures informed fixes, reruns are **regression results**, not fresh held-out accuracy. The nine 37-turn acceptance dialogues require final domain outcomes/history preservation; a question alone does not count as task completion.

Initial end-to-end testing exposed a passive-negation cancellation; the additional safety set initially caused four unintended cancellations. Their original outputs are retained in `pass2-heldout-initial-results.json` and `pass2-safety-heldout-initial-results.json`. Stricter field assertions later caught “shift calculus study” selecting a work-shift record; `pass2-heldout-field-validation-results.json` retains that failure, and noun-role/record matching now distinguishes the verb from the event. An early substring-based clarification scorer also mistakenly counted generic help that happened to contain “day” or “grade.” The final scorer requires an actual retained missing-slot/candidate dialogue state; suggestions and refusals are separate. Actions require actual saved fields/IDs or exact read ranges, not just a tool name. Do not interpret the original scorer's clarification totals as valid comprehension evidence.

Final measured regression results are below. The component encoder scored **30/38 intent probes across 19 families (78.9%)**, with **8/8 dates, 6/6 time ranges and 6/6 bounded course resolutions** on this small set. This is why grammar, contextual records, policy and clarification are necessary around retrieval. No claim of unrestricted language comprehension or statistical population accuracy is made.

| Final integrated set | Cases | Actions | Labelled entity/field checks | Targeted clarifications | Safety writes | Incorrect automatic actions |
|---|---:|---:|---:|---:|---:|---:|
| Development | 34/34 | 20/20 | 11/11 | 3/3 | 0/10 | 0 |
| Initially held-out end-to-end (now regression) | 24/24 | 15/15 | 7/7 | 3/3 | 0/6 | 0 |
| Additional safety (now regression) | 12/12 | -- | -- | -- | 0/12 | 0 |

The development set also includes one correctly handled problem suggestion and one refusal. Nine multi-turn workflows completed **9/9 across 37 turns**. The driver passed its >=85% labelled action/entity target and zero incorrect-action/safety-write target. Across the 70 final cases, **35/35 actions**, **18/18 labelled entity/field checks** and **6/6 targeted clarifications** passed; **0/28 safety cases wrote academic data**. These categories overlap and must not be summed into independent samples. Clarification counts assess the labelled incomplete requests, not population-wide precision.

| CPU end-to-end run | First turn (ms) | Median (ms) | p95 (ms) | Whole-process RSS (MiB) |
|---|---:|---:|---:|---:|
| Development | 995.3 | 67.0 | 442.5 | 474.0 |
| End-to-end regression | 997.1 | 61.0 | 313.7 | 587.1 |
| Safety regression | 841.8 | 45.7 | 841.8 | 467.0 |

Final validation: `npm run setup:nlp`, `npm run build`, `npm test` (**63/63**, no skips), `node --import tsx tests/adaptation-smoke.ts`, and `npm run eval:brain` all passed. The smoke check includes isolated HTTP check-in -> rejected unapproved major change -> approved application -> refreshed context and briefing. Git whitespace checks passed. No pre-existing failing test was observed.

Measurements use Windows, Node 22.23.4, AMD Ryzen 5 5600X. End-to-end timings include Store writes, validation and scheduling. RSS is whole-process memory after the evaluation, not incremental encoder RAM. First-turn loading and warmed turns are reported separately. Live microphone recognition and audio-device behavior were not exercised; typed messages and browser transcripts use the same endpoint, and listener lifecycle regressions remain.

## Manual demonstration

1. Run `npm ci`, `npm run setup:nlp`, then `npm run dev`. For another demo process, set distinct `DB_PATH`, `UPLOAD_DIR` and `PORT`; never open the student's database with two writers. The seed's planner date is October 19, 2026.
2. In Mr. Motion, add “a meeting with Rob tomorrow from 1 PM to 2 PM” and “a meeting with Pat tomorrow from 3 PM to 4 PM.” Say “My meeting's cancelled,” “the first one,” “Nah, the other one,” “Cancel it,” then “undo.” Inspect both shared calendar records and the pending schedule proposal.
3. Say “Set my calculus goal to five hours per week.” Then “This five hours a week thing isn't working,” “During the week,” and “Weekends sound good.” Read capacity/deadline feedback, then approve the concrete schedule. Inspect Calculus's study days and verify other course settings/availability were retained.
4. Try “I have a party Friday,” “Eight,” “Actually Saturday,” “until ten.” Try “They pushed my meeting with Rob back,” then “next week, same time.” Supply another identifying detail if several records match.
5. Ask “What if I cancelled the meeting with Rob?” and “Don't cancel my meeting.” Academic records/revision must stay unchanged. Ask “Move tonight's studying to the weekend, except calculus” and review the real proposal before approval.
6. Start Check-in, report actual partial/missed work, interrupt with a progress question, then “resume check-in.” Save reviewed reports, approve recovery and ask for a briefing. Elapsed timer time never creates a report.
7. Use Attach file with a synthetic text PDF and “Review this syllabus.” Inspect extracted text; choose/create a course and provide reviewed facts through the same course/assessment forms. Missing dates/weights stay unknown. Documents can be listed, downloaded, renamed, replaced or removed through shared services.

The rendered walkthrough used isolated database/uploads at port 3025: calendar/character, typed creation, ambiguity, first/other selection, cancellation, restoration, goal discussion, proposal application, simulation and reload. Final verification observed Calculus's Saturday/Sunday study rule in Courses after reload, all seven shared availability days, other courses' unrestricted day rules, four retained study logs, four commitments and twelve assessments. The deadline-before-weekend warning and 274 unscheduled minutes were visible before approval; applying the real proposal updated the shared calendar.

A synthetic text PDF was attached through the actual chooser, its extracted text expanded, an existing course selected, a reviewed title supplied, and the document saved. The assistant's document list rendered a working local download link. No course or assessment facts were inferred from the PDF. A long response covered Send in the narrow browser view; the focused transcript/bubble layout fix was rebuilt and pointer submission verified with a grounded progress reply. Existing narrow-screen calendar overflow remains. Live microphone/audio-device behavior was not tested.

## Limits and next pass

- This is bounded academic dialogue, not arbitrary reasoning. Raw intent retrieval still confuses some score/study, plan/goal and move/cancel paraphrases. Difficult slang, unusual constructions and unnamed records can need clarification. Safety guards can decline a legitimate request when negation scope is unclear.
- Long compound narratives are not generally decomposed; the supported clause forms run up to five steps. All-services atomicity is not claimed. Request journals cover the latest ten IDs within the bounded conversation; an interrupted request is stopped for inspection rather than silently replayed.
- Undo restores a recent relevant edit, not an entire schedule/history timeline. It refuses affected-record conflicts and does not reverse immutable reports or term selection. Reconciliation may still need major approval.
- Goal study days are explicit academic controls. There is no learned personal vocabulary, persistent behavioral inference, user-memory manager or sophisticated risk negotiation. Those remain Passes 4/5.
- Syllabus extraction remains local text plus explicit review. No automatic assessment inference, table reasoning, OCR, recurring academic relationships or office-hour planning is claimed. Pass 3 should evaluate layout/table evidence, build varied extraction fixtures, preserve unknown facts and add source-backed academic relationships through these same services/dialogue boundaries.
- No speech synthesis/character redesign was undertaken. Browser speech availability remains platform-dependent, and narrow-screen calendar overflow remains an existing presentation limitation.

## Data compatibility and recovery

No academic migration/reset is required: the v2 envelope gains optional conversation metadata; goals/proposals gain optional structured controls. Legacy goal records with no `studyWeekdays` use all existing available days. Legacy v1/v2 preservation and immutable document tests remain. Completed/past sessions and logs are protected by the same engine/apply checks.

Before deployment, stop the database's sole API writer and copy the database and uploads together. To investigate rollback, start the older version against those **copies** with isolated `DB_PATH`/`UPLOAD_DIR`, verify IDs/terms/documents/logs, and choose recovery deliberately. Never reset a real database to seed data or restore an assistant undo snapshot as a whole database. The pass did not run a recovery/reset against student data.
