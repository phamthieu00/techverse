import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One bridge ends at the edge of the host' },
    {
      type: 'p',
      text: 'The first lesson in this building connected containers on **one** machine: namespaces, veth pairs, a bridge, and masquerading towards the world. Now `web` runs on node-a and `orders` on node-b. The pods have addresses such as 10.244.1.10 and 10.244.2.20, which exist only in the tables of the two hosts. The network between them, the **underlay**, knows 192.168.10.21 and 192.168.10.22 and nothing else. Send it a packet for 10.244.2.20 and its router throws the packet away. There are two honest solutions: teach the underlay where the pods are, or hide the pod packets from it.',
    },
    {
      type: 'table',
      head: ['', 'Routed pod network', 'Overlay (VXLAN, Geneve)'],
      rows: [
        ['Idea', 'Each host is the next hop for its own pod network', 'Pod packets travel inside UDP packets between hosts'],
        ['Underlay must know the pods', 'Yes, unless all hosts share one subnet', 'No'],
        ['Cost per packet', 'None', '50 bytes over IPv4, 70 over IPv6, and CPU time for wrapping'],
        ['How it is built', 'Static routes in one subnet (flannel `host-gw`), BGP to the switches (Calico, Cilium), cloud route tables', 'A tunnel device on every host and a table of who lives where'],
        ['What you see on the wire', 'Pod addresses', 'Host addresses, UDP 4789 or 8472'],
        ['Good for', 'Networks you control; highest throughput', 'Networks you do not control, or cannot change this week'],
      ],
    },
    {
      type: 'p',
      text: 'Mixed forms are common. Calico calls it `CrossSubnet`, flannel `DirectRouting`: hosts in the same subnet talk directly, and only traffic that has to pass a router is wrapped. Do not mask the choice with NAT. If a host masquerades pod-to-pod traffic, everything works, but the receiver sees the address of the host. Logs lose their meaning, and a network policy that allows only `web` has nothing to match on.',
    },
    { type: 'heading', text: 'VXLAN: an Ethernet frame inside a UDP packet' },
    {
      type: 'stack',
      title: 'A pod packet on the wire between two hosts, over IPv4',
      layers: [
        { label: 'Outer Ethernet, 14 bytes', detail: 'From host to host or router. Not counted in the MTU', tone: 'muted' },
        { label: 'Outer IPv4, 20 bytes', detail: '192.168.10.21 → 192.168.10.22', tone: 'accent' },
        { label: 'UDP, 8 bytes', detail: 'Destination port 4789, source port = hash of the inner flow', tone: 'accent' },
        { label: 'VXLAN, 8 bytes', detail: 'VNI 42', tone: 'warn' },
        { label: 'Inner Ethernet, 14 bytes', detail: 'MAC addresses of the two VXLAN devices, or of the pods', tone: 'primary' },
        { label: 'Inner IPv4 packet', detail: '10.244.1.10 → 10.244.2.20, at most 1450 bytes if the underlay carries 1500', tone: 'good' },
      ],
    },
    {
      type: 'bitfield',
      title: 'The VXLAN header (RFC 7348)',
      width: 32,
      fields: [
        { label: 'Flags (I = VNI is valid)', bits: 8, tone: 'warn' },
        { label: 'Reserved', bits: 24, tone: 'muted' },
        { label: 'VNI: VXLAN network identifier', bits: 24, tone: 'primary' },
        { label: 'Reserved', bits: 8, tone: 'muted' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'VNI', definition: 'The number of the virtual network. It has 24 bits, so there are about 16 million, compared with 4,094 usable VLANs. Frames of different VNIs never mix.' },
        { term: 'VTEP', definition: 'VXLAN tunnel endpoint: whoever wraps and unwraps. On Linux it is a device of type `vxlan` with the address of the host.' },
        { term: 'UDP destination port', definition: '**4789** is the number assigned by IANA. Linux is older than the assignment and uses **8472** if you do not set `dstport`. Calico uses 4789; flannel and Cilium use 8472. Your firewall must allow the right one, in both directions.' },
        { term: 'UDP source port', definition: 'A hash of the inner addresses and ports. The outer addresses are the same for all pods on two hosts, so without this trick switches with several equal paths would send everything over one of them.' },
      ],
    },
    { type: 'heading', text: 'Which host? The forwarding entries' },
    {
      type: 'p',
      text: 'A VXLAN device is not a cable with one far end. It is more like a switch with thousands of ports, and every port is a remote host. So it needs a forwarding database (FDB), just like the bridge from the first lesson, but an entry says “this MAC address lives behind **host** 192.168.10.22” instead of “behind port 3”. There are three ways to fill the table:',
    },
    {
      type: 'list',
      items: [
        '**Flood and learn over multicast.** Every VTEP joins a multicast group. Frames for unknown destinations and ARP requests go to the group, and the answer teaches the sender. This is the method of the original RFC. It needs a network that routes multicast, and most datacenters and clouds do not.',
        '**Flood and learn over a list.** An entry for the MAC address `00:00:00:00:00:00` is the default, and there may be several of them. The kernel sends one copy of each unknown frame to every host on the list. No multicast, but each question costs as many packets as you have hosts.',
        '**Programmed.** An agent on each host learns from a control plane (the Kubernetes API, etcd, or BGP with EVPN) which pods are where, and writes the entries itself. Learning is switched off. Nothing is ever flooded. This is what container networks do.',
      ],
    },
    {
      type: 'code',
      title: 'What an agent does on node-a for one other host, by hand',
      code: [
        'ip link add vxlan1 type vxlan id 42 dev eth0 local 192.168.10.21 dstport 4789 nolearning',
        'ip addr add 10.244.1.0/32 dev vxlan1',
        'ip link set vxlan1 up',
        '',
        '# 1. route: the pods of node-b are behind the VXLAN device of node-b',
        'ip route add 10.244.2.0/24 via 10.244.2.0 dev vxlan1 onlink',
        '# 2. neighbour: the MAC address of that device, so that nobody has to ask with ARP',
        'ip neigh add 10.244.2.0 lladdr 02:42:0a:f4:02:00 dev vxlan1 nud permanent',
        '# 3. FDB: the physical host on which this MAC address lives',
        'bridge fdb append 02:42:0a:f4:02:00 dev vxlan1 dst 192.168.10.22',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'With three entries per **host**, instead of one per pod, the tables stay small: a new pod on node-b changes nothing on node-a. The weak point has moved. A learned entry that is wrong goes away by itself, because Linux forgets it after 300 seconds without traffic. A programmed entry stays wrong until somebody corrects it. If the agent hangs while a host is being replaced, packets go to an address that no longer exists, and every table looks complete.',
    },
    { type: 'heading', text: 'MTU: the 50 bytes come out of your packet' },
    {
      type: 'p',
      text: 'The MTU of the underlay applies to the outer packet, so pods get **1500 − 50 = 1450**. On jumbo frames it is 8,950, and in clouds the starting value is often neither 1500 nor 9000, so look at `eth0`. A VTEP must not fragment, says the RFC, and it may silently discard fragments that it receives. In practice you have three cases. If the host routes the pod packets into the tunnel, it answers a packet that is too big with ICMP “fragmentation needed”, and Path MTU Discovery (see the OSI Gatehouse) repairs the damage as long as nobody filters it. If a plain bridge joins pods and tunnel, the bridge drops the frame without a word. And if a **switch** on the way has a smaller limit than the hosts believe, nobody can say anything either. The symptom is always the same: small answers arrive, large ones hang.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The MTU is set when the pod starts',
      text: 'Most plugins derive the pod MTU from the host’s interface when the agent starts. If you add a second tunnel, such as WireGuard between the nodes, or move to hosts with another MTU, check the calculated value. After changing it, restart the pods: the interface of a running pod keeps the old number. All hosts and all switch ports between them need the same underlay MTU, and one forgotten port is enough to break large packets for one rack.',
    },
    { type: 'heading', text: 'Checksums and offload: do not trust the first capture' },
    {
      type: 'p',
      text: 'Computing checksums for each packet is expensive, so the kernel leaves the field unfinished and lets the network card do it, for the inner packet too if the card understands VXLAN. That has two consequences. First, a capture on the **sending** host shows `cksum … (incorrect)` with `tcpdump -vv`, because it is taken before the card has done its work. This is normal. Second, when a driver, a virtual network card or the NAT code gets it wrong, the packet really does leave with a bad checksum. The receiving host then drops it without a trace in the application: `UdpInCsumErrors` in `nstat` rises, and the capture **on the receiver** says `bad udp cksum`. The usual test is `ethtool -K vxlan1 tx-checksum-ip-generic off`. If that cures the problem, keep it as a workaround and update the kernel or the driver.',
    },
    { type: 'heading', text: 'What eBPF datapaths replace' },
    {
      type: 'p',
      text: '**eBPF** lets a program run inside the kernel at defined points, checked for safety before it is loaded. Cilium and the eBPF mode of Calico attach such programs to the interfaces of host and pods. They find pods and services in eBPF maps and check policies there or in compiled code, instead of walking through chains of iptables rules, and can hand a packet directly to the right interface. That replaces kube-proxy, much of netfilter, and often the bridge. It does **not** replace the underlay: between hosts there is still a tunnel (VXLAN or Geneve) or a route, with the same MTU arithmetic. What changes for you is the toolbox. A packet that is redirected by a program never passes the chains and devices it skips, so an iptables counter at 0 and an empty capture on one interface prove nothing any more. Ask the datapath itself: `bpftool net show` lists the programs, `hubble observe --verdict DROPPED` shows Cilium’s drops with a reason.',
    },
    { type: 'heading', text: 'Debugging: two hosts, four captures' },
    {
      type: 'code',
      title: 'The same connection seen from outside and inside (tcpdump understands port 4789)',
      code: [
        'node-a# tcpdump -ni eth0 udp port 4789 and host 192.168.10.22',
        'IP 192.168.10.21.53219 > 192.168.10.22.4789: VXLAN, flags [I] (0x08), vni 42',
        'IP 10.244.1.10.40112 > 10.244.2.20.8080: Flags [S], seq 1093021, win 64860, length 0',
        '',
        'node-a# tcpdump -ni vxlan1 host 10.244.2.20',
        'IP 10.244.1.10.40112 > 10.244.2.20.8080: Flags [S], seq 1093021, win 64860, length 0',
        '',
        '# port 8472: tell tcpdump what it is looking at',
        'node-a# tcpdump -ni eth0 -T vxlan udp port 8472',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Last seen', 'Where to look', 'Command'],
      rows: [
        ['`vxlan1` on node-a, but not `eth0`', 'No FDB entry, or no route to the other host', '`bridge fdb show dev vxlan1`, `ip route get 192.168.10.22`'],
        ['`eth0` on node-a, never on node-b', 'Wrong `dst` in the FDB, firewall, or a packet that is too big', 'Compare small and large; compare `dst` with `ip addr` on node-b'],
        ['`eth0` on node-b, but not `vxlan1`', 'Different VNI or port, or a bad checksum', '`ip -d link show vxlan1` on **both** hosts, `nstat -az UdpInCsumErrors`'],
        ['`vxlan1` on node-b, but not in the pod', 'Local problem: route, forwarding, policy', 'The table in the first lesson'],
        ['Request arrives, answer does not', 'The same questions, starting from node-b', 'All of the above, in the other direction'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'An overlay separates, it does not protect',
      text: 'VXLAN has neither authentication nor encryption. Anybody who can send UDP to port 4789 of a node can inject frames into the pod network with any source address. Allow the port only between the nodes, never from outside, and use encryption between nodes (WireGuard or IPsec, which most plugins offer) when the underlay is not yours alone. The models in this building leave out Geneve, IPv6 underlays and the hardware side of offload.',
    },
  ],
  check: [
    {
      question: 'The underlay carries 1500 bytes. You set the pod MTU to 1500, the same as the hosts. What happens to VXLAN traffic between two hosts?',
      options: [
        'Nothing: the network card divides large packets itself',
        'Small packets pass; full-size ones become 1550 bytes outside and do not fit',
        'All packets are lost, because the MTU values must differ',
        'The tunnel switches to TCP',
      ],
      answer: 1,
      explanation: 'VXLAN over IPv4 adds 50 bytes to every inner packet. The outer packet is what the underlay measures, so the inner one may have at most 1450 bytes.',
    },
    {
      question: 'Pods on one particular host cannot be reached from node-a, but from every other host they can. On node-a, route, neighbour and FDB entries for that host all exist. What do you check next?',
      options: [
        'Whether the `dst` address in the FDB entry is still the address of that host',
        'Whether multicast routing is enabled on the switches',
        'Whether the pods on that host have enough memory',
        'Whether the VNI is larger than 4,094',
      ],
      answer: 0,
      explanation: 'An entry can exist and be wrong, for example after the host was replaced. Programmed entries do not expire. Multicast plays no role if the entries are programmed, and a VNI may have 24 bits.',
    },
    {
      question: 'Why does the kernel use a hash of the inner flow as the outer UDP source port?',
      options: ['To make the tunnel harder to attack', 'So that the receiver knows which pod the packet is for', 'Because port 4789 may be used by one connection only', 'So that switches with several equal paths can spread the flows between the same two hosts'],
      answer: 3,
      explanation: 'Outer addresses and destination port are identical for all pods on two hosts. Only the source port differs from flow to flow, and equal-cost multipath hashes it. The VNI and the inner headers tell the receiver where the packet belongs.',
    },
    {
      question: '`tcpdump -vv` on the sending host reports incorrect checksums on many packets, and the application works. What does it mean?',
      options: ['The network cable is faulty', 'The receiver ignores checksums', 'Normal: the card fills in the checksum after the capture point', 'VXLAN has destroyed the inner header'],
      answer: 2,
      explanation: 'With checksum offload the capture sees the packet before the card finishes it. Only a bad checksum in a capture on the receiving side is a sign of a real fault.',
    },
  ],
};
