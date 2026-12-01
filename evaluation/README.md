# Assistant evaluation

Run `npm run eval:nlp` for component comparison and `npm run eval:local` for raw compatibility-router outputs. `npm test` includes the service-backed behavior corpus in `behavior.json`, action-boundary tests, isolated HTTP checks and preserved academic regressions.

`corpus.json` separates 24 development examples from 16 held-out phrasings across six intent families, plus four dates and three named-person probes. The requested challenging phrases are deliberately included. This small authored diagnostic is not a representative student population or a blind production benchmark. Similarities between related train/test intents remain; expand by independent scenario families in Pass 2. Do not tune these examples and then describe them as unseen.

`compare.mjs` trains a wink Naive Bayes classifier on development text only, compares nearest fuzzy examples and nearest MiniLM embeddings, and records actual predictions. It separately probes Chrono dates, Compromise people and wink entities/negation. `results.json` records outputs, timing, CPU/runtime and end-of-process RSS. Classification is not action authorization: “grade” for “bombed my midterm” identifies a topic, not a numeric grade. “clarify” includes uncertain, corrective and incomplete requests. No candidate here resolves dialogue or calendar entities by itself.

`local-baseline.json` records raw router output against the actual seeded context; it does not invoke services and cannot measure writes or controller guards. `behavior.json` is a separate supported-behavior regression corpus (not a held-out benchmark). Its tests call the real controller and services, compare shared-state outcomes, confirm proposed actions and assert zero academic writes for explicit uncertainty, negation, hypotheticals and unmatched named events. Existing dialogue tests measure actual multi-turn completion and staleness/history protections.

`pdf-probe.json` records the installed parser's real page-wise text and table output on a synthetic prose syllabus. It found readable text and no tables, as expected for that fixture. This establishes API compatibility, not table-recognition accuracy. Rich document understanding needs the Pass 3 corpus.

The first `eval:nlp` run downloads `Xenova/all-MiniLM-L6-v2` quantized ONNX assets (about 23.7 MB cached files) into ignored `data/evaluation-models`. Only non-generative feature extraction runs. The app does not import the comparison script. Pass 2 now uses the selected local encoder through its production language module; run `npm run setup:nlp` before full semantic evaluation. Model weights/caches and student text are not committed; use only authored examples here. See [Pass 1 results](../docs/PASS1_RESULTS.md) for measurements, selected direction, licenses and limits.

## Pass 2 integrated evaluation

Run `npm run setup:nlp`, then `npm run eval:brain`. The driver runs component probes, three end-to-end corpora and acceptance dialogues sequentially. Each scenario creates isolated temporary data and upload paths and calls the real controller and shared services. The runtime never downloads weights on a conversation turn. Setup verifies the four cached assets against `model-assets.json`; caches, logs, student records and uploaded fixtures remain ignored.

- `pass2-components.json` / `pass2-component-results.json`: 38 intent phrasings across 19 families, eight dates, six time ranges and six bounded course references. Intent retrieval alone is diagnostic, not permission to execute.
- `pass2-corpus.json` / `pass2-results.json`: 34 development challenge cases, including actions, incomplete requests, problem suggestions, refusal and safety cases.
- `pass2-heldout.json` / `pass2-heldout-results.json`: 24 initially unseen end-to-end phrasings. Once failures informed fixes, the reruns became regression evidence.
- `pass2-safety-heldout.json` / `pass2-safety-heldout-results.json`: twelve additional initially unseen negation, preservation and uncertainty phrases. The original four unsafe cancellations are preserved in `pass2-safety-heldout-initial-results.json`.
- `pass2-dialogues.json` / `pass2-dialogue-results.json`: nine acceptance workflows, 37 turns, covering selection/correction/cancel/undo, short hours/date corrections, goal investigation/weekends/approval, interruption/restart, partial/missed check-in/recovery/briefing, compound edits, deadline correction, hypothetical ambiguity and same-time moves. Success requires final domain state and history preservation.

Actions are scored against actual saved fields/IDs, proposal semantics and read ranges, with protected state assertions. Clarification requires a real retained missing-slot/candidate decision plus the expected focused question; generic fallback does not pass. Suggestions/refusals are separate. Clarification totals describe the labelled incomplete cases, not population-wide precision. Academic snapshots and revisions must remain unchanged on negative/uncertain/hypothetical safety cases. Controller conversation metadata may persist separately. The driver fails below 85% labelled action/entity correctness, on any incorrect automatic action/unintended safety write, missing targeted responses, or an incomplete dialogue.

`pass2-development-initial-results.json`, `pass2-heldout-initial-results.json` and `pass2-safety-heldout-initial-results.json` retain early outputs. The original clarification scorer was too permissive: generic help containing a word such as day/grade could pass. Its old clarification totals are invalid comprehension evidence. `pass2-heldout-field-validation-results.json` preserves the later study-shift/work-shift misroute caught by strengthened effect assertions. The final scorer and production fixes are described in [Pass 2 results](../docs/PASS2_RESULTS.md). Do not call tuned reruns fresh held-out accuracy or generalize this small authored corpus to unrestricted student language.

Results include real per-case timing, first-turn load, median/p95 and end-of-process RSS on the recorded CPU/runtime. RSS measures the whole process, not incremental encoder memory; end-to-end latency includes validation, persistence and scheduling. Timestamps are generated at execution; relative planner dates remain the explicit synthetic context date. No microphone/device performance is inferred from typed-text results.


## Pass 3 syllabus corpus

Run `node evaluation/download-syllabi.mjs`, `npm run probe:syllabus`, then `npm run eval:syllabus`. Downloaded PDFs and full extracted source text stay in ignored `data/syllabus-corpus`; only links, hashes, derived fact annotations and field results are committed. The downloader rejects upstream hash changes until reviewed. `syllabus-sources.json` separates the three development sources from three initially held-out sources; fixes informed by held-out failures make the later all-document run a regression, not a fresh blind evaluation.

`pass3-heldout-initial-results.json` preserves the original failure evidence. `pass3-all-results.json` reports detection, matched date/weight fields (including unknown=null), course codes, annotated complete recurrence groups, office-entry counts, latency and a review-effort proxy. Unmatched date-bearing rows are separate from wrong dates among matched records: an unmatched row may be a legitimate separate paper deadline whose grading relationship still requires review. No calibrated confidence or population-level comprehension claim is made. `pass3-parser-comparison.json` records actual pdf-parse text/table versus PDF.js geometry probes. Source/page geometry and source text remain in the local probe outputs, not redistributed PDFs.

Current Pass 2 regression reruns are preserved as `pass3-brain-*.json`, leaving prior Pass 2 results intact. See [Pass 3 results](../docs/PASS3_RESULTS.md) for document-level failures, migration, verification limits and the manual end-to-end demonstration.

## Pass 3.5 local inference

Run `npm run setup:ai` first. Run the following sequentially with the selected model idle elsewhere; every conversation scenario opens an isolated temporary database. Set `MOTION_AI=off` to compare the retained deterministic controller. Set `MOTION_AI_MODEL=lfm3:1.7b-q4_K_M` for the installed first-choice model comparison; the default is `qwen2.5:7b`. In PowerShell, environment assignments use `$env:NAME='value'`.

```sh
node --import tsx evaluation/pass35-conversation.ts
node --import tsx evaluation/pass35-followups.ts
node --import tsx evaluation/pass2-dialogues.ts
node evaluation/pass35-runtime.mjs
node --import tsx evaluation/pass35-preservation.ts
```

Use `PASS35_CONVERSATION_OUTPUT`, `FOLLOWUP_OUTPUT` and `DIALOGUE_EVAL_OUTPUT` to preserve a named comparison instead of replacing the default output. Historical `npm run eval:brain` defaults to AI off so it does not silently change the meaning of old baseline reports.

Download public PDFs with `node evaluation/download-syllabi.mjs`; the checksummed extra UBC source is in `pass35-syllabus-sources.json`. `SYLLABUS_SOURCES` accepts comma-separated source IDs; unavailable/changed sources are reported and excluded from accuracy, never replaced silently. `node --import tsx evaluation/pass35-syllabus.ts --compare` compares baseline/plain/layout/focused/hybrid methods; the default evaluates baseline and hybrid. `SYLLABUS_VARIANTS` selects a subset and `PASS35_SYLLABUS_OUTPUT` selects the output path. Full PDFs/text/drafts stay ignored. Run `node evaluation/summarize-pass35.mjs` to reproduce the committed incremental final aggregation from its named source reports.

`pass35-conversation-final-results.json` measures actual actions, read tools/values, clarification and prohibited effects, not just classification. `pass35-followups-results.json` covers contextual approval/refusal, candidate corrections, interruptions, saved facts, named weekdays and retained fields. `pass35-dialogues-final-results.json` retains the nine established workflows. `pass35-runtime-results.json` records exact model/runtime, GPU and forced-CPU requests and raw process/GPU samples. Runtime probes are small prompts, not full conversation/document latency. `pass35-syllabus-final-results.json` retains source hashes and per-row run provenance; null fields score only when annotated unknown, office counts do not score every person/time relationship, and missing/flagged counts are review-effort proxies. These authored sets were repeatedly used for fixes and are regression evidence, not blind population accuracy. See [Pass 3.5 results](../docs/PASS35_RESULTS.md) for failures, method boundaries and the installed environment.
