import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'An API is a promise to code you cannot change' },
    {
      type: 'p',
      text: 'The first lesson in this building followed one request through a handler. This one is about the promise the handler makes. Once a mobile app, a partner or another team calls your endpoint, every detail they can observe becomes part of a **contract**: the URL, the status code, the name of a field, the order of a list, and what happens when the same request arrives twice. You can deploy your server ten times a day. You cannot redeploy the app on a phone that was last updated in March. So the hard questions are not about today’s happy path. They are about lost answers, growing lists and changes that must not break anybody.',
    },
    { type: 'heading', text: 'Resources, methods and status codes' },
    {
      type: 'p',
      text: 'In a REST style API the URL names a **thing** and the method says what to do with it: `GET /v1/orders/ord-7301`, not `POST /getOrder`. Collections are plural nouns, and a sub-resource such as `/v1/orders/ord-7301/refunds` expresses ownership. For an action that is no plain create, replace or delete, model its result: a refund is something you `POST`, and that has an id and a status you can read later. `PATCH` changes part of a resource. It is not idempotent by definition, because a patch may say "add 1". The status code is for machines. Clients, proxies, retry libraries and dashboards act on it without reading the body, so never answer `200` with an error inside.',
    },
    {
      type: 'table',
      head: ['Situation', 'Status', 'What the caller should do'],
      rows: [
        ['Created', '`201` with a `Location` header', 'Go on'],
        ['Accepted, work continues in the background', '`202` with a URL to poll', 'Ask that URL later'],
        ['Malformed or invalid input', '`400`, or `422` for input that parses but breaks a rule', 'Fix the request; a retry cannot help'],
        ['No or bad credentials / known but not allowed', '`401` / `403`', 'Log in again / give up'],
        ['Conflicts with the current state', '`409`, or `412` when an `If-Match` precondition fails', 'Read the resource again, then decide'],
        ['Too many requests', '`429` with `Retry-After`', 'Wait, then retry'],
        ['Server or upstream failed', '`500`, `502`, `503`, `504`', 'Retry with backoff, but only if repeating is safe'],
      ],
    },
    { type: 'heading', text: 'One shape for every error' },
    {
      type: 'p',
      text: 'RFC 9457 (which replaced RFC 7807) defines **problem details**: a small JSON object with the media type `application/problem+json`. `type` is a URI that identifies the kind of problem and is the only member a program should branch on. `title` is a short text for that type, `status` repeats the HTTP code, `detail` explains this one occurrence, and `instance` identifies it. You may add members of your own, for example the list of invalid fields. Whatever format you choose, use the same one everywhere, including for the errors your gateway produces.',
    },
    {
      type: 'code',
      title: 'A validation error as problem details',
      code: `$ curl -si https://api.shop.example/v1/orders -H 'Content-Type: application/json' -d '{"sku":"MUG-1","quantity":0}'
HTTP/2 422
content-type: application/problem+json

{
  "type": "https://api.shop.example/problems/invalid-order",
  "title": "The order is not valid",
  "status": 422,
  "detail": "quantity must be at least 1",
  "instance": "/v1/orders/requests/req-5f21",
  "errors": [{ "field": "quantity", "rule": "min", "value": 0 }]
}`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Do not leak, do not parse',
      text: 'A stack trace or an SQL error in `detail` helps an attacker more than a client; log it under the request id and return the id. In the other direction, clients that search `detail` for a word break the day somebody corrects the sentence. Document `type` and promise only that.',
    },
    { type: 'heading', text: 'Pagination: offset against cursor' },
    {
      type: 'p',
      text: 'A list without a limit works until the first customer with 200,000 orders. The obvious limit is an **offset**: `?page=7&limit=100` becomes `LIMIT 100 OFFSET 600`. It has two faults. The database must produce and throw away the 600 rows in front, so page 5,000 is thousands of times more work than page 1. And the offset counts from a moving start: when a new order arrives at the top between two requests, every row moves down by one and the last row of page 1 comes again as the first row of page 2. When a row above is deleted, one row is never shown to anybody.',
    },
    {
      type: 'p',
      text: 'A **cursor** (or keyset) says where to continue instead of how many rows to skip: "after the row with this sort key". New rows at the top no longer matter, and with a matching index each page costs the same. The sort key must be **unique**. If 45 imported orders share one `created_at` and a page ends in the middle of them, `created_at < last` jumps over the rest of the group for good, and `<=` delivers the first ones again. Add the primary key as a tie-breaker and compare both columns together.',
    },
    {
      type: 'code',
      title: 'Keyset pagination with a tie-breaker',
      code: `-- Page 1
SELECT id, created_at, total_cents FROM orders WHERE partner_id = 7
ORDER BY created_at DESC, id DESC LIMIT 101;              -- one more than the page: is there a next page?

-- Next page: the row comparison compares created_at first and id only for ties
SELECT id, created_at, total_cents FROM orders
WHERE partner_id = 7 AND (created_at, id) < ('2026-12-21T09:14:07Z', 'ord-7301')
ORDER BY created_at DESC, id DESC LIMIT 101;

GET /v1/orders?limit=100&after=eyJjIjoiMjAyNi0xMi0yMVQwOToxNDowN1oiLCJpIjoib3JkLTczMDEifQ
{ "data": [ … ], "next": "/v1/orders?limit=100&after=eyJjIjoi…" }`,
    },
    {
      type: 'table',
      head: ['', 'Offset', 'Cursor'],
      rows: [
        ['Rows inserted or deleted while a client pages', 'Rows repeat or disappear', 'No effect on rows already in the list'],
        ['Cost of a deep page', 'Grows with the depth', 'Constant, given an index on the sort key'],
        ['Jump to page 37', 'Yes', 'No, only next (and previous, with the comparison reversed)'],
        ['Good for', 'Small admin tables, search results nobody pages deeply', 'Feeds, exports, synchronisation, anything a program walks to the end'],
      ],
    },
    {
      type: 'p',
      text: 'Make the cursor **opaque** (encoded, and documented as "do not build one yourself") so that you can change what is inside. Cap `limit` on the server. Think twice before promising an exact `total` with every page: counting visits every matching row, on each request. A cursor over `created_at` is not a change feed either. Orders that change after they were delivered do not come back, and a transaction that commits late can appear behind the cursor. For synchronisation, offer events or a sorted change sequence.',
    },
    { type: 'heading', text: 'Idempotency keys: making POST safe to repeat' },
    {
      type: 'p',
      text: 'A timeout tells the client nothing about what happened: the request may have been lost, or only the answer. For `GET`, `PUT` and `DELETE` it can simply try again. For a `POST` that charges a card it cannot, unless the contract helps. The client generates a random **idempotency key** for the operation and sends it with every attempt. The server stores the key together with the result and answers a repeat from the store. The header name `Idempotency-Key` is widely used by payment APIs. An IETF draft describes it, which was still a draft at the time of writing.',
    },
    {
      type: 'sequence',
      title: 'The answer is lost, the key saves the day',
      actors: ['Client', 'API', 'Database', 'Card provider'],
      messages: [
        { from: 0, to: 1, label: 'POST /v1/payments', note: 'Idempotency-Key: 4f1c…' },
        { from: 1, to: 2, label: 'INSERT key … ON CONFLICT DO NOTHING', note: '1 row: mine' },
        { from: 1, to: 3, label: 'charge $49.90' },
        { from: 3, to: 1, label: 'ch_8a5e' },
        { from: 1, to: 2, label: 'store 201 + body under the key' },
        { from: 1, to: 0, label: '201 Created', note: 'lost on the way' },
        { from: 0, to: 1, label: 'POST /v1/payments', note: 'the same key' },
        { from: 1, to: 2, label: 'INSERT key … ON CONFLICT DO NOTHING', note: '0 rows: a repeat' },
        { from: 1, to: 0, label: '201 Created', note: 'the stored answer' },
      ],
    },
    {
      type: 'list',
      items: [
        '**The key belongs to the intent.** Create it when the user starts the checkout and keep it with the checkout. A key made inside the function that sends the request changes with every retry and protects nothing.',
        '**Claim it atomically.** `SELECT` followed by `INSERT` lets two simultaneous attempts both see nothing. Let a unique constraint decide who is first.',
        '**Answer the awkward cases.** The draft suggests `400` when a required key is missing, `409` while the first request is still running, and `422` when the key comes back with a different body. Store a fingerprint of the body so that you can tell.',
        '**Limit its scope and life.** Store keys per account, and keep them longer than any client keeps retrying, commonly a day or more.',
        '**Pass it on.** If your server crashes after the charge and before it saves the answer, only the provider can recognise the repeat. Send your provider a key derived from yours.',
      ],
    },
    { type: 'heading', text: 'Changing a contract without breaking it' },
    {
      type: 'table',
      head: ['Change', 'Safe for existing clients?', 'Why'],
      rows: [
        ['Add an optional request field, or a field in the response', 'Yes, if clients ignore what they do not know', 'Say so in the documentation from day one'],
        ['Add a new value to an enum in a response', 'Often not', 'A strict client fails on the unknown value; document that values may be added'],
        ['Rename or remove a field, change its type or its unit', 'No', 'Add the new field, fill both, remove the old one after a migration period'],
        ['Make an optional request field required, or tighten validation', 'No', 'Requests that used to work are now refused'],
        ['Change the default sort order or page size', 'No', 'It was observable, so somebody relies on it'],
      ],
    },
    {
      type: 'p',
      text: 'Most changes can be additions, and then you need no version at all. For the rest, put a major version where everybody can see it, in the path (`/v1/`) or in a header, and run both versions side by side. The path is easy to route, to log and to try in a browser; a header keeps URLs stable. Announce the end with the `Deprecation` and `Sunset` response headers, measure who still calls the old version, and talk to them. A version costs you for as long as its last caller lives, so make a new one rarely.',
    },
    { type: 'heading', text: 'gRPC and Protocol Buffers' },
    {
      type: 'p',
      text: '**gRPC** starts from the contract. A `.proto` file declares messages and services, and a compiler generates typed clients and servers for each language. Messages travel in the binary **Protocol Buffers** format over HTTP/2. On the wire a field is identified by its **number**, not its name: each value is preceded by a tag that holds `(field number << 3) | wire type`. The order below takes 15 bytes, against 52 for the same data as JSON.',
    },
    {
      type: 'code',
      title: 'orders.proto, and one message on the wire',
      code: `syntax = "proto3";
package shop.orders.v1;

service Orders {
  rpc GetOrder(GetOrderRequest) returns (Order);              // unary
  rpc WatchOrder(GetOrderRequest) returns (stream Order);     // server streaming
  rpc ImportOrders(stream Order) returns (ImportSummary);     // client streaming
  rpc SyncStock(stream StockChange) returns (stream StockAck);// bidirectional streaming
}

message Order {
  string id = 1;
  OrderStatus status = 2;
  int64 total_cents = 3;
  reserved 4;                  // was: string coupon_code
  reserved "coupon_code";
}

0a 08 6f 72 64 2d 37 33 30 31   field 1, length 8, "ord-7301"
10 02                           field 2, varint 2 (ORDER_STATUS_PAID)
18 fe 26                        field 3, varint 4990`,
    },
    {
      type: 'list',
      items: [
        '**Renaming a field is safe on the wire, renumbering is not.** Names matter again if you also use the JSON form.',
        '**Never reuse a number.** An old client that sends `coupon_code` as field 4 would fill your new field 4 with it. Mark deleted numbers and names as `reserved`.',
        '**Unknown fields are kept**, so an old service in the middle can pass on a message with a new field without losing it, as long as it does not rebuild it field by field.',
        '**Absent and zero look alike** for a plain proto3 scalar. If "not set" means something else than 0, declare the field `optional`. Start each enum with an `UNSPECIFIED = 0` value.',
        'Numbers 1 to 15 need a one-byte tag, so give them to the fields that are always present. 19,000 to 19,999 are reserved for Protocol Buffers itself.',
      ],
    },
    {
      type: 'p',
      text: 'A **deadline** is part of each gRPC call, and by default there is none: a client that sets none may wait for ever. Always set one. When it passes, the client gets `DEADLINE_EXCEEDED` and the server’s call is cancelled, but your code must notice the cancellation and stop its own work. Pass the remaining time on to the calls you make yourself; in Go you do that by handing on the `context`. As with a `504`, an exceeded deadline does not tell whether the work was done, so idempotency matters here just as much. Errors have their own codes, such as `INVALID_ARGUMENT`, `NOT_FOUND`, `RESOURCE_EXHAUSTED` and `UNAVAILABLE`; the last is the one that is usually safe to retry.',
    },
    {
      type: 'code',
      title: 'A call with a deadline of 200 ms',
      code: `$ grpcurl -plaintext -max-time 0.2 -d '{"id":"ord-7301"}' orders.internal.example:50051 shop.orders.v1.Orders/GetOrder
ERROR:
  Code: DeadlineExceeded
  Message: context deadline exceeded`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'One connection, one busy pod',
      text: 'gRPC keeps a single HTTP/2 connection open and sends all calls over it. A load balancer that works per connection (a plain Kubernetes Service does) sends them all to the same pod, however many pods you add. Balance per request with an HTTP/2-aware proxy, or let the client balance over a headless Service. The default limit for a received message is 4 MB, so page or stream large results here as well.',
    },
    { type: 'heading', text: 'Which one, when?' },
    {
      type: 'table',
      head: ['', 'REST with JSON', 'gRPC'],
      rows: [
        ['Callers', 'Browsers, partners, anyone with `curl`', 'Your own services; a browser needs gRPC-Web and a proxy'],
        ['Contract', 'Written beside the code (OpenAPI), so check it in CI', 'The `.proto` file is the source of both sides'],
        ['Caching', 'HTTP caches and CDNs understand it', 'None built in'],
        ['Streaming', 'Possible with server-sent events or WebSocket', 'Four call types, part of the contract'],
        ['Debugging', 'Readable on the wire', 'Needs the schema and a tool such as `grpcurl`'],
      ],
    },
    {
      type: 'p',
      text: 'A common arrangement is REST at the edge and gRPC between services. The size of the messages is rarely the reason to choose; the generated clients, deadlines and streams are. If one team owns both sides and the traffic is small, a well documented JSON API is less machinery.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where this building simplifies',
      text: 'In the visualization and the challenge, claiming a key and saving the answer always succeed, and the card is always accepted. A real payment API must also decide what to store when the provider refuses, and must clean up keys whose request died halfway. The lab counts rows instead of measuring time, and gives every order the same size.',
    },
  ],
  check: [
    {
      question: 'A partner pages through `GET /orders?page=N`, newest first, while new orders keep arriving. What will the partner notice?',
      options: ['The API answers 409 until the list is stable', 'Some orders arrive twice, because every insert moves the following rows down', 'Nothing: the database keeps one snapshot for all pages', 'The new orders replace the old ones on page 1, and the partner loses exactly those'],
      answer: 1,
      explanation: 'Each request is a new query, and its offset counts from the current top. An insert at the top pushes the last row of one page onto the next. A cursor continues from a row, so the top can grow without effect.',
    },
    {
      question: 'A list is sorted by `created_at DESC`, and the next page is `WHERE created_at < :last`. A nightly import writes 45 rows with one timestamp. What is wrong?',
      options: ['Nothing, provided there is an index on `created_at`', 'The comparison must be `<=`, which loses nothing and repeats nothing', 'If a page ends inside the 45, the rest of them is never delivered; sort and compare by `(created_at, id)`', 'The cursor must be encrypted'],
      answer: 2,
      explanation: 'The cursor cannot tell the 45 rows apart. Strict comparison jumps over the rest of the group; inclusive comparison repeats the beginning, and gets stuck when the group is as long as a page. A unique tie-breaker makes the position exact.',
    },
    {
      question: 'An app sends `Idempotency-Key: <new UUID>` from inside its retry function, and customers are charged twice. What is the right change?',
      options: ['Create the key when the checkout starts and reuse it for every attempt', 'Shorten the time the server keeps keys', 'Return 422 for repeated requests', 'Use a hash of the request body as the key'],
      answer: 0,
      explanation: 'With a new key per attempt, the server sees new operations. The key has to name the customer’s intent. A hash of the body would also merge two equal purchases that were both meant.',
    },
    {
      question: 'You remove field 4 (`string coupon_code`) from a Protocol Buffers message. Later a colleague wants to add `string gift_note`. What should the schema look like?',
      options: ['`gift_note = 4`, because the number is free again', '`gift_note = 4`, together with a new package version', 'Renumber the remaining fields so that there are no gaps', '`reserved 4;`, and `gift_note` gets a number that was never used'],
      answer: 3,
      explanation: 'The number is the identity of a field on the wire. An old client would still send its coupon code as field 4, and it would be read as the gift note. Both are strings, so nothing even reports an error.',
    },
  ],
};
