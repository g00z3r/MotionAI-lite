# Active Pass Handoff

> Keep this file current while a substantial pass is in progress. Mark it idle when verification and the roadmap entry are complete.

## Current status

- **Status** `IDLE`. Pass 15A (Autonomous Syllabus Training Lab plus operator independence) is complete and recorded in [ROADMAP.md](ROADMAP.md) and [docs/PASS_15A_TRAINING_LAB.md](docs/PASS_15A_TRAINING_LAB.md).
- **Collector** Ran with user approval. 10 outlines imported and interpreted, all still `unreviewed`; 2 skipped by robots.txt. Candidate index pages have not been run.
- **Follow-up 15B.1** Course-code recognition fixed in `syllabusIdentity.ts`; `importerVersion` is `15B.1`. Recorded in ROADMAP and the Pass 15A report.
- **Last verification** `npm run build` passes; `npm test` 135/135; `tests/adaptation-smoke.ts` 4/4; the four syllabus evaluators are unchanged apart from timings; Lab validation metrics are unchanged.

---

## Continuation template (use while a pass is `IN_PROGRESS`)

Replace the sections below when an unfinished pass is active; keep entries concise, factual, and grounded in repository paths and verified command outputs.

- **Status:** `IN_PROGRESS` | `BLOCKED` | `IDLE`
- **Active pass & authorized scope:** Name the pass, goal, and explicit boundaries.
- **Branch / base commit / working tree:** Note branch, last commit hash, and any intentional uncommitted files.
- **Completed work:** Bullet concrete implemented changes with file paths.
- **Remaining work:** Ordered list of unfinished items required to complete the pass (do not include future passes).
- **Verification state:** Exact commands run, pass/fail counts, and what has **not** yet been verified (e.g., browser checks, evaluators, smoke tests).
- **Decisions & open risks:** Any consequential architectural choices, trade-offs, or unresolved edge cases discovered during the pass.
- **Resume instructions:** The immediate next step for the incoming agent so it can continue without re-researching completed work.
