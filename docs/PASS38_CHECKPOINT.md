# Pass 3.8 checkpoint

December 3, 2026 · Windows and Node 24.22.3

## Environment and source review

The ordinary server uses the system clock and an initially empty real profile in `data/profile`. `npm run dev:demo` uses the separate `data/fall-2026-demo` workspace and enables the clock toolbar. A new simulation starts September 1, 2026 at 9:00 a.m. Toronto time. Mode and simulated time survive restart. The original October demo was backed up to `data/backups/pass38-original-demo` and its SHA-256 matched `data/db.json`.

McMaster lists classes September 8 through December 10, a September 30 closure, reading week October 12–18, and final exams December 11–23. [Official sessional dates](https://registrar.mcmaster.ca/dates-and-deadlines/)

| Course | Section and meetings | Source |
| --- | --- | --- |
| COMPSCI 2LC3 Logical Reasoning for Computer Science | C01 Mon/Wed 14:30–15:20 and Fri 16:30–17:20. T05 Tue 08:30–10:20, starting the week after the first lecture. | [Instructor PDF](https://www.cas.mcmaster.ca/~kahl/CS2LC3/2026/COMPSCI_2LC3_Fall-2026_Outline.pdf) |
| MATH 3GR3 Abstract Algebra | C01 Mon/Wed 08:30–09:20 and Fri 10:30–11:20. T01 Tue 12:30–13:20. | [Official Simple Syllabus](https://mcmaster.simplesyllabusca.com/en-US/doc/efofzv5uq/Fall-2026-MATH-3GR3-C01-VANTUYLA-Abstract-Algebra?mode=view) and [instructor page](https://math.mcmaster.ca/~vantuyl/courses/2026_fall_math3GR3.html) |
| COMMERCE 3MC3 Applied Marketing Management | C02 Tue 14:30–17:20. | [DeGroote PDF](https://ug.degroote.mcmaster.ca/wp-content/uploads/sites/91/2026/08/COMM-3MC3-F26-C02-C08-Malik.pdf) |
| COMMERCE 3KA3 Systems Analysis and Design | C01 Wed 11:30–14:20. | [DeGroote PDF](https://ug.degroote.mcmaster.ca/wp-content/uploads/sites/91/2026/08/COMM-3KA3-F26-course-outline-Montazemi.1-1.pdf) |
| COMMERCE 3MB3 Consumer Behaviour | C04 Thu 11:30–14:20. | [DeGroote PDF](https://ug.degroote.mcmaster.ca/wp-content/uploads/sites/91/2026/08/COMM-3MB3-F26-Hupfer.pdf) |

Public MyTimetable returned one compatible timetable with full sections included. 3MC3 C02 was full when checked. The student and enrollment are fictional. MyTimetable put 4KH3 at 14:30 Monday, which conflicts with the 2LC3 lecture. The 4KH3 outline lists 11:30 Monday, so it was replaced with 3MB3. [McMaster MyTimetable](https://mytimetable.mcmaster.ca/criteria.jsp)

The Abstract Algebra PDF endpoint returned HTTP 500. Its document is a local print of the official public HTML. Four others are native publisher PDFs. The reviews preserve two Math grading schemes, conditional Logic midterm weights and unknown final-exam dates. Marketing’s team form gives conflicting dates. The Systems Analysis Assignment 2 date conflicts with the registrar’s September 30 rule. Both remain unresolved with evidence. Consumer Behaviour’s midterm weights are known and its outline does not assign dates. Each document stores its source URL, course code, term, hash and source format.

Alex’s grade targets, confidence, study windows, café shift and orientation are fictional. The shared scheduler generated 637 planned sessions and reported 67 minutes beyond capacity. Initial state has five complete assessments and 137 protected occurrences, with zero recorded grades, check-ins, logs, completed or missed sessions and pending proposals.

## Recreation

The five PDFs, extraction previews and source-checked drafts are local in ignored `data/fall-2026-sources`. File names and URLs are in [the demo setup script](../scripts/setup-fall-demo.ts). With the PDFs staged, `npm run setup:demo -- --extract` writes initial previews. Place the reviewed draft next to its PDF as `<filename>.reviewed.json`, containing the `sha256` of the PDF and the `draft` object in the existing syllabus schema. This PC already has all five reviewed files. The reset uses the saved reviews and exact hashes through the confirmation service. `npm run setup:demo -- --reset` snapshots the demo database and clock and recreates the term. Keep its immutable uploads with the backup and stop the API writer before replacing or restoring a database. No PDFs or excerpt caches are checked in.

## Practical intelligence

Chrono still resolves date phrases with the term and effective date. The existing forms, Zod, grounded records, services, lowdb and scheduler handle writes. Common event creation and direct planner reads take the conventional path. Saved syllabus questions go to the source reader, which can use Qwen to select passages. Reviewed grading alternatives use their captured evidence.

PDF.js remains the runtime parser. Offline pdfplumber 0.11.9 recovered the full COMPSCI timetable grid and found 1, 5 and 6 tables in 2LC3, 3KA3 and 3MC3 respectively. Default line-based mode detected zero tables in 3GR3 and 3MB3. Extraction took 1.4–6.0 seconds per document. This helped review of ruled tables. PDF.js already supports evidence-backed review in the existing Node process. The course identity parser now prefers a genuine header and adjacent course title over a room label or revision date.

The signed official Ollama Windows installer and existing `setup:ai` flow installed `qwen3.5:2b` (1.9B, Q8_0, about 2.7 GB). The structured setup check took 5.15 seconds including 3.45 seconds model load. On this PC, the initial model route took 70–75 seconds for two clear commitment openings because parameter extraction timed out. Clear commitment openings now use the ordinary parser and saved draft fields. Qwen answered an off-topic joke and interpreted an indirect bike-shop booking in a real turn against copied demo records. It remained slow and sometimes selected incomplete document evidence. Whole-outline 3MB3 inference timed out in the initial run and produced a reviewable deterministic draft. Exact unknown or conflicting assessment facts still require review. Recorded evaluation traces are local under `data/pass38-verification`.

The manual café-shift trace in `data/motion-ai-trace.jsonl` recorded 66.7 seconds for the cancellation opener, including a timeout in parameter extraction after Qwen had already classified and authorized the request. The September 19 reply spent 21.9 of its 22.9 seconds processing the selection prompt. Chrono had resolved the date, but selection never used it and the revision stayed unchanged. The assistant now matches the authorized request against saved commitments, then resolves a standalone date against those candidates in the profile timezone. The regression uses the original wording and verifies zero inference calls for the date reply, exactly one removed shift, no write for a date belonging to an unrelated event, and continued review for multiple same-day candidates. A request that still needs Qwen for intent and authorization can remain slow on this PC.

One live replay on a copy of the prepared demo took 26.1 seconds for the opener with two Qwen calls and 394 milliseconds for the date reply with zero model calls. The first turn asked which shift. The second removed only the September 19 campus café shift. The other commitments and study logs matched the original records.

## Verification

The final build and all 110 tests passed. The built app served the prepared demo on localhost with the clock set to September 1, five courses and five documents. The final automated clock regression reopened the workspace in both modes, tested Toronto midnight and daylight-saving transitions, and verified persistence without changing academic records.

The isolated adaptation smoke passed check-in → proposal → rejection without approval → approval → refreshed context and briefing. The isolated recreation test built the five-course demo twice from the local review cache, with a database and clock backup. Browser checks covered September 1, the first instructional week, same-composer clarification and saved commitment, reading week, mid-semester, the end of teaching, real-time onboarding, reload and return to the saved simulated date. The browser found that an unrelated protected overlap could block a class cancellation. Occurrence edits now validate the affected activity and requested dates.
