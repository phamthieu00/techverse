# TECHVERSE

**Explore. Understand. Build.** An interactive engineering learning universe.

[Tiếng Việt](README.vi.md)

Every engineering domain is an island on one illustrated world map. Fly to an island, step into a building and learn by watching systems work and breaking them on purpose. Each building teaches through theory, a step-by-step visualization, a hands-on lab and a troubleshooting challenge.

- **Networking Island** has eleven buildings. It starts in the **Rack Room**, the network cabinet of a small company: drag cables in, pull them out, and watch who gets an IP address and who drops off the network. The other ten cover the OSI layers, TCP, UDP, DNS, HTTP, routing and NAT, TLS, firewalls, load balancing and Linux networking, built on a deterministic packet simulator. Every packet you see moving was computed.
- **DevOps, Linux, Cloud, Security, Backend, Data and AI** each have seven buildings with a theory lesson, a visualization, a lab and a challenge. Each island has its own scene and its own small simulation models.
- **The Operations Deck** on DevOps Island puts you at a terminal in front of a simulated production cluster: seven machines, an online shop and its customers. Practise `docker`, `kubectl` and `helm` in nine labs and a challenge, then go on call for 32 incidents, from a release that hangs to a control plane that stops deciding.
- **Hacking Island** pairs every attack with the control that stops it: reconnaissance, phishing, web flaws, passwords, privilege escalation and detection. In its **Hacker Room**, a 3D room with a working terminal, you break into a small simulated company, then change sides and repair what you used. Nothing you type leaves the browser.
- **Missions** cross islands. The flagship, *Deploy a production-ready backend API*, takes you through six of them.
- **English and Vietnamese** throughout, including these docs.
- **Offline first**: the app works without a server. With the Go API and PostgreSQL, progress syncs across devices in real time.

## Quick start

```sh
pnpm install
pnpm dev            # http://localhost:5173
```

With the API (Docker and Go 1.25 required):

```sh
make db-up && make api                      # Postgres on :54329, API on :8088
echo 'VITE_API_URL=' > apps/web/.env.local
pnpm dev
```

## Checks

```sh
pnpm check          # lint, type check, tests, production build
make check          # the same, plus go vet, go test -race and go build
```

## Documentation

| | |
|---|---|
| [Overview](docs/en/README.md) | What TECHVERSE is and how it is organised |
| [Architecture](docs/en/architecture.md) | Packages, the domain contract, traces, sync, the API |
| [Networking simulator](docs/en/networking-simulator.md) | What is modelled and what is simplified |
| [Authoring a domain](docs/en/domain-authoring.md) | Adding islands, buildings, labs and challenges |
| [Design decisions](docs/en/decisions.md) | Architecture decision records |
| [Development](docs/en/development.md) | Setup, commands and tests |
| [Limitations](docs/en/limitations.md) | What this release does not do |

## Stack

React 19, TypeScript, Vite, Tailwind CSS, Motion, React Flow and Zustand on the frontend; Go, PostgreSQL and WebSocket on the backend, as a single modular monolith.
