# Networking simulator

Ten of the fourteen buildings on Networking Island are backed by a packet simulator in `domains/networking/src/sim`. Subjects it does not cover, such as BGP or IPv6, run on small models in their own buildings. The Rack Room and the Network Studio play no traces at all. Their networks run live, on a core they share: see [the live core](#the-live-core), [the office simulator](#the-office-simulator) and [the network studio](#the-network-studio). The Console Hall computes its network from configurations typed by hand: see [the console hall](#the-console-hall).

The packet simulator is plain TypeScript with no clock and no randomness: the same network and the same calls always produce the same trace. Every packet animation, every table in the inspector and every line of diagnostic output comes from it, not from hand-written scripts.

## Model

A network (`sim/model.ts`) is plain data that labs edit and the engine never mutates:

- **Devices** with interfaces (`192.168.10.1/24`), static routes (with `via`, an on-link interface, or `blackhole`), a `forwarding` flag (router or host), an `up` flag, `input` and `forward` firewall chains, source NAT with port forwards, and TCP/UDP listeners bound to an address.
- **Links** between interfaces, with a one-way latency. Switches are devices whose ports have no address.

`sim/networks.ts` holds the example networks the buildings share. The addresses match the lessons: the laptop 192.168.10.20/24 behind an edge router (LAN 192.168.10.1, WAN 203.0.113.10, NAT), the shop at 198.51.100.80, the API at 198.51.100.81, the resolver 198.51.100.53, a root server 192.0.2.1, the `.example` TLD 192.0.2.10 and `ns1.techverse.example` at 192.0.2.53. "The internet" is one router with a point-to-point link to each server.

## How a packet is forwarded

`createSim(network).send()` walks a packet hop by hop in the order a Linux host processes it (`sim/engine.ts`):

1. On arrival, reverse NAT and port forwards (PREROUTING).
2. If the destination is one of the device's own addresses: the `input` chain, then a listener or an answer (RST for a closed TCP port, ICMP port unreachable for UDP).
3. Otherwise, if the device does not forward, the packet is dropped.
4. Route lookup by longest-prefix match. A `blackhole` route drops silently; no route sends ICMP net unreachable.
5. TTL check: a packet that would expire sends ICMP time exceeded (this is what `traceroute` relies on).
6. The `forward` chain, then TTL decrement and source NAT (masquerade) when leaving the NAT's outside interface.
7. ARP for the next hop (a cache per device; the first packet shows the request and reply), then one frame per link, switches included.

Firewall chains are ordered rules (`allow`, `drop`, `reject`; protocol, source CIDR, destination port or range, `established`) with a default policy. Each rule keeps packet and byte counters, which `iptables -L -n -v` output in challenges shows. `reject` answers with ICMP port unreachable, as iptables does by default.

Connection tracking marks a flow as new until a reply has been seen, so a retransmitted SYN still counts as new, while replies and ICMP errors about a known flow count as established.

## Protocols on top

| Module | What it models |
|---|---|
| `tcp.ts` | Three-way handshake, data with sequence and acknowledgement numbers (client ISN 1000, server ISN 5000, as in the lesson), the four-segment close with TIME_WAIT, RST for a closed port, and SYN retransmission with Linux timers (1, 3, 7, 15, 31, 63 s; failure at about 127 s) |
| `ping.ts` | ICMP echo, one request per second, with replies or errors |
| `dns.ts` | DNS over UDP 53 as real datagrams: authoritative answers following RFC 1034 §4.3.2 (referrals with glue, CNAME chasing, NXDOMAIN and NODATA with the SOA, negative TTL from RFC 2308, SERVFAIL for a broken zone); an iterative resolver with a TTL-aware cache for answers, referrals, glue and negative answers; wire sizes with name compression |
| `tls.ts` | TLS 1.3 message flow on TCP: ClientHello, the server's flight (ServerHello in the clear; EncryptedExtensions, Certificate, CertificateVerify and Finished encrypted), the client's chain building and date and name checks, then Finished or a fatal alert with the matching OpenSSL verify code |
| `http.ts` | HTTP/1.1 requests and responses with real byte counts, a small router for the shop API that computes status codes, and `curl -v` output from a simulated fetch |
| Diagnostics | Command output computed from the current network: `ip route`, `ip route get`, `iptables -L -n -v`, `ss`, `nc` and `traceroute` (`diagnostics.ts`), `ping` (`ping.ts`), `dig` (`dns.ts`), `curl -v` (`http.ts`), `openssl s_client` and `openssl x509` (`tls.ts`) |

## What is simplified

The simulator teaches mechanisms, not performance or every corner of the RFCs:

- IPv4 only; no IPv6, no VLANs (the live networks below have them) and no dynamic routing protocols (the studio has OSPF); one path per destination.
- No congestion control, window scaling, MSS enforcement, fragmentation or packet loss other than what the network's configuration causes.
- No ICMP redirects. When a router forwards a packet back out of the interface it arrived on, the packet simply continues to the next hop.
- No `output` chain; firewalls filter `input` and `forward` only.
- DNS timeouts are simplified: the resolver waits 1 s for a server and retries once with 2 s; `dig` uses its defaults (5 s, 3 tries).
- TLS does no real cryptography. Keys are names, and a signature "verifies" when the signer's key id equals the issuer's. What is faithful is the order of messages, what travels encrypted, record sizes, chain building, date and name checks, and which alert each failure produces. The simulated "now" is fixed.
- "The internet" is a single router, not a model of transit networks.

## The live core

The Rack Room and the Network Studio ask what happens to a whole network when somebody changes something in it. That needs many machines talking at once and a network that changes at any moment, so there is no trace. Each of the two has a world that runs forward: `advance(ms)` moves its clock, and nothing else does. It uses no random numbers and never reads the real time, so the same actions at the same moments give the same result. What both worlds need is in `src/live`:

| Module | What it models |
|---|---|
| `live/clock.ts` | The time: a heap of timers that run in order when the clock moves |
| `live/packets.ts` | What machines say to each other: ARP, DHCP and IP packets, and the frames around them. Also `Net`, the few things a machine may ask of the world it stands in |
| `live/station.ts` | Whatever has an address on a network: DHCP in four messages, renewing a lease, a 169.254 address when nobody answers, a check for duplicate addresses, ARP. Also the range a DHCP server hands out |
| `live/host.ts` | A machine that somebody works at, or that serves others: the choice between neighbour and gateway, DNS, and the needs it pursues again and again |
| `live/spanning-tree.ts` | Which ports have to stay closed so that no loop is left |
| `live/job.ts`, `live/useJobRun.tsx` | Labs and challenges: objectives, what is done, what was broken on the way, hints, score, and the job sheet on the screen |
| `live/parts.tsx`, `live/text.ts`, `live/cargo.ts`, `live/storage.ts` | Pieces of the inspector, shared texts, the colours of the moving dots, and saving in the browser |

Each person needs something, such as a website, the printer or a phone call. The host tries it again and again with real frames through the model. When no answer comes back it says what it knows itself: no link, no address, a silent gateway, no DNS. Faces, bubbles, lights and dots show that state; none of it is scripted.

An objective of a job is a question about the state of the network. In a lab with steps, a step once done stays done; otherwise everything has to be true at the same moment.

## The office simulator

The Rack Room (`src/buildings/rack-room`) is one fixed office on top of this core. Every device, every hole and every VLAN is known in advance, down to the types in the code.

| Module | What it models |
|---|---|
| `office/hardware.ts` | The devices: ports, copper and fibre, watts, start-up time, MAC address, and the wires in the wall between the sockets and the patch panel |
| `office/setup.ts` | Everything a person can change, as plain data: cables, power plugs, the breaker, the VLAN of each switch port, Spanning Tree per switch, and address settings |
| `office/world.ts` | Electricity (mains, battery, Power over Ethernet with a budget), links that come up and go down, switches with a MAC table per VLAN, access ports and tagged trunks, flooding, Spanning Tree and broadcast storms |
| `office/endpoints.ts` | The router: one address per VLAN, address pools, who may talk to whom, NAT. The provider, with every website |

`jobs/` holds the experiments, labs and challenges.

It simplifies more than the packet simulator does:

- The order of events is real, the speed is not. A frame takes 170 to 300 ms per cable instead of microseconds, and the battery drains 30 times faster than a real one.
- Spanning Tree arrives at its result in one go instead of exchanging messages, and the root is always the core switch, or the first access switch when the core is off.
- A question is one packet and its answer. There is no TCP handshake, no TLS and no retransmission; the application simply asks again.
- Trunks drop frames without a tag: there is no native VLAN. MAC table entries do not age, but they go when a port loses its link or the tree changes. DHCP leases never run out.
- The switches together carry at most 150 frames at once and drop the rest. Only a loop gets there, and this is what a storm looks like here.
- IPv4 only, with a /24 for each VLAN. Wi-Fi is always joined and has no password.

## The network studio

The Network Studio (`src/buildings/network-studio`) has no fixed office. The learner puts down as many devices as they like, joins them, and the network runs from the first cable on. The code has two halves that know little of each other: a design, which is plain data, and an engine that runs it.

| Module | What it does |
|---|---|
| `model/catalog.ts` | The 17 models that can be put down: ports, watts, start-up time, what they serve and what the people at them do |
| `model/plan.ts` | The design (`Plan`): devices with their settings, areas such as departments, cables |
| `model/edits.ts` | Every change, as a function from one design to the next: add, move, duplicate, connect, unplug, VLANs, addresses |
| `model/builders.ts`, `model/templates.ts` | Whole departments, branches and VPNs in one step, and finished designs to start from |
| `model/file.ts` | Reading a design from a file or from storage, and writing it. Everything that is read is checked |
| `engine/studio.ts` | The running network: electricity and PoE, links, Wi-Fi, frames on the move, who has what they need |
| `engine/box.ts` | One class for every network device, from a plain switch to a firewall: MAC tables, trunks, addresses, routing, DHCP, NAT, rules, tunnels |
| `engine/ospf.ts` | Routers that tell each other about their networks |
| `engine/isp.ts` | The providers and the websites |
| `engine/advice.ts` | What an experienced colleague would say about the design, some of it with a repair at the press of a button |

### A design and the network that runs it

A `Plan` never changes in place. Every edit returns a new one and reuses the objects of everything it did not touch. `studio.apply(plan)` compares the two. A device that is still the same object keeps running and is not even looked at. In the others only what really differs starts over: a router whose range has changed keeps its address, its leases and its tables, and only an interface with another address begins again. Undo is a list of earlier plans, a saved design is the same data as JSON, and a job is a plan to start from.

### What is simulated

- **Switching**: a MAC table per VLAN, flooding, access ports, trunks and Spanning Tree. VLAN 1 is the native VLAN and crosses a trunk without a tag. A port left on `auto` becomes a trunk when another network device is at the far end. A loop without Spanning Tree fills the network with frames until somebody breaks it.
- **Addresses**: a DHCP range for each network of a router. Hosts renew their lease about every 25 seconds, so a changed range or gateway reaches them without anybody restarting them.
- **Routing**: longest prefix first. Of two ways to the same network the source decides, in this order: connected, static route, tunnel, the provider's default route, OSPF. A router with a line of its own therefore uses it, even when others offer theirs. A packet that runs in circles dies when its time to live is used up.
- **OSPF**: hellos, a dead timer, link-state messages passed on from router to router, and the shortest path worked out by each router for itself. A router knows at once when its own cable is dead. A neighbour that vanishes behind a switch is noticed because its hellos stop.
- **The way out**: NAT, firewall rules where the first match decides, VPN tunnels that wrap one packet in another and only work when both ends know each other, and several providers.
- **Wi-Fi**: a device without a cable joins the nearest access point in reach that offers its network name, and each name leads to a VLAN.
- **Electricity**: phones, cameras and access points have no plug. They run only when a PoE switch has watts left for them.

### What is simplified in the studio

- As in the office, the order of events is real and the speed is not. In a large network people also ask less often, so that the picture stays readable and the browser keeps up.
- Spanning Tree arrives at its result in one go. Of the network devices that are running, the one that was put down first becomes the root.
- OSPF has one area, every hop costs 1, and a hello comes every 2 seconds instead of every 10.
- In a storm a device has at most 40 frames under way and drops the rest. When the picture is very full, copies that nobody would read are left out.
- A tunnel wraps packets but encrypts nothing. There are no keys and no handshake.
- A question is one packet and its answer. There is no TCP, no TLS, no bandwidth and no congestion, so a link is never too slow.
- Wi-Fi knows distance but no walls, no channels and no passwords.
- There is no IPv6, no BGP, no VRRP and no link aggregation. Two routers cannot share one gateway address, so there is no second gateway that takes over by itself.
- Nobody on the internet can start a conversation with a machine inside: there are no port forwards.

### Adding to it

- **A model**: one entry in `model/catalog.ts` with its ports and abilities, its id in `ModelId`, a short label in `view/text.ts` and a drawing in `view/Art.tsx`. The engine reads the abilities, not the id.
- **A template**: one entry in `model/templates.ts` whose `build()` puts a plan together from edits and builders.
- **A job**: a `StudioJob` in `jobs/`, a unit in the manifest and a line in the building's `index.ts`. Its `setup()` returns a plan, each objective asks the running studio a question, and `move` shows one way to get there.

## The console hall

In the Console Hall (`src/buildings/console-hall`) the learner configures devices of five manufacturers on their consoles. What a line does is never written into a job. Every operating system keeps its own configuration in its own form, translates it into a `Box`, a description that knows no manufacturer, and one solver works out what a network of such boxes comes to.

| Module | What it does |
|---|---|
| `os/ios*`, `os/vrp*`, `os/junos*`, `os/routeros*`, `os/fortios*` | The five consoles: modes and prompts, commands, messages, defaults, the saved and the running configuration, and `mean()`, which turns a configuration into a `Box` |
| `os/host.ts` | The command prompt of a computer: `ipconfig`, `ping`, `tracert` and a few more |
| `cli/grammar.ts` | How a line is read: short words as long as only one fits, `?` for what may come next, Tab |
| `net/model.ts` | The `Box`: interfaces, VLANs, bundles, addresses, routes, OSPF, BGP, lists, NAT, tunnels, policies |
| `net/fabric.ts` | Cables, bundles, Spanning Tree and VLANs: which interfaces hear each other, and where a MAC address is learned |
| `net/routing.ts`, `net/bgp.ts` | Routing tables with the preferences of each manufacturer, OSPF neighbours and their states, BGP with policies |
| `net/trace.ts` | One packet and its answer from box to box: lists, policies, NAT, tunnels, and where it gets lost |
| `net/solve.ts` | `new State(net)`: all of this together for one set of configurations and cables |
| `lab/` | The nine models that may stand on the table, the running lab with its cables and power, and what a console prints without being asked |
| `jobs/` | Six labs and six challenges |

### No clock

`new State(net)` is a pure function: the same configurations and the same cables always give the same network, and it is the state in which everything has settled. A test can therefore ask what would happen if a cable were pulled, a device failed or the power went, without doing it. Challenges use this: a backup has to take over in that question, and a change that was not saved is missing from it. A running job is a list of typed lines, pulled cables and restarts. After a reload of the page the list is played again.

### Where the manufacturers differ

These differences are what the building teaches, so each of them is part of the model:

- A new trunk carries every VLAN on Cisco, only VLAN 1 on Huawei, and none on Juniper.
- Cisco's `mode active` speaks LACP, a new Eth-Trunk on Huawei does not until `mode lacp` is set. Then the Cisco side suspends its ports.
- Cisco runs one Spanning Tree per VLAN and meets the others only in that of VLAN 1.
- HSRP and VRRP do not hear each other. Junos does not answer a ping to a shared address without `accept-data`.
- OSPF compares area, mask, timers and MTU, and Junos counts the Ethernet header in its MTU. A neighbour can also be full and still teach no routes, when the two ends disagree about the type of network.
- A static route beats OSPF on Cisco, on Huawei it is the other way round.
- What no line of a list mentions is dropped on Cisco and Juniper. It passes in a Huawei `traffic-filter` and in the filter chain of a MikroTik.
- Junos changes nothing before a `commit`, does not announce routes to an external BGP neighbour without a policy, and announces only routes it uses itself.
- On a MikroTik source NAT comes before IPsec, so traffic for a tunnel has to be excepted. On a FortiGate a tunnel needs a route and policies in both directions.

### What is simplified in the console hall

- Each console knows the commands its jobs need and what an experienced person tries beside them, not the whole system. A command it does not know is refused with the message of that system. It may exist on the real device.
- BGP exists on Cisco and Juniper only, OSPF on all but the FortiGate, IPsec on the MikroTik and the FortiGate. There is no IPv6, no port forward from outside, and no VRF. An OSPF area only decides who becomes a neighbour: routes are not treated differently between areas, and there are no area types.
- Because there is no clock, nothing times out. `commit confirmed` is taken back by a restart, not after its minutes, `reload in` and the safe mode of RouterOS are missing, and a counter never rises.
- Only one bridge of a MikroTik can have ports. A wrong PFS group stops a tunnel at once, while a real one may come up first and fail when its key is renewed.
- Nothing is encrypted. The key exchange compares versions, proposals, keys and networks in the order in which a real one fails.

### Adding to it

- **A command**: one row in the table of its operating system, with a pattern and a function that changes the configuration or prints something. What it means for the network belongs in `mean()`.
- **A difference between manufacturers**: a field of the `Box`, never a question about the manufacturer in `net/`.
- **A job**: a `consoleJob` in `jobs/`, a unit in the manifest and a line in the building's `index.ts`. The devices start from lines that are typed into them, so a faulty configuration is written the way a colleague would have written it.

## Tests

`sim/*.test.ts` cover address arithmetic, longest-prefix match, NAT and port forwarding, firewall order and counters, conntrack, TCP sequence numbers and teardown, SYN retransmission timing, DNS chains and failures, TLS validation outcomes and HTTP status codes. Routing Mountain and Firewall Bastion have their own tests that the labs pass with the intended answer and that only the intended fix solves the challenge.

`live/live.test.ts` checks the shared core. The Rack Room has three test files of its own. `office/world.test.ts` checks the rules: who loses what when a cable goes, VLANs, loops, power. `jobs/jobs.test.ts` checks that no job solves itself, that each one is solved by its own steps even when they are repeated impatiently, and that other repairs count. `view/RackRoom.test.tsx` drags cables, uses the keyboard and works through the screens.

The Network Studio follows the same pattern. `engine/studio.test.ts` checks the rules of the engine, `model/model.test.ts` the edits, builders, templates and files, and `jobs/jobs.test.ts` that no job solves itself, that each one is solved by its own steps, and that other ways count. `view/Workbench.test.tsx` and `view/Rooms.test.tsx` use the screens.

The Console Hall is tested by typing. `os/os.test.ts` puts two manufacturers on one cable and checks what comes of it, and tries every line of the phrase book on its console, `jobs/jobs.test.ts` types the solution of every job and checks that no line is refused, that nothing breaks on the way and that a reload gives the same network, and `view/Room.test.tsx` uses the screens.

Every domain also runs `auditDomainContent` (`content.test.ts`). It loads every open building and checks the following:
- every unit listed in the manifest has content;
- lessons have the same structure in every language;
- every scenario trace is playable and deterministic;
- labs run from their defaults and have expected results;
- challenges have a failing symptom, non-empty diagnostics and hints, and at least one fix that solves them;
- every text has both translations.

`lessons.test.ts` adds further checks on the Networking lessons.
