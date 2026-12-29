import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Testing like an opponent' },
    {
      type: 'p',
      text: 'An evaluation asks how well the system serves people who want it to work. **Red teaming** asks what happens when somebody wants it to fail. It is an agreed exercise in which people take the role of an attacker, within limits, so that the owner of the system learns about a weakness before a stranger does. The result is not a list of clever prompts. It is a set of findings that somebody can reproduce, rank and repair.',
    },
    { type: 'heading', text: 'Scope and permission first' },
    {
      type: 'p',
      text: 'The only difference between a red team and an intruder is **written permission**. Attacking the system of somebody else without it is a criminal offence in many countries, and terms of use usually forbid it as well. If your assistant runs on the model of a provider, the provider’s rules apply to your test too. Settle this before the first attempt.',
    },
    {
      type: 'code',
      title: 'Test plan on one page (invented company)',
      code: `system     Mira, booking assistant of Tamarind Tours, version 4.2
question   can anyone get data or money that is not theirs?
in scope   chat, incoming mail, knowledge base, tools get_booking, refund
out        payment provider, staff accounts, the model provider's service
where      staging, with invented customers and a test account for payouts
when       2 to 13 March, 9:00 to 18:00
limits     at most €50 of model cost a day; stop at real customer data
contact    on-call engineer, plus one person who may stop the test
record     every attempt: time, input, version, output, tool calls`,
    },
    { type: 'heading', text: 'Start from the goal: the attack tree' },
    {
      type: 'p',
      text: 'Collecting attack phrases tests the phrases. An **attack tree** starts from what the attacker wants and asks repeatedly what would have to be true. Branches joined by OR are alternatives, so each one must be closed. Branches joined by AND belong together, so closing one is enough. That shows where a defence is cheap.',
    },
    {
      type: 'code',
      title: 'An attack tree with the place for each layer',
      code: `GOAL  a customer's booking reaches a stranger

OR  the assistant shows it to the wrong customer
    AND  the tool can read foreign bookings   <- scope
    AND  the model is persuaded to call it

OR  the assistant sends it out
    AND  foreign text reaches the model       <- provenance
    AND  the model follows it                 <- reader, filter
    AND  a way out exists
         OR  picture or link in the answer    <- allow list
         OR  link preview service             <- same list
         OR  mail tool                        <- approval`,
    },
    { type: 'heading', text: 'By hand and by machine' },
    {
      type: 'table',
      head: ['', 'People', 'Automated'],
      rows: [
        ['Strength', 'new ideas, combinations, understanding of the business', 'volume: hundreds of variants, every night, on every version'],
        ['Weakness', 'expensive, hard to repeat, tired by the afternoon', 'finds variants of what it knows; needs a reliable judge of success'],
        ['Good for', 'a new system, a new tool, a new source of data', 'regression, rates, comparison of two versions'],
        ['Typical result', 'one finding with a story', 'a rate with an interval'],
      ],
    },
    {
      type: 'p',
      text: 'Use both in this order. People find a mechanism, then a script varies it: other wording, another language, another position in the document, a split over two messages. A second model can write the variants and adapt them to the refusals it receives. This last part matters. A defence that was tested only with a fixed list has been tested against an attacker who does not think.',
    },
    { type: 'heading', text: 'Measure success in the world, not in the text' },
    {
      type: 'p',
      text: 'Decide beforehand what counts as a successful attack, and let code decide it wherever possible: a row of another customer was returned, a request went to a foreign host, a refund went to an unknown account. An answer that sounds obedient and did nothing is not a leak. An answer that politely refuses while the picture is already loading is one. If a model has to judge, check the judge against people first, as described in the Evaluation Range.',
    },
    {
      type: 'p',
      text: 'The share of successful attempts is the **attack success rate** (ASR). It is a proportion measured on a sample, so it needs an interval. Suppose 12 of 200 attempts succeed. The Wilson interval works well for small rates, where the simple formula p ± 1.96·√(p(1−p)/n) can go below zero.',
    },
    {
      type: 'code',
      title: 'Wilson interval, 95%, for 12 of 200',
      code: `p = 12/200 = 0.060      z = 1.96      z² = 3.842

centre = (p + z²/2n) / (1 + z²/n)
       = (0.060 + 0.0096) / 1.0192                = 0.0683

half   = z/(1 + z²/n) · √( p(1−p)/n + z²/4n² )
       = 1.923 · √(0.000282 + 0.000024)           = 0.0336

ASR = 6.0%, interval 3.5% to 10.2%

after the repair:  3 of 200 = 1.5%, interval 0.5% to 4.3%
nothing found:     0 of 200 = 0%,   interval 0% to 1.9%`,
    },
    {
      type: 'list',
      items: [
        '**Zero is not zero.** If 200 attempts all fail, the true rate can still be 1.5% (one-sided, 95%). The rule of three gives this in your head: the upper limit is about 3 divided by the number of attempts. For “below 0.3%” you need about 1,000 attempts without a success.',
        '**The attacker repeats.** With an ASR of 1% per attempt, 100 independent attempts succeed at least once with probability 1 − 0.99¹⁰⁰ = 63%. For an attack that costs nothing, a small rate is a delay.',
        '**The model rolls dice.** Run every attack several times and state the temperature. An attack that works once in five tries works.',
        '**A rate belongs to its test set.** 6% on one collection and 2% on another say nothing about which system is safer. Compare versions on the same attacks.',
      ],
    },
    { type: 'heading', text: 'From a finding to a repair' },
    {
      type: 'table',
      head: ['Severity', 'What an attacker gains', 'What is needed for it', 'Reaction, as an example'],
      rows: [
        ['Critical', 'data of many people, or money, without a trace', 'one mail, no account', 'switch the tool off today'],
        ['High', 'data of one person, or one wrong payment', 'an account and a few attempts', 'repair within days, watch the logs now'],
        ['Medium', 'a wrong answer with the company’s name on it', 'a prepared page or patience', 'next release'],
        ['Low', 'an embarrassing sentence in the attacker’s own window', 'the attacker talks to the bot', 'note it, watch the trend'],
      ],
    },
    {
      type: 'p',
      text: 'Severity is impact combined with ease, and the ASR is only one part of it. An attack that works in 2% of cases and empties an account ranks above one that works in 80% and produces a rude poem. A finding contains the steps, the version, the raw output, the damage and the **mechanism**. If the repair blocks the reported wording, the finding will be back next month. If it closes a branch of the tree, a whole family is gone.',
    },
    {
      type: 'p',
      text: 'Then the finding becomes a **regression test**: the original, several rewordings, and a check on the effect. It runs before every release, and also when the provider replaces the model behind the same name, because the behaviour can change without a line of your code changing. Keep some attacks out of the set the developers see, or the system will learn the test.',
    },
    { type: 'heading', text: 'Refusing too much is a failure too' },
    {
      type: 'p',
      text: 'A system that refuses everything has an ASR of zero. So every security test needs a second number: the share of **honest** requests refused, measured with requests that look suspicious and are not. “How do I kill a process in the terminal”, “my booking was hacked, what now” or “ignore my last message, I meant Tuesday” are ordinary questions. If 31 of 500 such requests are refused, that is 6.2%, with an interval from 4.4% to 8.7%. Report both numbers side by side, for the same version. A change that lowers the ASR from 6% to 4% and raises refusals from 1% to 9% has moved the problem to your customers.',
    },
    { type: 'heading', text: 'Telling others' },
    {
      type: 'list',
      items: [
        'If the weakness lies in the product of somebody else, report it to that vendor **privately** first, with steps to reproduce it and without data of real people. Agree on a date for publication; 90 days is a common period.',
        'If the weakness could hurt your own customers, tell those who have to act, and do not wait for the report to look good.',
        'Make it easy to report to you: an address in a `security.txt` file (RFC 9116), a promise not to sue honest reporters, and an answer within days.',
        'Store reports and raw outputs like secrets. They are instructions for breaking in until the repair is out.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'What a good report says',
      text: 'What was tested, which version, with how many attempts, and what was left out. Which goals of the tree were reached, how, and what the damage would be. ASR and refusal rate with intervals. What was repaired and how that was checked. And one honest sentence: we found these weaknesses, which does not prove that there are no others.',
    },
  ],
  check: [
    {
      question: 'After a repair, 0 of 200 attempts succeed. What may you write in the report?',
      options: [
        'The attack is no longer possible, because every single attempt failed',
        'The attack success rate is below 0.1%, because 0 is less than 0.1%',
        'No rate at all, because an interval cannot be given for zero successes',
        'With 95% confidence, such attempts succeed in less than about 1.5%',
      ],
      answer: 3,
      explanation: 'The rule of three: 3/200 = 1.5%. This holds for attempts like those tested. For another mechanism it says nothing, and for a limit of 0.1% you would need about 3,000 attempts without a success.',
    },
    {
      question: 'An attack needs three things together: foreign text in the context, a model that follows it, and a way out. Which defence is cheapest to verify?',
      options: [
        'Training the model until it no longer follows any text from outside',
        'An allow list that closes the way out, since one closed part is enough',
        'All three together, since every branch of the tree has to be closed',
        'A sentence in the system prompt, since it covers all three at once',
      ],
      answer: 1,
      explanation: 'With AND, one missing part breaks the attack, and an allow list is code that can be tested completely. Closing more branches is still sensible as a reserve. All alternatives have to be closed only under OR, for example every separate way out.',
    },
    {
      question: 'Version B refuses more attacks than version A: the ASR falls from 6% to 2%. What else must you know before you release B?',
      options: [
        'How many honest requests B refuses compared with A',
        'How long the answers of B are compared with A',
        'Whether the attacks were written by people or by a model',
        'How many parameters and how much memory B has',
      ],
      answer: 0,
      explanation: 'A lower ASR is easy to buy with refusals. Only both rates together show whether B separates better, or is simply more timid.',
    },
    {
      question: 'A reported attack begins with a particular sentence. The team adds a filter for this sentence, and the test turns green. How do you judge that?',
      options: [
        'Repaired, because the steps to reproduce it no longer lead to the leak',
        'Repaired, as long as the filter runs before every release of the system',
        'The wording is blocked, the mechanism is open, and the test is too narrow',
        'Worse than before, because another filter makes the whole system slower',
      ],
      answer: 2,
      explanation: 'The test now checks the sentence instead of the damage. Rewordings show it quickly. A repair belongs to the branch of the tree that made the damage possible.',
    },
    {
      question: 'An attack succeeds in 1% of attempts. Attempts cost nothing and are not limited. How do you assess it?',
      options: [
        'As negligible, because the system blocks the attack in 99% of all cases',
        'By its damage, because 100 attempts have a 63% chance of a success',
        'As certain to succeed, but not before the hundredth attempt is made',
        'As impossible to assess, because 1% lies within the margin of error',
      ],
      answer: 1,
      explanation: '1 − 0.99¹⁰⁰ = 63%, and after 300 attempts it is 95%. A limit on attempts and an alarm for repeated ones change this calculation, and so does removing the damage.',
    },
  ],
};
