import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Permission comes before the first packet' },
    {
      type: 'p',
      text: 'Every intrusion starts with looking: which machines exist, which doors they have, what stands behind each door. Every penetration test starts one step earlier, with a piece of paper. It names the systems that may be tested (the **scope**), the dates, the methods that are allowed, and somebody to call when a server falls over. The techniques in this lesson are the same in both cases. The paper is the difference.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Only scan what you own or have written permission to test',
      text: 'Accessing a computer without authorisation is a crime almost everywhere: the Computer Fraud and Abuse Act in the United States, the Computer Misuse Act in the United Kingdom, Article 289 of the Penal Code in Vietnam. A port scan alone sits in a grey area in some countries, but it can still breach the terms of your provider and will be read as preparation for an attack. Practise on your own machines and in labs such as this one, where the scan never leaves your browser.',
    },
    { type: 'heading', text: 'Passive reconnaissance: what is public already' },
    {
      type: 'p',
      text: 'Much can be learned without sending a single packet to the target. These sources are public by design, so the owner cannot close them. The owner can look first.',
    },
    {
      type: 'table',
      head: ['Source', 'What it gives away', 'What the owner can do'],
      rows: [
        ['Certificate transparency logs', 'Every host name that ever received a public TLS certificate, including `staging` and `vpn-old`', 'Compare them with the inventory; use a wildcard certificate where a name itself is sensitive'],
        ['DNS and archived DNS data', 'Mail and cloud providers, addresses that were used in the past', 'Remove records of retired systems, and retire the systems too'],
        ['Code hosting and package registries', 'Internal host names, keys that were committed once and deleted later', 'Scan repositories for secrets and rotate whatever was ever pushed'],
        ['Search engines and internet-wide scanners', 'Admin pages, open databases, banners collected weeks ago', 'Search for your own addresses regularly'],
        ['Job adverts and staff profiles', 'The products in use, and who administers them', 'Little; assume it is known'],
      ],
    },
    { type: 'heading', text: 'Active reconnaissance: how a port answers' },
    {
      type: 'p',
      text: 'A TCP connection opens with three packets: SYN, SYN-ACK, ACK. A **SYN scan** (`nmap -sS`) sends only the first one to each port and reads the reply. If a SYN-ACK comes back, the scanner answers with RST instead of completing the connection.',
    },
    {
      type: 'sequence',
      title: 'Three ports, three answers',
      actors: ['scanner', 'firewall', 'server'],
      messages: [
        { from: 0, to: 2, label: 'SYN to 443' },
        { from: 2, to: 0, label: 'SYN-ACK: open', note: 'a process listens' },
        { from: 0, to: 2, label: 'SYN to 3000' },
        { from: 2, to: 0, label: 'RST-ACK: closed', note: 'nothing listens on this address' },
        { from: 0, to: 1, label: 'SYN to 6379', note: 'dropped, no reply: filtered' },
      ],
    },
    {
      type: 'table',
      head: ['State', 'What came back', 'What it means'],
      rows: [
        ['`open`', 'SYN-ACK', 'A process accepts connections on this address and port'],
        ['`closed`', 'RST', 'The packet reached the host, but no process listens there'],
        ['`filtered`', 'Nothing, even after a retry, or an ICMP “administratively prohibited”', 'Something on the way discards the probe; whether a service is behind it stays unknown'],
      ],
    },
    {
      type: 'p',
      text: 'A firewall that **rejects** answers with an RST or an ICMP error, which is kinder to your own users: a wrong port fails at once instead of hanging. One that **drops** stays silent, which slows a scan down. Neither is a substitute for closing the service.',
    },
    { type: 'heading', text: 'Versions, and what they do not tell you' },
    {
      type: 'code',
      title: 'nmap -sV asks each open port what it is',
      code: [
        '$ nmap -sV -p 22,80,443,6379 192.0.2.20',
        'PORT     STATE    SERVICE     VERSION',
        '22/tcp   open     ssh         OpenSSH 9.6p1 Ubuntu 3ubuntu13.5 (Ubuntu Linux; protocol 2.0)',
        '80/tcp   open     http        nginx 1.24.0 (Ubuntu)',
        '443/tcp  open     ssl/http    nginx 1.24.0 (Ubuntu)',
        '6379/tcp open     redis       Redis key-value store 7.0.15',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'A product and a version number can be looked up in vulnerability databases, which is why scanners collect them. Read the result with care in both directions. Distributions such as Ubuntu and Debian **backport** fixes: the package keeps its old upstream version while the flaw is already gone, so a scanner reports a false alarm. And hiding the number with `server_tokens off` removes the hint, not the flaw. An attacker can simply try the exploit. Patch first, tidy the banner second.',
    },
    { type: 'heading', text: 'Shrinking the attack surface' },
    {
      type: 'p',
      text: 'The **attack surface** is everything a stranger can talk to. What does not answer cannot be exploited, so the cheapest defence is to have less of it. Work through one server in this order:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**List what listens.** `ss -tlnp` shows every listening TCP socket with its address and its process. If nobody knows what a process is for, that is a finding.',
        '**Remove what nobody needs.** `systemctl disable --now` is stronger than any rule about who may reach it.',
        '**Bind the rest as narrowly as possible.** A cache used only by the application on the same machine belongs on `127.0.0.1`, not on `0.0.0.0`.',
        '**Drop by default in the firewall,** then allow each port from the addresses that need it.',
        '**Scan yourself from outside.** The configuration shows what you intended. The scan shows what is true.',
      ],
    },
    {
      type: 'code',
      title: 'Two layers for one service',
      code: [
        '# /etc/redis/redis.conf: not on the network at all',
        'bind 127.0.0.1',
        'protected-mode yes',
        '',
        '# ufw: nothing comes in unless a rule says so',
        'ufw default deny incoming',
        'ufw allow 80,443/tcp',
        'ufw allow from 10.10.5.2 to any port 22 proto tcp',
        'ufw enable',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Why both layers',
      text: 'Firewalls get switched off during maintenance, and rules get copied to the wrong host. Services get reinstalled with their defaults. Each layer covers for the day the other one fails, and setting both costs a few lines.',
    },
    { type: 'heading', text: 'You cannot close a door you do not know about' },
    {
      type: 'p',
      text: 'Many break-ins do not happen on the well-kept main server but on the one next to it: a test system from last year, a demo for a customer, a machine whose owner has left. An **inventory** answers three questions for each system: what is it for, who looks after it, and when does it go away. Because people forget to update inventories, compare yours automatically with sources that do not forget: the cloud provider\'s API, the DNS zone, and the certificate logs.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Scope', definition: 'The systems, dates and methods an authorised test may cover. Anything outside it is off limits, even if it is one command away.' },
        { term: 'Banner', definition: 'Text a service sends about itself, such as `SSH-2.0-OpenSSH_9.6p1` or an HTTP `Server` header.' },
        { term: 'Certificate transparency', definition: 'Public, append-only logs of issued TLS certificates (RFC 9162). They exist so that wrongly issued certificates are noticed, and they list host names as a side effect.' },
        { term: 'Attack surface', definition: 'All the points where somebody without trust can send input to a system: ports, pages, forms, APIs, and people.' },
      ],
    },
  ],
  check: [
    {
      question: 'A scan reports port 6379 as filtered. What do you know?',
      options: [
        'Redis is not installed on the server',
        'Redis is running, but it asks for a password',
        'Something discards the probes; whether a service runs behind it is unknown',
        'The port is closed, and the host said so',
      ],
      answer: 2,
      explanation: 'Filtered means that no usable answer came back. A closed port answers with an RST. Silence says that a filter is in the way, and nothing about what is behind it.',
    },
    {
      question: 'Redis is used only by the shop application on the same server. What is the strongest simple setting?',
      options: [
        'Bind it to 127.0.0.1 and also leave its port out of the firewall rules',
        'Leave it on 0.0.0.0 and move it to an unusual port',
        'Leave it on 0.0.0.0 and hide the version number',
        'Bind it to the public address, but only allow it during office hours',
      ],
      answer: 0,
      explanation: 'On loopback the socket does not exist for the network at all, whatever the firewall does. An unusual port is found by scanning all 65,535 ports, which takes minutes, and a hidden version number does not close anything.',
    },
    {
      question: 'A scanner flags OpenSSH 9.6p1 on an up-to-date Ubuntu server because of a flaw that upstream fixed in 9.8. What is the sensible first step?',
      options: [
        'Compile the newest OpenSSH by hand',
        'Change the banner so that the scanner stops complaining',
        'Take the server offline immediately',
        'Check in the distribution\'s security notices whether the fix was backported to the installed package',
      ],
      answer: 3,
      explanation: 'Distributions fix flaws without changing the upstream version, so the banner alone proves nothing. The package changelog or the security notice does. Editing the banner would hide the question, not answer it.',
    },
    {
      question: 'Which source would reveal a forgotten host name even though its DNS record was deleted last month?',
      options: [
        'The firewall log of the main web server',
        'The certificate transparency logs',
        'The robots.txt of the main site',
        'A port scan of the main web server',
      ],
      answer: 1,
      explanation: 'The logs are append-only: a name that ever received a public certificate stays listed. That makes them useful to attackers, and just as useful for checking your own inventory.',
    },
    {
      question: 'During an authorised test of 192.0.2.0/28 you find a link to a partner\'s server at 203.0.113.9 that looks badly configured. What do you do?',
      options: [
        'Run a quick scan, since the client will want to know',
        'Leave it alone, and tell your contact that the partner may have a problem',
        'Test it only at night, so that nobody is disturbed',
        'Send the partner a screenshot from inside the server as proof',
      ],
      answer: 1,
      explanation: 'The client can only authorise tests of its own systems. A partner\'s server is outside the scope, whatever it looks like. Note what you saw without touching it and let the contact pass it on.',
    },
  ],
};
