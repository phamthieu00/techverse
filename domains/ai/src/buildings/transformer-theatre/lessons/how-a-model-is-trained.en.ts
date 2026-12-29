import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'From web pages to a training text' },
    {
      type: 'p',
      text: 'A language model starts as random numbers and becomes useful by predicting the next token of a very large text. This first and most expensive phase is called **pretraining**. Its text comes from web crawls, books, code and scientific papers, and most of the raw material is thrown away. What stays decides more about the result than any detail of the architecture.',
    },
    {
      type: 'table',
      head: ['Step', 'What it removes', 'What can go wrong'],
      rows: [
        ['Extract the text', 'menus, cookie notices, markup', 'tables and formulas fall apart'],
        ['Detect the language', 'pages in languages you do not want', 'short texts and dialects are sorted wrongly'],
        ['Heuristic filters', 'word lists, broken pages, endless repetition', 'poems, code and lists look broken too'],
        ['Quality classifier', 'whatever does not resemble good examples', 'the taste of those who chose the examples becomes the taste of the model'],
        ['**Deduplication**', 'copies and near copies', 'too strict: legitimate variants vanish'],
        ['Privacy and licences', 'personal data, text that may not be used', 'filters miss cases, so the source has to be recorded'],
        ['Mixture', 'nothing; sets the shares of code, maths and languages', 'a small source repeated too often is memorised'],
      ],
    },
    {
      type: 'p',
      text: 'Deduplication deserves its place in bold. A page that occurs a thousand times weighs a thousand times as much, the model learns it by heart, and copies of test data end up in the training text. Exact copies are found with a hash. For near copies, **MinHash** compares sets of short word sequences: each document gets a signature of many small hashes, and the share of equal hashes estimates the overlap `s` of the two sets. To avoid comparing all pairs, the signature is cut into `b` bands of `r` hashes, and only documents that agree in at least one whole band are candidates. The probability of that is `1 − (1 − sʳ)ᵇ`.',
    },
    {
      type: 'code',
      title: 'Who becomes a candidate, with 14 bands of 8 hashes',
      code: `overlap s            0.50    0.60    0.70    0.75    0.80    0.90
chance to be found    5%     21%     56%     77%     92%    99.96%

a soft step: fewer, longer bands move it to the right, more bands move it to the left`,
    },
    { type: 'heading', text: 'The one number that is minimised' },
    {
      type: 'p',
      text: 'After every token the model gives a probability to each possible next token. The loss looks at one of them only: the one that really came. **Cross-entropy** is the average of `−ln p` over all places. A probability of 1 costs nothing, a small probability costs a lot. **Perplexity** is `e` to the power of the loss, and it reads as a number of choices: a perplexity of 3 means that the model was as uncertain as if it had to pick between three equally likely tokens.',
    },
    {
      type: 'code',
      title: 'Four predictions',
      code: `probability of the token that came     1/2      1/4      1/8      1/2
−ln p                                0.693    1.386    2.079    0.693     mean 1.213 nats
−log2 p                                  1        2        3        1     mean 1.75 bits

perplexity = e^1.213 = 2^1.75 = 3.36`,
    },
    {
      type: 'list',
      items: [
        '**At the start** all tokens are about equally likely, so the loss must be near `ln V`: 3.76 for the 43 characters of the tiny model here, 11.76 for a vocabulary of 128,256. A run that starts far above has a bad initialisation.',
        '**At the end** the loss does not go to zero, because language is not fully predictable. A loss that is too good means that the answer leaks into the input or that the model has seen the text before.',
        '**Between models** losses can be compared only with the same tokenizer and the same test text. Longer tokens are harder to predict and give a higher loss per token without being worse.',
      ],
    },
    { type: 'heading', text: 'How large, and for how long' },
    {
      type: 'p',
      text: 'The arithmetic of a training run can be estimated on one line. Each parameter takes part in about one multiplication and one addition per token, which makes 2 operations going forward. The way back needs about twice as many, because gradients for the inputs and for the weights have to be computed. Altogether that is **`6 · N · D`** floating-point operations for `N` parameters and `D` tokens. Attention scores come on top; with long contexts they are not small.',
    },
    {
      type: 'code',
      title: 'The same estimate at four sizes',
      code: `                         N               D              6·N·D
tiny model here          15,136          128,000        1.16 × 10¹⁰     seconds on a laptop
a small language model   1 billion       20 billion     1.2 × 10²⁰      see below
Chinchilla (2022)        70 billion      1.4 trillion   5.9 × 10²³
Llama 3 405B (2024)      405 billion     15.6 trillion  3.8 × 10²⁵      the report gives 3.8 × 10²⁵

one H100: 989 × 10¹² operations/s in BF16 on the datasheet, perhaps 40% of it in practice
1.2 × 10²⁰ ÷ (0.4 × 989 × 10¹²) = 303,000 s = 84 hours on one GPU, 10.5 hours on eight`,
    },
    {
      type: 'p',
      text: 'For a fixed budget you can train a large model briefly or a small one for long. The Chinchilla paper of 2022 tested many combinations and found that size and data should grow together. Its own model, 70 billion parameters and 1.4 trillion tokens, stands for the rule of thumb that is left of it: **about 20 tokens per parameter**. With `D = 20 · N` the budget is `C = 120 · N²`, so ten times the budget gives a model only about three times as large, trained on three times as much text.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the rule does not say',
      text: 'It minimises the cost of training, not the cost of use. A small model that is trained far beyond the rule is worse value on the day it is finished and cheaper on every day after that. The Llama 3 report says that its smaller models were deliberately trained much longer than compute-optimal: 15 trillion tokens for 8 billion parameters are almost 1,900 per parameter. The factor 20 also depends on the data and the recipe, so serious projects measure it themselves with a series of small runs.',
    },
    { type: 'heading', text: 'One model on many machines' },
    {
      type: 'p',
      text: 'With Adam in FP32, every parameter needs 16 bytes during training: the weight, its gradient and two running averages, 4 bytes each. For 8 billion parameters that is 128 GB before a single activation is stored, more than one H100 holds. So the work has to be divided, and there are three directions to cut in. Large runs use all of them together.',
    },
    {
      type: 'table',
      head: ['', 'What is divided', 'What travels', 'Limit'],
      rows: [
        ['**Data parallel**', 'the batch; every GPU has the whole model', 'all gradients, once per step', 'the model must fit, unless weights and optimizer state are sharded too (ZeRO, FSDP)'],
        ['**Tensor parallel**', 'the matrices inside a layer', 'activations, several times per layer', 'needs the fastest links, so it stays inside one server'],
        ['**Pipeline parallel**', 'the layers, in groups', 'activations at the borders between groups', 'stages wait for each other at the start and end of a batch'],
      ],
    },
    { type: 'heading', text: 'Keeping a run alive' },
    {
      type: 'p',
      text: '**Mixed precision** does most of the arithmetic in 16 bits, which is faster and halves the traffic. **BF16** has the range of FP32 but only 7 bits after the leading one: next to 1.0 the following number is 1.0078, so an update of 0.0001 would vanish. That is why the weights themselves are kept in FP32 and only copies are rounded. FP16 is finer but ends at 65,504, and small gradients become zero unless the loss is scaled up first.',
    },
    {
      type: 'p',
      text: 'Thousands of GPUs do not run for weeks without a fault. The Llama 3 report counts 419 unexpected interruptions in 54 days, one every 3.1 hours. A **checkpoint** saves weights, optimizer state, the step and the position in the data. Saving often costs time, saving rarely loses work. An old approximation for the best interval is `√(2 · write time · time between failures)`.',
    },
    {
      type: 'code',
      title: 'How often to save, with one failure every 11,135 seconds',
      code: `writing blocks training for 60 s     interval √(2 × 60 × 11,135) = 1,156 s ≈ 19 min
  time spent writing                 60 / 1,156              = 5.2%
  work lost, half an interval each   578 / 11,135            = 5.2%

writing blocks training for 10 s     interval √(2 × 10 × 11,135) =   472 s ≈  8 min
  both losses together                                       = 4.2%

a checkpoint of 8 billion parameters with both averages: 12 bytes each, 96 GB`,
    },
    {
      type: 'table',
      head: ['What the curves show', 'Likely cause', 'First reaction'],
      rows: [
        ['Loss jumps and comes back', 'a batch of unusual data', 'log the batch; clip the gradient norm'],
        ['Loss jumps and stays, or becomes NaN', 'learning rate too high, overflow in FP16', 'return to a checkpoint, lower the rate, check the precision'],
        ['Training falls, validation rises', 'the text is repeated too often', 'more or better deduplicated data'],
        ['Both fall suspiciously low', 'the target is visible in the input, or test text in the training data', 'test the mask; search for overlaps'],
        ['Loss after a restart differs from before', 'optimizer state or data position was not restored', 'compare one step with and without a restart'],
      ],
    },
    { type: 'heading', text: 'When the exam was in the textbook' },
    {
      type: 'p',
      text: 'Public benchmarks stand on the web, with solutions, in many copies. If they get into the training text, a score measures memory. This is **contamination**, and it cannot be seen in the score itself. For a study in 2024 (GSM1k, arXiv 2405.00332), people wrote about 1,200 new school maths problems in the style of a well-known benchmark. Some model families were up to 8 points worse on the new problems, while the strongest models showed little difference. Search the training text for long word sequences of every test set, prefer tests that are newer than the data, and keep some tests private. The Evaluation Range goes into the rest.',
    },
    { type: 'heading', text: 'What pretraining does not give you' },
    {
      type: 'p',
      text: 'A pretrained model continues text. Asked a question, it may well answer with three more questions, because that is how question lists go on. **Instruction tuning** trains it further on conversations, with the loss computed only on the answers. **Preference tuning** then learns from comparisons which of two answers people prefer. Both use a tiny fraction of the arithmetic of pretraining, and both take place in the Tuning Forge.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Before you spend real money',
      text: 'Check that the first loss is near ln V. Let the model learn ten sentences by heart: if it cannot, there is a bug. Compare a small run with a known result. Run three small sizes and see whether the losses lie on a smooth curve. Stop a run on purpose and restart it. Only then start the long one. The first and the fourth can be tried in the lab of this building in a few minutes.',
    },
  ],
  check: [
    {
      question: 'A fresh model with a vocabulary of 50,257 shows a loss of 10.8 at the first step. What do you conclude?',
      options: [
        'The learning rate is far too high',
        'This is normal: ln 50,257 is about 10.8',
        'The data contains many duplicates',
        'The mask is missing',
      ],
      answer: 1,
      explanation: 'With no knowledge, every token gets a probability near 1/V, and the loss is ln V. A missing mask would show later, as a loss that falls too low.',
    },
    {
      question: 'Your budget grows by a factor of 100. By the rule of 20 tokens per parameter, how do you spend it?',
      options: [
        'A model 100 times as large on the same text',
        'The same model on 100 times as much text',
        'A model 50 times as large on twice as much text',
        'A model 10 times as large on 10 times as much text',
      ],
      answer: 3,
      explanation: 'The cost is 6·N·D, and N and D grow together. Ten times ten is a hundred.',
    },
    {
      question: 'Why are the weights kept in FP32 although the multiplications run in BF16?',
      options: [
        'Because small updates would disappear in the rounding of BF16',
        'Because BF16 cannot represent numbers above 65,504',
        'Because GPUs cannot store BF16 numbers in memory',
        'Because the loss has to be computed in FP32 anyway',
      ],
      answer: 0,
      explanation: 'Near 1.0 the BF16 numbers are 0.0078 apart. Thousands of small steps in the same direction would each be rounded away. The limit of 65,504 belongs to FP16.',
    },
    {
      question: 'A vendor reports a perplexity of 6 for its model, your own model has 9 on your text. What does the comparison say?',
      options: [
        'The model of the vendor is better by a third',
        'Your model needs a lower temperature',
        'Nothing, unless tokenizer and test text are the same',
        'Your model has not been trained for long enough',
      ],
      answer: 2,
      explanation: 'Perplexity is counted per token of a certain text. Another way of cutting the text or an easier text changes the figure without any change in quality.',
    },
    {
      question: 'Tensor parallelism is usually kept inside one server. What is the reason?',
      options: [
        'Other servers do not know the learning rate',
        'Activations have to be exchanged several times in every layer',
        'The gradients would be computed twice',
        'Checkpoints can be written by one server only',
      ],
      answer: 1,
      explanation: 'A layer whose matrices are divided cannot go on before the parts of the result are put together. That needs the fastest links there are, and those are inside the server.',
    },
  ],
};
