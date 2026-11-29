# Independent developer assignments

Start from the same foundation commit in separate clones. Run `npm ci` and `npm run dev`; no teammate's completed feature is required. Shared contracts are in `shared/` and mocks are already wired.

| Developer | Owns | First deliverable | Then |
|---|---|---|---|
| A — Frontend | `src/features/academic-ui/` | Dashboard, check-in feedback, proposal approval and planning UI consuming `src/api.ts` | Onboarding/profile forms, upload flow, calendar layouts and progress visuals |
| B — Academics | `server/features/academic/` | Replace `preview` fixture with deterministic weighted rescheduling; preserve history, surface capacity shortfalls, classify minor/major | Semester generation, PDF text + AI extraction, goals and grade calculations |
| C — Voice/accountability | `server/features/accountability/`, `src/features/voice/` | Verify actual VoiceOS transport/credentials, map structured commands to existing services | Daily briefing, evening check-in, conversational progress; notifications last |

A also integrates shared wiring/dependency changes. Feature work continues against frozen contracts while those changes are coordinated. Use small commits and integrate early.

## Six-hour order

- 0:00–0:30: foundation and shared handoff.
- 0:30–3:30: independent feature development; C verifies VoiceOS immediately. Keep mocks callable during replacement.
- 3:30–4:30: integrate **check-in → adaptive plan → approval → dashboard**.
- 4:30–5:15: finish PDF import, onboarding and extra planning views as time permits.
- 5:15–6:00: freeze features, reset data, smoke-test and rehearse.

## Each developer's acceptance check

- A: all screens remain reachable; a service mutation appears in dashboard/progress; pending major proposals show a clear review action.
- B: same input gives the same plan; no overlaps or capacity overflow; completed history remains unchanged; minor changes apply automatically and major changes wait; upload failures produce useful warnings.
- C: a real VoiceOS command calls the shared service, persists a change and appears in the UI within the polling interval. A simulated click does not count as real integration.

## Foundation handoff checklist

Run `npm run build`, `npm test`, and `npm run dev`. Visit each navigation item, submit a check-in, approve its proposal, refresh, restart the API, and verify the saved state. Use the development footer to advance/reset the demo date. Full feature behavior above belongs to the parallel assignments.

## Implemented UI and workspace follow-up

- Shared v2 storage migrates the existing Fall context and adds empty semester workspaces. Use the header selector and Semester settings.
- A: Planner, course/assignment forms, availability, document library, draft guards and loading/transition styles are implemented. Keep those flows working while adding visual polish.
- B: New editing services live in `server/features/academic/editing.ts`. Keep the eight added contracts stable alongside the original 14; replace the extraction/scheduling fixtures next.
- C: Voice simulation resolves the first course in the active context. Real VoiceOS writes must carry the expected semester ID and use the same service path.
- Course filters remain optional. Original file bytes are stored locally; unused blob cleanup is deferred.

## Current frontend handoff (Developer A)

User-specified branches are feature/frontend (A), feature/engine (B), and feature/voiceos (C). The interface is now calendar-first: no sidebar or dedicated dashboard, onboarding, syllabus, progress, check-in, approvals or semester-view routes. Setup and workspace drawers handle academic configuration; upcoming tasks and inline proposal review share the calendar. Floating voice UI consumes the existing VoicePanel. All services remain intact for engine and VoiceOS work.

## AI syllabus handoff (Developer B)

Implemented on feature/engine after scheduler commit 9453741, with scheduler algorithms untouched. User approved the optional shared SyllabusResult draft, pdf-parse dependency and narrow upload-component integration after GitHub coordination was unavailable (404). A: integrate shared/types.ts, package files, Editors.tsx and App.tsx together; extraction and confirmation are already connected. C: service names, preview/apply exports and approval behavior are unchanged; syllabus import is an unsaved preview and incomplete rows must be clarified before existing save services are called. Both adapters read confirmed courses/goals through shared context.

Verification: build and nine existing tests pass; real Toronto CSC300 PDF text parses; isolated provider-stub smoke confirms course/assessment/document, creates 240-minute goal, generates 139 sessions, enforces major approval and reloads persisted data. Remaining demo blocker: server OPENAI_API_KEY/billing and one live-provider verification. Run tests/syllabus-smoke.ts with --live once configured. New semesters also require user availability before generation.

## Final academic integration reservation for A/C

- User reserved additive `updateAvailability.commitments?` and `saveCourse.currentGrade?`; same names/responses, no package changes. A: integrate shared/services.ts and server/core wiring/validation together with academic files. Commitment input replaces the full list when supplied; omission preserves it. Rest days are weekdays with no availability. Add commitment/manual grade controls to your existing drawers.
- Profile, course, assessment, grade, goal and availability edits create previews in the same Store mutation when a calendar/history exists. A: refetch context after saves, review only fresh pending proposals (`sourceRevision === context.revision`), support nullable creation/removal changes and show unscheduledMinutes. Existing App selects the last pending proposal, but can surface an old stale suggestion after a newer minor/no-change check-in auto-applies; suppress that old suggestion. No separate semester regeneration is needed. Empty initial onboarding still explicitly generates its first plan.
- C: this branch changes only two accountability integration points: `preview` becomes `adaptAfterCheckIn`, and briefing delegates to `academicBriefing`. Preserve these when merging your VoiceOS work. The helper handles revision-safe atomic minor/no-change application; major changes remain pending. No transport was implemented or guessed.
- C: reports express partial/extra work through actualMinutes on current/past sessions; a missed day is an array of per-session missed reports. Notes are not parsed commands. Resolve circumstance edits through existing services (including optional commitments), then check in once. Services/HTTP clients retain semester binding and must refetch context after mutations.
- Demo verification command: `node --import tsx tests/adaptation-smoke.ts`; uses its own temporary database. Integrated UI controls and live VoiceOS remain A/C integration work, not verified here. GitHub connector coordination was unavailable; this reservation was confirmed directly by the user.

## Latest integrated engine/voice handoff

The integration branch combines engine 9453741 and VoiceOS 54472af. Real allocator, 13 MCP tools, priority-based morning briefing and structured evening check-in are implemented. The browser voice controller uses those same handlers for common phrases. Upcoming now displays creations/removals and unscheduled minutes; major proposals remain explicitly approved. No notifications were added. See README's Integrated real engine and voice commands for the tested Windows setup.

## Final Developer B integration into feature/engine

- Merged main 33ad00e into academic cb0dff8, retaining all 13 MCP tools, the existing browser assistant, calendar and voice presentation. No independent re-merge of A/C branches. The scheduling algorithm is unchanged from cb0dff8.
- C: grade/goal/availability/addCommitment handlers now reuse the new current-revision preview already created by the edit service. Check-in/confidence keep their returned proposal. log_study reconciles full/extra minutes as well as missed/partial work with one explicit preview. Minor/no-change edit and check-in proposals apply atomically; adapters do not apply an already-applied proposal twice. Major and stale approval rules are retained. GitHub PR coordination returned 404; these exact changes are recorded here for review.
- A: retained main's VoiceExperience mounting and proposal change/capacity display. Restored B's reviewed syllabus import and explicit generate-and-approve action in the import drawer. Only the latest proposal is displayed, so a newly applied result cannot reveal an older stale suggestion. Review presentation; no calendar rendering redesign.
- The existing assistant exposes deterministic browser commands and VoiceOS MCP tools, with no supported PDF interpretation tool. Optional OpenAI extraction remains separate; manual courses/assessments, automatic goals, generation and voice work without its key.
- Contract limit: breaks change availability/commitments; they do not become missed/completed study logs. No explicit intentionally deferred task or completed-assignment credit exists. Actual logged minutes and assessment grades remain separate.
- Verification commands: npm run build; npm test (all main coverage retained plus a no-key onboarding/one-proposal regression); node --import tsx tests/adaptation-smoke.ts; node --import tsx tests/syllabus-smoke.ts tmp/pdfs/CSC300H1S-Winter2025.pdf. The PDF/provider smoke uses real parsing and a labeled AI stub, not a live provider call. All databases are isolated temporary files.
- Remaining human checks: A's presentation review, one live VoiceOS microphone/narration interaction, and optional live OpenAI extraction after server configuration. VoiceOS: run npm run dev and npm run voice:mcp:http, use Motion Planner in Agent Mode, report a Calculus midterm grade, explicitly approve, and observe calendar polling.

## Synchronization handoff ? November 28, 2026

Latest main frontend plus remote feature/engine eb50ca2 are integrated with existing C/AI coaching work. Original services remain. Added the 15-tool VoiceOS syllabus preview bridge and Windows process launcher; no separate OpenAI key is required for the normal upload route. Build, all 25 tests, academic adaptation smoke and real-PDF/provider-stub confirmation-to-calendar smoke passed. Remaining: actual desktop Agent Mode connection/spoken mutations, live VoiceOS syllabus interpretation and visual form/calendar verification. Computer-use verification stopped at an access barrier; never substitute protocol passing for live verification. The user explicitly requested a push and full AI-agent handoff at this point. Continue from INTEGRATION_HANDOFF.md, which contains exact steps and limitations.
