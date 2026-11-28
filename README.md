# Motion · Adaptive Academic Planner

A local hackathon foundation for three independent developers. React + Vite + TypeScript, one Express API, lowdb JSON persistence, and TanStack Query. All academic and voice features currently use labeled mocks.

## Run locally

Install Node.js 22.12+ (supported Node 22 releases), then run from the repository root:

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:5173. The API listens at http://127.0.0.1:3001. No credentials, database installation, or environment file is required. Stop both processes with Ctrl+C.

```sh
npm run build
npm test
# Serve the built frontend and API together on port 3001:
npm start
```

The build includes TypeScript checks. `npm start` requires an existing `dist` from `npm run build`. Development uses Vite's API proxy; keep the default API port 3001 unless you also update vite.config.ts. Optional server overrides: `PORT`, `DB_PATH`. `.env.example` documents these; Node does not load `.env` automatically. Use shell environment variables or `node --env-file=.env --import tsx server/index.ts` for a custom start.

## Try the integration path

1. Dashboard shows Alex Morgan, four courses, study history and today's sessions.
2. Open **Check-in**, set confidence and submit. The demo marks one planned session missed and creates a major proposal.
3. Open **Approvals**. Review the proposed date change, then choose **Approve & apply**.
4. The plan updates; **Progress** keeps completed sessions and logs. Reload or restart the server to verify persistence.
5. Open **Voice** and simulate a voice check-in. It invokes the same application services and refreshes the dashboard. This is not a live VoiceOS connection.

The seeded demo date is October 19, 2026. The development footer advances the date or resets all demo data. These routes are disabled when `NODE_ENV=production`; the built frontend hides the footer. The server binds to localhost.

## Repository and ownership

```text
shared/                         Types and service contracts (freeze after handoff)
server/core/                    Store, seed, validation and service wiring
server/features/academic/       Developer B: academic engine mocks
server/features/accountability/ Developer C: check-in and briefing mocks
src/features/academic-ui/       Developer A: pages, dashboard and styles
src/features/voice/             Developer C: mock voice adapter panel
src/api.ts                      Typed HTTP client
server/index.ts                 HTTP transport and development clock
tests/                          Small service integration checks
data/db.json                    Generated local data, ignored by Git
```

See [CONTRACTS.md](CONTRACTS.md) for exact inputs and behavior, [TASKS.md](TASKS.md) for independent assignments, and [AGENTS.md](AGENTS.md) for working rules.

## Limits

Navigation and planning lists are placeholders. Semester generation and adaptation return a deterministic fixture proposal, not an optimized plan. PDF upload validates a PDF-shaped payload and returns labeled fixture data without extraction or import persistence. VoiceOS transport and credentials are still to be verified. Briefings and progress use simple deterministic calculations. JSON persistence supports one server process and a single demo student. Each clone has its own database. Google Fonts are optional; the interface falls back to system fonts offline.
