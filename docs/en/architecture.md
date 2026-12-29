# Architecture

TECHVERSE is a pnpm workspace with one web app, one Go API, a set of shared platform packages and one package per domain. There are no microservices: the API is a single process (a modular monolith), and everything a learner does runs in the browser.

## Repository layout

```
apps/
  web/                 Vite + React app: routes, HUD, search, missions, settings
  api/                 Go modular monolith: REST, WebSocket, Postgres
packages/
  i18n/                Locale, LocalizedText, L(en, vi), useT()
  domain-contracts/    DomainManifest and Mission types, registry and validation
  event-system/        Typed event union, event bus, JSON fixtures shared with Go
  lab-engine/          Trace model, trace builder, player reducer, labs, challenges
  learning-engine/     Building shell with the four unit modes, progress store, sync client
  practice-room/       Simulated Linux shell, jobs with a checklist, and the 3D room around them
  ui/                  Design tokens, primitives, topology canvas, ladder, timeline, inspector
  world-map/           Camera, isometric kit, island scenes, bridges, building callouts
domains/
  networking/          Ten buildings on a general packet simulator, the IPv6 Lookout, the Rack Room and the Network Studio on live networks, and the Console Hall
  networking/src/live/ What the live networks share: clock, DHCP, ARP, machines with needs, jobs
  networking/src/buildings/console-hall/  Simulated consoles of five manufacturers on one model of what their configurations mean
  devops linux cloud security backend data/      Eight buildings each, on small purpose-built models
  ai/                  Seventeen buildings; many labs train small models live
  ai/src/bench/        What those labs share: tasks with goals, controls, charts, seeded random numbers
  devops/src/ops/      A simulated production cluster, for the two buildings of the Operations Deck
  devops/src/buildings/assembly-hall/  A load, cost and failure model of whole systems, on-premises and in the cloud
  hacking/             Eight buildings; the Hacker Room puts a simulated network in a practice room
missions/              Cross-domain missions
infrastructure/docker/ Dockerfile for the API
scripts/new-domain.mjs Scaffolds a domain package
```

Internal packages are consumed as TypeScript source; there is no per-package build step. One root `tsconfig.json`, one ESLint config and one Vitest config cover the whole workspace.

## Dependency rules

The arrows only point one way, and ESLint enforces it (`no-restricted-imports` in `eslint.config.js`):

```
apps/web ──► domains/*, missions, packages/*
domains/* ──► domain-contracts, i18n, lab-engine, ui, practice-room (no other domain, no world-map, no learning-engine)
packages/* ──► other packages (never a specific domain, the app or missions)
```

`apps/web/src/registry.ts` is the only file in the platform that names specific domains. Adding a territory means adding its manifest there.

## The domain contract

A domain exports one `DomainManifest` (`packages/domain-contracts/src/types.ts`):

- identity: `id`, `kind`, localized `name`, `tagline`, `description`, `palette`, `status` (`live` or `foundation`);
- world placement: `map` (position and scale) and a declarative `scene` drawn with the isometric kit;
- structure: `districts → buildings → units`, plus a suggested `learningPath`;
- `links` to other domains, which become bridges on the map;
- `progress` weights per unit kind, used for mastery.

A building is `open` or `planned`. A planned building shows on the map with its topic catalog. An open one has unit metadata and a lazy `load()` that returns its content, so the map only ships manifests and scenes; content is a separate chunk loaded on entry.

`createRegistry()` validates everything at start-up (`validateRegistry`): slugs, unique ids, both translations present, every building's `site` exists in the scene, open buildings have a loader and units, unit ids look like `domain.building.slug`, links and mission steps point at real domains and units. A broken manifest fails a test, not a learner.

## Traces: one shape for every visualization

Every visualization, lab run and challenge attempt produces a `Trace` (`packages/lab-engine/src/trace.ts`):

- `nodes` and `links`: the topology to draw;
- `steps`: ordered `hop` steps (something crosses a link) and `local` steps (something happens inside a node). Each has a simulated timestamp and duration, a status (`delivered`, `dropped`, `info`, `success`, `error`), a localized title and explanation, an optional layered `packet` for the inspector and optional `state` tables (TCP state, NAT table, conntrack, cache…);
- `outcome`: `ok`, a localized summary and a machine-readable `code` (`established`, `refused`, `timeout`…), plus optional `facts` for lab checks.

Domains build traces with `traceBuilder()`, which keeps the simulated clock and throws on authoring mistakes such as a hop between nodes that share no link. The UI only ever reads traces. A `TraceSource` has a `kind` of `simulation` or `live-capture`; only simulation exists today, and Live Capture can be added later without changing the player.

Playback is a pure reducer (`playerReducer`): play, pause, step, seek, speed, and clock ticks. Simulated time can range from microseconds to minutes, so each step gets a clamped screen time (0.9–1.8 s at 1×) while the timeline shows the real simulated timestamps.

## The learning shell

`learning-engine` renders every building the same way: a header with mastery, a unit list grouped by kind, and one view per kind.

- **Theory** (`LessonView`): typed lesson blocks (prose, headings, diagrams, tables, callouts, field layouts) and a knowledge check. The unit completes when every answer is correct.
- **Visualization** (`VisualizationView`): scenario tabs, a topology canvas (React Flow) or a ladder diagram, player controls, a timeline and a packet inspector. The unit completes when a scenario has been played to the end.
- **Lab** (`LabView`): a parameter form generated from the lab's schema (toggles, selects, numbers, text, editable tables), Run, a checklist evaluated against the result, Reset. Phases follow `labTransition` (idle → ready → running → succeeded / failed). Configurations are sanitized against the schema before use, so stale stored values cannot break a run.
- **Challenge** (`ChallengeView`): a brief, the symptom as a replayable trace, diagnostic commands whose output is computed from the broken scenario, progressive hints, candidate fixes that are applied and re-simulated, and a score (`scoreChallenge`: 100, minus 15 per hint and 20 per wrong fix, never below 20).

The trace viewer and the practice room can take the whole screen (`useFullscreen` in `packages/ui`). The view itself covers the window, through the class `tv-full`, and the browser is asked to show the page as a whole full screen. So search and the other dialogs still open on top of it, and where the browser refuses, or has no full screen for pages, the view still fills the window.

A unit may also supply its own React component when the shared views do not fit (see [authoring a domain](domain-authoring.md#a-unit-of-your-own)). Units done at a terminal share one such component, described next.

## The practice room

In a practice room the learner sits at a computer in a 3D room and types commands to finish a job. `practice-room` holds everything about this that does not depend on the subject. It is a package because domains may not import each other. The Hacker Room, the GPU Hall on the AI island and [the ops lab](#the-ops-lab) are built on it.

It has three layers, and each one works without the layer above it:

- **Shell** (`src/shell`). A `World` holds the hosts, a clock and a set of `facts` about what has happened. A `Host` has files with owners and modes, accounts, services and a firewall. A `Session` reads a line (quotes, pipes, `&&`, redirections, here-documents, `for` loops, `$(…)`), runs it and keeps the lines on the screen.
- **Job** (`src/job.ts`). A `Job` builds a fresh session with `start()` and lists its objectives, grouped into phases. `JobRun` passes input to the session, ticks objectives, counts mistakes and moves on to the next phase.
- **Room** (`src/room`). `PracticeRoom` is the React component: the room made with CSS 3D transforms, the terminal, and the job sheet with its hints and score.

The domain supplies the subject:

| What | Where it goes | In the Hacker Room |
|---|---|---|
| Programs that exist as files on the hosts, so they can be missing, not executable or run with `sudo` | `programs` of `Session`, next to the shared `FILE_COMMANDS` and `SYSTEM_COMMANDS` | `nmap`, `curl`, `systemctl`, `ufw` |
| The text of `help` and `man` | `shellBuiltins(manual)`, passed as `builtins` | `MANUAL` in `range/commands/index.ts` |
| Commands of a single job, which win over all others | `extra` of `Session` | `report`, which writes a finding into the incident report |
| How services behave | the domain's own code | nginx, OpenSSH and Redis, each reading its own configuration file |
| Jobs, with their hosts and objectives | `job` of `PracticeRoom` | five jobs on the Paperboat network |
| Name, welcome text, second screen and rack lights | `setup` of `PracticeRoom` (`RoomSetup`) | the network map and three machines |

Two rules shape the design:

- **Objectives look at the world, not at what was typed.** `done(session)` checks state, so every repair that works is accepted. In a phase marked `holds`, a tick disappears again when the repair stops working. A closing objective (`final`) counts only what happens after the rest of its phase is done, which proves that the repair holds.
- **The input is the saved state.** Everything the learner does reaches the session through `send(event)`, and the clock moves only when a command runs. The room keeps the list of events in `sessionStorage` and replays it after a reload. Commands, services and jobs must therefore never read the real time or a random number. For the same reason, a test can play a whole job without a browser.

## The ops lab

`domains/devops/src/ops` is the world behind the two buildings of the Operations Deck. `openLab()` builds it and returns an `OpsLab`: a bastion with a shell, a Docker engine, and a cluster.

| Folder | What it holds |
|---|---|
| `cluster/` | The API server with its validation, the controllers, the scheduler, the kubelets, the network, the registry, the alerts, and the programs that run in containers |
| `production/` | The cluster on a good day: the platform, the shop, and its manifests, which also lie on the bastion as files |
| `kubectl/`, `docker/`, `helm/`, `tools/` | The commands, with the flags, tables and error messages of the real ones |
| `room/` | The practice room for this lab, the checks that jobs share, and `solve()`, which types a worked solution in tests |

The cluster works the way the real one does: nothing is scripted. A command changes an object in the API, and once per simulated second the controllers, the scheduler and the kubelets each take one step towards what the objects ask for. A rolling update, a drain or an autoscaler is the result of these steps. Customers send requests all the time, along the real path: load balancer, Ingress, Service, network policy, pod, database. The share of good answers is the measure that incidents and the dashboard use.

An `Incident` (`buildings/ops-room/incidents`) describes what breaks (`inject`), when it is repaired (`fixed`), and one way to find and to repair it. The test for all incidents checks that each one is broken at first, does not heal by itself, and is repaired by its own solution.

## The assembly hall

The System Assembly Hall (`domains/devops/src/buildings/assembly-hall`) works with whole systems, so its unit is a second of traffic, not a packet or a container. A `Plan` is plain data: the side, the number of rooms or zones, and for each part its size and count. Everything else is computed from it.

| Folder | What it holds |
|---|---|
| `model/` | The catalogue of parts with capacities and prices on both sides, the plan, the cost model with its named assumptions, and five complete designs per side |
| `engine/` | `flow` (one second of traffic through a plan), `limitOf` (the highest load it carries), `World` (a plan at work, with a clock), `review` (what an experienced colleague would say) |
| `config/` | The configuration files of every part, generated from the plan |
| `jobs/` | Labs and challenges: objectives, budgets, and exams that a design has to live through |
| `view/` | The picture, the workshop around it, and the comparison of both sides |

`flow` is a pure function. Requests of four kinds (files, pages, searches, orders) walk through the parts that are there. Each part turns away what exceeds its capacity, and the answer times come from a queueing formula. Which part is the bottleneck is therefore a result and not written down anywhere. `World` adds everything that takes time: a spare that takes over, an autoscaler that needs two minutes, a cache that has to fill again, a queue that grows, batteries that run empty. Its clock moves only when somebody calls `advance`, so a test lives through an hour in milliseconds. An exam runs the finished design through a day with a fixed load curve and fixed events, and judges what customers noticed.

## The AI benches

Many labs on the AI island train a model, run a search or let an agent act while the learner watches. They have in common that there is a state, a set of goals about that state, and something that goes on running. `domains/ai/src/bench` holds the part that is the same everywhere:

| File | What it holds |
|---|---|
| `task.ts` | A `Task` with its goals and the rules for progress, hints and score. A goal is a question about the state (`done(state)`), never about clicks |
| `useTask.ts` | The React side: state and progress together, the report to the app, and an optional copy in `sessionStorage` |
| `BenchRoom.tsx` | The frame: bench on the left, job sheet with hints on the right, full screen |
| `controls.tsx`, `charts.tsx` | Sliders, choices and figures; line charts, bars and pixel pictures in colours checked for colour-blind readers |
| `random.ts`, `useFrames.ts`, `useWidth.ts` | Seeded random numbers, one call per animation frame while a bench runs, and the width a drawing has on the screen |

A task is either a list of `steps` that are done one after the other, or a `state` in which every goal has to hold at the same moment, as in the challenges and in labs whose goals pull against each other. In a `state` task a goal that already holds is ticked from the beginning. A guided goal can bring `show`, a function that returns a finished state. The button "Do this step for me" uses it, and so do the tests, which prove that every goal can be reached and that no task is finished at the start.

The engines are plain TypeScript without React: a neural network with backpropagation, decision trees, a small transformer, convolutions, diffusion, Q-learning, and so on. They train for real, with seeded random numbers, so every learner and every test sees the same curve. An engine that learns in place runs outside `act`, because React may call an updater twice; `act` then only wraps it in a new object. Work per frame is bounded, so the page stays smooth.

## Events

`event-system` defines one typed union of events with a small bus. Packet-level events (`packet.sent`, `packet.received`, `packet.dropped`, `simulation.started`) stay in the browser. Learning events (`lesson.completed`, `lab.configured`, `lab.completed`, `challenge.completed`, `scenario.failed`, `mission.started`, `mission.completed`) are persisted. `simulation.started` carries `source: 'simulation' | 'live-capture'`.

`packages/event-system/fixtures/events.json` is decoded by both the TypeScript and the Go tests, so the two sides cannot drift apart.

## Progress and sync

Progress is offline first. A zustand store persisted in `localStorage` (`techverse:v1`) is the working copy. Every learning event is applied to local projections (units, lab configurations, missions) and appended to an outbox. From 500 unsent events on, `trimOutbox` drops the oldest failed attempts and the lab configurations that a later one replaces; completions and missions are never dropped.

Merge rules are commutative and idempotent, so replays and several devices are safe: completed stays completed, the best score and the highest attempt count win, the earliest completion time wins. Lab configurations are last-write-wins.

When `VITE_API_URL` is set, the sync client (`learning-engine/src/sync.ts`):

1. creates an anonymous profile on first use and sends the learner's preferences;
2. pushes the outbox in batches of up to 100 events; if the server rejects one event, that event is dropped and the rest are retried;
3. pulls the server snapshot and merges it;
4. opens a WebSocket with a fresh one-time ticket; when another session records progress, the server pushes an event and the client pulls again. When another session saves preferences, the server pushes them and the client applies them without sending them back.

Failures back off from 1 to 30 seconds and retry when the browser comes back online. If the server no longer knows the profile (its database was reset, for example), the client keeps local progress, creates a new profile, and sends the events still in the outbox plus events rebuilt from local progress the old profile had already acknowledged (`restoreEvents`, with the original timestamps). Failed attempts of units never completed are not rebuilt.

## The API

`apps/api` is one Go binary (`api serve`, `api migrate up|down|status`) built on the standard library HTTP mux, `pgx`, embedded `goose` migrations, `coder/websocket` and `log/slog`.

| Package | Responsibility |
|---|---|
| `platform/config`, `platform/httpx`, `platform/postgres` | Configuration from the environment, middleware (CORS, body limit, JSON errors), connection pool and migrations |
| `profile` | Anonymous profiles. A random bearer token is returned once; only its SHA-256 hash is stored |
| `events` | Decoding and validating batches of learning events (1–100 per request) |
| `progress` | Applying events to projections in one transaction, idempotent by event id; snapshot, history and reset |
| `realtime` | One-time 30-second tickets, the WebSocket endpoint with an origin check, fan-out to a profile's sessions |

Endpoints (see `apps/api/openapi.yaml`): `POST /api/v1/profiles`, `GET /api/v1/me`, `PUT /api/v1/me/preferences`, `GET|DELETE /api/v1/me/progress`, `POST /api/v1/me/events`, `GET /api/v1/me/history`, `POST /api/v1/realtime/tickets`, `GET /api/v1/realtime?ticket=…`, plus `/healthz` and `/readyz`.

Tables: `profiles`, `user_preferences`, `unit_progress`, `lab_configurations`, `mission_progress`, `learning_events`. Content stays in the frontend; the server stores opaque, validated ids such as `networking.tcp-castle.three-way-handshake`.

## The world map

The map is one SVG scene (`world-map`). Each island is drawn from its manifest's declarative scene: a floating landmass plus parts from a small isometric kit (boxes, cylinders, masts, dishes, stacks, cranes, domes, lattices, clouds, cables…), depth-sorted with a painter's algorithm. Parts that share a `site` form one building and are highlighted and entered together.

The camera is a set of motion values: drag to pan, wheel and pinch to zoom around the cursor, keyboard control, and an animated fly-to when an island is selected. Focus is URL-driven (`/`, `/d/:domain`, `/d/:domain/b/:building`, `/d/:domain/b/:building/u/:unit`), so the back button and deep links work. When an island is focused, its building labels are laid out in two columns beside it with leader lines (`layoutCallouts`) so they never overlap.

Ambient motion (clouds, water, bobbing) is CSS only and pauses when the tab is hidden. Reduced motion, from the operating system or from Settings, turns the loops off and makes camera moves immediate.
