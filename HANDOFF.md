# Active Pass Handoff

> Keep this file current while a substantial pass is in progress. Mark it idle when verification and the roadmap entry are complete.

## Current status

- **Status** `IDLE`
- **Last completed pass** Pass 12 — Semester timetable import, layered on the existing Pass 11 work on `main` at `55bf702`. See the [Pass 12 report](docs/PASS_12_TIMETABLE_IMPORT.md), [contracts](CONTRACTS.md), and [roadmap](ROADMAP.md).
- **Last verified baseline** Production build, 84 tests, isolated adaptation smoke, scheduling evaluator, eight-document syllabus regression, and isolated Edge syllabus and timetable walkthroughs. Timetable file and clipboard workflows matched the same 15 meetings across six courses. The Missouri State holdout matched 10/10 meetings.
- **Known limits** Low-resolution and skewed timetable sources can lose or misread meetings. Real-device photo selection and physical photographs remain unverified. The UBC syllabus example still needs manual identity and capped-points grading entry. The private timetable screenshot and annotations stay outside Git.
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
