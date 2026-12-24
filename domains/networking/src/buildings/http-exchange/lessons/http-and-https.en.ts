import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    {
      type: 'p',
      text: 'HTTP is a request/response protocol: the client sends a **request** and the server returns exactly one **response**. In HTTP/1.1 both are plain text with the same shape: a start line, headers, an empty line and an optional body.',
    },
    {
      type: 'code',
      title: 'GET https://shop.techverse.example/products/42',
      code: [
        'GET /products/42 HTTP/1.1',
        'Host: shop.techverse.example',
        'Accept: application/json',
        'Authorization: Bearer eyJhbGciOiJFUzI1NiJ9...',
        'User-Agent: curl/8.7.1',
        '',
        'HTTP/1.1 200 OK',
        'Content-Type: application/json; charset=utf-8',
        'Content-Length: 54',
        'Cache-Control: max-age=60',
        'Date: Wed, 23 Dec 2026 09:15:02 GMT',
        '',
        '{"id":42,"name":"Mechanical keyboard","price":1890000}',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Request line**: the method (`GET`), the target (`/products/42`) and the protocol version.',
        '**Status line**: the version, a three-digit status code (`200`) and a short reason phrase.',
        '**Headers**: `Name: value` lines with metadata about the message. An empty line ends them.',
        '**Body**: an optional payload after the empty line. `Content-Length` and `Content-Type` announce its size and format.',
      ],
    },
    { type: 'heading', text: 'Methods and status codes' },
    {
      type: 'table',
      head: ['Method', 'Used to', 'Safe', 'Idempotent'],
      rows: [
        ['`GET`', 'Read a resource', 'yes', 'yes'],
        ['`HEAD`', 'Read only the headers of a resource', 'yes', 'yes'],
        ['`POST`', 'Create something or trigger an action', 'no', 'no'],
        ['`PUT`', 'Replace the resource at this URL', 'no', 'yes'],
        ['`PATCH`', 'Change part of a resource', 'no', 'not guaranteed'],
        ['`DELETE`', 'Remove a resource', 'no', 'yes'],
      ],
    },
    {
      type: 'p',
      text: '**Safe** means the request only reads: the client is not asking for any change. **Idempotent** means that sending it twice leaves the server in the same state as sending it once. This decides what may be retried. After a timeout nobody knows whether the server acted on the request, so clients and proxies repeat `GET`, `PUT` and `DELETE` freely, but repeating a `POST` may create a second order or a second payment.',
    },
    {
      type: 'table',
      head: ['Class', 'Meaning', 'Worth knowing'],
      rows: [
        ['1xx', 'Informational: keep going', 'Rare in application code. `101 Switching Protocols` starts a WebSocket.'],
        ['2xx', 'Success', '`200 OK`; `201 Created` (a new resource now exists); `204 No Content` (done, nothing to return)'],
        ['3xx', 'Redirection: look elsewhere', '`301 Moved Permanently` (use the URL in `Location` from now on); `304 Not Modified` (your cached copy is still good)'],
        [
          '4xx',
          'Client error: the request itself is the problem',
          '`400 Bad Request`; `401 Unauthorized` (no valid credentials); `403 Forbidden` (known caller, not allowed); `404 Not Found`; `429 Too Many Requests` (rate limited, slow down)',
        ],
        [
          '5xx',
          'Server error: the request was fine, the server failed',
          '`500 Internal Server Error` (the application broke); `502 Bad Gateway` (a proxy got an invalid reply from the server behind it); `503 Service Unavailable` (overloaded or in maintenance); `504 Gateway Timeout` (a proxy waited for the server behind it and gave up)',
        ],
      ],
    },
    { type: 'heading', text: 'Headers and statelessness' },
    {
      type: 'terms',
      items: [
        {
          term: 'Host',
          definition: 'The site the request is meant for. One IP address often serves many names, and this is how the server tells them apart. Mandatory in HTTP/1.1.',
        },
        {
          term: 'Content-Type',
          definition: 'The format of the body, such as `application/json` or `text/html; charset=utf-8`. Without it the receiver has to guess.',
        },
        { term: 'Cache-Control', definition: 'Who may store the response and for how long: `max-age=60`, `private`, `no-store`.' },
        { term: 'Authorization', definition: 'The credentials of the caller, for example a bearer token. Sent again with every request.' },
      ],
    },
    {
      type: 'p',
      text: 'HTTP is **stateless**: every request must carry everything the server needs to answer it, because the protocol remembers nothing from one request to the next. Being "logged in" only means that each request brings a cookie or an `Authorization` header. This is what allows a load balancer to hand any request to any server.',
    },
    { type: 'heading', text: 'Before the first byte' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**DNS**: resolve `shop.techverse.example` to `198.51.100.80`.',
        '**TCP**: three-way handshake with port `443`. One round trip.',
        '**TLS**: handshake, certificate check, shared keys. One more round trip with TLS 1.3.',
        '**HTTP**: only now is the request sent, encrypted. If an earlier step fails, the request never leaves the client.',
      ],
    },
    {
      type: 'stack',
      title: 'One HTTPS request on the wire: each layer carries the next one as its payload',
      layers: [
        { label: 'Ethernet', detail: 'Laptop MAC → gateway MAC, replaced at every hop', tone: 'muted' },
        { label: 'IP', detail: '192.168.10.20 → 198.51.100.80, routed hop by hop', tone: 'accent' },
        { label: 'TCP', detail: 'Port 51514 → 443, sequence numbers, retransmission', tone: 'accent' },
        { label: 'TLS', detail: 'Encrypts and authenticates the HTTP bytes', tone: 'good' },
        { label: 'HTTP', detail: 'GET /products/42, headers, body: the part your code sees', tone: 'primary' },
      ],
    },
    {
      type: 'p',
      text: '**HTTPS is plain HTTP sent through a TLS connection.** Methods, headers and status codes do not change. TLS adds three things: **confidentiality** (path, headers, cookies and body are encrypted), **integrity** (nobody on the path can alter a byte unnoticed) and **server identity** (the certificate proves you reached the real `shop.techverse.example`).',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'What HTTPS does not hide',
      text: 'An observer on the network still sees the destination IP address and port, how much data flows and when, and usually the hostname as well: it travels unencrypted in the **SNI** field of the TLS ClientHello, and in the DNS query before that.',
    },
    {
      type: 'list',
      items: [
        '**HTTP/1.1**: text messages, one request at a time per connection. **Keep-alive** reuses the TCP connection for the next request instead of paying for a new handshake, and browsers open several connections in parallel.',
        '**HTTP/2**: binary frames and **multiplexing**: many requests and responses interleaved as streams on a single TCP connection. One lost TCP segment still stalls every stream.',
        '**HTTP/3**: the same semantics over **QUIC**, which runs on UDP and has TLS 1.3 built in. Streams are delivered independently, so a lost packet delays only its own stream.',
      ],
    },
  ],
  check: [
    {
      question: 'A client sends POST /orders and the connection times out before any response arrives. Why is an automatic retry risky here, while retrying PUT /orders/42 is not?',
      options: [
        'POST requests cannot be sent twice over the same TCP connection',
        'A timeout always means the server rejected the request',
        'POST is not idempotent: the server may already have processed the first request, so a retry can create a second order',
        'PUT requests are never processed until the client confirms them',
      ],
      answer: 2,
      explanation: 'A timeout says nothing about whether the server acted. Repeating an idempotent request such as PUT ends in the same state either way, while repeating a POST can perform the action twice. This is why payment APIs ask for an idempotency key.',
    },
    {
      question: 'Users receive 504 Gateway Timeout from the load balancer in front of api.techverse.example. Where should you look first?',
      options: [
        'At the application servers behind the load balancer: they did not answer in time',
        'At the DNS records of the domain',
        'At the browser cache of the users',
        'At the request format: the client sent something malformed',
      ],
      answer: 0,
      explanation: 'A 504 is produced by a proxy that is alive and reachable but gave up waiting for the server behind it. DNS, TCP and TLS to the load balancer all worked, and a malformed request would be a 4xx. The slow or unreachable part is upstream.',
    },
    {
      question: 'Someone on the same café Wi-Fi captures your HTTPS traffic to shop.techverse.example. What can they learn?',
      options: [
        'Everything: HTTPS only protects passwords',
        'The full URL, but not the cookies or the body',
        'Nothing at all, not even which server you contacted',
        'The destination IP address and usually the hostname, but not the path, headers, cookies or body',
      ],
      answer: 3,
      explanation: 'TLS encrypts the whole HTTP message, including the path and every header. The IP and TCP headers have to stay readable so the packets can be delivered, and the hostname normally appears in clear text in the SNI field of the ClientHello.',
    },
    {
      question: 'A browser shows a certificate error for https://shop.techverse.example. Which steps of the request had already succeeded at that moment?',
      options: [
        'None: a certificate error means the server could not be found',
        'DNS resolution and the TCP handshake; the HTTP request was never sent',
        'DNS, TCP, TLS and the HTTP request; only the response was blocked',
        'Only DNS resolution',
      ],
      answer: 1,
      explanation: 'The steps happen in order: DNS, then TCP, then TLS, then HTTP. The certificate is checked during the TLS handshake, so the name resolved and the TCP connection was open. Because TLS failed, the browser never sent the HTTP request.',
    },
  ],
};
