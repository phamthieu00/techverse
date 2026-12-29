import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Four kinds of tokens' },
    {
      type: 'p',
      text: 'A provider bills by the token, and tokens do not all cost the same. **Input** is everything you send: instructions, examples, documents, the conversation so far. **Cached input** is the part at the beginning that the provider has seen shortly before; it costs a fraction. **Output** is what the model writes, and it costs several times as much as input, because it is produced one token after the other. **Thinking** tokens are output that the user never sees. They are billed like the visible ones, and with a model that reasons they are often the larger part.',
    },
    {
      type: 'table',
      head: ['Kind', 'Large model', 'Small model', 'Who decides how many'],
      rows: [
        ['Input, not cached', '$4.00', '$0.40', 'you: prompt, documents, history'],
        ['Input from the prompt cache', '$0.40', '$0.04', 'you: the order of the prompt'],
        ['Visible output', '$20.00', '$2.00', 'the task, your format, the limit'],
        ['Thinking', '$20.00', '$2.00', 'the model, and the effort you allow'],
      ],
    },
    {
      type: 'p',
      text: 'These prices are per million tokens. They are invented and round, so that you can follow every sum in your head; the ratios between them are of a usual size. All examples of this building use them. Some providers also charge for writing to the prompt cache, so read the price list before you copy a calculation.',
    },
    { type: 'heading', text: 'A bill by hand' },
    {
      type: 'code',
      title: 'An assistant that answers 300,000 questions a month',
      code: `one question on the large model
  input       6,000 tokens, of which 4,500 from the prompt cache
  output        300 visible + 500 thinking

  1,500 × $4.00/M   = $0.0060
  4,500 × $0.40/M   = $0.0018
    300 × $20.00/M  = $0.0060
    500 × $20.00/M  = $0.0100
                      $0.0238

a month       300,000 × $0.0238  =  $7,140
  of it thinking                    $3,000   (42%)
  without the prompt cache         $12,000`,
    },
    {
      type: 'p',
      text: 'Such a table is worth more than any list of tips, because it shows where a change can matter at all. Here the longest part of the request, the 4,500 cached tokens, is the cheapest. Prompt Studio explains how to keep a prompt cacheable; if that breaks, this bill rises by two thirds without a single additional question.',
    },
    {
      type: 'table',
      head: ['Change', 'Saves per month', 'Risk'],
      rows: [
        ['Halve the thinking, 250 tokens less', '$1,500', 'Hard questions get worse. Test by difficulty, not on average.'],
        ['100 visible tokens less', '$600', 'Small. Readers often prefer it.'],
        ['500 uncached input tokens less', '$600', 'You remove the part that differs from question to question, so check that it was not needed.'],
        ['500 cached input tokens less', '$60', 'Hardly worth an evaluation run.'],
      ],
    },
    { type: 'heading', text: 'Answers that are already there' },
    {
      type: 'p',
      text: 'An **exact cache** stores the finished answer under everything that produced it: the text, the model, the prompt version, the settings and the data the user may see. It never gives an answer to a different question, and it rarely hits, because people seldom type the same sentence. A **semantic cache** compares the meaning. It turns the question into an embedding, a list of numbers that stands for the meaning, and returns the stored answer when a similar question lies above a threshold. It hits much more often. The price is a new kind of error: the right answer to somebody else’s question.',
    },
    {
      type: 'code',
      title: 'When a semantic cache pays off',
      code: `300,000 questions, 20% hits = 60,000 hits
saved per hit                      $0.0238
damage per wrong hit               $2.00     (a call to the service line)

wrong hits     saved       damage      result
0.3%   180     $1,428     −$  360      +$1,068
1.0%   600     $1,428     −$1,200      +$  228
3.0% 1,800     $1,428     −$3,600      −$2,172

break-even: $0.0238 / $2.00 = 1.2% wrong hits`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A wrong hit looks like a success',
      text: 'It is fast, it costs nothing and it reports no error. Nothing on a dashboard shows it. Send a small sample of the hits to the model as well and compare. No single threshold is safe for all questions, because “cancel an order” and “cancel an order that has been shipped” lie closer together than two honest wordings of the same wish. Keep out of the cache whatever depends on a person, on the time or on the state of an order, or put these facts into the key where they have to match exactly.',
    },
    { type: 'heading', text: 'The small model first' },
    {
      type: 'p',
      text: 'Most questions are easy. There are two ways to use that. A **router** decides before the answer which model is asked; it costs little, and it has to judge a question that nobody has tried yet. A **cascade** lets the small model answer, checks the result, and asks the large model only if the check has doubts. The check can be a rule (does the JSON parse, is a source quoted), a classifier, or a second question to a model. Everything depends on how many bad answers it catches.',
    },
    {
      type: 'code',
      title: 'What a cascade costs and achieves',
      code: `small model alone    right 82%    $0.00238
large model alone    right 94%    $0.02380
the check            catches 75% of the wrong answers, doubts 8% of the right ones, $0.00050
large model on what is passed up: right 80% (these are the harder questions)

passed up    18% × 0.75 + 82% × 0.08       = 13.50% + 6.56%  = 20.06%
right        82% × 0.92 + 20.06% × 0.80    = 75.44% + 16.05% = 91.5%
cost         0.00238 + 0.00050 + 20.06% × 0.02380            = $0.00765`,
    },
    {
      type: 'table',
      head: ['', 'Small', 'Cascade', 'Large'],
      rows: [
        ['Cost per question', '$0.0024', '$0.0077', '$0.0238'],
        ['Right', '82%', '91.5%', '94%'],
        ['Cost per right answer', '$0.0029', '$0.0084', '$0.0253'],
        ['With $0.50 for each question that is not solved', '$0.0924', '$0.0502', '$0.0538'],
      ],
    },
    {
      type: 'p',
      text: 'Per token the small model wins, and in the last row it is by far the most expensive. The cascade beats the large model here by a small margin, and only as long as an unsolved question costs less than about $0.64; above that, the 2.5 points of quality are worth more than the tokens. The cascade also has a price that no table of costs shows. The user sees nothing until the small answer is complete and checked. For a chat this is often too long, for work in the background it does not matter.',
    },
    { type: 'heading', text: 'Work that can wait' },
    {
      type: 'p',
      text: 'The large providers sell a **batch** interface for work without a waiting person: you hand over a file with thousands of requests and collect the answers later, within 24 hours at the latest and usually much sooner. In December 2026 Anthropic, Google and OpenAI all charge half the normal price for it. Classifying last night’s tickets, summarising an archive and running evaluations belong there. Plan for requests that expire or fail, and give each one an identifier of your own, because the answers may come back in a different order.',
    },
    { type: 'heading', text: 'The price of a solved task' },
    {
      type: 'p',
      text: 'The price per million tokens tells you little about what a feature costs. A cheaper model that needs a second attempt, a longer prompt or a person afterwards can be the expensive one. Count what is spent until a task is **solved**: all calls including failed ones, all steps of an agent, the checks, and the time of people who take over. Divide by the number of solved tasks. This figure can be compared with what the task was worth, and it is the right one for an alarm. A bill that grows with the number of users is good news; a price per solved task that grows is a fault.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Write down the bill of one typical request, by kind of token.',
        'Attach a customer, a feature and a prompt version to every call, so that costs can be grouped later.',
        'Shorten what is expensive: thinking and output first, then uncached input.',
        'Move work that can wait into the batch interface.',
        'Only then add caches, routers and cascades. Each of them needs its own measurement of quality.',
      ],
    },
  ],
  check: [
    {
      question: 'A request to the large model of this lesson has 10,000 input tokens, 8,000 of them from the prompt cache, and 500 output tokens. What does it cost?',
      options: ['$0.0500', '$0.0112', '$0.0212', '$0.0132'],
      answer: 2,
      explanation: '2,000 × $4/M is $0.0080, 8,000 × $0.40/M is $0.0032 and 500 × $20/M is $0.0100. Together $0.0212. Without the cache it would be $0.05, and $0.0112 forgets the output.',
    },
    {
      question: 'The bill of a feature consists of 45% thinking, 25% visible output, 20% uncached input and 10% cached input. The team wants to spend a week on savings. What is the best first step?',
      options: [
        'Measure quality at a lower thinking effort, separately for easy and hard cases',
        'Shorten the instructions at the beginning of the prompt',
        'Remove the examples from the cached part of the prompt',
        'Translate the prompt into a language that needs fewer tokens',
      ],
      answer: 0,
      explanation: 'The largest block is thinking, so a small share of it is worth more than the whole cached part. The separation by difficulty matters, because the average hides that only the hard cases suffer. The beginning of the prompt is mostly the cached 10%.',
    },
    {
      question: 'A hit in a semantic cache saves $0.01. A wrong hit causes $0.80 of damage on average. Up to which share of wrong hits does the cache pay off?',
      options: ['8%', '1.25%', '12.5%', '0.8%'],
      answer: 1,
      explanation: 'Every hit saves $0.01, and every wrong one costs $0.80, so the break-even is 0.01 / 0.80 = 1.25% of all hits. The share has to be measured by asking the model again for a sample of the hits.',
    },
    {
      question: 'Why is a cascade often a poor choice for a chat in which people read along?',
      options: [
        'The large model cannot continue a conversation that a small one has started',
        'Small models do not support streaming',
        'The check makes the answers longer and therefore more expensive',
        'The first words can only be shown after the small answer is finished and checked',
      ],
      answer: 3,
      explanation: 'What has been shown cannot be taken back, so the whole small answer must be written and judged first. In the bad case the large model follows after that. A router that decides beforehand keeps the stream.',
    },
    {
      question: 'Model A costs $0.02 per case and solves 60%. Model B costs $0.05 and solves 95%. Every unsolved case goes to a person and costs $3. Which statement is correct?',
      options: [
        'A is cheaper, because it costs 60% less per case',
        'Both cost about the same as soon as people are included',
        'A costs $1.22 per case and B $0.20, so B is about six times cheaper',
        'It cannot be decided without the number of tokens',
      ],
      answer: 2,
      explanation: 'A: 0.02 + 40% × $3 = $1.22. B: 0.05 + 5% × $3 = $0.20. The prices of the models hardly matter here, and the share of solved cases decides. The number of tokens is already contained in the cost per case.',
    },
  ],
};
