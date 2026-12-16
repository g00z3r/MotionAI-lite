# Pass 11 — Academic interpretation and import reliability

The pass started from clean `main` at `55bf702`. It preserves the shared syllabus draft, focused source preview, and revision-checked confirmation transaction. Extraction and interpretation run locally.

## Interpretation and reconciliation

- **Contact relationships.** The importer builds person blocks from role headings, nearby names, and labels. Spatial lanes keep parallel contacts apart. A unique, aligned email may belong to a person even when the mailbox text resembles neither name. Across separated passages a strong full-name/email match needs a contact label or shared section. The same-course record can identify an exact email match in a later document. Role, name, and address conflicts constrain merging. Unassociated addresses remain editable in Contacts. Ownership and optional office hours share one contact ID.
- **Academic knowledge.** Policies follow adjacent source lines through their conditions and exceptions. A page transition needs a compatible lane, page-edge placement, and an unfinished clause. Weekly tables reconstruct topics and reading lists by column and week, including topic lines that begin above a vertically centered week label. Notes store normalized text, original evidence, and optional section labels, week numbers, or incomplete-excerpt flags. Repeated fragments share their evidence. A dangling clause stays visible as an excerpt.
- **Identity and term.** Cover codes support alphanumeric subject identifiers and explicit labels in tables. The fallback rejects field values such as office numbers and codes mentioned only in equivalence notes. Explicit cover terms carry more weight than filenames. A labeled filename term can supply the year when the cover gives none. Dual-season covers recognize consecutive academic years. The course-code conflict exposes both cover and filename candidates in one question. In the cached conflicting file, the baseline already reported Fall 2026. Regressions cover incidental numbers and explicit filename term fallback.
- **Grading and recurrence.** The existing interpreter handles standard assessment rows. A bounded fallback reconstructs vertically offset grading cells when named header roles and the complete set of weights support them. A consecutive aligned grading list requires grading context and a full total. Explicit subdivision can supply group members when its named shares sum to the parent. Reconciliation preserves disjoint dates and independent weight conflicts, and an explicit date can corroborate a compatible candidate. A week/date column or a holiday remains contextual. Office hours described for some or selected dates can remain untimed, as can class schedules absent from their sources.
- **Review and persistence.** Optional unknowns stay in the draft or source notes. A dated or weighted conflict keeps its original passages and candidate evidence. The existing validator still checks dates, weights, sections, recurrence and existing-record replacements. Confirmation persists reviewed data and the source together through the Store. The new note metadata is additive and optional, so older saved documents remain readable without migration.

## Evaluation

The eight-document reliability comparison scores the same PDFs in both versions and derives questions using each version's resolver. Field labels cover the annotated contacts and terms. The relationship check requires an office-hours excerpt linked to the correct record. The passage check requires the stated clauses or topics and rejects annotated duplication or truncation. Four outlines supply the seven annotated passages. The eight available legacy PDFs and five Pass 10 public PDFs supply a broader check of assessment extraction. Some files appear in both comparisons.

| Measure | Before | After |
| --- | ---: | ---: |
| Correct annotated fields | 43/51 | 51/51 |
| Complete contact records | 10/14 | 14/14 |
| Correct office-hours links | 9/12 | 12/12 |
| Duplicate fragments per annotated contact | 2/14 | 0/14 |
| Missing annotated contact fields | 8/45 | 0/45 |
| Complete source passages | 0/7 | 7/7 |
| Wrong automatic acceptances among annotated decisions | 0/65 | 0/65 |
| Unnecessary review questions | 7/9 | 0/2 |
| Legitimate unresolved questions retained | 2/2 | 2/2 |
| Questions per syllabus | 1.125 | 0.25 |
| Additional structural blockers | 1 | 0 |
| Median warmed import wall time on this machine | 73 ms | 49 ms |

The retained questions concern the conflicting course codes in Adaptability and the conflicting deadline in Problem Solving. The question counts represent what the resolver offers, including optional prompts, rather than observed student effort. Wall times include PDF extraction and interpretation and vary with the host and cache. Zero incorrect acceptance is specific to the scored decisions.

The eight legacy PDFs retained all **75 assessments, 6 grading groups, 11 group links, 2 flexible requirements, and 9 explicit timetable patterns**, with zero unmatched assessments or incorrect matched dates and weights. The three public development PDFs retained **10/10** annotated top-level grading rows and five linked assignment shares. The two previously challenging PDFs improved from **3/8 to 8/8** top-level grading rows and from one to two correct course identities, with no extra weighted entries. The 12-case constrained inference benchmark remained at **10/12** correct with zero false corrections. [Evaluation sources](../evaluation/README.md).

A separate check used the cached UBC STAT 302 outline from the earlier evaluation. Both versions retained the Monday/Friday lecture hours and informational grading mode. The baseline accepted the office identifier as the course code. The current version asks for the missing course identity and correctly attaches the contact's email to the name. It still needs manual grading entry for the capped points system and cannot recover the corrupted office label. This outline became a regression case after the check. The two other cached candidates with Toronto filenames were HTML responses, so they were excluded. [Earlier UBC evaluation](../evaluation/README.md#pass-2-results).

## Remaining limits and next milestone

PDFs with lost glyphs, unmarked scans, ambiguous multi-column sections, and irregular tables can still need manual interpretation. The reconstruction is bounded by visual lanes and explicit labels. Some rows begin outside a recoverable week block, and some headings lack a confident relationship to a value. Introductory material and complex conditional or capped grading may be available only in the original document notes. Data already reviewed in a saved course can corroborate contact identity. Separate queued drafts still require the existing review when they could be updates to the same course.

A future semester-wide timetable importer can produce evidence-bearing `DraftActivity` entries for identified courses and use the existing recurrence validation, occurrence expansion, protected-meeting checks, and confirmation flow. A missing syllabus meeting stays available to fill in later. Screenshot, photograph, PDF timetable, and calendar adapters are a later milestone. A future optional inference provider can take the existing bounded resolution task with candidates, source evidence, and validation rules and return a candidate or abstention through the same resolver. The importer runs independently of a model.

## Verification and reproduction

The application build, all 81 application tests, and the isolated HTTP adaptation smoke passed. The new importer tests cover the reported contact and note failures, two-column association, cross-page conditions, missing optional timetable data, same-course corroboration, offset grading cells, dual-season covers, and unsafe office-code fallback.

Headless Edge verified three public onboarding imports and two 390 px walkthroughs. The walkthroughs covered PDF and DOCX source previews, independent date and weight corrections, queue recovery after reload, the filename and cover course-code choices, and persistence of a linked instructor and a complete late penalty. The saved semesters contained zero automatically generated study sessions. The browser reported zero errors.

The corpus files stay outside Git. The cached UBC copy is only required for `--holdout`. Edge uses the existing isolated production harness and local Playwright installation.

```sh
git archive --format=tar -o data/pass11-baseline.tar 55bf702
mkdir data/pass11-baseline
tar -xf data/pass11-baseline.tar -C data/pass11-baseline
npm run build
npm test
node --import tsx tests/adaptation-smoke.ts
node --import tsx evaluation/evaluate-syllabus.ts --read-only --details --ids=classics,problem-solving,adaptability,calculus,history,civil,laboratory,history769
node --import tsx evaluation/evaluate-syllabus-resolution.ts --baseline=../data/pass11-baseline/server/features/academic/syllabus.ts
node --import tsx evaluation/evaluate-syllabus-resolution.ts --challenge --baseline=../data/pass11-baseline/server/features/academic/syllabus.ts
node --import tsx evaluation/evaluate-syllabus-reliability.ts --baseline-dir=data/pass11-baseline --details --holdout
node --import tsx evaluation/evaluate-syllabus-onboarding.mjs
```
