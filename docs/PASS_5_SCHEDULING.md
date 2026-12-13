# Adaptive learning and sustainable scheduling

## What changed

The previous allocator multiplied 240-minute course goals by priority, committed available days in date order and sometimes skipped breaks if a remaining window was tight. A preferred period acted as a repeated clock anchor. A shortened or missed session could add its minute deficit to ordinary demand. The deficit calculation included missed catch-up sessions, and unused extra minutes could affect later weeks. Fragmented windows could yield a flexible block even when no continuous window fit.

Pass 5 uses a shared weekly budget, separate daily limits, and finite estimates for dated assessment work. The allocator compares candidate placements across the week, and uses course targets as a starting point for the mix of regular study and assessment preparation. It accounts for existing study, workloads from classes and other commitments, campus gaps, actual deadlines, other sessions on the day, time since a course encounter and the desirability of keeping an existing session. The preferred study period contributes to placement alongside these factors.

Regular study can use short lecture reviews, retrieval and cumulative review. Assessment sessions use approaches such as problem-solving, assignment work, essay research, writing or exam practice when the saved title and timing support that choice. Session details explain an approach without inventing course content. The planner respects breaks, protected time and preferred session length when placing automatic work.

A missed optional review expires. Multiple recent misses can reduce later review for that course. Work that still needs attention before an assessment competes for space within the same budget. Explicit completion releases remaining preparation and keeps the original deadline and grades. A full session reported as struggling still consumes actual study time while leaving work open. Remaining assessment estimates appear in previews and the briefing when capacity is tight. Repeated struggle and grade targets beyond the remaining recorded weights can prompt the student to seek support or revisit a target.

## Research and product assumptions

- Practice testing and distributed practice support durable learning. Routine study therefore favours answering questions from memory, checking the answers and revisiting material on different days. Spacing depends on the time available before an assessment, recent activity and the kind of study. [Dunlosky et al. (2013)](https://journals.sagepub.com/stoken/rbtfl/Z10jaVH/60XQM/full) · [Donoghue and Hattie (2021)](https://www.frontiersin.org/journals/education/articles/10.3389/feduc.2021.581216/full) · [Cepeda et al. (2006)](https://pubmed.ncbi.nlm.nih.gov/16719566/) · [Cepeda et al. (2008)](https://doi.org/10.1111/j.1467-9280.2008.02209.x)
- Interleaved mathematics practice supports mixing related problem types within a session. The supporting classroom trial used seventh-grade classes. The planner treats rapid switches between unrelated courses as a scheduling cost. It uses explicit student reports to learn where further practice is needed. [Rohrer et al. (2020)](https://doi.org/10.1037/edu0000367) · [Make It Stick](https://artsci.washu.edu/faculty-staff/books/make-it-stick-science-successful-learning) · [How Learning Works](https://www.cmu.edu/teaching/principles/learning.html)
- Micro-break studies report modest improvements in vigour and fatigue, with inconclusive overall performance effects. The college sleep study found associations between sleep patterns and academic performance. These findings informed reserving recovery time and making late study optional through the student's settings. [Albulescu et al. (2022)](https://journals.plos.org/plosone/article?id=10.1371%2Fjournal.pone.0272460) · [Okano et al. (2019)](https://dspace.mit.edu/entities/publication/49087eeb-1244-4d7c-8296-5c91c4609c00)
- Research on time management covers well-being as well as performance. York's guidance emphasizes adjusting a starting workload to the individual and considering paid work. MotionAI's 6, 10, 12 and 20-hour profiles, 150-minute daily default, break thresholds, busy-day adjustment and task estimates are configurable limits or product heuristics. Their practicality and the right defaults need student evaluation. [Aeon et al. (2021)](https://journals.plos.org/plosone/article?id=10.1371%2Fjournal.pone.0245066) · [York University Teaching Commons (2025)](https://www.yorku.ca/teachingcommons/2025/07/31/how-much-study-time-is-enough/)

## Migration and demo

Existing workspaces acquire additive settings and retain courses, grades, targets, timetable, documents, past and completed sessions, logs and earlier proposal records. A revision bump makes old pending proposals stale. Today points to a preview of the new plan. Significant changes require approval. For recovery, stop the API and restore the copied database and its matching uploads directory with the earlier version.

The Store identifies the untouched Fall fixture by its record fingerprint, including its original sessions, logs, goals and absence of user changes. It replaces that fixture with a four-course student whose calendar includes lectures, a tutorial and lab, recurring café shifts, campus gaps, a family commitment, assessments and protected time. The allocator generates both the sample session history and the two-week plan. Sample reports show early completion, a missed midterm preparation session and a full study session with continued difficulty. A separate new database is another way to open the rebuilt demo. Customized workspaces derived from the old demo use the reviewed transition.

## Schedule evaluation

The same synthetic input records ran against the original allocator at `95bac4a` and the Pass 5 allocator. Times are in minutes. A recovery break violation means one timed session begins fewer than 5, 10 or 20 minutes after the previous one, by the previous session's duration. Consecutive time combines sessions separated by less than five minutes.

| Week | Study total | Peak day | Days used | Longest consecutive study | Break violations | Subject switches |
|---|---:|---:|---:|---:|---:|---:|
| Wide availability and no imminent deadlines | 461 → 380 | 461 → 75 | 1 → 7 | 210 → 30 | 6 → 0 | 11 → 9 |
| Difficult courses and competing deadlines | 1,428 → 720 | 900 → 120 | 2 → 7 | 405 → 45 | 11 → 0 | 27 → 12 |
| Work shifts, campus gaps and Sunday off | 1,316 → 555 | 420 → 150 | 6 → 6 | 135 → 45 | 13 → 0 | 22 → 9 |
| Repeated missed review | 641 → 361 | 641 → 66 | 1 → 7 | 345 → 36 | 11 → 0 | 11 → 8 |
| Severely limited capacity | 50 → 45 | 50 → 45 | 1 → 1 | 50 → 45 | 1 → 0 | 1 → 0 |

In the quiet week, each course had four study dates after the change, up from one. In the competing-deadline week, courses appeared on four or five dates, up from two. The shift fixture used three campus-gap blocks, down from eight, and late finishes fell from four to zero. Both versions kept its Sunday free. In the quiet week three sessions shared the most common starting time across seven days. Calendar routines remain possible where they fit. The repeated-miss fixture generated zero catch-up minutes, down from 180. The limited-capacity fixture placed one 45-minute session and still reported 915 minutes of unmet estimates and review targets. The old unmet-minute count used a different demand definition.

No assessment deadline violations or changes on immediate repeat previews appeared across the five fixtures. The protected-day, vacation, spring-forward and explicit exception tests separately exercise those boundaries. The warm weekly median across the five fixtures was 0.21–1.65 ms before and 0.69–8.63 ms after. The 61-day fixture took 12.87 ms before and 84.11 ms after, with 276 and 219 generated blocks respectively. Weekly figures use 25 in-process runs and term figures use 15. These timings exclude process startup, storage and rendering.

Run the evaluation with `node --import tsx evaluation/evaluate-scheduling.ts`. For a baseline using the same fixtures, save the original `server/features/academic/engine.ts` beside the current engine under a temporary name and pass that path as the script's first argument. The script never opens a workspace.

## Remaining evaluation

The production build and 40 tests passed. The isolated smoke verified a check-in, rejection of an unapproved major change, approved application and refreshed context. A 390 px Headless Edge walkthrough also exercised study instructions, check-in, approval, saving and reloading workload settings, dark mode and Calendar.

Student walkthroughs are needed to check how well students follow the suggested plans, whether a roughly 12-hour budget fits their circumstances, when heavier deadlines need earlier estimates, and how much alternation between short review and longer focus blocks feels useful. The evaluator measures schedule characteristics on synthetic records. Effects on learning, adherence and student well-being remain open questions.
