import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'An address, not a name tag' },
    {
      type: 'p',
      text: 'An **IP address** says where a machine is in the network, so that packets can find it. It works like the address of a house: move, and you get a new one. Every network card also has a **MAC address**, set in the factory. That one works like a fingerprint: it stays the same wherever you go, and it says nothing about where you are. A network needs both. The IP address brings a packet into the right network, the MAC address brings it to the right machine there.',
    },
    {
      type: 'table',
      head: ['', 'IP address', 'MAC address'],
      rows: [
        ['Example', '`192.168.10.21`', '`02:00:0a:00:0a:01`'],
        ['Who sets it', 'the network, by DHCP or by hand', 'the manufacturer'],
        ['When you change networks', 'it changes', 'it stays'],
        ['Who reads it', 'routers', 'switches'],
        ['How far it is known', 'as far as packets travel', 'only inside its own network'],
      ],
    },
    { type: 'heading', text: 'How to read 192.168.10.21' },
    {
      type: 'p',
      text: 'An IPv4 address is one number of 32 bits. Nobody can read that, so it is written as four numbers from 0 to 255. The front part names the **network**, the rest names the **machine** in it. Where the cut is, the **subnet mask** tells: `255.255.255.0`, or `/24` for short, means that the first 24 bits are the network.',
    },
    {
      type: 'bitfield',
      title: '192.168.10.21 with the mask 255.255.255.0 (/24)',
      width: 32,
      fields: [
        { label: 'Network: 192.168.10', bits: 24, tone: 'primary' },
        { label: 'Machine: 21', bits: 8, tone: 'accent' },
      ],
    },
    {
      type: 'list',
      items: [
        '`192.168.10.0` is the name of the network itself.',
        '`192.168.10.1` to `192.168.10.254` are for machines. By habit the router gets the first one.',
        '`192.168.10.255` reaches everyone in this network.',
      ],
    },
    { type: 'heading', text: 'The question before every packet' },
    {
      type: 'p',
      text: 'Before a computer sends anything, it compares the network part of the destination with its own. If they are the same, the other machine is a neighbour: the computer asks around for its MAC address (**ARP**) and sends directly. If they differ, the packet goes to the **gateway**, the router, and the router takes it from there. This one comparison explains most of what you will see in this building.',
    },
    {
      type: 'table',
      head: ['From 192.168.10.21 to', 'Same network?', 'The frame goes to'],
      rows: [
        ['`192.168.10.50`, the printer', 'yes', 'the printer itself, through the switch'],
        ['`192.168.20.10`, the server in the same rack', 'no', 'the router, `192.168.10.1`'],
        ['`198.51.100.80`, a website', 'no', 'the router, `192.168.10.1`'],
      ],
    },
    { type: 'heading', text: 'An address never comes alone' },
    {
      type: 'terms',
      items: [
        { term: 'IP address', definition: 'Who am I in this network?' },
        { term: 'Subnet mask', definition: 'Who are my neighbours?' },
        { term: 'Gateway', definition: 'Who takes my packets out of here?' },
        { term: 'DNS server', definition: 'Whom do I ask when I only know a name?' },
      ],
    },
    {
      type: 'p',
      text: 'With any one of them missing, something strange happens. Without a gateway only neighbours answer. Without DNS, `ping 198.51.100.80` works and `www.techverse.example` does not open. Typing all four into every computer would be tedious, so machines ask for them: that is **DHCP**. Printers and servers often get a fixed address by hand, because everybody has to find them in the same place.',
    },
    {
      type: 'sequence',
      title: 'DHCP: four messages for one address',
      actors: ['New laptop', 'Router (DHCP server)'],
      messages: [
        { from: 0, to: 1, label: 'Discover: is there a DHCP server?', note: 'to everyone, because it knows nobody yet' },
        { from: 1, to: 0, label: 'Offer: 192.168.10.24, gateway, DNS' },
        { from: 0, to: 1, label: 'Request: I will take that one' },
        { from: 1, to: 0, label: 'Ack: it is yours for a while', note: 'the lease, tied to the MAC address' },
      ],
    },
    { type: 'heading', text: 'Private inside, public outside' },
    {
      type: 'p',
      text: 'There are only about four billion IPv4 addresses, far too few. So companies and homes use **private addresses** inside, and everybody uses the same ones: there are millions of machines called `192.168.1.10`. On the internet these mean nothing. When a packet leaves the building, the router puts its own **public address** in place of the private one and remembers whom the answer belongs to. That is **NAT**. From outside, the whole office looks like one machine: `203.0.113.10`.',
    },
    {
      type: 'table',
      head: ['Range', 'What it is for'],
      rows: [
        ['`10.0.0.0` to `10.255.255.255`', 'private, usually large companies and clouds'],
        ['`172.16.0.0` to `172.31.255.255`', 'private'],
        ['`192.168.0.0` to `192.168.255.255`', 'private, homes and small offices'],
        ['`169.254.x.x`', 'made up by the machine itself when no DHCP server answers'],
        ['`127.0.0.1`', 'always this very machine'],
      ],
    },
    { type: 'heading', text: 'What the address tells you when something is wrong' },
    {
      type: 'table',
      head: ['You see', 'It means', 'Look at'],
      rows: [
        ['no address and no light', 'no link', 'cable, patch panel, power'],
        ['`169.254.x.x`', 'there is a link, but nobody hands out addresses here', 'the VLAN of the port, the DHCP server'],
        ['an address from an unexpected network', 'the wrong VLAN', 'which port the cable ends in'],
        ['“address conflict”', 'two machines, one address', 'whoever typed one in by hand'],
        ['the right address, and only neighbours answer', 'the gateway is wrong or gone', 'gateway setting, router'],
        ['websites fail by name and work by address', 'DNS', 'DNS setting, DNS server'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'See your own',
      text: 'On Windows type `ipconfig` in a terminal, on Linux `ip addr`, on a Mac `ifconfig` or look under Network in the system settings. Now you can read it: which part is the network, which part is you, and who is your gateway?',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this lesson leaves out',
      text: 'Masks can cut in other places than after 8, 16 or 24 bits: the Subnetting lesson in Routing Mountain goes into that. **IPv6** has addresses of 128 bits, enough for everyone without NAT, and works alongside IPv4 in most networks today. The office in this building uses IPv4 only.',
    },
  ],
  check: [
    {
      question: 'You carry your laptop from the office to a café. Which address changes?',
      options: ['The IP address, because it belongs to the network you are in', 'The MAC address, because the network card is new', 'Both', 'Neither'],
      answer: 0,
      explanation: 'The café has another network, so you get another IP address there. The MAC address comes with the network card and stays the same. (Phones and laptops may show a random MAC address on Wi-Fi to protect your privacy, but that is a choice of the device, not of the network.)',
    },
    {
      question: 'A computer has the address `192.168.10.21` with the mask `255.255.255.0`. It wants to reach `192.168.20.10`. What does it do?',
      options: ['It sends the frame directly to the server, because both addresses start with 192.168', 'Nothing, private addresses cannot talk to each other', 'It asks the switch for the way', 'It hands the packet to its gateway, because 192.168.20 is another network'],
      answer: 3,
      explanation: 'The mask says that the first three numbers are the network. `192.168.10` and `192.168.20` differ, so this is another network, and other networks are reached through the gateway. It does not matter that the server stands in the same rack.',
    },
    {
      question: 'A computer shows the address `169.254.17.203`. What has happened?',
      options: ['It has a public address', 'It is connected, but no DHCP server answered, so it made up an address', 'The cable is broken', 'Somebody is using the same address'],
      answer: 1,
      explanation: 'Addresses that start with 169.254 are what a machine gives itself after nobody has answered its DHCP request. With a broken cable there would be no link and no address at all. Often the port is in the wrong VLAN or on a trunk.',
    },
    {
      question: 'Fifty people in an office visit the same website. Which address does the website see?',
      options: ['Fifty different private addresses', 'The MAC address of the router', 'One: the public address of the office router', 'None, because of NAT'],
      answer: 2,
      explanation: 'The router replaces every private address with its own public one. To tell the answers apart it uses a different port number for each connection.',
    },
  ],
};
