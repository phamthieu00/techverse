import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'It starts with one switch' },
    {
      type: 'p',
      text: 'Six people in one room need very little: one box from the provider, a router with Wi-Fi, perhaps a small **switch** for more sockets. Everybody is in the same network and finds everybody else. Nothing about this is wrong. It just does not stay this way: people arrive, then departments, then a second address across town. Each step brings a problem that the step before did not have, and each device in a large network is the answer to one of these problems.',
    },
    {
      type: 'table',
      head: ['Size', 'What hurts', 'What is added'],
      rows: [
        ['One room, 6 people', 'too few sockets', 'a switch'],
        ['Three departments, 60 people', 'everybody can reach everything, and every broadcast reaches everybody', 'one VLAN per department'],
        ['A building, 300 people', 'a dozen switches, and all traffic squeezes through one router', 'a core switch that can route'],
        ['Several places', 'the internet lies in between, and private addresses mean nothing there', 'VPN or leased lines, and routers that talk to each other'],
      ],
    },
    { type: 'heading', text: 'Departments: one VLAN each' },
    {
      type: 'p',
      text: 'A **VLAN** cuts one switch into several separate networks. Accounting gets number 20, sales gets 10, guests get 50. A guest who asks around for a printer then reaches other guests and nobody else. It also keeps things calm: a computer that calls out to everyone, as each one does all day long, only disturbs its own department. A machine never notices any of this. The port it is plugged into decides where it belongs.',
    },
    {
      type: 'p',
      text: 'Separate networks have a price: to get from one to the other, somebody has to **route**. That somebody needs an address in each of the networks, and it is the gateway for the machines there. Whoever routes can also say no, and this is where the rules between departments live.',
    },
    {
      type: 'sequence',
      title: 'From a PC in sales to a server in another VLAN',
      actors: ['PC, VLAN 10', 'Access switch', 'Core switch', 'Server, VLAN 20'],
      messages: [
        { from: 0, to: 1, label: 'a frame for the gateway', note: 'no tag on this cable' },
        { from: 1, to: 2, label: 'the same frame, tag 10', note: 'a trunk carries all VLANs' },
        { from: 2, to: 3, label: 'a new frame in VLAN 20', note: 'routed: a new envelope' },
        { from: 3, to: 2, label: 'answer, to its gateway' },
        { from: 2, to: 1, label: 'back in VLAN 10, tag 10' },
        { from: 1, to: 0, label: 'without a tag again' },
      ],
    },
    { type: 'heading', text: 'Access, core, edge' },
    {
      type: 'stack',
      title: 'The same order in almost every large network',
      layers: [
        { label: 'Provider', detail: 'one public address, or a few', tone: 'muted' },
        { label: 'Edge: router and firewall', detail: 'the way out, NAT, VPN, and who may talk to whom', tone: 'warn' },
        { label: 'Core: a switch that can route', detail: 'every floor meets here, VLANs reach each other here', tone: 'primary' },
        { label: 'Access: switches and access points', detail: 'sockets, Wi-Fi and power for the devices', tone: 'primary' },
        { label: 'Devices', detail: 'computers, phones, printers, cameras, servers', tone: 'accent' },
      ],
    },
    {
      type: 'p',
      text: 'Access switches hang on the core, not on each other in a long chain. In a chain every switch carries the traffic of all the switches behind it, and when one goes, the rest of the chain goes with it. With a core, a new floor is one more switch and one more cable.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Who routes between the departments?',
      text: 'If the core does it, traffic stays inside the building and is fast, but the firewall never sees it and cannot forbid anything. If the firewall does it, every rule applies, and everything has to squeeze through one box. Many companies mix the two: ordinary departments meet in the core, while guests and cameras go through the firewall.',
    },
    { type: 'heading', text: 'A plan for the addresses' },
    {
      type: 'p',
      text: 'Addresses handed out as they come will haunt you for years. A good plan lets you read a place and a department from an address. One common pattern uses the private range `10.0.0.0` to `10.255.255.255`: the second number is the site, the third is the VLAN.',
    },
    {
      type: 'bitfield',
      title: '10.2.20.0/24: site 2, VLAN 20',
      width: 32,
      fields: [
        { label: 'Private: 10', bits: 8, tone: 'muted' },
        { label: 'Site: 2', bits: 8, tone: 'warn' },
        { label: 'VLAN: 20', bits: 8, tone: 'primary' },
        { label: 'Machine', bits: 8, tone: 'accent' },
      ],
    },
    {
      type: 'table',
      head: ['Part of the network', 'Addresses', 'Why'],
      rows: [
        ['Routers', '`.1`', 'everybody guesses it right'],
        ['Printers, servers', '`.2` to `.19`', 'fixed, and outside the DHCP range, so nobody else is given one'],
        ['Computers, phones', '`.20` to `.250`', 'handed out by DHCP'],
        ['A whole branch', '`10.2.0.0/16`', 'one single route covers all of its VLANs'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Never the same network twice',
      text: 'If head office and the branch both use `192.168.1.0/24`, no VPN in the world helps. A computer that looks for `192.168.1.50` believes it is a neighbour, asks around in its own room and never hands the packet to the router. This happens in almost every merger, and the clean way out is to give one side new addresses. Avoid `192.168.0.x` and `192.168.1.x` for a company: many routers at home use exactly these.',
    },
    { type: 'heading', text: 'One access point, several names' },
    {
      type: 'p',
      text: 'An access point can send out several Wi-Fi names, each one tied to a VLAN: “Office” leads to VLAN 10, “Guests” to VLAN 50. To the switch these are ordinary VLANs, so the cable to the access point has to be a trunk. Keep the list short. Every name announces itself about ten times a second, and that takes airtime away from everybody. How many access points you need depends on walls and on people, not on floor space alone.',
    },
    { type: 'heading', text: 'A second place' },
    {
      type: 'table',
      head: ['', 'VPN', 'Leased line'],
      rows: [
        ['What it is', 'a tunnel through the internet', 'a line of your own from the provider'],
        ['Ready within', 'an hour, if both sides are online', 'often weeks or months'],
        ['Cost', 'close to nothing', 'a monthly fee, often a high one'],
        ['Speed', 'whatever the internet gives today', 'agreed in the contract, and steady'],
        ['Who can read along', 'nobody, it is encrypted', 'the provider could, unless you encrypt it as well'],
        ['When the internet fails', 'it is gone too', 'it goes on'],
      ],
    },
    {
      type: 'p',
      text: 'Both ends of a VPN must know two things: who the other end is, and which networks lie behind it. If only one side knows, questions go out and answers never come back.',
    },
    { type: 'heading', text: 'Routers that tell each other' },
    {
      type: 'p',
      text: 'With two sites you can type the routes in by hand. With ten sites every new VLAN means a visit to ten routers, and one of them will be forgotten. So routers can tell each other what they know. Inside a company this is usually done by **OSPF**: every router greets its neighbours every few seconds, passes on which networks hang on it, and works out the shortest way to each of them. If a line breaks, the greetings stop, and all of them calculate again. When there is a second way, traffic takes it within seconds, and nobody had to get up.',
    },
    { type: 'heading', text: 'What runs out first' },
    {
      type: 'table',
      head: ['Budget', 'Count like this', 'When it is used up'],
      rows: [
        ['Ports', 'one per device with a cable, plus one per access point and per line to the core', 'the new desk has nowhere to plug in'],
        ['Power (PoE)', '20 phones of 6 W, 6 cameras of 8 W and 5 access points of 15 W make 243 W', 'a switch with 250 W has nothing left for the next access point, and it stays dark'],
        ['Addresses', 'one per device, and phones and visitors count too; a /24 has room for 254', 'the newcomer gets a `169.254.x.x`, and yesterday’s machines go on working'],
      ],
    },
    {
      type: 'p',
      text: 'None of the three gives a warning. Everything works until the one device that is too many, so leave about a quarter free when you buy.',
    },
    { type: 'heading', text: 'The one box that everything depends on' },
    {
      type: 'p',
      text: 'Point at any box in your drawing and ask: if this one dies tonight, who cannot work tomorrow? For an access switch it is one room, and a spare on the shelf is enough. For the core, the firewall or the line to the internet it is everyone. That is where larger companies buy two of everything: two lines from different providers, two core switches, two cables on different ways. Loops made on purpose need **Spanning Tree**, or the second cable brings the network down instead of saving it.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Count the devices of each department, and add a quarter.',
        'Give each department a VLAN, a network and a range for DHCP.',
        'Write down who may talk to whom. Start with “nobody”, then add what is needed.',
        'Choose switches by ports and by watts.',
        'Give every site its own block of addresses, even if there is only one site today.',
        'Look for the single box that everybody depends on, and decide whether you can live with it.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Try it next door',
      text: 'In this building you can put all of this together from as many devices as you like, and every frame is worked out while you watch. Some things are simpler there than in reality: time is slowed down, the tunnel of a VPN is wrapped but not really encrypted, and two routers cannot share one gateway address as they would in a large company (that is called VRRP).',
    },
  ],
  check: [
    {
      question: 'Sales is in VLAN 10 and accounting in VLAN 20, on the same switch. A computer in sales has to reach a server in accounting. What does it take?',
      options: ['Nothing, they share a switch', 'A longer cable', 'A device that has an address in both VLANs and routes between them', 'The same IP address on both machines'],
      answer: 2,
      explanation: 'Two VLANs are two networks, even inside one switch. Somebody has to carry the packet across: a router, a firewall or a core switch that can route. It is the gateway in both VLANs, and it may also refuse.',
    },
    {
      question: 'You plug a new access point into a PoE switch and it stays dark. A laptop on the same port gets a link at once. What is the most likely reason?',
      options: ['The power budget of the switch is used up', 'The DHCP range is full', 'The port is in the wrong VLAN', 'The Wi-Fi name is already taken'],
      answer: 0,
      explanation: 'The laptop has its own battery and needs only the link. The access point needs watts from the switch, and all its ports together have only one budget. A wrong VLAN or a full DHCP range would show up later: the access point would start, and its users would have trouble.',
    },
    {
      question: 'Head office and a branch both use `192.168.1.0/24`. The VPN between them is up, but nobody reaches the other side. Why?',
      options: ['VPNs do not work with private addresses', 'The VPN needs a leased line', 'The switches have too few ports', 'Every computer takes the addresses of the other side for neighbours, so the packets never get to the router'],
      answer: 3,
      explanation: 'A computer hands a packet to its gateway only if the destination is in another network. Here it looks like the same one, so the computer asks for the MAC address in its own room and gets no answer. One of the two sites needs new addresses.',
    },
    {
      question: 'Three sites are joined in a triangle, and their routers use OSPF. The line between A and B is cut. What happens?',
      options: ['A and B are apart until somebody types in new routes', 'The routers miss the greetings on that line, calculate again and send the traffic through C', 'The provider switches the traffic over', 'OSPF switches off all three lines to avoid a loop'],
      answer: 1,
      explanation: 'OSPF knows the whole map, not just one way. When a neighbour stays silent for too long, the line is taken off the map and every router looks for the shortest way that is left. With routes typed in by hand, somebody would have to change them.',
    },
  ],
};
