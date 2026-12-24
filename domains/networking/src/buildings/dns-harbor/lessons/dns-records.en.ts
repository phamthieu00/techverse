import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A tree of names' },
    {
      type: 'p',
      text: 'DNS is a distributed database that maps names to data, most often to IP addresses. A name is read from right to left: `shop.techverse.example.` starts at the **root** (the final dot), passes through the top-level domain (**TLD**) `example`, then the domain `techverse.example`, and ends at the host `shop`. No single server knows everything. Each level only knows who is responsible for the level below and **delegates** to them.',
    },
    {
      type: 'terms',
      items: [
        {
          term: 'Zone',
          definition: 'The part of the tree that one organisation manages and publishes, such as `techverse.example` with all of its records.',
        },
        {
          term: 'Authoritative server',
          definition: 'Holds the real data of a zone and answers from it. `ns1.techverse.example` (`192.0.2.53`) is authoritative for `techverse.example`. It never asks anybody else.',
        },
        {
          term: 'Recursive resolver',
          definition: 'Does the legwork for clients: it starts at the root, follows referrals until it has the answer, then caches it. Here that is `198.51.100.53`.',
        },
        {
          term: 'Stub resolver',
          definition: 'The small client inside your operating system. It sends one question to the recursive resolver and waits for a complete answer.',
        },
      ],
    },
    { type: 'heading', text: 'Record types' },
    {
      type: 'table',
      head: ['Type', 'What it holds', 'Example'],
      rows: [
        ['A', 'The IPv4 address of a name', '`shop.techverse.example. 300 IN A 198.51.100.80`'],
        ['AAAA', 'The IPv6 address of a name', '`shop.techverse.example. 300 IN AAAA 2001:db8::80`'],
        ['CNAME', 'An alias: "look up this other name instead"', '`www.techverse.example. 300 IN CNAME shop.techverse.example.`'],
        ['MX', 'The mail servers of a domain, with a preference (lowest is tried first)', '`techverse.example. 3600 IN MX 10 mail.techverse.example.`'],
        ['NS', 'The name servers that are authoritative for a zone', '`techverse.example. 86400 IN NS ns1.techverse.example.`'],
        ['TXT', 'Free text: SPF mail policy, proof of domain ownership', '`techverse.example. 3600 IN TXT "v=spf1 mx -all"`'],
        [
          'SOA',
          'Start of authority: primary server, contact, serial number and timers of the zone',
          '`techverse.example. 3600 IN SOA ns1.techverse.example. hostmaster.techverse.example. 2026122301 7200 3600 1209600 300`',
        ],
        ['PTR', 'Reverse lookup: from an address back to a name', '`80.100.51.198.in-addr.arpa. 3600 IN PTR shop.techverse.example.`'],
      ],
    },
    {
      type: 'code',
      title: 'Asking the resolver',
      code: [
        '$ dig shop.techverse.example',
        '',
        ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 40213',
        ';; flags: qr rd ra; QUERY: 1, ANSWER: 1, AUTHORITY: 0, ADDITIONAL: 1',
        '',
        ';; QUESTION SECTION:',
        ';shop.techverse.example.        IN      A',
        '',
        ';; ANSWER SECTION:',
        'shop.techverse.example. 287     IN      A       198.51.100.80',
        '',
        ';; Query time: 2 msec',
        ';; SERVER: 198.51.100.53#53(198.51.100.53) (UDP)',
      ].join('\n'),
    },
    { type: 'heading', text: 'TTL and caching' },
    {
      type: 'p',
      text: 'Every record carries a **TTL** (time to live) in seconds: how long a resolver may reuse the answer before it has to ask again. In the output above the TTL reads 287, not 300: the answer came from the cache of the resolver, 13 seconds after it was fetched. Caching makes DNS fast, and it is also why a change is not visible everywhere at once. Nothing "propagates": old answers simply live until their TTL runs out. **Negative answers are cached too.** If a name does not exist, the resolver remembers that for a time taken from the SOA record of the zone (300 seconds in the example), so a name you looked up just before creating it stays "missing" for a while.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Planning a change',
      text: 'Lower the TTL well before a migration (at least one old TTL in advance), make the change, then raise it again. With a TTL of 300 a mistake is gone from every cache within five minutes; with 86400 it lingers for a day.',
    },
    { type: 'heading', text: 'Delegation and the referral chain' },
    {
      type: 'p',
      text: 'A parent zone does not copy the records of its children. It only publishes **NS records** that say who is authoritative: the `.example` servers answer every question about `techverse.example` with a **referral** to `ns1.techverse.example`. There is a catch: that name server lives inside the very zone it serves, so you would need the zone to find the zone. The parent therefore adds **glue**: the A record `ns1.techverse.example → 192.0.2.53`, sent along with the referral. With an empty cache, the resolver walks the chain from the top:',
    },
    {
      type: 'sequence',
      title: 'Resolving shop.techverse.example with an empty cache',
      actors: ['Laptop (stub)', 'Recursive resolver', 'Root 192.0.2.1', '.example 192.0.2.10', 'ns1 192.0.2.53'],
      messages: [
        { from: 0, to: 1, label: 'shop.techverse.example A?', note: 'to 198.51.100.53, recursion desired' },
        { from: 1, to: 2, label: 'shop.techverse.example A?' },
        { from: 2, to: 1, label: 'Referral: NS for .example', note: 'glue: 192.0.2.10' },
        { from: 1, to: 3, label: 'shop.techverse.example A?' },
        { from: 3, to: 1, label: 'Referral: NS ns1.techverse.example', note: 'glue: 192.0.2.53' },
        { from: 1, to: 4, label: 'shop.techverse.example A?' },
        { from: 4, to: 1, label: 'A 198.51.100.80, TTL 300', note: 'authoritative answer' },
        { from: 1, to: 0, label: 'A 198.51.100.80', note: 'cached for 300 s' },
      ],
    },
    { type: 'heading', text: 'NXDOMAIN versus SERVFAIL' },
    {
      type: 'p',
      text: 'Both end in "the site does not load", but they point in opposite directions. `NXDOMAIN` is a definite answer from the zone. `SERVFAIL` means the resolver never got an answer it could use.',
    },
    {
      type: 'table',
      head: ['Response', 'Meaning', 'Typical causes'],
      rows: [
        [
          '`NXDOMAIN`',
          'An authoritative statement: this name does not exist, for any record type.',
          'A typo, a record that was never created, or a query that ends up in the wrong zone.',
        ],
        [
          '`NOERROR` with an empty answer',
          'The name exists but has no record of the requested type (often called NODATA).',
          'Asking for AAAA when only an A record exists.',
        ],
        [
          '`SERVFAIL`',
          'The resolver tried and could not obtain a usable answer. It says nothing about whether the name exists.',
          'A delegation that points at a server which does not serve the zone, wrong glue, unreachable name servers, or failed DNSSEC validation.',
        ],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'CNAME rules',
      text: 'A name that has a `CNAME` may have **no other records**: the alias stands in for the whole name. That is why a CNAME cannot sit at the **zone apex** (`techverse.example` itself), which must carry the SOA and NS records. Use A and AAAA records there, or the ALIAS/flattening feature of your DNS provider. MX and NS records must also point at names with address records, never at a CNAME.',
    },
  ],
  check: [
    {
      question: 'You change the A record of shop.techverse.example, which had a TTL of 3600. Forty minutes later some users still reach the old server. Why?',
      options: [
        'The change has not yet propagated from the root servers to the TLD servers',
        'Their resolvers still hold the old answer in cache and may reuse it until its TTL expires',
        'The authoritative server only applies changes when the SOA serial is even',
        'Their browsers ignore DNS for sites they have visited before',
      ],
      answer: 1,
      explanation: 'The authoritative server serves the new record immediately. Resolvers that fetched the old one may keep answering from cache for up to 3600 seconds. Root and TLD servers never held this record: they only know the delegation.',
    },
    {
      question: 'The resolver returns SERVFAIL for shop.techverse.example, yet querying 192.0.2.53 directly returns the correct A record. What is the most likely cause?',
      options: [
        'The A record was deleted from the zone',
        'The TTL of the record is too low',
        'The laptop has a stale entry in its local cache',
        'The delegation in the parent zone (NS or glue) sends the resolver to a server that does not answer for the zone',
      ],
      answer: 3,
      explanation: 'The zone data is fine, because the authoritative server answers correctly when asked directly. SERVFAIL means the resolver could not get there on its own path from the root, which points at the delegation: wrong NS records or wrong glue at the parent (or failed DNSSEC validation). A deleted record would give NXDOMAIN or an empty answer, not SERVFAIL.',
    },
    {
      question: 'Why can techverse.example itself not be a CNAME pointing at a CDN host name?',
      options: [
        'A name with a CNAME may not have any other records, and the zone apex must have SOA and NS records',
        'CNAME records only work for names that start with www',
        'A CNAME can only point to a name inside the same zone',
        'Resolvers refuse to follow a CNAME for a name shorter than three labels',
      ],
      answer: 0,
      explanation: 'A CNAME replaces the whole name, so nothing else may exist beside it. The apex of a zone always carries SOA and NS records, which makes a CNAME there impossible. That is why providers offer ALIAS or CNAME-flattening records that are answered as plain A/AAAA records.',
    },
    {
      question: 'In its referral for techverse.example, why does the .example TLD server include an A record for ns1.techverse.example?',
      options: [
        'To save the resolver from having to cache the NS record',
        'Because TLD servers are authoritative for every address below them',
        'Because the name server lies inside the zone being delegated: without this glue the resolver would need the zone to find the server of the zone',
        'Because NS records can only contain IP addresses',
      ],
      answer: 2,
      explanation: 'NS records hold names, not addresses. When that name is inside the delegated zone, its address could only be learned from the zone itself, which is a circular dependency. The parent breaks the circle by handing out the address as glue.',
    },
  ],
};
