import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One door to every model' },
    {
      type: 'p',
      text: 'The first AI feature of a company calls a provider directly, with a key in its own configuration. By the fifth feature there are five keys, five ways to try again after an error, and nobody can say which team caused the bill. An **AI gateway** is a service that stands between all applications and all models. Applications send it requests in one format and ask for a route such as `chat-default`; the gateway decides which model at which provider answers. It holds the keys of the providers, counts and limits what each team uses, deals with failures and writes down what happened.',
    },
    {
      type: 'stack',
      title: 'What a request passes on its way in',
      layers: [
        { label: 'Who is asking', detail: 'a key per application and environment; the keys of the providers stay inside', tone: 'primary' },
        { label: 'May it', detail: 'budget of the month, tokens per minute, allowed models', tone: 'primary' },
        { label: 'What may leave the house', detail: 'names, card numbers and secrets are replaced or the request is refused', tone: 'warn' },
        { label: 'Is the answer known', detail: 'exact or semantic cache; see the next lesson', tone: 'accent' },
        { label: 'Where to', detail: 'route, prompt version, timeout, retries, fallback', tone: 'accent' },
        { label: 'What happened', detail: 'one span with model, tokens, time, cost and result', tone: 'muted' },
      ],
    },
    { type: 'heading', text: 'Limits in requests and in tokens' },
    {
      type: 'p',
      text: 'An ordinary web service limits requests per second, because its requests are about equally heavy. Requests to a model are not: a chat question may hold 800 tokens and a contract 40,000. Providers therefore set several limits at once, requests per minute and tokens per minute, often with separate numbers for input and output. Whichever is reached first answers with status 429. A gateway needs the same two measures for its own teams, or a night job that reads documents takes the tokens of the chat that customers are waiting for.',
    },
    {
      type: 'p',
      text: 'The usual mechanism is the **token bucket**. A bucket fills at a steady rate up to a fixed capacity, and every request takes out as many tokens as it needs. If there are not enough, the request waits or is refused. The rate sets the average, the capacity sets how large a burst may be. A limit written as “600,000 tokens per minute” can thus still refuse requests within a quiet minute, when many arrive in the same second.',
    },
    {
      type: 'code',
      title: 'A token bucket by hand',
      code: `limit      600,000 tokens per minute = 10,000 per second
capacity    60,000 tokens             (the largest burst)
request     12,000 input + 1,000 reserved for the answer = 13,000

time    request   in the bucket   after it
0.0 s   1         60,000          47,000
0.0 s   2         47,000          34,000
0.0 s   3         34,000          21,000
0.0 s   4         21,000           8,000
0.0 s   5          8,000          refused: 5,000 are missing
0.5 s   5         13,000               0   5,000 / 10,000 per second = 0.5 s`,
    },
    {
      type: 'p',
      text: 'Nobody knows beforehand how long an answer will be. A gateway therefore reserves the largest answer the request allows and puts the rest back afterwards. An application that sets this maximum to 32,000 for answers of 300 tokens blocks a hundred times what it uses. Some providers count in the same way and others do not, so read the page about rate limits of each one. Besides the limit per minute, give each team a **budget per month** with a warning at half and at 80 percent, and decide in advance what happens at 100 percent: refuse, or change to a cheaper route.',
    },
    { type: 'heading', text: 'Timeouts, retries and what they cost' },
    {
      type: 'p',
      text: 'One number for the timeout is not enough. For a streamed answer there are three clocks: the time to the first chunk, the longest gap between two chunks, and the whole answer. The first two can be short, because a stream that has not begun after ten seconds rarely begins at all. An answer that is not streamed has only the third clock, and it must be longer than the longest honest answer: at 80 tokens per second, 2,000 tokens take 25 seconds. A timeout chosen for a chat will cut off every long document. The other way round, a common client library waits **ten minutes** by default, which no person in a chat will do.',
    },
    {
      type: 'table',
      head: ['What came back', 'Try again?', 'Remarks'],
      rows: [
        ['429, too many requests', 'yes, later', 'Wait as long as the `retry-after` header says. A 429 because the monthly budget is used up will not go away by waiting.'],
        ['500, 502, 503, or “overloaded”', 'yes', 'With growing, random pauses; two attempts are usually enough before the fallback.'],
        ['Timeout before the first chunk', 'once', 'The provider may still be working on the first attempt, and may bill it.'],
        ['The stream breaks in the middle', 'only if nothing was shown', 'A new attempt writes a different text. It cannot continue the old one.'],
        ['400, 401, 403, 404', 'never', 'The same request will fail again. A 404 can mean that the model has been retired.'],
        ['A refusal or an invalid format', 'not blindly', 'This is an answer, not a failure of the network. Prompt Studio shows how to repair it.'],
      ],
    },
    {
      type: 'p',
      text: 'Between two attempts the client waits, twice as long each time and up to a limit: 0.5, 1, 2, 4, 8, 8 seconds. These are ceilings. The real pause is drawn at random between zero and the ceiling, which is called **full jitter**. Without it, a thousand clients that failed together come back together. Three retries wait 0.25 + 0.5 + 1 = 1.75 seconds on average. The Microservice District on the Backend island shows how such a retry storm keeps a service down.',
    },
    {
      type: 'code',
      title: 'Why a retry is not free here',
      code: `prices         $4 per million input tokens, $20 per million output tokens (invented)
document       12,000 tokens in, 1,500 out
one answer     12,000 × $4/M + 1,500 × $20/M = $0.048 + $0.030 = $0.078

cut off after 80% of the answer
wasted         12,000 × $4/M + 1,200 × $20/M = $0.048 + $0.024 = $0.072

three layers, each with 2 retries
queue 3 × client library 3 × gateway 3 = 27 attempts
if every one is cut off and still billed in full: 27 × $0.078 = $2.11`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Retry in one layer only',
      text: 'Client libraries of the large providers try again twice by default, and few teams notice. If the gateway retries, set the library to zero. If a queue redelivers the work, that is a retry too. Attempts of different layers **multiply**, and each layer believes that it is being careful. A second protection is a retry budget: no more than, say, one retry for every ten requests of a route, whatever happens.',
    },
    { type: 'heading', text: 'Another model as a way out' },
    {
      type: 'p',
      text: 'After the last attempt a **fallback** sends the request to another model. It has to stand at another provider or in another region, otherwise it fails together with the first one. A **circuit breaker** makes this fast: after a few failures in a row the gateway stops trying the first model at all, and lets a single test request through every half minute. When that one succeeds, the breaker closes again.',
    },
    {
      type: 'sequence',
      title: 'Failure, breaker, way back',
      actors: ['Chat', 'Gateway', 'North', 'South'],
      messages: [
        { from: 0, to: 1, label: 'request 1' },
        { from: 1, to: 2, label: 'attempt', note: 'no first chunk in 8 s, fifth failure in a row' },
        { from: 1, to: 3, label: 'fallback', note: 'the breaker for North opens' },
        { from: 3, to: 0, label: 'answer, first chunk after about 9 s' },
        { from: 0, to: 1, label: 'request 2' },
        { from: 1, to: 3, label: 'directly', note: 'no attempt at North, no lost time' },
        { from: 1, to: 2, label: 'test request after 30 s', note: 'if it succeeds, the breaker closes' },
      ],
    },
    {
      type: 'p',
      text: 'A second model is not a spare tyre that simply fits. Before it goes into the configuration, test it with everything your route uses: the prompt (it may need its own version), tool definitions and the output schema, the length of the context, and the quality on your evaluation set. Check as well whether your contracts allow the data to go there at all. Then send it a small share of the real traffic, one or two percent, every day. A route that runs only in an emergency tends to be broken when the emergency comes.',
    },
    { type: 'heading', text: 'Streams, personal data and the log' },
    {
      type: 'list',
      ordered: false,
      items: [
        '**Streaming.** Every proxy between model and browser may collect data before passing it on. With nginx, `proxy_buffering off` or the response header `X-Accel-Buffering: no` switches that off for a route. Raise its read timeout as well: the default of 60 seconds counts the silence between two pieces of data, and a model that thinks for two minutes is silent.',
        '**Status codes.** A stream answers 200 when it begins. An error that comes later arrives as an event inside the stream. A dashboard that counts only status codes misses it.',
        '**Personal data.** Replacing names and numbers before the request leaves lowers the risk. It misses some and it replaces some that the model needed, so measure both on your own texts, and do not treat the filter as permission to send anything.',
        '**Audit log.** Who called which model when, with which version of prompt and rules, and with what result. Keep the texts apart from it, with stricter access and a shorter lifetime. The leak is often the log.',
      ],
    },
    { type: 'heading', text: 'Build, buy, or not yet' },
    {
      type: 'table',
      head: ['', 'A library in each service', 'A finished gateway', 'Your own gateway'],
      rows: [
        ['Fits', 'one or two features, one team', 'several teams, usual needs', 'unusual rules, very high volume'],
        ['You get', 'a start in a day', 'keys, limits, routes, logs without writing them', 'exactly what you need'],
        ['You pay with', 'limits and costs that nobody sees as a whole', 'a dependency that lags behind new features of the providers', 'people who maintain it for years'],
        ['Check first', 'where the keys are', 'where prompts are stored, what happens when it fails, how it streams', 'whether the finished ones really cannot do it'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'The door can get stuck',
      text: 'A gateway is a single point of failure for every AI feature you have. Run several copies, keep its state (buckets, breakers, budgets) in a store that may fail without stopping requests, and decide whether requests pass or stop when the budget cannot be read. A few milliseconds of its own time do not matter next to a model. Its availability does.',
    },
  ],
  check: [
    {
      question: 'A team has a bucket with 30,000 tokens of capacity that refills at 5,000 tokens per second. It is full when three requests of 14,000 tokens arrive at the same moment. What happens?',
      options: [
        'All three pass, because the limit is 300,000 tokens per minute',
        'Two pass; the third has to wait 2.4 seconds',
        'Two pass; the third has to wait 2.8 seconds',
        'One passes; the others wait until the bucket is full again',
      ],
      answer: 1,
      explanation: 'After two requests 2,000 tokens are left. The third needs 14,000, so 12,000 are missing, and at 5,000 per second that takes 2.4 seconds. The bucket does not have to be full again, and the limit per minute says nothing about one moment.',
    },
    {
      question: 'A service that writes long reports without streaming loses almost all of them since its timeout was set to 10 seconds, and its costs have risen. What explains both?',
      options: [
        'The provider charges a fee for connections that are closed early',
        'Short timeouts make the model write longer answers',
        'The reports take longer than 10 seconds; each attempt is cut off, may still be billed, and is then repeated',
        'The rate limit counts closed connections twice, so the requests are refused',
      ],
      answer: 2,
      explanation: 'Without streaming, the timeout has to cover the whole answer. The provider often finishes and bills what nobody receives, and every retry repeats the loss. A longer timeout for this route, or streaming with a timeout for the first chunk, removes the cause.',
    },
    {
      question: 'The client library tries again twice, the gateway tries again three times, and the queue hands a job out twice. How many calls to the provider can one job cause in the worst case?',
      options: ['24', '7', '12', '18'],
      answer: 0,
      explanation: 'Retries are additional attempts: 3 attempts of the library times 4 at the gateway times 2 deliveries make 24. Adding the numbers gives a figure that looks harmless, and that is why the multiplication is so often overlooked.',
    },
    {
      question: 'A stream breaks off after the user has already read two sentences. Which reaction is sound?',
      options: [
        'Send the same request again and append the new text to the old one',
        'Switch to the fallback model, which continues at the right word',
        'Raise the timeout for the first chunk and wait',
        'Say that the answer was interrupted and offer to start again',
      ],
      answer: 3,
      explanation: 'A new attempt produces a new text that does not fit the sentences already shown, whichever model writes it. Automatic retries are safe only as long as nothing has been passed on. The timeout for the first chunk had already been met.',
    },
    {
      question: 'What is the best preparation for the day on which the fallback model is needed?',
      options: [
        'Documenting the switch, so that somebody can carry it out by hand',
        'Choosing the larger model of the same provider, since it is more capable',
        'Evaluating it on the route’s own test set and sending it a small share of real traffic every day',
        'Setting the number of retries high enough that the fallback is never used',
      ],
      answer: 2,
      explanation: 'A route that is used every day shows when a key has expired, a schema is not supported or the quality has fallen. Another model of the same provider fails together with the first, and more retries lengthen the outage for those who wait.',
    },
  ],
};
