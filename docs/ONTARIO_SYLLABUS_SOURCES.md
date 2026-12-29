# Ontario syllabus source registry

Updated December 24, 2026. Counts refer to records retained in the canonical Lab (`data/training-lab-2026`, `971` total documents / `899` unique syllabi) unless a row specifies historical imports. The broad Ontario multi-university collection ran December 24, 2026 after fixing an RFC 9309 wildcard matching bug in [collect.ts](../training-lab/collect/collect.ts) (`rule.replace(/\*.*$/, '')` previously turned `Disallow: /*?` or `*/header.html` into `/` or `""`, falsely blocking UofT, Guelph, TMU, York, Waterloo, Queen's Chemistry, and Trent).

The [collector configuration](../training-lab/collect/ontario-sources.json) records fetch plans. A historical plan or visible download does not establish rights for new bulk acquisition or commercial fitting. Record the publisher's approved scope, retrieval time, hashes, term, and whether an export can be retained for evaluation or model fitting. Before assigning splits, check staged batches against the active Lab, legacy Lab and standalone evaluation corpus for byte hashes, normalized text, near duplicates and course and instructor revision groups.

## Tier 1 (McMaster & Hamilton/GTA Core)

| Institution and repository | Access and collection method | Documents and last success | Blocker or next verification |
| --- | --- | --- | --- |
| McMaster [Simple Syllabus](https://mcmaster.simplesyllabusca.com/en-US/syllabus-library) | The signed-out JavaScript library shows General Public listings with individual tagged PDF exports. | **0 automated portal-sourced** (1 public Engineering Simple Syllabus PDF collected from `eng.mcmaster.ca`: `Fall-2026-CIVENG-3C03`). | Campus Community requires sign-in. The McMaster tenant terms require written institutional permission for automated bulk collection; never bypass. Individual students may export and upload their own outlines directly into Motion. |
| McMaster [DeGroote Commerce and IBH](https://ug.degroote.mcmaster.ca/registration/commerce-courses/) | Public department and course description links to static PDFs. | 109 retained from the undergraduate host (Dec. 20). | Concentrated in business; evaluation-only receipts on historical batch. |
| McMaster [Engineering](https://www.eng.mcmaster.ca/) (ECE, MECH, CIVIL, SEPT, CAS), Health Sciences, Humanities, Arts & Science | Public department-hosted PDFs (`eng.mcmaster.ca/ece`, `mech`, `civil`, `sept`, `cas`). | **+18 new Engineering syllabi** collected Dec. 24 (ECE/MECH/CIVIL, including 1 Simple Syllabus export) on top of 28 prior non-DeGroote records (**155 total McMaster docs**). | Arts & Science directs current users to Simple Syllabus or Avenue. |
| Mohawk [Access Course Outlines](https://www.mohawkcollege.ca/future-students/pathways-and-credit-transfer/pathways-beyond-mohawk/access-course-outlines) | Recent outlines use MyCanvas or an academic-area request. | 0 in the Lab. | Authenticated LMS / request-based archive. |
| Redeemer [Transfer Admissions](https://www.redeemer.ca/admissions/transfer/) | Program, transfer and calendar information is public; full syllabi live in authenticated LMS shells or registrar requests. | 0 in the Lab (checked Dec. 24). | No public unauthenticated syllabus PDF repository established. Request permission-cleared samples through the Registrar or departments. |

## Tiers 2 and 3 (GTA, Southern, Southwestern, Central & Eastern Ontario)

| Institution and repository | Access and collection method | Documents and last success | Blocker or next verification |
| --- | --- | --- | --- |
| University of Toronto [Computer Science](https://web.cs.toronto.edu/undergraduate/courses/outlines) & [Rotman Commerce](https://rotmancommerce.utoronto.ca/) | Public department PDF archives (robots-compliant after RFC 9309 fix). | **22 retained** (12 CS + 10 Rotman Commerce), Dec. 24. | Additional Arts & Science departments (Math, Stats, Economics, Engineering) can be sampled from public archives as needed. |
| York University [LA&PS Course Outlines](https://course-outlines.laps.yorku.ca/past-session-offerings/) & Psychology | Public WordPress media API (`course-outlines.laps.yorku.ca/wp-json/wp/v2/media`) and public department PDFs. | **15 retained** (14 LA&PS across ADMS, ECON, POLS, MODR, PPAS, DEMS, EN + 1 Psychology), Dec. 24. | Broad multi-department archive; some older PDFs omit term headers. |
| University of Guelph [Psychology Course Outlines](https://www.uoguelph.ca/psychology/undergraduate/course-outlines) | Public department PDF archive (`PSYC*####*##` format). | **14 retained** (Psychology & Neuroscience), Dec. 24. | Other Guelph departments (e.g. CourseLeaf/MathStat) remain optional future expansion; `calendar.uoguelph.ca` is the valid host. |
| Toronto Metropolitan University (TMU) [ECBE Outlines](https://www.ee.torontomu.ca/undergraduate/outlines/) & ITM | Public engineering department PDF archive + public ITM PDF. | **12 retained** (11 ECBE + 1 ITM), Dec. 24. | Most non-engineering TMU courses host outlines inside D2L Brightspace. |
| Queen's University [Biology](https://biology.queensu.ca/), [Chemistry](https://www.chem.queensu.ca/) & [Psychology](https://www.queensu.ca/psychology/graduate-program/current-students/course-outlines) | Public department PDF archives (Chemistry unblocked after RFC 9309 `robots.txt` fix). | **32 retained** (14 Psychology from Dec. 20 + **10 Biology + 8 Chemistry** collected Dec. 24; 1 CHEM112 PDF is scanned/image-only). | SyllabusBank reuse terms remain unverified; kept out of automated collection. |
| University of Waterloo [CS & Psych public department PDFs](https://uwaterloo.ca/) | Public department-hosted syllabus PDFs. | **4 retained** (3 CS + 1 Psychology), Dec. 24. | `outline.uwaterloo.ca` redirects to authenticated Duo SSO (not bypassed); Arts repository restricts copying without written consent. |
| University of Windsor [Computer Science](https://www.uwindsor.ca/) | Public department PDF (`outline1_index.pdf`). | **1 retained**, Dec. 24. | Two legacy Lotus Notes PDF links failed fetch; most recent outlines live in Brightspace. |
| Brock University (`brocku.ca`) | Public syllabus template exists; site returned HTTP 403/WAF to automated clients (checked Dec. 24). | 0 in the Lab. | HTTP 403/WAF — never bypassed. Obtain user-provided or permission-cleared samples manually. |
| Wilfrid Laurier [MyLearningSpace](https://students.wlu.ca/academics/support-and-advising/educational-technologies/mylearningspace-guide/assets/resources/content.html) | Course shells inside authenticated LMS or departmental request. | 0 in the Lab (checked Dec. 24). | Authenticated LMS — never bypassed. |
| Ontario Tech, Trent & uOttawa | Institutional templates/catalogues sit behind Banner/myTrent/Brightspace login. | 0 in the Lab (checked Dec. 24). | Authenticated portals — never bypassed. |

## Existing reference institutions

| Repository | Retained and last success | Historical exceptions |
| --- | --- | --- |
| Carleton [Sprott](https://sprott.carleton.ca/undergraduate-students-course-outlines/) and other department archives | 414 retained, Dec. 20 | Sprott logged two duplicates and one 404. Physics skipped 47 paths under legacy robots matching. |
| Western [Computer Science](https://csd.uwo.ca/undergraduate/current/courses/course_outlines_archive.html), Psychology and Sociology | 227 retained, Dec. 20 | One oversized CS file. Seven Sociology targets returned HTML and one was a duplicate. Screening removed non-outlines. |
| Michigan State [Psychology](https://psychology.msu.edu/academics/undergraduate/course-information) | 69 retained, Dec. 20 | Reserved unfamiliar-institution cohort. Independent gold labels are pending. |

Collection provenance receipts for the December 24 multi-university run are stored in `data/training-lab-2026/collect-runs/`. All HTTP 403/WAF responses, SSO redirects, and login-gated LMS portals were respected without bypass.
