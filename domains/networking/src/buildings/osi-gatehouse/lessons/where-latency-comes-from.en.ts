import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Four things a packet waits for' },
    {
      type: 'p',
      text: '"The network is slow" can mean two different things. **Bandwidth** is how many bits per second fit through; **latency** is how long one packet takes to arrive. A truck full of disks has enormous bandwidth and terrible latency. The delay of a packet is a sum of four parts, repeated on every hop, and each part has a different cure. So the first question is always: which part is large?',
    },
    {
      type: 'table',
      head: ['Part', 'What happens', 'Size', 'What helps'],
      rows: [
        ['Propagation', 'The signal travels', '1 ms per 200 km of fibre, each way', 'Only a shorter distance'],
        ['Serialization', 'The bits are put on the link, one after the other', '1500 bytes: 12 ms at 1 Mbps, 0.12 ms at 100 Mbps, 0.012 ms at 1 Gbps', 'A faster link'],
        ['Queueing', 'The packet waits behind others for the same link', 'From nothing to seconds; changes all the time', 'Smaller or smarter queues, less load'],
        ['Processing', 'Lookups, checksums, encryption, the kernel, radio scheduling', 'Microseconds in a router, often milliseconds in Wi-Fi and mobile networks', 'Other hardware or access technology'],
      ],
    },
    {
      type: 'p',
      text: 'Light in glass covers about 200 km per millisecond, two thirds of its speed in a vacuum. A cable of 14,000 km therefore costs 140 ms per round trip before any device has done anything. That is physics, and it is the lower limit you should work out before you complain to a provider: `cable length in km / 100` is the shortest possible round trip in milliseconds. Cables take detours, so expect clearly more than the distance on the map suggests.',
    },
    { type: 'heading', text: 'A page load is a count of round trips' },
    {
      type: 'sequence',
      title: 'A first visit over TLS 1.3: three round trips before the first byte of the page, plus DNS',
      actors: ['Browser', 'Resolver', 'Server'],
      messages: [
        { from: 0, to: 1, label: 'shop.example A?', note: 'DNS, a short trip if cached' },
        { from: 1, to: 0, label: '198.51.100.80' },
        { from: 0, to: 2, label: 'SYN', note: 'TCP: round trip 1' },
        { from: 2, to: 0, label: 'SYN-ACK' },
        { from: 0, to: 2, label: 'ClientHello', note: 'TLS 1.3: round trip 2' },
        { from: 2, to: 0, label: 'ServerHello, certificate, Finished' },
        { from: 0, to: 2, label: 'GET /', note: 'HTTP: round trip 3' },
        { from: 2, to: 0, label: 'the first 14 KB', note: 'after the server has done its work' },
      ],
    },
    {
      type: 'p',
      text: 'TLS 1.2 needs one round trip more. Then comes slow start, which TCP Castle explains: a new connection may send about 14 KB, then has to wait for ACKs, then 29, then 58. A page of 180 KB takes three more round trips. In the visualization that is six round trips of 150 ms, which makes 900 ms, while pushing 180 KB through a 50 Mbps line takes 29 ms. Ten times the bandwidth saves about one percent. This is why the useful measures are the ones that remove round trips: keep connections open, use TLS 1.3 and session resumption, use QUIC (one round trip for transport and TLS together, see UDP Outpost), avoid redirects and chains of requests that depend on each other.',
    },
    {
      type: 'code',
      title: 'Where the time goes, seen by curl. All values count from the start',
      code: [
        "$ curl -so /dev/null -w 'dns      %{time_namelookup}\\ntcp      %{time_connect}\\ntls      %{time_appconnect}\\nttfb     %{time_starttransfer}\\ntotal    %{time_total}\\n' https://shop.example/",
        'dns      0.012',
        'tcp      0.162      # minus dns = 0.150: one round trip. The best RTT estimate you have',
        'tls      0.312      # minus tcp = 0.150: one more',
        'ttfb     0.522      # minus tls = 0.210: one round trip + 0.060 of server work',
        'total    0.985      # minus ttfb: the body, here mostly slow start',
      ].join('\n'),
    },
    { type: 'heading', text: 'What a closer server fixes, and what it does not' },
    {
      type: 'list',
      items: [
        '**Fixed:** the handshakes. TCP and TLS end at the nearby edge, so each of these round trips becomes short. Slow start runs on the short trip as well.',
        '**Fixed:** everything the edge has a copy of. One short round trip and the image is there.',
        '**Not fixed:** a page made for one customer. The edge has to ask the origin, so the distance is only moved to another section. A warm connection to the origin at least saves the handshakes there.',
        '**Not fixed:** the work of the server. 60 ms of database remain 60 ms.',
        '**Made worse:** an application server near the user with its database left at home. A page with 20 queries, one after the other, then pays for 20 long round trips instead of one.',
      ],
    },
    { type: 'heading', text: 'Queues: the part that changes from second to second' },
    {
      type: 'p',
      text: 'A queue forms where packets arrive faster than they can leave, and usually in one place only: at the **narrowest link** of the path. Short queues are useful, since they absorb bursts. The trouble starts with TCP. Loss-based algorithms such as CUBIC speed up until something is lost. If the device in front of the narrow link has a large buffer, nothing is lost for a long time, and the sender keeps the buffer filled. One megabyte in front of a 20 Mbps uplink is **400 ms** of waiting, for everybody: the call, the DNS query, the first SYN of a page. This is **bufferbloat**. The line is not broken, its bandwidth is fully delivered, and a speed test shows an excellent number.',
    },
    {
      type: 'p',
      text: '**Jitter** is the variation of the delay. A video call sends a packet every few milliseconds and must play them at the same pace, so the receiver holds each one back in a **jitter buffer**. If a packet comes later than the buffer allows, it is as good as lost. A larger buffer hides more variation and adds delay to every word. Up to about 150 ms from mouth to ear people hardly notice; at several hundred they talk over each other. Downloads do not care about jitter at all, which is why one line can seem perfect to one person and unusable to another.',
    },
    { type: 'heading', text: 'Active queue management' },
    {
      type: 'terms',
      items: [
        { term: 'CoDel', definition: 'Watches how long packets wait, not how many there are. If the waiting time stays above 5 ms (`target`) for 100 ms (`interval`), it drops one packet, then further ones at growing frequency, until the senders slow down. Bursts pass untouched. (RFC 8289)' },
        { term: 'fq_codel', definition: 'Divides the traffic into flows (1024 queues) and serves them in turns, with CoDel on each. A flow that sends little finds its queue empty and goes ahead, so voice, DNS and SYNs overtake a bulk upload without any marking. Many Linux distributions use it by default. (RFC 8290)' },
        { term: 'CAKE', definition: 'Flow queueing with CoDel and a built-in shaper: `bandwidth` limits the rate, `overhead` accounts for the framing of the line, and hosts share fairly, not only flows. With `nat` it sees the real hosts behind an address translation.' },
        { term: 'ECN', definition: 'Marks a packet instead of dropping it, if both ends agreed on that. The sender slows down and nothing has to be sent again.' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A queue discipline only works where the queue is',
      text: 'The router talks to the modem at 1 Gbps, the modem to the line at 20 Mbps. So the queue forms in the modem, and fq_codel on the router watches an empty one. You must first **take over the queue**: let the router send slightly slower than the line, at about 95%. Then the queue is in the router. Shape a line whose real rate changes, such as mobile or a crowded cable network, according to the rate you really get, not the one in the contract. For downloads the same trick works less exactly, because the packets have already crossed the narrow link when you see them; go lower there, 85 to 90%.',
    },
    {
      type: 'code',
      title: 'On the router: 20 Mbps up, 100 Mbps down. The incoming side is redirected to a virtual interface',
      code: [
        'tc qdisc replace dev eth0 root cake bandwidth 19mbit overhead 22 nat',
        '',
        'ip link add ifb-wan type ifb && ip link set ifb-wan up',
        'tc qdisc add dev eth0 handle ffff: ingress',
        'tc filter add dev eth0 parent ffff: matchall action mirred egress redirect dev ifb-wan',
        'tc qdisc replace dev ifb-wan root cake bandwidth 88mbit overhead 22 nat ingress',
        '',
        'tc -s qdisc show dev eth0      # during an upload, "backlog" is above zero: the queue is here now',
      ].join('\n'),
    },
    { type: 'heading', text: 'Measuring without fooling yourself' },
    {
      type: 'table',
      head: ['Tool', 'Shows', 'Careful'],
      rows: [
        ['`ping`, idle and under load', 'The round trip and its variation. The difference between the two is queueing', 'A test on an idle line never finds bufferbloat. Load the line at the same time'],
        ['`mtr -rwn -c 100`', 'Delay and loss up to each hop', 'Intermediate hops answer when they have time, or not at all'],
        ['`curl -w`', 'DNS, TCP, TLS, first byte, total', 'A single run is an anecdote; repeat, and look at the slow ones'],
        ['`ss -ti`', '`rtt` against `minrtt` for a real connection', 'Shows your own queue too: TCP Castle reads it in detail'],
      ],
    },
    {
      type: 'code',
      title: 'An mtr report that looks terrible and is fine',
      code: [
        '$ mtr -rwn -c 100 198.51.100.40',
        'HOST: office-pc                Loss%   Snt   Last    Avg   Best   Wrst  StDev',
        '  1.|-- 192.168.10.1            0.0%   100    0.4    0.5    0.4    0.9    0.1',
        '  2.|-- 203.0.113.1            80.0%   100    8.1    8.3    7.4   11.0    0.7   # answers 1 in 5',
        '  3.|-- 203.0.113.77            0.0%   100   61.0   58.2   12.1   96.4   21.7   # slow to answer',
        '  4.|-- 198.51.100.40           0.0%   100   24.1   24.3   23.8   26.0    0.4   # what counts',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Routers forward packets in hardware, and write the "time exceeded" replies that `mtr` relies on with a slow processor, at low priority and usually with a **rate limit**. A Linux router by default sends at most one such error per second to the same destination (`net.ipv4.icmp_ratelimit = 1000`), while echo replies are not limited. So follow two rules. **Loss is real only if it continues** to the last hop: here all packets that got past hop 2 are still there at hop 4. **Delay is real only if it stays**: hop 3 is slow to answer, not slow to forward, since hop 4 behind it is faster. Finally, the way back can be a different one, and none of the lines shows it. If delay really rises at one hop, run `mtr` from the other end as well before you accuse a provider. With `-T -P 443` it sends TCP SYNs instead of ICMP, which often gets past filters.',
    },
  ],
  check: [
    {
      question: 'Users in Sydney load a page from a server in Frankfurt. TTFB is 700 ms, of which 60 ms is server work. The team wants to move from 1 Gbps to 10 Gbps at the server. What will users notice?',
      options: [
        'TTFB falls to about 70 ms, because packets leave ten times faster',
        'Practically nothing: the time is spent on round trips over the distance, and bandwidth does not shorten them',
        'TTFB halves, because serialization happens in both directions',
        'It gets slower, because larger windows need more round trips',
      ],
      answer: 1,
      explanation: 'At 1 Gbps a full packet takes 0.012 ms to serialize. The 640 ms are DNS, TCP, TLS and HTTP round trips over many thousand kilometres. Fewer round trips or a shorter distance would help.',
    },
    {
      question: 'A Linux router with fq_codel stands in front of a modem that uploads at 20 Mbps. During uploads, calls break up. `tc -s qdisc` shows `backlog 0b` and no drops. What does that tell you?',
      options: [
        'fq_codel is working perfectly, so the fault is in the call software',
        'The upload does not go through this router',
        'The line is losing packets, because the router is not',
        'The queue is not in the router but behind it, so fq_codel has nothing to manage until the router sends slower than the modem',
      ],
      answer: 3,
      explanation: 'The port to the modem runs at 1 Gbps, so nothing queues there. The packets wait in the modem’s own buffer. A shaper slightly below the rate of the line moves the queue into the router.',
    },
    {
      question: 'An `mtr` report shows 70% loss at hop 5 and 0% at hops 6 to 9, where hop 9 is the destination. What is going on?',
      options: [
        'Hop 5 limits how many ICMP replies it sends; the traffic itself passes without loss',
        'Hop 5 loses 70% of your packets, and later hops repair the loss',
        'The route changes and hop 5 is used only sometimes, so hop 9 cannot be trusted',
        'The packets are too large for hop 5',
      ],
      answer: 0,
      explanation: 'Whatever arrives at hop 9 has gone through hop 5. If hop 9 receives everything, hop 5 forwarded everything. It only answered few of the probes itself.',
    },
    {
      question: 'You move the application servers next to your users on another continent and leave the database where it was. A page runs 15 queries, one after the other. What happens?',
      options: [
        'Pages become faster, because users are nearer to the application',
        'Nothing changes, because the total distance is the same',
        'Pages become slower, because each query now pays for a long round trip that the user paid only a few times before',
        'Only the first page is slow, because the queries are cached',
      ],
      answer: 2,
      explanation: 'Before, the long distance was crossed a few times per page: the handshakes and the request. Now it is crossed 15 times in a row. Keep things that talk often close together, and put the distance where the fewest round trips are.',
    },
  ],
};
