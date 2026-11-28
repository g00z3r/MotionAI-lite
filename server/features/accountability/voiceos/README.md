# MotionAI · VoiceOS Integration (Developer C)

Verified against official VoiceOS documentation ([docs.voiceos.com/integrations](https://docs.voiceos.com/integrations/how-it-works) and [voiceos.com/guide/build-mcp-integration](https://www.voiceos.com/guide/build-mcp-integration)).

## Verified VoiceOS Architecture

- VoiceOS custom integrations are **local MCP servers over stdio** packaged as a folder containing `voiceos.integration.json` and a server entrypoint (`server.ts`).
- **VoiceOS's own Agent Mode** handles speech-to-text, natural-language intent recognition, and tool/argument selection using each tool's `description` and JSON Schema `inputSchema`. No separate LLM API key or NLU service is required.
- **Confirmation cards**: acting (mutating) tools declare a declarative `confirmation` view in `voiceos.integration.json`. VoiceOS renders it in the notch before calling the MCP handler, allowing inline edits or voice confirmation. Read-only tools omit `confirmation`.
- **Result cards**: every tool returns structured JSON for the model to narrate plus 1–3 VoiceOS glance blocks under `_voiceos_glance`.
- **Single-writer persistence**: `server.ts` calls the running Motion Express API (`POST /api/services/*`, default `http://127.0.0.1:3001`) via `httpServices.ts`. It never opens `data/db.json` directly.

## Files

| File | Purpose |
|---|---|
| `voiceos.integration.json` | VoiceOS manifest (`schemaVersion: 1`, `local-mcp` runtime, 13 tools, confirmation cards, `asr.vocabulary`). |
| `server.ts` | Standard MCP stdio server (`@modelcontextprotocol/sdk`). Diagnostics go to `stderr` only. |
| `tools.ts` | 13 tool handlers over `ApplicationServices`: course/assessment/date/time resolution, validation, adaptive rescheduling via `previewScheduleChanges`, minor auto-apply, stale-proposal regeneration, and glance cards. |
| `httpServices.ts` | Node `ApplicationServices` client calling `MOTION_API_URL` (all 23 services, `X-Semester-Id` scoping, 8 s timeout). |
| `verify.ts` | MCP stdio smoke verifier (handshake, manifest/server tool parity, live read-only preview calls). |
| `voiceos.integration.preview.json` | Safe read-only fixtures used by `verify.ts`. |

## Tools → Existing ApplicationServices

| MCP Tool | Kind | ApplicationServices Called | Adaptive Rescheduling |
|---|---|---|---|
| `planner_overview` | read | `getStudentContext` | — |
| `get_schedule` | read | `getSchedule` | — |
| `get_daily_briefing` | read | `getDailyBriefing` | — |
| `get_progress` | read | `getAcademicProgress`, `getStudentContext` | — |
| `record_grade` | act | `recordGrade` | `previewScheduleChanges` (+ auto-apply if `minor`) |
| `update_goal` | act | `updateAcademicGoal` | `previewScheduleChanges` (+ auto-apply if `minor`) |
| `log_study` | act | `logStudySession` | `previewScheduleChanges` when missed or shortened |
| `set_availability` | act | `updateAvailability` | `previewScheduleChanges` (+ auto-apply if `minor`) |
| `add_commitment` | act | `addCommitment` | `previewScheduleChanges` (+ auto-apply if `minor`) |
| `replan_schedule` | act | `previewScheduleChanges` | (+ auto-apply if `minor`) |
| `approve_schedule_change` | act | `applyScheduleChanges` | regenerates fresh proposal on `STALE_PROPOSAL` |

> **Web UI boundary (`VoiceExperience.tsx`):** VoiceOS does not expose a web/browser API to launch Agent Mode from a web page. For the MVP, VoiceOS desktop Agent Mode is the single voice + AI entry point: speak via the VoiceOS hotkey, confirm on the notch card, and Motion's calendar UI picks up all mutations (including commitments and inline schedule proposals) within its 2-second poll. `removeCommitment` remains deferred per `CONTRACTS.md`.

## Install & Run in VoiceOS

1. Start MotionAI in one terminal so the API and calendar UI are running:
   ```sh
   npm run dev
   ```
   Open `http://127.0.0.1:5173`. The API listens on `http://127.0.0.1:3001`.
2. Verify the MCP server locally:
   ```sh
   npx tsx server/features/accountability/voiceos/verify.ts
   ```
3. In **VoiceOS.app**:
   - Open **Settings → Agent Mode → Integrations → Install from folder**.
   - Select `server/features/accountability/voiceos`.
   - Review the permissions (`127.0.0.1`, `localhost`) and install.
   - *(Fallback if your VoiceOS build uses the older menu: **Settings → Integrations → Custom Integrations → Add** with launch command `npx tsx /absolute/path/to/MotionAI/server/features/accountability/voiceos/server.ts`.)*
4. Speak a command in VoiceOS Agent Mode, e.g.:
   - *"What's on my Motion schedule this week?"*
   - *"I got 84 on my calculus midterm."*
   - *"I skipped calculus today and my confidence is 1 out of 5."*
   - *"I'm busy Thursdays from 5 to 8 pm."*
   - *"I have a dentist appointment tomorrow from 2 to 3:30 pm."*
   - *"Raise my physics goal to 88 percent and 5 hours a week."*
   - *"Approve the schedule change."*
5. Confirm on the VoiceOS notch card. The Motion web UI picks up the change within its 2-second polling interval.

## Troubleshooting

- **`npx` not found in VoiceOS logs**: macOS GUI apps sometimes launch with a minimal `PATH` that omits `/usr/local/bin` or Homebrew's `/opt/homebrew/bin`. Replace `"command": "npx"` in `voiceos.integration.json` with the full path from `which npx` (for example `/usr/local/bin/npx`), then click **Reload** in VoiceOS.
- **`Motion planner API is not reachable`**: ensure `npm run dev` is running on `http://127.0.0.1:3001` (or set `MOTION_API_URL` in the integration's Configure screen).
- **Simulated date**: MotionAI runs on `StudentContext.today` (seeded to `2026-10-19`). Relative words like *"today"* and *"tomorrow"* resolve against `StudentContext.today`, not the real wall clock.

## Real-engine integration update

There are now 13 MCP tools: the original 11 plus `update_confidence` and `evening_check_in`. Confidence-only reports call submitCheckIn with an empty reports list and reuse its proposal. Evening check-in starts with a read of current unreported sessions; structured reports save actual minutes/status. No second preview is generated after submitCheckIn. Auto-apply is awaited only after the service's Store transaction finishes. Proposal narration is bounded to three examples plus a change count; full structured changes remain available.

Windows desktop setup verified on this machine: Apps → Custom → Create → paste `http://127.0.0.1:3002/mcp` → Generate. VoiceOS reported 13 actions ready and its log confirmed discovery. Edit allows a name and either a URL or Command transport. Use `npm run voice:mcp:http` for URL transport, keeping Motion's API running. Optional stdio continues to work through `npm run --silent voice:mcp`; the verification script uses the current Node executable directly to avoid Windows npx spawning problems. Generic URL integrations use VoiceOS's built-in confirmation for custom actions; the folder manifest's cards remain available to folder-install versions.
