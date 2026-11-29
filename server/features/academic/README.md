# Academic services

Current implementation: one deterministic academic engine shared by manual services, the assistant and accountability. See [CONTRACTS.md](../../../CONTRACTS.md) for service/approval behavior, [VISION.md](../../../VISION.md) for product requirements and [ROADMAP.md](../../../ROADMAP.md) for active work. Developer B ownership and the hackathon service freeze are retired.

- `engine.ts`: capacity, priority, allocation, recovery and schedule validation.
- `services.ts`: generation, preview/application, grades/goals/progress and edit/check-in adaptation helpers.
- `planning.ts`: availability/commitment validation and academic briefing details.
- `editing.ts`: semesters, course/assessment editing and document storage.
- `syllabus.ts`: PDF extraction, local text/manual-review preview construction.

Preserve the engine and Store integration. Pass 1 provides local text/manual review; Pass 3 adds evidence-based automatic interpretation.

Checks: `npm run build`, `npm test`, `node --import tsx tests/adaptation-smoke.ts` from the repository root. The [audit](../../../docs/REPOSITORY_AUDIT.md) records the latest baseline and limitations. The superseded scheduler handoff is [archived](../../../docs/archive/hackathon/academic-README.historical.md).
