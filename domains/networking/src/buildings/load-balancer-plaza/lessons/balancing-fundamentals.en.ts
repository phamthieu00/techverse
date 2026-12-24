import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One address in front, many servers behind' },
    {
      type: 'p',
      text: 'A load balancer owns a **virtual IP** (VIP) that clients connect to, and a pool of backends it can send them to. Every design question comes back to two things: **what unit it balances**, a connection or a request, and **what it can see** when it decides. A layer 4 balancer sees addresses, ports and bytes; it picks a backend when a TCP connection (or a UDP flow) starts and sticks to it. A layer 7 balancer terminates the protocol, usually TLS and HTTP, reads each request and picks a backend per request. HAProxy does both (`mode tcp` and `mode http`), as does nginx (the `stream` and `http` modules); Linux IPVS and most cloud “network” balancers are layer 4 only.',
    },
    {
      type: 'table',
      head: ['', 'Layer 4', 'Layer 7'],
      rows: [
        ['Unit of balancing', 'A connection or flow', 'A request (an HTTP/2 or gRPC stream)'],
        ['What it sees', 'IPs, ports, TCP flags, byte counts', 'Method, path, headers, cookies, status codes'],
        ['TLS', 'Passed through untouched (it can still read SNI)', 'Terminated: it holds the certificate and key'],
        ['Routing on content', 'No', 'Yes: `/api` to one pool, `/static` to another'],
        ['Retries', 'Only a failed connect', 'Idempotent requests to another server'],
        ['Logs', 'One line per connection, at close', 'One line per request, with status and timings'],
        ['Cost', 'Cheap: copies bytes or rewrites packets', 'CPU for TLS and parsing, more memory per connection'],
      ],
    },
    { type: 'heading', text: 'The algorithms' },
    {
      type: 'terms',
      items: [
        { term: 'Round robin', definition: 'Each new connection or request goes to the next server in turn. The default in both HAProxy and nginx. Fine when requests cost about the same.' },
        { term: 'Weighted round robin', definition: '`weight 3` gets three turns for every one of `weight 1`. Used when servers differ in size, or to send 5% to a canary.' },
        { term: 'Least connections', definition: '`leastconn` / `least_conn`: the server with the fewest active connections (relative to weight). Better when request durations vary widely, as with long polls, uploads or WebSockets.' },
        { term: 'Power of two choices', definition: 'Pick two servers at random and use the less loaded one (HAProxy `balance random(2)`, nginx `random two least_conn`). Nearly as good as least connections, with no global view and no herd behaviour when many balancers share a pool.' },
        { term: 'Hash', definition: 'A function of the source address, the URI or a header picks the server (`balance source`, `hash $request_uri`). The same key always lands on the same server, which is what a cache tier wants.' },
        { term: 'Consistent hash', definition: 'Servers and keys are hashed onto the same ring and a key belongs to the next server clockwise (`hash-type consistent`, `hash … consistent`). Adding or removing a server moves only the keys on its arcs.' },
      ],
    },
    {
      type: 'p',
      text: 'The difference between the two hashes is how many keys move when the pool changes. With `hash mod N`, going from 4 to 5 servers keeps a key in place only if `h mod 4 = h mod 5`, which holds for 4 of every 20 values of `h mod 20`: **80% of keys move**, and a cache tier loses most of its hits at the worst moment. On a ring only the keys the new server takes over move: about **1/5 = 20%**. A ring with one point per server is very uneven, though, so each server is placed many times: nginx’s ketama-compatible `consistent` uses **160 points per unit of weight**. With N servers and P points each, the share of the busiest server is roughly `1/N × (1 + c/√P)`, so going from 10 to 160 points shrinks the imbalance about fourfold.',
    },
    {
      type: 'code',
      title: 'The same pool in nginx and HAProxy',
      code: [
        '# nginx',
        'upstream img_cache {',
        '    hash $request_uri consistent;',
        '    server 10.30.0.11:80 weight=1 max_fails=3 fail_timeout=10s;',
        '    server 10.30.0.12:80;',
        '    server 10.30.0.13:80;',
        '}',
        '',
        '# HAProxy',
        'backend be_img',
        '    balance uri',
        '    hash-type consistent',
        '    server cache1 10.30.0.11:80 check',
        '    server cache2 10.30.0.12:80 check',
        '    server cache3 10.30.0.13:80 check',
      ].join('\n'),
    },
    { type: 'heading', text: 'Long-lived connections defeat per-connection balancing' },
    {
      type: 'p',
      text: 'HTTP/1.1 keep-alive, HTTP/2 and gRPC all reuse one connection for many requests. HTTP/2 goes furthest: a browser opens **one** connection per origin and multiplexes every request on it as a stream, and a gRPC channel keeps its connection for hours. Behind a layer 4 balancer, every request on that connection reaches the server that was chosen when it opened. Two consequences follow. Load follows connections, not requests, so a few busy clients make a few hot servers. And servers added later receive **nothing** until clients reconnect, while their health checks pass and dashboards show them UP. The fixes: balance at layer 7 (HAProxy `mode http` with `proto h2` to the servers, Envoy, nginx `grpc_pass`), make servers close connections periodically (gRPC `MaxConnectionAge`, so the balancer gets a new choice), or balance in the client against every server address.',
    },
    {
      type: 'sequence',
      title: 'One HTTP/2 connection through an L4 balancer',
      actors: ['Client', 'L4 balancer', 'app1', 'app2'],
      messages: [
        { from: 0, to: 1, label: 'SYN', note: 'the only decision: app1' },
        { from: 1, to: 2, label: 'SYN' },
        { from: 0, to: 1, label: 'streams 1, 3, 5 (encrypted)' },
        { from: 1, to: 2, label: 'streams 1, 3, 5', note: 'all three on app1' },
        { from: 2, to: 0, label: 'responses' },
      ],
    },
    { type: 'heading', text: 'Health checks: active and passive' },
    {
      type: 'p',
      text: 'An **active** check is a probe the balancer sends on its own schedule: a TCP connect, or a request like `GET /healthz` that must return 200. HAProxy’s `inter 2s fall 3 rise 2` checks every 2 s, marks a server DOWN after 3 failures in a row and UP after 2 successes, so a server that dies is removed **4 to 6 s** later, plus `timeout check` if it hangs instead of answering. Until then it keeps getting its share of traffic. A **passive** check watches real traffic instead: nginx open source has only this kind (`max_fails=1 fail_timeout=10s` by default: one failed attempt takes the server out for 10 s; active `health_check` is NGINX Plus), and HAProxy adds it with `observe layer7`. **Outlier ejection** is the passive idea with limits: Envoy ejects a host after 5 consecutive 5xx by default, for 30 s times the number of ejections, and never ejects more than 10% of the pool at once.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Deep health checks fail together',
      text: 'If `/healthz` also checks the database, a database blip makes **every** server fail its check at the same moment, the balancer has nowhere to send traffic, and a partial outage becomes a total one. Keep the balancer’s check about the process itself (can it serve a request?), report dependencies separately, and cap ejection: Envoy’s `max_ejection_percent`, or a panic threshold below which the balancer ignores health and uses every server.',
    },
    { type: 'heading', text: 'Session affinity and its cost' },
    {
      type: 'p',
      text: 'Affinity (“sticky sessions”) sends a client back to the same server: by a cookie the balancer inserts (`cookie SERVERID insert indirect nocache` with `cookie app1` on each server line), by an application cookie, or by source address (`balance source`, `stick on src`). It hides server-side state, an in-memory session or a local cache, but it costs you three things. **Uneven load**: one heavy customer, or thousands of users behind one corporate or carrier NAT sharing a source IP, pin a server. **Lost state** when that server dies anyway, because the session existed only there. **Slow drains**: a draining server still accepts clients pinned to it, so it takes as long as the longest session to empty. The usual answer is to move the state out (a shared session store, signed tokens) and keep affinity only where it pays for itself, like a cache.',
    },
    { type: 'heading', text: 'Draining before you take a server out' },
    {
      type: 'p',
      text: 'Stopping a server abruptly resets every request in flight. **Draining** stops new work and lets the old work finish: `set server be_app/app1 state drain` on HAProxy’s admin socket, then wait until `scur` reaches 0 or a deadline passes, then `state maint` and deploy. Idle keep-alive connections do not end on their own, so the server must ask clients to leave: `Connection: close` on the next HTTP/1.1 response, `GOAWAY` on HTTP/2. In orchestrators the same sequence is a deregistration delay plus a `preStop` pause long enough for every balancer to notice the server is leaving.',
    },
    { type: 'heading', text: 'How the packets get back: proxy, NAT and DSR' },
    {
      type: 'table',
      head: ['Mode', 'What the balancer does', 'Return path', 'Server sees client IP', 'Trade-off'],
      rows: [
        ['Full proxy (HAProxy, nginx, Envoy)', 'Accepts the connection and opens its own to the server', 'Through the balancer', 'No: use `X-Forwarded-For` or the PROXY protocol', 'Works at L4 and L7; every byte crosses the balancer'],
        ['NAT (IPVS `-m`)', 'Rewrites the destination to the server, keeps the client source', 'Must route back through the balancer', 'Yes', 'The balancer must be the servers’ gateway'],
        ['Direct server return (IPVS `-g`)', 'Rewrites only the destination MAC; the IP stays the VIP', 'Server answers the client directly', 'Yes', 'Huge egress capacity, but L4 only, same L2 segment, VIP on each server’s loopback with `arp_ignore=1` and `arp_announce=2`'],
        ['Tunnel (IPVS `-i`)', 'Wraps the packet in IP-in-IP to the server', 'Server answers directly', 'Yes', 'Like DSR across subnets; mind the MTU'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'What this building simplifies',
      text: 'The lab treats every URL as equally popular and hashes with FNV-1a instead of nginx’s CRC32; real traffic is skewed, so a few hot keys can overload one node whatever the ring looks like, which is what bounded-load consistent hashing addresses. The challenge samples the system at three moments and treats overload as a fixed excess of failing calls. The scenarios show HAProxy only; nginx and Envoy make the same decisions with different directives. Cloud balancers wrap all of this in their own products; the Cloud island’s Load Balancer Spire covers those details.',
    },
  ],
  check: [
    {
      question: 'An nginx `upstream` in front of 4 cache nodes uses `hash $request_uri;` without `consistent`. You add a fifth node. Roughly what share of URLs now map to a different node?',
      options: ['About 20%', 'About 25%', 'About 80%', 'None: nginx rehashes only the new node’s keys'],
      answer: 2,
      explanation: 'With modulo hashing a key stays only if `h mod 4 = h mod 5`, true for 4 of 20 residues, so about 80% move and the tier loses most of its cache hits at once. With `consistent` only the keys the new node takes over move, about 1/5 = 20%.',
    },
    {
      question: 'gRPC clients call a service through an L4 balancer. After a scale-out from 3 to 6 servers, the new servers pass their health checks but receive almost no calls. Why?',
      options: [
        'The new servers’ health checks are too lenient',
        'Each client sends every call on one long-lived HTTP/2 connection, and an L4 balancer chooses a server only when a connection opens',
        'Round robin cannot handle more than three servers',
        'gRPC does not work through load balancers',
      ],
      answer: 1,
      explanation: 'The existing connections were opened when only three servers existed and they never close, so all calls keep going there. Balance per request at layer 7, make servers close connections periodically (`MaxConnectionAge`), or balance in the client against every server address.',
    },
    {
      question: 'HAProxy checks a server with `inter 2s fall 3 rise 2`. The server starts returning 503 to everything. How long does it keep receiving user traffic?',
      options: ['Not at all: the first 503 removes it', 'About 2 s', 'Roughly 4 to 6 s, until three consecutive checks have failed', 'Until someone removes it by hand'],
      answer: 2,
      explanation: 'An active check needs `fall` consecutive failures `inter` apart, and the failure can start anywhere between two checks: 4 to 6 s here. Until then the server gets its usual share of requests. Passive checks (`observe layer7`, nginx `max_fails`) react to real failures sooner.',
    },
    {
      question: 'Which statement about direct server return (DSR) is true?',
      options: [
        'The balancer terminates TLS and answers the client itself',
        'Replies go from the server straight to the client, so the balancer never sees them and cannot work at layer 7',
        'The server sees the balancer’s address as the source',
        'It works across any routed network without changes on the servers',
      ],
      answer: 1,
      explanation: 'In DSR the balancer rewrites only the destination MAC; each server owns the VIP on its loopback (with ARP suppressed) and answers from it directly. That saves the balancer all return traffic, which is usually most of the bytes, but it never sees a response, so it can only balance connections, and the servers must be on the same L2 segment (or reached through a tunnel).',
    },
  ],
};
