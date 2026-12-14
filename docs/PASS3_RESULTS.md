> Historical pre-pivot report (November 2026) — retained for provenance and syllabus extraction baseline context. Post-pivot Passes 2, 2.5, and 6 superseded parts of the syllabus pipeline; see [ROADMAP.md](../ROADMAP.md), [CONTRACTS.md](../CONTRACTS.md), and [evaluation/README.md](../evaluation/README.md) for current behavior.

# Pass 3 implementation and evaluation

Implemented November 30, 2026. The starting working tree was clean. Pass 1/2 architecture, evaluations and limitations were reviewed before implementation. No student database was reset, no destructive Git operation was performed and no generative dependency/provider or VoiceOS path was added. Passes 4–6 remain outside this implementation.

## Architecture and technology decision

The importer now has a non-generative, local pipeline:

1. Validate PDF signature, size and filename; extract PDF.js text items with page geometry.
2. Retain aligned cells, visual rows, headings and short wrapped grading-table rows. Keep week/topic/assessment columns distinct; a week column alone is not an assignment deadline.
3. Combine academic terminology, assessment-first candidates, strict Chrono date components, explicit document term, percentages and negative policy/reference evidence. A short visual paragraph can associate a deadline with a unique previously identified component. Conflicting prose/table facts stay unresolved.
4. Return an editable, non-persisted draft with evidence, reasons, missing/conflicting/section-selection states and evidence scores.
5. Confirm the reviewed course structure through shared validation and a single Store transaction, retaining immutable source bytes and an import receipt. The existing academic allocator handles priorities, class protection, adaptation and proposals.

The interpretation implementation is in `server/features/academic/pdfLayout.ts`, `syllabusInterpreter.ts`, `syllabus.ts` and `syllabusReview.ts`. Academic activities use `activities.ts`; pure recurrence/time functions live in `shared/academicCalendar.ts` and `calendarTime.ts`. The existing dialogue/controller and shared React review call the same services. There is no separate syllabus assistant, second scheduler, general agent framework or document inference server.

| Candidate | Evaluation and decision |
|---|---|
| pdf-parse 2.4.5 | Kept for comparison/diagnostics. Actual `getText` and `getTable` were run on all six outlines (40 pages). Text extraction worked; `getTable` returned zero tables on all six, including visually ruled civil/laboratory tables. This does not mean the library never recognizes tables. |
| PDF.js / pdfjs-dist 5.4.296 | Selected public `getTextContent` geometry API. Now an explicit dependency at the exact version already used transitively by pdf-parse. Preserves positions/cells needed for evidence and relationship checks without another runtime or model. |
| Chrono 2.10.3 | Reused strict parsing and certainty flags. Missing years require stated document-term evidence; slash dates and ambiguous ranges remain reviewable. Relative chat dates continue to use the existing language context. |
| Compromise 14.21.0 | Reused for bounded noun singularization/component matching and people candidates. No custom learned document model was trained or claimed. |
| Existing MiniLM / fast-fuzzy dialogue stack | Retained for conversation/record resolution. It is not treated as a calibrated document classifier or used to authorize writes. |
| Tesseract.js | Documentation evaluated, not benchmarked or installed. It does not directly accept PDFs; OCR requires a rendering/recognition pipeline and language assets. OCR is deferred with an actionable scan error. |
| Camelot, Tabula and Docling | Documentation/research comparison only, not performance-tested here. They offer stronger layout/table options but introduce Python/Java or additional model pipelines. No generative Docling/VLM mode is selected. This pass uses the existing JavaScript stack; difficult merged/multiple-column layouts remain a reason to revisit specialized table extraction. |

Primary references: [pdf-parse](https://github.com/mehmet-kozan/pdf-parse), [PDF.js API](https://mozilla.github.io/pdf.js/api/draft/api.js.html), [Chrono](https://github.com/wanasit/chrono), [Compromise](https://github.com/spencermountain/compromise), [Tesseract PDF limitation](https://github.com/naptha/tesseract.js/blob/master/docs/faq.md), [Camelot parsers](https://github.com/camelot-dev/camelot), [Tabula](https://tabula.technology/), [Docling model catalog](https://docling-project.github.io/docling/usage/model_catalog/). PDF.js/pdf-parse use Apache-2.0; Chrono/Compromise use MIT. No new OCR/model distribution license is introduced.

The raw comparison is [pass3-parser-comparison.json](../evaluation/pass3-parser-comparison.json). PDF.js geometry passes took approximately 61–321 ms in that probe, after pdf-parse had already initialized PDF.js. pdf-parse text+table passes took approximately 176–1819 ms. These are sequential diagnostic timings with cold/warm effects, not a controlled benchmark proving a speed ratio. A civil-engineering source page was rendered and visually inspected to verify its week/topic/assessment columns.

## Academic records and safe import

Course details retain supported term, instructor/contact/location/delivery information and evidence. Dated assessments keep their existing IDs, grades and service behavior, with optional provenance/submission details. Incomplete assessments and aggregate grading components are stored as non-blocking academic facts, with nullable dates/weights. Resolving a complete individual assessment promotes that fact to the ordinary Assessment record with its stable ID; the incomplete copy is removed.

Activities distinguish lecture, tutorial, lab, seminar, officeHours, review, help, reading, preparation and incomplete assessment knowledge. They retain course/section/person/location/appointment relationships, optional/confirmed flags, evidence, weekly schedule, effective-date changes and occurrence overrides. `relatedAssessmentId` provides a checked course/assessment relationship where explicitly supplied. Readings and assistance do not create speculative mandatory workload or automatically raise weekly targets.

Four public services were added: `confirmSyllabus`, `saveAcademicActivity`, `editAcademicActivity` and `attendAcademicOpportunity`. There are now 30 public services and three assistant-internal services. All new external/assistant payloads use Zod schemas; direct activity/import services also validate their inputs.

Confirmation checks semester, revision, source hash and reviewed fields. Course/assessment/activity/exception/document metadata and the receipt commit together. A failed transaction removes its new immutable blob and leaves academic state unchanged. Identical PDF bytes reuse the saved receipt after reload/restart. Revised bytes compare normalized assessment titles; a changed date/weight/schedule needs an explicit replacement decision. Ambiguous matches require selection, historical/graded assessment updates are protected, and omitted entries do not imply cancellation. Source reimport is bounded reconciliation, not arbitrary semantic version merging.

The review supports edits, inclusion/exclusion, additions, missing fields, grading categories, source evidence, section selection, class protection, exceptions, existing-course differences and stale-review refresh. Incomplete facts can remain unknown. Conflicting facts require an explicit reviewed choice. Course identity is preserved when importing into an existing course; ordinary course editing remains available.

## Recurrence, office hours, calendar and conversation

Weekly recurrence reuses existing weekday conventions and the engine's IANA wall-clock conversion. It supports explicit teaching/semester boundaries, interval weeks, locations, section selection, course/term exceptions, stable `seriesId@date` occurrence IDs and DST. A clock gap fails rather than shifting silently. Several distinct time ranges on one ambiguous activity line stay unscheduled for manual splitting. No lecture duration or AM/PM is invented.

One occurrence can change time/location/content or be cancelled; future/remaining-series patches preserve past occurrences and identity. “Entire series” means all remaining occurrences, with history protected. Moving a single anchored occurrence to a different local date is not implemented. Confirmed classes protect the shared allocator's occupied time; conflicts with other protected academic events, personal commitments or timed assessments are refused. The normal major-proposal approval rule remains unchanged. As with existing commitment edits, a saved fixed event can leave a pending study reconciliation that the student must approve.

Office hours are optional until one visit is chosen. Availability checks include actual study windows, classes, commitments, timed assessments and completed study. A visit creates a deterministic single commitment and the normal study proposal, without booking the whole series or increasing targets. Appointment-only/incomplete opportunities remain discoverable but cannot create an invented attendance time. Preparation is suggested from existing course study time; automatic preparation allocation is not claimed.

The calendar includes protected academic classes and a separate optional-opportunity visibility control. Classes, study, assessments/deadlines and personal commitments remain distinguishable. Courses includes manual activity editing, incomplete grading facts and an upcoming-help list.

Mr. Motion guides PDF attachment/review, summarizes actual counts and supports bounded assessment date/weight corrections, section selection, reading exclusions and office-hour weekday corrections in the import draft. Review changes do not mutate academic records. Concrete import confirmation uses the existing server-held reviewed action. Queries cover next midterm, essay/assignment weights, classes/tutorials, required readings, available help and deadlines before a saved reading week. Academic creation, recurrence edits/cancellation and accepted attendance use shared services. The existing dialogue manager handles follow-ups; there is no new conversational model. Complex/bulk fields still need the structured interface, and unlimited natural-language field coverage is not claimed.

## Real-document evaluation

Six public McMaster sources span calculus, history/humanities, civil engineering, mechanical laboratory work and biochemistry. There are 40 pages. Three documents were development sources; three were held out for the first parser run after human annotation. All documents used to diagnose/fix failures are now regression documents. This is a small, single-university diagnostic and does not establish performance across universities, languages or student populations.

Source URLs/terms are in [syllabus-sources.json](../evaluation/syllabus-sources.json); derived expected facts are in [syllabus-expected.ts](../evaluation/syllabus-expected.ts). Source hashes, field-level predictions, false positives and review proxies are retained. Copyrighted source PDFs/full extracted texts stay in ignored storage. Reproduce with `node evaluation/download-syllabi.mjs`, `npm run probe:syllabus`, `npm run eval:syllabus`. The downloader refuses changed source bytes until reviewed/re-annotated.

The initial held-out run had assessment precision **65.2%**, recall **93.8%**, matched date-field accuracy **33.3%**, weight-field accuracy **86.7%** and course-code identification **2/3**. Its output is preserved in [pass3-heldout-initial-results.json](../evaluation/pass3-heldout-initial-results.json). Failures included a year-before-term heading, wrapped grading rows, distinct paper/presentation deadlines and conflicting prose/table weights. Fixes informed the later run, so later results are not blind held-out accuracy.

Final six-document regression results are in [pass3-all-results.json](../evaluation/pass3-all-results.json): assessment detection **61/64 extracted rows matched (95.3% precision)** and **61/62 annotated components found (98.4% recall)**. Matched date-field accuracy is **59/61 (96.7%)**, including correctly retained unknowns; matched weight-field accuracy is **61/61 (100%)**, also including unknowns. Course codes matched **6/6**; the seven annotated complete recurring wall-clock groups were detected **7/7**; office-hour/consultation entry counts matched **10/10**. These last counts do not establish complete instructor/location association, broad activity precision or correct extraction of every teaching session.

There are **zero incorrect non-null dates among matched records** in that final set, plus **three unmatched dated rows**. The legacy conservative `wrongDateAssociations` field sums both categories; it must not be read as three proven wrong dates. Two unmatched rows are separately extracted paper deadlines alongside aggregate presentation/paper grading components, exposing an unresolved relationship the student must review. Another is a weak wrapped midterm label. One malformed wrapped calculus assignment is missed. The final score deliberately does not infer missing individual weights to make these rows complete. The report JSON records source-level review effort as flagged entries, missing fields and extra rows, not a timed usability study.

The measured final run's median document latency was about **0.48 seconds**, including interpretation; CPU/load and cold initialization vary. The runtime here was **Node 24.22.3 / npm 10.9.9, Windows, AMD Athlon Silver 3050U**. Previous Pass 2 hardware/timings are different and must not be compared as a speed regression. Corpus breadth, noisy two-column text, relative deadlines, aggregate schemes, lexical aliases and contextual metadata remain limitations. OCR was not evaluated on real scans because it is not supported; a generated image-only PDF verifies the actionable no-text failure.

Examples of difficult structures:

- Civil engineering: weekly dates are context, not inferred assignment due dates; category weights are not divided across nine assignments or two tests.
- Calculus: interim versus final grading weights remain conflicting; vague lecture AM/PM remains unknown; most explicitly numbered weekly deadlines are recovered, but one badly wrapped entry needs manual addition.
- Modern British History: proposal/prospectus aliases and contradictory paragraph/table dates are retained for manual choice; final draft prose can attach to its unique component.
- Biochemistry: a reversed term heading now supplies explicit year context; prose/table midterm-weight disagreement remains unresolved. A cross-midnight/ambiguous office-hour range is not silently corrected.
- Mechanical laboratory: multi-line components retain their grading columns; relative post-lab due intervals remain undated until actual lab dates are known.
- History seminar: ordinary reading/reference years do not become assessments; appointment consultation stays optional; separate paper deadlines are not given invented shares of combined grading weights.

## Preservation and verification

The existing v2 envelope gains per-term `academicVersion:1`, empty activity/exception/import-receipt arrays, and optional provenance/course details. Opening old terms preserves courses, assessment IDs/grades, sessions/logs, documents and semester ownership. The migration advances revision once to invalidate older pending decisions. No live student file was used in migration tests. Fresh terms initialize empty academic arrays.

Verification completed:

- `npm run build`: TypeScript and Vite passed.
- `npm test`: **70/70 passed**, with zero skips. Seven Pass 3 scenarios cover real PDF layout association, missing/conflicting facts, section selection, atomic/revised/retry imports, DST/recurrence scopes, office-hours acceptance/stale offers, preservation/migration and image-only/unsupported facts. Targeted Pass 3 reruns passed after the final extraction refinements.
- `node --import tsx tests/adaptation-smoke.ts`: passed, including isolated HTTP check-in → proposal → rejected unapproved major change → approval → refreshed context/briefing, capacity, history and persistence.
- `npm run eval:brain`: **34/34 development**, **24/24 end-to-end**, **12/12 additional safety**, and **9/9 workflows across 37 turns**. No incorrect automatic actions; **0/28 safety writes**. Raw intent retrieval remains 30/38 and is not authorization. Current rerun outputs are retained under `evaluation/pass3-brain-*`; prior Pass 2 evidence was preserved.
- The two initially failing greeting/break dialogue checks were reproduced on an untouched copy of the starting revision. A verified-directory encoder load plus `env.allowRemoteModels=false` repaired a pre-existing Transformers local-model lookup fallback; both now pass. This does not add a model or inference provider.
- HTTP tests require permitted loopback connections in this managed environment. Cold-start allowances now include diagnostic output; short startup windows initially failed. The final HTTP regression and smoke passed with local networking enabled.
- The built API was started on an isolated database/uploads. Browser visual verification could not complete: in-app loopback navigation timed out and native Chrome controls reported a minimized window. Rendered application layout, live file chooser and microphone behavior are therefore **unverified in this pass**. The civil PDF source layout was visually inspected; this is separate from app UI verification.

Before deployment, stop the database's sole API writer and copy the database **and uploads** together. Open/migrate the copy with isolated `DB_PATH`/`UPLOAD_DIR`, compare all term IDs, grades, documents, sessions and logs, and inspect proposals. Keep the pre-migration backup for recovery; an older build will ignore the new academic structures and cannot enforce class protection. To roll back, stop the new writer and deliberately restore the paired backup, or run the old version on copies for investigation. Do not reset real data to the seed or overwrite only one half of the database/upload pair.

## Manual end-to-end demonstration

1. Run `npm ci`, `npm run setup:nlp`, `npm run build`, then `npm start` against an isolated database/uploads. Use one writer. Create/select a term matching the source outline before importing; the seed date is October 19, 2026.
2. Open Mr. Motion, say “I've got my syllabus for math,” attach a text PDF, then “Review this syllabus.” Inspect the real count summary, full source, page/bounding-box evidence, missing facts and warning reasons.
3. Expand the structured course review. Select an existing course for supplementary documents, or supply a new course name/code. Check grading category totals; leave TBA final dates blank. Exclude irrelevant entries and add any missed assessment.
4. Try “The first midterm is actually October 22, 2026,” “That essay is worth 30 percent,” “I'm in tutorial section three,” and “Don't add the optional readings.” Verify the review changes while the planner remains unchanged. Resolve ambiguous references in the structured form when needed.
5. Set explicit lecture/tutorial/lab weekdays and start/end times, verify teaching boundaries and reading-week ranges, select only your sections, and check Confirm class to protect time. Verify office hours stay optional. Confirm the reviewed structure. If academic state changed meanwhile, refresh the review and inspect differences first.
6. Generate/review the normal study proposal and approve major changes. Switch calendar views. Confirm protected classes appear, optional office hours are hidden by default, and toggling opportunities only changes visibility. Inspect unscheduled minutes rather than assuming all demand fits.
7. Ask “When's my next midterm?”, “Do I have a tutorial tomorrow?”, “What classes do I have on Mondays?”, “Which assignments are worth the most?” and “When can I meet my math professor?” With an available opportunity, accept “Yeah, I'll go.” Check the single commitment and review any study proposal; no other office hours should be reserved.
8. In Courses, edit one class occurrence, then a future series segment; cancel a selected occurrence. Verify prior occurrences/logs stay unchanged. Resolve an undated assessment's missing fields; verify it becomes an ordinary assessment. Appointment-only office hours need an arranged meeting, not an invented time.
9. Import the same PDF again and verify no duplicate source/course/assessments. Import a revised schedule into the existing course, inspect old/new deadlines/weights and explicitly approve replacements. Reject an unwanted change and verify confirmed records are preserved.
10. Reload/restart using the same isolated database, verify course structures/documents/history, then complete check-in → proposal → approval → refreshed context. Elapsed calendar time must never mark study or classes completed.

Pass 4 should build explainable coaching/accountability on these facts and the existing engine. Keep academic results, missed/unreported work and student decisions explicit. Do not start behavioral learning or voice/personality redesign. Before broad deployment, extend extraction evaluation to more universities/social sciences, improve wrapped/relative/linked assessment relationships, and complete the outstanding visual walkthrough; those weaknesses should not be hidden by coaching language.
