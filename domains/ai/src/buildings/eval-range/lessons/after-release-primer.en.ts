import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The exam is over, the work begins' },
    {
      type: 'p',
      text: 'The first lesson of this building ended with a gate: a version that is measurably better on held-out examples may be released. That gate answers one question, “is it better on the questions we collected?”. After the release there are others. Do people really get their problem solved? Does it still work next month, when the questions, the model behind the API and perhaps the grader have changed? This lesson is about measuring where the answers are used, and about bringing what you find there back into the test set.',
    },
    { type: 'heading', text: 'Four ways to try a change on real traffic' },
    {
      type: 'table',
      head: ['Method', 'Who sees the new version', 'What it can show', 'What it cannot show'],
      rows: [
        ['**Shadow run**', 'nobody; it gets a copy of the requests', 'quality, length, cost and speed on today’s questions', 'how people react, and faults behind tools that are stubbed'],
        ['**Canary**', 'a small share, for a short time', 'crashes, failed tool calls, slow answers', 'small differences in quality; there is not enough data'],
        ['**A/B test**', 'a fixed share, at random, for a planned time', 'whether people are better off', 'why; for that you have to read conversations'],
        ['**Full release**', 'everybody', 'rare problems', 'a comparison, because nobody is left with the old version'],
      ],
    },
    {
      type: 'p',
      text: 'Use them in this order, since each step costs more if it goes wrong. In a shadow run, replace every tool that writes by a stub, or the customer gets two refunds. Google’s SRE workbook describes a canary as a partial and time-limited deployment of a change, together with its evaluation, and that second half is often forgotten: decide **before** the start which numbers are compared with a control group and at what value the change goes back by itself. Release the prompt, the model id, the settings and the tool definitions as one versioned unit. Otherwise nobody can say what a rollback goes back to.',
    },
    { type: 'heading', text: 'An A/B test that deserves its name' },
    {
      type: 'list',
      items: [
        '**Assign people, not messages.** If every conversation is assigned anew, one customer meets both versions, and later behaviour belongs to neither. Use a hash of the customer id.',
        '**Pick one main metric that means something to the user**, such as “no second contact about the same problem within three days”. It is slower than a score. That is the price for measuring the real thing.',
        '**Add guardrails.** A guardrail metric does not have to improve; it must not get worse than an agreed limit. Response time, cost per conversation, complaints and handovers to people are typical. Without them you ship an improvement that nobody can wait for.',
        '**Fix size and end in advance**, and cover whole weeks, because Sunday’s customers ask other questions than Tuesday’s.',
        '**Check the split first.** If you planned 50:50 and the groups differ by more than chance explains, the assignment or the log is broken, and no other number can be trusted.',
      ],
    },
    {
      type: 'code',
      title: 'How large does the test have to be?',
      code: `solved today 72%, 5% significance, 80% power, two groups of equal size

rise to 77%    about   1,200 conversations per group
rise to 74.5%  about   4,900
rise to 73%    about  31,300
(one conversation per customer; with several, you need more)

half the effect needs about four times the traffic

looking and stopping at the first p < 0.05, with no effect at all:
  1 look      5% false winners
  5 looks    14%
 10 looks    19%
 20 looks    25%`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Do not stop on the first good day',
      text: 'The second half of that box is the most common mistake in online tests. A p-value of 0.05 keeps its promise for **one** look at a planned time. Whoever checks daily and stops at the first good value releases random fluctuations. You may look daily at the guardrails, in order to stop harm. If you want to decide early on the main metric as well, use a method made for that, called a sequential test. How to read the chart of a finished test is shown at the Visualization Pavilion on the Data Continent.',
    },
    { type: 'heading', text: 'Feedback is a sample that chose itself' },
    {
      type: 'table',
      head: ['Signal', 'Example', 'How it misleads'],
      rows: [
        ['Explicit', 'thumbs, stars, comments', 'few people rate, and unhappy ones more often; the share depends on the button'],
        ['Implicit', 'asks again, copies the answer, calls the hotline, leaves', 'everybody is included, but you have to guess what it means'],
        ['Outcome', 'ticket not reopened, booking completed', 'the closest to the truth, and it arrives days later'],
        ['Review', 'people or a judge grade a sample', 'slow and costly, and only as good as the rubric'],
      ],
    },
    {
      type: 'p',
      text: 'There is a second trap: what people **like** is not always what helps them. In a study of five AI assistants, people as well as the preference models trained on their choices sometimes preferred a convincingly written answer that agreed with the user to a correct one. A team that optimises for thumbs can therefore teach its assistant to flatter. Use thumbs to find conversations worth reading, and an outcome to decide.',
    },
    {
      type: 'p',
      text: 'For reviews, take **two samples**. A random one tells you the true rate, but most of its conversations are fine and boring. A targeted one, made of repeated questions, angry words, long tool loops and refused actions, finds failures quickly. Never add the two up without weights: if the difficult cases are 15% of the traffic and half of your sample, the plain average describes a company in crisis. Weight each group by its share of the traffic.',
    },
    { type: 'heading', text: 'The judge needs an examiner, again and again' },
    {
      type: 'p',
      text: 'A model that grades answers is a measuring instrument, and instruments are calibrated more than once. The first lesson introduced Cohen’s kappa for that. In production three things are added. Label a few dozen **fresh** conversations every month, because agreement on last year’s answers says little about today’s. Compute kappa **per group**, for long and short answers or per language: a judge can agree well overall and pass nearly every long answer. And expect the rubric to move. Researchers who watched people grade model outputs saw that the criteria themselves changed while the people were grading, so write down which version of the rubric a label belongs to.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Choosing by a score changes what the score means',
      text: 'If every release is the candidate that the judge likes best, the assistant drifts towards the judge’s taste, release by release, without anybody touching the judge. Scores rise, and customers write a second time. Always show the judge next to a signal that it cannot influence. When the two move apart, stop releasing and read. The challenge of this building plays this through.',
    },
    { type: 'heading', text: 'Three things that drift' },
    {
      type: 'table',
      head: ['What moves', 'How you notice', 'What to do'],
      rows: [
        ['**The questions**: a new product, another language, another season', 'the mix of topics changes; more answers of the type “I do not know”', 'draw a fresh sample and add the new topics to the test set'],
        ['**The assistant’s model**: a provider updates what is behind a name', 'the fixed test set gives other results although nothing was released', 'use dated model ids, run a small set every day, plan for retirements'],
        ['**The judge**: another model or prompt', 'the score of **unchanged** old answers moves', 'keep 100 graded answers as an anchor and grade them again each month'],
      ],
    },
    {
      type: 'p',
      text: 'The three look the same on a chart: a line that bends. What separates them is holding everything else still. Old questions, old answers, new score: the judge. Old questions, new answers, new score: the model. Only new questions: the world. The effect can be large. A 2023 study asked two versions of the same commercial model service the same questions, three months apart. On one task, telling prime numbers from composite ones, accuracy fell from 84% to 51%.',
    },
    { type: 'heading', text: 'From incident to test case, without the customer in it' },
    {
      type: 'sequence',
      title: 'The loop after a release',
      actors: ['Production', 'Log', 'People', 'Test set', 'Release gate'],
      messages: [
        { from: 0, to: 1, label: 'conversation, masked', note: 'prompt version, model id, tools, cost' },
        { from: 1, to: 2, label: 'random and targeted sample' },
        { from: 2, to: 3, label: 'failure becomes a case', note: 'rewritten, with the expected behaviour' },
        { from: 3, to: 4, label: 'runs before each release' },
        { from: 4, to: 0, label: 'next version' },
      ],
    },
    {
      type: 'p',
      text: 'A good case is small and proven: the failed version fails it, the repaired one passes, and it states the behaviour that is expected and not a word-for-word answer. Merge duplicates, or one loud incident will outweigh everything else. And keep some of the new cases away from the people who write prompts; otherwise the held-out set quietly turns into a training set.',
    },
    {
      type: 'p',
      text: 'Everything above needs logged conversations, and people tell assistants more than they would write into a form. So decide first what you need. Mask names, numbers and addresses **before** storing, keep raw text for days and not for years, limit who can read it and record who did, and tell users that conversations are reviewed. Masking is never complete: a story can identify somebody without a name. That is why a test case is rewritten and not copied. It also keeps your test set usable when a customer asks for their data to be deleted.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The visualization, the lab and the challenge simulate an assistant whose true quality is written down, so that each decision can be marked right or wrong. The effects, the 40% that remains visible when conversations are assigned instead of customers, and the pass rates of the judges are invented. The sample sizes, p-values and kappas are computed with the usual formulas.',
    },
  ],
  check: [
    {
      question: 'An A/B test is planned for 14 days. On day 5 the main metric shows p = 0.03 in favour of the candidate, and a colleague wants to release. What is the best answer?',
      options: [
        'Release, because p is below 0.05',
        'Release to half of the customers and keep checking every day',
        'Wait for the planned end, because repeated looks make false winners far more frequent than 5%',
        'Stop the test, because a result that comes so early is always wrong',
      ],
      answer: 2,
      explanation: 'The 5% applies to a single look at the planned time. If the effect is real, it will be clearer on day 14. Guardrails are different: they may be checked daily, in order to stop harm.',
    },
    {
      question: '45% of the thumbs are up. A random sample read by people shows that 78% of the problems were solved. How do these fit together?',
      options: [
        'Unhappy customers rate more often, so the thumbs describe the raters and not all customers',
        'The reviewers are too kind, because thumbs come from the customers themselves',
        'One of the two numbers must be a calculation error',
        'The random sample is too small to be compared with thumbs',
      ],
      answer: 0,
      explanation: 'Thumbs are a sample that selected itself. They are good for finding conversations worth reading. For a rate, use a random sample or an outcome that exists for every customer.',
    },
    {
      question: 'Nothing was released for a month, but the weekly judge score fell by six points. You let the judge grade 100 stored answers from two months ago again, and they get the same scores as then. What does that rule out?',
      options: [
        'That the questions of the customers have changed',
        'That the provider has changed the model of the assistant',
        'That there is any real problem',
        'That the judge has changed',
      ],
      answer: 3,
      explanation: 'Same answers, same scores: the instrument still measures as before. Next, send a fixed set of old questions to the assistant. If the new answers are worse, its model has moved. If they are not, the questions in production have changed.',
    },
    {
      question: 'A new version is tested in a shadow run on 5,000 requests and looks perfect. In the canary, bookings fail. How is that possible?',
      options: [
        'Shadow runs use only artificial questions',
        'In the shadow run the booking tool was replaced by a stub that accepted every input',
        'A canary is always less reliable than a shadow run',
        'The shadow run was too short to reach significance',
      ],
      answer: 1,
      explanation: 'Tools that write must not run twice, so shadow runs replace them. Whatever happens behind the stub stays invisible. A stub that at least validates its input against the real schema would have caught many of these faults.',
    },
  ],
};
