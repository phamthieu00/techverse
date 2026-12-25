import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Logs that a machine can read' },
    {
      type: 'p',
      text: 'An alert tells you **that** something is wrong. This lesson is about the next question: what happened to this one order? It starts with the logs. A sentence such as `payment for order 4711 failed after 3 tries` is easy to read and hard to search. A **structured log** writes the same facts as fields, usually one JSON object per line. The message stays constant, and what varies goes into fields, so you can filter, count and group.',
    },
    {
      type: 'code',
      title: 'One event, one line, and a query over many',
      code: [
        '{"time":"2026-12-21T20:35:30.412Z","level":"ERROR","service":"invoice-worker",',
        ' "msg":"invoice failed","order_id":"o-4711","attempt":3,"error":"pdf-service: 503",',
        ' "trace_id":"4bf92f3577b34da6a3ce929d0e0e4736","span_id":"00f067aa0ba902b7"}',
        '',
        '# Loki: failed invoices in the last hour, by error',
        'sum by (error) (count_over_time({service_name="invoice-worker"} | json | level="ERROR" [1h]))',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Level', 'Meaning', 'Example'],
      rows: [
        ['`ERROR`', 'An operation failed for good, and somebody should look at it', 'The invoice was given up after 3 attempts'],
        ['`WARN`', 'Strange, but handled', 'The second attempt worked'],
        ['`INFO`', 'A business event worth keeping', 'Order accepted'],
        ['`DEBUG`', 'Details for the developer, off in production', 'The SQL statement and its parameters'],
      ],
    },
    {
      type: 'p',
      text: 'Log an error **once**, where it is handled. If every layer logs it and throws it again, one failure looks like five. An expired card is not an `ERROR` either: the system worked, the customer has to act. Levels only help if `ERROR` stays rare enough to be read.',
    },
    { type: 'heading', text: 'One id for the whole request' },
    {
      type: 'p',
      text: 'A **trace** is the tree of everything one request caused. Each step is a **span** with a name, a start, a duration, a status, a parent and **attributes** such as `http.route` or `messaging.destination.name`. What ties the spans together is the **trace context**. Between services it travels in the W3C header `traceparent`. The Microservice District on Backend Island introduces it. Here we look at where it gets lost.',
    },
    {
      type: 'table',
      head: ['Part of 00-4bf92f…4736-00f067…02b7-01', 'Length', 'Meaning'],
      rows: [
        ['`00`', '1 byte', 'Version of the format'],
        ['`4bf92f3577b34da6a3ce929d0e0e4736`', '16 bytes', 'Trace id, the same for the whole request'],
        ['`00f067aa0ba902b7`', '8 bytes', 'Id of the calling span, which becomes the parent'],
        ['`01`', '1 byte of flags', 'The lowest bit means sampled: the caller may have recorded this trace'],
      ],
    },
    {
      type: 'p',
      text: 'Write `trace_id` into every log line, and let the log library do it from the current context, not by hand. Then a log line leads to the trace and the trace leads to all log lines of the request. A third link goes from metrics to traces: an **exemplar** is one trace id stored with a histogram bucket, so that a click on the slow bucket of a graph opens a real slow request.',
    },
    { type: 'heading', text: 'Where the context gets lost' },
    {
      type: 'p',
      text: 'Inside a process, the current span sits in a variable that belongs to the thread or to the async call chain. Instrumented HTTP clients read it and write the header. At every other hand-over, somebody has to carry it.',
    },
    {
      type: 'sequence',
      title: 'An outbox between the request and the queue',
      actors: ['checkout-api', 'outbox table', 'relay', 'Kafka', 'worker'],
      messages: [
        { from: 0, to: 1, label: 'INSERT order, message, traceparent', note: 'the context waits in a column' },
        { from: 0, to: 0, label: 'answer the customer, request over' },
        { from: 2, to: 1, label: 'SELECT unsent messages' },
        { from: 2, to: 3, label: 'publish, header traceparent', note: 'span "send orders", child of the stored context' },
        { from: 3, to: 4, label: 'deliver, seconds later' },
        { from: 4, to: 4, label: 'extract, span "process orders"' },
      ],
    },
    {
      type: 'list',
      items: [
        '**A table or a file in between** (the outbox from Kafka Junction, a nightly job): store the `traceparent` with the record. If the relay injects its own current context, all messages of one poll hang in the trace of the polling loop.',
        '**A message queue**: the producer injects into the message headers, the consumer extracts. Many client libraries are instrumented for it. A proxy or an old format without headers breaks the chain.',
        '**A thread pool**: the task runs on another thread, which has no current span. In Java, `Context.taskWrapping(executor)` hands it over, and the OpenTelemetry Java agent does the same for the common pools.',
        '**A gateway** that removes unknown headers: let `traceparent` and `tracestate` pass.',
      ],
    },
    {
      type: 'p',
      text: 'A consumer that handles 100 messages in one span has a problem: a span has only **one** parent. For this there are **span links**, which point to any number of other spans. The OpenTelemetry conventions for messaging use links as the default connection between consumer and producer, and allow the parent relation for single messages. The difference matters for sampling: with a parent, producer and consumer are one trace and share one decision. With a link they are two traces, and one half may be missing.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Baggage travels further than you think',
      text: 'The header `baggage` carries your own pairs, for example `tenant=t-17`, to every service after you. It does not appear on spans by itself: code or a processor has to copy it. It is also sent with calls to **other companies**, unless you remove it at the border. Services have to pass on up to 64 entries and 8,192 bytes, and every byte is added to every call. No names, no emails, no tokens.',
    },
    { type: 'heading', text: 'Sampling: do the arithmetic' },
    {
      type: 'p',
      text: 'The first lesson compared head and tail sampling. Now with numbers. A shop with 600 requests per second and 6 spans each makes **311 million spans a day**. At an assumed 1 KB per span that is 311 GB. **Head sampling** at 1% leaves 3 GB, and also only 1% of the failures: if a rare error happens 100 times a day, the chance to have even one trace of it is 1 - 0.99^100, about 63%. **Tail sampling** that keeps every error (0.8%), everything slow (0.8%) and 1% of the rest stores about 8 GB, and no failure is missing.',
    },
    {
      type: 'code',
      title: 'Two layers of Collectors (collector-contrib v0.167.0)',
      code: [
        '# layer 1, on every node: same trace id, same instance of layer 2',
        'exporters:',
        '  load_balancing:',
        '    routing_key: traceID',
        '    protocol: { otlp: { tls: { insecure: true } } }',
        '    resolver: { dns: { hostname: sampler-headless.monitoring.svc.cluster.local } }',
        '',
        '# layer 2, a few instances: waits, then decides on the whole trace',
        'processors:',
        '  tail_sampling:',
        '    decision_wait: 60s       # longer than the slowest path, queue included',
        '    num_traces: 50000        # more than new traces per second x decision_wait',
        '    policies:',
        '      - { name: errors, type: status_code, status_code: { status_codes: [ERROR] } }',
        '      - { name: slow, type: latency, latency: { threshold_ms: 2000 } }',
        '      - { name: rest, type: probabilistic, probabilistic: { sampling_percentage: 1 } }',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Each number has a reason. **One instance per trace**: a Collector that holds only the checkout half sees no error and drops it. **`decision_wait`**: spans that arrive after the decision inherit it, so an error 40 seconds later comes too late for a wait of 10 seconds. **`num_traces`**: 200 new traces per second and instance for 60 seconds are 12,000 traces. At 300 seconds it would be 60,000, above the limit, and the oldest are thrown out **before** anybody has decided. The metric `otelcol_processor_tail_sampling_sampling_trace_dropped_too_early` counts them. Also note that `latency` measures from the first start to the last end, so time in a queue counts as slow. And the SDKs must send everything: head sampling in front of it would already have thrown the errors away.',
    },
    { type: 'heading', text: 'What logs cost, and what must not be in them' },
    {
      type: 'p',
      text: 'Logs are often the largest part of the bill: 600 requests per second with 5 lines of 400 bytes are 104 GB a day. Drop health checks, turn off `DEBUG`, sample repeated successes, and keep errors. Then there is **cardinality**. Loki makes one stream for each combination of label values, so labels are for things with few values: service, namespace, level. A trace id as a label creates a stream for each request, and by default a tenant may have 5,000 active streams. Ids belong into the line or into structured metadata.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Personal data in logs',
      text: 'A logged request body contains names, addresses, sometimes passwords. Logs are read by many people, copied to several systems and kept for months, and a request to delete a person\'s data applies there too. Log ids, not people. Choose fields from an **allow list** in the code: a list of forbidden fields always misses the next one. The `redaction` processor of the Collector is a second net, not the first. And if a token was logged, treat it as stolen and rotate it.',
    },
  ],
  check: [
    {
      question: 'Producer and consumer are instrumented. Traces of the worker start at "process orders" without a parent. Between the two, a relay reads an outbox table and publishes. What is the most likely cause?',
      options: ['The decision_wait of the Collector is too short', 'The context was not stored with the row, so the relay has none to pass on', 'The worker has a different clock', 'The trace id is too long for a Kafka header'],
      answer: 1,
      explanation: 'The context lived in the memory of the producer. The relay is another process and starts from nothing. A sampling problem would show spans with a missing parent, not a new trace id.',
    },
    {
      question: 'Three Collectors run tail sampling behind a normal Kubernetes Service. Errors are kept, but their traces have holes. Why?',
      options: ['Each Collector sees only some spans of a trace and decides alone', 'The sampling percentage is too low', 'Tail sampling keeps only the spans with an error', 'num_traces is too large'],
      answer: 0,
      explanation: 'The instance that saw the error keeps its fragment, and the others drop theirs. A first layer with the load_balancing exporter sends all spans of a trace id to the same instance.',
    },
    {
      question: '500 new traces per second reach one Collector. num_traces is 50,000. Somebody raises decision_wait from 60 to 180 seconds. What happens?',
      options: ['Nothing, traces only take longer to appear', 'The Collector stores 3 times as many traces in Tempo', 'Late spans are now ignored', '90,000 traces would have to wait, so the oldest are dropped without a decision'],
      answer: 3,
      explanation: '500 x 180 = 90,000. There is room for 50,000, so traces are evicted after about 100 seconds, before the decision. Raise num_traces and the memory with it, or add instances.',
    },
    {
      question: 'You want to find all log lines of one trace in Loki. Where does the trace id belong?',
      options: ['In a label, because labels are indexed', 'In the message text, so people can read it', 'In a field of the line or in structured metadata', 'In the name of the log file'],
      answer: 2,
      explanation: 'As a label, every request would create a new stream, and Loki is not built for that. As a field, you select the service by label and filter the lines by trace id.',
    },
  ],
};
