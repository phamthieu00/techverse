import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A flood wins by emptying one pool' },
    {
      type: 'p',
      text: 'The first lesson here sorted floods into volumetric, protocol and application attacks. This one is about surviving them. The useful question is not "how big is it?" but "**which pool does it empty?**". Every request uses a little of several finite things: bits on a link, entries in a connection table, connection slots of a web server, CPU, database connections. A site goes down when the first of them is empty, whatever the other graphs say. An attack of 80 Gbit/s and one of 3 Mbit/s can have the same result, and need completely different answers.',
    },
    {
      type: 'stack',
      title: 'The pools, from the outside in, and who can protect them',
      layers: [
        { label: 'Link into the data centre', detail: 'Bits per second. Protected only upstream: CDN, scrubbing service, network provider', tone: 'warn' },
        { label: 'Connection tables', detail: 'SYN queue, conntrack, load balancer state. SYN cookies, no tracking, a proxy in front', tone: 'accent' },
        { label: 'Connection slots', detail: 'worker_connections, threads. Timeouts, limits per address, a proxy that buffers requests', tone: 'accent' },
        { label: 'Application CPU', detail: 'Requests per second times cost per request. Caching, rate limits, cheaper endpoints', tone: 'primary' },
        { label: 'Database and other backends', detail: 'The pool that does not scale out. Connection caps, queues, load shedding', tone: 'good' },
      ],
    },
    { type: 'heading', text: 'Volumetric: somebody else pays for the bytes' },
    {
      type: 'p',
      text: 'UDP has no handshake, so the sender of a packet can lie about its address. In a **reflection** attack, forged queries go to thousands of innocent servers, and their answers go to the victim. If the answer is larger than the query, the attack is also **amplified**. Published measurements give factors of 28 to 54 for open DNS resolvers, about 557 for the old NTP command `monlist`, and 10,000 to 51,000 for memcached exposed to the internet. The largest floods reported in 2025 passed 20 Tbit/s, mostly from hijacked home devices that no longer need amplification.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Do not become a reflector',
      text: 'You may be on the other side of this attack without knowing it. Check from outside that your DNS resolver answers only your own networks, that NTP, SNMP, SSDP, LDAP and memcached are not reachable from the internet, and that your routers drop outgoing packets with a source address that is not yours (BCP 38). A cloud bill with strange UDP egress is often the first sign.',
    },
    {
      type: 'p',
      text: 'No setting on your server helps against a full link, because the packet has already used the link when the server sees it. The answer is capacity in front of you. An **anycast** CDN announces one address from hundreds of places, so a flood is spread over all of them, each site handles a share, and an edge that serves only HTTP drops everything else at once. (How anycast routing works is taught in the Load Balancer Plaza on Networking Island.) A **scrubbing** service does the same for whole networks: during an attack it announces your prefix by BGP, filters, and returns clean traffic through a tunnel. It can be always on, or switched on when needed, which costs minutes at the worst moment.',
    },
    { type: 'heading', text: 'Protocol: the tables of the kernel' },
    {
      type: 'sequence',
      title: 'SYN cookies: remembering without memory',
      actors: ['client', 'kernel', 'application'],
      messages: [
        { from: 0, to: 1, label: 'SYN', note: 'the queue is full; nothing is stored' },
        { from: 1, to: 0, label: 'SYN-ACK, seq = cookie', note: 'hash of addresses, ports, time and a secret' },
        { from: 0, to: 1, label: 'ACK, ack = cookie + 1', note: 'only a client that got the SYN-ACK can send this' },
        { from: 1, to: 2, label: 'accept()', note: 'the connection exists from here on' },
      ],
    },
    {
      type: 'code',
      title: 'Is it a SYN flood? Three questions for a Linux host',
      code: [
        '$ ss -Htan state syn-recv | wc -l            # half-open connections right now',
        '1021',
        '$ nstat -az | grep -E "TCPReqQFullDoCookies|SyncookiesSent|ListenOverflows"',
        'TcpExtSyncookiesSent            4821930            0.0',
        'TcpExtTCPReqQFullDoCookies      4821931            0.0',
        'TcpExtListenOverflows           0                  0.0',
        '$ sysctl net.netfilter.nf_conntrack_count net.netfilter.nf_conntrack_max',
        'net.netfilter.nf_conntrack_count = 262144    # full: this is the real problem',
        'net.netfilter.nf_conntrack_max = 262144',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'SYN cookies are on by default in Linux (`net.ipv4.tcp_syncookies = 1`) and take over when the queue of a socket overflows. They protect the **listener**. A stateful firewall on the same host has a table of its own, and it records a connection for each SYN before TCP looks at it. At 50,000 SYN packets a second and 60 seconds per entry, that table would need three million places. When it is full, the kernel logs `nf_conntrack: table full, dropping packet` and drops **new** connections of customers while old ones carry on. Exempt the public web ports from tracking, or raise the limit with an eye on memory, or let something upstream finish the handshake. Cloud load balancers and small firewall appliances have such tables too; look up their limits before you need them.',
    },
    { type: 'heading', text: 'Slow requests: a small attack on a small pool' },
    {
      type: 'p',
      text: 'A client that sends one header line and then pauses costs the attacker nothing and the server a connection slot. The arithmetic is always the same: **held = arrivals per second x seconds held**. With nginx defaults, `client_header_timeout` is 60 seconds for the whole header, so 200 such connections a second hold 12,000 slots. At 10 seconds they hold 2,000. The body is a different trap: `client_body_timeout` limits only the pause **between two reads**, so a client that sends one byte every 59 seconds never hits it. A proxy that reads the complete request before it opens a connection to the application closes this door; that is what `proxy_request_buffering on`, the nginx default, does for the servers behind it.',
    },
    {
      type: 'code',
      title: 'nginx: make holding a connection expensive for the holder',
      code: [
        'client_header_timeout 10s;',
        'client_body_timeout   10s;          # between two reads, not in total',
        'keepalive_timeout     30s;',
        'reset_timedout_connection on;       # free the socket at once',
        '',
        'limit_conn_zone $binary_remote_addr zone=perip:10m;',
        'limit_conn perip 50;                # remember offices and mobile carriers',
        '',
        '# HTTP/2: one connection, many requests. "Rapid Reset" (CVE-2023-44487)',
        '# opened and cancelled streams without end. Keep the server patched.',
        'http2_max_concurrent_streams 128;',
      ].join('\n'),
    },
    { type: 'heading', text: 'Application floods: who is one client?' },
    {
      type: 'p',
      text: 'An HTTP flood consists of valid requests to the most expensive page you have, usually search, login or a filter that no cache has seen. It can only be told from customers by counting, so everything depends on what you count by. Each key has a blind spot.',
    },
    {
      type: 'table',
      head: ['Key', 'Good for', 'Blind spot'],
      rows: [
        ['Client address, all requests', 'Crude floods from few machines', 'Punishes an office or a mobile carrier behind one address; a botnet stays under it'],
        ['Client address and expensive path', 'Search and login floods', 'You must know your expensive paths; with IPv6 count per /64, not per address'],
        ['Session cookie or API key', 'Fair use among known clients', 'A bot that sends no cookie is new every time, so limit cookieless requests separately'],
        ['Account name', 'Password guessing', 'An attacker can lock a customer out; slow down instead of locking'],
        ['Fingerprint of the TLS client (JA4)', 'A botnet that uses one tool', 'Shared by everyone with the same browser; a signal, never a verdict'],
      ],
    },
    {
      type: 'p',
      text: 'What happens **over** the limit matters as much. If you refuse only the excess, each of 4,000 bots still gets its full allowance through, every minute: at 100 requests a minute that is more than 6,600 a second. If a client that goes over is **blocked** for ten minutes, the same limit lets about 650 a second through. And cached answers cost almost nothing: serving the search page from the edge for even ten seconds removes the repeated queries, though not random ones, so also reject parameters your application does not know.',
    },
    { type: 'heading', text: 'The origin must not be reachable around the edge' },
    {
      type: 'p',
      text: 'A CDN protects the name, not the server. If the address of the origin is known, the attacker simply connects to it. Addresses leak through old DNS records, a `direct.` or `staging.` name in the certificate logs, the headers of a mail sent by the server, or an error page. Changing the address is worth doing once, after the leaks are closed, but do not rely on the secret. In ascending order of strength: allow only the published ranges of the CDN, **in the network of your provider** and not on the host; add proof that it is **your** CDN configuration, with a client certificate (authenticated origin pulls) or a secret header, because every customer of that CDN uses the same ranges; or open no port at all and let a tunnel agent connect outwards.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Autoscaling is also an amplifier',
      text: 'Autoscaling answers a flood by buying more servers. The attacker pays cents and you pay by the hour: "denial of wallet". It can also cause the outage it was meant to prevent, because each new instance opens connections to a database that does not grow. Set the ceiling from the weakest backend (`max_connections` divided by the pool size, minus a reserve), set a billing alarm, and prefer to shed load with quick 503 or 429 answers over scaling without end. Functions and other pay-per-request services need a concurrency limit for the same reason.',
    },
    { type: 'heading', text: 'A runbook, written before the attack' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Name the pool.** Link: compare traffic at the provider with traffic at the host. Table: `nstat`, `nf_conntrack_count`. Slots: active connections. CPU and database: requests per second by path. Write down where each graph is.',
        '**Compare edge and origin.** If the origin receives much more than the edge forwards, somebody goes around the edge. That is a firewall rule, not a rate limit.',
        '**Slow the expensive path first.** Have prepared, tested rules that are switched off: stricter limit on search, challenge for clients without a cookie, static page for the sale.',
        '**Protect the core.** Shed what is optional (recommendations, exports) so that checkout keeps its database connections.',
        '**Call.** Contact and contract number of the CDN, the network provider and the bank of the shop, on paper too. The status page must live on another provider.',
        '**Afterwards** remove the emergency rules one by one, check how many customers they hit, and look for what else happened: floods are sometimes cover for a quieter intrusion.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Practise without breaking the law or the site',
      text: 'Test your own limits with a normal load generator against your own staging system. Real attack traffic crosses networks that belong to others: cloud providers publish rules for DDoS simulation and require an approved partner or a request in advance. A cheap exercise that finds most problems is a table-top: one person announces symptoms, the others say which graph they would open.',
    },
  ],
  check: [
    {
      question: 'An origin with a 1 Gbit/s port receives 6 Gbit/s. An engineer adds an nftables rule on the server that drops everything except the CDN. Why does the site stay down?',
      options: ['nftables cannot filter by source address', 'The packets have already crossed the full port when the rule sees them; the filter must sit upstream', 'The rule needs a restart of the server', 'SYN cookies have to be switched off first'],
      answer: 1,
      explanation: 'The scarce thing is the port. A filter behind it saves CPU but not bandwidth, so packets of the CDN are still lost in the crowd. The same rule in the network of the provider works.',
    },
    {
      question: 'During a SYN flood, SYN cookies are active, yet new customers cannot connect while existing connections work. What is the most likely cause?',
      options: ['The certificate has expired', 'The CDN blocks the customers', 'SYN cookies allow only one connection per client', 'The connection tracking table of the firewall on the host is full'],
      answer: 3,
      explanation: 'Cookies protect the queue of the listening socket. Connection tracking keeps an entry of its own for each SYN, and when that table is full the kernel drops packets of new connections and leaves tracked ones alone.',
    },
    {
      question: '4,000 bots each send 300 searches a minute from their own address. 300 customers of a mobile carrier share one address and send 600 requests a minute, 90 of them searches. Which limit fits?',
      options: ['100 requests a minute per address on /search, and a 10-minute block above it', '100 requests a minute per address on all paths', '600 requests a minute per address on all paths', '100 requests a minute per session cookie'],
      answer: 0,
      explanation: 'On the search path the carrier stays below 100 and each bot is far above it. Counting all paths catches the carrier or misses the bots, and bots without a cookie are new clients on every request.',
    },
    {
      question: 'Why should the autoscaling ceiling be derived from the database?',
      options: ['Because databases are billed per instance of the application', 'Because autoscaling does not work without a database', 'Because each instance opens connections, and beyond max_connections more instances turn a slow site into a dead one', 'Because the CDN needs to know the number of instances'],
      answer: 2,
      explanation: 'The application scales out, the database does not. A ceiling below the point where the connections run out keeps the damage to slow answers and also limits the bill.',
    },
  ],
};
