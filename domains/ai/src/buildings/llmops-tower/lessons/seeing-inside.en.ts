import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Status 200, and still wrong' },
    {
      type: 'p',
      text: 'An ordinary service fails visibly: an error, a timeout, an empty page. A feature built on a model can answer quickly, with status 200 and in good style, and be wrong, or cost ten times what it did the day before. The usual dashboards show nothing of that. Three further things have to be measured: what a request went through (**traces**), what it consumed (**tokens and cost**), and whether the answer was any good (**quality**). The Observability Tower on the DevOps island covers the basics of metrics, logs and traces. This lesson is about what is different with models.',
    },
    { type: 'heading', text: 'One task, one trace' },
    {
      type: 'p',
      text: 'A **trace** describes one task from beginning to end. It consists of **spans**: one for every piece of work with a beginning and an end, nested as the work was. With models, every call to a model is a span, and so are every search and every tool an agent uses. All of them carry the same trace number, which has to travel through queues and services along with the task.',
    },
    {
      type: 'code',
      title: 'A refund case as a trace',
      code: `span                          time     in (cached)      out    cost
refund case 48213             9.2 s                           $0.0446
├─ chat main-large            2.9 s    4,000           180    $0.0196
├─ execute_tool get_order     0.1 s
├─ chat main-large            2.8 s    5,500 (4,000)   220    $0.0120
├─ search refund rules        0.3 s
└─ chat main-large            3.1 s    7,000 (5,500)   240    $0.0130

tools and search 0.4 s, models 8.8 s: a faster database changes nothing here
the input grows with every step, because the agent sends its history again`,
    },
    {
      type: 'p',
      text: 'Three things can be read from this that no average shows. The time is spent in the models. The first step is the most expensive, since nothing is cached yet. And the number of steps drives the bill: a case with twelve steps costs far more than twice as much as one with six, unless the cache works. When a bill or a waiting time is strange, open the most expensive traces first, and an ordinary one next to them.',
    },
    { type: 'heading', text: 'Names that others understand as well' },
    {
      type: 'p',
      text: 'OpenTelemetry, the common standard for traces and metrics, has **conventions for generative AI**: agreed names for the attributes of such spans. In December 2026 they live in a repository of their own, with a first release numbered 0.1.0 from November 2026, and their status is still “development”. Names have changed several times and will change again. Use them all the same, because tools understand them, but write them in one place of your code and pin the version.',
    },
    {
      type: 'table',
      head: ['Attribute', 'Example', 'What you need it for'],
      rows: [
        ['`gen_ai.operation.name`', '`chat`', 'telling model calls, tools and agents apart'],
        ['`gen_ai.request.model`, `gen_ai.response.model`', '`main-large`', 'what was asked for and what in fact answered'],
        ['`gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`', '5,500 and 220', 'the bill'],
        ['`gen_ai.usage.cache_read.input_tokens`', '4,000', 'noticing when the prompt cache stops working'],
        ['`gen_ai.response.time_to_first_chunk`', '0.6', 'the wait that people feel'],
        ['`gen_ai.response.finish_reasons`', '`length`', 'answers that were cut off, with status 200'],
        ['`gen_ai.prompt.version`', '15', 'which release did it'],
        ['`error.type`', '`timeout`', 'failures by kind'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Two gaps you have to fill yourself',
      text: 'The conventions let one span cover a call **including the automatic retries** of the client library. Three attempts can then look like one slow answer, so record every attempt, best at the gateway. And there is no agreed attribute for the cost. Compute it when the span is written and store it with the version of the price list. Whoever computes it later uses the prices of today for the calls of last month.',
    },
    { type: 'heading', text: 'What to keep, and who may read it' },
    {
      type: 'p',
      text: 'Counters for requests, tokens, cost and time cover **all** calls; they are small. Complete traces are large, so only a part is kept. Deciding at the beginning of a task throws away exactly the rare ones. Decide at the end (**tail sampling**): keep every task that failed, was cut off, was expensive, was slow or was marked as bad, and one or two percent of all others. Remember that such a collection is not a fair sample. Averages must come from the counters, never from the traces you kept.',
    },
    {
      type: 'list',
      ordered: false,
      items: [
        'Prompts and answers contain what people wrote: names, illnesses, passwords. In the conventions the contents are therefore **off by default**. Leave them off in the ordinary trace store.',
        'If you need the texts for finding faults, put them into a separate store with few readers, a log of who read what, and automatic deletion after days, not years. The span keeps only a reference.',
        'Remove personal data before writing, not when displaying. A person who asks for deletion means the traces too.',
        'A shared number such as the conversation id lets support find one case without searching through the texts of all.',
      ],
    },
    { type: 'heading', text: 'Alarms that somebody should get up for' },
    {
      type: 'table',
      head: ['Signal', 'A good alarm', 'Why not the obvious one'],
      rows: [
        ['Time to first token', '95th percentile per route, over 10 minutes', 'An average mixes short questions with long documents'],
        ['Cost', 'dollars per finished task, compared with the same hour last week', 'The daily bill arrives when the day is over, and it grows with success'],
        ['Attempts per request', 'above 1.2 for 10 minutes', 'Errors can stay at zero while everything is tried three times'],
        ['Share of the fallback route', 'above 5% for half an hour', 'Nothing is broken, only slower or more expensive, so nobody reports it'],
        ['Cut-off answers', 'share of `length` above its usual level', 'They count as successful'],
        ['Quality', 'judged sample per week, by kind of question', 'One day is too small a sample to show anything'],
      ],
    },
    {
      type: 'code',
      title: 'Two sums behind the table',
      code: `Objective   99% of the chat answers begin within 3 s and end without an error
Traffic     300,000 answers in 30 days, so 3,000 may miss the objective
Today       10% miss it: ten times the permitted rate
            the allowance of 30 days is used up after 3 days: wake somebody

Quality     200 judged answers a day, 90% good
            uncertainty 1.96 × √(0.9 × 0.1 / 200)   = ±4.2 points
            1,400 in a week                          = ±1.6 points`,
    },
    {
      type: 'p',
      text: 'The first sum is the **error budget** that the Observability Tower explains in detail. For an AI feature, write the objective so that a bad answer counts as a miss where you can detect it: an invalid format, an answer without the source it should quote, a person who has to take over. The second sum says why a quality figure of a single day is no reason for an alarm. How to draw and judge such a sample is the subject of the Evaluation Range.',
    },
    { type: 'heading', text: 'A release is more than code' },
    {
      type: 'p',
      text: 'The behaviour of a feature depends on the prompt, the model and its settings, the tool descriptions, the search index and the rules of the gateway. If each of them changes on its own, nobody can say on Thursday what was running on Tuesday. Treat them as one release: a file with the versions of all parts, one number, one evaluation run, one way back. The number goes into every span. Then the first question of every investigation, “since when, and since which release”, has an answer.',
    },
    {
      type: 'p',
      text: 'One part changes without your doing. Providers **retire models**. In December 2026 Anthropic promises at least 60 days of notice for publicly released models, and OpenAI at least six months for generally available ones, with much shorter periods for previews. After that date a call returns an error. Name an exact model version in the configuration, not an alias that moves by itself, keep a list of the retirement dates of everything you use, and run your evaluation against the successor when the notice arrives, not in the last week.',
    },
    { type: 'heading', text: 'The first hour of an incident' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Since when?** Put the curve next to the list of releases, price changes and notices of the provider. Include changes that “cannot have anything to do with it”.',
        '**Where?** Group by feature, route, model, release and customer. A fault that appears in only one group is already half explained.',
        '**Stop the damage.** Go back to the last release, switch off the feature, or route around the provider. A cap on the budget limits the bill, and it stops the service as well.',
        '**Read traces.** The three worst and three ordinary ones, call by call.',
        '**Repair the cause**, and turn the case into a test and an alarm, so that it is found earlier next time.',
      ],
    },
  ],
  check: [
    {
      question: 'Requests, errors and users are as usual, but the cost per finished task has doubled since the morning. Which look is most likely to find the reason quickly?',
      options: [
        'The processor load of the application servers',
        'The average answer time over the whole month',
        'The most expensive traces of today next to ordinary ones of yesterday, grouped by release and route',
        'The number of logins per hour',
      ],
      answer: 2,
      explanation: 'The cost sits in the calls, and a trace shows whether there are more calls, more tokens, a different model or repeated attempts. Grouping by release and route says where to look. The other figures have already been found normal or cannot show it.',
    },
    {
      question: 'Your traces show one span of 24 seconds for a call to a model that usually takes 7. The provider reports three requests. What has happened?',
      options: [
        'The client library tried again by itself, and the span covers all attempts together',
        'The provider counted the request once for every kind of token',
        'The clock of the provider is wrong by some seconds',
        'The answer was streamed, which divides it into three requests',
      ],
      answer: 0,
      explanation: 'The span of the operation may include the automatic retries of the library. Only a record per attempt shows them, which is one reason to do retries in the gateway and to switch them off in the library.',
    },
    {
      question: 'A team keeps all failed and expensive traces and 1% of the rest. From these it computes that 30% of all requests fail. What is wrong?',
      options: [
        'One percent is too little; five percent would give the correct share',
        'Failed requests must not be stored for reasons of data protection',
        'Nothing, because traces are more exact than counters',
        'The collection contains far too many failures by design, so shares must come from counters over all requests',
      ],
      answer: 3,
      explanation: 'Tail sampling collects the interesting cases on purpose. The traces explain why something fails; how often it fails is known only to the counters. A higher share of the rest makes the error smaller and does not remove it.',
    },
    {
      question: 'An objective allows 1% bad answers in 30 days. Since this morning 6% are bad. How long does the allowance for 30 days last at this rate, if it is still untouched?',
      options: ['30 days', '5 days', '6 days', '12 hours'],
      answer: 1,
      explanation: 'Bad answers arrive six times as fast as permitted, so the budget lasts 30 / 6 = 5 days. That is a reason to act today, and it does not have to be the middle of the night.',
    },
    {
      question: 'Why should the configuration name an exact model version instead of an alias such as “latest”?',
      options: [
        'Because aliases are billed at a higher price',
        'Because an alias cannot be used with streaming',
        'Because exact versions are never retired',
        'Because behaviour then changes only when you release it, after your own evaluation',
      ],
      answer: 3,
      explanation: 'An alias moves when the provider decides, without a release on your side and without a test. Exact versions are retired too, which is why the dates belong on a list. But then the change is a planned one.',
    },
  ],
};
