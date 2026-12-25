import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One order, several databases' },
    {
      type: 'p',
      text: 'In a monolith, placing an order is one transaction: insert the order, lower the stock, record the payment, `COMMIT`. Either all of it happened or none of it. Once orders, inventory and payments each own their database, no `COMMIT` covers all three, and the carrier that takes the parcel is not even your system. The process can stop between any two steps, and somebody has to decide what happens then.',
    },
    {
      type: 'p',
      text: 'The classic answer is **two-phase commit** (2PC). A coordinator asks every database to prepare; each writes its changes to disk, keeps its locks and promises that it can commit; then the coordinator tells all of them to commit. PostgreSQL supports it with `PREPARE TRANSACTION`, but the feature is off by default (`max_prepared_transactions = 0`), and the manual says that you probably should not use the command unless you are writing a transaction manager. The weak spot is the time between the two phases. If the coordinator disappears there, a participant may neither commit nor roll back. It has to keep its locks and wait.',
    },
    {
      type: 'code',
      title: 'A transaction nobody came back for (PostgreSQL)',
      code: `BEGIN;
UPDATE stock SET available = available - 1 WHERE sku = 'lamp-4411';
PREPARE TRANSACTION 'order-7301';      -- the promise; the coordinator now crashes

-- two hours later, from any session
SELECT gid, prepared, database FROM pg_prepared_xacts;
    gid     |           prepared            | database
------------+-------------------------------+-----------
 order-7301 | 2026-12-21 09:12:44.318207+00 | inventory
(1 row)
-- the row lock on lamp-4411 is still held, and VACUUM cannot clean up behind it

ROLLBACK PREPARED 'order-7301';        -- a human guess: did the others commit?`,
    },
    {
      type: 'p',
      text: '2PC has its place inside one product, where a single team runs the coordinator and all participants: distributed SQL databases use it between their own shards, with a coordinator that is itself replicated. Between services it is rarely an option. Every participant would have to be up at the same moment, a slow one would hold locks in all the others, and HTTP APIs, most message brokers and other companies do not take part in it at all.',
    },
    { type: 'heading', text: 'A saga: several transactions and a plan' },
    {
      type: 'p',
      text: 'A **saga** gives up the one large transaction. It is a sequence of local transactions, one per service, and each commits at once. If a later step fails, the finished steps are undone by further transactions, the **compensations**. In exchange for never holding a lock across services you lose isolation: while a saga runs, everybody can see its intermediate states.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Compensable step', definition: 'A step that a later step can undo: reserve stock (release it), authorize a card (void it).' },
        { term: 'Pivot step', definition: 'The point of no return. If it succeeds, the saga will be completed; if it is refused, the saga is compensated. Here: handing the parcel to the carrier.' },
        { term: 'Retryable step', definition: 'A step after the pivot. It has no compensation and must succeed eventually, so it is repeated until it does: capture an authorized payment, send the confirmation.' },
        { term: 'Orchestrator', definition: 'A component that knows the whole plan, sends the commands and stores how far each saga has come.' },
      ],
    },
    {
      type: 'table',
      head: ['Step', 'Kind', 'Compensation', 'What the compensation does not undo'],
      rows: [
        ['Reserve stock', 'compensable', 'Release it', 'Another customer read "sold out" in the meantime and left'],
        ['Authorize the card', 'compensable', 'Void the authorization', 'The hold can stay visible in the banking app for days'],
        ['Capture the payment', 'compensable, at a price', 'Refund', 'Two movements on the statement, and a fee that is usually kept'],
        ['Hand over the parcel', '**pivot**', 'none', 'Everything: the goods are gone'],
        ['Send the confirmation', 'retryable', 'none', 'A mail cannot be recalled, only followed by another one'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A compensation is not a rollback',
      text: 'A rollback makes it as if nothing had happened. A compensation is a new business event that happens **after** the first, visible to everybody, and it can fail like any other step. So order the steps by how much it hurts to undo them. Checks and reservations come first, then the pivot, then what is certain to work if you only repeat it. That is why shops authorize a card when the order is placed and capture when the parcel leaves.',
    },
    { type: 'heading', text: 'Who conducts?' },
    {
      type: 'table',
      head: ['', 'Choreography', 'Orchestration'],
      rows: [
        ['How it runs', 'Each service listens for events and publishes its own: `OrderPlaced`, `StockReserved`, `PaymentDeclined`', 'One component sends commands and receives answers'],
        ['Where the plan is', 'Spread over the subscriptions of all services', 'In one place, readable and testable'],
        ['"Where is order 7301?"', 'Collect the events of all services', 'One row in the table of the orchestrator'],
        ['Adding a step', 'Several services change, and a cycle is easily built by accident', 'The orchestrator changes'],
        ['Risk', 'Nobody notices that an event had no listener', 'Business rules of all services gather in the orchestrator'],
        ['Fits', 'Two or three steps, few failure paths', 'More steps, compensations, deadlines, people asking about the state'],
      ],
    },
    {
      type: 'p',
      text: 'Whichever you choose, two rules hold. First, a service must change its own table and tell the next one in **one** local transaction, or a crash in between breaks the chain. That is the outbox pattern from the Kafka Junction. Second, the state of the saga belongs in a database and is written **before** each step: "about to book the parcel for order 7301, request id 7301-ship". After a restart the orchestrator reads that row and carries on. Workflow engines such as Temporal, Camunda or AWS Step Functions do this bookkeeping for you.',
    },
    { type: 'heading', text: 'A timeout is not a no' },
    {
      type: 'p',
      text: 'The dangerous moment in a saga is not an error. `402` or `422` is a clear answer, and you compensate. A timeout leaves three possibilities: the request never arrived, it is still running, or it was carried out and the answer got lost. A saga that treats this as a failure refunds an order that is on its way to the customer. Cancelling as a precaution does not help either, because the cancellation can arrive **before** the request it is meant to cancel has finished.',
    },
    {
      type: 'sequence',
      title: 'Ask again, with the same id',
      actors: ['order service', 'carrier'],
      messages: [
        { from: 0, to: 1, label: 'POST /shipments', note: 'Idempotency-Key: 7301-ship' },
        { from: 0, to: 0, label: 'timeout after 5 s', note: 'state stays "booking requested"' },
        { from: 0, to: 1, label: 'POST /shipments', note: 'same key' },
        { from: 1, to: 0, label: '409 Conflict', note: 'the first request is still running' },
        { from: 0, to: 1, label: 'POST /shipments', note: 'same key, a little later' },
        { from: 1, to: 0, label: '200, booked', note: 'the result of the first request' },
      ],
    },
    {
      type: 'list',
      items: [
        '**Every step and every compensation is idempotent.** Derive the key from the saga and the step (`7301-ship`), not from the attempt, or a repetition is a new order for a second parcel. The API Exchange shows how a server keeps such keys.',
        '**Compensations tolerate a wrong order.** A `release` for a reservation that does not exist yet should be recorded, so that a late `reserve` with the same id is refused.',
        '**Deadlines end at the pivot.** Before it, give up after a time and compensate. After it, only repetition and finally a human help, so park the saga in a list that somebody watches.',
        '**Reconcile.** Once an hour or once a day, compare your books with those of the payment provider and the carrier. It finds what your model of the failures left out.',
      ],
    },
    { type: 'heading', text: 'Living without isolation' },
    {
      type: 'table',
      head: ['What goes wrong', 'Example', 'Countermeasure'],
      rows: [
        ['Dirty read', 'The shop delists a lamp as sold out; a moment later the order is compensated', '**Semantic lock**: the row says `held by order 7301`, not "gone", and readers treat it accordingly'],
        ['Lost update', 'The customer changes the address while the parcel is being booked', 'The state of the order decides: no change while it is `PENDING`, or a condition on the version that was read'],
        ['Decision on old data', 'The price or the credit limit changed since the first step', 'Read the value again in the step that depends on it, and make the update conditional'],
        ['Steps in a different order', '`released` is processed before `reserved`', 'Updates that commute (add and subtract instead of set), or a version per record'],
      ],
    },
    {
      type: 'code',
      title: 'A semantic lock in the inventory service (SQL)',
      code: `-- reserve: one row per order, and the condition that enough is left
UPDATE stock
SET    held = held + 1
WHERE  sku = 'lamp-4411' AND on_hand - held >= 1;      -- UPDATE 0: answer "held or sold out"

INSERT INTO reservations (order_id, sku, state, expires_at)
VALUES (7301, 'lamp-4411', 'HELD', now() + interval '30 minutes');

-- both in one transaction. Later, exactly one of:
--   confirm:  on_hand - 1, held - 1, state = 'SHIPPED'
--   release:  held - 1, state = 'RELEASED'
-- expires_at is for the alarm: ask the saga before you release what looks forgotten`,
    },
    { type: 'heading', text: 'How services find each other' },
    {
      type: 'p',
      text: 'All of this assumes that the order service knows where payments is running, while instances come and go with every deployment. **Service discovery** is a list of healthy instances and a way to ask for it. In Kubernetes the list is kept for you: a pod joins the endpoints of its Service when its readiness probe succeeds. An **API gateway** uses the same list for calls from outside and adds what belongs at the border: TLS, authentication, rate limits, routing by path. It should not contain the saga.',
    },
    {
      type: 'table',
      head: ['Way', 'Who chooses the instance', 'Know this'],
      rows: [
        ['DNS name with a stable virtual IP (Kubernetes ClusterIP)', 'The node, once per **connection**', 'A client that keeps one HTTP/2 or gRPC connection open sends everything to one pod'],
        ['DNS with one record per instance (headless Service, Consul DNS)', 'The client', 'Clients keep answers longer than you think; a dead address stays in use until they ask again'],
        ['Registry with an API (Consul, Eureka)', 'The client library, per request', 'Consul reports changes through long polling; a Eureka client fetches the list every 30 s, so it can be out of date. Every language needs the library'],
        ['Service mesh (Envoy next to the pod or on the node)', 'The proxy, per request', 'The application calls a plain name; retries now exist in two layers, so count them'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Before you build a saga',
      text: 'Ask whether the two things that must change together have to live in two services. If orders and stock are always changed in the same step by the same team, one database and one `COMMIT` are the better design. If they stay apart, write down for each step its compensation, its key and its deadline, then kill the orchestrator between every two steps in a test. The lab next door plays such an evening.',
    },
  ],
  check: [
    {
      question: 'The booking of a parcel times out after 5 s. What does the order service know?',
      options: ['The booking failed, so it can refund', 'The booking succeeded, because the request was sent', 'Nothing about the result, so it asks again with the same key', 'The carrier is down, so it should try another carrier'],
      answer: 2,
      explanation: 'The request may be lost, still running or finished. Repeating it with the same idempotency key is the one move that is safe in all three cases. Another carrier could mean a second parcel.',
    },
    {
      question: 'Which order of steps never moves money for an order that cannot be delivered, and never ships an unpaid parcel?',
      options: ['Authorize the card, book the parcel, capture the payment', 'Capture the payment, book the parcel, refund if that fails', 'Book the parcel, authorize the card, capture the payment', 'Book the parcel and capture the payment in parallel'],
      answer: 0,
      explanation: 'The authorization can still say no and can be dropped for free. After the pivot only the capture is left, which is expected to succeed if you repeat it. Capturing first turns every refused address into a refund.',
    },
    {
      question: 'What is the main weakness of two-phase commit between services?',
      options: ['It needs three round trips instead of two', 'It works only with NoSQL databases', 'It loses data when a participant restarts', 'A prepared participant must keep its locks and wait if the coordinator disappears'],
      answer: 3,
      explanation: 'After the promise a participant may not decide by itself. Until the coordinator is back, its rows stay locked. Prepared transactions survive restarts, which is exactly why they can block for hours.',
    },
    {
      question: 'Stock is deducted at once and added back if the order fails. A second customer is told "sold out" two seconds before the first order is rejected. Which countermeasure fits?',
      options: ['A longer timeout for the second customer', 'A semantic lock: show the unit as held until the first saga has ended', 'Choreography instead of orchestration', 'Running the compensation twice'],
      answer: 1,
      explanation: 'The second customer read a state that did not last, a dirty read. If the reservation is marked as provisional, readers can wait or offer a waiting list instead of drawing a final conclusion.',
    },
  ],
};
