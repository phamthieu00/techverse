import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Longer addresses, and a few habits to unlearn' },
    {
      type: 'p',
      text: 'IPv4 has about 4.3 billion addresses, and they ran out years ago. Since then many devices share one address through NAT. IPv6 has addresses of **128 bits**, enough for every device to have its own again. Routing works as you know it: prefixes, longest match, next hops, a hop limit instead of the TTL. What changes is everything around it: how a device gets an address, how it finds its neighbours, and what your firewall has to allow. The hard part of IPv6 is not the length of the addresses. It is the IPv4 habits that are now wrong.',
    },
    { type: 'heading', text: 'Reading and writing an address' },
    {
      type: 'code',
      title: 'Three steps from the long form to the form everybody writes (RFC 5952)',
      code: [
        '2001:0DB8:4100:0010:0000:0000:0000:0053   8 groups of 16 bits',
        '2001:db8:4100:10:0:0:0:53                 lower case, no leading zeros',
        '2001:db8:4100:10::53                      longest run of zero groups becomes ::, once only',
        '',
        '2001:db8:4100:10::/64                     a prefix, written as in IPv4',
        'http://[2001:db8:4100:10::53]:8080/       brackets in front of a port',
        'ping fe80::1%eth0                         a link-local address needs the interface',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Prefix', 'Name', 'What it is for'],
      rows: [
        ['`2000::/3`', 'Global unicast', 'Reachable from the whole internet, if the firewall allows it. `2001:db8::/32` inside it is reserved for documentation'],
        ['`fe80::/10`', 'Link-local', 'On every interface, valid on that link only. Routers use it as their gateway address'],
        ['`fc00::/7`', 'Unique local (ULA)', 'Private addresses, in practice `fd` and 40 random bits. Not routed on the internet'],
        ['`ff00::/8`', 'Multicast', 'Groups: `ff02::1` all nodes on the link, `ff02::2` all routers'],
        ['`::1` and `::`', 'Loopback, unspecified', 'Like 127.0.0.1 and 0.0.0.0'],
      ],
    },
    {
      type: 'p',
      text: 'An interface normally has **several** addresses at once: one link-local address and one or more global ones. That is not an error. And there is **no broadcast**. A message for everybody goes to `ff02::1`, and most messages go to a much smaller group.',
    },
    { type: 'heading', text: 'The /64: do not save addresses' },
    {
      type: 'bitfield',
      title: 'A global address in an office with a /56',
      width: 32,
      fields: [
        { label: 'Prefix from the provider, first part', bits: 32, tone: 'primary' },
        { label: 'Rest of the prefix (up to /56)', bits: 24, tone: 'primary' },
        { label: 'Subnet', bits: 8, tone: 'warn' },
        { label: 'Interface identifier, chosen by the device', bits: 64, tone: 'accent' },
      ],
    },
    {
      type: 'p',
      text: 'A network with hosts gets a **/64**. Not a /56 “because we have it”, and not a /120 “because there are only 200 devices”. Half of the address belongs to the device, and automatic configuration works with exactly 64 bits. You plan with **networks**, not with hosts: a /56 contains 256 of them, a /48 contains 65,536. European operators recommend a /56 for homes and a /48 for companies (RIPE-690). If a provider gives you a single /64, you cannot divide it sensibly. Ask for more.',
    },
    { type: 'heading', text: 'SLAAC: an address without a server' },
    {
      type: 'sequence',
      title: 'A device joins the network',
      actors: ['Device', 'All on the link', 'Router'],
      messages: [
        { from: 0, to: 1, label: 'Neighbour solicitation', note: 'Is somebody using my link-local address? (DAD)' },
        { from: 0, to: 2, label: 'Router solicitation', note: 'To ff02::2' },
        { from: 2, to: 1, label: 'Router advertisement', note: 'I am a router; prefix, flags, DNS server' },
        { from: 0, to: 1, label: 'Neighbour solicitation', note: 'Is somebody using my new global address?' },
      ],
    },
    {
      type: 'p',
      text: 'The router announces the prefix in a **router advertisement** (RA), and the device adds an interface identifier of its own. This is called **SLAAC**, stateless address autoconfiguration. The first devices built the identifier from the MAC address (EUI-64), so a laptop carried the same 64 bits through every network in the world. Today most systems use a random-looking value that is stable in one network and different in the next (RFC 7217). On top come **temporary addresses** (RFC 8981), used for outgoing connections and replaced daily by default. For you this means: do not identify a user by the full address, and block or limit abuse by /64. Servers get a fixed address, which you put into DNS.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Flag A in the RA', definition: 'Devices may make their own address from this prefix: SLAAC.' },
        { term: 'Flag M', definition: 'Addresses are available from a **DHCPv6** server. It works much like DHCP, and the server knows who has which address.' },
        { term: 'Flag O', definition: 'No addresses, but other settings such as DNS servers come from DHCPv6.' },
        { term: 'RDNSS option', definition: 'The DNS server directly in the RA (RFC 8106). No DHCPv6 needed.' },
        { term: 'Prefix delegation', definition: 'DHCPv6 hands out a whole **prefix**, for example a /56 from the provider to your router.' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'DHCPv6 alone is not enough',
      text: 'Two surprises for everybody who comes from IPv4. DHCPv6 has no option for the **default gateway**; it always comes from the router advertisement. And not every device takes an address from DHCPv6: Android supported only SLAAC for years, and since 2025 it can also request a whole prefix, but still no single address. In a network with phones, announce flag A and RDNSS.',
    },
    { type: 'heading', text: 'Neighbour discovery replaces ARP, and it is ICMPv6' },
    {
      type: 'p',
      text: 'Who has this address? In IPv4 an ARP broadcast wakes up every machine on the network. In IPv6 a **neighbour solicitation** goes to the **solicited-node** group of the address: `ff02::1:ff` plus its last 24 bits. Practically only the owner listens there, and it answers with a **neighbour advertisement**. The result is in `ip -6 neigh`, with the states you know from ARP: REACHABLE, STALE, FAILED. The important difference is the layer. ARP is a protocol next to IP, and your IP firewall never sees it. Neighbour discovery is **ICMPv6**, so an IP firewall can break it.',
    },
    {
      type: 'table',
      head: ['ICMPv6 type', 'Purpose', 'If you block it'],
      rows: [
        ['135, 136: neighbour solicitation and advertisement', 'Find the MAC address, notice duplicates', 'Nothing works, but only after the old entries have expired'],
        ['133, 134: router solicitation and advertisement', 'Prefix, gateway, DNS', 'Devices lose address and gateway when the lifetime ends'],
        ['2: Packet Too Big', 'Path MTU: **only the sender** may fragment, routers never do', 'The handshake works, large transfers hang'],
        ['1, 3, 4: unreachable, time exceeded, parameter problem', 'Error messages', 'Timeouts instead of quick errors, no `traceroute`'],
        ['128, 129: echo', 'Ping', 'You make your own troubleshooting harder'],
      ],
    },
    {
      type: 'code',
      title: 'The minimum for a host with nftables',
      code: [
        'ct state established,related accept',
        'icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert, nd-router-advert } ip6 hoplimit 255 accept',
        'icmpv6 type { destination-unreachable, packet-too-big, time-exceeded, parameter-problem, echo-request } accept',
        'icmpv6 type mld-listener-query ip6 hoplimit 1 accept     # switches ask who listens to which group',
        '',
        '# ip protocol icmp accept     matches IPv4 only',
        '# ct state ...                does not help: Linux does not track neighbour discovery',
      ].join('\n'),
    },
    { type: 'heading', text: 'No NAT: now the firewall is really the firewall' },
    {
      type: 'p',
      text: 'With IPv4, a printer at home cannot be reached from outside, because the NAT has no entry for it. That was never meant as protection, but many people rely on it. With IPv6 the printer has a **global address**. Without a rule, everybody can connect to it. The answer is not NAT for IPv6. It is one rule on the router: let replies in (`established,related`), let the ICMPv6 errors in, drop new connections from outside. This is as safe as before, and you can open one port for one machine without port forwarding. Check your servers as well. A service that listens on `[::]:5432` is open over IPv6 even if the IPv4 rules are perfect.',
    },
    { type: 'heading', text: 'Living with both: dual stack and Happy Eyeballs' },
    {
      type: 'p',
      text: 'Most networks run **dual stack**: every device has IPv4 and IPv6, and a name has an A and an AAAA record. IPv6 is normally tried first. So that a broken IPv6 path does not cost 30 seconds, browsers use **Happy Eyeballs** (RFC 8305): if there is no connection after about 250 ms, they start a second attempt over IPv4, and the first to finish wins. That is pleasant for users and dangerous for you, because it hides the fault. Many programs do **not** do this. They try one address after the other and wait for each. And Happy Eyeballs only looks at the handshake: if IPv6 connects and then hangs with large packets, nobody switches back. So monitor both families separately, with `curl -4` and `curl -6`.',
    },
    { type: 'heading', text: 'Without IPv4: NAT64 and DNS64' },
    {
      type: 'p',
      text: 'Running two protocols means double work, so mobile networks and some companies give their devices only IPv6. For the rest of the world there is a translator. **DNS64** is a resolver that invents an AAAA record when a name has only an A record: it writes the IPv4 address into the last 32 bits of `64:ff9b::/96`. **NAT64** receives the packets for this prefix and sends them on as IPv4. 198.51.100.7 becomes `64:ff9b::c633:6407`. Programs that contain an IPv4 address instead of a name do not benefit, because they never ask DNS. Some systems translate for them on the device (464XLAT). And a validating client may reject the invented record, because it has no valid DNSSEC signature.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Where to start',
      text: 'Ask for a /48 or /56 and write a small plan: one /64 per network. Write firewall rules for both families before you announce the first prefix. Test with `ip -6 addr`, `ip -6 route`, `ip -6 neigh` and `ping -6`. Publish the AAAA record last, when monitoring over IPv6 is running. If your logs, rate limits or database columns expect an IPv4 address, fix them first: the text form of an IPv6 address needs up to 39 characters.',
    },
  ],
  check: [
    {
      question: 'You have received a /56 and connect a LAN with 30 devices. Which prefix do you announce there?',
      options: ['A /123, because 32 addresses are enough', 'The whole /56, so that nothing is wasted', 'One of the 256 /64 networks', 'A /96, so that IPv4 addresses fit in'],
      answer: 2,
      explanation: 'SLAAC needs exactly 64 bits for the interface identifier. The number of devices does not matter; you plan in networks, and a /56 has 256 of them.',
    },
    {
      question: 'A new firewall on a server drops all ICMPv6. IPv6 works for a short while and then stops completely. Why?',
      options: [
        'The router can no longer resolve the MAC address of the server once its old neighbour entry has expired',
        'ICMPv6 carries the TCP acknowledgements',
        'The DNS record of the server has expired',
        'IPv6 connections are limited to one minute without NAT',
      ],
      answer: 0,
      explanation: 'Neighbour discovery replaces ARP and is part of ICMPv6. As long as the router remembers the MAC address nobody notices, so a test right after the change proves nothing.',
    },
    {
      question: 'Browsers open your site quickly. A batch program on a dual-stack server needs several seconds for every connection to it. What is the most likely explanation?',
      options: [
        'The program uses an old version of HTTP',
        'The server prefers browsers',
        'The AAAA record is too long for the program',
        'IPv6 to your site is broken; browsers switch to IPv4 after a moment, the program waits for the first attempt to fail',
      ],
      answer: 3,
      explanation: 'Happy Eyeballs hides a broken IPv6 path from browser users. Compare `curl -4` with `curl -6` to see it.',
    },
    {
      question: 'What protects a printer with a global IPv6 address from connections out of the internet?',
      options: [
        'NAT on the router, as with IPv4',
        'A stateful firewall rule that drops new connections from outside',
        'Nobody can reach it, because a /64 is too large to search',
        'Its temporary address, which changes every day',
      ],
      answer: 1,
      explanation: 'Without NAT the protection has to be an explicit rule. A large address space makes scanning hard, but addresses become known through logs, DNS and the connections of the device itself.',
    },
  ],
};
