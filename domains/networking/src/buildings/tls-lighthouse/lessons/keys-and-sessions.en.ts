import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Two questions, two kinds of keys' },
    {
      type: 'p',
      text: 'The certificates lesson answered “who is at the other end?”. This one answers “which key encrypts the data, and who could ever get it?”. TLS 1.3 keeps the two apart. The long-lived key behind the certificate only **signs**. The keys that encrypt traffic come from a separate **key exchange** made for each connection, and they are deleted afterwards. That separation decides what an attacker gains who records your traffic today and steals something from you next year.',
    },
    { type: 'heading', text: '(EC)DHE and forward secrecy' },
    {
      type: 'p',
      text: 'In a **Diffie-Hellman** exchange each side creates a key pair, sends the public half and combines its own private half with the other side’s public one. Both arrive at the same secret, while an observer who saw both public halves cannot compute it. The E in ECDHE stands for **ephemeral**: the pair is new for each connection. Once both sides have thrown the private halves away, nothing on the server can bring the secret back. This property is called **forward secrecy**: stealing the certificate’s private key tomorrow does not open a recording from today.',
    },
    {
      type: 'table',
      head: ['', 'TLS 1.2 with RSA key exchange', 'TLS 1.2 with ECDHE', 'TLS 1.3'],
      rows: [
        ['The session secret is', 'chosen by the client, encrypted with the certificate’s key', 'agreed with ephemeral keys', 'agreed with ephemeral keys'],
        ['The certificate key', 'decrypts the secret', 'signs', 'signs'],
        ['Stolen certificate key opens old recordings', '**Yes, all of them**', 'No', 'No'],
        ['Round trips before the first request', '2', '2', '1'],
        ['Certificate visible on the wire', 'Yes', 'Yes', 'No'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the thief can still do',
      text: 'Forward secrecy protects the past. With a stolen certificate key an attacker can impersonate your server from now on, until the certificate is revoked or expires. Replace it at once, but you need not assume that last year’s traffic is public.',
    },
    { type: 'heading', text: 'The key schedule in outline' },
    {
      type: 'p',
      text: 'TLS 1.3 does not use the exchanged secret directly. It feeds secrets one after another through **HKDF**, a function that turns uneven input into clean, independent keys, and mixes in a hash of all messages so far (the **transcript**). If anybody changes one byte of the handshake, both sides derive different keys and `Finished` fails.',
    },
    {
      type: 'stack',
      title: 'Key schedule: each layer takes the one above and adds an input',
      layers: [
        { label: 'Early Secret = PSK, or zeros', detail: 'Keys for the binder and for 0-RTT data. No PSK, no early keys.', tone: 'warn' },
        { label: 'Handshake Secret = Early Secret + (EC)DHE', detail: 'Encrypts the certificate and Finished. From here on the connection has forward secrecy.', tone: 'primary' },
        { label: 'Master Secret = Handshake Secret + zeros', detail: 'One key per direction for requests and responses.', tone: 'primary' },
        { label: 'Resumption secret, from the Master Secret', detail: 'Leads to the PSK of the next connection.', tone: 'accent' },
      ],
    },
    { type: 'heading', text: 'Cipher suites: far fewer choices' },
    {
      type: 'p',
      text: 'A TLS 1.2 suite such as `ECDHE-RSA-AES128-GCM-SHA256` names four things at once: key exchange, signature, cipher and hash. Dozens of combinations existed, some without forward secrecy (`AES128-SHA`), some with broken ciphers. In TLS 1.3 a suite only names the cipher and the hash. Key exchange **groups** and signature algorithms are negotiated in extensions of their own. Every suite is an AEAD, which encrypts and authenticates in one operation. Common implementations offer these three:',
    },
    {
      type: 'code',
      title: 'What is left in TLS 1.3, and how to see what was agreed',
      code: [
        'TLS_AES_128_GCM_SHA256         fast wherever the CPU has AES instructions',
        'TLS_AES_256_GCM_SHA384         the same with a longer key',
        'TLS_CHACHA20_POLY1305_SHA256   fast without AES instructions (small devices)',
        '',
        '$ openssl s_client -connect shop.example:443 -servername shop.example </dev/null 2>/dev/null \\',
        "    | grep -E 'Negotiated|^(New|Reused)'",
        'Negotiated TLS1.3 group: X25519MLKEM768',
        'New, TLSv1.3, Cipher is TLS_AES_256_GCM_SHA384',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'In nginx this means two settings: `ssl_ciphers` affects TLS 1.2 and older, and `ssl_ecdh_curve` selects the key exchange groups. In OpenSSL the TLS 1.3 suites have a list of their own, so a long `ssl_ciphers` string that you copied from somewhere does not change TLS 1.3 at all.',
    },
    { type: 'heading', text: 'Tickets: remembering without storing' },
    {
      type: 'p',
      text: 'Clients come back. A full handshake costs the server a signature and the client the check of a certificate chain, so TLS lets both sides reuse what they established. After the handshake the server sends a **session ticket**: usually the resumption secret, encrypted with a **ticket key** that only the server knows. The client keeps it and returns it with the next ClientHello. The server decrypts it and has everything it needs, without having stored a thing. The secret then works as a **pre-shared key** (PSK).',
    },
    {
      type: 'list',
      items: [
        '**`psk_dhe_ke`**: PSK plus a new (EC)DHE exchange. No certificate is sent, and forward secrecy is kept. This is what browsers and OpenSSL use unless told otherwise.',
        '**`psk_ke`**: the PSK alone. It saves a little CPU, and whoever gets the ticket key can read the whole session. Avoid it outside of very small devices.',
        'Resumption alone does **not** save a round trip in TLS 1.3. It saves CPU time and a few kilobytes of certificates.',
        'A ticket may be valid for at most **7 days**. A server may refuse any ticket at any time; the client then simply gets a full handshake.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The ticket key is a master key',
      text: 'By default nginx creates a random ticket key at start-up, so behind a load balancer a ticket from one server is worthless on the next. The cure is to give every server the same key with `ssl_session_ticket_key`. The new danger is a key file that nobody ever changes: it opens all tickets that were ever sealed with it. Rotate it, for example every 12 hours. List the current key first and the previous one after it, distribute new keys to all servers before any of them starts to encrypt with it, and never write them into a backup or a repository.',
    },
    { type: 'heading', text: '0-RTT: speed with a catch' },
    {
      type: 'sequence',
      title: 'A resumed connection with early data',
      actors: ['Client', 'Server'],
      messages: [
        { from: 0, to: 1, label: 'ClientHello + ticket + early_data', note: 'the PSK is known, so keys exist already' },
        { from: 0, to: 1, label: 'GET /products (0-RTT)', note: 'encrypted with the early key only' },
        { from: 1, to: 0, label: 'ServerHello … Finished', note: 'accepts or ignores the early data' },
        { from: 1, to: 0, label: '200 OK', note: 'under keys that include the new exchange' },
        { from: 0, to: 1, label: 'EndOfEarlyData, Finished', note: 'from here on normal 1-RTT keys' },
      ],
    },
    {
      type: 'p',
      text: 'The request arrives together with the first message, which on a mobile network can save a tenth of a second or more. There are two prices, and RFC 8446 names both. Early data has **no forward secrecy**, because its key comes from the ticket alone. And it can be **replayed**: normal traffic keys depend on fresh values from the server, early keys do not. An attacker who copies the first flight and sends it again gets it accepted again, for instance by another server of the same fleet. The attacker cannot read it, but if it says “place the order”, that is enough.',
    },
    {
      type: 'code',
      title: 'nginx: early data only for requests that may run twice',
      code: [
        'map "$ssl_early_data:$request_method" $too_early {',
        '    default                0;',
        '    "~^1:(?!(GET|HEAD)$)"  1;    # early, and neither GET nor HEAD',
        '}',
        'server {',
        '    listen 443 ssl;',
        '    ssl_early_data on;                       # off by default',
        '    ssl_session_ticket_key /run/keys/ticket-current.key;',
        '    ssl_session_ticket_key /run/keys/ticket-previous.key;',
        '    if ($too_early) { return 425; }          # client repeats it after the handshake',
        '    location / {',
        '        proxy_set_header Early-Data $ssl_early_data;   # let the app decide too',
        '        proxy_pass http://app;',
        '    }',
        '}',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'The status `425 Too Early` and the header `Early-Data: 1` come from RFC 8470. The rule only holds if your GET requests really change nothing: a `GET /unsubscribe?id=…` is as replayable as a POST. If you do not measure a benefit, leave 0-RTT off.',
    },
    { type: 'heading', text: 'Post-quantum: record now, decrypt later' },
    {
      type: 'p',
      text: 'A large quantum computer could compute the private half of an X25519 exchange from the public one. Nobody has such a machine. But whoever records traffic today can wait, so data that must stay secret for many years is at risk now. The answer in use is a **hybrid**: **X25519MLKEM768** runs X25519 and ML-KEM-768, a post-quantum key encapsulation method, side by side and feeds both results into the key schedule. An attacker would have to break both. It is specified in RFC 10024, Chrome uses it since version 131, and OpenSSL 3.5 offers it by default. Certificates still use classical signatures, and that is less urgent: a forged signature must be made during the handshake, not years later.',
    },
    {
      type: 'table',
      head: ['Group', 'Client sends', 'Server sends', 'Typical ClientHello'],
      rows: [
        ['X25519', '32 bytes', '32 bytes', 'about 500 bytes, one segment'],
        ['secp256r1 (P-256)', '65 bytes', '65 bytes', 'about 500 bytes, one segment'],
        ['X25519MLKEM768', '1,216 bytes', '1,120 bytes', 'about 1,700 bytes, **two segments**'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'What a larger ClientHello breaks',
      text: 'With an MTU of 1500, one TCP segment holds about 1,448 bytes. A program that calls read once and expects a complete ClientHello now gets a part of it. That affects old load balancers, SNI filters in firewalls, home-made proxies and some TLS servers. The symptom is a reset or a hang before the first answer, only for clients with the new group. Do not switch the group off as a repair. Fix the component that reads, and compare `openssl s_client -groups X25519` with `-groups X25519MLKEM768` (OpenSSL 3.5 or later) to find it.',
    },
  ],
  check: [
    {
      question: 'An attacker recorded all TLS 1.3 traffic of a shop for a year and now steals the private key of its certificate. No PSK or 0-RTT was in use. What can be read from the recording?',
      options: ['Everything, because the certificate key encrypts the session keys', 'Only the sessions since the last certificate renewal', 'Nothing, because the key only signed and the ephemeral keys are gone', 'Only the requests, not the responses'],
      answer: 2,
      explanation: 'In TLS 1.3 the certificate key proves identity and takes no part in the shared secret. The ephemeral private keys were deleted after each connection. The thief can impersonate the shop from now on, though.',
    },
    {
      question: 'Two web servers behind a load balancer resume only about half of the returning sessions. What is the most likely cause?',
      options: ['Each server uses its own random ticket key, so tickets from the other one cannot be opened', 'The certificate differs between the servers', 'TLS 1.3 allows a ticket to be used in half of the cases only', 'Browsers delete tickets when they close a tab'],
      answer: 0,
      explanation: 'nginx generates a random ticket key by default. A visitor who lands on the other server brings a ticket that it cannot decrypt, and gets a full handshake. Share the key between the servers, and rotate it.',
    },
    {
      question: 'Which request is safe to accept as 0-RTT early data?',
      options: ['POST /orders, because the data is encrypted', 'POST /payments with a valid session cookie', 'Any request, as long as the ticket is less than an hour old', 'GET /products, because running it twice changes nothing'],
      answer: 3,
      explanation: 'An attacker can resend early data without being able to read it. Encryption, cookies and short lifetimes do not prevent that. Only requests that may run more than once belong in early data.',
    },
    {
      question: 'After a browser update some users get a connection reset right after the ClientHello. Clients that only offer X25519 work. What should be examined first?',
      options: ['Whether the certificate chain has grown too long', 'Whether something in front of the server expects the whole ClientHello in the first read', 'Whether the server clock is wrong', 'Whether the server supports TLS_CHACHA20_POLY1305_SHA256'],
      answer: 1,
      explanation: 'The hybrid key share makes the ClientHello larger than one TCP segment. A component that reads only once sees an incomplete message. The certificate and the cipher come later, and the connection never gets that far.',
    },
  ],
};
