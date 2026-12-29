import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Room to calculate' },
    {
      type: 'p',
      text: 'A language model does the same amount of computing for every token. If the first token of the answer has to be the result, the whole calculation must fit into one pass through the layers. For “the capital of France” that is plenty. For a sum with five steps it is not. If the model writes the steps down first, each step gets a pass of its own and can read what the earlier ones produced. The text is a sheet of paper for intermediate results. This is a **chain of thought**.',
    },
    {
      type: 'p',
      text: 'At first this was a trick of the prompt: show an example with steps, or ask for them. A **reasoning model** has been trained for it, mostly with rewards that a program can check, as in the previous lesson. It is rewarded when the result is right, and long attempts that try something, find a mistake and start again turn out to be right more often. Nobody has to write these steps by hand. The model then thinks without being asked, usually in a separate part that comes before the answer.',
    },
    {
      type: 'p',
      text: 'Behind this lies a more general idea, **test-time compute**. Training is over and the weights are fixed, but you can still spend more or less computing on one question. There are three ways: a longer chain, several answers to choose from, and search with a judge.',
    },
    { type: 'heading', text: 'Several answers and a vote' },
    {
      type: 'p',
      text: '**Self-consistency** (2022) samples several chains at a temperature above zero and takes the result that appears most often. Say nine samples for 17 × 24 end in 408, 398, 408, 418, 408, 398, 428, 408 and 418. The right result has four votes of nine, no majority of all votes, and still wins, because the mistakes scatter over three other numbers.',
    },
    {
      type: 'p',
      text: 'How much does it bring? Take the least favourable case, where only one wrong answer exists, so that you need more than half of the votes. With three samples, each right with a chance of 60%, the vote is right if all three are, or two of three: 0.6³ + 3 × 0.6² × 0.4 = 0.216 + 0.432 = **64.8%**.',
    },
    {
      type: 'table',
      head: ['One sample is right in', '3 samples', '5 samples', '9 samples', '15 samples', '25 samples'],
      rows: [
        ['70%', '78.4%', '83.7%', '90.1%', '95.0%', '98.3%'],
        ['60%', '64.8%', '68.3%', '73.3%', '78.7%', '84.6%'],
        ['40%', '35.2%', '31.7%', '26.7%', '21.3%', '15.4%'],
      ],
    },
    {
      type: 'p',
      text: 'The last row is the warning. A vote strengthens whatever is most common. If the most common answer is wrong, more samples make the mistake more certain. The table also assumes that the samples fail independently of each other. They come from the same model, though. If it has learned a wrong date, it will give that date fifteen times out of fifteen. Votes remove accidents, not wrong beliefs.',
    },
    { type: 'heading', text: 'A judge instead of a vote' },
    {
      type: 'p',
      text: 'A **verifier** looks at each answer and says how good it is: a test suite, a calculator, a rule, or a second model trained for the purpose. Then the right answer no longer has to be common. It has to occur once and be recognised. If one sample is right in 20% of the cases, at least one of eight is right in 1 − 0.8⁸ = 83%.',
    },
    {
      type: 'p',
      text: 'The other half of the bill is the verifier’s mistakes. Suppose it accepts every right answer, and also 10% of the wrong ones. Then of 100 samples it accepts 20 right and 8 wrong ones, and what it accepts is right in only 20 / 28 = **71%**. More samples do not move this number. With 1% instead of 10% it is 96%. So for hard tasks the quality of the judge matters more than the number of attempts. And with many samples you search, without meaning to, for the answers that fool the judge.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Outcome and process', definition: 'A verifier can judge the final result, or every step. In a study of 2023 on competition mathematics, a judge trained on the single steps chose clearly better answers than one trained on final results. Labels for steps are much more work.' },
        { term: 'Search', definition: 'With a judge for steps you need not finish every attempt. Continue in several ways, keep the promising ones, drop the rest. This finds more for the same number of tokens if the judge is good, and drops the right way early if it is not.' },
      ],
    },
    { type: 'heading', text: 'What thinking costs' },
    {
      type: 'p',
      text: 'Thinking tokens are normal output tokens. They are computed one after the other, and providers normally charge for them, even where they show only a summary. Many models accept a **budget**: a limit in tokens, or a level such as low or high. Here is the bill with the assumed prices of the lab, $1 and $8 for a million output tokens, and speeds of 150 and 100 tokens per second.',
    },
    {
      type: 'table',
      head: ['Way', 'Tokens per task', '1,000 tasks', 'Waiting time'],
      rows: [
        ['Quick model, one answer', '150', '$0.15', '1.0 s'],
        ['Quick model, 9 samples side by side', '1,350', '$1.35', '1.0 s'],
        ['Quick model, 5 samples, each checked with 200 tokens at the high price', '750 + 1,000', '$8.75', '3.0 s'],
        ['Thinking model, 1,500 tokens of thought', '1,650', '$13.20', '16.5 s'],
      ],
    },
    {
      type: 'p',
      text: 'Samples can be computed side by side, so they cost money but hardly any time. A chain is one after the other, so it costs both. The user sees nothing while the model thinks, so for a chat the time to the first visible word is the budget divided by the speed. And the gain gets smaller: in the lab, doubling the budget from 1,000 to 2,000 tokens lifts the calculations from 70% to 85%, the next doubling to 89%.',
    },
    { type: 'heading', text: 'When it does not help' },
    {
      type: 'table',
      head: ['Task', 'Why thinking adds little', 'What helps'],
      rows: [
        ['A fact the model does not know', 'no chain produces a missing fact, it only finds reasons for a guess', 'retrieval, a tool, or “I do not know”'],
        ['Copying a value from a given text', 'there are no steps in between', 'a clear prompt and a check of the format'],
        ['Tone, style, short classification', 'the first impression is already the answer', 'examples in the prompt, or tuning'],
        ['Long exact arithmetic', 'every step can fail, and the steps multiply', 'let the model write code and run it'],
      ],
    },
    {
      type: 'p',
      text: 'A survey of more than 100 papers with its own tests on 14 models came to this result in 2024: chains of thought help strongly in mathematics and logic, and much less elsewhere. There, a program that solves the written-down problem was better still. Another study of 2024 found that the best use of test-time compute depends on how hard the question is. So the natural design is a **router**: a cheap look at the question decides whether it gets a quick answer, votes or a long thought.',
    },
    { type: 'heading', text: 'The displayed thoughts are not a proof' },
    {
      type: 'p',
      text: 'A chain of thought reads like a report of how the answer came about. It is generated text like any other. It influences the answer, but it does not have to name everything that did. In an experiment of 2023, the examples in the prompt were arranged so that the right answer was always “(A)”. The models followed the pattern, also into wrong answers, and explained them with sensible-sounding reasons. The pattern was often not mentioned.',
    },
    {
      type: 'p',
      text: 'Reasoning models are not free of this. In 2025 researchers placed hints in the questions and looked at the cases in which the model had used one. The chain of thought often admitted it in fewer than 20% of these cases. This does not make the chain worthless. Another study of 2025 found that reading the chains catches cheating in programming tasks better than looking at the actions alone. It also found that a model which is strongly punished for such thoughts learns to hide them and goes on cheating.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'What follows for your product',
      text: 'Do not show a chain of thought to users or auditors as the reason for a decision. For a loan, a diagnosis or a refund, record the inputs, the rule that was applied and the sources, and check those. Treat the chain as a debugging aid, and expect it to contain whatever was in the prompt, personal data included.',
    },
    { type: 'heading', text: 'Practice' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Measure per kind of task: right answers, cost and the slowest 5%. An average hides that one kind pays for all.',
        'Start with the quick model and one answer. Add a lever only where the measurement moves.',
        'If a program can check the result, use it as the verifier before you pay a model to do it.',
        'Set a limit for thinking and look at what happens when it is reached. An answer cut off in the middle must not look like a finished one.',
        'Confirm the final setting on tasks that you did not use to choose it.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'In the lab, whether a sample is right is drawn at random with a chance that depends on the kind of task, its difficulty and the budget. These chances, the prices and the speeds are invented and plausible. Votes, checks, tokens, costs and waiting times are counted over 1,000 tasks.',
    },
  ],
  check: [
    {
      question: 'A model answers yes-or-no questions of one kind correctly in 45% of the cases. You take the majority of 15 samples. What do you expect?',
      options: [
        'Clearly more than 45%, because accidental mistakes cancel out',
        'Less than 45%, because the vote strengthens the more common wrong answer',
        'Exactly 45%, because all samples come from the same model',
        'About 50%, because a vote on yes or no becomes a coin toss',
      ],
      answer: 1,
      explanation: 'With only two possible answers, the wrong one has 55% and so usually the majority. With independent samples the vote would be right in about 35% of the cases. Votes help only if the right answer is the most common one.',
    },
    {
      question: 'A verifier accepts all right answers and 10% of the wrong ones. Only 5% of the samples are right. Someone wants to raise the number of samples from 20 to 200. What do you say?',
      options: [
        'Good, because then a right answer is almost certainly among them',
        'Good, but only if the samples are computed one after the other',
        'Better to lower the temperature, so that the samples agree',
        'Better to improve the verifier, since two of three accepted answers are wrong',
      ],
      answer: 3,
      explanation: 'Of 100 samples 5 right and 9.5 wrong ones are accepted, so only about 34% of the accepted answers are right. More samples keep that ratio. A verifier that lets 1% pass would bring it to 84%.',
    },
    {
      question: 'A chat has to show its first word within 3 seconds. The thinking model writes 100 tokens per second. Which plan can work?',
      options: [
        'A budget of 2,000 tokens, with the answer streamed',
        'Three thinking samples of 1,000 tokens, side by side',
        'The quick model with votes, and thinking only as a separate “look closer” step',
        'A budget of 1,000 tokens, with the thoughts hidden',
      ],
      answer: 2,
      explanation: '2,000 tokens take 20 seconds and 1,000 take 10 seconds before the first word of the answer. Streaming begins only after the thinking, and computing side by side does not shorten a single chain. Votes at the quick model take about a second.',
    },
    {
      question: 'An assistant often gets the founding years of small companies wrong. Someone raises the thinking budget from 1,000 to 8,000 tokens. What will probably happen?',
      options: [
        'Longer reasons for the same guesses, since the missing fact is not in the weights',
        'Better answers, since the model recalls more with every extra step',
        'Better answers, but only together with a vote over several samples',
        'Shorter answers, since the thoughts use up the output limit',
      ],
      answer: 0,
      explanation: 'Thinking combines what is there. It does not add a fact. A vote would also repeat the same wrong year. This is a case for retrieval, and for being allowed to say that the year is not known.',
    },
    {
      question: 'An applicant is turned down, and the auditor asks why. The system kept the chain of thought of the model. What is a sound record?',
      options: [
        'The chain of thought, because it was written before the decision',
        'The inputs, the rule applied and its result, checked outside the model',
        'A second chain, produced afterwards when asked for the reason',
        'The chain of thought, if a second model finds it convincing',
      ],
      answer: 1,
      explanation: 'A chain can sound right and leave out what tipped the balance. An explanation written afterwards is a new text. A decision that has to be justified needs reasons that can be checked without the model.',
    },
  ],
};
