# Pass 1 repository audit

Audited the checked-out Pass 3.6 revision, including active server routes, typed services, UI entry points, development scripts, tests and documentation. The clean starting branch was two commits behind its locally known remote tracking ref. The pass was implemented on the checked-out code.

| Previously active path | Deterministic entry point |
|---|---|
| Ollama runtime, local model profiles, fallback encoder, language routing, dialogue, speech and progress status | Removed from startup, package dependencies, HTTP and browser. Health reports the engine. |
| Morning briefing, priority questions, deadlines, workload and progress | Command centre briefing, calendar and course pages. The shared engine provides priority, capacity and catch-up totals. |
| Evening flow, reports, confidence and check-in notes | Explicit check-in form, with a separate report form for current or past unreported study. |
| Cancellation, fixed commitments, personal time and freed-slot scheduling | Commitment review and removal, time-off review, exact session move and read-only what-if. |
| Course, study goal, grades, availability, preferences and term management | Existing editors and semester selector, with term details, grade entry and study target forms. |
| Course information, recurring classes, activity editing and optional attendance | Courses, calendar filters and the existing academic activity services. |
| Source upload, document questions, draft corrections and confirmed import | Editable PDF import, existing library/download controls and source text browsing with exact-phrase search. |
| Schedule simulation and consequential approval | Structured preview/what-if, all before/after rows, revision refresh, discard and explicit approval. |

The Store, allocation algorithm, layout extractor, existing import transaction and academic schemas were reusable. The old calendar showed the first four proposal changes and generated an initial plan with immediate approval. Plan generation now leads to full review. Commitment edits, study reports and allocation use the same service boundary. The optional academic occurrence workflows already used validated deterministic services and remain available through Courses.

The old conversational undo receipt depended on chat state. Time-off and commitment removal provide a reviewed reversal for current/future blocks. A reversal recalculates against current records. Document renames, grade corrections, course and goal edits use their existing record editors. Past study reports and applied schedules retain history protections.

The earlier semantic PDF interpretation supplied uncertain document facts and source passages. The deterministic extractor continues to identify supported fields and retains evidence; missing details are supplied during review. Source search quotes matching PDF rows and preserves previously saved source notes. Pass 2 should measure field coverage and review effort on varied layouts and add deterministic support where that evidence warrants it.
