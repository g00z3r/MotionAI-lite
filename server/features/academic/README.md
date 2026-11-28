# Academic engine handoff

`engine.ts` is the shared deterministic allocator for adaptive preview and semester generation. `services.ts` preserves the existing service signatures and synchronous draft-only `preview` / `apply` exports. No shared, core, frontend or accountability files were changed.

## Allocation policy

- Priority = 1 + difficulty + (5 - confidence) + positive grade gap / 10 + deadline urgency + assessment weight / 20. Urgency is `6 / (1 + daysUntilDeadline / 7)` for the next ungraded assessment; assessment weight contributes `weightPercent / 20`.
- Weekly minutes are the goal multiplied by `1 + (priority - 1) / 30`, prorated at semester/range boundaries. Historical obligations receive credit; missed/shortened reports create separate recovery obligations. Extra actual minutes above the original plan also receive credit.
- Recovery obligations use stable UUIDs derived from log IDs in chunks of at most 15 minutes. Completed recovery is not recreated. A shortened recovery can itself leave a smaller recovery obligation. Logs remain untouched.
- Existing valid allocations are retained up to the course's remaining budget. Invalid timed allocations are first moved to the closest valid slot on the same day, retaining their ID. New allocations use priority divided by `1 + minutesAlreadyAssigned / preferredSessionMinutes` to give other courses a turn.
- Availability windows are merged; fixed commitments and completed sessions reserve capacity. Timed allocations fit contiguous windows. Flexible allocations reserve remaining daily capacity across fragments. New allocations target the next ungraded assessment on or after the study date.
- All date logic uses `state.today` and profile semester boundaries. IANA timezone conversion handles Toronto's autumn DST transition. Nonexistent local availability times fail explicitly rather than inventing capacity.

## Proposals and integration

Preview changes only the proposal list. Each proposal anticipates the enclosing Store revision increment. Apply validates all changes against a cloned schedule before replacing sessions, so a failure cannot partially change the supplied draft. Creation, update and removal use the nullable snapshots already in the contract. Protected sessions, logs, deadlines and commitments remain unchanged.

Empty proposals are minor and may be applied with `approved: false`; unscheduled minutes can still be nonzero. Other minor proposals contain exactly one future timed move, on the same date, by at most 30 minutes, preserving every field except start/end. All other substantive changes are major. Applying an applied proposal is idempotent. Any intervening Store mutation invalidates pending proposals.

Developer C's external preview/auto-apply-minor/confirm-major workflow needs no engine changes. The local accountability service still calls synchronous preview atomically; it has not been changed to auto-apply minor proposals. C owns that integration. His actual VoiceOS branch was not merged or tested here; compatibility tests exercise the described service workflow.

Developer A: existing UI text and `/api/health` still describe mock scheduling. Approvals now include creations/removals and timed moves, potentially many changes on the first full-semester preview. Show `unscheduledMinutes` and nullable snapshots clearly. Coordinate these presentation changes separately.

## MVP limits

This is a greedy planner, not an optimizer. Retaining valid sessions favors stability over globally optimal redistribution. Preferred study periods choose among available windows rather than override them. Recovery sessions may be shorter than the preferred duration; last allocations may use small minute remainders. Old unreported planned sessions stay protected rather than being silently marked missed. Recovery tied to an expired assessment remains unscheduled. A preview covers the remaining semester, so the initial fixture-to-real-plan proposal can be large. UUIDs for allocations are deterministic; proposal/change IDs are random.

PDF import intentionally remains a labeled fixture. No dependency or service contract changes were made. The current foundation has A's 22 services (the original 14 plus semester/editing extensions).

Verification: `npm run build`, `npm test`; service tests cover deterministic weighting, capacity, fragmented availability, DST, history, recovery, approval, staleness, idempotency, range-limited generation and regeneration. An isolated HTTP smoke test exercises check-in → proposal → approved application → refreshed persisted context.
