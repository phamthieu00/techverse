# TECHVERSE

**Explore. Understand. Build.** An interactive engineering learning universe.

**[▶ Try it in your browser](https://techverse-44u.pages.dev)** · [Tiếng Việt](README.vi.md) · [MIT License](LICENSE)

[![The TECHVERSE world map: nine floating islands, one for each engineering domain](docs/images/world.jpg)](https://techverse-44u.pages.dev)

Reading about TCP is one thing. Pulling the cable and watching who drops off the network is another. TECHVERSE turns engineering topics into a world you can explore: every domain is an island on one illustrated map. Fly to an island, step into a building and learn by watching systems work and breaking them on purpose. Each building teaches through theory, a step-by-step visualization, a hands-on lab and a troubleshooting challenge. No account and nothing to install: the demo runs entirely in your browser.

- **Networking Island** has fourteen buildings. It starts in the **Rack Room**, the network cabinet of a small company: drag cables in, pull them out, and watch who gets an IP address and who drops off the network. In the **Network Studio** next door you put together networks of your own, from one department to a company with branches, out of as many routers, switches and laptops as you like, and they run while you build. In the **Console Hall** you configure switches, routers and firewalls of five manufacturers by hand, on simulated consoles of Cisco IOS XE, Huawei VRP, Juniper Junos, MikroTik RouterOS and FortiOS, and then repair six incidents in which two brands do not understand each other. The others cover the OSI layers, TCP, UDP, DNS, HTTP, routing and NAT, TLS, firewalls, load balancing, Linux networking and IPv6, most of them on a deterministic packet simulator. Every packet you see moving was computed.
- **The AI Laboratory** has seventeen buildings, and many of its labs compute for real in your browser. Wire up a network neuron by neuron, grow a decision tree, train a tokenizer, and watch a tiny GPT learn to translate phrases it has never read. Let a diffusion sampler paint, teach an agent to cross a maze, and find out how a rewarded model cheats. Then build workflows from blocks, defend an assistant against hidden instructions, serve models on a simulated GPU server, and find the reason for a bill that has grown thirteenfold overnight.
- **DevOps, Linux, Cloud, Security, Backend and Data** each have eight buildings where theory, a visualization, a lab and a challenge belong together, first as an introduction and then in depth. Each island has its own scene and its own small simulation models.
- **The Operations Deck** on DevOps Island puts you at a terminal in front of a simulated production cluster: seven machines, an online shop and its customers. Practise `docker`, `kubectl` and `helm` in nine labs and a challenge, then go on call for 32 incidents, from a release that hangs to a control plane that stops deciding.
- **The System Assembly Hall** on DevOps Island lets you put a large system together from the first server, in a server room of your own or in the cloud: CDN, WAF, load balancer, API gateway, application servers, cache, database with standby and replicas, search, queue, a second site. You see live how many requests per second it carries, which part gives way first, the configuration of every part, and the bill. Then break a machine, a room or the power, and see what customers notice.
- **Hacking Island** pairs every attack with the control that stops it: reconnaissance, phishing, web flaws, passwords, privilege escalation, Active Directory and detection. In its **Hacker Room**, a 3D room with a working terminal, you break into a small simulated company, then change sides and repair what you used. Nothing you type leaves the browser.
- **Missions** cross islands. The flagship, *Deploy a production-ready backend API*, takes you through six of them; *Launch an AI assistant that people can rely on* leads across four.
- **English and Vietnamese** throughout, including these docs.
- **Offline first**: the app works without a server. With the Go API and PostgreSQL, progress is also saved on the server in real time.

## A look inside

| ![Networking Island with its fourteen buildings](docs/images/island.jpg) | ![A network rack wired to the desks of an office](docs/images/rack.jpg) |
|---|---|
| **Fly to an island** and pick a building | **Rack Room**: cable a small office and watch the packets |
| ![A 3D room with a terminal and a network screen](docs/images/hacker.jpg) | ![A 3D operations room with a terminal and a cluster dashboard](docs/images/ops.jpg) |
| **Hacker Room**: attack a simulated company, then fix it | **Operations Deck**: run a simulated production cluster |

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
| [Deployment](docs/en/deployment.md) | Publishing the static web app to Cloudflare Pages |

## Stack

React 19, TypeScript, Vite, Tailwind CSS, Motion, React Flow and Zustand on the frontend; Go, PostgreSQL and WebSocket on the backend, as a single modular monolith.

## License

[MIT](LICENSE) © 2026 Pham Quang Thieu
