# Targeted syllabus date-role correction marathon

The canonical Training Lab saved **515 new date-role corrections** across 34 existing train syllabi from seven Ontario universities. Each correction identifies a distinct date mention by its source row and parsed date. The count measures date mentions, so a date can appear in both a grading table and a teaching schedule. Each occurrence has its own context and can have a different role.

| Confirmed source role | Corrections |
| --- | ---: |
| Teaching schedule | 361 |
| Assessment deadline or fixed assessment date | 147 |
| Assessment opening or release | 7 |
| **Total** | **515** |

The source resolved 509 dates previously classified as `other`, five dates previously classified as deadlines, and one date previously classified as a teaching date. Examples include assignment issue dates in a column headed “Handed Out”, a seminar cancellation that ends on the same date as an assignment deadline, and an online activity due a day early because of a holiday. Assessment windows with unspecified individual dates and passages with competing dates were left open.

| Institution | Corrections |
| --- | ---: |
| University of Guelph | 198 |
| York University | 130 |
| University of Toronto | 105 |
| McMaster University | 41 |
| University of Windsor | 23 |
| Queen’s University | 10 |
| University of Waterloo | 8 |

## Review and verification

The pass selected existing public departmental or faculty PDFs with train assignments and excluded redundant copies, cross-split links, evaluation-only sources and PDFs already identified in the standalone evaluation corpus. Codex read the relevant PDF layout rows, column headings and nearby text, then chose each role. The batch script carried those decisions into the Lab under `agent:codex-date-role-marathon` in verify mode.

The revision-checked write applied all 34 patches. Readback confirmed the 515 new labels and the matching verification receipts, preserved all earlier labels and log entries, and matched the original PDF hashes. Splits, datasets, model files, evaluation runs and the live student database matched their pre-pass hashes. This pass measured annotation results. It ran no fitting, importer evaluation or release deployment.

The local directory `data/training-lab-2026/marathon4/` contains `decisions.txt`, `evidence.json`, `patches.json`, `applied.json`, `verified.json` and the pre-pass annotation and log backups. The follow-up readback checks that these earlier labels and log entries survive the later revisions.

## Follow-up across the eligible train pool

The follow-up saved **616 source-reviewed decisions** across 49 existing train PDFs from eight Ontario universities. It corrected 516 previously proposed values or roles and added 100 missing assessment and time facts. The two passes combined saved 1,131 decisions and changed 1,031 earlier interpretations. Their document, operation and target keys had zero overlap.

| Review decision | Follow-up count |
| --- | ---: |
| Corrected date role | 131 |
| Corrected section kind | 258 |
| Corrected semantic fact | 118 |
| Rejected unsupported semantic fact | 9 |
| Added missing semantic fact | 100 |
| **Total** | **616** |

Codex reviewed date mentions and inherited section headings, then matched source rows to assessment and time candidates. The pass added missing quiz schedules with separately stated opening and closing dates. It corrected exact times for exams that had a date alone and retained competing exam dates where two parts of a syllabus disagreed. It also removed incorrect assessment timing candidates for a holiday notice and a midterm break. Several new semantic facts concern related fields of the same underlying assessment.

The eligibility scan found 49 public departmental or faculty PDFs with usable text, a train assignment and clean deduplication and split checks. It excluded 338 train-assigned documents whose source notes allow only local evaluation. The 1,000 additional-correction target for the follow-up was not reached on this batch.

The Lab applied all 49 revision-checked patches as `agent:codex-syllabus-marathon-followup`. Readback in a new process verified every saved label and correction against its log entry. It preserved previous annotations and matched pre-pass hashes for splits, datasets, model files, evaluation runs, and the student database. This pass performed source annotation only.

The local `data/training-lab-2026/marathon5/` directory contains the reviewed selections, explicit series, source evidence, patches, verification receipts and per-document annotation backups. Run `node --import tsx data/training-lab-2026/marathon5/commit-review.mjs verify` from the repository root to repeat the saved batch check against its recorded revisions.
