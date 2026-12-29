# Motion — Engineering Constitution & Development Instructions

Motion (repository: `MotionAI-lite`) is an evolving, local-first academic planning and workload management application. Development transitions across different coding agents, model families, and reasoning capabilities; no single model or conversation history may be indispensable to its continued development.

## 1. Establish continuity first

Before modifying anything, inspect:
1. Git state (`git status`, recent commits) — preserve unrelated work; never reset student data or perform destructive Git operations.
2. [HANDOFF.md](HANDOFF.md) — check whether an unfinished development pass is in progress before starting work.
3. [VISION.md](VISION.md) for product requirements, [ROADMAP.md](ROADMAP.md) for delivered passes and remaining work, and [CONTRACTS.md](CONTRACTS.md) for current implemented behavior.

Syllabus interpretation improvements should be measured in the Training Lab (`data/training-lab-2026`, the canonical default `LAB_DIR`). For Ontario university syllabi, **deterministic structural parsing + fast student review UX is the primary engine — NOT open-ended ML labeling/training loops.** Use whatever technology solves PDF-to-structured-schedule parsing cleanly (structural/layout parsers, existing tools/libraries, or narrowly scoped lightweight/local/free-tier gap-fillers when genuinely warranted). Do not run broad labeling or classifier refit cycles unless targeting a specific verified bottleneck that deterministic parsing cannot solve cleanly.

For **Train**, **Train McMaster**, **Train Ontario**, **Train Deep**, **Collect**, **Benchmark**, **Release Check** or **Training Status** requests about the importer, follow [TRAINING_PROTOCOL.md](TRAINING_PROTOCOL.md). Always work toward the explicit Ontario v1 release bar (≥90% assessment F1, ≥85% exact deadlines, 0 incorrect automatic deadline associations on the validation benchmark) and stop iterating once the bar is met.

**Always push verified improvements to the live app:** After making a verified improvement (passing build, tests, and zero regressions), enable it by default, back up the live student database, restart/serve the live local app (`http://127.0.0.1:3001`), and verify health and student-record preservation so the user can immediately test every improvement in the real UI instead of leaving wins hidden behind off-by-default flags.

Historical handoffs (`INTEGRATION_HANDOFF.md`, `FRONTEND_COMPANION_HANDOFF.md`, `VOICE_INTEGRATION_REPORT.md`), archived hackathon docs (`docs/archive/hackathon/`), and pre-pivot pass reports (`docs/PASS1_RESULTS.md`–`docs/PASS35_RESULTS.md`, `docs/REPOSITORY_AUDIT.md`) are provenance and reference material, not active instructions.

## 2. Product philosophy

Motion is not merely a calendar, task manager, chatbot, or AI wrapper. It is an academic planning system that understands a student's workload, available time, progress, responsibilities, and limitations.

Prioritize:
- Realistic academic planning over maximum productivity.
- Student autonomy over unnecessary automation.
- Meaningful recommendations over excessive information.
- Reliable functionality over impressive demonstrations.
- Sustainable workloads, protected personal time, and adaptability.
- A polished, intuitive experience requiring no technical knowledge.

Do not sacrifice student experience for architectural elegance, nor architectural integrity for superficial convenience.

## 3. Engineering philosophy

- **Generalize over patching.** When an example exposes a failure, investigate the underlying class of problems. Never hardcode course identifiers, document contents, specific examples, expected outputs, or arbitrary exceptions into production logic. Hardcoded test fixtures and manually annotated evaluation data are encouraged; hardcoded answers in production are not.
- **Evolve deliberately.** Do not rewrite functioning systems unnecessarily, and do not preserve poor architecture merely because it exists. Consequential architectural changes require evidence and a clear rationale.
- **Keep one authoritative state and scheduler.** Persist all domain writes through the shared `Store` (`server/core/store.ts`); use the shared academic engine and workload services for planning, recovery, forecasts, and proposals. All UI surfaces, editors, imports, and accountability workflows must share these capabilities. Browser storage (`localStorage`/`IndexedDB`) is for presentation state and unfinished drafts, never an alternate student record.
- **Protect student records and autonomy.** Preserve IDs, semesters, documents, completed/past sessions, and study logs. Never silently move deadlines or commitments. Keep revision and semester checks; regenerate stale proposals. Major schedule changes require explicit approval unless deliberately revised with tests. Record actual study through explicit reports; never infer completion from elapsed time alone.
- **Validate boundaries.** Validate all external inputs (including preview inputs and confirmations) before invoking services. Keep dates, IANA timezone handling, minutes, percentages, and confidence consistent with [CONTRACTS.md](CONTRACTS.md). Simulations must not mutate academic records.
- **Stay focused.** Keep modules cohesive; avoid alternate schedulers, generic agent frameworks, speculative services, or unnecessary infrastructure. Use one API writer per database; tests and parallel processes require isolated `DB_PATH` and `UPLOAD_DIR` values. Never commit credentials, student records, uploads, or model caches. Migrations require copied fixtures, preservation checks, and a recovery procedure.

## 4. Intelligence and AI

Motion should be intelligent, but does not need to be generative-AI-powered. Neither prohibit nor mandate AI.

Remain open to all appropriate technologies — deterministic algorithms, structural and contextual reasoning, statistical methods, semantic similarity, non-generative language models, lightweight generative models, and hybrid architectures — chosen by demonstrated suitability, accuracy, speed, resource consumption, maintainability, and reliability.

- Prefer deterministic methods where they outperform or match AI.
- Where lightweight models offer genuine advantages, scope them narrowly with isolated context and constrained outputs; do not introduce an autonomous conversational agent for classification or relationship resolution.
- Evaluate existing technologies before reinventing them.
- Preserve local-first operation, modest hardware requirements, and independence from mandatory paid APIs wherever practical.
- Ground all briefings, forecasts, and scheduling explanations in verified application data and service results.

## 5. Evidence-driven development

Do not mistake implementation for success. Distinguish measured performance from assumptions.

- Evaluate improvements against realistic examples, unseen inputs, adverse conditions, and existing regression tests.
- For document interpretation, measure generalization rather than proficiency on familiar syllabi.
- For scheduling and workload forecasting, measure realism, feasibility, stability, and student experience rather than merely scheduled study hours.
- Never manipulate tests or weaken acceptance criteria to manufacture passing results. Report pre-existing failures and unverified behavior honestly.
- **Baseline verification:** Run `npm run build` and `npm test` for application changes. Also run `node --import tsx tests/adaptation-smoke.ts` for scheduling, persistence, contract, or integrated action changes (exercising check-in → proposal → approval → refreshed context). Run targeted evaluators (`evaluation/evaluate-scheduling.ts`, `evaluation/evaluate-workload.ts`, `evaluation/evaluate-syllabus.ts`) when modifying those subsystems.

## 6. Development efficiency

Model usage and computational resources are finite.

- Work in successive integrated passes; keep each pass runnable and demonstrable. Finish the authorized scope without starting later passes or broad incidental cleanup.
- Avoid repeatedly researching established decisions, rebuilding completed features, rereading irrelevant files, or rerunning expensive evaluations without justification.
- Use targeted verification during implementation and broader verification at meaningful integration boundaries.
- When resuming an unfinished pass, read [HANDOFF.md](HANDOFF.md) to identify remaining work before proceeding; do not restart completed work automatically.
- Match implementation scale to the actual problem, without sacrificing correctness merely to save tokens. Routine implementation choices do not require repeated permission.

## 7. Cross-model continuity

Every coding agent is a temporary contributor to a permanent project. The repository is the sole authoritative source of development context — never leave future agents dependent on inaccessible conversation history or unrecorded assumptions.

- Update [CONTRACTS.md](CONTRACTS.md) with implemented contract changes, [README.md](README.md) with setup or workflow changes, [ROADMAP.md](ROADMAP.md) with completed pass criteria, evidence, and remaining work, and [VISION.md](VISION.md) with product direction changes.
- Record consequential architectural decisions, rationale, known limitations, and verification results in pass reports under `docs/`.
- Documentation must accurately reflect the implementation; never present planned behavior as implemented. Remove or clearly label outdated guidance when decisions change.
- **Handoff protocol:** During any substantial or unfinished development pass, keep [HANDOFF.md](HANDOFF.md) updated with active scope, completed vs. remaining work, verification state, key decisions, and resume steps so another model can continue seamlessly. Clear or mark it idle when a pass is fully completed and recorded in [ROADMAP.md](ROADMAP.md).

## 8. Professional independence

Treat user examples as evidence of problems, not exhaustive specifications. Investigate beyond the examples provided, identify better approaches, challenge weak assumptions, and recognize when a requested implementation could create unintended problems. Do not blindly agree with previous agents or the user when technical evidence supports a better solution — exercise engineering judgment while respecting the established product vision.
