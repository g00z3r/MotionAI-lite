# Active Pass Handoff

> **Purpose:** Lightweight, durable continuation record for unfinished development passes. Update this file whenever substantial work spans sessions or stops before completion. When a pass finishes and its results are recorded in [ROADMAP.md](ROADMAP.md), reset Status to `IDLE` so future agents do not mistake completed work for an active pass.

## Current status

- **Status:** `IDLE` (no unfinished feature pass in progress).
- **Last completed pass:** Pass 10 — Evidence-driven syllabus resolution, developed on top of `e5e8d80`. See the [Pass 10 report](docs/PASS_10_SYLLABUS_RESOLUTION.md), [CONTRACTS.md](CONTRACTS.md), and [ROADMAP.md](ROADMAP.md).
- **Last verified baseline:** `npm run build`, `npm test` (72/72), isolated adaptation smoke, and the scheduling and workload evaluators passed. The eight available legacy syllabi retained 75/75 matched assessments, 6/6 groups, 11/11 links and 9/9 recurrences. Edge completed three public onboarding sessions and a 390 px mixed-format session with persisted corrections and zero automatic study sessions. The report records the browser and local-inference commands and the corpus sources.
- **Known limits:** The two untouched challenge syllabi matched 3/8 annotated grading rows in both versions. Slash-labeled grading tables, some multi-column layouts, and some course identities still require manual entry. Student usability timing, screen-reader sessions and low-end hardware measurements remain open. Model inference is an optional evaluation only.
- **Next action:** Await the next authorized development pass. Before starting, inspect Git state and read [AGENTS.md](AGENTS.md), [VISION.md](VISION.md), [ROADMAP.md](ROADMAP.md), and [CONTRACTS.md](CONTRACTS.md).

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
