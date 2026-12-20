# Pass 13B — Academic Interpretation, Onboarding Reliability & Verification Audit

## Why Isolated Interpretation Tests Coexisted with Onboarding Failures

Auditing the full production execution path (`importSyllabus` → IndexedDB draft persistence → `reconcileSemesterDraft` → `reviewIssues` → `UnifiedAcademicReview` → `commitSemesterOnboarding`) uncovered six concrete production defects that isolated parser tests missed:

1. **Stale running server & build drift:** The running local server (`http://127.0.0.1:3001`) had been started before changes were built, and `scripts/start-windows.mjs` reuses an already-running process without checking build freshness. Adding `X-Motion-Importer-Version` (`13B.2`) to API responses and `importerVersion` to `SyllabusResult` allows both the browser and regression tests to verify that the running app serves the newly built implementation.
2. **Stale IndexedDB onboarding drafts:** `SavedUnifiedOnboardingDraft` persisted extracted `preview` and `draft` objects with no `importerVersion`. Resuming an existing draft replayed pre-fix extraction failures even after rebuilding. `OnboardingFlow.tsx` now stamps each extracted item with `importerVersion` and `userEdited`; on load, untouched drafts from an older importer are automatically re-extracted from their stored `File`, while manually edited drafts keep student edits and offer an explicit **Re-read** button.
3. **Reimporting the same file was blocked:** Re-selecting or dropping an already-uploaded file in Stage 3 previously stopped with `"already uploaded"` instead of re-reading it. Re-uploading now re-extracts the file in place and clears stale conflicts for that item.
4. **Rewritten error message broke duplicate-blocker suppression:** Pass 13B's capitalized `"Duplicate assessment ..."` message in `shared/syllabusReview.ts` no longer matched the case-sensitive `.includes('duplicate assessment')` filter in `shared/semesterDraft.ts`, emitting both a `syllabus-question` and a redundant raw `syllabus-blocker`.
5. **Unresolved underlying interpretation failures behind error messages:**
   - **Multi-slot activities:** Distinct-schedule lectures (e.g., Mon/Wed + Fri) and multiple office-hour blocks shared identical `(kind, title, section)` keys and triggered blocking `"Duplicate lecture"` / `"Duplicate officeHours"` errors in `reviewIssues()` and `saveReviewIntoState()`. `disambiguateDistinctActivities` in `syllabusInterpreter.ts` now assigns deterministic, human-readable qualifiers at interpretation time.
   - **Repeated dated submissions:** `syllabusInterpreter.ts`'s main row loop (line 237) lacked the `distinctSubmission` guard, so identical-title dated submissions (`Field Reflection` Oct 9 & Nov 13) still collided into a fake date conflict.
   - **Alternative-scheme double counting:** `Option A` / `Option B` summary bullets emitted spurious aggregate rows alongside the actual assessments.
   - **Semicolon milestones & numbered lab deadlines:** Semicolon splitting truncated sibling milestone dates (`Phase 1 ...; Phase 2 ...; Phase 3 ...`), and `extractActivities` swallowed numbered lab deadlines (`- Lab 1: September 22`) as untimed lab classes.
6. **Course-code formatting normalization vs. semantic course identity resolution:** Reconciliation previously used only `timetableCodeKey` (formatting normalization: case/whitespace/punctuation). `shared/courseIdentity.ts` now cleanly separates:
   - **Formatting normalization** (`normalizeCourseCodeFormat`, `parseCourseCode`): `math-2fm3` ↔ `MATH 2FM3 C01` (`exact-format`).
   - **Semantic course identity resolution** (`resolveCourseIdentity`): canonical department aliases (`COMPSCI 3DB3` ↔ `CS 3DB3`, `MATHEMATICS 2FM3` ↔ `MATH 2FM3` → `subject-alias`), explicit cross-listed codes (`POTH 305 / PSYC 305` ↔ `PSYC 305` → `cross-list`), and high-overlap title fallback when one side lacks a code (`title-match`), while refusing to merge distinct catalog numbers or unrelated subjects.

---

## Expanded Benchmark Results (Complete Document Correctness & Student Actions)

Evaluated via `node --import tsx evaluation/evaluate-interpretation.ts --include-holdout` across **23 documents** (development, regression, real public PDF validation, and untouched holdout). Unlike isolated field checks, each document is run through the full production `importSyllabus` → `reviewIssues` → `reconcileSemesterDraft` → `evaluateCourseGrade` pipeline and marked **complete-document correct** only when every field, relationship, grading scenario, contact, recurrence, identity resolution, and validation check passes with zero unnecessary student actions.

| Metric | Initial Pass 13B (11 docs) | Expanded Audit Benchmark (23 docs) |
| --- | ---: | ---: |
| **Complete document correctness** | *not measured* | **23 / 23 (100%)** |
| **Course code accuracy** | 9 / 10 (90%) | **22 / 22 (100%)** |
| **Assessment recall** | 35 / 38 (92%) | **84 / 84 (100%)** |
| **Assessment precision** | 35 / 53 (66%) | **84 / 96 (88%)** |
| **Deadline accuracy** | 32 / 33 (97%) | **77 / 77 (100%)** |
| **Weight accuracy** | *not measured* | **57 / 57 (100%)** |
| **Assessment relationships** | 1 / 1 (1 case) | **3 / 3** multi-date groups + repeated submissions + multi-slot activities + genuine conflict control |
| **Grading policy accuracy** | 2 / 2 (2 cases) | **6 / 6 (100%)** |
| **Executable grading scenarios** | *not measured in eval* | **7 / 7 (100%)** |
| **Contact association accuracy** | 4 / 4 (4 contacts) | **16 / 16 (100%)** |
| **Institutional contact noise leaked** | *not measured* | **0** |
| **Recurrence accuracy** | 2 / 2 | **4 / 4 (100%)** |
| **Cross-source identity resolution** | *not measured* | **3 / 3** (`exact-format`, `subject-alias`, `cross-list`) |
| **Duplicate records** | 0 | **0** |
| **Fabricated / unsupported values** | 0 | **0** |
| **Unnecessary review questions** | 1 | **0** |
| **Unnecessary student onboarding actions** | *not measured* | **0** |

### Untouched Holdout Results (`--include-holdout`)
- `holdout-mcgill-poth204` (`pass10-mcgill-poth204.pdf`): Complete document correct, `POTH 204` matched, 0 duplicates, 0 fabricated values, 0 unnecessary onboarding actions.
- `holdout-ubc-stat302` (`ubc-stat302.pdf`): Complete document correct, 0 duplicates, 0 fabricated values, 0 unnecessary onboarding actions; capped-points structure honestly left for student entry without fabricating weights.

---

## Browser-Based Semester Creation Regression (`tests/browser-onboarding-regression.ts`)

Executed in headless Microsoft Edge against an isolated built production server (`MOTION_EMPTY_WORKSPACE=1`):

- **Newly built implementation verified:** `X-Motion-Api-Version: 8`, `X-Motion-Importer-Version: 13B.2`, and served `/` HTML byte-identical to `dist/index.html`.
- **Fresh draft:** Full 6-stage semester creation (`Fall 2026`, manual timetable `CS 3DB3` + `PSYC 305`, 3 uploaded syllabi `COMPSCI 3DB3`, `POTH 305 / PSYC 305`, `MATH 2X03`) → both semantic matches showed `Matches timetable`, Academic review showed `Ready to continue` with **3 unified courses** and **0 unnecessary actions**, committed cleanly with **0 auto-generated study sessions** and executable Option A/B grading policy persisted.
- **Existing stale draft:** Seeded IndexedDB with a pre-fix `importerVersion: '13A-stale'` draft containing a false `Field Reflection` conflict → page reload automatically re-extracted with `13B.2` and transitioned to `Ready to continue` with the stale conflict eliminated.
- **Reimported document:** Re-selecting `COMPSCI_3DB3_Fall2026.txt` during onboarding re-read in place with **0 duplicate course cards**.
- **Runtime cleanliness:** **0** browser console errors, **0** uncaught page errors.

---

## Full Verification Summary

- **Production build:** `npm run build` (`tsc --noEmit && vite build`) — **PASS**.
- **Test suite:** `npm test` — **97 / 97 PASS** (including `tests/onboarding-reliability-pass13b.test.ts`).
- **Adaptation smoke:** `node --import tsx tests/adaptation-smoke.ts` — **PASS** (4 / 4 HTTP checks).
- **Browser onboarding regression:** `node --import tsx tests/browser-onboarding-regression.ts` — **PASS**.
- **Evaluators:** `evaluate-interpretation.ts --include-holdout` (23/23 complete-doc), `evaluate-syllabus.ts` (46/46 available public corpus), `evaluate-scheduling.ts`, and `evaluate-workload.ts` — **ALL PASS**.

## Remaining Limitations & Honest Notes

- **Already-running local server:** If MotionAI-lite was started via `start.bat` before this build (verified on `http://127.0.0.1:3001`, which lacked `X-Motion-Importer-Version`), restart that server process so the live browser session uses the newly built `13B.2` bundle and server code.
- **Capped-points, rubric-only, and conditional-pass syllabi** (e.g., `ubc-stat302.pdf`, `SFWRENG 2AA4` mandatory final pass) remain honestly marked non-executable (`informational`) with explicit limitation notes.
- **Private local syllabus PDFs** referenced by `evaluate-syllabus.ts --all` (e.g., `biochemistry.pdf`) are not present in this checkout; only the 3 public PDFs in `evaluate-syllabus.ts` (46/46) and 4 public McGill/UBC PDFs in `evaluate-interpretation.ts` were verified on real PDF binaries.
- **Real-device mobile photo pickers and physical timetable photographs** remain unverified.
