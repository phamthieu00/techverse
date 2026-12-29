import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A stream that every layer adds to' },
    {
      type: 'p',
      text: 'After the tokenizer, a text is a row of numbers. The first matrix of the model, the **embedding** table, turns each number into a vector of width `d`, by looking up one row. From there on, each token owns one vector, and this vector flows through all blocks to the end. A block never replaces it. It reads the vector, computes something and **adds** the result. This path is called the **residual stream**: `x = x + attention(norm(x))`, then `x = x + mlp(norm(x))`.',
    },
    {
      type: 'stack',
      title: 'What happens to a token vector on its way',
      layers: [
        { label: 'Embedding', detail: 'token number → vector of width d, one row of a table', tone: 'primary' },
        { label: 'Norm, attention, add', detail: 'tokens exchange information; the only place where they do', tone: 'accent' },
        { label: 'Norm, MLP, add', detail: 'each token is processed alone; most of the parameters are here', tone: 'accent' },
        { label: '… the same two steps in every block', detail: 'same shapes, other weights', tone: 'muted' },
        { label: 'Norm and unembedding', detail: 'vector → one score (logit) for every entry of the vocabulary', tone: 'primary' },
      ],
    },
    {
      type: 'p',
      text: 'The addition has a practical reason. The gradient of a sum reaches both terms unchanged, so the error signal has a direct way from the last layer to the first, and stacks of a hundred blocks can be trained. It also explains why layers can work together: what one block writes into the stream, every later block can read.',
    },
    { type: 'heading', text: 'The shapes, step by step' },
    {
      type: 'p',
      text: 'LLM Core calculates one attention step by hand. Here the point is how the shapes fit together when many tokens and many heads are computed at once. The numbers belong to the tiny model that you can train in this building: width 32, four heads of 8 numbers each, a context of 64 tokens, 43 characters as vocabulary.',
    },
    {
      type: 'code',
      title: 'One block of the tiny model, with T = 64 tokens',
      code: `token numbers                    [64]
embedding lookup                 [64, 32]        table: 43 × 32
norm                             [64, 32]
q, k, v = x·Wq, x·Wk, x·Wv       [64, 32] each   three matrices 32 × 32
split into 4 heads               [4, 64, 8] each
scores = q·kᵀ / √8               [4, 64, 64]     every token with every token
mask                             [4, 64, 64]     entries to the right of the diagonal = −∞
weights = softmax(scores)        [4, 64, 64]     each row sums to 1
heads = weights·v                [4, 64, 8]
join, times Wo, add to stream    [64, 32]        one matrix 32 × 32
norm, MLP, add to stream         [64, 32]        32 → 128 → 32
logits = norm(x)·U               [64, 43]        a prediction after every token`,
    },
    {
      type: 'list',
      items: [
        '**The mask.** Training predicts the next token at all 64 places in one pass. Without the mask, place 10 could simply read place 11. Setting the scores to minus infinity before the softmax makes these weights exactly zero.',
        '**The division by √8.** The dot product of two vectors with 8 independent entries of mean 0 and variance 1 has variance 8. Without the division, wide heads would produce large scores, the softmax would put everything on one token, and hardly any gradient would remain.',
        '**The heads.** One softmax gives one distribution. Four heads can look at four different places at the same time, for the same amount of work as one wide head.',
      ],
    },
    { type: 'heading', text: 'Where the order comes from' },
    {
      type: 'p',
      text: 'Attention itself has no idea of order. If you shuffle the earlier tokens, the last token meets the same keys and values, and the weighted sum is the same. (Behind a causal mask, deeper layers get a weak hint, because each token sees a different number of predecessors.) Position has to be put in. The original Transformer added fixed **sine waves** to the embeddings, GPT-2 added a **learned** vector for each place, and most current models use **rotary position embedding** (RoPE), which turns the queries and keys by an angle that grows with the place.',
    },
    {
      type: 'code',
      title: 'RoPE on one pair of numbers, 0.5 radians per place',
      code: `q = k = [1, 0]                      a dot product depends only on the angle between two vectors

query at place 5, key at place 3    q → [−0.801, 0.598]   k → [0.071, 0.997]
                                    q·k = −0.057 + 0.597 = 0.540 = cos(2 × 0.5)

query at place 105, key at 103      both turned 50 radians further
                                    q·k = 0.540              only the distance counts

a head of 128 numbers has 64 such pairs, each with its own speed
base 10,000     fastest pair: one turn in 6.3 places    slowest: one turn in about 54,000
base 500,000    fastest pair: one turn in 6.3 places    slowest: about 2.6 million`,
    },
    {
      type: 'p',
      text: 'RoPE has three advantages: it needs no parameters, it depends on the distance rather than on the absolute place, and it does not disturb the values that are passed on. Learned positions end where their table ends. RoPE can be computed for any place, but that alone does not make a model good at lengths it was never trained on. Models with long contexts change the base, stretch the angles, and are then trained further on long texts.',
    },
    { type: 'heading', text: 'Norms and the MLP' },
    {
      type: 'p',
      text: 'As every block adds to the stream, its numbers would grow from layer to layer. A **norm** brings each vector to a standard size before it is used. **LayerNorm** subtracts the mean and divides by the standard deviation. **RMSNorm** only divides by the root of the mean square. The paper that proposed it (2019) reported comparable quality with less time per step. Both then multiply by a learned scale. Current models place the norm before attention and MLP (pre-norm), so the stream itself stays untouched.',
    },
    {
      type: 'table',
      head: ['', 'Formula', 'Result for [3, −1, 2, 4]'],
      rows: [
        ['LayerNorm', '`(x − 2) / 1.871`', '[0.535, −1.604, 0.000, 1.069]'],
        ['RMSNorm', '`x / 2.739`', '[1.095, −0.365, 0.730, 1.461]'],
      ],
    },
    {
      type: 'p',
      text: 'The **MLP** works on each token alone: widen, apply a non-linear function, narrow again. The classic form uses two matrices, a hidden layer of `4d` and **GELU**, a smooth relative of ReLU. **SwiGLU** uses three matrices: one path is passed through a smooth function and multiplied, number by number, with a second path, so the layer can open and close its own channels. To keep the number of parameters equal, its hidden layer is made about a third narrower.',
    },
    { type: 'heading', text: 'Counting every parameter' },
    {
      type: 'code',
      title: 'The tiny model of this building, and Llama 3.1 8B from its config.json',
      code: `               tiny: d 32, 1 block, 4 heads   8B: d 4096, 32 blocks, 32 heads, 8 KV heads

embedding      43 × 32          1,376         128,256 × 4096                  525,336,576

per block
  attention    4 × 32²          4,096         2 × 4096² + 2 × 4096 × 1024      41,943,040
  MLP          2 × 32 × 128     8,192         3 × 4096 × 14,336 (SwiGLU)      176,160,768
  two norms    2 × 32              64         2 × 4096                              8,192
all blocks     × 1             12,352         × 32                          6,979,584,000

last norm                          32                                               4,096
output matrix  32 × 43          1,376         4096 × 128,256                  525,336,576
                               ──────                                       ─────────────
total                          15,136                                       8,030,261,248`,
    },
    {
      type: 'p',
      text: 'The same bookkeeping covers both, five orders of magnitude apart. In the large model the MLPs hold 70% of all parameters and attention 17%. Smaller models often use one table for both embedding and output (**weight tying**); in the tiny model that would save 9%. The number of heads does not appear in the count, because heads only divide the width. The number of **KV heads** does.',
    },
    { type: 'heading', text: 'Variations, and what they cost' },
    {
      type: 'p',
      text: 'Most models on the market are the block above with one or two changes. Each change buys something and pays for it elsewhere. The first three rows are computed for one block with `d = 4096` and 32 query heads, with the cache in FP16.',
    },
    {
      type: 'table',
      head: ['Variation', 'What changes', 'Gain', 'Price'],
      rows: [
        ['**MHA**: one key and value set per head', '67.1 M attention parameters, 16 KiB of cache per token', 'most freedom for each head', 'the largest cache'],
        ['**GQA**: 8 sets for 32 heads', '41.9 M parameters, 4 KiB', 'a quarter of the cache, quality close to MHA', 'heads in a group share what they can look for'],
        ['**MQA**: one set for all heads', '34.6 M parameters, 0.5 KiB', 'the fastest decoding', 'quality can suffer'],
        ['**Sliding window**', 'each token sees only the last w tokens', 'work and cache stop growing with the length', 'older text arrives only indirectly, layer by layer'],
        ['**Mixture of experts**', 'several MLPs; a router picks a few per token', 'many parameters, little arithmetic', 'all experts must stay in memory; uneven load'],
      ],
    },
    {
      type: 'p',
      text: 'A **mixture of experts** separates what a model can store from what it computes. Mixtral 8x7B has the dimensions of a 7B model with eight MLPs per block, of which a router chooses two for each token. By the count above that is 46.7 billion parameters in memory and 12.9 billion in use per token. The router has to be trained as well. Left alone it tends to send everything to a few experts, which then learn more and become still more attractive, so training adds a loss for uneven load.',
    },
    {
      type: 'p',
      text: 'Long contexts are expensive for a different reason. In the 8B model the matrices cost about 15 billion operations per token, whatever the length. The scores and weighted sums cost 2.1 billion per token on average at 8,192 tokens and 34 billion at 131,072, because each token meets all earlier ones: sixteen times the length means 256 times the scores. A window of 4,096 tokens cuts the scores at the long end by a factor of 32. Through 32 layers information can still travel about 131,000 tokens, but only by being handed on.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Reading an unknown model',
      text: 'Open its config.json and look for the width, the layers, heads and KV heads, the MLP size, the vocabulary, tied or separate embeddings, the RoPE base and scaling, a window, and the number of experts. Do the count above. If your total differs from the published one, you have misunderstood something, and it is better to learn that now than after the model has been put on a machine that is too small.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Bugs that raise no error',
      text: 'All shapes fit, the loss even falls, and the model is still wrong: a mask that is missing or shifted by one, padding that attention can see, a RoPE base that differs from training, positions that start again at zero after the cache is reused. Two quick tests catch most of them. Change a later token: no earlier prediction may move. Generate with and without the cache: the logits must agree up to rounding.',
    },
  ],
  check: [
    {
      question: 'Which part of a block lets one token use information from another?',
      options: ['The MLP, because it is the largest part', 'The norm, because it averages over tokens', 'Attention, and nothing else', 'The residual stream, because it adds tokens together'],
      answer: 2,
      explanation: 'MLP and norm treat each token by itself, and the stream adds outputs to the same token. Only attention mixes places.',
    },
    {
      question: 'You double the number of heads and keep the width and one KV set per head. How many parameters does attention have now?',
      options: ['Twice as many', 'The same number', 'Half as many', 'Four times as many'],
      answer: 1,
      explanation: 'Heads divide the width: twice as many heads are each half as wide. The four matrices keep the shape d × d.',
    },
    {
      question: 'What does the dot product of a rotated query and a rotated key depend on, apart from the vectors themselves?',
      options: ['On the distance between the two places', 'On the absolute place of the query only', 'On the length of the whole context', 'On the number of the layer'],
      answer: 0,
      explanation: 'Both are turned by an angle proportional to their place. In the angle between them the common part cancels, and the difference of the places remains.',
    },
    {
      question: 'A model with 8 experts per block uses 2 for each token. What does that save when it runs?',
      options: ['Memory for the weights', 'Memory for the KV cache', 'The embedding table', 'Arithmetic per token'],
      answer: 3,
      explanation: 'Only two experts compute for a token, but the next token may need others, so all eight have to stay in memory. The KV cache belongs to attention and does not change.',
    },
    {
      question: 'A sliding window of 4,096 tokens is used in every layer. What happens to a fact 20,000 tokens back?',
      options: [
        'It is lost in any case, since no layer can see it',
        'It can arrive only through intermediate tokens over several layers',
        'It is seen directly, because the KV cache keeps all tokens',
        'It is seen directly by the first layer only',
      ],
      answer: 1,
      explanation: 'Each layer moves information forward by at most one window. After five layers it may have travelled 20,000 tokens, if the tokens in between carried it along. Direct access is gone.',
    },
  ],
};
