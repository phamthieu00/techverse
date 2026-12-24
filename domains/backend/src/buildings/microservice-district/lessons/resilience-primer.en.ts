import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A network call is not a function call' },
    {
      type: 'p',
      text: 'Inside one process a call either returns or throws, in nanoseconds. Over the network it can also **hang**, succeed on the server while the response is lost, or arrive twice. Every synchronous call between services adds a hop of latency, a new way to fail, and a resource held while waiting: a thread, a goroutine, a pooled connection. The resilience patterns in this building exist to bound those three costs. None of them is needed for a call that never leaves the process, which is the strongest argument for not splitting a system before you must.',
    },
    {
      type: 'table',
      head: ['', 'Modular monolith', 'Microservices'],
      rows: [
        ['Deploy', 'One artifact; modules released together', 'Each service on its own schedule, by its own team'],
        ['Calls between parts', 'In-process: nanoseconds, no partial failure', 'Network: milliseconds, timeouts, retries, versioned APIs'],
        ['Transactions', 'One database transaction across modules', 'One per service; sagas and outboxes across them'],
        ['Failure', 'The process is up or down', 'One slow dependency can exhaust its callers'],
        ['Scaling', 'Scale the whole thing', 'Scale the hot part alone'],
        ['Fits when', 'One team or a few, a domain still being discovered', 'Teams block each other, or parts need different scaling, runtimes or release cadence'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Split along ownership, not along nouns',
      text: 'A modular monolith with enforced boundaries (each module owns its tables, others go through its interface) gives most of the design benefit at none of the network cost, and lets you extract a module later when there is a reason: a team that needs to ship independently, or a component with a different load profile. Splitting “users”, “orders” and “products” into services on day one usually produces a distributed monolith: every request crosses three services that must still be deployed together.',
    },
    { type: 'heading', text: 'Timeouts at every hop' },
    {
      type: 'p',
      text: 'A dependency that is **down** fails fast: connection refused in a millisecond. A dependency that is **slow** holds every caller’s resources for as long as it takes, which is why slow is the more dangerous failure. Little’s law says how many resources: concurrency = arrival rate × time held. At 40 requests a second, a call that takes 250 ms occupies 10 threads; the same call at 25 s occupies 1,000. Most clients wait for ever unless you say otherwise, so a timeout has to be set deliberately on every outbound call, connect and read, sized from the dependency’s real latency (a few times its p99) and not from a round number.',
    },
    {
      type: 'table',
      head: ['Client or proxy', 'Default', 'What happens without a setting'],
      rows: [
        ['Go `http.Client{}` / `http.DefaultClient`', '`Timeout: 0`', 'No overall timeout: a stalled response body blocks for ever'],
        ['Go gRPC (`grpc-go`)', 'No deadline', 'The call waits until the server answers or the connection dies'],
        ['Java `HttpURLConnection` (and Spring `RestTemplate` built on it)', 'connect 0, read 0', '0 means infinite: the thread is parked in a socket read'],
        ['Python `requests`', '`timeout=None`', 'Waits for ever; the docs tell you to always pass a timeout'],
        ['Node.js `fetch` (undici)', '`headersTimeout` and `bodyTimeout` 300 s', 'Five minutes per call before an error'],
        ['HikariCP pool', '`connectionTimeout` 30000 ms', 'A caller waits up to 30 s for a free connection'],
        ['PostgreSQL', '`statement_timeout = 0`', 'A query can run for ever'],
        ['Envoy route', '`timeout: 15s`', 'Envoy answers `504` with flag `UT` after 15 s'],
        ['NGINX', '`proxy_read_timeout 60s`', '`504 Gateway Time-out` after 60 s between reads'],
      ],
    },
    { type: 'heading', text: 'Deadlines shrink as the request goes down' },
    {
      type: 'p',
      text: 'Independent timeouts at each hop are not enough. If the edge gives up at 3 s but the service below waits 10 s for its own dependency, the user has long gone while the work continues, holding resources and adding load. Treat the edge timeout as a **budget**: fix an absolute deadline when the request arrives and let every call below spend from it. Go does this with `context.WithTimeout(r.Context(), …)`; grpc-go then sends the remaining time in the `grpc-timeout` header and the server’s context expires at the same moment. Envoy announces its route timeout to the upstream in `x-envoy-expected-rq-timeout-ms`. Give optional calls a smaller slice than what is left, and keep a reserve to answer with a fallback. Inner timeouts must always be shorter than outer ones.',
    },
    {
      type: 'sequence',
      title: 'One 3 s budget across three hops',
      actors: ['edge-envoy', 'product-api', 'pricing', 'recommendations'],
      messages: [
        { from: 0, to: 1, label: 'GET /products/sku-4411', note: 'x-envoy-expected-rq-timeout-ms: 3000' },
        { from: 1, to: 2, label: 'GetPrice', note: 'grpc-timeout: 2963000u (what is left)' },
        { from: 2, to: 1, label: 'OK after 34 ms' },
        { from: 1, to: 3, label: 'Related', note: 'grpc-timeout: 250000u (optional: its own small slice)' },
        { from: 3, to: 1, label: 'DEADLINE_EXCEEDED at 250 ms', note: 'server context cancelled too' },
        { from: 1, to: 0, label: '200 with cached recommendations', note: 'about 310 ms in total' },
      ],
    },
    {
      type: 'code',
      title: 'Deriving every call from the request’s deadline (Go)',
      code: `func (h *Handler) Product(w http.ResponseWriter, r *http.Request) {
	ms, err := strconv.Atoi(r.Header.Get("x-envoy-expected-rq-timeout-ms"))
	if err != nil || ms <= 0 {
		ms = 3000
	}
	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(ms)*time.Millisecond)
	defer cancel()

	price, err := h.pricing.GetPrice(ctx, &pricingpb.GetPriceRequest{Sku: sku}) // required
	if err != nil {
		http.Error(w, "pricing unavailable", http.StatusServiceUnavailable)
		return
	}

	dl, _ := ctx.Deadline()
	budget := min(time.Until(dl)-200*time.Millisecond, 250*time.Millisecond)
	rctx, rcancel := context.WithTimeout(ctx, budget) // optional: its own, smaller slice
	defer rcancel()
	related, err := h.recs.Related(rctx, &recspb.RelatedRequest{Sku: sku})
	if err != nil {
		related = h.popular.Get(category) // fallback: degrade, do not fail
	}
	render(w, price, related)
}`,
    },
    { type: 'heading', text: 'Retries multiply' },
    {
      type: 'p',
      text: 'A retry turns a transient failure (a reset connection, a failover, one overloaded replica) into a success, and it costs one more call. Problems start when every layer retries on its own: if the gateway, the API and the service each make 3 attempts, one user request becomes up to 3 × 3 × 3 = **27** calls to the bottom dependency at exactly the moment it is struggling. The extra load keeps it overloaded after the original trigger is gone, and the system stays down by itself: a **metastable failure**. The fix is to decide where retries happen and to cap how much extra work they may create.',
    },
    {
      type: 'list',
      items: [
        'Retry at **one** layer, usually the one closest to the failure, and have the others pass errors up. A service that has already retried can say so (gRPC status `UNAVAILABLE` versus `RESOURCE_EXHAUSTED`, an `x-envoy-overloaded` header, or a custom “do not retry” signal).',
        'Retry only what can succeed later: connect errors, `503`, gRPC `UNAVAILABLE`. Do not retry `400`, `401`, `404` or validation errors. Retry timeouts only when the operation is idempotent.',
        'Use exponential backoff with **full jitter**: wait a random time between 0 and `min(cap, base × 2^attempt)`. Without jitter, clients that failed together retry together. Backoff spreads retries in time; it does not reduce how many there are.',
        'Cap retries with a **retry budget**: retries may add at most a fixed share of the calls, for example Envoy’s `retry_budget` (`budget_percent`, default 20 %) or Finagle’s `RetryBudget`; gRPC’s `retryThrottling` uses a token bucket for the same purpose. When everything fails, a budget turns 27× into 1.2× per layer.',
        'Retries must fit inside the caller’s deadline. A retry that starts after the user has gone is pure extra load.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Metastable failures',
      text: 'The tell-tale sign: the database recovered minutes ago, its CPU is pegged, and nearly all of its work is for requests whose callers timed out long ago. Restarting the database does not help, because the retry load comes straight back. What helps is shedding load at the top (rate limiting, turning retries off), cancelling abandoned work (deadline propagation) and then fixing the retry policy so it cannot happen again.',
    },
    { type: 'heading', text: 'Idempotency keys make retried POSTs safe' },
    {
      type: 'p',
      text: 'A timeout does not tell you whether the server did the work. For `GET`, `PUT` and `DELETE` that is fine, because repeating them has the same effect. A `POST /checkout` that charged the card and then timed out on the way back will charge it again when retried. The client fixes this by sending a unique **`Idempotency-Key`** header (a UUID generated once per user action and reused for every retry of it), and the server stores the key with a fingerprint of the request and its response. A repeat with a finished key gets the stored response; a repeat while the first is still running gets `409 Conflict`; the same key with a different body gets `422`. That is how Stripe’s API behaves and what the IETF `Idempotency-Key` header draft describes.',
    },
    {
      type: 'code',
      title: 'An idempotency table and the first statement of every checkout',
      code: `CREATE TABLE idempotency_keys (
  key          text PRIMARY KEY,
  request_hash bytea       NOT NULL,
  status       text        NOT NULL DEFAULT 'in_progress',  -- or 'done'
  response     jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()            -- purge after 24 h
);

INSERT INTO idempotency_keys (key, request_hash)
VALUES ($1, $2)
ON CONFLICT (key) DO NOTHING
RETURNING key;
-- 1 row:  first time, do the work, then UPDATE … SET status='done', response=…
-- 0 rows: a repeat; SELECT it and answer 200 (done), 409 (in_progress)
--         or 422 (request_hash differs)`,
    },
    { type: 'heading', text: 'Circuit breakers' },
    {
      type: 'p',
      text: 'A circuit breaker sits around calls to one dependency and counts outcomes. **Closed**: calls go through and failures are counted. When the failure rate crosses a threshold it trips to **open**: calls fail immediately without touching the network, which saves the caller’s time and gives the dependency room to recover. After a wait it goes **half-open** and lets a few probe calls through: if they succeed it closes, if they fail it opens again. A breaker is only as good as the timeout under it, because a call that hangs never counts as a failure, and the fallback above it, because an open breaker without one just fails faster.',
    },
    {
      type: 'table',
      head: ['Setting', 'Resilience4j default', 'gobreaker default'],
      rows: [
        ['Trips when', '`failureRateThreshold` 50 % or `slowCallRateThreshold` 100 %', '`ReadyToTrip`: more than 5 consecutive failures'],
        ['Measured over', '`slidingWindowSize` 100 calls, at least `minimumNumberOfCalls` 100', 'Counts reset every `Interval` (0: never while closed)'],
        ['A slow call is', '`slowCallDurationThreshold` 60 s or more', 'Not tracked: only errors count'],
        ['Open for', '`waitDurationInOpenState` 60 s', '`Timeout` 60 s'],
        ['Half-open probes', '`permittedNumberOfCallsInHalfOpenState` 10', '`MaxRequests` 1'],
        ['Error when open', '`CallNotPermittedException`', '`circuit breaker is open` (`ErrOpenState`)'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A breaker that never sees the problem',
      text: 'With Resilience4j’s defaults, a dependency that answers every call successfully in 25 s is neither failing nor “slow” (that starts at 60 s), so the breaker stays closed while the callers run out of threads. Set `slowCallDurationThreshold` close to the call’s timeout, put the timeout itself under it, and alert on the breaker’s state.',
    },
    { type: 'heading', text: 'Bulkheads and fallbacks' },
    {
      type: 'p',
      text: 'A **bulkhead**, named after the compartments of a ship, limits how much of a caller one dependency can occupy: a separate connection pool or a semaphore per dependency, sized from its expected concurrency (Little’s law again). When a non-critical dependency is slow, only its compartment fills; requests that need the others keep their threads. Resilience4j’s `Bulkhead` defaults to `maxConcurrentCalls` 25; Envoy’s per-cluster circuit breakers (`max_connections`, `max_pending_requests`, `max_requests`, default 1024 each, and `max_retries`, default 3) do the same job at the proxy. A full bulkhead should answer immediately so the caller can use its **fallback**.',
    },
    {
      type: 'list',
      items: [
        'Serve something cached or generic: last known recommendations, a popular-items list, a default configuration.',
        'Leave the part out: render the page without the “related items” row and mark it degraded in metrics and traces.',
        'Do it later: record the work in an outbox in the same transaction (loyalty points, emails, analytics) and let a worker replay it when the dependency is back.',
        'Fail clearly when there is no honest fallback. Never fake a price, a balance or a payment result; return `503` with `Retry-After` instead.',
        'Classify dependencies as critical or optional before the incident, and test the fallbacks: a fallback that has never run is a guess.',
      ],
    },
    { type: 'heading', text: 'Correlation IDs and distributed tracing' },
    {
      type: 'p',
      text: 'When one request crosses five services, its logs are scattered across five deployments. A **correlation id** carried on every hop and written in every log line lets you put them back together. The standard carrier is the W3C Trace Context **`traceparent`** header: a version, a 16-byte trace id shared by the whole request, an 8-byte parent id naming the calling span, and flags (`01` = sampled). Tracing libraries such as OpenTelemetry read it on the way in, create a child span, and write a new `traceparent` with the same trace id on every outbound call; `tracestate` carries vendor data alongside. The trace then shows where the time went: a 15 s gateway span with a 25 s child under it says, at a glance, which hop has no timeout.',
    },
    {
      type: 'code',
      title: 'traceparent, and the same ids in a log line',
      code: `traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
             │  │                                │                └ flags: 01 = sampled
             │  │                                └ parent id: the caller's span (8 bytes)
             │  └ trace id: the whole request (16 bytes)
             └ version

2026-12-23T14:03:03.231Z  WARN 1 --- [http-nio-8080-exec-88] [4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7] c.s.checkout.CheckoutController : loyalty call took 25004 ms`,
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where this building simplifies',
      text: 'The visualization uses fixed hop latencies and lets the gRPC client and server see the deadline at the same instant. The lab is a fluid model stepped once a second: callers react to the failure rate of the previous second, retries happen within the second, queries succeed only if they are served in the second they arrive, and backoff is not modelled. The challenge steps one second at a time with whole cohorts of requests, fixed service times, and a request holding its thread for its whole service time. Real systems add variance, connection reuse and autoscaling; the failure modes are the same.',
    },
  ],
  check: [
    {
      question: 'A service receives 40 requests a second. Each request makes a call that normally takes 200 ms but now takes 20 s, and there is no timeout. Roughly how many threads does the service need just to hold those calls?',
      options: ['40', '8', '800', 'It depends only on CPU count'],
      answer: 2,
      explanation: 'Little’s law: concurrency = arrival rate × time in the system = 40/s × 20 s = 800. At 200 ms it was 8. A slow dependency multiplies the resources held by every caller, which is why it needs a timeout and a bulkhead.',
    },
    {
      question: 'The gateway, the API and the inventory service each retry failed calls up to 3 attempts. The inventory database fails every query for a few seconds. How many queries can one user request cause?',
      options: ['3', '9', '27', '81'],
      answer: 2,
      explanation: 'Each layer multiplies the calls below it: 3 × 3 × 3 = 27. Retry at one layer and cap retries with a budget so a failure does not multiply the load on the thing that is failing.',
    },
    {
      question: 'The edge gives a request 3 s. Product-api calls recommendations with `context.Background()`, and recommendations takes 9 s. What happens?',
      options: ['The user gets the page after 9 s', 'The user gets a 504 at 3 s, and product-api and recommendations keep working for about 6 more seconds for nobody', 'grpc-go applies a default 3 s deadline', 'Envoy cancels the recommendations query'],
      answer: 1,
      explanation: '`context.Background()` has no deadline and is never cancelled, so nothing tells the inner call that the outer one ended. Derive every call from the request’s context so the deadline propagates.',
    },
    {
      question: 'A Resilience4j breaker with default settings wraps a call that succeeds every time but takes 25 s. What state is it in after 1,000 calls?',
      options: ['Open, because the calls are slow', 'Half-open', 'Closed: nothing fails and 25 s is below the 60 s slow-call threshold', 'Disabled'],
      answer: 2,
      explanation: 'By default only failures and calls of 60 s or more count. A breaker needs a timeout under it, and a `slowCallDurationThreshold` close to that timeout, to notice slowness.',
    },
    {
      question: 'A mobile app retries `POST /checkout` after a 504. Which change prevents a second charge?',
      options: ['Retry with a GET instead', 'Send the same `Idempotency-Key` on the retry and have the server return the stored result or 409 while the first is in progress', 'Increase the gateway timeout', 'Add a circuit breaker in the app'],
      answer: 1,
      explanation: 'A 504 means the edge stopped waiting, not that the server did nothing. The idempotency key lets the server recognise the retry as the same operation and avoid doing it twice.',
    },
  ],
};
