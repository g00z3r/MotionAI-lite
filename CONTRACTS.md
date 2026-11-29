# Current application contracts

Updated for Pass 1 on November 29, 2026. This describes implemented behavior, including limitations; [VISION.md](VISION.md) and [ROADMAP.md](ROADMAP.md) describe the target. Pass 1 retains all 23 service names; syllabus previews are now local. The former 14-service freeze is retired; there are currently **23 ApplicationServices methods**.

Read [shared/types.ts](shared/types.ts), [shared/services.ts](shared/services.ts), [HTTP validation](server/core/validation.ts) and the implementations together. Known discrepancies are listed below, not silently resolved by this document. The previous chronological contract document is [archived](docs/archive/hackathon/CONTRACTS.historical.md).

## Data representations

- IDs are stable strings; new records generally use UUIDs. Engine-generated session/recovery IDs are deterministic.
- `LocalDate` is `YYYY-MM-DD` in the student's IANA timezone; the seed uses `America/Toronto` and `today=2026-10-19`. Domain current-day logic uses `StudentContext.today`. New terms use their start date. Some display/filter paths still slice ISO timestamps; see the audit.
- Timestamps contain an explicit offset or `Z`. Availability uses `HH:mm`, weekday 1=Monday through 7=Sunday. Omitted weekdays are rest days; windows must be ordered, non-overlapping and have unique IDs.
- Durations/actual minutes are nonnegative integers; allocated sessions require positive duration. General minute inputs are 0–10080; preferred session duration is 5–240. Confidence/difficulty are integer 1–5. Grades, target grades and weights are 0–100 percentages.
- `Assessment` has courseId, title, dueDate, weightPercent, nullable gradePercent and optional paired start/end timestamps. Due dates are not moved by scheduling. Untimed assessments must not acquire invented times.
- `StudySession` has courseId, optional assessmentId, date, durationMinutes, title and planned/completed/missed status. Timed sessions include start/end; flexible sessions reserve daily capacity without an invented clock time.
- `StudyLog` records sessionId, report date, actualMinutes, completed/missed result and optional confidence. Partial work uses actualMinutes below planned duration. Unreported past sessions remain planned. There is no distinct postponement status or assessment-completion ledger.
- `StudentContext` contains revision, today, profile, semester, courses, assessments, goals, availability, commitments, sessions, logs, checkIns, proposals and documents. Clients refetch it after mutations; the mounted UI also polls every two seconds.
- `Course.currentGrade` defaults to zero for a new course or accepts a manual baseline. `recordGrade` recomputes it from graded assessment weights; null assessment grades are ungraded. `AcademicProgress.averageGrade` is a simple mean of course currentGrade values, not a forecast. Zero can represent missing course-grade evidence.

## Service inventory

Every service takes one object and returns a Promise. One local student is implicit; no authentication or student selector exists. The typed frontend client is [src/api.ts](src/api.ts); [createServices](server/core/services.ts) composes domain implementations.

| Method | Input | Output / behavior |
|---|---|---|
| getStudentContext | `{}` | Current `StudentContext` snapshot |
| updateStudentProfile | `{patch:{name?,preferredSessionMinutes?,studyPreference?}}` | Saved profile; studyPreference is morning/afternoon/evening; preference edits can adapt the plan |
| importSyllabus | `{filename,pdfBase64}` | Non-persisted local `SyllabusResult` with extracted text and empty editable draft |
| generateSemesterPlan | `{start,end}` | Persisted proposal from the shared allocator; does not apply it |
| getSchedule | `{start,end}` | Sessions, commitments and assessments for inclusive range |
| logStudySession | `{sessionId,actualMinutes,status,confidence?}` | Saved log; updates session result/confidence; this service alone does not preview |
| submitCheckIn | `{date,confidence,note,reports}` | Atomic check-in/reports/confidence and adaptive proposal; returns `{checkIn,proposal}` |
| updateAvailability | `{availability,commitments?}` | Saved availability; replaces all windows and optionally all commitments; edit-triggered proposal |
| recordGrade | `{assessmentId,gradePercent}` | Saved assessment; recomputes course grade and previews adaptation |
| updateAcademicGoal | `{goalId,targetGrade,weeklyMinutes}` | Saved goal; synchronizes course target and previews adaptation |
| previewScheduleChanges | `{reason}` | Persisted proposal; active sessions unchanged |
| applyScheduleChanges | `{proposalId,approved}` | Applied proposal; rejects stale or unapproved major changes |
| getDailyBriefing | `{date}` | Grounded `DailyBriefing` with text/plannedMinutes/completedMinutes |
| getAcademicProgress | `{}` | completedMinutes, plannedMinutes, completedSessions, averageGrade |
| listSemesters | `{}` | Semester list |
| createSemester | `{label,start,end}` | New empty semester, not selected automatically |
| selectSemester | `{id}` | Selected context; changes server-wide active term and revision |
| updateSemester | `{label,start,end}` | Saved term; range must contain existing assessments/sessions; clamps simulated date |
| saveCourse | `{id?,code,name,color,difficulty,confidence,targetGrade,currentGrade?}` | Created/updated course; a new course also gets a 240-minute weekly goal |
| saveAssessment | `{id?,courseId,title,dueDate,start?,end?,weightPercent}` | Created/updated assessment; new grade is null; deadline must be within term |
| saveDocument | `{id?,courseId,title,filename?,base64?}` | Saved document metadata; new document needs bytes/name; omit bytes to rename |
| removeDocument | `{id}` | `{removed:true}`; removes metadata, leaves assessments and old bytes |
| addCommitment | `{title,start,end}` | UUID commitment; validates title/timestamps; creates an edit-triggered proposal when planning exists |

Course colors use `#RRGGBB`. Profile name is 1–100 characters, course code 1–30, course name 1–100 and assessment title 1–150. `addCommitment` trims titles and allows 1–200 characters; the HTTP full-list `updateAvailability` schema instead limits each commitment title to 1–150, an existing discrepancy. Check-in note is at most 2000 characters. Unknown references fail. Reports apply once to current/past planned sessions; future/repeated reports fail, and missed reports must have zero minutes. Check-in date must equal `today`. A failed structured check-in rolls back the whole transaction.

`updateAvailability.commitments` is a complete replacement when present; omission preserves commitments. An empty list clears replaceable commitments but cannot erase protected past entries. HTTP validation permits at most 200 commitments. Current assistant edit/remove actions use this service; there is no typed `editCommitment` or `removeCommitment` method.

Timed assessment start/end inputs are now included in the shared service type as well as HTTP validation.

## Store, planning and approval

The JSON v2 database envelope is `{version:2,activeId,revision,terms}`. Opening a legacy context migrates it into a term without resetting records. Each term has its own academic context; profile name is synchronized across terms. Documents use metadata plus immutable file blobs outside the database. Runtime document metadata includes a `blob` identifier not declared on the public type. Replacement/removal retain old blobs; no cleanup process exists.

Store transactions serialize within one process, clone before mutation, commit through lowdb and restore prior memory on write failure. Successful mutations advance the global revision. `Store.scope(expectedSemesterId)` checks active semester inside mutations. One API process must own each database; in-process serialization is not a cross-process lock. Demo-only assessment-time backfill at open currently writes without a revision bump; this is a documented migration risk.

The deterministic greedy engine is shared by initial generation and adaptation. It uses difficulty, confidence deficit, grade gap, assessment urgency/weight, weekly goals, availability and fixed commitments/timed assessments. It retains valid allocations where possible, respects rest days and semester boundaries, creates recovery from actual shortfalls and credits extra work first against same-course recovery, then future demand. Capacity shortfalls remain `unscheduledMinutes`. This is not a global optimizer or historical goal ledger.

A proposal contains sourceRevision, reason, nullable before/after session changes, minor/major severity, pending/applied status and unscheduledMinutes. Explicit preview persists a proposal and revision even though sessions are unchanged. It is **not** a read-only hypothetical simulation.

- Empty/no-change proposals are minor. Otherwise minor means exactly one future timed session moved on the same day by at most 30 minutes, with all non-time fields and duration preserved. Other substantive changes are major.
- Major application requires `approved:true`. An intervening mutation makes a pending proposal stale; regenerate it and obtain fresh approval. Reapplying an applied proposal returns it without repeating changes, although the service transaction still advances revision.
- Apply verifies before snapshots, identity/history protections and schedule capacity before replacing sessions. Completed and past sessions and logs remain protected. The scheduler does not edit assessments or commitments.
- Profile preference, course, assessment, grade, goal, availability and commitment edits create a proposal in the same transaction when sessions or an applied plan exist. Minor/no-change proposals auto-apply; major proposals remain pending. The input edit itself is already saved. Empty onboarding terms still require explicit generation.
- `submitCheckIn` uses `adaptAfterCheckIn` atomically and returns its proposal. Callers should reuse it, not create duplicate previews. Standalone study-report adapters request adaptation separately. Multiple edits can leave older proposals stale; surface the latest relevant proposal.
- `preview`, `apply`, `previewAfterEdit` and `adaptAfterCheckIn` operate synchronously on a Store draft. Do not nest asynchronous service writes inside Store mutations.
- Current postponement controls are encoded in reason markers consumed by the allocator. Pass 2 will replace these with structured intent; free text must not become an alternate scheduling engine.

## HTTP and assistant boundary

Services use `POST /api/services/<method>` with JSON input; success is `{data:...}`, failure `{error:{code,message}}`. Domain/input errors return 400, NOT_FOUND returns 404, unexpected failures return 500. Service-name whitelist and Zod validation run at this boundary. Direct service callers must validate equivalent inputs; not every service independently validates every field.

Clients send `X-Semester-Id` from their latest context. A mismatch rejects with `SEMESTER_CHANGED`. The header is currently optional, so callers must supply it to gain protection; context/list reads discover active state. The active semester is local-server-wide.

`GET /api/health` returns `{ok:true,mode:'engine',assistant:'local'}`. Outside production, dev advance/reset routes remain available; advancing `today` does not mark sessions complete or missed. Reset is restricted to the original Fall workspace but is destructive to that demo context. `GET /api/documents/:id` downloads a document in the active term as an attachment.

The mounted browser calls `POST /api/voice/command` with `{text,sessionId?}` or `{confirm:{tool,args},sessionId?}`. The server also accepts `conversationId` and `semesterId`; semester may come from the header. Responses include status (`done`/`needs_confirmation`), mode (`local`), reply, mutated, and optional pendingAction/schedule/card/data. All acting local action choices currently request confirmation, then major schedule changes may require separate approval.

The single assistant controller serializes turns per session, validates direct service arguments with the shared HTTP schemas, limits session memory to 100 entries with 30-minute idle expiry, and retains at most 20 messages per session. Pending actions are server-held, semester/revision-bound, expire after ten minutes and are consumed on execution. Tampered, expired, replayed or revision-stale confirmations reject with STALE_ACTION. Semester changes clear dialogue. Restart loses conversation state; describe the request again after restart. Existing proposal cards may approve their recorded proposal ID; stale proposals regenerate rather than apply, and need fresh approval.

Typed messages and browser transcripts both use `/api/voice/command`; the name remains for client compatibility. There is no MCP or external provider transport. `server/features/accountability/conversation/` separates controller/state, response construction, entity/date resolution, check-in dialogue, compatibility intent routing and shared action execution. Narrow conservative guards prevent definite negative corrections, uncertainty and hypothetical requests from authorizing writes; full dialogue policy is Pass 2.

## Local syllabus and document boundary

`SyllabusResult` is `{course,assessments,source:'local',text,warnings,draft?}`. `importSyllabus` validates and extracts a text PDF locally and returns a preview without writing records or revision. Course name/code remain null in draft and empty in the legacy preview; assessments start empty. No automatic semantic extraction is claimed. The student enters reviewed facts, adds rows, or excludes unknown dates/weights. New-course defaults remain target 85%, difficulty/confidence 3/5, currentGrade 0 and 240 minutes/week; they are planning defaults, not extracted facts.

PDF input remains base64 JSON, at most 10 MB (roughly 14 million base64 characters), with actual PDF validation and a 120,000-character text limit. Invalid/unreadable and image-only PDFs return actionable errors. OCR is absent. No extracted text is transmitted to an interpretation provider, and no temporary VoiceOS draft bridge remains.

The mounted review shows extracted text and editable course/assessment fields. Confirmation calls saveCourse, individual saveAssessment and saveDocument services, then generation/approval is separate. These saves are separate transactions; retry IDs remain in the open review after partial failure, with an explicit partial-save notice. Closing the review loses those IDs. Unknown fields are never auto-filled. Document download, rename/replace/remove and immutable blob storage remain as described above.

Pass 3 adds evidence-based automatic interpretation, source provenance, recurring academic events and optional office hours. No schema migration was needed for Pass 1; stored student records, proposals, logs, documents and semesters remain intact.
