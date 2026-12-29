import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The standard says how to talk, not where to start' },
    {
      type: 'p',
      text: 'Two devices of different makers follow the same standard, both configurations look right, and still nothing works. Almost always the fault sits in something **nobody wrote down**: a default. Each maker chose its own, and a configuration only shows what differs from the defaults of its own box. So the line that would explain everything appears on neither screen.',
    },
    { type: 'heading', text: 'Trunks: all or nothing' },
    {
      type: 'table',
      head: ['A new trunk without a list of VLANs', 'carries'],
      rows: [
        ['Cisco IOS XE', 'every VLAN that exists on the switch'],
        ['Huawei VRP', 'VLAN 1 only, until `port trunk allow-pass vlan`'],
        ['Juniper Junos', 'nothing, until there are `vlan members`'],
        ['MikroTik RouterOS', 'with VLAN filtering on, only what the bridge VLAN table lists as tagged'],
      ],
    },
    {
      type: 'p',
      text: 'The typical picture: the uplink is green, the management address in VLAN 1 answers, and all departments are dead. The side that lets everything through cannot help. A VLAN has to be allowed at **both** ends.',
    },
    { type: 'heading', text: 'Several cables as one' },
    {
      type: 'p',
      text: 'With **LACP** the two ends agree on the bundle first. Without it, each side simply believes in it. Cisco speaks LACP with `mode active`, while `mode on` means no protocol. Huawei starts without a protocol until you write `mode lacp`. If one side asks and the other never answers, the asking side takes its ports out of service and the other side goes on sending into the dark.',
    },
    {
      type: 'table',
      head: ['Cisco', 'Huawei', 'Result'],
      rows: [
        ['`mode active`', '`mode lacp`', 'a bundle, and a cable plugged in wrongly is noticed'],
        ['`mode on`', '`mode manual load-balance`', 'a bundle, but nobody notices a mistake'],
        ['`mode active`', '`mode manual load-balance`', 'suspended on the Cisco side, no connection'],
      ],
    },
    { type: 'heading', text: 'Spanning Tree: one tree or many' },
    {
      type: 'p',
      text: 'Cisco builds one tree **per VLAN** by default, and adds the number of the VLAN to its priority: 4096 in VLAN 10 is sent as 4106. Huawei and Juniper use one of the standard protocols with one tree for everything. The two meet in one place only: the tree of VLAN 1. If you want a Cisco to be the root for the others, its priority in VLAN 1 decides. An old switch with a low priority, plugged in anywhere, takes over the whole building in the same way.',
    },
    { type: 'heading', text: 'OSPF: the state tells you what to compare' },
    {
      type: 'sequence',
      title: 'How two neighbours become friends',
      actors: ['Router A', 'Router B'],
      messages: [
        { from: 0, to: 1, label: 'Hello: area, mask, timers', note: 'no neighbour? one of these differs' },
        { from: 1, to: 0, label: 'Hello, I see you', note: '2-Way' },
        { from: 0, to: 1, label: 'my table of contents, my MTU', note: 'ExStart: the MTU differs' },
        { from: 1, to: 0, label: 'what I am missing', note: 'Loading' },
        { from: 0, to: 1, label: 'here you are', note: 'Full' },
      ],
    },
    {
      type: 'p',
      text: 'The MTU is a trap of its own. Cisco and Huawei count the IP packet: 1500. Junos counts the Ethernet header as well: 1514 is the same thing there. Whoever copies `mtu 1500` from one to the other has made the Juniper smaller. And Full is not the end: if one side calls the cable **broadcast** and the other **point-to-point**, both say Full, and no route ever appears.',
    },
    { type: 'heading', text: 'Which route is trusted' },
    {
      type: 'table',
      head: ['Lower wins', 'Static', 'OSPF', 'BGP from outside'],
      rows: [
        ['Cisco IOS XE', '1', '110', '20'],
        ['Huawei VRP', '60', '10', '255'],
        ['Juniper Junos', '5', '10', '170'],
        ['MikroTik RouterOS', '1', '110', '20'],
        ['FortiOS', '10', '110', '20'],
      ],
    },
    {
      type: 'p',
      text: 'Swap a Cisco for a Huawei, translate every line faithfully, and the traffic may take another way. On the Cisco a static route beats OSPF. On the Huawei, OSPF beats the static route. This number never leaves the box, so no neighbour can warn you.',
    },
    { type: 'heading', text: 'What happens to everything else' },
    {
      type: 'table',
      head: ['At the end of the list', 'A packet that fits no line is'],
      rows: [
        ['Cisco access list', 'dropped'],
        ['Huawei ACL in a `traffic-filter`', 'let through'],
        ['Juniper firewall filter', 'dropped'],
        ['MikroTik filter chain', 'let through'],
        ['FortiGate policy', 'dropped'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Translated line by line, and wide open',
      text: 'A Cisco list that permits three things forbids everything else without saying so. The same three lines on a Huawei or a MikroTik forbid nothing. Write the last line yourself, on every device, even where it would not be needed.',
    },
    { type: 'heading', text: 'Shared gateways and tunnels' },
    {
      type: 'p',
      text: 'Two routers can share one gateway address, so that one may die. **HSRP** is Cisco’s own protocol, **VRRP** is the standard. If one side speaks HSRP and the other VRRP, neither hears the other, and both answer for the same address. A tunnel with IPsec has the longest list of all: version, encryption, hash, group, key, and then the networks on both sides as a mirror image. FortiGate says group 14 where MikroTik says `modp2048`, and means the same.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Do not argue, compare',
      text: 'When both sides say “mine is right”, both are often telling the truth. Put the output of both devices side by side, not the configurations. The configuration shows what somebody typed. The output shows what the device believes, defaults included.',
    },
  ],
  check: [
    {
      question: 'A new Huawei switch hangs on a Cisco. The link is up, VLAN 1 works, VLAN 10 and 20 do not. On the Huawei the port says only `port link-type trunk`. What is missing?',
      options: ['The native VLAN on the Cisco', '`port trunk allow-pass vlan 10 20` on the Huawei', 'A restart of both switches', 'LACP'],
      answer: 1,
      explanation: 'A Huawei trunk carries VLAN 1 only until it is told otherwise. The Cisco lets every VLAN through, but one open end is not enough.',
    },
    {
      question: 'OSPF between a Juniper and a Cisco stays in ExStart. A ping with small packets works. What do you compare first?',
      options: ['The passwords of the administrators', 'The router IDs of all other routers', 'The number of VLANs', 'The MTU, and how each side counts it'],
      answer: 3,
      explanation: 'In ExStart the routers tell each other their MTU. Junos counts the Ethernet header, Cisco does not, so 1514 on the Juniper equals 1500 on the Cisco. Area, mask and timers were right, or the two would not even have become neighbours.',
    },
    {
      question: 'A Cisco with a static route and an OSPF route to the same network is replaced by a Huawei. All lines were translated. Which way does the traffic take afterwards?',
      options: ['The OSPF route, because 10 beats 60', 'The static route, as before', 'Both, half and half', 'None, the two cancel each other out'],
      answer: 0,
      explanation: 'On the Cisco static (1) beats OSPF (110). On the Huawei OSPF (10) beats static (60). To get the old behaviour back, give the static route a preference below 10.',
    },
    {
      question: 'An access list with three `permit` lines moves from a Cisco to a Huawei `traffic-filter`. What changes?',
      options: ['Nothing', 'Everything is blocked now', 'What fits none of the three lines now gets through', 'The list works in the other direction'],
      answer: 2,
      explanation: 'Cisco drops what fits no line. Huawei lets it through in a `traffic-filter`. A last line that denies everything makes both behave the same.',
    },
  ],
};
