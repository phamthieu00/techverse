# Limitations

What this release does not do, and the rough edges we know about.

## Scope

- **One general simulator, many small models.** All 59 buildings on the eight islands are open, but they do not share one engine. Most of Networking runs on a general packet simulator. The buildings on the other seven islands use small, purpose-built models (a Git history, an IAM evaluator, an MVCC engine, a toy embedder). Each one covers what its own lessons, labs and challenges need and nothing beyond that.
- **Simulation only.** Labs run in the browser on the `frontend-simulation` driver. The `docker`, `linux`, `network`, `kubernetes` and `cloud` drivers are declared but not implemented, and Live Capture is an interface only.
- **No accounts.** Progress belongs to an anonymous device profile. There is no login, no way to move a profile to another browser from the UI, and no teacher or classroom features.

## Simulator

The simulator teaches mechanisms rather than performance. It handles IPv4 only, a single path per destination, no congestion control and no real cryptography. See [what is simplified](networking-simulator.md#what-is-simplified) for the full list.

## Sync

- If the server loses a profile, the progress is rebuilt from the browser, but failed attempts of units that were never completed are not, and the rebuilt challenge results report zero hints used.
- Lab configurations merge last-write-wins, not field by field.
- Preferences pushed from another session win over the local ones, except while this session's own change is still on its way to the server.

## Interface

- The world map loads about 730 kB of JavaScript (about 245 kB gzipped), split into app, React and Motion chunks. React Flow (about 250 kB) and each building's content load only when a building opens. No chunk passes Vite's 500 kB warning, but the first load could still shrink, for example by lazy-loading the search palette.
- The React Flow attribution is shown on topology canvases, as its licence asks of projects without a subscription.
- There is no automated browser end-to-end suite in the repository. For this release a one-off script opened all 239 units in a real browser in both languages, stepped through the visualizations, ran the labs with their default settings and solved every challenge. The rest of the walkthrough (map, flying to an island, mobile layout, sync between two sessions) was done by hand. A later change can break any of this without a test noticing.
- On narrow screens there is no room for the label columns beside a focused island, so buildings show as icon pins (named for screen readers) and the full list is in the bottom panel.

## Content

- The Vietnamese text was written alongside the English, but a native-speaker review is still pending.
- Command output (`curl`, `openssl`, `dig`, `iptables`) follows the real tools' formats closely, but not byte for byte across all versions.
