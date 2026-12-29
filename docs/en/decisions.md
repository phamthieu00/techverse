# Design decisions

Short architecture decision records. Each one gives the context, the decision and its consequences.

## ADR 1: Stack and repository shape

**Context.** The product needs a rich, animated frontend, a small backend for progress, and room for many domains written by different people.

**Decision.** React 19, TypeScript (strict), Vite, Tailwind CSS 4, Motion, React Flow and Zustand on the frontend; Go with the standard library HTTP mux, pgx and PostgreSQL on the backend. One pnpm workspace, with internal packages consumed as TypeScript source and one root config each for TypeScript, ESLint and Vitest. The API is a single modular monolith, not a set of services.

**Consequences.** No build step between packages, and one `pnpm check` covers everything. TypeScript is held at 5.9 because `typescript-eslint` does not support newer major versions yet. A second service (a lab runner for Docker or Kubernetes labs) can be added later behind the existing `LabDriver` interface, when there is a real reason to.

## ADR 2: An SVG world drawn from data

**Context.** The world map is the homepage and has to look like a place, not a grid of cards or emoji. Bitmap illustrations would be hard to keep consistent across nine islands and could not react to progress or hover.

**Decision.** One SVG scene. Each island is described as data in its manifest and composed from a small isometric kit of parts, depth-sorted with a painter's algorithm. Camera movement uses motion values, not React state.

**Consequences.** New islands are written as data, with no drawing tools. Buildings can be highlighted, labelled and entered because they are real elements, and the whole map scales without blurring. The art is only as rich as the kit, so new kinds of parts take code. Panning and zooming do not re-render React.

## ADR 3: The domain contract

**Context.** Nine domains now and more later. Shared code must not depend on any particular domain, and a domain author should not need to touch the platform.

**Decision.** Each domain exports one `DomainManifest`. Content sits behind lazy loaders, and the registry validates everything at start-up. Lint rules forbid platform packages from importing a domain, and domains from importing each other or the platform UI. Only `apps/web/src/registry.ts` names domains.

**Consequences.** Adding an island is a package plus one line in the registry (`pnpm new:domain` writes the package). The map ships only manifests and scenes; content loads on entry. Contract violations fail tests instead of reaching learners.

## ADR 4: Simulations produce traces

**Context.** Visualizations, labs and challenges all show "something moving through a system". Animations written by hand drift from the truth, and the spec asks for packet paths that are actually computed.

**Decision.** Every simulation produces a `Trace`: topology, ordered steps with simulated time, packets, state tables and an outcome. The UI only plays traces. Simulators are pure and deterministic (no clock, no randomness). A `TraceSource` keeps `simulation` apart from a future `live-capture`.

**Consequences.** What the learner sees is what was computed, and it can be tested without a browser. Labs and challenges evaluate the trace, not the configuration. Live packet capture can later feed the same player. Simulated time and screen time are separate, so step durations on screen are clamped.

## ADR 5: Offline-first progress with commutative merges

**Context.** Learners should be able to use the app without an account or a server, and their progress should still sync across devices when a server exists.

**Decision.** The browser store is the working copy. Learning events are applied locally and queued in an outbox. The API applies the same events in one transaction, idempotent by event id, and pushes changes to the profile's other sessions over WebSocket. Merges are commutative and idempotent: completed stays completed, best score wins. Identity is an anonymous device profile with a bearer token whose hash is stored.

**Consequences.** `pnpm dev` alone gives a fully working app, and replays and concurrent devices are safe. There is no login, so moving progress to a new browser needs the same profile token. Lab configurations use last-write-wins.

## ADR 6: Bilingual by type

**Context.** The product is for English and Vietnamese learners, and every text, lesson and doc must exist in both languages.

**Decision.** Short text is a `LocalizedText` record (`{ en, vi }`), built with `L(en, vi)`, so a missing language is a compile error. Long lessons are one file per language, loaded on demand, and a test checks that both have the same structure. Docs are mirrored in `docs/en` and `docs/vi`, and a test checks that the two trees match. Fonts are self-hosted with Vietnamese subsets.

**Consequences.** Translation can never be forgotten silently. The type system cannot judge translation quality; a native speaker still needs to review the Vietnamese text. Adding a third language means adding a key to `Locale` and fixing every compile error, which is deliberate.

## ADR 7: The Hacker Room is a simulated network in a CSS 3D room

**Context.** Hacking Island needs a place to practise with typed commands, and a room that feels like one. Real targets would need servers, isolation and rules against abuse. A learner should also be able to repair a machine in any way that works, not only in the one way an author thought of.

**Decision.** The terminal runs on a small simulated network: hosts with files, owners and modes, accounts, services that read their own configuration files, a firewall, logs and a clock that only commands move. An objective looks at the state of that network, not at the text that was typed, so a firewall rule counts as well as a changed bind address. The room is made of flat HTML elements placed with CSS 3D transforms, not a WebGL scene. A job is stored as the list of its inputs and replayed after a reload. The shell, the job model and the room are a package, `packages/practice-room`, so that other domains can use them; the services and network tools stay in `domains/hacking/src/range` (see [the practice room](architecture.md#the-practice-room)).

**Consequences.** Nothing a learner types can reach a real system, and every job is tested without a browser by typing its worked solution, other valid repairs and the usual mistakes. Text on the screens is real text: sharp, selectable and readable by a screen reader, with no 3D library to download. The price is a boxy room without real lighting, and a shell that covers only what the jobs need.

## ADR 8: The production cluster is simulated by control loops

**Context.** DevOps Island needs a place to practise the whole of Docker and Kubernetes operations: every usual command, a cluster with all the parts of a production system, and incidents with rollout, rollback and configuration. A real cluster for each learner would need servers and money. Canned answers would break as soon as somebody typed something the author had not thought of.

**Decision.** The cluster is a model in the browser that works like the original: an API with validated objects, controllers, a scheduler, kubelets with probes, networking with policies and DNS, and storage, all moved by one clock. `kubectl`, `docker` and `helm` read and change that state, and print in the formats of the real tools. An incident is a change to the state, made with the same commands a colleague would have typed. Whether it is repaired is decided by the answers customers get, not by the command that was used. The code lives in `domains/devops/src/ops` and stands on `packages/practice-room` (see [the ops lab](architecture.md#the-ops-lab)).

**Consequences.** Rolling updates, evictions, autoscaling and their mistakes come out of the same rules, so learners can try things nobody planned and still get a sensible answer. Incidents and labs are tested by typing their solutions. The price is size: the engine is the largest model in the project, it has to be kept in line with Kubernetes, and it is loaded only when one of its two buildings opens. YAML is read by the `yaml` package, the only runtime library added for this.

## ADR 9: The Rack Room runs live instead of playing a trace

**Context.** Networking Island needed the network of a whole company in one picture, where the learner plugs cables in and pulls them out at any moment and sees at once who is affected. The packet simulator answers a different question: it takes one finished network and returns a trace of what one packet does. It has no running clock, no VLANs, no DHCP and no electricity.

**Decision.** The Rack Room has its own model, a world with a clock that only the screen moves. Machines send frames to each other over the cables that are there right now, and the picture shows the state of that world. In the labs and challenges the learner never presses Run. Jobs judge the state of the office, not the clicks, so every repair that works is accepted. The picture is one SVG: React draws what changes rarely, and the moving dots and lights are set directly on their elements in each frame. At first all of the code stayed inside the building. When the Network Studio needed the same machines, the parts that any live network needs moved to `live/` (see ADR 11), and only what belongs to this one office is still here (see [the office simulator](networking-simulator.md#the-office-simulator)).

**Consequences.** Effects nobody wrote down come out of the rules: a phone that reboots together with its switch, switches that learn a new way, a storm that drowns the core. Tests move the clock themselves, so half a minute in the office takes milliseconds. The price is a second networking model beside `sim/`, which shares only the address arithmetic with it, and no way to play time backwards.

## ADR 10: Whole systems are modelled by flows, not by requests

**Context.** DevOps Island needed a place where a learner assembles a complete system, on-premises or in the cloud, and sees how much it carries. Loads range from one request per second to half a million. The existing models follow single packets or run single containers; neither can be stretched to 100,000 requests per second in a browser.

**Decision.** One second of traffic is the smallest unit. A pure function sends the shares of four kinds of requests through the parts of a design and returns utilisation, failures and answer times; a small world with a clock adds failover, autoscaling, queues and batteries. Capacities, processor times and prices are constants in one catalogue, rounded and named, and the assumptions behind the cost comparison are shown to the learner. The learner chooses parts, sizes and counts; the wiring follows from the parts, because free wiring would teach drawing instead of capacity. Configuration files are generated from the same design.

**Consequences.** The highest load of a design is found in a few milliseconds, so every change is answered at once, and all budgets and quoted numbers can be tested against the model. Designs nobody planned still get a sensible answer. The price is precision: the numbers show proportions and the order in which things break, not what a certain machine will do, and prices grow old.

## ADR 11: A shared live core, and designs that never change in place

**Context.** In the Rack Room everybody works in the same fixed office. The next step is to build networks of one's own, from a department to a company with branches, with as many devices as one likes. The machines on the desks are the same as before: they ask for an address, look for their neighbours and want something from the network. Everything around them is different. The office knows each of its devices and VLANs by name, down to the types, while a studio knows nothing in advance. It also needs undo, saved designs, templates and forms that add forty machines at once, and all of that while the network keeps running. A copy of the Rack Room would have drifted apart from the original, and making the office itself general would have spoiled a small model that works.

**Decision.** What every live network needs moved out of the Rack Room into `domains/networking/src/live`: the clock, packets, DHCP and ARP, hosts with needs, Spanning Tree, jobs with their sheet, and the common pieces of the screen. Each building keeps a world of its own on top. In the studio a design is a `Plan`: plain data that never changes in place. Every change is a pure function from one plan to the next. The engine is handed the new plan and compares devices by object identity, so whatever was not touched keeps running, and in the rest only what really differs starts over. All network devices, from a switch with eight ports to a firewall, are one class that differs only in what its model may do (see [the network studio](networking-simulator.md#the-network-studio)).

**Consequences.** A correction to DHCP or ARP counts in both buildings, and the tests of the Rack Room guard the shared core as well. Undo is a list of earlier plans, saving is JSON, a job is a plan to start from, and forms, templates and the mouse all use the same functions. The price is discipline: an edit has to hand back the same objects for everything it leaves alone, or the engine and the screen compare far more than they need to, a change in `live/` has to be checked in two buildings, and the engine works out every frame, so a very large design is limited by the speed of the browser.

## ADR 12: Consoles of real manufacturers, on a model that knows none of them

**Context.** Whoever looks after networks works with devices of several manufacturers, and the hard faults sit between them: both sides are configured correctly, and still it does not work, because the defaults differ. To practise that, one has to type into the real operating systems. Their images may not be passed on, need licences and do not run in a browser. The Network Studio has generic devices without a command line, and canned output would break at the first line the author did not think of.

**Decision.** The consoles of Cisco IOS XE, Huawei VRP, Juniper Junos, MikroTik RouterOS and FortiOS are rebuilt, each with its modes, its messages, its defaults and its own idea of when a change counts. Each keeps its configuration in the form of the original and has one function that says what it means: a `Box` without a manufacturer. One solver works out the network from the boxes and the cables, as a pure function without a clock. Differences between manufacturers are values in a `Box`, not cases in the solver. Jobs judge the network that results, never the lines that were typed (see [the console hall](networking-simulator.md#the-console-hall)).

**Consequences.** Faults between two brands come out of the rules, and every pair of brands can be put on one cable. Every repair that works counts, in any order and in any spelling the console accepts. "What if this router failed tonight?" is the same calculation with one box less, so challenges can ask for it. The price is a third networking model on the island, five command languages that have to be kept true to originals we do not own, and no effects of time. The command lines are only as complete as the jobs need, and the building says so.

## ADR 13: AI labs compute for real, on small models

**Context.** The AI island explained models, retrieval and agents, but showed little of what happens inside. Labs with sliders and prepared curves would have been quick to build. They teach the opinion of their author, though, and the first unusual setting shows that nothing is behind them. Real language models need servers, keys and money, and their answers change from one day to the next.

**Decision.** Whatever fits into a browser is really computed there: networks of a few hundred to a few thousand weights, trees, a tiny transformer, a diffusion model for small pictures, tabular reinforcement learning, a classifier that is trained again on every cleaned data set. All randomness is seeded. What does not fit, such as the memory of a GPU server or the bill of a gateway, is a formula with its assumptions on show. Where a language model would have to speak, a rule-based stand-in with known weaknesses takes its place, and the text says so. No lab calls an outside service. The benches share one small library, `domains/ai/src/bench`, instead of a framework (see [the AI benches](architecture.md#the-ai-benches)).

**Consequences.** Overfitting, vanishing gradients, forgetting and reward hacking come out of the arithmetic, so settings nobody planned still give an honest answer, and tests can check gradients against finite differences and prove that challenges have a solution. The price is scale: the models show mechanisms and proportions, and none of their percentages may be carried over to a real model. Labs have to be tuned until an effect shows clearly within seconds, and a change to a random stream can move a threshold, which the tests then report.
