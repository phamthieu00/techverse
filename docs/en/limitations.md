# Limitations

What this release does not do, and the rough edges we know about.

## Scope

- **One general simulator, many small models.** All 79 buildings on the nine islands are open, but they do not share one engine. Most of Networking runs on a general packet simulator, and the Rack Room on a model of one office. The buildings on the other eight islands use small, purpose-built models (a Git history, an IAM evaluator, an MVCC engine, a toy embedder, a Kubernetes cluster). Each one covers what its own lessons, labs and challenges need and nothing beyond that.
- **Simulation only.** Labs run in the browser on the `frontend-simulation` driver. The `docker`, `linux`, `network`, `kubernetes` and `cloud` drivers are declared but not implemented, and Live Capture is an interface only.
- **The Rack Room is one fixed office.** The learner moves cables and power plugs and changes ports, addresses and Spanning Tree, but cannot add equipment, configure Wi-Fi or edit the firewall's rules. There is one router and one battery, and time is slowed down so that frames can be seen. See [the office simulator](networking-simulator.md#the-office-simulator). Like a job in the Hacker Room, a job here lives in the browser tab.
- **The Hacker Room is not a Linux machine.** Its shell, its files and its three hosts are a model in the browser, and nothing is sent to a network. It knows about 70 commands with their common options, plus variables, pipes, redirections, `&&`, `||` `$(…)`, here-documents and `for`, but no `while` and no conditions. It refuses targets outside the lab's address range. A job lives in the browser tab: closing the tab starts it over, while its completion is kept.
- **The ops lab is not a Kubernetes distribution.** It covers the objects, commands and flags that daily operations need: 38 `kubectl` commands, most of `docker` and `docker compose`, and `helm` with a small chart repository. Programs in containers are models as well: PostgreSQL answers simple statements, Node.js runs only the programs of the shop, and an image can be built from the usual instructions but not from arbitrary code. Custom resources beyond certificates, admission webhooks, service meshes and several clusters are missing. An unknown command or flag gives an error, never a made-up answer.
- **The assembly hall estimates, it does not measure.** Capacities, processor times and prices are rounded and the same for every learner; a real system has to be load tested, and a real offer has to be asked for. Prices are list prices of one cloud provider without commitments or volume contracts. The learner chooses parts, sizes and counts but not the wiring. There is one kind of shop with a fixed mix of requests, all rooms share one power supply, retries by clients are not modelled, and a second site is only a cost, a delay and a takeover. The configuration files are complete enough to read, not to deploy as they are.
- **No accounts.** Progress belongs to an anonymous device profile. There is no login, no way to move a profile to another browser from the UI, and no teacher or classroom features.

## Simulator

The simulator teaches mechanisms rather than performance. It handles IPv4 only (the IPv6 Lookout has a model of its own), a single path per destination, no congestion control and no real cryptography. See [what is simplified](networking-simulator.md#what-is-simplified) for the full list.

## Sync

- If the server loses a profile, the progress is rebuilt from the browser, but failed attempts of units that were never completed are not, and the rebuilt challenge results report zero hints used.
- Lab configurations merge last-write-wins, not field by field.
- Preferences pushed from another session win over the local ones, except while this session's own change is still on its way to the server.

## Interface

- The world map loads about 940 kB of JavaScript (about 315 kB gzipped), split into app, catalog, React and Motion chunks. The catalog (about 420 kB) describes every island, building and unit and grows with the content. React Flow (about 250 kB) and each building's content load only when a building opens. The largest is the engine of the ops lab (about 480 kB, plus 100 kB for YAML), which its two buildings share. No chunk passes Vite's 500 kB warning, but the first load could still shrink, for example by loading the unit descriptions only when an island opens.
- The React Flow attribution is shown on topology canvases, as its licence asks of projects without a subscription.
- There is no automated browser end-to-end suite in the repository. For the first 298 units one-off scripts opened them in a real browser in both languages, stepped through the visualizations, ran the labs with their default settings, solved the challenges and typed the worked solution of every job in the Hacker Room and on the Operations Deck. For the 296 units added in December 2026 a one-off script opened each one in both languages at desktop and phone width and ran the labs once with their default settings; their visualization steps and challenges are covered by the unit tests, not by a browser. The rest of the walkthrough (map, flying to an island, mobile layout, sync between two sessions) was done by hand. A later change can break any of this without a test noticing.
- On narrow screens there is no room for the label columns beside a focused island, so buildings show as icon pins (named for screen readers) and the full list is in the bottom panel.

## Content

- The Vietnamese text was written alongside the English, but a native-speaker review is still pending.
- Command output (`curl`, `openssl`, `dig`, `iptables`, `kubectl`, `docker`, `helm`) follows the real tools' formats closely, but not byte for byte across all versions.
