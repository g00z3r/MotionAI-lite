# Active Pass Handoff

> Keep this file current while a substantial pass is in progress. Mark it idle when verification and the roadmap entry are complete.

## Current status

- **Status** `IDLE`
- **Last completed pass** Pass 14.1 (Provisional scheduling by default, inline single-click confirmation with Undo, contextual `Change` contender menu, movable/resizable/dismissible provisional blocks with `userPlaced` stability, timed slot-packing alignment with zero crunch-week starvation, and dashed-vs-solid visual distinction across Original, Light, and Dark themes). See the [Pass 14.1 report](docs/PASS_14_1_PROVISIONAL_SCHEDULING.md), [contracts](CONTRACTS.md), and [roadmap](ROADMAP.md).
- **Last verified baseline** Production build (`tsc --noEmit && vite build`), 102 tests (including `tests/provisional-pass14-1.test.ts`), isolated adaptation smoke (4/4), headless Edge browser verifications (`tests/browser-provisional-pass14-1.ts` and `tests/browser-calendar-pass14.ts` at desktop `1440×900` and mobile `390×844`, 0 console/page errors, 0 horizontal overflow), scheduling evaluator, and workload evaluator (`0` unscheduled minutes on full 5-course semester and midterm crunch).
- **Known limits** Two-date `Release | Due` assignment table columns (e.g., `MATH 2LA3.pdf` Assignments 1–6) still leave individual due dates unset (`null`) for review; physical mobile touchscreen drag-resize and real-device photo pickers remain unverified (mobile tap-to-edit works via `EventDetails`). Capped-points, rubric-only, and conditional-pass grading rules remain honestly non-executable (`informational`).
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
