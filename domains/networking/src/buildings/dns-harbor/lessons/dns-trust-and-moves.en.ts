import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Two different questions: is it true, and who is reading along?' },
    {
      type: 'p',
      text: 'The first lesson of this building followed a query from the root to `ns1`. Every message on that walk was plain text over UDP. Whoever forwards the packets can read the question, and can also change the answer. Two families of technology deal with this, and they are often confused. **DNSSEC** signs the data, so that a resolver can tell whether an answer is the one the zone owner published. It hides nothing. **DoT and DoH** encrypt the connection between a client and its resolver, so that nobody on that stretch can read or change it. They say nothing about whether the resolver itself told the truth.',
    },
    { type: 'heading', text: 'DNSSEC: signatures, keys and a fingerprint at the parent' },
    {
      type: 'terms',
      items: [
        { term: 'RRSIG', definition: 'The signature over one RRset, that is, over all records with the same name and type. It names the key that made it (the **key tag**) and has a start and an end date. A zone that is not signed again in time breaks by itself.' },
        { term: 'DNSKEY', definition: 'A public key of the zone, published in the zone. Flags 256 mean **ZSK** (zone-signing key), 257 mean **KSK** (key-signing key).' },
        { term: 'ZSK and KSK', definition: 'The ZSK signs the ordinary records. The KSK signs only the DNSKEY set. With this split the ZSK can be replaced without asking anybody; only a new KSK involves the parent. One key may also do both jobs (a CSK).' },
        { term: 'DS', definition: 'Delegation signer: a hash of the KSK, published in the **parent** zone and signed by the parent. It reaches the registry through your registrar.' },
        { term: 'NSEC, NSEC3', definition: 'Signed records that prove that a name or a type does **not** exist.' },
      ],
    },
    {
      type: 'stack',
      title: 'The chain of trust for www.shop.example, from the top down',
      layers: [
        { label: 'Trust anchor: the root KSK', detail: 'shipped with the resolver software; since 11 October 2026 the key with tag 38696', tone: 'primary' },
        { label: 'Root zone', detail: 'DNSKEY set signed by the root KSK; DS record for example signed by the root ZSK', tone: 'muted' },
        { label: 'example', detail: 'DNSKEY set matches that DS; DS record for shop.example signed by the ZSK of example', tone: 'muted' },
        { label: 'shop.example', detail: 'DNSKEY set matches that DS; the ZSK signs the records', tone: 'accent' },
        { label: 'www.shop.example A 198.51.100.80', detail: 'RRSIG made by the ZSK of shop.example', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'A validating resolver ends with one of three verdicts. **Secure**: every link was checked. **Insecure**: the parent proves, with a signature, that there is no DS record, so the zone is simply not signed and the answer passes as before. **Bogus**: a DS record exists and something below it does not fit. A bogus answer is thrown away and the client gets `SERVFAIL`. The difference between the last two is the DS record. That is why a forgotten DS record is worse than no DNSSEC at all, and why simply stripping the signatures does not help an attacker.',
    },
    {
      type: 'code',
      title: 'The same name through a validating resolver, then a broken one with checking switched off',
      code: [
        '$ dig @203.0.113.9 www.shop.example +dnssec',
        ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 5150',
        ';; flags: qr rd ra ad; QUERY: 1, ANSWER: 2, AUTHORITY: 0, ADDITIONAL: 1',
        '                   ^^ authenticated data: this resolver checked the chain',
        'www.shop.example.  300  IN  A      198.51.100.80',
        'www.shop.example.  300  IN  RRSIG  A 13 3 300 20270104000000 20261221000000 34505 shop.example. 9dqe1u…',
        '#                                    |  |  |  expires        valid from     key tag',
        '#                          algorithm ┘  |  └ original TTL',
        '#                                labels ┘',
        '',
        '$ dig @203.0.113.9 broken.example            # status: SERVFAIL',
        '$ dig @203.0.113.9 broken.example +cd        # checking disabled: status: NOERROR, with an address',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: '+cd separates two kinds of SERVFAIL',
      text: 'If a query fails and the same query with `+cd` succeeds, the data can be reached and validation is the problem. If both fail, look at the delegation and the servers first. Many resolvers also attach an **Extended DNS Error** (RFC 8914), for example code 7 for expired signatures, 9 when no DNSKEY matches the DS record, or 22 when no authoritative server could be reached.',
    },
    {
      type: 'p',
      text: '**Proving that a name does not exist.** An unsigned "no such name" would let an attacker make any name disappear. The server cannot sign that sentence in advance for every name somebody may think of, so it signs the **gaps**. All names are sorted, and an **NSEC** record on `api` says "the next name is `mail`"; that proves that `blog` is missing. The side effect is that following the chain lists the whole zone. **NSEC3** sorts and publishes hashes of the names instead. That stops casual reading, but the hashes can be guessed offline with a dictionary. RFC 9276 therefore advises NSEC when you do not need NSEC3, and if you do: 0 extra iterations and an empty salt, since more of either costs the resolvers and hardly bothers an attacker. Do not treat a host name as a secret in either case.',
    },
    { type: 'heading', text: 'What a signature does not protect' },
    {
      type: 'list',
      items: [
        '**Privacy.** Questions and answers stay readable for everyone on the path.',
        '**The last stretch.** The laptop usually trusts the `ad` bit of its resolver, and that bit is not signed. Encrypt that stretch, or run a validating resolver on the machine itself.',
        '**Wrong data that was signed properly.** Whoever gets into your provider or registrar account can publish and sign what they like. Lock the domain and require strong MFA there.',
        '**Everything after the address.** DNSSEC does not encrypt the connection to the server and does not stop a hijacked route. TLS does the checking there.',
        '**Users of resolvers that do not validate.** They get whatever arrives, signed or not.',
      ],
    },
    { type: 'heading', text: 'DoT and DoH: what they hide, and from whom' },
    {
      type: 'table',
      head: ['Transport', 'On the wire', 'The local network sees', 'The resolver sees'],
      rows: [
        ['Plain DNS', 'UDP and TCP port 53', 'Every name you look up; can change answers', 'Your address and every name'],
        ['DNS over TLS (RFC 7858)', 'TCP port 853', 'That you use encrypted DNS, and with whom. One port, easy to block', 'Your address and every name'],
        ['DNS over HTTPS (RFC 8484)', 'HTTPS on port 443', 'An HTTPS connection to the resolver, hard to tell from other web traffic', 'Your address and every name'],
        ['Oblivious DoH (RFC 9230)', 'HTTPS through a proxy', 'An HTTPS connection to the proxy', 'The names but not your address; the proxy has it the other way round'],
      ],
    },
    {
      type: 'p',
      text: 'So encryption moves the knowledge: the café or the carrier no longer has the list of names, and the operator of the resolver still does. The network also continues to see the IP addresses you connect to and, unless Encrypted Client Hello is in use, the server name in the TLS handshake. In a company there is another effect. A browser that uses its own DoH resolver goes past the internal DNS, so internal names stop working and filters no longer apply. Decide this by policy: offer an encrypted resolver of your own and configure devices to use it. Between the resolver and the authoritative servers, most traffic is still plain; there, DNSSEC is what protects the answer.',
    },
    { type: 'heading', text: 'Moving a zone to another provider' },
    {
      type: 'p',
      text: 'Nothing propagates in DNS; caches expire. A move is safe when, at every moment, **each combination of old and new records that a cache may hold leads to a working answer**. Three clocks run at once. Only the first one is yours: the TTL of the NS and DNSKEY records in your own zone. The registry decides how long the delegation and the DS record live. For `.com` they are 172800 s (two days) and 86400 s (one day). Many resolvers go by the NS records in your zone, others by the registry’s copy, so the old provider has to stay up for the longer of the two. Remember to change the NS records inside the zone as well, at both providers.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Copy the zone and compare: ask both providers for every record and look at the differences.',
        'Lower the TTL of the NS, DNSKEY and address records, then wait for one **old** TTL. Until then caches still hold copies with the long life.',
        'Remove the DS record at the registrar and wait for its TTL. The zone is now unsigned for everybody, and still works for everybody.',
        'Change the name servers at the registrar. Leave the old provider running with the same data for at least the TTL of the delegation.',
        'When no cache can lead to the old provider any more, add the DS record of the new KSK. Then close the old account and raise the TTLs again.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Moving without an unsigned period',
      text: 'If both providers cooperate, the zone can stay signed: publish the DS records of both KSKs, and let each provider add the other’s ZSK to its own DNSKEY set. Then a resolver can combine keys cached from one with an answer signed by the other. This is a **multi-signer** setup (RFC 8901), which some organisations use permanently to have two providers. Wait at least one DS TTL and one DNSKEY TTL before the name servers change.',
    },
    { type: 'heading', text: 'Three more ways to get the wrong "no"' },
    {
      type: 'p',
      text: '**Negative caching.** A "does not exist" is cached too, and for how long is set by the SOA record: the smaller of its own TTL and its last field, still called `minimum` (RFC 2308). With `… 2026122201 7200 3600 1209600 86400` a name that was looked up a minute before you created it can stay missing for up to a day in that cache; many resolvers cap this at one to three hours. NXDOMAIN is remembered for the whole name, an empty answer only for the type asked. Keep the field between a few minutes and an hour, and create a record before you announce it. Failures such as SERVFAIL are cached too: at least one second, at most five minutes (RFC 9520).',
    },
    {
      type: 'p',
      text: '**Lame delegation.** The parent names a server that does not serve the zone: it answers `REFUSED`, or not authoritatively, or not at all. With one lame server out of four many lookups are merely slow, because the resolver tries the next, so it can go unnoticed for years. If the lame name belongs to a hosting provider and is free again, somebody else may be able to create your zone there. Get the parent’s list with `dig @<server of the parent zone> shop.example NS +norec`, then ask each server on it: `dig @<server> shop.example SOA +norec` must return the record with the `aa` flag. `dig +nssearch shop.example` is a quick first check, but it uses the NS records your resolver returns, which may differ from the parent’s.',
    },
    {
      type: 'p',
      text: '**Split horizon.** The same name has different answers inside and outside: `api.shop.example` is `10.0.3.20` in the office and `198.51.100.80` elsewhere, by means of BIND views or a private zone in a cloud. That is legitimate, and it causes three classic surprises. A record added to only one version exists for half of the people. A laptop carries a cached internal answer home. And a public zone with a DS record needs an internal version that is signed with matching keys, or that the internal resolvers are told not to validate. A separate name such as `corp.shop.example` for internal hosts avoids most of it.',
    },
  ],
  check: [
    {
      question: 'After a change of provider, a domain works through one resolver and returns SERVFAIL through another. With `+cd` the second one returns the right address too. Where do you look first?',
      options: [
        'At the TTL of the A record, because the second resolver has an old address',
        'At the DS record at the registry and the DNSKEY set at the new provider, because validation fails while the data can be reached',
        'At the firewall in front of the new name servers, because the second resolver is blocked',
        'At the serial number of the SOA record, because the secondary has not transferred the zone',
      ],
      answer: 1,
      explanation: '`+cd` tells the resolver not to validate. If that makes the difference, the name servers answer and the data arrives. What fails is the chain, and after a move the usual break is between the DS record at the parent and the keys that the new provider uses.',
    },
    {
      question: 'Your browser uses DNS over HTTPS with a public resolver. Who can still make a list of all the names you look up?',
      options: ['Nobody, the queries are encrypted', 'The Wi-Fi network you are connected to', 'Every router between you and the resolver', 'The operator of the resolver'],
      answer: 3,
      explanation: 'The encryption ends at the resolver, which has to read the names to answer them. The local network and the routers see only an HTTPS connection to the resolver, though they still see the addresses you connect to afterwards.',
    },
    {
      question: 'NS records in your zone have a TTL of 86400. You lower it to 300 and change the name servers ten minutes later. What happens?',
      options: [
        'Resolvers that fetched the records shortly before keep the old ones for up to a day, because the new TTL applies only to copies fetched after the change',
        'All resolvers follow within 300 seconds, because a TTL applies as soon as it is published',
        'The registry rejects the change until the old TTL has expired',
        'Resolvers return SERVFAIL, because the two TTLs contradict each other',
      ],
      answer: 0,
      explanation: 'A TTL travels with the copy. A resolver that fetched the record a minute before you lowered it holds a copy with nearly 86400 seconds left. That is why you lower the TTL and then wait for one old TTL before you change anything.',
    },
    {
      question: 'You remove the DS record from the registry and, in the same minute, switch the name servers to a provider that does not sign. What do validating resolvers do?',
      options: [
        'They treat the zone as unsigned at once, because the DS record is gone',
        'They keep using the signatures of the old provider',
        'Those that still have the DS record in their cache expect signatures, find none, and return SERVFAIL until that copy expires',
        'They ask the root for a replacement DS record',
      ],
      answer: 2,
      explanation: 'The cached DS record still promises a signed zone, and an unsigned answer under that promise is bogus. The order is: remove the DS record, wait for its full TTL, and only then change what lies below it.',
    },
  ],
};
