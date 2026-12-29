import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Start with one call' },
    {
      type: 'p',
      text: 'The Agent Control Center showed what happens inside one agent. This building is about the step before that: which shape a job should have at all. Two words help. In a **workflow** the path is written in your code, and models fill in the steps. In an **agent** the model chooses the path itself while it works. The distinction comes from the article “Building effective agents” (Anthropic, December 2024), and so does its first advice: take the simplest solution that works, and add parts only when a measurement shows that they are needed.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'The baseline comes first',
      text: 'Write one good prompt with the right material in it and run it on twenty to fifty real examples. Note what fails, and how often. Every pattern below answers one particular kind of failure. Without the list of failures you cannot tell which one you need, and you will not notice when it changes nothing.',
    },
    { type: 'heading', text: 'Reliability multiplies' },
    {
      type: 'p',
      text: 'Each step you add can fail. If the steps depend on each other and fail independently, the chance that the whole job is right is the product of the single chances. A step that is right 95 times out of 100 sounds good. Ten of them in a row are right 60 times out of 100. A check between two steps changes this more than a better model does, because it stops the error before the next step builds on it.',
    },
    {
      type: 'code',
      title: 'n steps in a row, all of which have to be right',
      code: `steps   each 95%   each 99%   each 95%, with a check after every step
  5       77%        95%        96%
 10       60%        90%        93%
 20       36%        82%        86%

The check catches 9 of 10 errors, and the step is then done once more:
  0.95 + 0.05 × 0.9 × 0.95 = 0.99275 per step      0.99275^10 = 0.93
  price: 1 + 0.05 × 0.9 = 1.045 calls per step, and the check itself`,
    },
    {
      type: 'p',
      text: 'The cheapest check is code. Whether a list is complete, a number adds up, a file compiles or a quote really occurs in the source needs no model, costs almost nothing and gives the same answer every time. Use a model as a judge only for what code cannot decide, such as tone or whether an argument holds.',
    },
    { type: 'heading', text: 'Five workflows' },
    {
      type: 'table',
      head: ['Pattern', 'Shape', 'Fits when', 'You pay with'],
      rows: [
        ['**Prompt chaining**', 'step → check → step', 'the job always falls into the same parts', 'time: the steps wait for each other'],
        ['**Routing**', 'classify, then one of several paths', 'inputs differ clearly and need different treatment', 'the errors of the classifier'],
        ['**Parallelisation**', 'several calls at once, joined by code', 'parts are independent, or several opinions help', 'tokens: each call is paid for'],
        ['**Orchestrator and workers**', 'a model splits the job, workers do the parts, results are joined', 'the parts are only known after looking at the job', 'planning, joining, gaps between the parts'],
        ['**Evaluator and optimizer**', 'write, judge, write again', 'the criteria are clear and feedback really improves the draft', 'several rounds of time and tokens'],
      ],
    },
    {
      type: 'p',
      text: '**Chaining** gives every step one narrow task and a short context. A later step reads the result of the earlier one instead of all the source material, so the expensive model may only need to see a fraction of the tokens. Between the steps is the natural place for a check, often called a gate. Choose the cut so that the result in the middle can be checked: a list with ids is better than a paragraph.',
    },
    {
      type: 'p',
      text: '**Routing** separates inputs that disturb each other in one prompt, and it can save money. The router sees every request, so its error rate is a ceiling for everything behind it: a hard question on the easy path is lost, however good the hard path is. Give it a path for “not sure”, and count its mistakes per class.',
    },
    {
      type: 'code',
      title: 'What a router saves, with 70% easy requests',
      code: `one request: 1,000 tokens in, 300 out
small model   $0.30 / $1.50 per million       $0.00075
large model   $3.00 / $15.00 per million      $0.00750
router        300 tokens in, 5 out, small     $0.00010

all to the large model                        $0.00750
routed   0.7 × 0.00075 + 0.3 × 0.0075 + 0.0001
         = $0.00287                           38% of that

The prices are examples. Put in those of your provider.`,
    },
    {
      type: 'p',
      text: '**Parallelisation** comes in two forms. **Sectioning** cuts a job into independent parts: three parts of 4, 6 and 5 seconds plus 2 seconds for joining take 8 seconds instead of 15 one after the other. **Voting** gives the same task to several calls and takes the majority. Three independent votes that are each right 90% of the time give a majority that is right 97.2% of the time. Votes of the same model with the same prompt are not independent, though. If half of the errors are ones that all three make, the majority reaches only 94.2%. Different prompts or different material help more than a fourth and fifth vote.',
    },
    {
      type: 'p',
      text: '**Orchestrator and workers** look like sectioning, but the parts are not in your code. A lead model studies the job, decides on the parts and writes an assignment for each worker. This fits work like a change that touches an unknown number of files. The weak points are the assignments and the seams: workers do not see each other, so two of them may do the same thing, or contradict each other, or both leave something to the other. The lesson “Long tasks and several agents” in the Agent Control Center shows what an assignment has to contain.',
    },
    {
      type: 'sequence',
      title: 'Evaluator and optimizer: two rounds',
      actors: ['Your code', 'Writer', 'Judge'],
      messages: [
        { from: 0, to: 1, label: 'task and material' },
        { from: 1, to: 2, label: 'draft 1' },
        { from: 2, to: 1, label: 'two remarks', note: 'place, reason, rule' },
        { from: 1, to: 2, label: 'draft 2' },
        { from: 2, to: 0, label: 'accepted', note: 'or: limit of rounds reached, hand over with the remarks' },
      ],
    },
    {
      type: 'p',
      text: '**Evaluator and optimizer** pay off under two conditions: a person could say what is wrong with a draft, and the writer gets better when told. If a draft is accepted with a chance of 60% in each round, three rounds bring 1 − 0.4³ = 93.6% of the jobs to an accepted draft, with 1.56 drafts per job on average. Always set a limit on the rounds. A judge that knows no rubric keeps finding something, and a judge that is the same model with the same view tends to like what it has written. How to check a judge against people is the subject of the Evaluation Range.',
    },
    { type: 'heading', text: 'When the path is open: an agent' },
    {
      type: 'p',
      text: 'Some jobs have no fixed number of steps. Finding the cause of a bug may take three searches or thirty. Here the model has to choose the next step from what it has just seen, and that is an **autonomous agent**: a loop with tools, a goal and an end. It fits when the path cannot be written down in advance, when the environment gives honest feedback such as test results, and when an error can be undone. The price is that cost and time vary from run to run, and that a wrong turn early on is carried along. Limits on steps and money, permissions and a sandbox belong to it from the first day.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'More agents are not more intelligence',
      text: 'Every additional agent means another context that knows only part of the story, and one more handover where something is lost. Several agents help when the parts are truly separate, when one context cannot hold the material, or when a second look must not know the first opinion. They do not help when one agent with a clearer task and one better tool would do.',
    },
    { type: 'heading', text: 'Choosing in practice' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Measure one call on real examples, and sort the failures by kind.',
        'If something needed was not in the context, fix the context. The next lesson is about that. No pattern replaces missing facts.',
        'If a failure can be recognised by code, add that check and one retry.',
        'If different inputs need different treatment, route. If parts are independent, run them side by side. If only the quality of the text is lacking, add a judge with a rubric and a limit.',
        'If the parts are only known on seeing the job, let a model plan. If even the next step is open, build an agent.',
        'Measure again on the same examples: share of right results, cost per right result, median and 95th percentile of the time. Take out every part that does not improve one of them.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'In the pattern builder and in the moving patterns, models are rules and probabilities: a small model is right less often, long inputs hide small things, some errors come back on every attempt. Prices and speeds are round example values, and the time a model needs to read its input is left out. The comparisons between designs are computed from these assumptions. They show how the parts work together, and they are no benchmark of any product.',
    },
  ],
  check: [
    {
      question: 'A chain has five dependent steps, and each is right 95% of the time. The complete result is right in 77% of the cases. What is the most direct way to improve that?',
      options: [
        'Run the whole chain five times and take the result that is the longest',
        'Add a sixth step in which a model summarises the other five',
        'Check the result after each step with code where possible, and repeat a failed step',
        'Give every step the full history of all others, so that each knows everything',
      ],
      answer: 2,
      explanation: 'Errors multiply because each step builds on the last one. A check that catches nine of ten errors and one repetition raise the single step to 99.3% and the chain of five to 96%, for about 5% more calls. A further step that checks nothing is only one more place for errors.',
    },
    {
      question: 'A support team wants to save money. 70% of the questions are easy, and a small model answers those well. What decides whether routing works out?',
      options: [
        'How often the router sends a hard question to the small model, because nothing behind it can repair that',
        'Whether router and large model come from the same provider and share one price list',
        'How many paths there are, because every additional path makes the answers better',
        'Whether the router runs after the answer, so that it can judge the text as well',
      ],
      answer: 0,
      explanation: 'The router is a ceiling for the quality behind it. Measure its errors per class, above all hard questions that it takes for easy ones, and give it a way to say that it is not sure.',
    },
    {
      question: 'Three calls with the same model and the same prompt vote on an answer. Each is right 90% of the time, yet the majority is right far less often than the computed 97.2%. Why?',
      options: [
        'A majority of three can never be better than a single vote',
        'The formula holds only for models with a temperature of zero',
        'Three votes are an odd number, and the formula needs an even one',
        'The calls often make the same mistake, so their errors are not independent',
      ],
      answer: 3,
      explanation: 'Voting removes errors that occur by chance. Whatever the model systematically misunderstands, or whatever is missing from the prompt, all three get wrong together. Different prompts, different material or a check of another kind make the errors less alike.',
    },
    {
      question: 'What distinguishes an orchestrator with workers from sectioning?',
      options: [
        'The workers of an orchestrator can see each other and settle conflicts themselves',
        'The parts are not fixed in the code: a model decides on them after looking at the job',
        'An orchestrator always uses a smaller model than its workers do',
        'Sectioning runs one part after the other, an orchestrator runs them side by side',
      ],
      answer: 1,
      explanation: 'Both can run in parallel. The difference is who draws the lines: your code or a model. That makes the pattern flexible, and it makes the assignments and the joining the places where errors arise, because workers do not see each other.',
    },
    {
      question: 'A loop of writer and judge often runs for ten rounds, and the texts are no better after round two. What do you change first?',
      options: [
        'Raise the limit to twenty rounds, so that the loop can converge',
        'Take the judge out and let the writer decide whether its own text is good',
        'Give the judge a rubric with criteria that can be met, and limit the rounds to two or three',
        'Replace the writer with an orchestrator that hands the text to several workers',
      ],
      answer: 2,
      explanation: 'A judge without fixed criteria always finds something new, so the loop does not end by itself. Clear criteria give it a point at which a text is good enough, and the limit protects against the rest. What is still open then goes to a person, together with the remarks.',
    },
  ],
};
