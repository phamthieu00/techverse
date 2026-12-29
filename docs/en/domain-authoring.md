# Authoring a domain

A domain is a package under `domains/<id>` that exports one `DomainManifest`. The platform never imports a domain by name except in `apps/web/src/registry.ts`, so adding or growing a territory does not touch shared code.

## Add an island

```sh
pnpm new:domain robotics
```

This writes `domains/robotics/package.json`, `src/index.ts` and a minimal `src/manifest.ts` that already passes validation: one district with one planned building, drawn by a single block on a small island. Existing files are never overwritten. Then:

1. Replace every `TODO` in the manifest. Vietnamese strings must be real translations.
2. Add `"@techverse/domain-robotics": "workspace:*"` to `apps/web/package.json` and run `pnpm install`.
3. Import the manifest in `apps/web/src/registry.ts` and add it to `DOMAINS`.
4. Pick a free spot on the world map (`map: { x, y }`; see the other manifests) and draw the island with the isometric kit (`scene.base` and `scene.parts`).
5. Add `links` to related domains; each becomes a bridge with an explanation card.
6. Add `src/content.test.ts` that runs `auditDomainContent(manifest)` and expects no problems (copy it from another domain).

`pnpm test` now validates the registry with the new island in it.

## Draw the island

`scene.base` sets the landmass: radius, coastline lobes, stretch, `rock` or `cloud` style, and its colours. `scene.parts` is a list of parts from the kit (`box`, `cylinder`, `mast`, `dish`, `tree`, `rock`, `stack`, `crane`, `chimney`, `beacon`, `orb`, `lattice`, `cloud`, `ground`, `cable`, `flag`) in grid coordinates. Parts that share a `site` form one building: they are highlighted together and entered together, and the building points at that site. Decoration has no site and is never clickable. See `packages/domain-contracts/src/scene.ts` for every field.

Aim for a silhouette that says what the domain is at a glance: masts and dishes for Networking, a crenellated keep for Linux, cranes and containers for DevOps. Avoid emoji or icon-only islands.

## Add a building and its units

Planned building: `status: 'planned'`, a `topics` catalog and `units: []`. It appears on the map as a construction site.

Open building: `status: 'open'`, unit metadata in `units`, and a lazy loader that returns the content:

```ts
{
  id: 'process-hall',
  site: 'process-hall',
  status: 'open',
  // name, summary, topics …
  load: () => import('./buildings/process-hall').then((m) => m.content),
  units: [
    unit('process-hall', 'process-primer', 'theory', 8, L('Processes and signals', 'Tiến trình và tín hiệu'), L('…', '…')),
    unit('process-hall', 'process-lifecycle', 'visualization', 7, L('The life of a process', 'Vòng đời của một tiến trình'), L('…', '…')),
  ],
}
```

Unit ids are `domain.building.slug`. They are stored by the API, so never rename one after release.

The loaded module exports `content: BuildingContent`, a map from unit id to `UnitContent`.

## Theory

One lesson file per language, loaded on demand:

```ts
theoryUnit({
  en: () => import('./lessons/process-primer.en'),
  vi: () => import('./lessons/process-primer.vi'),
})
```

A lesson is a list of typed blocks (`heading`, `p`, `list`, `callout`, `terms`, `code`, `table`, `stack`, `bitfield`, `sequence`) plus a `check` of multiple-choice questions. Paragraphs support inline `code` and **strong**. The two languages must have the same block structure; the content audit fails otherwise.

## Visualization

```ts
{
  kind: 'visualization',
  intro: L('…', '…'),
  view: 'ladder',            // or 'topology' (default)
  scenarios: [
    { id: 'graceful', label: L('SIGTERM', 'SIGTERM'), build: () => lifecycle('term') },
    { id: 'forced', label: L('SIGKILL', 'SIGKILL'), build: () => lifecycle('kill') },
  ],
}
```

`build()` returns a `Trace` and must be deterministic: the audit builds every scenario twice and compares the results. Use `traceBuilder()`:

```ts
const t = traceBuilder({ id: 'lifecycle', title, nodes, links, lanes: ['shell', 'server'] });
t.phase(L('Start', 'Khởi động'));
t.local('shell', { title: L('fork()', 'fork()'), detail: L('…', '…') });
t.hop('shell', 'server', { title: L('SIGTERM', 'SIGTERM'), detail: L('…', '…'), packet });
return t.build({ ok: true, summary: L('…', '…'), code: 'exited' });
```

A hop needs a link between its two nodes; a mistake throws immediately. Use `wait` for idle time (a timer) and `duration` for how long a step takes on the simulated clock. Attach `state` tables to show what changed inside a node.

## Lab

A `LabDefinition` declares its `params` (toggle, select, number, text, table), a deterministic `simulate(config)` that returns a trace, and `evaluate(trace, config)` that returns the expected-results checklist. Evaluate what happened in the trace (its `outcome.code` and `facts`), not the configuration alone. The default configuration must run, and the audit checks that it is deterministic. Stored configurations are sanitized against `params` before they reach `simulate`.

## Challenge

A `ChallengeDefinition` has a `brief`, an `objective`, a `symptom()` trace that fails, `diagnostics` whose `run()` computes output from the broken scenario, progressive `hints`, candidate `fixes`, `attempt(fixId)` that applies a fix and re-simulates, and a `solution`.

- Diagnostics must be computed, never canned text that gives the answer away.
- Include plausible wrong fixes, each with feedback that explains why it does not work.
- At least one fix must solve the challenge. The audit checks this, and that `solved` agrees with the trace outcome.

## A unit of your own

When none of the four shared views fits, a unit can bring its own React component: `{ kind: 'custom', component: HackerRoom }`. It keeps its place among the theory, visualization, lab and challenge units of the building; only its content is custom. The component receives:

- `unit`, its metadata;
- `reducedMotion`, which it must respect, because the shared player is not there to do it;
- `onComplete(result?)`, to call once the unit is finished. A challenge passes `{ score, hintsUsed, attempts }`; without a result it counts as a clean first try.

Import the component lazily with the rest of the building, so that the map does not pay for it. The content audit cannot look inside a custom unit, so write its tests yourself, both languages included. The jobs of the Hacker Room (`domains/hacking/src/buildings/hacker-room`) and the labs of the Command Deck (`domains/devops/src/buildings/ops-bench`) are the worked examples.

If your component gains from more space, use `useFullscreen` and `FullscreenButton` from `@techverse/ui`: put `frame` on the element that should grow, and give that element the class `tv-full` while `full` is true.

If the unit is a bench where something runs and the learner turns knobs, start from `domains/ai/src/bench` on the AI island: describe the job as a `Task` with goals about the state, and use `useTask` and `BenchRoom` for progress, hints, score and layout. See [the AI benches](architecture.md#the-ai-benches).

If the unit is work at a terminal, start from `PracticeRoom` in `@techverse/practice-room`. It brings the shell, the 3D room, the checklist with hints and score, and replay after a reload; you write the commands of your subject and the jobs. See [the practice room](architecture.md#the-practice-room) for what goes where.

## Text and translation

Every string the learner reads is a `LocalizedText` built with `L(en, vi)`. Use `same('…')` for text that is identical in both languages (commands, protocol names, addresses). A missing translation is a type error for `LocalizedText`, and the registry and audit reject empty strings. Write Vietnamese as a native technical writer would. Keep standard English terms where Vietnamese engineers use them (packet, handshake, container), and explain them on first use.

Short labels inside a trace (a node's `caption`, a link's `label`, the columns and rows of a state panel) accept a plain string or a `LocalizedText`. Use a plain string for what reads the same in any language, such as an address or a command, and `L(en, vi)` for words a person would translate. A state panel whose rows have one cell each is shown as terminal output, keeping its spacing and letter case.

Inline `code` and **strong** work in prose, step titles, panel titles, lab labels and challenge options. Building and unit names, summaries, scenario labels, node labels, captions, link labels and phases are printed as plain text, and the audit rejects marks there.

## Missions

A mission (`missions/src/index.ts`) is a list of steps; each step names a domain and the units that complete it. The registry checks that every unit exists and belongs to that step's domain. A mission's route is drawn across the bridges on the map.
