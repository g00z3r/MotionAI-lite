# Active Pass Handoff

> Keep this file current while a substantial pass is in progress. Mark it idle when verification and the roadmap entry are complete.

## Current status

- **Status** `IDLE`
- **Last completed pass** Pass 14.3 (Contextual academic intelligence: read-only learning guidance engine and services, a quiet Today "Worth a few minutes" section with Done/Later/Not useful/Undo and prefilled Add to calendar, focus lines attached to existing study blocks, zero workload or calendar effect, and a targeted simplicity audit). See the [Pass 14.3 report](docs/PASS_14_3_CONTEXTUAL_GUIDANCE.md), [contracts](CONTRACTS.md), and [roadmap](ROADMAP.md). Passes 14.2 and 14.3 remain **uncommitted** in the working tree.
- **Last verified baseline** Production build, 117 tests (including `tests/learning-guidance-pass14-3.test.ts`), adaptation smoke (4/4), scheduling and workload evaluators (byte-identical to the pre-14.3 baseline apart from timing), `evaluation/evaluate-learning.ts` PASS, headless Edge `tests/browser-learning-pass14-3.ts` plus the 14.2/14.1/14 browser scripts at `1440×900` and `390×844` (0 errors, 0 overflow).
- **Known limits** Syllabus topic naming is validated on annotated fixtures, not yet on real imported syllabi; orientation-week numbering and alternating schedules stay generic. Guidance respects remaining configured availability, so it is absent outside stated study hours. A learning response advances the revision and can stale a pending proposal (existing refresh flow applies). Earlier limits remain: two-date `Release | Due` columns, unverified physical touch drag-resize, and non-executable grading rules.
- **Next action** Await the next authorized pass. Inspect Git state and read [AGENTS.md](AGENTS.md), [VISION.md](VISION.md), [ROADMAP.md](ROADMAP.md), and [CONTRACTS.md](CONTRACTS.md) before modifying the repository.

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
