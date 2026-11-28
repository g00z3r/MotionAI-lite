# Shared development rules

This is a six-hour hackathon. Keep the app runnable and use the existing contracts and libraries. Avoid new services, generic frameworks, or broad refactors.

- A owns `src/features/academic-ui/`; B owns `server/features/academic/`; C owns `server/features/accountability/` and `src/features/voice/`.
- A is integration owner for `shared/`, `server/core/`, `src/api.ts`, `src/main.tsx`, `server/index.ts`, package files and root configuration. Coordinate changes to these files before editing them after handoff.
- Work independently in separate clones/branches: `codex/frontend`, `codex/academic`, `codex/voice`. Start from the same foundation commit. Never share a writable database between processes.
- Freeze the 14 service names and request/response types. Replace feature mocks in place, one service at a time. Other developers must be able to keep using mocks while real features are unfinished.
- All writes use the shared Store. No frontend-only duplicate student state and no voice-specific scheduling logic. UI changes must be visible through shared context.
- Preserve completed/past sessions and study logs. Never silently move deadlines or commitments. Major schedule changes require approval, and stale proposals must be regenerated.
- Dates, durations, scores and confidence follow CONTRACTS.md. Validate external input at the HTTP/VoiceOS boundary. Keep keys server-side; never commit credentials or local data.
- Do not guess the VoiceOS API. Verify the hackathon-provided integration and document the result.
- Run `npm run build` and `npm test` for changes to contracts, persistence or scheduling. Smoke-test the check-in and approval path after integrating features.
- Keep README, CONTRACTS and TASKS aligned with any agreed contract change. Notifications and visual polish follow the working demo path.
