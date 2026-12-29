import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Easier to compare than to write' },
    {
      type: 'p',
      text: 'The Tuning Forge showed supervised fine-tuning: you write the answer you want, and the model learns to copy it. For a tone, for helpfulness or for a good explanation this reaches a limit. There are many good answers, writing them is slow, and the model never learns what is bad about a bad one. But show somebody two answers and ask which is better, and you get a judgement in seconds. This lesson follows such judgements until they have changed a model, and then looks at what goes wrong on the way.',
    },
    {
      type: 'table',
      head: ['Signal', 'Example', 'Method'],
      rows: [
        ['A model answer', 'a written reply', 'supervised fine-tuning'],
        ['A comparison', 'answer A is better than answer B', 'reward model with RL, or DPO'],
        ['A check by a program', 'the tests pass, the result is 408', 'RL from verifiable rewards'],
        ['A judgement by a model', 'which answer follows the principles better?', 'AI feedback, then as for comparisons'],
      ],
    },
    { type: 'heading', text: 'From comparisons to a score' },
    {
      type: 'p',
      text: 'A **reward model** reads a prompt and an answer and gives one number. It is usually a language model whose last layer was replaced by a single output. It is trained on pairs, with a formula by Bradley and Terry from the statistics of comparisons: the probability that A is preferred to B depends only on the difference of the two scores.',
    },
    {
      type: 'code',
      title: 'Bradley-Terry, with numbers',
      code: `P(A preferred to B) = 1 / (1 + exp(-(score_A - score_B)))

score_A = 1.5   score_B = 0.3   difference = 1.2
P = 1 / (1 + exp(-1.2)) = 0.77

loss if people preferred A:  -ln(0.77) = 0.26   small correction
loss if people preferred B:  -ln(0.23) = 1.46   large correction`,
    },
    {
      type: 'p',
      text: 'Two consequences are easy to miss. Only differences count: add 10 to every score, and nothing changes. So a score of 1.5 means nothing by itself, and scores of answers to different prompts cannot be compared. And the model learns what made people click, not what is good. If raters cannot see that an answer is false, then the falsehood is not in the data.',
    },
    { type: 'heading', text: 'RLHF: train against the score, but stay close' },
    {
      type: 'p',
      text: '**Reinforcement learning from human feedback** puts the parts together. The InstructGPT work of 2022 used three stages: supervised tuning on written answers, a reward model trained on rankings by people, and then reinforcement learning against that reward model. People preferred the answers of the resulting model with 1.3 billion parameters to those of GPT-3 with 175 billion.',
    },
    {
      type: 'stack',
      title: 'What the training step maximises',
      layers: [
        { label: 'Score of the reward model', detail: 'how much people would probably like this answer', tone: 'primary' },
        { label: 'minus β × KL distance', detail: 'how far the new probabilities have moved away from the starting model', tone: 'warn' },
      ],
    },
    {
      type: 'p',
      text: 'The second part is the leash. The reward model has only seen answers like those of the starting model. Far away from them its scores are guesses, and an optimiser finds exactly the places where the guess is too high. The **KL divergence** measures the distance: for one answer it counts ln(new probability / old probability). An answer whose probability went from 5% to 40% pays ln 8 = 2.08 times β. With β = 0.1 that costs 0.2 points, with β = 0.5 a whole point.',
    },
    {
      type: 'p',
      text: 'For a small case the result can be written down: the best new probability of an answer is proportional to its old probability times exp(score / β). Take two answers, equally likely at first, with scores one point apart. With β = 1 the better one ends at 73%, with β = 0.5 at 88%, with β = 0.1 at 99.995%. A small β turns a slight preference into the only answer.',
    },
    {
      type: 'p',
      text: 'The usual algorithm was **PPO** (proximal policy optimisation), a policy gradient method. It samples answers, scores them, and asks a second network, the value network, what score was to be expected. The difference is the advantage. A step that would change the probability of a token too much is clipped. PPO keeps up to four models in memory: the one being trained, its frozen starting point, the reward model and the value network. That makes it expensive and delicate.',
    },
    { type: 'heading', text: 'DPO: the same goal without the loop' },
    {
      type: 'p',
      text: '**Direct preference optimization** (2023) uses the formula above in reverse. If the best policy follows from the score, then the score can be read off the policy: it is β times ln(new / old probability), up to a constant that cancels in a comparison. Put this into Bradley–Terry and the reward model disappears. What remains is a plain loss on pairs of a chosen and a rejected answer.',
    },
    {
      type: 'code',
      title: 'DPO loss for one pair, beta = 0.1',
      code: `                    start    now     change
ln P(chosen)       -42.0   -40.0    +2.0
ln P(rejected)     -38.0   -39.0    -1.0

margin = 0.1 * (2.0 - (-1.0)) = 0.3
loss   = -ln( 1 / (1 + exp(-0.3)) ) = 0.55      at the start: ln 2 = 0.69`,
    },
    {
      type: 'p',
      text: 'DPO is stable, needs only one frozen copy and runs like supervised tuning, so it is the usual first choice for a small team. Its limit is that it learns from a fixed set of pairs and never sees what the changed model would now say. The loss also looks only at the gap between the two answers. It can fall while the probability of **both** goes down, and the probability has to go somewhere, perhaps to answers that nobody has compared. Watch the probability of the chosen answers during training, not only the loss.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Best-of-n', definition: 'No training at all: sample n answers and send the one with the highest score. The best of 4 has on average a better score than 80% of all answers, the best of 16 better than 94% (n / (n + 1)). Every answer is paid for. It is a good way to find out what a reward model really likes before you train against it.' },
        { term: 'AI feedback', definition: 'A model compares the answers, guided by written principles. The paper on Constitutional AI (2022) first lets the model criticise and rewrite its own answers, trains on them, and then uses comparisons made by a model for the reward. People write the principles instead of thousands of labels. The preferences of the judging model are inherited too.' },
      ],
    },
    { type: 'heading', text: 'Rewards that a program can check' },
    {
      type: 'p',
      text: 'For sums, code with tests or puzzles, no taste is needed. A rule compares the result. **GRPO** (group relative policy optimisation, 2024) uses such rewards without a value network. It samples a group of answers to the same prompt and compares each with its group: advantage = (reward − mean) / standard deviation. Here are eight answers. A right result earns 1, the required format 0.2.',
    },
    {
      type: 'table',
      head: ['Answer', 'Number of them', 'Reward', 'Advantage'],
      rows: [
        ['right, in the format', '2', '1.2', '**+1.4**'],
        ['right, without the format', '1', '1.0', '**+1.0**'],
        ['wrong, in the format', '3', '0.2', '**−0.6**'],
        ['wrong, without the format', '2', '0.0', '**−1.0**'],
      ],
    },
    {
      type: 'p',
      text: 'The mean is 4.0 / 8 = 0.5 and the standard deviation 0.5. The probability of the first two kinds rises, that of the others falls. If all eight had been right, or all wrong, every advantage would be zero and the step would teach nothing. DeepSeek-R1-Zero was trained in this way in 2025, with rules for the result and the format. Its authors wrote that they used no neural reward model because it can suffer from reward hacking. Rules can be cheated as well: a program that recognises the test and prints the expected output passes it.',
    },
    { type: 'heading', text: 'What goes wrong' },
    {
      type: 'table',
      head: ['Name', 'What you see', 'What helps'],
      rows: [
        ['**Length bias**', 'answers grow, scores rise, nobody is better off', 'pairs of equal length, a cost per token, scores compared at equal length'],
        ['**Sycophancy**', 'the model agrees with a false claim of the user', 'raters who can look up the truth; test prompts with a false premise'],
        ['**Confident invention**', 'no more “I do not know”', 'reward for an honest “not known”; checks against a source'],
        ['**Reward hacking**', 'strange texts with top scores, tests passed by special cases', 'read samples from the top; hidden tests; a stronger KL term'],
        ['**Over-optimisation**', 'the score rises, and the opinion of careful people falls', 'a check that the training never sees, and an earlier stop'],
      ],
    },
    {
      type: 'p',
      text: 'The first two are well documented. A study of 2023 found that a large part of the improvement in reward came from longer answers, and that a reward for length alone reproduced most of the gains over supervised tuning. Another one found sycophancy in five AI assistants, and saw that both people and preference models sometimes prefer a convincing answer that agrees with the user to a correct one.',
    },
    {
      type: 'p',
      text: 'The last row is **Goodhart’s law**: a measure that becomes a target stops being a good measure. A study of 2022 made it visible by letting a large “gold” reward model play the part of the people. The trained model improved at first by both measures. Further from the start, the score it was trained on went on rising, while the gold score turned and fell. Two lessons follow. Stop by a measure that is not the reward. And know that a stronger KL term does not repair a bad reward: in that study it acted much like stopping earlier.',
    },
    { type: 'heading', text: 'Practice' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Write down for the raters what counts, with examples, and give them what they need to judge: the sources, the order, the test result.',
        'Measure how often two raters agree. If it is 70% of the pairs and their mistakes are independent, each of them is right in about 82%, and that is as often as even a perfect reward model could match one of them.',
        'Before any training, use best-of-16 with your reward model and read the winners. Its weaknesses are on the first page.',
        'Keep a set of prompts that people check carefully, and never train on it. Evaluate it at several points of the training. The Evaluation Range shows how many you need.',
        'Read answers. Changes in length, in tone or in the number of refusals are visible before any metric moves.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'In the challenge a model answers in only seven ways, and its reward model is linear with five features. So the training can be computed exactly in your browser. A real reward model has billions of parameters and hides its weaknesses better. The comparisons, the fit, the KL term and the update are computed as described here.',
    },
  ],
  check: [
    {
      question: 'A reward model gives answer A a score of 2.0 and answer B a score of 2.0. What does it predict for a comparison of the two?',
      options: ['Both are good, because their scores are above zero', 'People choose A in about 88% of the cases', 'People choose each of them about equally often', 'Nothing, because the scores were not normalised'],
      answer: 2,
      explanation: 'The difference is 0, and 1 / (1 + exp(0)) = 0.5. The height of the scores says nothing by itself, since only differences are trained. 88% would be the prediction for a difference of 2.',
    },
    {
      question: 'After RLHF with a very small β, the assistant gives nearly the same answer to every question of a kind. What is the best explanation?',
      options: [
        'A small β turns small differences in score into near certainty',
        'The value network has forgotten the older questions',
        'The learning rate was too low for the other answers',
        'A small β ties the assistant too closely to its start',
      ],
      answer: 0,
      explanation: 'The best probability is proportional to the old one times exp(score / β). With β = 0.1, one point of difference is a factor of about 22,000. A small β loosens the leash, it does not tighten it.',
    },
    {
      question: 'During DPO the loss falls steadily. The log-probability of the chosen answers falls too, only more slowly than that of the rejected ones. What follows?',
      options: [
        'Nothing, a falling loss shows that the chosen answers win',
        'The chosen and the rejected answers were swapped in the data',
        'The reward model has to be trained again on fresh pairs',
        'Probability moves to answers outside the pairs, so read samples',
      ],
      answer: 3,
      explanation: 'The loss sees only the gap. If both become less likely, other answers become more likely, and no pair says whether they are any good. DPO has no reward model that could be trained again.',
    },
    {
      question: 'In a group of eight answers to a hard task all are wrong and all earn 0. What does GRPO learn from this group?',
      options: [
        'It makes all eight answers less likely',
        'Nothing, because no answer differs from the mean',
        'It makes the longest answer more likely',
        'It lowers the estimate of the value network',
      ],
      answer: 1,
      explanation: 'The advantage is the distance from the mean of the group. With equal rewards it is zero for all. So the tasks must have a difficulty at which some of the samples succeed. GRPO has no value network.',
    },
    {
      question: 'The reward rises for 1,000 steps. A careful check by people on held-out prompts shows 71% good answers after 400 steps and 58% after 1,000. What do you do?',
      options: [
        'Go on, because the reward is measured on more answers than the check',
        'Add the checked prompts to the training, so that the check improves',
        'Go back to about step 400 and repair the reward before the next run',
        'Halve the learning rate and train for another 1,000 steps',
      ],
      answer: 2,
      explanation: 'This is over-optimisation: the measure and the goal have separated. The earlier state is the better model, and the answers with a high reward and a bad verdict show what the reward gets wrong. If you train on the check, you lose the only independent measure.',
    },
  ],
};
