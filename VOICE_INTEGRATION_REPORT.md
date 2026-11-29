> Historical handoff — retained for provenance. This is not current development guidance. Product direction and active work are in [VISION.md](VISION.md) and [ROADMAP.md](ROADMAP.md); implemented behavior is in [CONTRACTS.md](CONTRACTS.md). Ownership assignments, setup claims and verification counts below describe their original handoff, not the current baseline.

# VoiceOS + real engine handoff

Integrated engine `9453741` and VoiceOS `54472af` on `codex/voice-engine-integration`.

## Working commands

- What should I study today? Personalized priorities, grades, goals and deadlines.
- What assignments do I have coming up? Existing assessments and schedule.
- I didn't get around to studying Calculus today. Structured missed-session log.
- I only studied for 20 minutes. Actual minutes, using prior course context or asking when ambiguous.
- I got 55% on my Calculus midterm. Updates the assessment and previews adaptation.
- I'm struggling with Physics. Records confidence and adapts without inventing study history.
- I can't study on Wednesday anymore. Updates availability and previews adaptation.
- Can you adjust my study plan? Previews the real engine's proposal.
- Approve those changes. Applies the pending proposal; calendar polling refreshes the UI.
- Evening check-in. Reads today's unreported sessions, asks about known courses, and saves explicit reported results.
- Existing commitment and academic-goal tools remain available. There are 13 MCP tools and 23 unchanged application services.

Preview/check-in transactions finish before apply. Evening/confidence updates reuse the proposal returned by submitCheckIn with no second preview. Major proposals require explicit approval; completed history and logs remain protected.

## Setup

Node 22.12+, `npm ci`, then `npm run dev`. In a second terminal run `npm run voice:mcp:http`.

In VoiceOS desktop: Apps > Custom > Create > paste `http://127.0.0.1:3002/mcp` > Generate. Name it Motion Planner. Keep both processes running. Use Agent Mode (hold left Ctrl + left Alt on this machine). Requires the existing VoiceOS account; no separate LLM key or public tunnel. Optional stdio: `npm run --silent voice:mcp`.

## Actual verification

- `npm run build`: passed TypeScript and production build.
- `npm test`: 18 passed, 0 failed. Includes real stdio and Streamable HTTP MCP against an isolated Express API with the real engine; grade/confidence/availability/check-in writes, rescheduling, approval, stale protection and preserved history.
- `npm run voice:verify`: live stdio initialization, 13-tool manifest parity, and four read-only tools/glance outputs passed against the running API.
- Actual Windows VoiceOS desktop connected and logged discovery of 13 tools. User confirmed that the spoken morning-briefing request returned Alex's courses and planning date.
- Browser UI: personalized briefing displayed. On an isolated database, a 55% Calculus midterm produced a 263-change major proposal; approval visibly added scheduled hourly sessions and removed the pending suggestion. Existing user database was not changed by this test.

## Remaining limits

No implementation blocker found. Spoken mutation commands have protocol/structured-handler and browser verification; a human microphone run of each mutation phrase remains for demo rehearsal. Browser speech uses a limited deterministic command fallback; VoiceOS Agent Mode provides broader natural conversation. Relative dates use the selected semester's simulated planning date. Syllabus extraction remains fixture-based. Notifications are deferred.
