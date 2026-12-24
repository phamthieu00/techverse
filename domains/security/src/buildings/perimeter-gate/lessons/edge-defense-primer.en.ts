import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The edge is the first layer, not the only one' },
    {
      type: 'p',
      text: 'Everything a request crosses before it reaches your code is the **perimeter**: the CDN, the load balancer, the firewall rules on the origin, a web application firewall, an API gateway. Each one can turn away traffic that is obviously bad, cheaply and early. None of them can tell whether a well-formed request from a logged-in user should be allowed; only the application knows that. **Defence in depth** means stacking layers so that each one catches some of what the others miss, and assuming any single one will fail. Packet filtering and stateful firewalls are covered in the Firewall Bastion on the Networking island; this building is about the HTTP edge.',
    },
    {
      type: 'stack',
      title: 'Layers a request crosses, from the outside in',
      layers: [
        { label: 'CDN or DDoS scrubbing', detail: 'Huge anycast capacity absorbs floods; only complete TLS and HTTP get through', tone: 'muted' },
        { label: 'Origin firewall', detail: 'Port 443 accepts only the CDN\'s published address ranges, so nobody goes around it', tone: 'muted' },
        { label: 'WAF', detail: 'Scores each request against known attack patterns and blocks above a threshold', tone: 'accent' },
        { label: 'Rate limiter', detail: 'A budget of requests per client, per route; the rest get 429', tone: 'accent' },
        { label: 'Application', detail: 'Authentication, authorization, input validation, parameterised queries, output encoding', tone: 'primary' },
        { label: 'Data', detail: 'A database user that can touch only its own tables', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'DDoS', definition: 'A distributed denial of service: many machines, often a botnet or abused amplifiers, send more than the target can absorb, whether that is bandwidth, packets, connections or expensive requests.' },
        { term: 'WAF', definition: 'A web application firewall inspects HTTP requests (paths, headers, arguments, bodies) for patterns of known attacks such as SQL injection and XSS. The OWASP **Core Rule Set** (CRS), run by ModSecurity or Coraza, is the most widely used open rule set.' },
        { term: 'Anomaly scoring', definition: 'CRS rules do not block on their own. Each match adds to a score (5 for a CRITICAL rule), and rule `949110` blocks the request when the total reaches `tx.inbound_anomaly_score_threshold`, which defaults to `5`.' },
        { term: 'Token bucket', definition: 'A rate limit with a burst. Each client has a bucket of up to **burst** tokens that refills at a steady **rate**; a request takes one token, and a request that finds none gets `429 Too Many Requests`.' },
        { term: 'X-Forwarded-For', definition: 'A header in which each proxy appends the address it received the connection from. The entries to its left were written by whoever came before, including the client itself.' },
        { term: 'Zero trust', definition: 'An architecture that grants nothing for being "inside" the network: every request is authenticated, authorized and encrypted on its own merits, wherever it comes from.' },
      ],
    },
    { type: 'heading', text: 'Three kinds of flood' },
    {
      type: 'table',
      head: ['', 'Volumetric', 'Protocol', 'Application (layer 7)'],
      rows: [
        ['Example', 'UDP reflection from open DNS, NTP or memcached servers', 'SYN flood, fragmented packets', 'HTTP floods of search or login, slowloris'],
        ['Measured in', 'Bits per second', 'Packets per second', 'Requests per second'],
        ['Exhausts', 'The link into the data centre', 'Connection tables in firewalls, load balancers and kernels', 'CPU, database and bcrypt time in the application'],
        ['Stopped by', 'Upstream capacity: a CDN or scrubbing service, never the origin', 'SYN cookies (`net.ipv4.tcp_syncookies = 1`), a proxy that completes the handshake first', 'Caching, per-client rate limits, WAF rate rules, challenges for suspect clients'],
      ],
    },
    {
      type: 'p',
      text: 'The order matters. A 400 Gbit/s reflection attack fills a 10 Gbit/s link long before a single packet reaches nginx, so nothing configured on the origin can help: the traffic has to be absorbed upstream, which is why the origin should accept connections only from the CDN. A login flood, by contrast, is a few hundred well-formed requests a second, cheap to send and expensive to answer, and only something that understands HTTP can tell it apart from real users.',
    },
    { type: 'heading', text: 'A WAF matches patterns, and patterns have false positives' },
    {
      type: 'p',
      text: 'CRS scores every argument of every request. A CRITICAL match adds 5, an ERROR 4, a WARNING 3 and a NOTICE 2. At the default paranoia level 1, one CRITICAL match is enough to block, with a log entry such as `Inbound Anomaly Score Exceeded (Total Score: 10)`. Higher paranoia levels (2 to 4) enable stricter rules that catch more and misfire more. The weakness is built in: the WAF sees bytes, not intent. A support ticket that quotes `<button onclick="...">` looks exactly like an XSS payload, and a surname such as O\'Brien next to the word "or" can look like SQL injection.',
    },
    {
      type: 'code',
      title: 'REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf: a narrow exclusion',
      code: [
        '# The ticket body is meant to hold pasted HTML. Skip the two XSS rules',
        '# for that one argument on that one path, and nothing else.',
        'SecRule REQUEST_URI "@beginsWith /api/tickets" \\',
        '    "id:1000,phase:1,pass,nolog,\\',
        '    ctl:ruleRemoveTargetById=941100;ARGS:body,\\',
        '    ctl:ruleRemoveTargetById=941160;ARGS:body"',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Tune with exclusions, never with the threshold',
      text: 'Roll a WAF out in `SecRuleEngine DetectionOnly` first, read what it would have blocked, and write an exclusion for each false positive that names the rule, the path and the argument. Raising the threshold or removing a rule everywhere switches protection off for every route to fix one. And a WAF is never the fix for the bug itself: it catches the known shapes of an attack, attackers rewrite payloads until one gets through, so queries must still be parameterised and output still encoded. (The simulations in this building use short regular expressions in place of the real CRS rules, which use libinjection and far larger patterns; the rule IDs, messages, scores and threshold are the real ones.)',
    },
    { type: 'heading', text: 'Rate limiting with a token bucket' },
    {
      type: 'p',
      text: 'A bucket with burst 10 and rate 6 per minute lets a client send ten requests at once, then one every ten seconds. The burst absorbs normal unevenness, such as a user mistyping a password twice; the rate is what an abuser gets in the long run. Rejected requests should get `429 Too Many Requests` (RFC 6585) with a `Retry-After` header, so well-behaved clients know when to come back. Limit expensive and sensitive routes (login, password reset, search, sign-up) much more tightly than cheap reads.',
    },
    {
      type: 'code',
      title: 'nginx: a login limit per real client address',
      code: [
        'set_real_ip_from 10.0.0.0/16;        # our load balancers, and nothing else',
        'real_ip_header   X-Forwarded-For;',
        'real_ip_recursive on;                # skip trusted hops from the right',
        '',
        'limit_req_zone $binary_remote_addr zone=login:10m rate=6r/m;',
        'limit_req_status 429;                # the default is 503',
        '',
        'location = /api/login {',
        '    limit_req zone=login burst=10 nodelay;',
        '    proxy_pass http://auth_api;',
        '}',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'nginx\'s `limit_req` is strictly a leaky bucket: `burst=10 nodelay` lets about ten excess requests through at once and then holds the client to the rate, which behaves like a token bucket of ten, give or take one request. The lab uses an exact token bucket so the arithmetic is easy to follow.',
    },
    { type: 'heading', text: 'Who is the client?' },
    {
      type: 'p',
      text: 'Behind a load balancer or CDN, the TCP peer of every request is the proxy, so a limit keyed on it puts all users in one bucket. The client address is in `X-Forwarded-For`, but only part of that header can be believed. Each proxy appends what it saw, so read the list **from the right**, skip the addresses of proxies you operate, and stop at the first address you do not: that is the last hop a trusted proxy actually observed. Everything further left was written by the client and can be anything. The standard `Forwarded` header (RFC 7239) has exactly the same problem.',
    },
    {
      type: 'sequence',
      title: 'Whose address is it?',
      actors: ['bot 192.0.2.66', 'load balancer 10.0.0.5', 'nginx'],
      messages: [
        { from: 0, to: 1, label: 'X-Forwarded-For: 100.64.7.1', note: 'forged by the client' },
        { from: 1, to: 2, label: 'X-Forwarded-For: 100.64.7.1, 192.0.2.66', note: 'TCP peer is 10.0.0.5' },
        { from: 2, to: 1, label: '429, counted against 192.0.2.66', note: 'the rightmost address that is not ours' },
      ],
    },
    {
      type: 'list',
      items: [
        '**Name your proxies explicitly.** `set_real_ip_from` in nginx, `app.set(\'trust proxy\', \'10.0.0.0/16\')` in Express, `trusted_ips` in Kong. Trusting every hop, or `trust proxy` set to `true`, lets the client choose its own address.',
        '**Take the first entry only if you control it.** The leftmost value is whatever the client sent. Using it for rate limits, audit logs or IP allow-lists hands the decision to the attacker.',
        '**Expect shared addresses.** An office, a university or a mobile carrier\'s CGNAT can put thousands of people behind one IPv4 address. Size the burst for them, or key on something better than the address.',
        '**Limit on more than the address.** Credential stuffing spreads across thousands of residential proxies. Add limits per account and per username tried, and watch the ratio of failed to successful logins.',
      ],
    },
    { type: 'heading', text: 'Why zero trust does not rely on the perimeter' },
    {
      type: 'p',
      text: 'The classic model was a hard shell with a soft inside: a VPN or office network was "trusted", and anything inside it could reach anything else. That model fails the moment one thing inside is compromised: a phished laptop on the VPN, a server reached through SSRF, a malicious dependency. Zero trust, popularised by Google\'s BeyondCorp, drops the idea of a trusted network: each request carries a verified identity (a user plus a device, or a workload certificate over mTLS), and each service authorizes it as if it came from the internet. The perimeter is still worth having, because it removes floods and noise cheaply, but nothing behind it may assume a request is safe because of where it came from.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'VPNs and bastion hosts in a zero-trust world',
      text: 'A VPN still encrypts traffic over untrusted networks, but it should grant access to specific applications, not to a whole subnet. A bastion host, the single hardened server administrators SSH through, is useful because it is one audited door; tools such as identity-aware proxies, AWS Systems Manager Session Manager or short-lived SSH certificates provide the same door without a long-lived key on anyone\'s laptop.',
    },
  ],
  check: [
    {
      question: 'nginx trusts only 10.0.0.0/16. A request arrives from 10.0.0.5 with X-Forwarded-For: 1.2.3.4, 198.51.100.4. Which address should the rate limiter use?',
      options: ['1.2.3.4, the first entry', '198.51.100.4, the rightmost address that is not a trusted proxy', '10.0.0.5, the TCP peer', 'Both entries, as two separate keys'],
      answer: 1,
      explanation: 'The load balancer at 10.0.0.5 is trusted and appended 198.51.100.4, the peer it actually saw. 1.2.3.4 was written by that peer and could be anything; keying on it lets a client pick a fresh bucket for every request.',
    },
    {
      question: 'A WAF blocks support tickets because the body contains pasted HTML with onclick attributes, which matches rules 941100 and 941160. Attack probes against other routes score the same. What is the right fix?',
      options: [
        'Raise the inbound anomaly score threshold until tickets pass',
        'Switch the WAF to DetectionOnly',
        'Exclude those two rules for ARGS:body on /api/tickets only',
        'Remove rules 941100 and 941160 globally',
      ],
      answer: 2,
      explanation: 'The false positive is defined by a path and an argument, so the exclusion should be exactly that narrow. The threshold, the engine mode and a global removal all apply to every request, so they let the real attacks through as well.',
    },
    {
      question: 'A token bucket has burst 10 and refills 6 tokens per minute. A client sends 10 requests at once, then an 11th five seconds later. What happens to the 11th?',
      options: [
        'Allowed, because the burst has been refilled',
        '429, with Retry-After of about 5 seconds',
        '429, and the client is blocked for a full minute',
        'Allowed, because only 10 requests were sent in the first second',
      ],
      answer: 1,
      explanation: 'The first ten empty the bucket. Six per minute is one token every ten seconds, so after five seconds the bucket holds half a token: the request is refused, and the next whole token arrives in about five more seconds.',
    },
    {
      question: 'A 300 Gbit/s UDP reflection attack hits a site whose origin has a 10 Gbit/s link. Which control helps?',
      options: [
        'A stricter limit_req zone in nginx',
        'More WAF rules at a higher paranoia level',
        'Absorbing the traffic upstream, with a CDN or scrubbing service, and accepting origin traffic only from it',
        'SYN cookies on the origin servers',
      ],
      answer: 2,
      explanation: 'The link is full before any packet reaches the origin, so nothing running there can help. Volumetric floods are absorbed by networks with far more capacity, and the origin must not be reachable around them.',
    },
    {
      question: 'An attacker phishes an employee\'s VPN credentials. In a zero-trust design, what still stands between them and the payroll service?',
      options: [
        'Nothing: once on the VPN they are inside the trusted network',
        'The CDN, which filters malicious IP addresses',
        'The WAF, which blocks requests from VPN addresses',
        'The payroll service itself, which authenticates the user and device on every request and authorizes the action',
      ],
      answer: 3,
      explanation: 'Zero trust gives no credit for network location. Reaching the network is not access: each service still requires a verified identity, a healthy device and a permission for this specific action.',
    },
  ],
};
