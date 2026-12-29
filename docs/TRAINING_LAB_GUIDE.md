# Motion Training Lab — Developer Guide

The Training Lab is a **local development tool** for improving Motion's syllabus interpretation
with measured evidence. It is not part of the student app. It collects syllabi, records reviewed
ground truth, builds versioned datasets, trains small TF-IDF/logistic-regression models for
bounded tasks, evaluates them on held-out documents and manages model versions.

People, coding agents and scripts are equal operators. Every GUI action has a CLI or HTTP
equivalent. All three work on one store through the same core library (`training-lab/core/`).

Pass 15B adds **Review → Semantics** and seven experimental learning tasks. Use the
[academic semantic review protocol](ACADEMIC_SEMANTIC_REVIEW.md) for the complete vocabulary,
grading scenario input, external-model bundles and `train-all`. The original Records, Dates
and Sections tabs and their label definitions below remain available.

> The Lab never changes the production importer, the student `Store` or `data/db.json`. A
> promoted model is the Lab's *champion* only. Wiring a model into the app is a separate,
> deliberate pass that needs measured evidence.

## 1. Start

| Want | Command |
| --- | --- |
| GUI (Windows) | double-click `training-lab/Start Training Lab.bat` |
| GUI (macOS/Linux) | double-click `training-lab/start-lab.command`, or `npm run lab:start` |
| GUI dev mode (hot reload) | `node --import tsx training-lab/server.ts --dev` |
| CLI | `npm run lab -- <command> [options] [--json]` (same as `node --import tsx training-lab/cli.ts ...`) |
| Collector | `npm run lab:collect` (plans only), see §9 |

The launcher installs dependencies on first run, rebuilds the UI when sources changed
(`npm run lab:build` → `training-lab/dist/`, gitignored), starts the server on
`http://127.0.0.1:3101` and opens the browser. Running it a second time just opens the browser.
The server listens on loopback only.

The Lab opens in **Human Workspace**. Click **Quick Work** for the recommended pilot queue, or choose a job type, institution or syllabus. From an open job, use C to confirm, E to edit, and S to skip. Review My Contributions shows saved decisions and their history. Choose **Developer Workspace** to return to Progress, Corpus, Review, Training, Evaluation and Models. [Human Workspace and pilot](PASS_15C_HUMAN_WORKSPACE.md)

Environment:

| Variable | Default | Meaning |
| --- | --- | --- |
| `LAB_DIR` | `data/training-lab-2026` | Canonical active store root (gitignored). Tests and experiments use a temp dir. |
| `LAB_PORT` | `3101` | GUI/API port |
| `LAB_ACTOR` | — | Default `--actor` for CLI label writes |
| `LAB_EXTERNAL_INTERPRETER` | — | Command for the `external` candidate interpreter (§10) |

Requirements: Node 22.12+. No Python, GPU, network, paid API or generative model is needed;
only the optional collector uses the network.

## 2. Concepts

**Human contribution.** The Human Workspace writes revisioned decisions to `human/state.json` in the same Lab store. Each contribution preserves the original proposal and evidence, reviewer, corrected answer, provenance and split receipt. Its explicit date states carry open, announced-later, Registrar and other distinctions. Human decisions can be checked, disputed and undone without editing older developer annotations. The pilot artifacts live in `human/pilot.json` and `evaluations/`. `human export` returns only source-backed training-eligible decisions, and `dataset build --human-deadlines` can use validated deadline roles from the training split. [Review-to-experiment commands](PASS_15C_HUMAN_WORKSPACE.md)

**Document.** An imported PDF, DOCX or TXT file, identified by `docId` (the first 16 hex characters
of its sha256). Importing identical bytes again is idempotent and reports `duplicate`. Files are
never moved. Organization uses facets over metadata (institution, region, course code,
discipline, period, format, status, source kind, tags). Every metadata value records whether it
was `inferred` by the Lab or `confirmed` by an operator.

**Interpretation.** The output of a *candidate interpreter* for a document. The default is
`motion-deterministic`, which calls the production `importSyllabus` unchanged. It is stored per
interpreter version.

**Annotation.** The reviewed ground truth for a document. It holds:
- `records`, one per extracted fact. Kinds: `identity`, `assessment`, `group`, `gradingPolicy`,
  `contact`, `activity`, `exception`.
- per-field status: `pending`, `approved`, `corrected` or `ambiguous`.
- `coverage` per kind: an operator confirmed nothing of that kind is missing.
- explicit `sections` and `dateMentions` labels.
- `flags`, a revision number `rev`, and an append-only history (`annotation.log.jsonl`).

**Document status:**
- `complete`: every kind's coverage is confirmed and no field is pending.
- `in-progress`: some review has happened.
- `unreviewed`: no review yet.
- `flagged`: an unresolved flag exists.

**Actors and verification.** Every write is attributed to an actor `TYPE:ID`:

| Actor type | Can verify? | Notes |
| --- | --- | --- |
| `human` | yes (default mode `verify`) | |
| `agent` | yes, only with `--mode verify` (default `propose`) | development agents |
| `automatic` | never | interpreter output, collector |
| `external-ai` | never | batch imports from another AI. These are always proposals. |
| `legacy-fixture` | never | the hand-annotated fixtures in `evaluation/`, added as independent *checks* |

A record's verification level is derived, never typed in:
- `proposed`: no verifying actor has confirmed the current value.
- `verified`: at least one human or agent confirmed it.
- `independently-validated`: two distinct verifying actors confirmed it, or one did and a
  legacy-fixture check agrees.
- `disputed`: a later verifying actor changed a value someone had verified, or a check disagrees.

In propose mode, an approval becomes a *check*, a correction stays `pending`, and a deletion becomes
`proposedDeletion`. AI output can therefore never become verified on its own.

**Label policy.** This decides which labels enter a dataset. The default is
`{minVerification: 'verified', requireHuman: false}`. A dataset manifest always reports its actor
mix and verification mix, so agent-verified data is never presented as human-verified.

**Tasks.** The bounded ML problems:
- `date-role`: each date mention in the source rows is `deadline` (a graded item is due or takes
  place), `release` (made available), `teaching-schedule` (class, week, term or no-class dates) or
  `other`.
  - The gold label is the explicit mention label if present. Otherwise it can come from a verified
    `dueDate` or `releaseDate` with overlapping evidence or a title in context, or from an activity
    or exception date. Unmatched weekly schedule mentions stay unlabeled. Other unmatched mentions
    can inherit `other` when assessment, activity, exception and group coverage is confirmed.
  - The baseline applies the same derivation to the interpreter's original output.
- `section-kind`: each heading block is labelled `course-info | contacts | schedule | assessments |
  grading-policy | topics-readings | policies-admin | other`. Labels come only from explicit
  review. The baseline is an ordered keyword rule.
- `entity-kind`, `assessment-type`, `teaching-type`, `grading-kind`, `relationship-kind`,
  `reconciliation` and `completeness` use source-backed semantic review. Each task records the
  original candidate, the verified label and the reviewer provenance in its dataset.

**Splits.** Documents are grouped (union-find) by identical file, by same institution and course
code, and by template similarity (MinHash Jaccard ≥ `templateThreshold`, default 0.7, in
`lab.json`). Groups are assigned 60/20/20 train/validation/test, stratified on two label-free
quantities: documents and date mentions found in the layout. Assignments are frozen. Test groups
are locked and never move. A new document that links to an existing group inherits its split.
Pass 15B adds instructor links and reserves new institutions with `splits reserve-institution`.
A new dataset excludes existing linked documents across incompatible frozen splits. Their old
assignments and artifacts remain readable.

## 3. Store layout (`LAB_DIR`)

```
lab.json                      settings (schemaVersion, seed, auditEvery, templateThreshold, reviewPicks)
.lock                         cross-process write lock {pid, host, at}; stale locks are recovered
documents/<docId>/
  source.<pdf|docx|txt>       original bytes
  meta.json                   DocumentMeta
  layout.json                 extracted rows (page, text, box, heading, table cells)
  interpretations/<interpreter>@<version>.json
  annotation.json             materialized annotation (rev N)
  annotation.log.jsonl        one line per revision {rev, at, actor, mode, ops, ...}
queue.json                    persistent job queue
queue-runs/<ts>.json          batch report per queue run
splits.json                   groups, docGroup, locked flags, links
datasets/<ds-hash>/           manifest.json, date-role.jsonl, section-kind.jsonl, documents.jsonl
models/<task>/<version>/      model.json, metrics.json, training.json
models/registry.json          champion, previous[], history per task
evaluations/<runId>.json      every evaluation run (with testPeeks counter)
batches/<id>/                 external-review bundles
collect-runs/<ts>.json        collector reports
backups/<ts>-<reason>/        copies made before migrations
```

Writes are atomic (temp file plus rename). Logs are append-only and tolerate a torn last line. All
writes go through one lock, so the GUI server, CLI runs and agents can share a store safely.
Every file carries `schemaVersion`. `npm run lab -- migrate --check` reports files needing
migration, and `migrate` backs up first and then upgrades them. Newer-than-supported files are refused.

**Do not commit the store.** It contains syllabi. `data/` is gitignored.

## 4. CLI reference

All commands accept `--json`. Success prints `{"ok":true,"result":...}`. Failure prints
`{"ok":false,"error":{"code","message","details"}}` and exits 1, or exits 2 for usage errors.
Long commands also print progress lines `{"event":"progress",...}` before the final line, so read
the last line. Label-writing commands need `--actor TYPE:ID` unless `LAB_ACTOR` is set.

### Corpus
| Command | Result |
| --- | --- |
| `status` | documents by status, queue counts, latest dataset, champions |
| `overview` | consolidated training progress, active store, unique syllabi, annotation counts, dataset growth, champion vs baseline lifts, promotion gate rejection reasons, experiment history, and AI-led next training priorities |
| `import <files\|folders...> [--institution X] [--region Y] [--url U] [--permission "note"] [--no-queue]` | `{imported, duplicates, rejected, results:[{filename,status,docId?,duplicateOf?,error?}]}`. Folders are walked recursively. Rejects unsupported types, files that are not really PDF or DOCX, and non-UTF-8 text. |
| `list [--institution] [--discipline] [--status] [--format] [--search]` | `{count, facets, documents:[...]}` |
| `dedupe [--write] [--near-threshold 0.85]` | audits exact-text, near-duplicate, revised-edition, and section-clone clusters; caches `dedupe.json` |
| `show <docId>` | metadata, status, history size |
| `meta set <docId> [--institution] [--region] [--course-code] [--discipline] [--term] [--period A..B] [--tags a,b] [--permission]` | updated meta. Values become `confirmed`. |

### Queue
| Command | Result |
| --- | --- |
| `queue status` | counts and failures |
| `queue run [--limit N]` | processes pending jobs (layout → interpretation → initial annotation). Writes `queue-runs/<ts>.json` and returns `{processed, succeeded, failed, results, reportPath}`. |
| `queue retry-failed` / `queue recover` / `queue enqueue <docId...> [--force]` | requeue failed jobs, reset jobs whose worker died, add jobs |

An interrupted run loses nothing. Finished jobs stay `done`, and a job whose worker process is
gone returns to `pending` on the next run. The GUI server runs the same worker every 3 seconds.

### Review
| Command | Result |
| --- | --- |
| `next` | next document by priority: `{docId, reason, score, signals, queue}` (`reason` says whether it is an audit pick; `queue` is the top 10 with reasons). Every `auditEvery`-th pick (default 5) is a seeded random audit. |
| `focus --task T [--split train\|validation\|both] [--institution X] [--limit N] [--target a,b] [--disagreements]` | item-level active-learning queue with compact `±2`-row source-evidence packets (excludes locked test, cross-split leaks, and redundant clones) |
| `review-batch <patches.json> --actor T:ID [--mode verify\|propose] [--dry-run]` | validates and applies multi-document verified review patches atomically per document (blocks locked test split) |
| `review show <docId> [--history] [--no-rows]` | the full review view: meta, annotation with per-record verification, interpretation summary, date mentions and sections with model predictions, source rows |
| `annotate <docId> --patch ops.json --actor T:ID [--mode propose\|verify]` | applies `{baseRev?, ops:[...]}` atomically. A stale `baseRev` gives `CONFLICT`. |
| `approve <docId> (--document \| --record ID [--field F]) --actor T:ID [--mode verify]` | shorthand for approve ops |
| `flag <docId> --note "..." --actor T:ID` | adds a flag |
| `legacy import` | adds the `evaluation/` fixtures as `legacy-fixture` checks (idempotent). Unmatched expectations become a flag. |
| `batch export --out DIR [--limit N] [--docs a,b]` / `batch import <file> --actor external-ai:NAME` | external review (§8) |

`focus` falls back to the most recently trained compatible model when the registered champion uses an older feature specification. If no compatible model is available, the queue ranks review items using its baseline signals.

Source permission determines whether a reviewed outline can supply fitting examples. A source marked evaluation only remains in document evaluation on its assigned split. Dataset builds exclude its train examples, and fitting and promotion check the available source metadata for older snapshots. Verified standalone assessment observations can supplement train examples using original row text and a neutral candidate type. Validation continues to score generated candidates.

**Review ops** (`training-lab/core/schemas.ts` → `opSchema`):

```
approveField {recordId, field}        approveRecord {recordId}
correctField {recordId, field, value} markAmbiguous {recordId, field, note?}
addRecord {kind, value, evidence[], parentRecordId?, id?}
deleteRecord {recordId, reason: fabricated|duplicate|irrelevant, note?}   restoreRecord {recordId}
setParent {recordId, parentRecordId|null}   setEvidence {recordId, evidence[]}
setFailureCategory {recordId, categories[]} setCoverage {kind, reviewed}
approveDocument {}   flagDocument {note}   resolveFlags {}
labelSection {id, label}   labelDateMention {id, label}   addCheck {recordId, values, note?}
```

Notes:
- Delete reasons: `fabricated` (not in the source), `duplicate` (repeats another record),
  `irrelevant` (in the source, but not a course record of this kind, e.g. a university service
  email listed as a course contact). To change a record's kind, delete it as `irrelevant` and add
  the right kind.
- `rev` increases by one per op, not per patch, so a 40-op patch moves `rev` by 40.
- Values of added records are approved on creation. To mark one of their fields ambiguous, send a
  second patch with the new `added-…` id.
- A correction that only restates the interpreter's value (capitalization, spacing, or an absent
  deadline status vs `unknown`) counts as approving the interpreter, not as an error.
- Value vocabularies follow the importer (`shared/types.ts`): `deadlineStatus` is
  `stated|tentative|unknown|unannounced|ambiguous|conflicting`. Exception `kind` is
  `cancellation` (a single cancelled class or day), `break` (a named recess or reading week) or
  `week` (a whole teaching week without classes).

Evidence: `{page, text, method: row|table|paragraph|manual, rowIndex?, box?, heading?}`. Record
fields per kind are in `recordFields` in `schemas.ts`. Dates use `YYYY-MM-DD` and weights are percent
numbers. Failure categories are derived from the diff automatically (for example `date-role` when
a due date and a release date are swapped) and can be edited.

### Datasets and splits
| Command | Result |
| --- | --- |
| `dataset build [--min verified\|independently-validated] [--require-human]` | assigns splits, then writes an immutable `ds-<hash>` version. Identical content reuses the existing version. Returns the manifest: counts per task, split and label, actor and verification mix, and documents usable for document-level evaluation. |
| `dataset list` / `dataset show <v>` | manifests |
| `dataset export <v> --out F.zip` / `dataset import F.zip` | portable zip with README. Import verifies the content hash. |
| `splits assign` / `splits check` / `splits show` | assign new documents, report leaks and the closest cross-split pairs, show groups |

Example line (`date-role.jsonl`): `{id, docId, task, split, label, baseline, labelSource:{kind,
verification, actors}, input:{text, before, after, previous, heading, cellText, cellRole,
pageFraction, isTable, datesInRow, position, ...}}`.

### Models
| Command | Result |
| --- | --- |
| `train --task T [--dataset V] [--arch auto\|logistic\|linear-svm] [--grid 0.3,1,3,10] [--epochs 250] [--lr 0.05] [--min-df 2] [--class-weight auto\|sqrt-balanced\|balanced\|none] [--selection auto\|grouped-cv\|validation] [--no-calibrate] [--numeric-weight 0.5]` | selects architecture/class-weight/C via document-grouped CV (or validation on tiny sets), fits OOF temperature scaling, and saves `models/T/<T>-<hash10>/`. It **never promotes**. Needs at least 10 train examples and 2 labels. |
| `evaluate --interpreter [NAME] [--split validation\|test\|all] [--allow-test] [--no-rerun]` | Document-level metrics on complete reviews. `motion-combined` uses the website defaults for prose and hybrid suggestions. `motion-combined-windows` adds the staged PDF schedule parser. Use `motion-assessment-windows` to isolate that parser. Exact date denominators include missing assessment records. |
| `evaluate --hybrid [--date-role-model V] [--split validation\|test] [--dataset V] [--no-rerun]` | paired Lab refinement and deterministic evaluation. By default re-imports each PDF through the current application champion. Stored results record the model versions. |
| `evaluate --task T [--model V\|champion] [--split validation\|test] [--dataset V]` | model vs baseline: accuracy, macro-F1, per-class P/R/F1, confusion, errors, latency, memory |
| `diagnose --task T [--model V\|champion] [--split validation\|test] [--dataset V]` | deep diagnostics: per-class, institution & structure slices, calibration (ECE/Brier/T), selective abstention curve, critical error counts, top confusion pairs, promotion gate |
| `experiment [summary \| list [--limit N]]` | reads persistent experiment log (`experiments.jsonl`) with hypotheses, fixed-benchmark deltas, and best models |
| `runs list` / `runs show <id>` | saved evaluation runs |
| `models list [--task]` / `models show T V` / `models compare T A B` | versions, champion and previous markers, top features per class, side-by-side per-class deltas |
| `models gate T V` | promotion gate result, without promoting |
| `models promote T V [--force --reason "..."]` | promotes if the gate passes. The previous champion is retained. A forced promotion records its reason. |
| `models rollback T [--reason]` | restores the previous champion |
| `models export T V --out F.zip` | model, metrics, training record, dataset manifest, `REPRODUCE.txt` |
| `reproduce T V` | retrains from the recorded dataset, seed and hyperparameters, then compares the weights hash, validation metrics and reloaded-artifact predictions |

**Test split discipline.** The test split is never used by default: it must be named explicitly
(`--split test`; `--split all` also needs `--allow-test`; the core API needs `allowTest: true`).
Every run on `test` increments `testPeeks` in the saved run, a count of test looks across the
whole store. Choose models on validation and look at test once at the end.

**Promotion gate.** Every check must pass:
1. the model's feature spec is current
2. at least 20 validation examples
3. macro-F1 is strictly above the interpreter baseline
4. macro-F1 is strictly above the current champion (on the same dataset)
5. no class's recall drops more than 5 points against the reference

### Maintenance
`migrate [--check]`. Schema changes add a step to `training-lab/core/migrations.ts`, with a test
on a copied fixture.

## 5. Model details (reproducible by construction)

- **Features**:
  - `date-role` uses tokens from the ±text window (`L:`/`R:`), the prior rows (`P:`), the row
    (`W:`), the heading (`H:`), the table cell (`C:`), and the column role and cue flags. Emails,
    months, weekdays, percents and digits are masked.
  - `section-kind` uses heading and body tokens.
  - Numeric layout features (page fraction, table flag, dates in row, position, length) are
    standardized, ×0.5, and clamped to ±5.
- **Vectorizer**: sublinear TF-IDF, `minDf` 2, sorted vocabulary.
- **Learner**: multinomial L2 logistic regression with full-batch Adam, zero initialization,
  balanced class weights and a fixed epoch count. There is no randomness, so the same inputs give
  the same weights. Weights are rounded to 1e-9, and `weightsHash` is a stable hash of vectorizer,
  model and feature spec. The version is `<task>-<hash10>`.
- **Artifact**: plain JSON (`model.json`). `training-lab/core/learn/predict.ts` is
  dependency-free inference, which the production importer could load later with exact feature
  parity on Windows and macOS.

## 6. Metrics

**Interpreter** (`evaluate --interpreter`) reruns the interpreter on usable gold documents. A
document is usable when it is `complete` and all its records meet the label policy. The output
always states coverage ("k of N documents usable"). It reports:
- record and field precision/recall by kind and field
- missing records (added by reviewers) and fabricated records (deleted as fabricated)
- deadline and release-date accuracy, and due/release role swaps
- parent-relationship accuracy
- grading-policy mode and executable match
- unsupported values (a value not found in its own evidence text)
- unnecessary review questions (resolution tasks raised on fields later approved unchanged)
- complete-document correctness
- latency and memory per document

**Task models** (`evaluate --task`) report accuracy, macro-F1, per-class precision/recall/F1 and
confusion for both model and baseline, plus the misclassified examples and inference latency.

## 7. Procedures

### Human, in the GUI
1. **Progress**: inspect the active store path, corpus vs unique syllabi, reviewed vs unreviewed counts, annotation history totals, dataset growth across snapshots, champion vs deterministic baseline metrics, promotion gate rejection reasons, experiment history, and prioritized next targets.
2. **Corpus**: drop files or a folder. Set institution, region and permission note for the batch.
   The queue interprets them in the background.
3. **Review → Next**: the source is on the left (PDF page with highlighted evidence, plus a list of
   source rows) and records are on the right. Open the **History** subtab to inspect the document's append-only annotation log.
   - Correct a value by editing it (Enter or blur saves). ✓ approves, ? marks it ambiguous.
   - *Not in source* or *Duplicate* deletes a record.
   - To add a missing record, click its source row(s) to select evidence, then use *Add record*.
   - Tick *Nothing missing* per kind, then label the **Dates** and **Sections** tabs.
   - Shortcuts: `n` next document, `a` approve the first pending record.
   - Your reviewer name (top right) is your actor, for example `human:alex`.
3. **Training**: build a dataset, then *Train* per task. The progress log streams.
4. **Evaluation**: evaluate the interpreter or the champions on validation. Test only when finished.
5. **Models**: inspect, check the gate, promote, roll back, export.

### Coding agent, via the CLI
```bash
export LAB_ACTOR=agent:<name>
npm run lab -- overview --json                     # inspect active store, champions, gate blockers, underrepresented classes & experiments
npm run lab -- next --json                         # pick a document
npm run lab -- review show <docId> --json > view.json
# read result.rows (source text) and result.annotation.records; write ops.json:
#   {"baseRev": <rev>, "ops": [ {"op":"correctField",...}, {"op":"approveRecord",...}, ... ]}
npm run lab -- annotate <docId> --patch ops.json --mode verify --json
```
Without `--mode verify` an agent's work is stored as proposals for a human to confirm. Use
`verify` only when the agent has actually checked each value against the source. Re-read `rev`
after `CONFLICT`. A document is done when `annotation.status` is `complete`. Ambiguous fields are
allowed; flag what cannot be resolved.

### Script / batch
```bash
npm run lab -- import ./incoming --institution "Example U" --region Ontario --permission "public" --json
npm run lab -- queue run --json | tail -n 1
npm run lab -- dataset build --json | tail -n 1
npm run lab -- train --task date-role --json | tail -n 1
npm run lab -- evaluate --task date-role --model <version> --json | tail -n 1
```
Each step is idempotent or versioned. Re-running import reports duplicates, the queue skips done
documents, and an identical dataset build reuses its version.

## 8. Optional AI-assisted review (never verified automatically)

1. `batch export --out ./bundle --limit 50` writes:
   - `items.jsonl`: per record, its value, evidence, surrounding rows and open questions; plus
     coverage items with source text.
   - `README.md` with instructions.
   - `response.schema.json`.
   - `manifest.json`.
2. Give the bundle to any AI or tool. It returns one JSON line per item:
   `{itemId, docId, recordId?, decision: approve|correct|delete|ambiguous|add, fields?, kind?,
   evidenceRows?, reason?, confidence?}`.
3. `batch import responses.jsonl --actor external-ai:<name>` validates every line first. **One
   invalid line rejects the whole file.** Valid responses are applied as proposals (checks,
   pending corrections, proposed deletions) for a human or agent to verify.

## 9. Collector (optional, permitted sources only)

`training-lab/collect/ontario-sources.json` lists publicly posted course outlines. Each entry has
`kind: direct` (a file URL) or `index` (a public page plus `linkPattern`), an institution, a
`permissionNote` and a `status`:
- `approved` entries run with `--run`.
- `candidate` entries also need `--include-candidates`.
- `disabled` entries never run.

```bash
npm run lab:collect                              # prints the plan, downloads nothing
npm run lab:collect -- --run [--only id1,id2] [--limit N] [--include-candidates] [--json]
```

The collector:
- checks `robots.txt` and waits at least 3 s between requests to a host.
- sends a generic user agent with no personal data, and no cookies or credentials.
- skips 401/403 responses.
- accepts only real PDF/DOCX files up to 10 MB.
- records provenance (URL, retrieval time, last-modified, permission note).
- imports through `core/corpus`, so duplicates are idempotent.

Reports go to `collect-runs/`. Never add sources that need a login or forbid reuse.

## 10. Benchmarking another extractor

Any extractor, in any language, can be compared on the same verified data. Point
`LAB_EXTERNAL_INTERPRETER` at a command that is called as `<cmd> <path> <periodStart> <periodEnd>`
and prints a `SyllabusDraft` JSON (`shared/types.ts`) to stdout, then run
`npm run lab -- evaluate --interpreter external`. Metrics are identical to those for
`motion-deterministic` (the default, `--interpreter` with no value).

## 11. HTTP API (used by the GUI)

All routes are under `/api` on `127.0.0.1:3101`. JSON responses use `{ok, result}` or `{ok:false,
error}`. HTTP status codes: 400 invalid input, 404 not found, 409 conflict, 423 locked. The
default actor for writes is the body's `actor` (GUI default `human:developer`).

`GET health, summary, overview, experiments, documents?filters, documents/:id, documents/:id/source, next, queue,
datasets, datasets/:v, datasets/:v/export, splits, jobs, jobs/:id, evaluations, evaluations/:id,
models, models/:task/:v, models/:task/:v/gate, models/:task/compare/:a/:b, models/:task/:v/export`

`POST documents (base64 upload), documents/:id/ops, documents/:id/meta, documents/:id/reinterpret,
queue/retry, datasets, jobs/train, jobs/evaluate, models/:task/:v/promote, models/:task/rollback,
batch/export, batch/import`

Training and evaluation run as background jobs that spawn the CLI with `--json` and stream its
progress lines, so the GUI and CLI execute identical code.

## 12. Tests and troubleshooting

- `npx tsx --test tests/training-lab.test.ts` covers locks, dedupe, queue resume, revisions and
  conflicts, provenance, migrations, split leakage, learner determinism, reload parity, the
  promotion gate and rollback, batch rejection and robots parsing. Each test uses a temp `LAB_DIR`.
- `LOCKED`: another process holds the write lock. Stale locks (dead pid on this host, or no
  heartbeat for 30 s; holders refresh every 5 s) are recovered automatically.
- `CONFLICT`: re-read the document and re-apply your ops on the new `rev`.
- A tsx `DEP0205` warning on stderr is harmless.
- After changing Lab code, restart the GUI server (close it and start the launcher again). A running
  server keeps the code it started with.
- Scanned PDFs without a text layer are imported with `hasText: false` and cannot be interpreted.
  OCR is out of scope.
