import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A server that exists for one request' },
    {
      type: 'p',
      text: 'With **AWS Lambda** you upload a function and AWS runs it when something happens: an HTTP request, a message in a queue, a new object in a bucket, a schedule. There is no instance to patch and nothing to pay while nothing happens. The servers are still there, and their habits become yours: they start, they are limited in number, and they repeat work. This lesson is about those habits.',
    },
    {
      type: 'sequence',
      title: 'Cold start and warm start',
      actors: ['caller', 'Lambda', 'execution environment'],
      messages: [
        { from: 0, to: 1, label: 'invoke' },
        { from: 1, to: 2, label: 'create: load the code, start the runtime', note: 'cold start' },
        { from: 2, to: 2, label: 'run the code outside the handler', note: 'imports, clients, connections' },
        { from: 2, to: 0, label: 'handler runs, response' },
        { from: 0, to: 1, label: 'invoke again' },
        { from: 1, to: 2, label: 'thaw the same environment', note: 'warm: handler only' },
      ],
    },
    {
      type: 'p',
      text: 'An **execution environment** is a small isolated machine for one version of one function. It handles **one request at a time**. After the answer it is frozen and kept for a while; the next request may find it, with global variables and open connections intact, or may not. So create clients and connections outside the handler, and never rely on finding anything in memory or in `/tmp`. The first run in a new environment pays for the setup. That is the **cold start**, it is billed like any other time, and it happens whenever the number of parallel requests rises, not only after a quiet night. Smaller packages and fewer imports help most.',
    },
    { type: 'heading', text: 'Memory is the CPU setting' },
    {
      type: 'table',
      head: ['Memory', 'Share of a vCPU', 'One order: 0.4 s waiting, 0.25 s computing', 'Compute cost of a million orders'],
      rows: [
        ['128 MB', '7 %', '3.86 s', '$6.43'],
        ['512 MB', '29 %', '1.26 s', '$8.43'],
        ['1,024 MB', '58 %', '0.83 s', '$11.09'],
        ['1,769 MB', '100 %', '0.65 s', '$14.97'],
        ['3,008 MB', '170 %', '0.65 s', '$25.46'],
      ],
    },
    {
      type: 'p',
      text: 'You choose memory from 128 to 10,240 MB, and CPU comes in proportion: 1,769 MB is one full vCPU. The price is memory × time, so a function that only computes costs about the same at any size below that and just gets faster. Time spent waiting is different, because you pay for the memory while nothing happens. Above one vCPU, single-threaded code gains nothing. The table uses the arm64 list price in eu-west-1 at the time of writing, for the order handler of the lab in this building. Measure your own function at three or four sizes instead of guessing.',
    },
    { type: 'heading', text: 'Concurrency: how many at once' },
    {
      type: 'p',
      text: '**Concurrency** is the number of environments working at one moment: requests per second × seconds per request. 200 requests a second of 0.5 seconds need 100. An account starts with 1,000 per Region, shared by all functions, and new accounts can have less. Beyond the limit callers get error 429. One function can also grow only by 1,000 environments every 10 seconds.',
    },
    {
      type: 'table',
      head: ['Setting', 'What it does', 'Price', 'Use it to'],
      rows: [
        ['Reserved concurrency', 'Sets aside a part of the account limit for one function. It is a guarantee and a ceiling', 'Free', 'Protect an important function, or protect a database from this one'],
        ['Provisioned concurrency', 'Keeps environments initialized for a version or alias', 'Per GB-second, used or not', 'Avoid cold starts on a steady, latency-sensitive path'],
        ['SnapStart', 'Starts from a snapshot of an initialized environment, for some runtimes', 'Depends on the runtime', 'Shorten a slow start without paying for idle environments'],
        ['Maximum concurrency of an SQS source', 'Limits how many batches of this queue run at once, 2 to 1,000', 'Free', 'Drain a queue at the speed the next system can take'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Every environment brings its own connection',
      text: 'A connection pool in a function serves one request at a time, so 500 environments mean 500 connections. A relational database gives up long before Lambda does. Limit the concurrency, open one connection per environment outside the handler, and put **RDS Proxy** between them. It shares a small number of database connections among many clients.',
    },
    { type: 'heading', text: 'The shortest timeout wins' },
    {
      type: 'list',
      items: [
        '**Function timeout**: 3 seconds unless you change it, at most 30 minutes. Set it a little above the slowest normal run. When it is reached, the environment is stopped in the middle of a line.',
        '**API Gateway** does not wait that long. A REST API gives its integration 29 seconds by default, and only Regional and private APIs can ask for more. An HTTP API allows 30 seconds at most. The client gets an error while the function keeps running, and usually tries again.',
        '**Anything longer is a job.** Accept it, put it on a queue, answer `202` with an ID, and let the client ask for the result or wait for a notification.',
        '**Calls inside the function** need timeouts shorter than its own. Otherwise a slow partner uses up the whole time and you never get to log the reason.',
      ],
    },
    { type: 'heading', text: 'A queue in front of a function' },
    {
      type: 'p',
      text: 'An *event source mapping* reads the queue for you and calls the function with a batch of up to 10 messages by default. A message that is being processed is not gone, only **hidden**, for the length of the **visibility timeout** (30 seconds by default). If the function succeeds, Lambda deletes the batch. If not, the messages appear again when the time is up. That is why SQS promises *at least once*, and why you need the next four settings.',
    },
    {
      type: 'code',
      title: 'A queue, a dead-letter queue and a mapping that fit together',
      code: [
        '# function timeout 30 s, so the queue waits 6 × 30 s',
        '$ aws sqs set-queue-attributes --queue-url "$QUEUE_URL" --attributes \'{',
        '    "VisibilityTimeout": "180",',
        '    "RedrivePolicy": "{\\"deadLetterTargetArn\\":\\"arn:aws:sqs:eu-west-1:123456789012:orders-dlq\\",\\"maxReceiveCount\\":\\"5\\"}" }\'',
        '',
        '$ aws lambda create-event-source-mapping --function-name charge-orders \\',
        '    --event-source-arn arn:aws:sqs:eu-west-1:123456789012:orders-to-charge \\',
        '    --batch-size 10 --scaling-config \'{"MaximumConcurrency": 20}\' \\',
        '    --function-response-types ReportBatchItemFailures',
        '',
        '# what the handler returns when only message 7 failed',
        '{ "batchItemFailures": [ { "itemIdentifier": "059f36b4-87a3-44ab-83d2-661975830a7d" } ] }',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Visibility timeout ≥ 6 × function timeout**, plus the batch window if you use one. If it is shorter than a run, the queue hands the same messages to a second environment while the first is still working. Lambda checks the pair when you create or change the mapping, but not when you change the timeout of the function.',
        '**Partial batch response.** Without it, one failed message sends the whole batch back, including the nine that were done. With it, only the reported ones return. The handler has to catch errors per message; an exception that escapes still fails everything.',
        '**A dead-letter queue** takes messages that were received `maxReceiveCount` times, 5 or more to survive short trouble. Without one, a poison message goes round until its retention ends, 4 days by default. Put an alarm on the first message in it, and give it a longer retention than the source.',
        '**Maximum concurrency**, not a low reserved concurrency, slows a queue down. If the function itself is throttled, messages can use up their receives without ever being tried.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Make the second delivery harmless',
      text: 'No setting turns *at least once* into *exactly once*. An **idempotent** handler has the same effect however often a message arrives. Send the order ID as the idempotency key of the payment. If the work is a write in your own database, insert the ID into a table with a unique constraint **in the same transaction** as that write. The outbox and consumer patterns in Kafka Junction on Backend City go deeper.',
    },
    { type: 'heading', text: 'Cheap when quiet, not always when busy' },
    {
      type: 'table',
      head: ['Requests a month', 'HTTP API', 'Lambda requests', 'Lambda compute', 'Total', 'Two m7g.large, always on'],
      rows: [
        ['1 million', '$1.11', '$0.20', '$0.67', '$1.98', '$132.86'],
        ['500 million', '$533.00', '$100.00', '$333.34', '$966.34', '$132.86'],
      ],
    },
    {
      type: 'p',
      text: 'The table assumes 100 ms at 512 MB on arm64, list prices in eu-west-1 at the time of writing, no free tier. The two servers have no load balancer in this sum, and somebody has to patch them, so the comparison is rough. The shape is what matters: functions cost per request, servers cost per hour. 500 million a month is about 190 a second, a load that two busy servers may well carry. Choose functions for work that is rare, uneven or glued to an event. For a constant stream do the calculation again, and notice that the API in front can cost more than the code behind it.',
    },
  ],
  check: [
    {
      question: 'A single-threaded function computes for 0.5 seconds at 1,769 MB and hardly waits. You give it 3,538 MB. What happens?',
      options: ['It takes half the time at the same cost', 'It takes about as long and costs about twice as much', 'It has no cold starts any more', 'It can handle two requests at once in one environment'],
      answer: 1,
      explanation: 'At 1,769 MB the function already has a full vCPU. One thread cannot use a second one, so you pay for twice the memory for the same time.',
    },
    {
      question: 'The function timeout is raised from 30 to 180 seconds. The visibility timeout of its SQS queue stays at 60. What can happen to a batch that takes 120 seconds?',
      options: ['Lambda rejects the change of the timeout', 'The batch is stopped after 60 seconds', 'The queue delivers the messages a second time while the first run is still working', 'The messages go straight to the dead-letter queue'],
      answer: 2,
      explanation: 'After 60 seconds the messages become visible again and another environment takes them. Lambda compares the two values only when the event source mapping is created or changed.',
    },
    {
      question: 'One message in a batch of ten always throws an exception. Nine others are charged several times. Which change is meant for this?',
      options: ['ReportBatchItemFailures with a handler that returns the failed IDs', 'More memory for the function', 'Provisioned concurrency', 'A longer retention period of the queue'],
      answer: 0,
      explanation: 'Without partial responses the whole batch returns to the queue. With them only the failed message comes back, and after enough receives it moves to the dead-letter queue.',
    },
    {
      question: 'During a sale a function scales to 600 environments and the PostgreSQL database refuses connections. What is the best first step?',
      options: ['Raise the memory of the function', 'Open the connection inside the handler and close it at the end', 'Request a higher account concurrency', 'Limit the concurrency and put RDS Proxy between function and database'],
      answer: 3,
      explanation: 'Each environment holds its own connection. A limit keeps the number in check, and the proxy lets many clients share few connections. Opening one per request adds load without reducing the peak.',
    },
  ],
};
