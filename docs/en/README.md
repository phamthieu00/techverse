# TECHVERSE documentation

TECHVERSE is an interactive engineering learning universe: **Explore. Understand. Build.** Every engineering domain is an island on one illustrated world map. You fly to an island, open a building, and learn its topic through four modes: theory, a step-by-step visualization, a hands-on lab, and a troubleshooting challenge.

This folder is mirrored in Vietnamese under [`../vi`](../vi/README.md). The two trees must have the same files and the same section structure; a test enforces it (see [development](development.md#documentation)).

## Contents

| Document | What it covers |
|---|---|
| [Architecture](architecture.md) | Packages, the domain contract, traces, the learning shell, progress and sync, the API |
| [Networking simulator](networking-simulator.md) | How the packet engine, the office of the Rack Room, the Network Studio and the consoles of the Console Hall work, what they model faithfully and what they simplify |
| [Authoring a domain](domain-authoring.md) | Adding an island, a building, a unit, a lab or a challenge |
| [Design decisions](decisions.md) | Twelve short architecture decision records |
| [Development](development.md) | Setup, commands, the local stack, testing, conventions |
| [Limitations](limitations.md) | What this release does not do, and known rough edges |

## The product in one page

**World → island → district → building → unit.** The homepage is the world map. Each island belongs to one domain and is split into districts; each district holds buildings; each open building holds units. A unit is one of four kinds:

| Kind | What the learner does |
|---|---|
| Theory | Reads a structured lesson (prose, diagrams, tables, callouts) and passes a short knowledge check |
| Visualization | Plays a simulated scenario step by step: topology, ladder diagram, timeline and a packet inspector |
| Lab | Changes parameters (toggles, tables of routes or rules, numbers), runs the simulation and is checked against expected results |
| Challenge | Gets a broken system, runs diagnostic commands whose output is computed from it, applies fixes and is scored |

**Nine territories.** All nine islands are open, with 81 buildings and 626 units between them. Networking Island has fourteen buildings and 114 units. Ten of the buildings (OSI Gatehouse, TCP Castle, UDP Outpost, DNS Harbor, HTTP Exchange, Routing Mountain, TLS Lighthouse, Firewall Bastion, Load Balancer Plaza, Linux Networking Workshop) are backed by a deterministic packet simulator, with small models beside it for subjects it does not cover, such as BGP, WireGuard and DNSSEC. The eleventh is the IPv6 Lookout. The Rack Room and the Network Studio run live, and the Console Hall has simulated consoles; all three are described below. DevOps, Linux, Cloud, Security, Backend, Data and AI have eight buildings each that follow one pattern: a set is a theory lesson, a visualization, a lab and a challenge. The seven older buildings of an island have two sets, an introduction and a deeper one, and the newest has one, which makes 60 units per island and 420 across the seven. They run on small models written for each building. DevOps has three more buildings, also described below.

**The Rack Room** on Networking Island shows the network of a small company in one picture: fibre modem, router with firewall, core switch, patch panel, two access switches, server, storage and battery in the rack, and an office with computers, a phone, a printer, a camera, Wi-Fi and a free laptop. The learner drags cables from hole to hole. Every machine shows its IP address, people show what stopped working for them, and coloured dots show the frames on the cables. Its seven units are two lessons (what each box in the rack does, and what an IP address is), a set of seven experiments with a guess before each one, two labs (the first patch cable, and wiring an empty rack) and two scored challenges (four faults on a Monday morning, and a loop that drowns the network).

**The Network Studio**, next to the Rack Room, has no office of its own: the learner builds one. A palette holds 17 kinds of devices, from the provider's line through routers, firewalls and switches of several sizes to laptops, phones, cameras and servers, and a design may hold as many of each as the learner likes. Forms add a whole department or a branch at once, and six finished designs are there to start from, from a café to an enterprise with more than 300 machines. The network runs while it is being built, with VLANs, DHCP, Wi-Fi with several names, NAT, firewall rules, VPN tunnels, static routes and OSPF. Its six units are a lesson (how a network grows from one room to a company), a free studio where designs are kept in the browser, two labs (a first department, and a second office that has to be joined to the first) and two scored challenges (two companies with the same addresses become one, and forty new people start on the same day).

**The Console Hall** on Networking Island is the place to practise configuring by hand. The learner sits at the console of switches, routers and firewalls of five manufacturers and types what they would type there: Cisco IOS XE, Huawei VRP, Juniper Junos, MikroTik RouterOS and Fortinet FortiOS. The consoles are simulated, because the systems themselves may not be passed on. Each device still keeps a configuration in its own language, has the defaults of the original and refuses a line the way the original does, and the network behind it is worked out from what was typed. Beside the console are a drawing of the network, checks that are repeated after every change, and a phrase book that says the same thing in all the languages. The fourteen units are two lessons (one task in five languages, and the places where manufacturers disagree), six labs (a first login on all five, a small office on Cisco and the same office on Huawei, commits and rollback on Juniper, a branch on one MikroTik, a FortiGate at the edge) and six scored challenges from daily work: a Huawei switch that replaced a Cisco overnight, OSPF neighbours that never become full, two cores that both claim the gateway, two providers and a backup line that does not take over, an IPsec tunnel between a FortiGate and a MikroTik, and a new VLAN across three brands on a Friday afternoon without disturbing anybody.

**The Operations Deck** on DevOps Island has two buildings and 21 units, and both work on the same simulated production cluster: three control-plane nodes, four workers, networking, storage, certificates, monitoring, and an online shop with customers. In the Command Deck the learner practises Docker, `kubectl` and Helm in nine guided labs and one scored challenge: releases and rollback, configuration, networking, data, node maintenance. In the Production Ops Room a pager reports what customers notice, and the learner finds the cause, repairs it and closes the page. There are 32 incidents in seven areas, a drill range to take them one at a time, and six scored shifts.

**The System Assembly Hall** on DevOps Island answers how a complete modern system is put together and how much it carries. The learner starts with one server and adds parts from a catalogue of 24, on-premises or in the cloud. Every change shows at once in the picture and in the numbers: requests per second the design carries, the part that gives way first, answer times, monthly cost, purchase, delivery time. Each part shows its real configuration (`haproxy.cfg`, `patroni.yml`, Terraform and so on), computed from the current design. The twelve units are three lessons, a comparison of both sides at five sizes from one server to a whole country, one order followed from end to end, two guided labs, an open workshop and four scored challenges, in which the design has to live through a day of crowds, bots and breakdowns.

**Hacking Island** has eight buildings and 59 units. Seven of them teach one stage or one target of an intrusion each, always together with the control that stops it. The eighth is the Hacker Room: a 3D room with a terminal, where the learner works through five jobs on a small simulated network. Each job attacks first (the last one investigates somebody else's intrusion), then repairs the same machines, and ends with a check that the way in is really closed.

**Bridges and missions.** Islands are joined by bridges that explain how two domains relate (for example, Networking ↔ Security: firewalls, TLS). The flagship mission, *Deploy a Production-ready Backend API*, is a route of six steps (15 units) across six islands; its progress is drawn on the map.

**Bilingual.** Everything the learner reads exists in English and Vietnamese. The language follows the browser until the learner picks one.

**Offline first.** The app works fully without the API: progress lives in the browser. When the API is configured, progress syncs to Postgres and to the learner's other open sessions in real time.
