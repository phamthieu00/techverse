import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What TCP promises, and what it does not' },
    {
      type: 'p',
      text: 'IP delivers packets on a best-effort basis: they can be lost, duplicated or arrive out of order. **TCP** builds something far more comfortable on top: a **reliable, ordered byte stream** between two programs. Every byte you write comes out at the other end exactly once and in the same order, or the connection fails with an error. What TCP does **not** promise matters just as much:',
    },
    {
      type: 'list',
      items: [
        '**No message boundaries.** TCP carries bytes, not messages. Two `send()` calls of 50 bytes can arrive as one read of 100 bytes, or as three reads. The application protocol has to mark where a message ends.',
        '**No timing guarantee.** A lost segment holds back everything behind it until it has been retransmitted (head-of-line blocking). Reliable does not mean fast.',
        '**No proof of processing.** An acknowledgement says the kernel on the other side received the bytes, not that the application read them or acted on them.',
        '**No security.** Nothing is encrypted or authenticated. That is the job of TLS, which runs on top of TCP.',
      ],
    },
    {
      type: 'p',
      text: 'A **port** is a 16-bit number that names one socket on a host. A server listens on a well-known port (`443` for HTTPS); the client picks a temporary **ephemeral port** for its own side. A connection is identified by the **4-tuple** of source address, source port, destination address and destination port, for example `192.168.10.20:51514 → 198.51.100.80:443`. Because the whole tuple is the key, one listening port can serve thousands of connections at once: each one differs in client address or client port.',
    },
    {
      type: 'bitfield',
      title: 'TCP header: 20 bytes without options. Offset (data offset) is the header length in 32-bit words.',
      width: 32,
      fields: [
        { label: 'Source port', bits: 16, tone: 'primary' },
        { label: 'Destination port', bits: 16, tone: 'primary' },
        { label: 'Sequence number', bits: 32, tone: 'accent' },
        { label: 'Acknowledgement number', bits: 32, tone: 'accent' },
        { label: 'Offset', bits: 4, tone: 'muted' },
        { label: 'Reserved', bits: 4, tone: 'muted' },
        { label: 'Flags', bits: 8, tone: 'warn' },
        { label: 'Window', bits: 16, tone: 'good' },
        { label: 'Checksum', bits: 16, tone: 'muted' },
        { label: 'Urgent pointer', bits: 16, tone: 'muted' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'SYN', definition: 'Synchronise. Opens a connection and announces the initial sequence number of the sender.' },
        { term: 'ACK', definition: 'The acknowledgement number field is valid. Set on every segment except the very first SYN.' },
        { term: 'FIN', definition: 'The sender has finished sending. The opposite direction may stay open.' },
        { term: 'RST', definition: 'Reset. Abort at once: there is no such connection, or it has to be torn down now.' },
        { term: 'PSH', definition: 'Push. Hand the data to the application without waiting for more.' },
        { term: 'CWR, ECE, URG', definition: 'Congestion signalling (ECN) and the rarely used urgent pointer. They seldom matter when troubleshooting.' },
      ],
    },
    { type: 'heading', text: 'Sequence numbers count bytes' },
    {
      type: 'p',
      text: 'Each side picks a random 32-bit **initial sequence number** (ISN). From then on the **sequence number** of a segment is the number of its first byte of data, and the **acknowledgement number** is the next byte the receiver expects: "I have everything before this". Acknowledgements are cumulative. `SYN` and `FIN` carry no data, yet each **consumes one sequence number**, so they can be acknowledged and retransmitted just like data. That is why `SYN seq=1000` is answered with `ack=1001`.',
    },
    {
      type: 'sequence',
      title: 'Three-way handshake, then 100 bytes of data: 192.168.10.20:51514 → 198.51.100.80:443',
      actors: ['Client :51514', 'Server :443'],
      messages: [
        { from: 0, to: 1, label: 'SYN seq=1000', note: 'client: SYN_SENT' },
        { from: 1, to: 0, label: 'SYN, ACK seq=5000 ack=1001', note: 'server: SYN_RECEIVED' },
        { from: 0, to: 1, label: 'ACK seq=1001 ack=5001', note: 'both sides: ESTABLISHED' },
        { from: 0, to: 1, label: 'PSH, ACK seq=1001 ack=5001 (100 bytes)', note: 'bytes 1001 to 1100' },
        { from: 1, to: 0, label: 'ACK seq=5001 ack=1101', note: 'next expected byte: 1101' },
      ],
    },
    {
      type: 'p',
      text: 'The sender keeps every byte until it has been acknowledged and runs a **retransmission timer** based on the measured round-trip time. If the acknowledgement does not arrive in time, it sends the segment again and doubles the timer (exponential backoff). The receiver uses sequence numbers to drop duplicates and to put late segments back in order. An unanswered `SYN` is treated the same way: Linux retries after 1 s, 2 s, 4 s and so on, and gives up after about two minutes. That is where "connection timed out" comes from. The **window** field is the other half of the control loop: it tells the sender how many more bytes the receiver can buffer (flow control).',
    },
    { type: 'heading', text: 'Closing a connection' },
    {
      type: 'sequence',
      title: 'Four-segment close (the client closes first)',
      actors: ['Client', 'Server'],
      messages: [
        { from: 0, to: 1, label: 'FIN, ACK seq=1101 ack=5001', note: 'client: FIN_WAIT_1' },
        { from: 1, to: 0, label: 'ACK seq=5001 ack=1102', note: 'server: CLOSE_WAIT, client: FIN_WAIT_2' },
        { from: 1, to: 0, label: 'FIN, ACK seq=5001 ack=1102', note: 'server: LAST_ACK' },
        { from: 0, to: 1, label: 'ACK seq=1102 ack=5002', note: 'client: TIME_WAIT, server: CLOSED' },
      ],
    },
    {
      type: 'p',
      text: 'Each direction is closed separately: a `FIN` means "I have nothing more to send", and the other side may keep sending until it sends a `FIN` of its own. The side that closes first then waits in `TIME_WAIT` for twice the maximum segment lifetime (**2×MSL**; Linux uses a fixed 60 seconds). The wait has two purposes. If the final `ACK` is lost, the peer retransmits its `FIN` and somebody must still be there to answer it. And any delayed segments of the old connection die out before the same 4-tuple can be used again.',
    },
    { type: 'heading', text: 'Refused versus timed out' },
    {
      type: 'table',
      head: ['Symptom', 'What came back', 'What it tells you'],
      rows: [
        [
          '"Connection refused", almost instantly',
          'A `RST`',
          'The host is reachable and it answered, but nothing is listening on that port: the service is down, the port is wrong, or the service is bound to another address.',
        ],
        [
          '"Connection timed out", after many seconds',
          'Nothing at all',
          'The `SYN` or its reply is being lost: a firewall silently dropping packets, a missing route, or a wrong address.',
        ],
        [
          '"Connection reset by peer", in mid-connection',
          'A `RST`',
          'An established connection was aborted: the process crashed or closed abruptly, or a device on the path cut it.',
        ],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Read the clock first',
      text: 'An error within milliseconds means something **answered**. An error after many seconds means **silence**. A refusal is almost good news: it proves that packets travel in both directions, so look at the service. A timeout sends you to firewalls and routing tables instead.',
    },
  ],
  check: [
    {
      question: 'A client sends SYN with seq=1000, the server replies with SYN-ACK, and the client then sends 300 bytes of data. Which acknowledgement number does the server send back?',
      options: ['1300', '1301', '1000', '301'],
      answer: 1,
      explanation: 'The SYN consumed sequence number 1000, so the first data byte is 1001 and the last one is 1300. The acknowledgement number is always the next byte the receiver expects: 1301.',
    },
    {
      question: 'An application calls send() twice with 50 bytes each. The receiver calls read() once and gets 100 bytes. Why?',
      options: [
        'A router on the path merged the two packets',
        'The receiver has a bug: every send() must match exactly one read()',
        'TCP is a byte stream that keeps no boundaries between writes; the application must frame its own messages',
        'A checksum error caused both segments to be retransmitted together',
      ],
      answer: 2,
      explanation: 'TCP promises that the bytes arrive complete and in order, nothing more. How they are grouped into segments and reads is not preserved, so a protocol on top of TCP needs its own framing, such as a length prefix or a delimiter.',
    },
    {
      question: 'A connection to 198.51.100.80:8443 fails immediately with "connection refused". What is the most reasonable conclusion?',
      options: [
        'The packets reached the host and a RST came back: the path works in both directions, but nothing is listening on port 8443',
        'A firewall is silently dropping the SYN',
        'There is no route to 198.51.100.80',
        'DNS could not resolve the server name',
      ],
      answer: 0,
      explanation: 'An immediate refusal needs a reply, and that reply is a RST. Silent drops and missing routes produce no reply at all, so the client keeps retransmitting the SYN and fails only after a long timeout. (A firewall that rejects with a RST looks the same, but it is still something answering.)',
    },
    {
      question: 'Why does the side that closes a connection first stay in TIME_WAIT for 2×MSL?',
      options: [
        'To give the application time to read the data still in its buffer',
        'Because the peer has not sent its FIN yet, so the connection cannot close',
        'To reserve the port for the next connection of the same application',
        'To answer again if the FIN of the peer is retransmitted, and to let delayed old segments expire before the 4-tuple is reused',
      ],
      answer: 3,
      explanation: 'In TIME_WAIT both FINs have already been exchanged. The wait exists because the final ACK may be lost, in which case the peer sends its FIN again, and because stray segments of the old connection must not be mistaken for data of a new one with the same 4-tuple.',
    },
  ],
};
