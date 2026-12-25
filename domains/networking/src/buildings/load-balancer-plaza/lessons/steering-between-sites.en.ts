import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The balancer in front of the balancers' },
    {
      type: 'p',
      text: 'The first lesson in this building chose a server inside one site. With sites in Singapore, Frankfurt and Virginia, there is a decision before that one: **which site** gets this user? No machine can stand in front of all three and forward, because that machine would be a detour for everybody and a single point of failure. The decision has to be made by something the client uses anyway. There are two candidates: **DNS**, which can give different users different addresses, and **routing**, which can lead different users with the same address to different places.',
    },
    {
      type: 'table',
      head: ['', 'DNS steering', 'Anycast'],
      rows: [
        ['Who decides', 'Your authoritative server, per query', 'The routers of the providers, per packet'],
        ['Addresses', 'One per site', 'One for all sites'],
        ['What it knows', 'The resolver’s address, sometimes the client’s network, health and load of your sites', 'BGP attributes. Not latency, not load, not health'],
        ['Time to move users', 'Detection plus TTL, plus clients that ignore the TTL', 'Detection plus BGP convergence, usually seconds up to a few minutes'],
        ['Open connections', 'Stay where they are', 'Reset when the route changes'],
        ['Fine control', 'Percentages, countries, single networks', 'Coarse: announce, withdraw, prepend, communities'],
        ['What you need', 'A DNS provider with these policies', 'Your own prefix (at least an IPv4 /24 or an IPv6 /48), BGP in every site'],
      ],
    },
    { type: 'heading', text: 'Anycast: the same address in many places' },
    {
      type: 'p',
      text: 'Anycast needs no special protocol. Every site announces the same prefix with BGP, and every router on the internet picks the best route it sees, exactly as the lesson on OSPF and BGP in the Routing Mountain describes: local preference first, then AS path length, then the later tie-breakers. The set of networks that end up at one site is its **catchment**. You do not draw catchments, you discover them, and they do not follow the map. A provider in São Paulo with a short AS path to Frankfurt sends its users across the Atlantic although Virginia is closer. BGP counts networks, not milliseconds.',
    },
    {
      type: 'p',
      text: 'Root name servers, public resolvers and large CDNs work this way. For DNS over UDP it is a perfect fit: one packet out, one packet back, and nothing to remember in between. You can tune a catchment a little by prepending, by communities or by buying transit from the same large provider in every site, so that the choice is made inside one network that prefers its nearest exit. Then measure from real users. A catchment can change on any day, because of a contract between two companies you have never heard of.',
    },
    { type: 'heading', text: 'What a route change does to TCP' },
    {
      type: 'sequence',
      title: 'An upload meets a route change',
      actors: ['Client', 'Routers', 'Singapore', 'Frankfurt'],
      messages: [
        { from: 0, to: 1, label: 'SYN to 203.0.113.10' },
        { from: 1, to: 2, label: 'SYN', note: 'connection state is created here' },
        { from: 0, to: 1, label: 'data, seq 48,213,001', note: 'best route is now Frankfurt' },
        { from: 1, to: 3, label: 'data, seq 48,213,001', note: 'no such connection' },
        { from: 3, to: 0, label: 'RST' },
      ],
    },
    {
      type: 'p',
      text: 'A TCP connection is state in the memory of one server, but routers choose per packet and know nothing about connections. When the best route moves, the next segment arrives at a site that never saw the handshake, and that site answers with `RST`. For a web page this hardly matters: requests are short, route changes are rare, and browsers retry. For a 40-minute upload, a WebSocket or a database connection it does matter. Common arrangements are: anycast only for DNS and for short requests; an anycast front door that hands long transfers to an address of **one site**; and applications that can resume. QUIC has connection IDs, but they help only if the new site can recognise the ID and forward the packet to the old one.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'The same problem inside a site',
      text: 'Behind one anycast address there are usually several load balancers, and the router spreads flows over them with **ECMP** (equal-cost multipath), a hash over addresses and ports. If one balancer is added or removed, a plain hash moves many flows to a balancer that does not know them. That is why such balancers pick the server with a consistent hash, as in the Cache tier lab: whichever balancer gets the packet, it computes the same server.',
    },
    { type: 'heading', text: 'DNS steering: the server sees the resolver, not the user' },
    {
      type: 'p',
      text: '**GeoDNS** maps the source address of a query to a country or region and answers with the site you listed for it. **Latency-based** DNS uses measured round-trip times between networks and sites instead, which handles the many cases where the nearest place on the map is not the fastest. Both share one weakness: the query comes from the **recursive resolver**. Usually it stands near its users, so the guess is good. With a central company resolver, or a public one that answers from another continent, the guess is wrong for all of its users at once.',
    },
    {
      type: 'p',
      text: '**EDNS Client Subnet** (ECS, RFC 7871) is the repair. The resolver adds a shortened client address to the query; the RFC suggests at most 24 bits for IPv4 and 56 for IPv6. The authoritative server answers for that network and says with the **scope** how far the answer may be reused. A resolver must then cache one answer per network, so its hit ratio falls and your server gets more queries. It also shows part of the user’s address to every authoritative server that uses it. For that reason not everybody sends it: Google Public DNS does, for servers that support it, while Cloudflare’s 1.1.1.1 does not. Those users are steered by the location of the resolver’s node, whatever you configure.',
    },
    {
      type: 'code',
      title: 'Testing the policy without travelling: ask as if from another network',
      code: [
        '$ dig +noall +answer +comments +subnet=198.51.100.0/24 shop.example A @ns1.shop.example',
        ';; OPT PSEUDOSECTION:',
        '; EDNS: version: 0, flags:; udp: 1232',
        '; CLIENT-SUBNET: 198.51.100.0/24/24        <- the last number is the scope',
        ';; ANSWER SECTION:',
        'shop.example.   60   IN   A   192.0.2.10    <- Singapore',
        '',
        '$ dig +noall +answer +comments +subnet=203.0.113.0/24 shop.example A @ns1.shop.example',
        '; CLIENT-SUBNET: 203.0.113.0/24/24',
        'shop.example.   60   IN   A   192.0.2.20    <- Frankfurt',
      ].join('\n'),
    },
    { type: 'heading', text: 'Failover with DNS: add up the times' },
    {
      type: 'p',
      text: 'Health checks probe every site from outside, and a site that fails is left out of the answers. The interruption is a sum: **interval × failures in a row**, plus the **TTL**. With 10 s, 3 failures and a TTL of 60 s, most users are back after at most 90 s. With the popular TTL of 3,600 s it is an hour, however fast the detection was. Do not go to the other extreme either. A TTL of 5 s multiplies the queries you pay for, makes users wait for lookups again and again, and turns a short outage of your DNS provider into yours. 30 to 120 s suits most sites. Remember that a lowered TTL works only after the **old** TTL has run out, so lower it the day before a migration.',
    },
    {
      type: 'table',
      head: ['Who does not follow your TTL', 'What happens', 'What helps'],
      rows: [
        ['Resolvers with a minimum TTL (`cache-min-ttl` in Unbound)', 'Short TTLs are raised, often to minutes', 'Nothing on your side; plan for a tail'],
        ['Resolvers that serve stale answers (RFC 8767)', 'If your authoritative servers do not answer, an expired record is used for longer', 'Keep DNS independent of the site that can fail'],
        ['Open connections and connection pools', 'No lookup happens while the connection lives', 'A maximum age for connections, client-side timeouts'],
        ['Services that resolve once at start; a JVM with `networkaddress.cache.ttl=-1`', 'The old address stays until a restart', 'Fix the client. A dead site that comes back is the only other cure'],
        ['Addresses in configuration files and firewall rules', 'DNS is never asked', 'Hand out names, and tell partners about changes'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Health checks can cause the outage',
      text: 'With one failure as the limit, a few lost packets take a healthy site out, its users pile onto the others, and those become slow and fail their checks too. Require several failures in a row, probe from several places, and decide what happens when **all** sites look dead: answering with all of them (**fail open**) is nearly always better than answering with none, because the fault is probably in the monitoring. Check a page that uses the real path of a request, but leave out dependencies that all sites share.',
    },
    { type: 'heading', text: 'Anycast failover: withdraw when the service is dead' },
    {
      type: 'p',
      text: 'Anycast fails over when a route disappears. If a whole site loses power, its BGP sessions end and the route goes with them. The more common failure is smaller: the machines are up, the routing daemon is up, and the application behind them is broken. Then the site keeps attracting its catchment and answers it with errors. So the announcement must depend on the **service**: a local health check that sends a real request, and withdraws the prefix after several failures. Announce it again only after a stable period. Routes that come and go quickly reset connections each time, and some networks punish flapping prefixes by ignoring them for a while (route flap dampening).',
    },
    { type: 'heading', text: 'Draining a site on purpose' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Check the space.** Can the other sites carry the load at today’s peak, with one more failure? If not, wait or add capacity first.',
        '**Send new users elsewhere.** Remove the site from the DNS answers, or move its weight down in steps: 50%, 10%, 0. The first step shows whether the other sites can take it.',
        '**Keep serving.** For the TTL, and longer for the tail, new connections still arrive. Watch the request rate of the site, not the clock.',
        '**Ask open connections to leave**: `Connection: close`, `GOAWAY`, a reconnect message on WebSockets. A client that reconnects looks the name up again.',
        '**Shut down when the rest is acceptable.** It never reaches zero. Look at who is left and decide.',
        '**Come back slowly.** Caches are cold. Raise the weight in steps as well.',
      ],
    },
    {
      type: 'p',
      text: 'With pure anycast, steps 2 and 3 fall together. When you withdraw the route, new and open connections move at the same moment, and the open ones break. A steadier design combines both tools: DNS gives out an address **per site**, and all sites announce all of these prefixes, each its own with the best route and the others with a prepended path as a backup. Prepending is only a hint, so check that each site really receives its own prefix. Then DNS drains gently, and routing still catches the case where a site disappears without warning.',
    },
    { type: 'heading', text: 'Active-active or active-passive, and the capacity for it' },
    {
      type: 'p',
      text: 'In **active-passive** one site works and one waits. It is simple, above all for data: there is one place to write. But everybody far away is slow, and the passive site is a promise that nobody tests. Its certificates expire, its database schema falls behind, its quotas were never raised. If you run it, send it a small share of real traffic and switch over on purpose a few times a year. In **active-active** all sites work all the time, so you know that they work, and users get a near one. The price is data that is written in several places; the replication lessons on the Backend and Data islands cover that part.',
    },
    {
      type: 'code',
      title: 'How full may a site be on a normal day? (evenly spread, 85% as the ceiling after a failure)',
      code: [
        'N sites, one fails: the others get N / (N - 1) times their load',
        'highest normal use = 85% x (N - 1) / N',
        '',
        'N = 2   ->  42%     you pay for more than twice what you use',
        'N = 3   ->  57%',
        'N = 4   ->  64%',
        '',
        '# Real traffic is not spread evenly. All users of a lost site go to the NEXT BEST site,',
        '# not one third to each. Compute it per site, as the lab does.',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'What this building simplifies',
      text: 'Five regions stand for thousands of networks, and the round-trip times are round numbers that are plausible, not measured. BGP is reduced to three steps of its list. The lab measures the worst case for a client; on average the TTL is half over when a site fails. Managed products for all this (Route 53, Global Accelerator, CloudFront) are the subject of the Load Balancer Spire on the Cloud island.',
    },
  ],
  check: [
    {
      question: 'A site behind an anycast address loses all its application servers. The load balancer and its routing daemon stay up. What do the users in its catchment see?',
      options: [
        'Nothing: anycast moves them to the next site automatically',
        'Errors from that site, because its route is still announced and still the best one',
        'Errors until the TTL of the DNS record has expired',
        'A timeout, because routers stop forwarding to a site without servers',
      ],
      answer: 1,
      explanation: 'Routing reacts to routes, and the route is still there. The announcement has to depend on a check of the service itself. DNS plays no part: every site has the same address.',
    },
    {
      question: 'Users of a company in Sydney are always sent to Virginia by your latency-based DNS. The company runs one central resolver in New York. What is the reason?',
      options: ['BGP prefers the shorter AS path to Virginia', 'The TTL is too long for Australia', 'The company blocks the address of the Singapore site', 'The authoritative server sees the address of the resolver and optimises for New York'],
      answer: 3,
      explanation: 'DNS steering knows the user only through the resolver. ECS would help if that resolver sent it. Otherwise the company needs a resolver in the region.',
    },
    {
      question: 'Health checks run every 30 s and need 3 failures. The TTL is 3,600 s, and a failover took about an hour. What shortens it most?',
      options: ['A TTL of 60 s, set well before the next failure', 'Checks every 10 s', 'One failure instead of three', 'A third site'],
      answer: 0,
      explanation: 'Detection takes 90 s of the hour, the rest is the TTL. A TTL that is lowered during the incident does not help those who have already cached the old record. One failure as the limit would mainly produce false alarms.',
    },
    {
      question: 'Two sites share the load evenly and each runs at 60% on a normal day. What happens when one fails?',
      options: ['The other goes to 80%, which is fine', 'Nothing, because active-active has no failover', 'The other would need 120% of its capacity, so it fails as well', 'DNS splits the load until both are at 60% again'],
      answer: 2,
      explanation: 'With two sites, the survivor gets everything: twice its load. To stay under 85% after a failure, each may use at most about 42% on a normal day.',
    },
  ],
};
