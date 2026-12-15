# Pass 10 — Evidence-driven syllabus resolution

## Starting point

The checkout was clean at `e5e8d80` on `main`, aligned with the local `origin/main` ref. The handoff marked Pass 9 idle. We reproduced its build, 68 tests and isolated adaptation smoke and matched all 75 assessments in the eight available PDFs. Pass 9's bulk save, timetable opt-in, theme preferences and one Store transaction all carried forward.

Bulk correction could clear a weight conflict while answering a deadline question. The bulk card showed options without the evidence needed to pick between them. The source-linked editor defaulted to a sequence of general-purpose panels, and reload recovered only the last source opened. These were separate views of the same underlying draft.

## Changes

- `shared/syllabusResolution.ts` derives typed questions from the existing draft. It validates the current question, candidate membership, supported date or numeric range, course identity and applicable grading constraints. Each answer updates the draft alone. Separate deadline and weight questions retain the other conflict. Students can defer questions, preserve tentative dates, keep an unassociated address, or choose an explicit unknown where permitted. Group destinations and duplicate entries can be reviewed before import. Changes to an existing academic record still require the existing confirmation and replacement safeguards.
- Bulk and detailed review open the same question and source panel. The detailed editor remains available for related or structural changes, including timetable sections, contacts, grading rules and exceptions. Manual course creation shares the identity controls. Appearance in Settings uses the existing disclosure pattern and preserves the browser theme preference.
- PDF.js renders a nearby crop from the original page with an outline over the evidence. The four-page cache is shared with full-page browsing. DOCX previews preserve local paragraphs, tables and authored headers when available. The text equivalent shows the original extracted passage and relevant surrounding rows or headers. A missing position or source link falls back to an excerpt or an explicit message with the full file available. Source rows are transient, capped and kept out of the academic record.
- The per-semester IndexedDB queue retains unfinished source files and corrections through reload and partial saves. Older single-file drafts can migrate into it. The queue stores the file and encodes it as needed for extraction or confirmation. Sources and drafts stay local to the same browser origin.
- Deterministic parsing distinguishes release labels from explicit due dates, reads compact course codes when supported by cover layout, recognizes aligned grading summaries and reconciles same-title rows within a grading relationship. A numbered grading note can substantiate a group breakdown when its identifier, labels, order and weights agree with the group. A date or percentage without a reliable relationship remains unresolved. Alternative schemes and conditional weights still use existing source notes and projection safeguards. Inline instructor and TA names with adjacent emails can distinguish their respective office-hour opportunities.

## Document diagnostics

The eight legacy PDFs retained 75/75 matched assessments with no extra rows or incorrect matched dates or weights. The evaluator also retained 6/6 grading groups, 11/11 component links, 2/2 flexible requirements, 9/9 explicit timetable patterns and the expected course-code conflict. `--all` still expects the unavailable `biochemistry.pdf`, so the eight-file command uses explicit IDs.

Three additional public McGill outlines exposed problems before development. They were subsequently used to diagnose the fixes, so this comparison measures targeted improvements. The counts cover manually annotated top-level grading entries, the cross-referenced assignment breakdown, cover fields, and the indicated validation rules.

| Measure | Pass 9 | Pass 10 |
| --- | ---: | ---: |
| Course codes correct | 0/3 | 3/3 |
| Course names correct | 0/3 | 3/3 |
| Named top-level weights and group types correct | 5/10 | 10/10 |
| Other weighted top-level entries | 4 | 0 |
| POTH 305 named assignment shares linked to their group | 0/5 | 5/5 |
| GEOG 202 office-hour entries associated with the right roles | 0/2 | 2/2 |
| Required resolution questions using the same task derivation | 4 | 0 |
| Additional blocking validation errors outside those questions | 1 | 0 |
| Optional email association questions | 2 | 2 |

Public copies are [POTH 204](https://www.mcgill.ca/spot/files/spot/17_poth_204_course_outline_2024-25.pdf), [POTH 305](https://www.mcgill.ca/spot/files/spot/17_psyc_305_course_outline_2024-25.pdf) and [GEOG 202](https://www.mcgill.ca/geography/files/geography/geog202_w24_-_outline.pdf). The evaluator verifies the downloaded copies against fixed hashes. PDFs and model weights remain outside Git.

Two additional outlines were opened after freezing the parser changes. Both versions got 3/8 annotated grading rows and one of the two identities right. POTH 682 extracted no assessments from the slash-labeled, multi-line grading table. OCC1 620 missed one assignment in a two-column list and still required course identity and duplicate-activity review. On OCC1 620, all four derived questions had linked source and surrounding context in the new preview. These examples show where full manual entry and activity editing are still needed. [POTH 682 source](https://www.mcgill.ca/spot/files/spot/17_poth_682_course_outline_2024-25.pdf), [OCC1 620 source](https://www.mcgill.ca/spot/files/spot/17_occ1_620_course_outline_2024-25.pdf).

## Optional local inference

The experiment feeds each model one entity, one question, short evidence passages and a closed set of answer IDs plus `unresolved`. It validates the response with `applyResolution`. Six of twelve cases require abstention. A false correction means choosing a wrong candidate or supplying a candidate where the evidence is insufficient.

| Method | Correct outcomes | Correct resolutions | False corrections | Median wall time | First request | Runtime-reported model memory |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Deterministic clause and label baseline | 10/12 | 4 | 0 | Under 1 ms | 1–2 ms | No model |
| Qwen 3.5 0.8B Q8 | 3/12 | 3 | 9 | 261 ms | 7.96 s | 538 MB |
| LFM3 1.7B Q4 | 6/12 | 0 | 2 | 234 ms | 5.49 s | 1,171 MB |

This was a local Ollama 0.40.19 run with cached GGUF files, a 2,048-token context and one host. The models require Ollama plus their respective downloads. First-request time includes loading from disk. The reported `size_vram` is a runtime estimate and excludes the rest of the application's working set. A first-time download or CPU-only run was outside the measurement.

An embedding or entity matcher could rank contact or title candidates, but similarity alone cannot distinguish release from deadline, select a grading scheme, or establish the student's section. A trained classifier or natural-language inference model would need annotated positive and abstention cases and explicit rejection calibration. The cached MiniLM model was previously examined for intent and retrieval on a different task. This pass has no comparable classifier, embedding or NLI benchmark. The two measured models added errors and setup costs without a net reduction in correct manual resolutions. The shipping workflow needs no installed model or network service.

## Browser verification

The production build was exercised in headless Edge with a disposable database and upload directory. The three McGill PDFs each reached Calendar with the correct course code, retained grading relationships, and zero automatic study sessions. GEOG 202 used one file selection and three clicks, including class-time confirmation, in 1.54 seconds. POTH 204 and POTH 305 each used one selection and two clicks in 0.22 and 0.23 seconds. No full syllabus was opened.

A 390 px session uploaded a synthetic PDF, DOCX and text file together. It exercised a cropped original PDF, the highlighted DOCX excerpt, manual date and weight input, leaving data unknown, skipping and revisiting a question, opening the detailed editor, and resuming two corrected files after reload. The scripted walkthrough used 21 clicks, three field entries and one file selection in 0.94 seconds. The focused PDF canvas was 157 pixels tall. Verified the focused heading, saved evidence, all three saved source files, zero automatic sessions, zero horizontal overflow and no console or page errors. Also verified dark theme persistence and manual course creation. These counts and elapsed times describe scripted interactions on one machine. Student reading and decision times, screen-reader walkthroughs, and low-end CPU and memory measurements remain open.

The final application suite passed 72/72 tests. The isolated adaptation smoke and both scheduling and workload evaluators passed. The workload evaluator's full five-course scenario again reported zero forecast or allocator shortfall and zero check-fit, tight, or provisional flags.

## Reproduction

Place the public PDFs in `data/syllabus-corpus` as `pass10-mcgill-poth204.pdf`, `pass10-mcgill-psyc305.pdf` and `pass10-mcgill-geog202.pdf`. For `--challenge`, use `pass10-mcgill-poth682.pdf` and `pass10-mcgill-occ1620.pdf`. For a comparative run, extract `git archive e5e8d80` under ignored `data/pass10-baseline`. The optional browser harness accepts `MOTION_EVAL_PLAYWRIGHT` pointing to a local Playwright `index.mjs` and `MOTION_EVAL_BROWSER` pointing to a Chromium-based executable. It starts its own isolated production server.

```sh
npm run build
npm test
node --import tsx tests/adaptation-smoke.ts
node --import tsx evaluation/evaluate-syllabus.ts --read-only --details --ids=classics,problem-solving,adaptability,calculus,history,civil,laboratory,history769
node --import tsx evaluation/evaluate-syllabus-resolution.ts --baseline=../data/pass10-baseline/server/features/academic/syllabus.ts
node --import tsx evaluation/evaluate-syllabus-resolution.ts --challenge --baseline=../data/pass10-baseline/server/features/academic/syllabus.ts
node --import tsx evaluation/evaluate-syllabus-onboarding.mjs
```

For the optional benchmark, run a local Ollama server with the desired model on `127.0.0.1:11510`, or set `MOTION_EVAL_OLLAMA` to its loopback URL. Run `node --import tsx evaluation/evaluate-syllabus-resolution.ts --micro-only --model=qwen3.5:0.8b` or use `--model=lfm3:1.7b-q4_K_M`.
