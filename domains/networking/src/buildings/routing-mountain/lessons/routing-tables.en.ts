import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What a route says' },
    {
      type: 'p',
      text: 'Every device that speaks IP, from a laptop to a backbone router, has a **routing table**. Each entry is a small instruction: "to reach addresses in this prefix, hand the packet to that neighbour through this interface". Forwarding a packet means looking up its destination address, choosing one route and sending the packet on.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Destination prefix', definition: 'The block of addresses the route covers, such as `10.20.0.0/16`.' },
        { term: 'Next hop', definition: 'The neighbouring router that receives the packet next. It must be directly reachable on one of the local networks.' },
        { term: 'Interface', definition: 'The port through which the packet leaves, such as `lan0` or `wan0`.' },
        { term: 'Metric', definition: 'A cost that is only used to choose between several routes to the **same** prefix. The lowest wins.' },
      ],
    },
    {
      type: 'list',
      items: [
        '**Connected routes** appear by themselves when an interface gets an address: with `192.168.10.1/24` on `lan0`, the router knows that `192.168.10.0/24` is directly attached and needs no next hop.',
        '**Static routes** are typed in by an administrator: "`10.20.0.0/16` is behind `192.168.10.2`". Routing protocols such as OSPF and BGP install the same kind of entry automatically.',
        'The **default route** `0.0.0.0/0` matches every address: it is the answer to "everything else". On the laptop it points to the default gateway `192.168.10.1`; on the edge router it points to the provider.',
      ],
    },
    {
      type: 'code',
      title: 'Routing table of the edge router',
      code: [
        '$ ip route',
        'default via 203.0.113.1 dev wan0',
        '10.20.0.0/16 via 192.168.10.2 dev lan0',
        '10.20.30.0/24 via 192.168.10.3 dev lan0',
        '192.168.10.0/24 dev lan0 proto kernel scope link src 192.168.10.1',
        '203.0.113.0/24 dev wan0 proto kernel scope link src 203.0.113.10',
        '',
        '$ ip route get 10.20.30.40',
        '10.20.30.40 via 192.168.10.3 dev lan0 src 192.168.10.1 uid 0',
        '    cache',
      ].join('\n'),
    },
    { type: 'heading', text: 'Longest-prefix match' },
    {
      type: 'p',
      text: 'Several routes can match the same destination. The router does not take the first one in the list, and it does not take the one with the lowest metric: it takes the **most specific** one, the matching route with the **longest prefix**. The order of the table does not matter. A /24 beats a /16, a /16 beats the default route, and the default route, with a prefix length of zero, wins only when nothing else matches.',
    },
    {
      type: 'table',
      head: ['Destination', 'Routes that match', 'Route used'],
      rows: [
        ['`10.20.30.40`', '`0.0.0.0/0`, `10.20.0.0/16`, `10.20.30.0/24`', '`10.20.30.0/24` via `192.168.10.3`: 24 matching bits is the longest'],
        ['`10.20.99.7`', '`0.0.0.0/0`, `10.20.0.0/16`', '`10.20.0.0/16` via `192.168.10.2`'],
        ['`192.168.10.20`', '`0.0.0.0/0`, `192.168.10.0/24`', 'Connected `192.168.10.0/24`: resolve the host with ARP and deliver directly'],
        ['`198.51.100.80`', '`0.0.0.0/0` only', 'Default route via `203.0.113.1`'],
      ],
    },
    { type: 'heading', text: 'What changes at each hop' },
    {
      type: 'p',
      text: 'The next hop is **not** written into the packet. The router only uses it to choose where the Ethernet frame goes: it finds the MAC address of the next hop with ARP and wraps the unchanged IP packet in a **new frame**, from its own MAC address to the MAC address of the next hop. So the Layer 2 addresses change at every hop, while the source and destination **IP addresses stay the same** from end to end (unless a device performs NAT).',
    },
    {
      type: 'list',
      items: [
        'The **TTL** field of the IP header (not to be confused with the TTL of a DNS record) is decreased by one at every router. Linux and macOS start at 64, Windows at 128.',
        'When the TTL reaches zero, the router discards the packet and sends **ICMP Time Exceeded** back to the source. This stops packets from circling forever in a routing loop. `traceroute` uses it on purpose: it sends probes with TTL 1, 2, 3 and so on, and every router where a probe dies reveals its address.',
        'When no route matches at all, not even a default route, the router discards the packet and sends **ICMP Destination Unreachable**. The sender gets an immediate "network is unreachable" error instead of a timeout.',
      ],
    },
    { type: 'heading', text: 'Per hop, and per direction' },
    {
      type: 'p',
      text: 'No router knows the whole path. Each one makes its own decision from its own table, and the packet arrives only if **every** hop has a suitable route. The reply is a separate packet with source and destination swapped, and it is routed just as independently: nothing forces it to take the same path back. If a single router on the way back has no route to the network of the sender, the request arrives and the reply disappears.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A missing return route looks like a dead server',
      text: 'From the client it is just a timeout: the `SYN` leaves and no `SYN-ACK` ever comes back. A capture on the server tells the truth: the `SYN` arrives and the `SYN-ACK` is sent. Whenever a connection times out, check the route **back** as carefully as the route there.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Ask instead of guessing',
      text: '`ip route get` followed by an address prints the route the kernel would really choose for it, as in the example above. `traceroute` shows how far the packets get, in one direction only.',
    },
  ],
  check: [
    {
      question: 'A router has three routes: 0.0.0.0/0 via A, 10.20.0.0/16 via B with metric 10, and 10.20.30.0/24 via C with metric 500. Where does a packet for 10.20.30.40 go?',
      options: [
        'To A, because the default route is listed first',
        'To B, because it has the lowest metric',
        'To C, because /24 is the longest matching prefix',
        'It is split between B and C',
      ],
      answer: 2,
      explanation: 'All three routes match, and the most specific one wins regardless of its position or metric. The metric only breaks ties between routes to exactly the same prefix.',
    },
    {
      question: 'A packet crosses three routers on its way to a server, and none of them performs NAT. Which statement about the packet that arrives is true?',
      options: [
        'The IP addresses are unchanged, the TTL is 3 lower, and the MAC addresses are those of the last hop',
        'The source IP address is now the address of the last router',
        'The MAC addresses are still those of the original sender and the server',
        'The TTL is unchanged, because TTL only counts seconds',
      ],
      answer: 0,
      explanation: 'Routers forward the same IP packet and only decrease its TTL. The Ethernet frame is rebuilt on every link, so the frame that reaches the server comes from the MAC address of the last router.',
    },
    {
      question: 'A capture on the server shows ping requests from the laptop arriving and replies being sent, yet the laptop receives nothing. What is the most likely cause?',
      options: [
        'The laptop has no default route',
        'The TTL of the requests was too low',
        'DNS returned the wrong address for the server',
        'A router on the return path has no route to the network of the laptop',
      ],
      answer: 3,
      explanation: 'The requests arrive, so the forward path, the address and the TTL are fine. The replies leave the server and vanish, and each direction is routed independently, so a router on the way back is missing a route (or is filtering).',
    },
    {
      question: 'Why does the first line of traceroute output show your default gateway?',
      options: [
        'Because traceroute reads the routing table of the local machine',
        'Because the first probe has TTL 1: the gateway decreases it to zero, discards the probe and reports back with ICMP Time Exceeded',
        'Because the gateway answers every packet on behalf of the destination',
        'Because the destination server lists all the routers in its reply',
      ],
      answer: 1,
      explanation: 'traceroute sends probes with TTL 1, 2, 3 and so on. Each probe dies one router further along the path, and that router reveals its own address in the ICMP Time Exceeded message. The gateway is the first router, so it answers the first probe.',
    },
  ],
};
