# Development

## Requirements

- Node.js 24 or newer and pnpm 12 (`corepack enable` picks the version pinned in `package.json`).
- Go 1.25 for the API. The Makefile sets `GOTOOLCHAIN=local`, so no toolchain is downloaded.
- Docker with Compose for PostgreSQL. This is only needed for the API and its integration tests.

## Run the app

```sh
pnpm install
pnpm dev            # http://localhost:5173
```

That is all the web app needs. Without an API, progress is kept in the browser's `localStorage`.

## Run with the API

```sh
cp .env.example .env                       # optional; the defaults work
make db-up                                 # Postgres 19 on localhost:54329
make api                                   # applies migrations, serves on :8088
echo 'VITE_API_URL=' > apps/web/.env.local # empty = same origin, through the dev proxy
pnpm dev
```

The Vite dev server proxies `/api` and its WebSocket to `http://localhost:8088` (`VITE_API_PROXY` changes the target). The badge in the top bar shows the sync state: on this device only, connecting, syncing, synced or offline. To run the API in a container as well: `docker compose --profile full up -d`.

The API is configured from the environment: `API_ADDR`, `DATABASE_URL`, `ALLOWED_ORIGINS` (comma-separated; it applies to both CORS and the WebSocket origin check) and `LOG_LEVEL`. See `.env.example`.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Web app with hot reload |
| `pnpm build` | Production build of the web app into `apps/web/dist` |
| `pnpm lint` | ESLint, including the package boundary rules |
| `pnpm typecheck` | `tsc --noEmit` over the whole workspace |
| `pnpm test` | Vitest: `unit` project (`*.test.ts`, Node) and `dom` project (`*.test.tsx`, jsdom) |
| `pnpm check` | Lint, type check, tests and build |
| `pnpm new:domain <id>` | Scaffold a domain package |
| `make test` | Web tests plus `go test -race ./...` |
| `make test-integration` | Go tests that need Postgres (`make db-up` first) |
| `make lint` / `make build` / `make check` | The same for web and Go together |
| `go run ./apps/api/cmd/api migrate up\|down\|status` | Database migrations |

## Tests

- **Simulators** (`domains/networking/src/sim/*.test.ts`): protocol behaviour, numbers and failure modes.
- **Live networks** (`domains/networking/src/live/*.test.ts`, `domains/networking/src/buildings/{rack-room,network-studio}/**/*.test.ts*`): the rules of the office and the studio, every job solved by its own steps and by other repairs, and the screens.
- **Device consoles** (`domains/networking/src/buildings/console-hall/**/*.test.ts*`): what each operating system accepts, prints and assumes, where two of them disagree, every job solved by typing, and the screens.
- **Terminal labs** (`domains/hacking/src/**/*.test.ts`, `domains/devops/src/ops/**/*.test.ts`, `domains/devops/src/buildings/ops-*/**/*.test.ts`): the commands, the cluster, and every job and incident, solved by typing.
- **System models** (`domains/devops/src/buildings/assembly-hall/**/*.test.ts`): load, limits, cost and failures of whole designs, the generated configuration, and every lab and challenge with several solutions.
- **Content audits** (`domains/*/src/content.test.ts`): every domain loads all its open buildings and checks them against the contract (see [authoring](domain-authoring.md)).
- **Platform** (`packages/*/src/*.test.ts`): trace builder, player reducer, lab lifecycle and configuration, event bus and event validation, progress merge rules, camera maths, callout layout, sync client.
- **App** (`apps/web/src/*.test.ts`): registry validity, the flagship mission, routes, search, and the documentation mirror.
- **API** (`apps/api/**/*_test.go`): handlers, decoding, idempotent ingestion and realtime fan-out. Tests tagged `integration` run against a real Postgres, each in its own throw-away database.

The TypeScript and Go tests both decode `packages/event-system/fixtures/events.json`. If you change the event envelope, update the fixture and both sides.

## Conventions

- Simulators and `build()`/`simulate()` functions are pure and deterministic: no `Date`, no `Math.random`.
- Every learner-facing string is `LocalizedText`. Code identifiers, commands and addresses stay as they are in both languages.
- Unit ids are stored by the API; do not rename them.
- Platform packages never import a domain; domains never import each other or the platform UI.

## Documentation

`docs/en` and `docs/vi` are mirrors: the same files, the same headings and the same number of code blocks and tables. `apps/web/src/docs.test.ts` fails if they drift. When you change a document, change its counterpart in the same commit.
