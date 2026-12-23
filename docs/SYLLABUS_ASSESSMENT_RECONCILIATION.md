# Cross-section assessment reconciliation

Motion connects more assessments to deadlines and grading weights on the outlines used to develop the change. On the frozen test, it linked three additional assignments to the correct grade group. Date and weight accuracy on the frozen test and the additional fresh outlines held steady.

## Importer changes

- Grade lists can supply names and weights even when the percent sign is printed once at the top of the column. On ELEC 5709, Motion joins the 30% weights for Test 1 and Test 2 to the October 21 and November 25 dates in a mixed schedule. The schedule crosses a page boundary. Topics, readings and lab tours do not supply dates to other graded work. `0fdc9bf16b7e4c36`, pp. 1–3, rows 23, 48, 59 and 71–77.
- The course schedule can date a known item in a dedicated assignment column. On PSYC 843, Motion rejoins a wrapped Theory Critique label and connects it to February 4. It also joins Paper Outline to the fuller Final Paper Outline title and March 18 date. Numeric date order comes from unambiguous dates in the same schedule. The DAG presentation alias remains a duplicate. `bfda77f2b398fbec`, pp. 2–4, rows 33–44 and 69–96.
- A project breakdown can supply child grade shares. On ELEC 5100, the five listed project percentages describe the parts of a 60% course component. Motion gives the four 15% shares a course weight of 9% each and the 40% report a course weight of 24%. Each part belongs to the project and the week-only deadlines stay open. `ba5c50d8c5bdb28d`, p. 3, rows 92–103.
- An explicit count and per-item weight can follow a repeated assessment into a separate schedule. The initial fresh pair showed zero improvement in round one and entered development for round two. On CLCV 2008, two writing assignments then picked up their dates, both quizzes picked up their 10% weights and group links, and Quiz 2 retained November 23 and November 26 as conflicting dates. The BUSI 3040 checks held steady. `30558925ed234ac6`, pp. 1–4, rows 30–33, 38–43, 58–60, 139–142 and 155–163. `18d5604cae6a62ba`, pp. 2–6, rows 61–78, 97–110, 122–139 and 164–177.

## Results

Whole-outline runs use the same `ds-b80755cb5c56` validation and test answer keys as the 15B.2 baseline. Date and weight denominators include assessments the importer missed entirely.

| Measure | Development 15B.2 | Development 15B.3 | Frozen 15B.2 | Frozen 15B.3 |
| --- | ---: | ---: | ---: | ---: |
| Records matched | 80/96 | 85/96 | 42/52 | 42/52 |
| Exact assessment dates | 8/19 | 13/19 | 3/6 | 3/6 |
| Exact individual grade weights | 27/32 | 32/32 | 6/11 | 6/11 |
| Correct recorded parent links | No links scored | 0/3 | 2/12 | 5/12 |
| Fully correct outlines | 0/9 | 0/9 | 0/3 | 0/3 |

The three new development parent links are Western CS 4452B Assignments 1–3. The summary labels the grade component “Assignments (3)” under each grading scheme, but the answer key leaves the individual parent fields empty. The evaluator scores each new link as wrong. The differing totals of 45% and 30% remain in dispute. Source `2644948943ecc456`, p. 2–3, rows 42–61. The frozen improvement comes from three additional links on the civil engineering outline. The history outline still needs separate paper and presentation records. The grading and relationship results use the original answer keys.

### Additional fresh outlines

Two unreviewed outlines in distinct course groups and institutions were reserved by source layout before the second round of code changes. A targeted source review established 15 checks across those PDFs before opening the new previews. This was a focused check of named coursework and exams rather than a complete annotation of the documents.

- BUSI 2601B kept the correct dates and weights for three quizzes. The title matching check still missed the complete final exam entry. `fcc58c8f15e8ef8f`, pp. 2 and 4, rows 37–48 and 89–93.
- COMMERCE 1AA3 kept all nine winter closing dates and assignment group links. It still missed the 2.5% individual weights and the complete midterm entry. The separate week-by-week schedule prints fall deadlines for these assignments alongside winter week headings. The reference dates came from the winter release and close table. `d0bdee659ebc787f`, pp. 5–7 and 11–12, rows 163–178, 189–204, 223–228 and 325–393.

On these 15 checks both versions produced 13 correct date outcomes, including the final with no fixed date, and four correct individual weights. A cached 15B.2 preview initially appeared to show improvements. Re-importing the same PDFs through the exact starting assessment interpreter showed those changes already existed, so the comparison above uses fresh baseline output.

## Verification and continuity

- `npm run build`, `npm test` (151/151), and `node --import tsx tests/adaptation-smoke.ts` passed. New regressions cover split grading and schedule tables, project shares and unresolved weeks, and conflicting quiz dates.
- `node --import tsx evaluation/evaluate-syllabus.ts --all` could not read `data/syllabus-corpus/biochemistry.pdf`. The Training Lab imported its own original PDFs and saved development run `2026-12-21T05-49-50-100Z-interpreter` and frozen run `2026-12-21T05-49-54-330Z-interpreter`.
- Lab experiment `exp-021-2026-12-21T05-51-34` records the comparison. Local selection scripts, source-row checks and preview comparisons are under `data/training-lab-2026/reconciliation/`. The focused checks did not change stored annotations, split assignments, models or dataset snapshots.
