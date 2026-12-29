# Syllabus Champion Training & Importer Release (`15B.5.3`)

## Summary

This pass consumed the **1,131 source-verified decisions** from the two Ontario syllabus correction marathons (`data/training-lab-2026/marathon4/` and `marathon5/`), hardened Training Lab fitting-permission filtering, built a permission-clean dataset snapshot, trained and gated challenger models across all eligible Lab tasks, translated the highest-confidence recurring syllabus errors into generalizable deterministic importer upgrades, and deployed **`15B.5.3`** live on `http://127.0.0.1:3001`.

All Ontario v1 release bar targets remain met with zero regressions on the frozen validation cohort.

## 1. Permission-clean dataset snapshot & challenger refits

- **Permission filter hardening** ([corpus.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/training-lab/core/corpus.ts)): Extended `evaluationOnlySource` to also exclude archived evaluation corpora (`cached evaluation corpus` and `already in evaluation/`), with regression coverage in [training-lab.test.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/tests/training-lab.test.ts).
- **Dataset snapshot** (`ds-bafd9c370f7b`, logged in `data/training-lab-2026/champion-release/snapshot.json`):
  - Excluded **346** evaluation-only training documents while leaving all existing `splits.json` group assignments and **150** locked test groups untouched.
  - Added **963** fitting examples directly from the two review marathons (`date-role`: 788 train / 646 new; `section-kind`: 265 train / 258 new; `assessment-type`: 300 train / 59 new; `teaching-type`: 104 train; `completeness`: 16 train).
- **Challenger model training & promotion gate** (`data/training-lab-2026/champion-release/fit.json`, evaluated on identical validation examples in `ds-bafd9c370f7b`):

| Task | Train N | Installed Champion | Champion Val Macro-F1 | Challenger | Challenger Val Macro-F1 | Gate Decision |
| --- | ---: | --- | ---: | --- | ---: | --- |
| `date-role` | 788 | `date-role-07f608af26` | `0.7413` | `date-role-24710fa018` | `0.4951` | Rejected (kept champion; improved over prior permission-clean refits `0.4527` -> `0.4641` -> `0.4951`) |
| `section-kind` | 265 | `section-kind-95b7404f8f` (stale) | baseline `0.5537` | `section-kind-7e79283af4` | `0.5022` | Rejected (below interpreter baseline) |
| `assessment-type` | 300 | `assessment-type-77ba705d31` | `0.9258` | `assessment-type-f949bdb582` | `0.8443` | Rejected (kept champion) |
| `teaching-type` | 104 | `teaching-type-ffb16be107` | `0.8433` | `teaching-type-9b72e13abd` | `0.6092` | Rejected (kept champion; up from prior permission-clean `0.5978`) |
| `completeness` | 16 | `completeness-95a88dde27` | `0.5865` | `completeness-e1abb0c45c` | `0.1284` | Rejected (kept champion) |
| `entity-kind`, `grading-kind`, `relationship-kind`, `reconciliation` | 0–2 | Existing champions | `0.9175`–`1.0000` | — | — | Skipped (`<10` fitting examples); kept champions |

All installed champions and bundled production models (`server/features/academic/models/manifest.json`) were preserved by the promotion gate.

## 2. Generalizable structural importer upgrades (`15B.5.3`)

Tracing the highest-frequency errors uncovered by the 1,131 marathon annotations led to six general structural parser improvements (enabled by default as `15B.5.3` in [runtime.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/shared/runtime.ts)):

1. **Named-month + 2-digit year shorthand & compact month punctuation** ([syllabusDates.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/server/features/academic/syllabusDates.ts)): Resolves dates like `Mar 9/27`, `Jan 5/27`, and `Feb.29` before numeric slash parsing can misread `9/27` as September 27, while rejecting two-digit years that contradict confirmed term context (`Mar 9/10` in Winter 2027).
2. **Assessment opening/closing window tables** ([syllabusAssessmentWindows.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/server/features/academic/syllabusAssessmentWindows.ts)): Supports `Open`/`Opens`/`Closes`/`Closed`/`Handed Out`/`Distributed` headers, bare numbered headers (`Quiz`, `Assignment`), `Assn`/`Asgn` row abbreviations, slightly offset date cells, `Covered`/`Reading`/`Chapter` continuation lines without prematurely terminating the table, and section-heading tentative propagation.
3. **Adjacent & cross-page release/due timing pairs + `@ weight%` titles** ([syllabusAssessmentDetails.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/server/features/academic/syllabusAssessmentDetails.ts), [syllabusInterpreter.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/server/features/academic/syllabusInterpreter.ts)): Links `Assignment 1 @ 20%` headings to immediately following or next-page `Handed out X, due Y` / `Lecture takes place on X, due Y` lines (rejecting reversed date pairs), strips trailing `@` delimiters from assessment titles, and includes `Saturday`/`Sunday` in trailing weekday cleanup so weekend exam schedules reconcile with their weighted table rows instead of duplicating.
4. **Weighted grading tables with bare `Date` and `% of Course/Total/Overall Grade` headers** ([pdfLayout.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/server/features/academic/pdfLayout.ts)): Recognizes `% of Course Grade`, `% of Total Grade`, and `% of Overall Grade` as weight columns, and promotes a single bare `Date` column to an assessment deadline column when the table has both `title` and `weight` columns and no separate due/release lane.
5. **Mixed lecture-schedule guard** ([syllabusAssessmentLinks.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/server/features/academic/syllabusAssessmentLinks.ts)): Treats a bare `Date` column next to a `Topic` column as a meeting-date lane rather than a direct assignment deadline so class dates are not mistaken for due dates.
6. **Table summary exclusion & ongoing component detection** ([syllabusAssessments.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/server/features/academic/syllabusAssessments.ts)): Excludes plural `Totals` (`100%`) summary rows and marks `throughout course`/`weekly`/`ongoing` table rows as aggregate components rather than undated single deliverables.

## 3. Measured impact & verification

- **Targeted real Ontario syllabus before vs. after (`15B.5.2` vs. `15B.5.3`, `data/training-lab-2026/champion-release/source-before.json` vs. `source-candidate-d.json`):**
  - Exact dated assessments: **3 -> 26 (+23)**
  - Assessment opening/release dates: **0 -> 18 (+18)**
  - Review questions: **27 -> 23 (-4)**
  - Examples:
    - `F25 PSYC2330 Course Outline Collett.pdf` (Guelph): dated `0 -> 13` (Midterm 1, Written Assignment, Final Exam + Quiz 1–10), release dates `0 -> 10`, review questions `3 -> 0`.
    - `outline1_index.pdf` (Waterloo): dated `3 -> 6` (Assignment 1–3), release dates `0 -> 3`.
    - `CSC428H1S-Winter2026.pdf` (UofT): dated `0 -> 5`, release dates `0 -> 5`, clean assessment titles without trailing `@`.
    - `W27-Econ-1000-Course-Outline.pdf` (York): dated `0 -> 2` (`Test 1` `2027-02-07`, `Test 2` `2027-03-14`), all 6 graded components summing to 100%, `Totals 100%` and weekend `Test 1 Sunday`/`Test 2 Sunday` duplicates eliminated, review questions `11 -> 10`.
    - Named-month shorthand (`MODR1770M-W27-Course-Outline.pdf` format): `Mar 9/27`, `Jan 5/27`, `Apr 1/27` now parse as `2027-03-09`, `2027-01-05`, `2027-04-01` instead of `2027-09-27`, `2027-05-27`, `2027-01-27`.
- **Frozen 30-outline Ontario validation benchmark (`ds-fde75bedf47f`, run `2026-12-29T04-08-28-754Z-interpreter`):**
  - **Assessment F1:** **91.16%** (`93.33%` precision, `89.09%` recall — 98/110) *(bar: >= 90%)*
  - **Exact deadlines:** **38/39 (97.44%)** *(bar: >= 85%)*
  - **Incorrect automatic deadline associations:** **0** *(bar: 0)*
  - **Unsupported automatic values:** **0 / 161 (0%)** *(bar: 0)*
  - **Matched records:** **263 / 312** (`89.46%` precision, `84.29%` recall); **0 regressions** vs. `15B.5.2` baseline (`2026-12-29T01-50-24-025Z-interpreter`).
- **Automated test & build checks:**
  - `npm run build` (`tsc --noEmit && vite build`): passed.
  - `npm test`: **225 / 225** tests passed (including 5 new multi-university parser tests in [ontario-multi-university.test.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/tests/ontario-multi-university.test.ts) and expanded permission-filter assertions in [training-lab.test.ts](file:///c:/Users/Anthony/Documents/GitHub/MotionAI-lite/tests/training-lab.test.ts)).
  - `node --import tsx tests/adaptation-smoke.ts`: passed.
  - `node --import tsx evaluation/evaluate-syllabus.ts`: **46 / 46** true positives (100% precision, recall, date accuracy, and weight accuracy).
  - `npm run lab -- overview --json`: `971` documents, `0` queue failures, `150` locked test groups intact.

## 4. Live deployment & student-record preservation

- **Backup:** `data/backups/db-pre-15b53-20261228-231053-751.json` (`SHA-256: AE475C5746222A17A57724828BC7FF6754B5BDE190D12E9B8051885AD105D02E`).
- **Live server (`http://127.0.0.1:3001`):** Restarted serving the freshly built `dist/` bundle (`GET /` matched `dist/index.html`) with `X-Motion-Api-Version: 10` and `X-Motion-Importer-Version: 15B.5.3+assessment-windows.2+date-first-tests.1+prose-deadlines.1+hybrid-suggestions.2+assessment-details.1`.
- **Read-only live preview:** `POST /api/services/importSyllabus` with `F25 PSYC2330 Course Outline Collett.pdf` returned `200 OK` with 14 assessments, 13 exact deadlines, and 10 opening/release dates.
- **Database preservation:** Verified `data/db.json` matched the pre-restart backup **byte for byte** at revision `260` across all `27` student semesters (`SHA-256: AE475C5746222A17A57724828BC7FF6754B5BDE190D12E9B8051885AD105D02E`).
