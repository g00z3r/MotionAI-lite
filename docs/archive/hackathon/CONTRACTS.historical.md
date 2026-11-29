# Shared application contracts

`shared/types.ts` and `shared/services.ts` are the source of truth. `src/api.ts` implements the typed asynchronous HTTP client. `server/core/services.ts` composes the feature implementations. The frontend does not select mock versus real services; feature owners replace their own implementations in place.

## Representations

- IDs are stable strings. Seed IDs are readable; new records use UUIDs.
- Calendar dates are `YYYY-MM-DD` in `StudentProfile.timezone` (`America/Toronto`). The demo starts on `2026-10-19`; all current-date logic reads `StudentContext.today`.
- Timestamps are ISO 8601 with a UTC offset; availability uses 24-hour `HH:mm` and weekday 1=Monday through 7=Sunday.
- Durations are nonnegative integer minutes. Confidence and difficulty are integers from 1–5. Grades, target grades and assessment weights use 0–100 percentages.
- Assessments have fixed `dueDate`; commitments have fixed start/end timestamps. These are separate from flexible study allocations.
- A timed `StudySession` has `mode: 'timed'`, date, start/end and durationMinutes. A flexible session has `mode: 'flexible'`, date and durationMinutes, with no invented time slot.
- Every session has `planned`, `completed` or `missed` status. StudyLog records actual minutes and the reported result independently of the plan. Completed/past sessions and logs survive regeneration.
- Course currentGrade is the weighted average of graded assessments only. Null grades are ungraded, not zero. AcademicProgress.averageGrade is the simple mean of course currentGrade values in this mock.

## Domain records

| Type | Required fields (optional marked `?`) |
|---|---|
| StudentProfile | id, name, timezone, semesterStart, semesterEnd, preferredSessionMinutes, studyPreference (`morning/afternoon/evening`) |
| Course | id, code, name, color, difficulty, confidence, currentGrade, targetGrade |
| Assessment | id, courseId, title, dueDate, weightPercent, gradePercent (number or null) |
| AcademicGoal | id, courseId, targetGrade, weeklyMinutes |
| Availability | id, weekday, startTime, endTime |
| Commitment | id, title, start, end |
| StudySession | id, courseId, assessmentId?, date, durationMinutes, status, title, mode; start/end for timed sessions |
| StudyLog | id, sessionId, date, actualMinutes, status (`completed/missed`), confidence? |
| DailyCheckIn | id, date, confidence (course ID → 1–5), note |
| DailyBriefing | id, date, text, plannedMinutes, completedMinutes |
| ScheduleChange | id, sessionId, before (session or null), after (session or null), reason |
| ScheduleChangeProposal | id, sourceRevision, reason, changes, severity (`minor/major`), status (`pending/applied`), unscheduledMinutes |

StudentContext contains revision, today, profile, courses, assessments, goals, availability, commitments, sessions, logs, checkIns and proposals. All consumers refetch it after mutations. Polling every two seconds also picks up changes from a separate adapter call.

## Exact service inputs and outputs

Each call takes one input object and returns a Promise of the output. One demo student is implicit; no student ID parameter or authentication is required.

| Method | Input | Output / mock behavior |
|---|---|---|
| getStudentContext | `{}` | `StudentContext` snapshot |
| updateStudentProfile | `{patch: {name?, preferredSessionMinutes?, studyPreference?}}` | Saved `StudentProfile`; identity, dates and timezone stay fixed |
| importSyllabus | `{filename: string, pdfBase64: string}` | `{course: Course, assessments: Assessment[], source: 'mock'|'ai', warnings: string[], draft?: SyllabusDraft}`; real PDF + AI preview, never persists; incomplete values retained in draft (see extension below) |
| generateSemesterPlan | `{start: LocalDate, end: LocalDate}` | Persisted `ScheduleChangeProposal`; mock illustrates a future allocation move, not full semester generation |
| getSchedule | `{start: LocalDate, end: LocalDate}` | `{sessions: StudySession[], commitments: Commitment[], assessments: Assessment[]}` within inclusive date range; commitments overlap the range |
| logStudySession | `{sessionId: string, actualMinutes: number, status: 'completed'|'missed', confidence?: number}` | Persisted `StudyLog`; updates session result and optional course confidence |
| submitCheckIn | `{date: LocalDate, confidence: Record<string,number>, note: string, reports: StudyReport[]}` | `{checkIn: DailyCheckIn, proposal: ScheduleChangeProposal}`; atomic save of reports, confidence, check-in and mock pending major proposal |
| updateAvailability | `{availability: Availability[]}` | Saved `Availability[]`; replaces the list; does not reschedule by itself |
| recordGrade | `{assessmentId: string, gradePercent: number}` | Saved `Assessment`; updates course weighted currentGrade |
| updateAcademicGoal | `{goalId: string, targetGrade: number, weeklyMinutes: number}` | Saved `AcademicGoal`; also updates course targetGrade |
| previewScheduleChanges | `{reason: string}` | Persisted `ScheduleChangeProposal`; active sessions stay unchanged |
| applyScheduleChanges | `{proposalId: string, approved: boolean}` | Applied `ScheduleChangeProposal`; rejects stale or unapproved major changes |
| getDailyBriefing | `{date: LocalDate}` | `DailyBriefing` derived from current sessions/logs; deterministic text |
| getAcademicProgress | `{}` | `{completedMinutes, plannedMinutes, completedSessions, averageGrade}` |

`StudyReport` has the same fields as logStudySession input. Session reports accept only past/current planned sessions and can be submitted once per session. Missed sessions must have zero actual minutes. Check-in dates must equal the simulated date. Unknown references fail. Profile names are 1–100 characters; session preference is 5–240 minutes; general minute inputs are 0–10080; notes are at most 2000 characters. Availability end must be later than start. Range start must be no later than end.

Syllabus input is JSON base64 (not multipart), filename ending `.pdf`, maximum 10 MB in UI and approximately 14 million base64 characters at API. The server validates and parses the actual PDF with pdf-parse before calling OpenAI; scanned/image-only PDFs require manual entry or an externally OCR-processed document.

## State, approval and history

The server is authoritative. All writes use `Store.mutate`, which serializes writes, clones before mutation, rolls back validation failures and persists via lowdb atomic writes. Each successful mutation advances the global revision. Reads return clones. One process owns each database file; never run multiple API instances against it.

Preview persists a proposal without changing active sessions. `sourceRevision` matches the state revision after preview is saved. Any later mutation makes a pending proposal stale; request a new preview. Applying an already applied proposal returns it without applying its changes again (the wrapper still advances the revision).

The foundation mock moves the first future planned flexible allocation one day later, never beyond semesterEnd. It always produces a major proposal, possibly with no changes if no eligible session remains. Its output is a fixture for integration, not a capacity-aware schedule. The full engine must respect availability, commitments and semester boundaries, and report unscheduledMinutes rather than overbook.

B also keeps two internal exports stable for C's atomic check-in orchestration: `preview(state: StudentContext, reason: string): ScheduleChangeProposal` and `apply(state: StudentContext, proposalId: string, approved: boolean): ScheduleChangeProposal`. These mutate the supplied draft only and perform no disk writes. Call them inside `Store.mutate`; preview sets sourceRevision to the revision after that transaction commits. Do not call an asynchronous service mutation from inside another mutation.

The agreed full-engine default is: a minor change moves at most one future timed session within the same day by no more than 30 minutes, preserves its duration, and creates no conflicts. Other changes are major. B implements classification and C's check-in orchestration applies minor proposals automatically; major proposals remain pending until explicit approval. The foundation demonstrates the major path only. Application services keep this policy common to voice and UI.

## HTTP and errors

All services use `POST /api/services/<exactMethodName>` with the input as the JSON body. Success is `{data: <output>}`. Failure is `{error: {code, message}}` with HTTP 400 for domain/input errors, 404 for unknown references/services and 500 for unexpected failures. The client throws an Error containing code and message. HTTP input uses Zod schemas in `server/core/validation.ts`; adapters calling server services directly must validate equivalent inputs first.

Typical codes: `INVALID_INPUT`, `NOT_FOUND`, `APPROVAL_REQUIRED`, `STALE_PROPOSAL`, `HISTORY_PROTECTED`, `ALREADY_LOGGED`, `FUTURE_SESSION`, `INVALID_DATE`, `DUPLICATE_REPORT`. A failed compound check-in leaves the entire state unchanged.

`GET /api/health` returns `{ok:true,mode:'mock'}`. Outside production, `POST /api/dev/advance-day` advances today by one date and `POST /api/dev/reset` replaces demo data while retaining a monotonic revision. They return `{data: LocalDate}`. UI clock controls appear only in Vite development mode. Advancing the clock does not silently mark sessions missed.

## VoiceOS boundary

Developer C first verifies the actual hackathon integration method and credentials. No VoiceOS SDK, endpoint or transport is assumed. `src/features/voice/VoicePanel.tsx` is a replaceable mock command surface receiving `ApplicationServices`; server-side adapter code belongs in C's accountability directory until its transport is known.

Map recognized intent to an existing typed service: study report → logStudySession; evening check-in → submitCheckIn; availability → updateAvailability then preview; grades → recordGrade then preview; briefing → getDailyBriefing; progress → getAcademicProgress. Read context to resolve a spoken course/session name to a stable ID. Validate structured inputs and ask for clarification for ambiguous names. Require an explicit confirmation before applying a major proposal. Never duplicate scheduling logic, bypass the persistence store, or expose credentials to the frontend. A remote provider may need a tunnel; add it only once the real transport requires it.

## Semester and editing extensions

The existing 14 services remain callable. Eight additional typed methods are defined in shared/services.ts:

| Method | Input | Output |
|---|---|---|
| listSemesters | `{}` | `Semester[]` |
| createSemester | `{label,start,end}` | `Semester` with UUID; does not select it |
| selectSemester | `{id}` | Selected `StudentContext` |
| updateSemester | `{label,start,end}` | Saved `Semester`; dates must contain existing assessments/history |
| saveCourse | `{id?,code,name,color,difficulty,confidence,targetGrade}` | Created/updated `Course`; creates a goal for a new course |
| saveAssessment | `{id?,courseId,title,dueDate,weightPercent}` | Created/updated `Assessment`; new grade is null |
| saveDocument | `{id?,courseId,title,filename?,base64?}` | Saved `CourseDocument`; new files require bytes/name; omit bytes to rename |
| removeDocument | `{id}` | `{removed:true}`; assessments remain |

StudentContext now includes `semester:{id,label,start,end}` and `documents:CourseDocument[]`. Documents have id, courseId, title, filename, size, uploadedAt and a server-generated blob identifier. Raw file bytes stay outside the JSON database. `GET /api/documents/:id` downloads an attachment in the active term as application/octet-stream. All files are downloads rather than inline executable content. File replacement keeps the document ID, and orphaned old blobs are retained locally.

Database v2 wraps independent contexts in `{version:2,activeId,revision,terms}`. Legacy data is migrated once and preserved. Study preferences and availability belong to the term; student name is shared across terms. Every mutation increments the global revision, so selection and edits make earlier proposals stale. `Store.scope(id)` checks the expected active semester inside the serialized transaction. The typed client sends `X-Semester-Id` for calls; mismatches reject with `SEMESTER_CHANGED` instead of saving into another term. Context reads discover the active term. Other clients should bind writes to the context's semester ID. The active term is local-server-wide for this single-student demo.

New terms start with empty records and use their start date as the simulated date. Blank-term briefing and progress return valid empty results. Availability rejects duplicate IDs, overlapping ranges, and reversed ranges. Deadline changes require a new schedule preview. Manual course and assignment creation works independently of extraction.

## AI syllabus preview extension (approved integration change)

`importSyllabus({filename:string,pdfBase64:string}): Promise<SyllabusResult>` now parses a real PDF and uses server-side OpenAI structured output. It never persists or changes revision. The response keeps `course`, `assessments`, `source:'ai'`, and `warnings`, adding optional `draft: {courseName:string|null,courseCode:string|null,assessments:{title:string,dueDate:LocalDate|null,weightPercent:number|null}[],warnings:string[]}`. Draft retains all incomplete rows. Legacy `assessments` includes only complete rows. Preview IDs are temporary; on confirmation use the IDs returned by `saveCourse` and `saveAssessment`, not preview IDs. Missing course name/code are empty strings in the legacy preview course and must be corrected before saving.

No service names or request signatures change. Student corrects/excludes incomplete rows, then the UI calls existing `saveCourse`, `saveAssessment`, `saveDocument`. New courses already get a 240-minute weekly AcademicGoal with the selected targetGrade; extraction defaults are target 85, difficulty/confidence 3, currentGrade 0. No dates or weights are filled with defaults. Course creation, assessment writes and document storage are separate Store transactions, with UI retry IDs retained after partial failure. Generation/approval remain unchanged.

Requires `OPENAI_API_KEY` on the server; optional `OPENAI_SYLLABUS_MODEL` defaults to `gpt-4o-mini`. Missing config is `AI_NOT_CONFIGURED`; provider/network/schema failures return `AI_PROVIDER_ERROR`, `AI_UNAVAILABLE`, `AI_INVALID_OUTPUT`. Invalid/unreadable, scanned and oversized text PDFs return `INVALID_INPUT`, `INVALID_PDF`, `NO_PDF_TEXT`, `PDF_TOO_LONG`. Credentials and provider error bodies are never returned. Maximum PDF size stays 10 MB; extracted text limit is 120,000 characters; no OCR support in this demo.

## Final academic pass (reserved with user for A/C)

This section supersedes the foundation/mock scheduling descriptions above. No service names or response types changed.

- `updateAvailability({availability, commitments?: Commitment[]})`: optional complete replacement of fixed commitments; omission preserves them. Empty array explicitly clears future commitments. IDs must be unique and offset timestamps must have end after start. Past commitments are protected. HTTP validation accepts at most 200 commitments. The response remains `Availability[]`.
- `saveCourse({...existingFields,currentGrade?:number})`: optional 0–100 current grade for a manual starting grade. Omission preserves an existing grade, or defaults a new course to zero. `recordGrade` subsequently recomputes current grade from graded assessments; manual current grade is not a grade forecast.
- Rest days use the existing model: omit all availability windows for the weekday. No new profile field.
- Profile study preferences, availability/commitments, course/assessment edits, grades and goals persist a preview atomically when a calendar/history or applied plan exists. The existing response is unchanged; refetch context to find its latest proposal. Empty onboarding workspaces still require initial generation. Saving multiple edits creates intermediate stale previews; review the latest one only. Minor/no-change edit proposals apply atomically in the same transaction. An explicit `previewScheduleChanges` after the last edit remains supported.
- `submitCheckIn` calls academic `adaptAfterCheckIn` atomically. Minor/no-change proposals are applied in that transaction; major proposals remain pending. Free-text notes are context only, not parsed instructions. Use existing structured course/profile/availability services for circumstances, then submit the check-in. Missed-day reporting uses one report per past/current session. Future planned sessions cannot be logged as work ahead; report additional actual minutes on a current/past session.
- Extra minutes offset outstanding catch-up in the same course before reducing future weekly demand. Recovery is not charged twice; earlier weekly credits are reconciled when the date advances. This remains a greedy current-context planner, not an optimizer or a historical goal ledger. Completed sessions, logs and assessment deadlines are never changed by preview/apply.
- `getDailyBriefing` retains its fields and now includes today's sessions/times, next-seven-day deadlines, priority courses and reasons, outstanding catch-up and unreported past work. It uses academic `academicBriefing`; no VoiceOS transport changes.

New terms start with empty records and use their start date as the simulated date. Blank-term briefing and progress return valid empty results. Availability rejects duplicate IDs, overlapping ranges, and reversed ranges. Deadline changes require a new schedule preview. Manual course and assignment creation works independently of extraction mocks.

## Voice commitment contract (Developer C handoff)

`addCommitment(input: {title: string; start: Timestamp; end: Timestamp}): Promise<Commitment>` is available through `POST /api/services/addCommitment` and the typed frontend client. Titles are trimmed, required and limited to 200 characters. Start/end must be valid ISO datetimes with an explicit offset or Z; end must be strictly later than start by absolute time. The server supplies a stable UUID and persists the commitment in the active semester through the single writer. When a calendar/history exists, the service creates a preview atomically and applies permitted minor/no-change proposals; major changes still require explicit approval. Adapters reuse that preview rather than creating another. Empty onboarding workspaces still require generation. removeCommitment is deferred.

Voice HTTP writes should send `X-Semester-Id` from the most recent getStudentContext response so an in-flight command cannot land in another semester. The service count is now 23 (14 original, 8 workspace/editing extensions, 1 commitment service).

The current calendar UI polls context every two seconds and displays commitments as timed events. Major proposals appear inline in Upcoming. VoiceExperience is currently the rendered browser speech/waveform component in Developer A's directory; VoicePanel's existing props are retained, but VoicePanel is no longer mounted by App. Developer C's MCP stdio integration can update the same HTTP services independently. Connecting its transcript stream to the animated UI is a separate UI/transport integration step.

## Voice/engine integration contracts

The original 23 ApplicationServices signatures remain unchanged. VoiceOS has 13 tools; browser fallback commands are handled by POST `/api/voice/command` with `{text,conversationId,semesterId}` and respond with `{data:<tool result>}`. This is a transport/controller endpoint over existing services, not another data store or scheduler. Browser conversations are serialized, semester-bound, and limited to 100 recent conversations in process memory. MCP tool calls are serialized per MCP session. No scheduling decision is duplicated in either adapter.

The real engine is active. Calls to submitCheckIn return the proposal created in their Store transaction; adapters settle that returned proposal directly. They do not preview a second time. Calls to previewScheduleChanges must resolve before applyScheduleChanges; sourceRevision anticipates the committed mutation. Academic updates are immediately persisted, but major scheduling changes stay pending. An intervening mutation invalidates a proposal and approval regenerates it for a fresh confirmation.

## Final B/main integration semantics

Voice grade, goal, availability and commitment handlers reuse the new proposal returned through refreshed context (new ID and matching revision). Check-in/confidence handlers keep their returned proposal. Standalone study reports explicitly request one preview, including full/extra minutes, so work ahead can remove unnecessary allocations. Explicit replans and stale approvals still regenerate through the shared engine; stale major proposals require fresh approval. Only the latest proposal is shown inline, avoiding older stale suggestions after a newer proposal auto-applies.

Intentional breaks are availability/commitments, not missed logs. Actual study is recorded in StudyLog.actualMinutes; extra time on current/past sessions can credit future obligations. Contracts have no separate intentionally deferred task status or completed-assignment credit: session status alone does not prove all planned minutes were studied, and assessment grade is distinct from study time. Do not invent logged minutes or treat a break as completed work. Weekly goals still apply to a course after an assessment is graded; this is not a historical academic-task ledger.

## Final synchronization: VoiceOS syllabus preview bridge

This supersedes earlier 13-tool/OpenAI-only syllabus descriptions. All existing application services remain callable. Two MCP tools are additive: read_pending_syllabus (parsed text) and stage_syllabus_review (validated interpretation for human review), for 15 total. The original importSyllabus OpenAI service remains optional and unchanged.

POST /api/voice/syllabus/upload accepts the existing filename/pdfBase64 fields plus semesterId; read accepts semesterId and optional draftId; review accepts semesterId, draftId and the existing validated SyllabusDraft shape; status accepts semesterId/draftId and returns a nullable SyllabusResult. These transport endpoints retain at most ten temporary previews, expire after 30 minutes/API restart, enforce the active semester and do not write student records. Interpretation treats PDF contents as untrusted data. Missing/ambiguous dates and weights remain null. The UI polls for a staged result, then uses existing saveCourse/saveAssessment/saveDocument services only after explicit confirmation. Generation and major approval remain through the common engine. No second writable database, alternate scheduler or provider key is introduced. See INTEGRATION_HANDOFF.md for verification boundaries.
