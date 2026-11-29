> Historical handoff — retained for provenance. This is not current development guidance. Product direction and active work are in [VISION.md](VISION.md) and [ROADMAP.md](ROADMAP.md); implemented behavior is in [CONTRACTS.md](CONTRACTS.md). Ownership assignments, setup claims and verification counts below describe their original handoff, not the current baseline.

# Companion frontend integration

The frontend now consumes Developer C's published assistant from `41500f6`, including `sendVoiceCommand`, the HTTP command endpoint, its server-side pending-action confirmations and all 13 MCP tools. Those upstream files are integrated without replacing their conversational implementation. This working tree has not been committed or pushed.

Frontend additions: animated SVG companion and conversation bubble, daily briefing deduplication by student/semester/academic date, persistent session timer, contextual End Session check-in, and committed calendar/task FLIP animations. Session time is never submitted as study time. Academic records always come from shared context; local/session storage holds only UI session/conversation metadata.

The running engine remains the already-integrated `9453741`. Developer B's newer `feature/engine` has not been merged here; reconcile it separately with C's assistant and shared contracts. The frontend does not reinterpret scheduler output or move unapproved sessions.

## Verified integration and remaining C follow-ups

- Browser: automatic personalized briefing opened, then did not repeat on refresh. Start Session restored its timer after refresh. End Session asked about known courses, accepted 20 actual minutes and missed/completed sessions, required confirmation, ended the UI session after saving, and preserved the separate major schedule approval.
- Calendar: approval rendered the real generated sessions. Committed study reports triggered event highlights and task removals; unchanged polling did not replay changes. SVG mascot celebrated successful updates.
- C's existing no-key fallback recognizes caught-up Calculus, falling-behind Physics, intentional break today and evening check-in.
- C's no-key fallback does **not** recognize the exact required demo phrases `I wanna party tonight` or `I'm busy tomorrow`. Both currently return its generic unsupported-command response. Please extend C's existing personal-time routing to ask for the time range, then use existing commitment confirmation and adaptation. Do not implement a parallel frontend parser.
- Caught-up without an explicit confidence/time update currently requests a replan using a reason string only. A frontend animation is correctly absent if the engine returns no committed changes. Coordinate any desired workload reduction with B/C rather than pretending it occurred.
- Browser microphone access may remain pending in the embedded test browser; typed commands and recording buffer/listener regression tests are available. Desktop VoiceOS transport is preserved.

Keep `npm run build` and `npm test` passing after the final engine/assistant merge. Real microphone testing and the two unsupported no-key phrases remain demo rehearsal items.

## Changed frontend files

- `src/features/academic-ui/VoiceExperience.tsx`: companion conversation, daily greeting, C's command/confirmation calls, session completion and tab-local conversation persistence.
- `src/features/academic-ui/Companion.tsx`: animated SVG robot.
- `src/features/academic-ui/StudySession.tsx`: UI session state, timer and header controls.
- `src/features/academic-ui/useAdaptiveMotion.ts`: committed DOM snapshots and FLIP/entry/exit animation with reduced-motion support.
- `src/features/academic-ui/Planner.tsx` and `HourlyCalendar.tsx`: stable event metadata and calendar animation wiring.
- `src/features/academic-ui/App.tsx`: session controls and task animation wiring.
- `src/features/academic-ui/styles.css`: companion states, bubble, timer and responsive layout.

The additional staged API/backend/test/environment-example changes are the upstream Developer C integration, not a new frontend assistant or scheduling implementation. No credentials or student database were added. Build passed and all 24 automated tests passed during integration. Browser checks used an isolated database on port 3014.
