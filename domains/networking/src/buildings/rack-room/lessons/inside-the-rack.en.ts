import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One cabinet, one company' },
    {
      type: 'p',
      text: 'Behind some door in almost every office stands a cabinet full of flat boxes. It is called a **rack**. Everything in it is 19 inches wide, so that it fits every rack in the world, and its height is counted in **units**: 1U is 44.45 mm. All the network cables of the building end here, and so does the fibre from the street. Whoever understands this cabinet understands the network of the company.',
    },
    {
      type: 'stack',
      title: 'The rack in this building, from top to bottom',
      layers: [
        { label: 'Fibre modem (ONT)', detail: 'light from the street becomes electrical signals', tone: 'muted' },
        { label: 'Router and firewall', detail: 'the way out, and the guard at the door', tone: 'warn' },
        { label: 'Core switch', detail: 'the junction where everything meets', tone: 'primary' },
        { label: 'Patch panel', detail: 'the far end of every cable in the walls', tone: 'muted' },
        { label: 'Access switches 1 and 2', detail: 'one port for each device in the office', tone: 'primary' },
        { label: 'Server and storage', detail: 'accounting, telephony, DNS, recordings', tone: 'accent' },
        { label: 'Battery unit (UPS)', detail: 'keeps all of the above alive in a power cut', tone: 'good' },
      ],
    },
    { type: 'heading', text: 'From the desk to the switch' },
    {
      type: 'p',
      text: 'No computer is wired straight to the switch. The cables in the walls stay where they are for decades, so they end in something solid on both sides: a **wall socket** in the office and a hole in the **patch panel** in the rack. Socket 7 and hole 7 are two ends of the same cable. What people move around are short, cheap **patch cables**.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Desk cable**: from the computer to the wall socket.',
        '**Cable in the wall**: from the socket to the patch panel. Nobody ever touches it.',
        '**Patch cable**: from the hole in the panel to a port on the switch. This one decides which network the socket belongs to.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'A dead socket is usually not broken',
      text: 'If a laptop shows no link at a wall socket, the most common reason is that nobody has connected that hole of the patch panel to a switch. The patch panel has no electronics and no lights. It cannot tell you.',
    },
    { type: 'heading', text: 'Who decides what' },
    {
      type: 'table',
      head: ['Device', 'What it reads', 'What it decides'],
      rows: [
        ['Patch panel', 'nothing', 'nothing: it is a row of sockets'],
        ['Switch', 'the MAC address of the receiver', 'out of which port the frame goes'],
        ['Router', 'the IP address of the receiver', 'into which network the packet goes, and whether it may'],
        ['Fibre modem', 'nothing', 'nothing: it turns light into electricity and back'],
        ['Wi-Fi access point', 'the MAC address of the receiver', 'whether a frame goes into the air or into the cable'],
      ],
    },
    { type: 'heading', text: 'VLANs: several networks in one switch' },
    {
      type: 'p',
      text: 'Cameras, guests and accounting should not be able to reach each other just because they share a switch. So each port is given a **VLAN**, a number that stands for a separate network. An **access port** belongs to one VLAN; the device on it knows nothing about that. A **trunk port** carries all of them through one cable, and each frame wears a small tag with its VLAN number. Between switches, to the router and to the access point you need a trunk. To a computer you need an access port.',
    },
    {
      type: 'table',
      head: ['VLAN', 'Addresses', 'Who', 'May start a conversation with'],
      rows: [
        ['10', '`192.168.10.x`', 'office computers, printer, staff Wi-Fi', 'everything'],
        ['20', '`192.168.20.x`', 'server and storage', 'everything'],
        ['30', '`192.168.30.x`', 'phones', 'servers and the internet'],
        ['40', '`192.168.40.x`', 'cameras', 'servers only'],
        ['50', '`192.168.50.x`', 'guests', 'the internet only'],
      ],
    },
    { type: 'heading', text: 'A cable goes in' },
    {
      type: 'p',
      text: 'First the two ends agree on a speed and the **link light** comes on. That is only electricity: no address exists yet. Then the computer calls out to everyone in its VLAN and asks for an address, and the router answers. Within a second or two the machine is online.',
    },
    {
      type: 'sequence',
      title: 'What happens after the light comes on',
      actors: ['Laptop', 'Switch', 'Router'],
      messages: [
        { from: 0, to: 1, label: 'link', note: 'the light goes green' },
        { from: 0, to: 2, label: 'Is there a DHCP server?', note: 'the switch passes it to every port of the VLAN' },
        { from: 2, to: 0, label: 'You may have 192.168.10.24' },
        { from: 0, to: 2, label: 'I will take it' },
        { from: 2, to: 0, label: 'It is yours' },
      ],
    },
    { type: 'heading', text: 'A cable comes out' },
    {
      type: 'p',
      text: 'How much stops working depends on how much was behind that cable. In the experiments of this building you can pull every one of these and watch.',
    },
    {
      type: 'table',
      head: ['Pulled out', 'Who notices', 'Why'],
      rows: [
        ['The patch cable of one desk', 'one person', 'one cable is one device'],
        ['A fibre between two switches', 'nobody, after a short pause', 'the switches form a ring, and the third fibre takes over'],
        ['The cable between router and core', 'everybody, except for printing', 'machines in the same network still reach each other through the switch'],
        ['The fibre to the street', 'whoever needs the internet', 'everything inside the building goes on'],
        ['The patch cable of the access point', 'everyone on Wi-Fi', 'it loses the network and its electricity at the same time'],
      ],
    },
    { type: 'heading', text: 'Electricity through the network cable' },
    {
      type: 'p',
      text: 'Phones, cameras and access points often have no power adapter. The switch feeds them through the network cable: **Power over Ethernet**, PoE. It first tests whether the other side can take power at all, so a laptop comes to no harm. Depending on the standard a port gives 15.4 W (802.3af), 30 W (802.3at) or up to 90 W (802.3bt), and the whole switch has a budget. The rack itself hangs on a **UPS**, a battery. So in a power cut the desktop computers go dark, and the phone on the wall still rings.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The office is a simulation: every frame, lease and MAC table is worked out, nothing is scripted. Time is not to scale. A frame needs microseconds in reality and a fraction of a second here. Spanning Tree settles at once instead of exchanging messages, and only one router and one battery stand in the rack, where a larger company would have two of each.',
    },
  ],
  check: [
    {
      question: 'A new colleague plugs a laptop into wall socket 8. No light comes on. The laptop and the cable are fine. What do you check first?',
      options: ['The DHCP server', 'Whether hole 8 of the patch panel is connected to a switch', 'The IP address of the laptop', 'The internet connection'],
      answer: 1,
      explanation: 'No light means no link, so it is about cables and power, not about addresses. A wall socket is only the end of a cable. Its other end is a hole in the patch panel, and if nothing is plugged in there the socket is dead.',
    },
    {
      question: 'The router fails. The computers and the printer are in the same VLAN. What still works?',
      options: ['Printing, because frames inside one network only need the switch', 'Nothing at all', 'Websites, but no printing', 'Everything, because the switch takes over from the router'],
      answer: 0,
      explanation: 'Inside one network the switch delivers frames by MAC address, and the router is not involved. Anything in another network, whether that is a server in the same rack or a website, needs the router.',
    },
    {
      question: 'Which kind of port does a Wi-Fi access point need when it offers one network for staff and one for guests?',
      options: ['An access port in the staff VLAN', 'An access port in the guest VLAN', 'The console port of the router', 'A trunk port, so that frames of both VLANs can use the same cable'],
      answer: 3,
      explanation: 'Two networks through one cable have to be told apart, and that is what the tags on a trunk are for. On an access port the access point would light up, but its tagged frames would be dropped.',
    },
    {
      question: 'The power goes out. The desk phone still works, the computer next to it does not. Why?',
      options: ['Phones use less electricity', 'The phone uses the mobile network', 'The switch feeds the phone through the network cable, and the switch runs on the battery in the rack', 'The phone is on another VLAN'],
      answer: 2,
      explanation: 'With PoE the electricity of the phone comes from the switch, and the switch hangs on the UPS. The computer gets its electricity from the wall, and that is gone.',
    },
  ],
};
