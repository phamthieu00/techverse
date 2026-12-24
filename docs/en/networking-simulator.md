# Networking simulator

Networking Island is backed by a packet simulator in `domains/networking/src/sim`. It is plain TypeScript with no clock and no randomness: the same network and the same calls always produce the same trace. Every packet animation, every table in the inspector and every line of diagnostic output comes from it, not from hand-written scripts.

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

- IPv4 only; no IPv6, VLANs or dynamic routing protocols; one path per destination.
- No congestion control, window scaling, MSS enforcement, fragmentation or packet loss other than what the network's configuration causes.
- No ICMP redirects. When a router forwards a packet back out of the interface it arrived on, the packet simply continues to the next hop.
- No `output` chain; firewalls filter `input` and `forward` only.
- DNS timeouts are simplified: the resolver waits 1 s for a server and retries once with 2 s; `dig` uses its defaults (5 s, 3 tries).
- TLS does no real cryptography. Keys are names, and a signature "verifies" when the signer's key id equals the issuer's. What is faithful is the order of messages, what travels encrypted, record sizes, chain building, date and name checks, and which alert each failure produces. The simulated "now" is fixed.
- "The internet" is a single router, not a model of transit networks.

## Tests

`sim/*.test.ts` cover address arithmetic, longest-prefix match, NAT and port forwarding, firewall order and counters, conntrack, TCP sequence numbers and teardown, SYN retransmission timing, DNS chains and failures, TLS validation outcomes and HTTP status codes. Routing Mountain and Firewall Bastion have their own tests that the labs pass with the intended answer and that only the intended fix solves the challenge.

Every domain also runs `auditDomainContent` (`content.test.ts`). It loads every open building and checks the following:
- every unit listed in the manifest has content;
- lessons have the same structure in every language;
- every scenario trace is playable and deterministic;
- labs run from their defaults and have expected results;
- challenges have a failing symptom, non-empty diagnostics and hints, and at least one fix that solves them;
- every text has both translations.

`lessons.test.ts` adds further checks on the Networking lessons.
