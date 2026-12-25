# Networking simulator

Ten of the twelve buildings on Networking Island are backed by a packet simulator in `domains/networking/src/sim`. Subjects it does not cover, such as BGP or IPv6, run on small models in their own buildings. The Rack Room has a model of its own as well: see [the office simulator](#the-office-simulator).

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

- IPv4 only; no IPv6, no VLANs (the office simulator has them) and no dynamic routing protocols; one path per destination.
- No congestion control, window scaling, MSS enforcement, fragmentation or packet loss other than what the network's configuration causes.
- No ICMP redirects. When a router forwards a packet back out of the interface it arrived on, the packet simply continues to the next hop.
- No `output` chain; firewalls filter `input` and `forward` only.
- DNS timeouts are simplified: the resolver waits 1 s for a server and retries once with 2 s; `dig` uses its defaults (5 s, 3 tries).
- TLS does no real cryptography. Keys are names, and a signature "verifies" when the signer's key id equals the issuer's. What is faithful is the order of messages, what travels encrypted, record sizes, chain building, date and name checks, and which alert each failure produces. The simulated "now" is fixed.
- "The internet" is a single router, not a model of transit networks.

## The office simulator

The Rack Room (`src/buildings/rack-room`) asks what happens to a whole office when somebody moves a cable. That needs many machines talking at once and a network that changes at any moment, so there is no trace. `office/world.ts` is a world that runs forward: `advance(ms)` moves its clock, and nothing else does. It uses no random numbers and never reads the real time, so the same actions at the same moments give the same result.

| Module | What it models |
|---|---|
| `office/hardware.ts` | The devices: ports, copper and fibre, watts, start-up time, MAC address, and the wires in the wall between the sockets and the patch panel |
| `office/setup.ts` | Everything a person can change, as plain data: cables, power plugs, the breaker, the VLAN of each switch port, Spanning Tree per switch, and address settings |
| `office/world.ts` | Electricity (mains, battery, Power over Ethernet with a budget), links that come up and go down, switches with a MAC table per VLAN, access ports and tagged trunks, flooding, Spanning Tree and broadcast storms |
| `office/endpoints.ts` | Hosts: DHCP in four messages, a 169.254 address when nobody answers, a check for duplicate addresses, ARP, the choice between neighbour and gateway, DNS. The router: one address per VLAN, address pools, who may talk to whom, NAT. The provider, with every website |

Each person needs something, such as a website, the printer or a phone call. The host tries it again and again with real frames through this model. When no answer comes back it says what it knows itself: no link, no address, a silent gateway, no DNS. Faces, bubbles, lights and dots show that state; none of it is scripted.

`jobs/` holds the experiments, labs and challenges. An objective is a question about the state of the office. In a lab with steps, a step once done stays done; otherwise everything has to be true at the same moment.

It simplifies more than the packet simulator does:

- The order of events is real, the speed is not. A frame takes 170 to 300 ms per cable instead of microseconds, and the battery drains 30 times faster than a real one.
- Spanning Tree arrives at its result in one go instead of exchanging messages, and the root is always the core switch, or the first access switch when the core is off.
- A question is one packet and its answer. There is no TCP handshake, no TLS and no retransmission; the application simply asks again.
- Trunks drop frames without a tag: there is no native VLAN. MAC table entries do not age, but they go when a port loses its link or the tree changes. DHCP leases never run out.
- The switches together carry at most 150 frames at once and drop the rest. Only a loop gets there, and this is what a storm looks like here.
- IPv4 only, with a /24 for each VLAN. Wi-Fi is always joined and has no password.

## Tests

`sim/*.test.ts` cover address arithmetic, longest-prefix match, NAT and port forwarding, firewall order and counters, conntrack, TCP sequence numbers and teardown, SYN retransmission timing, DNS chains and failures, TLS validation outcomes and HTTP status codes. Routing Mountain and Firewall Bastion have their own tests that the labs pass with the intended answer and that only the intended fix solves the challenge.

The Rack Room has three test files of its own. `office/world.test.ts` checks the rules: who loses what when a cable goes, VLANs, loops, power. `jobs/jobs.test.ts` checks that no job solves itself, that each one is solved by its own steps even when they are repeated impatiently, and that other repairs count. `view/RackRoom.test.tsx` drags cables, uses the keyboard and works through the screens.

Every domain also runs `auditDomainContent` (`content.test.ts`). It loads every open building and checks the following:
- every unit listed in the manifest has content;
- lessons have the same structure in every language;
- every scenario trace is playable and deterministic;
- labs run from their defaults and have expected results;
- challenges have a failing symptom, non-empty diagnostics and hints, and at least one fix that solves them;
- every text has both translations.

`lessons.test.ts` adds further checks on the Networking lessons.
