import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What a rule matches' },
    {
      type: 'p',
      text: 'A firewall looks at each packet and decides whether it may pass. It does so with **rules**: every rule is a set of conditions plus an **action**. The conditions are fields from the packet headers, so everything from the earlier lessons comes back here: addresses, protocols and ports.',
    },
    {
      type: 'terms',
      items: [
        {
          term: 'The 5-tuple',
          definition: 'Protocol (TCP, UDP, ICMP), source address, source port, destination address and destination port. Addresses are usually written as prefixes: `203.0.113.10/32` is one host, `0.0.0.0/0` is anyone.',
        },
        {
          term: 'Direction and interface',
          definition: 'Whether the packet is coming in or going out, and through which interface (`wan0`, `lan0`). The same packet can be fine in one direction and forbidden in the other.',
        },
        {
          term: 'Action',
          definition: '`ACCEPT` lets the packet through, `DROP` discards it silently, `REJECT` discards it and tells the sender. `LOG` records the packet and lets evaluation continue.',
        },
        { term: 'Default policy', definition: 'What happens to a packet that matches no rule at all.' },
      ],
    },
    { type: 'heading', text: 'First match wins' },
    {
      type: 'p',
      text: 'Rules form an ordered list. A packet is compared with rule 1, then rule 2, and so on; the **first rule that matches decides** and the rest are never looked at. Only if nothing matches does the **default policy** apply. (Compare this with a routing table, where order is irrelevant and the most specific entry wins.) The sane baseline is **default deny**: set the policy to `DROP` and allow exactly what is needed. With default allow you would have to list everything that could ever go wrong. Here is the inbound ruleset of the web server `198.51.100.80`:',
    },
    {
      type: 'table',
      head: ['#', 'Match', 'Action', 'Purpose'],
      rows: [
        ['1', 'Connection state `ESTABLISHED,RELATED`', '`ACCEPT`', 'Packets of connections that were already allowed'],
        ['2', 'TCP, destination port `443`', '`ACCEPT`', 'HTTPS from anyone'],
        ['3', 'TCP, destination port `80`', '`ACCEPT`', 'HTTP from anyone (redirected to HTTPS)'],
        ['4', 'TCP, source `203.0.113.10`, destination port `22`', '`ACCEPT`', 'SSH from the office only'],
        ['policy', 'Everything else', '`DROP`', 'Default deny'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Shadowed rules',
      text: 'A rule is **shadowed** when an earlier, broader rule catches the same packets first. Insert "TCP from anyone: `DROP`" as a new rule 2, and the rules for 443, 80 and 22 still look correct on paper, but no new connection ever reaches them. The mirror image is just as common: a new `ACCEPT` appended **below** a catch-all `DROP` never matches. Put specific rules before general ones, and remember that adding a rule is not enough: its position decides.',
    },
    { type: 'heading', text: 'DROP versus REJECT' },
    {
      type: 'table',
      head: ['Action', 'What the firewall sends back', 'What the client sees'],
      rows: [
        ['`DROP`', 'Nothing', 'The `SYN` is retransmitted again and again, then "connection timed out" after many seconds'],
        ['`REJECT`', 'A TCP `RST` or an ICMP Destination Unreachable message', 'An immediate error, usually "connection refused"'],
      ],
    },
    {
      type: 'p',
      text: 'These are the two symptoms from the TCP lesson. An instant refusal means something answered: a closed port or a `REJECT` rule. A slow timeout means silence: a `DROP` rule or a routing problem. `DROP` is common on internet-facing interfaces because it tells a scanner nothing; `REJECT` is friendlier inside your own network because clients fail fast instead of hanging.',
    },
    { type: 'heading', text: 'Stateless versus stateful' },
    {
      type: 'p',
      text: 'A **stateless** filter judges every packet in isolation. That makes replies awkward: when the laptop talks to `198.51.100.80:443` from port `51514`, the answers come back **to** port 51514, an ephemeral port nobody can predict, so a stateless ruleset has to open a huge range of inbound ports. A **stateful** firewall keeps a **connection tracking** table instead. When the first packet of a connection (state `NEW`) is allowed, an entry for its 5-tuple is created; later packets in either direction match that entry and are `ESTABLISHED`. `RELATED` covers packets that belong to a tracked connection without being part of it, such as an ICMP error about it. One rule at the top, "allow `ESTABLISHED,RELATED`", lets every reply back in. The remaining rules only describe who may **start** a connection.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Ingress and egress',
      text: '**Ingress** is traffic entering a network or host; **egress** is traffic leaving it. The edge router of the example network allows all egress from the LAN and no new ingress from the internet: only replies get in. Egress rules matter too: they stop a compromised server from calling out, and a forgotten egress rule is a frequent reason why "the server cannot reach the database". A connection needs egress permission on one side and ingress permission on the other.',
    },
    { type: 'heading', text: 'Debugging a blocked connection' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Read the symptom.** Refused at once, or a timeout after many seconds?',
        '**Does the SYN leave?** Capture on the client with `tcpdump`. Retransmitted `SYN` segments without any answer confirm silence on the path.',
        '**Does the SYN arrive?** Capture on the server. If it never shows up, the block is somewhere in between. If it arrives but no `SYN-ACK` leaves, look at the firewall of the server itself: a capture sees incoming packets before the rules are applied.',
        '**Which rule matched?** Every rule counts the packets it matches. Retry the connection and watch which counter moves, or add a `LOG` rule just above the suspect.',
      ],
    },
    {
      type: 'code',
      title: 'Counters after the shadowing mistake: rule 2 counts, rules 3 to 5 stay at zero',
      code: [
        '# iptables -L INPUT -n -v --line-numbers',
        'Chain INPUT (policy DROP 37 packets, 2146 bytes)',
        'num  pkts bytes target  prot opt in  out  source         destination',
        '1   48210   39M ACCEPT  all  --  *   *    0.0.0.0/0      0.0.0.0/0    ctstate RELATED,ESTABLISHED',
        '2     964 57840 DROP    tcp  --  *   *    0.0.0.0/0      0.0.0.0/0',
        '3       0     0 ACCEPT  tcp  --  *   *    0.0.0.0/0      0.0.0.0/0    tcp dpt:443',
        '4       0     0 ACCEPT  tcp  --  *   *    0.0.0.0/0      0.0.0.0/0    tcp dpt:80',
        '5       0     0 ACCEPT  tcp  --  *   *    203.0.113.10   0.0.0.0/0    tcp dpt:22',
      ].join('\n'),
    },
  ],
  check: [
    {
      question: 'A ruleset reads: (1) ACCEPT established connections, (2) DROP all TCP, (3) ACCEPT TCP to port 443, default policy DROP. A new client connects to port 443. What happens?',
      options: [
        'Rule 3 accepts it, because it is the most specific rule',
        'Rule 2 drops it: the first matching rule decides, so rule 3 is never evaluated and the client times out',
        'The default policy drops it after all the rules have been evaluated',
        'The client immediately gets "connection refused"',
      ],
      answer: 1,
      explanation: 'A new connection is not ESTABLISHED, so rule 1 does not match. Rule 2 matches every TCP packet and ends the evaluation. Rule 3 is shadowed. Because the action is DROP, nothing is sent back and the client only notices a timeout.',
    },
    {
      question: 'A client hangs for a long time and then reports "connection timed out", although the service is listening and answers locally on the server. Which explanation fits?',
      options: [
        'A REJECT rule on the server',
        'The port is closed on the server',
        'The service is listening on the wrong port',
        'A DROP rule or policy somewhere on the path silently discards the SYN',
      ],
      answer: 3,
      explanation: 'REJECT and a closed port both send an answer (ICMP unreachable or a RST), which makes the client fail at once. Only silence makes the client retransmit its SYN until it gives up, and silence is what DROP produces. A missing route would look the same.',
    },
    {
      question: 'The edge router drops all new inbound connections from the internet but allows ESTABLISHED,RELATED. Why do the replies from 198.51.100.80 still reach the laptop?',
      options: [
        'The outgoing SYN created a connection tracking entry, and the replies match it as ESTABLISHED',
        'Port 443 is always open on every firewall',
        'Replies use a different protocol that is not filtered',
        'The server address is on a built-in allow list',
      ],
      answer: 0,
      explanation: 'A stateful firewall remembers the connections it has allowed. The replies belong to a connection that the laptop started, so they match the tracked entry, and no inbound port has to be opened.',
    },
    {
      question: 'You add an ACCEPT rule for port 8443 and connections still time out. Which next step tells you the most?',
      options: [
        'Append the same rule a second time',
        'Reboot the server',
        'Read the rule counters or logs while retrying, to see which rule the SYN really hits, or whether it arrives at all',
        'Switch the default policy to ACCEPT and leave it that way',
      ],
      answer: 2,
      explanation: 'A timeout means the SYN is still being dropped somewhere. Counters and logs show whether it reaches the firewall and which rule matches it: often an earlier rule that shadows the new one. Adding more rules without knowing that is guesswork.',
    },
  ],
};
