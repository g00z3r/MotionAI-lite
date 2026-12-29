# Syllabus Importer Improvement & Release Protocol

For a Pass 15C human-informed experiment, use `human export` to retrieve unused eligible contributions, source-check a recurring failure pattern, and run `human compare` after implementing a generalizable candidate. The frozen pilot cohort measures the human-informed candidate against the pre-participation baseline. An optional AI-only run can serve as a comparison. [Human pilot commands and evidence](docs/PASS_15C_HUMAN_WORKSPACE.md)

The goal of syllabus importer work is simple: **upload a university syllabus PDF and get clean, accurately sorted course info, assessments, weights, deadlines, and class schedules.**

## Core principles

1. **Deterministic structural parsing is the primary engine for Ontario university syllabi.** Do NOT treat ML labeling/refit loops as the default way to improve parsing. Most real gains come from fixing generalizable PDF layout, table, date, and cross-section reconciliation rules. Any non-ML technique, proven open-source tool, or narrowly scoped lightweight local/dirt-cheap gap-filler is welcome when it improves real-world accuracy.
2. **Stop when the "Done" bar is met.** Do not loop endlessly on marginal edge cases.
   - **Ontario v1 "Done" bar (on frozen validation benchmark `ds-fde75bedf47f`):**
     - Assessment F1 ≥ **90%**
     - Exact deadline accuracy ≥ **85%** (≥34/39 on the current 39-deadline validation slice)
     - Incorrect automatic deadline associations = **0**
     - Unsupported automatic values = **0**
     - Clean, fast student review UX for genuinely ambiguous or unannounced items
   - When the bar is met (or when a user prompt asks to "Train" after the bar is already met), report that Ontario v1 targets are met and recommend moving to live user testing on new real PDFs or the next product milestone rather than running another labeling cycle.
3. **Push verified improvements live every time.** Never leave verified parser or UI wins hidden behind off-by-default feature flags. After backing up the live database and verifying build + tests + zero regressions, activate the improvement by default and update/restart the live local app (`http://127.0.0.1:3001`), preserving student records and verifying health.

## Workflow for closing a parser gap

1. **Start from real failures, not blind labeling.**
   - Inspect current validation failures (`perDocument` in the latest evaluation run) or user-reported PDFs.
   - Trace each failure to its underlying **general class of PDF/syllabus structure** (e.g., superscript ordinals breaking line wrap, full-year Fall-Winter term dates, bare weights under a `%` table header, dated class-meeting tables with explicit assignment columns). Never hardcode specific courses or documents.
2. **Fix the parser or review UX directly.**
   - Prefer clean, general deterministic rules in `server/features/academic/` (`pdfLayout.ts`, `syllabusDates.ts`, `syllabusAssessments.ts`, `syllabusAssessmentLinks.ts`, `syllabusAssessmentDetails.ts`, `syllabusInterpreter.ts`).
   - Only run Training Lab annotation/classifier refits if a concrete gap cannot be solved cleanly by deterministic parsing and a model is actually wired into the production app path. Keep locked test sets out of tuning.
3. **Verify strictly before pushing live.**
   - Run `npm run build` and `npm test` (including new targeted unit tests for every fixed failure class).
   - Run `node --import tsx tests/adaptation-smoke.ts` if contracts/persistence/review flows changed.
   - Re-run the frozen validation benchmark (`npm run lab -- evaluate --interpreter motion-deterministic --dataset ds-fde75bedf47f --split validation --json`) to confirm measurable improvement and **0 incorrect automatic deadline associations**.
4. **Backup & deploy to live app (`http://127.0.0.1:3001`).**
   - Back up the live database file (e.g., `data/motion.db` or active `DB_PATH`) before restarting the server.
   - Build production assets (`npm run build`), restart the local server serving the default importer (no hidden opt-in flags needed), verify `/api/health` reports the new importer version, and verify the live database checksum/revision is preserved intact.
5. **Report clearly in plain English:**
   - What exact failures were fixed and what general rule was added.
   - Before vs. after benchmark numbers (deadlines, F1, wrong associations, review questions).
   - Confirmation that the backup succeeded and the live app on `http://127.0.0.1:3001` is running the updated importer.
   - Whether the Ontario v1 "Done" bar is met or what specific failures remain.
