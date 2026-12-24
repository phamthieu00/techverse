import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: '32 bits, split in two' },
    {
      type: 'p',
      text: 'An IPv4 address is a 32-bit number, written as four decimal bytes. The **prefix length** after the slash says how many leading bits name the **network**; the remaining bits name a **host** inside it. In `192.168.10.20/24` the first 24 bits (`192.168.10`) are the network and the last 8 bits (`20`) are the host. A **netmask** is the same information written as an address: 24 one-bits followed by 8 zero-bits give `255.255.255.0`.',
    },
    {
      type: 'bitfield',
      title: '192.168.10.20/24: 24 network bits, 8 host bits',
      width: 32,
      fields: [
        { label: '192 = 11000000', bits: 8, tone: 'primary' },
        { label: '168 = 10101000', bits: 8, tone: 'primary' },
        { label: '10 = 00001010', bits: 8, tone: 'primary' },
        { label: '20 = 00010100', bits: 8, tone: 'accent' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Network address', definition: 'All host bits set to 0: `192.168.10.0`. It names the subnet itself and is not assigned to a host.' },
        { term: 'Broadcast address', definition: 'All host bits set to 1: `192.168.10.255`. A packet sent there reaches every host in the subnet.' },
        { term: 'Usable hosts', definition: '2^(32 − prefix) − 2. A /24 has 2^8 = 256 addresses, of which 254 are usable: `.1` to `.254`.' },
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Two exceptions',
      text: 'A **/31** has only two addresses and both are usable: it is meant for point-to-point links between two routers, where a network and a broadcast address would be wasted. A **/32** is exactly one address: a single host, as used in host routes and firewall rules.',
    },
    { type: 'heading', text: 'Worked example: four /26 subnets' },
    {
      type: 'p',
      text: 'Suppose `192.168.10.0/24` has to be split into four separate networks. Four subnets need 2 extra network bits (2² = 4), so the prefix grows from /24 to **/26** and the mask becomes `255.255.255.192`. Six host bits remain: 2⁶ = 64 addresses per subnet, 62 of them usable. The subnets therefore start at multiples of 64.',
    },
    {
      type: 'bitfield',
      title: 'The last byte of 192.168.10.70/26: 2 subnet bits pick the block, 6 host bits remain',
      width: 8,
      fields: [
        { label: 'subnet: 01', bits: 2, tone: 'warn' },
        { label: 'host: 000110', bits: 6, tone: 'accent' },
      ],
    },
    {
      type: 'table',
      head: ['Network', 'First host', 'Last host', 'Broadcast'],
      rows: [
        ['`192.168.10.0/26`', '`192.168.10.1`', '`192.168.10.62`', '`192.168.10.63`'],
        ['`192.168.10.64/26`', '`192.168.10.65`', '`192.168.10.126`', '`192.168.10.127`'],
        ['`192.168.10.128/26`', '`192.168.10.129`', '`192.168.10.190`', '`192.168.10.191`'],
        ['`192.168.10.192/26`', '`192.168.10.193`', '`192.168.10.254`', '`192.168.10.255`'],
      ],
    },
    { type: 'heading', text: 'Local or remote? The decision behind every packet' },
    {
      type: 'p',
      text: 'Before sending anything, a host applies its own mask to the destination address and compares the result with its own network. If they are **equal**, the destination is on the same subnet: the host uses **ARP** to find the MAC address of the destination and delivers the frame directly. If they **differ**, the host does not try to reach the destination itself. It uses ARP to find the MAC address of the **default gateway** and hands the frame to it. The destination IP address in the packet is the same in both cases.',
    },
    {
      type: 'list',
      items: [
        'Laptop `192.168.10.20/24` to `192.168.10.77`: both are in `192.168.10.0/24`, so the laptop asks for `192.168.10.77` with ARP and delivers directly.',
        'Laptop to `198.51.100.80`: a different network, so the frame goes to the gateway `192.168.10.1`.',
        'The same laptop misconfigured as /26: its network is now `192.168.10.0/26`, so `192.168.10.77` looks remote and is sent to the gateway instead. A wrong mask breaks only some destinations, which is what makes it hard to spot.',
      ],
    },
    { type: 'heading', text: 'Private ranges, NAT and CIDR' },
    {
      type: 'list',
      items: [
        '`10.0.0.0/8`: `10.0.0.0` to `10.255.255.255`, about 16.7 million addresses.',
        '`172.16.0.0/12`: `172.16.0.0` to `172.31.255.255`, about 1 million addresses.',
        '`192.168.0.0/16`: `192.168.0.0` to `192.168.255.255`, 65,536 addresses.',
      ],
    },
    {
      type: 'p',
      text: 'These three ranges (RFC 1918) are **private**: anyone may use them, and internet routers do not carry them. That also means a reply from the internet could never find its way back to `192.168.10.20`. IPv4 has only about 4.3 billion addresses, far fewer than there are devices, so whole networks share one public address through **NAT**: the edge router rewrites the source of outgoing packets to its own public address `203.0.113.10`, remembers the mapping and reverses it for the replies.',
    },
    {
      type: 'p',
      text: '**CIDR** is the notation used throughout this lesson: an address, a slash and any prefix length, instead of the fixed classes A, B and C of the early internet. It also allows neighbouring blocks to be **aggregated**: other routers do not need four routes for the /26 networks above, a single route for `192.168.10.0/24` covers them all.',
    },
  ],
  check: [
    {
      question: 'A host configured as 192.168.10.70/26 wants to send a packet to 192.168.10.130. What does it do?',
      options: [
        'It asks for the MAC address of 192.168.10.130 with ARP and delivers directly',
        'It sends the packet to the broadcast address 192.168.10.255',
        'It hands the packet to its default gateway, because the destination is in a different subnet',
        'It drops the packet, because the address is outside its subnet',
      ],
      answer: 2,
      explanation: 'With a /26 the host is in 192.168.10.64/26 (hosts .65 to .126). The address 192.168.10.130 belongs to 192.168.10.128/26, so it is not on-link. The host resolves the MAC address of the gateway and lets the router forward the packet.',
    },
    {
      question: 'You need one subnet for 50 servers. Which is the longest prefix (smallest subnet) that fits them?',
      options: ['/27', '/26', '/25', '/24'],
      answer: 1,
      explanation: 'A /27 leaves 5 host bits: 32 addresses, 30 usable, which is too few. A /26 leaves 6 host bits: 64 addresses minus the network and broadcast addresses gives 62 usable hosts. /25 and /24 also fit but waste addresses.',
    },
    {
      question: 'What is the broadcast address of the subnet that contains 192.168.10.100/26?',
      options: ['192.168.10.127', '192.168.10.255', '192.168.10.128', '192.168.10.63'],
      answer: 0,
      explanation: 'The /26 blocks start at 0, 64, 128 and 192. The address .100 falls in the block that starts at .64, which runs to .127. The last address of a block has all host bits set to 1 and is its broadcast address.',
    },
    {
      question: 'The laptop 192.168.10.20 opens a connection to 198.51.100.80, and the server sees 203.0.113.10 as the source. Why?',
      options: [
        'The server guessed the address from the DNS query',
        'The laptop has two addresses and picked the public one',
        'TCP replaces private addresses during the three-way handshake',
        'The edge router performed NAT: private addresses cannot be routed on the internet, so it substituted its own public address',
      ],
      answer: 3,
      explanation: 'A reply addressed to 192.168.10.20 could never be routed back across the internet. The edge router rewrites the source to its public address, records the mapping, and translates the replies back to the laptop.',
    },
  ],
};
