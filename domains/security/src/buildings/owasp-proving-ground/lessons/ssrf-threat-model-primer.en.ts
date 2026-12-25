import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Your server, driven by somebody else' },
    {
      type: 'p',
      text: 'The first lesson in this building named SSRF, server-side request forgery, and showed a dialer that refuses inside addresses. This one explains why that dialer looks the way it does, what belongs around it, and how to find such a flaw **before** the code exists. The feature is always harmless: a link preview, a webhook, "import photo from URL", a PDF renderer that loads images. The user supplies a URL, your server fetches it. The request then carries something no user has: **the position of the server**. Inside the network, position is often the only credential anybody asks for.',
    },
    {
      type: 'table',
      head: ['What answers from the inside', 'Why it trusts the server', 'What an attacker gains'],
      rows: [
        ['The metadata service, `169.254.169.254`', 'It answers only to the machine itself', 'Temporary credentials of the instance role'],
        ['Admin pages, build agents, dashboards', '"Only reachable from inside"', 'Configuration, sometimes actions'],
        ['Services on `127.0.0.1`', 'Debug ports and sidecars rarely ask for a login', 'Internal state, control endpoints'],
        ['The error message and the response time', 'Nobody thought of them as output', 'A map of which hosts and ports exist, even if no content comes back'],
      ],
    },
    { type: 'heading', text: 'The metadata service and IMDSv2' },
    {
      type: 'code',
      title: 'Version 1 needs a GET. Version 2 needs a conversation',
      code: [
        '# IMDSv1: one GET, and most SSRF flaws can send a GET',
        'curl http://169.254.169.254/latest/meta-data/iam/security-credentials/',
        '',
        '# IMDSv2: first a PUT with a header, then the token on every request',
        'TOKEN=$(curl -X PUT http://169.254.169.254/latest/api/token \\',
        '    -H "X-aws-ec2-metadata-token-ttl-seconds: 21600")',
        'curl -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/iam/security-credentials/',
        '',
        '# refuse version 1',
        'aws ec2 modify-instance-metadata-options --instance-id i-0123456789abcdef0 --http-tokens required --http-endpoint enabled',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'IMDSv2 rests on what a forged request usually **cannot** do: choose the method, set a header and use the answer in a second request. It also rejects a `PUT` that carries `X-Forwarded-For`, which stops many open proxies, and the packet with the token may travel only a limited number of network hops. With a limit of 1, a container behind a bridge network is one hop too far away, so its SDK cannot get credentials. But many instances start with 2, for example from AMIs marked `ImdsSupport: v2.0`, and there every container can reach the role. Check the value, set it to 1, and give containers their own identity. One more fact surprises people: **security groups do not filter traffic to the metadata service**, so an egress rule does not help here.',
    },
    { type: 'heading', text: 'Why deny lists lose' },
    {
      type: 'table',
      head: ['The list forbids', 'What still arrives', 'What the list did not know'],
      rows: [
        ['The string `169.254.169.254`', '`2852039166`, `0xa9fea9fe`, `[::ffff:169.254.169.254]`', 'An address is a number, and it has many spellings'],
        ['Hosts that resolve to private IPv4', 'A name with an inside address in its AAAA record', 'The client asks for IPv6 as well, and often prefers it'],
        ['Every inside address, checked before the request', 'A public host that answers `302` to an inside one', 'The client follows redirects without asking you again'],
        ['The same, with redirects switched off', 'A name with a TTL of 0 that gives another answer the second time (**DNS rebinding**)', 'Your lookup and the lookup of the client are two lookups'],
      ],
    },
    {
      type: 'p',
      text: 'The rows have one cause: the check looks at **something else** than the thing that is used. Text instead of a number, one record type instead of both, the first hop instead of every hop, an earlier answer instead of the current one. Adding entries to the list never ends. Moving the check does: put it where all these paths meet, which is the moment a socket is opened to a concrete address.',
    },
    { type: 'heading', text: 'Check the address you connect to' },
    {
      type: 'code',
      title: 'Node.js: an agent that refuses inside addresses (tested with Node 24)',
      code: [
        "import https from 'node:https'; import net from 'node:net'; import tls from 'node:tls';",
        '',
        'const inside = new net.BlockList();',
        "for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],",
        "  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]]) inside.addSubnet(ip, bits, 'ipv4');",
        "for (const [ip, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10]]) inside.addSubnet(ip, bits, 'ipv6');",
        '',
        'const agent = new https.Agent();',
        '// the socket is opened by us, with the list; TLS runs on top of it',
        'agent.createConnection = (o) =>',
        '  tls.connect({ ...o, socket: net.connect({ host: o.host, port: o.port, blockList: inside }) });',
        '',
        'https.get(url, { agent, timeout: 5000 }, onPhoto).on(\'error\', onRefused);   // ERR_IP_BLOCKED',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Try the attack, do not trust the option',
      text: 'While preparing this lesson, passing `blockList` straight to `https.get` had no effect on Node 24: the option was ignored without a warning, and only plain `http.get` honoured it. Whatever library you use, write a test that asks for `127.0.0.1`, for a redirect to it and for a name that resolves to it, over **both** schemes, and expects a refusal. Also accept only `http:` and `https:` as schemes, limit size and time, and keep the host name for `Host` and TLS, so that certificates are still verified.',
    },
    {
      type: 'p',
      text: 'If you know the destinations, turn the question around. An **allow-list** of partners, compared as whole host names after parsing (never with `startsWith` or `includes`), is shorter, clearer and stronger than any description of what is forbidden. Even better, do not accept a URL at all where a choice will do: `{"partner": "acme", "photo": 42}` leaves nothing to forge. Keep the address check as well, because a listed name can one day resolve to something inside.',
    },
    { type: 'heading', text: 'Assume the check is missing' },
    {
      type: 'stack',
      title: 'Three layers that do not know each other',
      layers: [
        { label: 'Code', detail: 'The rule at the socket. Covers the fetcher you know about', tone: 'primary' },
        { label: 'Network', detail: 'Egress allows the database and the internet, or only a forward proxy that applies the same rule. Covers the fetcher somebody writes next year', tone: 'accent' },
        { label: 'Target', detail: 'IMDSv2 required, internal pages with a login, an instance role with few permissions. Covers the day the first two fail', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'The strongest arrangement gives the job to a service of its own: a small fetcher in a separate subnet, without a database, without a useful role, with a proxy as its only way out. It returns a decoded and re-encoded image instead of raw bytes, so that an internal page cannot travel back disguised as a photo. Then even a complete success of the attacker wins a machine that has nothing.',
    },
    { type: 'heading', text: 'STRIDE: find it on paper' },
    {
      type: 'p',
      text: 'No scanner says "this feature lets users choose where you connect". A conversation does. Threat modelling follows four questions: what are we working on, what can go wrong, what are we going to do about it, did we do a good enough job? For the first, draw a **data-flow diagram**: external entities, processes, data stores, and arrows for the flows. Draw a line wherever data passes between zones that trust each other to different degrees. Write on each arrow who chooses its other end. For the second question, take the elements one by one and use the letters of **STRIDE** as prompts.',
    },
    {
      type: 'table',
      head: ['Element of the photo importer', 'Letters that apply', 'What the team wrote down'],
      rows: [
        ['Seller (external entity)', 'S, R', 'Can they act for another shop? Do we log who submitted which URL?'],
        ['Seller → importer (flow)', 'T, I, D', 'Listing id from the session, not from the form. 60 imports per hour'],
        ['Importer (process)', 'S, T, R, I, D, E', 'An image decoder reads hostile bytes: run it with few rights, update it'],
        ['Importer → **a host the seller picks** (flow)', 'T, I, D', '**Can the arrow point inwards?** SSRF. And outwards at a victim? Limits'],
        ['orders-db (data store)', 'T, R, I, D', 'The importer needs INSERT on one table, not the admin role'],
      ],
    },
    {
      type: 'p',
      text: 'The fourth row is the finding, and nobody needed to know the word SSRF to make it. Now decide for every threat: **remove** the feature, **reduce** the risk, **transfer** it (use a hosted image service), or **accept** it, with a name and a date. Rank by how likely and how bad, roughly; three levels are enough. Every reduction becomes a ticket and a test. Keep the session to an hour, one feature and the people who build it, and repeat it when an arrow is added, not once a year.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the simulations simplify',
      text: 'DNS is a table with one answer per lookup, a client that sees both address families takes IPv6 and never falls back, and at most five hops are followed. The URL parser is the real one of your browser. The ranges in the model are the common ones; the IANA registries of special-purpose addresses list more, and your own network may add some.',
    },
  ],
  check: [
    {
      question: 'A service resolves the host, refuses private addresses, switches redirects off and then calls the HTTP client with the original URL. What is left?',
      options: ['Nothing, all known detours are closed', 'The client resolves the name again and may get a different answer', 'Only spellings such as 0xa9fea9fe', 'Only hosts with an invalid certificate'],
      answer: 1,
      explanation: 'Two lookups can give two answers. The spelling is no problem here, because the check looks at a resolved address. Apply the rule to the address the socket is about to use.',
    },
    {
      question: 'An EC2 instance has a security group whose outbound rules allow only the internet proxy. IMDSv1 is still enabled. Can an SSRF flaw read the role credentials?',
      options: ['No, outbound traffic to 169.254.169.254 is not in the rules', 'No, link-local addresses need a route', 'Only if the instance has a public address', 'Yes, security groups do not filter traffic to the metadata service'],
      answer: 3,
      explanation: 'AWS lists the instance metadata service among the destinations that security groups do not filter. Require IMDSv2 and give the role few permissions.',
    },
    {
      question: 'Sellers may link photos from any host on the internet. Which rule fits?',
      options: ['Public addresses only, checked when the socket is opened, plus egress limits', 'An allow-list of host names', 'A deny list of internal host names', 'Only URLs that begin with https://'],
      answer: 0,
      explanation: 'An allow-list is stronger, but here the destinations are not known. HTTPS says nothing about where a host is, and a list of names misses every other name for the same address.',
    },
    {
      question: 'In a data-flow diagram, which arrow deserves the first look?',
      options: ['The one with the most traffic', 'The one between two services of the same team', 'The one that crosses a trust boundary towards a place the user chooses', 'The one to the database, because it holds the data'],
      answer: 2,
      explanation: 'The question "who chooses the other end?" separates this arrow from all others. Traffic volume says something about capacity, not about trust.',
    },
  ],
};
