# Syllabus importer release and progressive review

The local production target at `127.0.0.1:3001` was offline before this pass. The last published source revision was `d633a20`, importer 15B.2. The running production build now serves 15B.3.1 with both experimental importer flags off. The release uses the existing database and uploads. The health endpoint returned 15B.3.1 and the root page served the newly built frontend. The database checksum matched the pre-release backup after startup.

## What students can do

Onboarding and Courses share the field-level resolver. Supported date and weight alternatives show up as buttons beside their evidence. Choosing one applies it directly and preserves other conflicts on the same assessment. An unsupported value can stay open, or the student can enter it in the focused question. The assessment preview includes groups and undated assessments. Students can open any assessment in the detailed editor and change its title, weight, deadline, group or other applicable settings. The schedule editor retains its recurrence controls.

When a source line gives an explicit deadline with a month and day but omits the year, the proposal can use the selected semester’s year. The draft stays undated until the student acts. A shared preview lists each affected assessment, date and excerpt before applying the year together. This pass uses a narrow named-date layout. Shared recurrence, grading distribution and start-date corrections need separate source evidence and verification.

The deterministic path already retained competing date and weight values but the selector required an extra confirmation after choosing one. Some options had no corroborating excerpt. The Lab hybrid also chose the first qualifying date-role match and discarded other scored candidates. It recovered three net exact deadlines on validation and introduced a wrong association. The website uses source-backed deterministic suggestions and keeps the model in the Lab. Future evaluation can compare its ranked role-and-assessment matches to the website candidates on the same frozen examples before using them in preview.

## Verification and student effort

The fixed validation snapshot `ds-b80755cb5c56` contains nine fully reviewed syllabi. The published reference scored 31/36 assessment matches, 8/19 deadlines and 27/32 weights. The default release scored 35/36, 10/19 and 32/32. The registered hybrid scored 13/19 deadlines with one incorrect association. All five public regression PDFs matched their 53 expected assessment records, dates and weights, including correctly open values. The legacy `biochemistry.pdf` was unavailable. No locked test documents were opened or used for fitting.

| Simulated measure | Frozen validation result |
| --- | ---: |
| Required corrections per syllabus in the scoped estimate | 2.33 |
| Interactions per syllabus with prior controls | 4.00 |
| Interactions per syllabus with progressive review | 3.44 |
| Fields estimated to need typing across nine syllabi | 14 → 11 |
| Syllabi estimated to need no typing | 4/9 |
| Unresolved verified fields with the correct value in the first two choices | 4/12 |
| Unresolved verified fields with the correct value in the first three choices | 4/12 |
| Unresolved verified fields resolvable using a suggestion | 4/12 |
| Displayed candidates without linked support in the scoped evaluation | 0 |
| Incorrect populated values without a required review prompt | 1 |

The estimate compares the two control designs on the same extraction output. It covers identity, missing or extra assessment and group records, deadlines and weights. It estimates actions for the scoped corrections before navigation and confirmation. A missing record counts as one interaction and one typed field, so the figures are lower bounds. A choice counts as supported when it carries matching draft evidence. The benchmark does not independently validate every displayed alternative. The five-file mobile browser walkthrough applied two individual choices and three dates in a shared preview without typing those corrections. It then opened a confidently extracted assessment from the preview and manually edited its weight. Across its isolated sessions it saved three public PDFs, checked that preview left database bytes unchanged, and confirmed that a previous semester’s records were preserved. Browser automation time is not student usability data. No student review completion time has been collected.

Reproduce the frozen evidence with `npm run lab -- evaluate --interpreter motion-deterministic --dataset ds-b80755cb5c56 --split validation --json`. The prior source run is `2026-12-23T00-00-41-657Z-interpreter`, the final effort run is `2026-12-23T00-04-11-049Z-interpreter`, and the hybrid run is `2026-12-22T23-57-27-744Z-hybrid-end-to-end`. The [evaluation guide](../evaluation/README.md) describes the browser harness.

The application and Lab builds, 156 automated tests and adaptation smoke passed. The older Pass 10 browser script stopped at its first upload because it assumes the import form is the initial onboarding screen. The progressive browser harness starts from semester setup and exercises the current flow.

## Recovery and correction feedback

The database and uploads backup is under the ignored `data/motion-release-15b31-backup` directory. The rollback build is under `data/training-lab-2026/deployment-first/origin-main`. The rehearsal started both versions sequentially on a single workspace copy and compared academic records and database bytes. For rollback, stop the 15B.3.1 listener before starting the verified 15B.2 fallback with the same absolute database and upload paths. Keep the current database for a code rollback. Restore the backup pair only for data recovery when appropriate.

While a draft is open, focused answers record whether the student used a source choice, accepted a term-year inference, entered a value manually, or left it open. A manual answer can reflect personal intent or an unrecognized syllabus statement. A future opt-in feedback flow can ask which applies, collect a minimal permission-cleared excerpt for source-backed reports, and route it to independent verification before any Lab fitting. The current release keeps review metadata inside unfinished drafts and collects no feedback or private sources for training.
