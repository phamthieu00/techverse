import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One token at a time' },
    {
      type: 'p',
      text: 'A large language model does one thing: given a sequence of **tokens**, it computes a probability for every token that could come next. Everything else — answering questions, writing code, following instructions — is that one step run in a loop. The model predicts a distribution, a **sampler** picks one token from it, the token is appended to the input, and the model runs again. Each generated token costs one full pass through the network.',
    },
    {
      type: 'stack',
      title: 'From text to the next token',
      layers: [
        { label: 'Text', detail: 'the prompt and everything generated so far', tone: 'muted' },
        { label: 'Tokenizer', detail: 'splits text into pieces from a fixed vocabulary and maps them to ids', tone: 'accent' },
        { label: 'Transformer', detail: 'layers of attention let every token draw on every earlier token in the context', tone: 'primary' },
        { label: 'Logits', detail: 'one raw score per vocabulary token, often 100,000 or more', tone: 'primary' },
        { label: 'Softmax with temperature', detail: 'turns scores into probabilities that sum to 1', tone: 'accent' },
        { label: 'Sampler', detail: 'greedy, or a random draw restricted by top-k or top-p', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Token', definition: 'The unit a model reads and writes: a word, part of a word, a space-plus-word or a punctuation mark. A rough rule for English is about 4 characters or ¾ of a word per token; Vietnamese and code usually need more tokens per character. Only the model’s own tokenizer gives exact counts.' },
        { term: 'Context window', definition: 'The maximum number of tokens the model can take into account at once, counting the prompt and the reply it generates. Anything outside it does not exist for the model.' },
        { term: 'Logit', definition: 'The raw score the network gives a candidate token. Only differences between logits matter: adding the same constant to all of them changes nothing.' },
        { term: 'Softmax', definition: '`p_i = exp(z_i / T) / Σ_j exp(z_j / T)`. It makes every probability positive, keeps the order of the logits and makes them sum to 1.' },
        { term: 'Temperature', definition: 'The `T` in the softmax. Below 1 it sharpens the distribution towards the top token; above 1 it flattens it. `T = 0` is treated as greedy decoding: always the most likely token.' },
        { term: 'Top-p (nucleus)', definition: 'Keep only the most likely tokens whose probabilities add up to at least `p`, renormalise, then sample. A peaked distribution keeps one or two tokens, a flat one keeps many.' },
      ],
    },
    {
      type: 'code',
      title: 'Softmax and temperature, worked by hand',
      code: `logits z = [2.0, 1.0, 0.1]

T = 1.0   exp(z)     = [7.389, 2.718, 1.105]   sum 11.212
          p          = [0.659, 0.242, 0.099]

T = 0.5   exp(z/0.5) = [54.60, 7.389, 1.221]   sum 63.21
          p          = [0.864, 0.117, 0.019]   sharper

T = 2.0   exp(z/2)   = [2.718, 1.649, 1.051]   sum 5.418
          p          = [0.502, 0.304, 0.194]   flatter

top_p = 0.8 on p = [0.516, 0.190, 0.115, 0.094, 0.085]
  cumulative       = [0.516, 0.706, 0.821, …]  → keep the first 3
  renormalised     = [0.628, 0.231, 0.140]`,
    },
    {
      type: 'table',
      head: ['Setting', 'Effect', 'Typical use'],
      rows: [
        ['T = 0 (greedy)', 'Always the single most likely token; repeatable output', 'Extraction, classification, tests'],
        ['T = 0.2 to 0.7', 'Mostly the likely tokens, a little variation', 'Factual answers, code, summaries'],
        ['T ≈ 1', 'The model’s own probabilities, unchanged', 'General chat, drafting'],
        ['T > 1.2', 'Unlikely tokens gain weight; the text drifts and degrades', 'Rarely useful on its own'],
        ['top_p ≈ 0.9', 'Cuts the long tail of unlikely tokens before sampling', 'Variety without nonsense'],
      ],
    },
    {
      type: 'p',
      text: 'The context window is shared: the prompt and the reply come out of the same budget. With a 1,536-token window and `max_output_tokens = 256`, the prompt may use 1,280 tokens. When a conversation grows past that, the application — not the model — decides what to leave out, and the model knows nothing about what it was not sent.',
    },
    {
      type: 'list',
      items: [
        'Count tokens with the tokenizer of the model you call; use the 4-characters rule only for estimates.',
        'Reserve room for the reply before filling the prompt, and check the budget on every request, not just the first.',
        'When you must cut, decide explicitly what is essential (instructions, the latest question) and what can go (old turns, bulky pasted content).',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Plausible is not the same as true',
      text: 'The model ranks continuations by how likely they are given its training data, not by whether they are correct. For “The capital of Australia is” a wrong but common answer such as “Sydney” still has real probability, and sampling will sometimes pick it. Facts that changed after the training data was collected, or never appeared in it, are simply missing: the model fills the gap with something that sounds right. This is what people call **hallucination**.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Choosing sampling settings',
      text: 'Use a low temperature (or 0) when there is one right answer, and a moderate temperature with top-p around 0.9 when you want variety. Change one setting at a time and judge it over many runs: a single sample tells you very little about a distribution.',
    },
  ],
  check: [
    {
      question: 'What does a language model compute at each step of generation?',
      options: [
        'The whole answer at once, then it is split into tokens',
        'A probability for every token in its vocabulary to be the next one',
        'A database lookup for the most similar sentence it was trained on',
        'The number of tokens left in the context window',
      ],
      answer: 1,
      explanation: 'The network outputs one logit per vocabulary token; softmax turns them into a probability distribution, and the sampler picks one token. Repeating this step produces the text.',
    },
    {
      question: 'Logits are [2.0, 1.0, 0.1]. What happens to the probability of the first token when the temperature goes from 1.0 to 0.5?',
      options: [
        'It rises, from about 0.66 to about 0.86',
        'It falls, from about 0.66 to about 0.50',
        'It stays the same; temperature only affects the other tokens',
        'It becomes exactly 1',
      ],
      answer: 0,
      explanation: 'Dividing the logits by 0.5 doubles the gaps between them, so after softmax the top token takes more of the probability: 0.659 becomes 0.864. Only T = 0 makes it exactly 1.',
    },
    {
      question: 'With top_p = 0.9, the most likely next token alone has probability 0.95. What can the sampler choose?',
      options: [
        'Any token whose probability is above 0.9',
        'The top tokens until 90% of the vocabulary is covered',
        'Only that one token, because it already reaches 0.9 on its own',
        'Any token, since top-p only applies when the temperature is above 1',
      ],
      answer: 2,
      explanation: 'The nucleus is the smallest set of top tokens whose probabilities sum to at least p. Here that set has one member, so sampling becomes effectively greedy for this step, while a flatter distribution would keep many tokens.',
    },
    {
      question: 'A model has a 1,536-token context window and the request reserves 256 tokens for output. The conversation history is 1,400 tokens. What follows?',
      options: [
        'The model reads the first 1,536 tokens and ignores the reservation',
        'At least 120 tokens of history must be left out, and the application decides which',
        'The model compresses the history automatically and remembers all of it',
        'Nothing; output tokens do not count towards the window',
      ],
      answer: 1,
      explanation: 'Input and output share the window, so the prompt can use 1,536 − 256 = 1,280 tokens. The remaining 120 tokens or more must be cut by whoever builds the prompt, and whatever is cut is invisible to the model.',
    },
  ],
};
