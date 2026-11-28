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

## Latest integrated engine/voice handoff

The integration branch combines engine 9453741 and VoiceOS 54472af. Real allocator, 13 MCP tools, priority-based morning briefing and structured evening check-in are implemented. The browser voice controller uses those same handlers for common phrases. Upcoming now displays creations/removals and unscheduled minutes; major proposals remain explicitly approved. No notifications were added. See README's Integrated real engine and voice commands for the tested Windows setup.
