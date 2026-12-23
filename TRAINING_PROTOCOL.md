# Syllabus importer training protocol

Use this protocol when a request is simply **Train**. The goal of each session is a measurable improvement that students can use through the website's syllabus import and review. Spend at least 70% of productive time on source review, fitting where warranted, extraction, evaluation or integration readiness. Change Lab tooling only to support the selected release gap.

## Start from the deployed importer

1. Check Git, [HANDOFF.md](HANDOFF.md), [CONTRACTS.md](CONTRACTS.md) and [ROADMAP.md](ROADMAP.md). Run `npm run lab -- overview --json` before reviewing or fitting. Resume from the latest dataset, evaluation and experiment IDs in the handoff. Check excluded groups, label deficits, existing champions and rejected experiments.
2. Identify the website's importer version and source revision. Match the website's feature flags. If the live runtime cannot be verified, say so and benchmark the last published revision you can establish. Preserve that reference and separately benchmark the workspace's default. An earlier commit can be evaluated from an isolated Git archive against the same Lab dataset.
3. Re-run the reference and strongest experimental configurations on one frozen validation snapshot. Use `npm run lab -- evaluate --interpreter motion-deterministic --dataset <version> --split validation --json` in the relevant checkout, `evaluate --interpreter <candidate>` for each staged application path and `evaluate --hybrid` for the strongest Lab models. Include the last accepted candidate. Compare the same examples, including missing records in date denominators. Record the commit, flags, dataset, model IDs and run IDs. Use a read-only comparison where possible.

## Close one gap that prevents deployment

1. Prioritize false or missed dates, missed and duplicate assessments, incorrect weights and grouping, conditional grading and recurring work. Include contacts, course identity and teaching schedules when they are the next largest release gap. Trace differences to source evidence and isolate the smallest component that improves the student draft. Prefer a narrowly scoped deterministic rule when the structure provides enough evidence. Route by repeated source signals and reuse the normal importer, date parser, review and confirmation flow.
2. Use `lab -- focus` and prior failure reports to find source rows with disagreement, uncertainty or a new layout. Review diverse course groups in batches. Start with McMaster faculties outside the existing business-heavy sample, then the Ontario institutions in the [source registry](docs/ONTARIO_SYLLABUS_SOURCES.md). Use eligible local sources while permission is pending. Respect each source's approved collection, retention, evaluation and fitting scope. Keep evaluation-only annotations out of fitting inputs. Preserve raw provenance and deduplicate across Lab stores and standalone fixtures. McMaster portal automation needs written permission.
3. An unreviewed outline has no verified coverage. A partial review can still supply eligible field or semantic examples. A complete answer key needs checked records and coverage. Build immutable snapshots from eligible verified annotations. Use `review-batch --mode verify` only after checking each value and source row. An agent source check is distinct from independent validation. Preserve related editions, instructor groups and near duplicates on one side of a benchmark split. Reserve the final release set before inspecting contender output and keep it out of tuning.
4. Fit the task that addresses the observed failure when a model is warranted. Record the examples actually consumed, before/after counts, model and features, fixed benchmark, a matched control when isolating new labels, promotion gate and reproduction result. Annotation creates examples. Fitting changes learned parameters. The current Lab classifiers and hybrid refine bounded draft candidates locally. An artifact becomes an application improvement only after a source-backed application path is implemented and verified.
5. Compare field precision and recall, macro F1 where applicable, complete-document results, missed and duplicate records, unsupported values and incorrect deadline associations. Check target layouts, McMaster and other institutions, and unaffected fields. Record manual correction counts as proxies, real review throughput, sample size and uncertainty, and comparable import timings. Run a focused check on examples the broad benchmark misses. Keep locked test peeks for a predetermined release decision.

## Integrate incrementally

- Stage a passing component immediately through the normal website preview with a versioned flag and default fallback. Keep successful production components. Require fresh, independently checked evidence for the affected layout and relevant failure modes before default activation. A one-outline success supports staging. For deadlines, audit every newly proposed date in the focused comparison and verify that ambiguous, release-only and conditional evidence cannot create a new definite deadline.
- Check agreed release criteria on the frozen release set, keep unsupported inputs on the existing path and preserve conflicts for student review. Run the application build, tests, relevant evaluator and isolated HTTP preview, confirmation and rollback. Benchmark with separate database and upload paths and use the shared Store for confirmation. A flag rollback changes future previews and preserves saved student records.
- Use the release target and permissions actually available. Prepare a verified application release when the evidence supports it. Keep a failed challenger opt-in or reject it and record the reason. Avoid blocking a passing component on unrelated model or broad corpus work.

## Save the checkpoint

Append the outcome to the existing machine-readable experiment log under the canonical Lab using `recordExperiment` in `training-lab/core/experiments.ts`. Review the checkpoint with `npm run lab -- experiment list --limit 1 --json`. Save the dataset and run IDs, model decisions, actual annotations and examples consumed, corpus and institution coverage, throughput, release status and next gap. Record concise results in the roadmap or linked pass report and update [HANDOFF.md](HANDOFF.md) so the next session can resume from the saved IDs. Continue with another release gap when time permits.

Close each session in plain English with six answers.

1. Did the strongest experiment beat the website importer, and on which measures?
2. What improved this session?
3. What is ready for integration or activation?
4. What remains blocked, and by which evidence or regression?
5. What is the shortest remaining path to deployment?
6. What work and effort remain at the measured review and evaluation rates?

## Short commands for future sessions

| Request | Scope |
| --- | --- |
| **Train** | Run the complete cycle and choose the highest-value release gap. |
| **Train McMaster** | Run the cycle with McMaster layout and faculty coverage first. |
| **Train Ontario** | Run the cycle with cross-institution generalization first. |
| **Train Deep** | Investigate a stubborn failure across diverse sources, then implement and measure the smallest useful correction. |
| **Collect** | Expand the permission-cleared corpus for the named gap, record provenance and deduplicate. |
| **Benchmark** | Compare the frozen reference and contenders on the same evidence without modifying the candidates, labels or split. |
| **Release Check** | Reproduce the evidence and inspect which independent components pass activation criteria. |
| **Training Status** | Read current Lab coverage, results, gate blockers and the checkpoint. Report the next deployment step. |
