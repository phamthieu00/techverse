import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What attention computes' },
    {
      type: 'p',
      text: 'The first lesson of this building said that layers of attention let a token draw on every earlier token. Here is what that means as arithmetic. In each layer every token gets three small vectors, computed from its current state with learned matrices: a **query** (what this token is looking for), a **key** (what it offers to others) and a **value** (what it passes on when someone looks). For one token, attention compares its query with the keys of all tokens up to and including itself, turns the scores into weights with softmax, and returns the weighted sum of the values. The formula from the 2017 Transformer paper is `softmax(Q·Kᵀ / √d) · V`, where `d` is the length of a key.',
    },
    {
      type: 'code',
      title: 'One query, three keys, by hand (d = 2)',
      code: `query of the new token    q = [2, 0]

token     key      value        q·k    q·k/√2   exp      weight
refund    [2, 0]   [1.0, 0.0]   4      2.828    16.92    0.768
order     [0, 1]   [0.0, 1.0]   0      0.000     1.00    0.045
it        [1, 1]   [0.5, 0.5]   2      1.414     4.11    0.187
                                                 22.03   1.000

output = 0.768·[1.0, 0.0] + 0.045·[0.0, 1.0] + 0.187·[0.5, 0.5]
       = [0.861, 0.139]        mostly the value of "refund"`,
    },
    {
      type: 'p',
      text: 'A real layer does this many times in parallel, in separate **heads** that learn to look for different things, and a model stacks dozens of layers. Two consequences matter to anyone who runs a model. First, a query touches the key and the value of **every** earlier token, so work and memory grow with the length of the context. Second, attention only looks backwards. The key and the value of token 17 do not depend on token 18, so once they are computed they never change.',
    },
    { type: 'heading', text: 'The KV cache and its size' },
    {
      type: 'p',
      text: 'Generation adds one token at a time. Without a memory, the model would compute the keys and values of the whole prompt again for every new token. The **KV cache** keeps them instead: for each token of each request, one key and one value per layer. This is what makes generation affordable, and it is also what fills the GPU. Its size can be worked out from the configuration file of the model.',
    },
    {
      type: 'code',
      title: 'Bytes per token, from config.json of Llama 3.1',
      code: `bytes per token = 2 (key and value) × layers × KV heads × head size × bytes per number

8B    num_hidden_layers 32   num_key_value_heads 8   head size 4096/32 = 128
      2 × 32 × 8 × 128 × 2 bytes (FP16) = 131,072 bytes = 128 KiB per token

70B   num_hidden_layers 80   num_key_value_heads 8   head size 8192/64 = 128
      2 × 80 × 8 × 128 × 2              = 327,680 bytes = 320 KiB per token

one chat with    8,192 tokens on the 8B model    1 GiB
one chat with  131,072 tokens on the 8B model   16 GiB, as much as the weights`,
    },
    {
      type: 'p',
      text: 'The 8B model has 32 attention heads but only 8 KV heads. This is **grouped-query attention**: four query heads share one set of keys and values, which makes the cache four times smaller than with one set per head. Always read `num_key_value_heads`, not `num_attention_heads`; mixing them up gives a figure that is wrong by a factor of four here. Models also exist that compress the cache in other ways, so check the architecture before you trust the formula.',
    },
    {
      type: 'stack',
      title: 'A 24 GB card with an 8B model in FP16',
      layers: [
        { label: 'Weights: 16.1 GB', detail: '8.03 billion parameters × 2 bytes; the same for one user or fifty', tone: 'primary' },
        { label: 'Runtime reserve: about 2 GB', detail: 'activations, scratch space, compiled graphs; the exact figure depends on the server', tone: 'muted' },
        { label: 'KV cache: the 5.9 GB that remain', detail: 'about 45,000 tokens, shared by all requests that run at the same time', tone: 'warn' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The context limit is not a promise about concurrency',
      text: 'A model card says 128K tokens of context. On this card not even one such request would fit in the cache. Divide the cache by the tokens a typical request holds, **prompt plus answer**, and you know how many requests can run together: 45,000 tokens serve about 30 chats of 1,500 tokens, or 11 of 4,000. When a feature makes prompts longer, concurrency falls by the same factor, with no change in the number of users.',
    },
    { type: 'heading', text: 'Prefill and decode have different limits' },
    {
      type: 'p',
      text: 'A request passes through two phases. **Prefill** computes the whole prompt at once and yields the first token. All prompt tokens are known, so the GPU works on them in parallel and is limited by its arithmetic speed. **Decode** then produces one token per step. A step does little arithmetic, but it has to read all the weights and the cache of the request from memory, so it is limited by memory **bandwidth**. That gives a ceiling you can compute before renting anything: bandwidth divided by the size of the weights.',
    },
    {
      type: 'table',
      head: ['', 'Prefill', 'Decode'],
      rows: [
        ['Work per step', 'hundreds or thousands of tokens of one prompt', 'one token for every running request'],
        ['Usual bottleneck', 'compute (FLOPS)', 'memory bandwidth (GB/s)'],
        ['What the user notices', '**TTFT**, time to first token: waiting plus prefill', '**ITL**, inter-token latency: the pace of the stream'],
        ['Gets worse with', 'longer prompts, a queue in front of the server', 'larger weights, long contexts, prefills that share the step'],
        ['Helped by', 'shorter prompts, reuse of a cached prefix, more compute', 'smaller weights, more bandwidth, speculative decoding'],
      ],
    },
    {
      type: 'code',
      title: 'An upper bound for one stream, 600 GB/s of bandwidth',
      code: `format   weights     600 GB/s ÷ weights     at 60% of the datasheet figure
FP16     16.06 GB     37 tokens/s            22 tokens/s
INT8      8.03 GB     75 tokens/s            45 tokens/s
INT4      4.02 GB    149 tokens/s            90 tokens/s

The bound ignores the cache and all overhead. Real servers stay below it.
Ten requests in one step share the same read of the weights:
that is why batching raises total throughput almost for free.`,
    },
    {
      type: 'p',
      text: 'Report the two latencies separately, and as percentiles. “40 tokens per second” says nothing about a user who stared at an empty box for nine seconds, and an average over the stream hides a two-second freeze in the middle. Total **throughput** (tokens per second over all users) is a third number, and it pulls the other way: larger batches raise it while each single stream gets slower.',
    },
    { type: 'heading', text: 'Continuous batching' },
    {
      type: 'p',
      text: 'With a **static** batch the server collects some requests, runs them until the longest answer is finished, and only then takes the next group. Short answers leave empty slots behind, and newcomers wait for a stranger’s long answer. **Continuous batching**, introduced as iteration-level scheduling by the Orca paper (OSDI 2022), decides again before every step: finished requests leave, waiting ones join. Common inference servers such as vLLM work this way.',
    },
    {
      type: 'sequence',
      title: 'Request C joins while B is still generating',
      actors: ['Clients', 'Scheduler', 'GPU'],
      messages: [
        { from: 1, to: 2, label: 'step 20: decode A, decode B' },
        { from: 2, to: 1, label: 'A is finished', note: 'its cache is released at once' },
        { from: 0, to: 1, label: 'C has been waiting' },
        { from: 1, to: 2, label: 'step 21: decode B, prefill C' },
        { from: 2, to: 1, label: 'next token of B, first token of C' },
      ],
    },
    {
      type: 'p',
      text: 'Step 21 shows a new problem. The prompt of C sits in the same step as the next token of B, and the step ends for both when the slower part is done. If C brings 12,000 tokens, B freezes for seconds. **Chunked prefill** (the Sarathi-Serve paper, 2024) sets a token budget per step: running answers are served first, and prompts are cut to fit into what is left. In vLLM the budget is `--max-num-batched-tokens`, and its documentation describes the trade: smaller values give better inter-token latency, larger values a better time to first token.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What happens when the cache is full',
      text: 'Answers grow, and a server that admitted requests optimistically can run out of cache in the middle of a step. vLLM then **preempts** a request: it drops the cache of that request and later computes it again, prompt and all. Users see an answer that stops and resumes; you see `vllm:kv_cache_usage_perc` near 1, a growing `vllm:num_requests_waiting` and a warning in the log. The remedies in its documentation are more memory for the cache or fewer concurrent requests. A second warning sign is worth knowing: GPU utilization reads close to 100% in all these states, so it cannot tell you whether you lack compute, bandwidth or memory.',
    },
    { type: 'heading', text: 'Quantization: smaller numbers, measured cost' },
    {
      type: 'p',
      text: '**Quantization** stores the weights with fewer bits. It helps twice: the weights take less memory, which leaves more for the cache, and each decode step reads fewer bytes. It costs some accuracy, and how much depends on the model, the method and your task. A study of the Llama 3.1 family with more than 500,000 evaluations (Kurtic et al., “Give Me BF16 or Give Me Death?”) found 8-bit floating point effectively lossless, well-tuned INT8 1 to 3% less accurate, and INT4 for the weights alone closer to 8-bit than expected. These are averages over public benchmarks. Your extraction prompt or your Vietnamese support chats can behave differently, so run your own eval set on the exact quantized weights you plan to serve.',
    },
    {
      type: 'list',
      items: [
        'W4A16 means 4-bit weights with 16-bit activations. It saves memory and bandwidth but not much arithmetic, so it helps decode more than prefill. The same study found it the most cost-efficient choice for requests served one at a time, and W8A8 the better one for large continuous batches.',
        'The KV cache can be quantized too, separately from the weights. That raises the number of concurrent requests and needs its own quality check, especially with long contexts.',
        'A quantized model is a different model. Give it its own name, log it with each request, and put it through the same release gate as a new prompt.',
      ],
    },
    { type: 'heading', text: 'Speculative decoding, in outline' },
    {
      type: 'p',
      text: 'Decode wastes compute: the GPU waits for memory. **Speculative decoding** uses that idle compute. A small draft model proposes the next few tokens, and the large model checks them all in a single step, much like a tiny prefill. Proposals are accepted from the left up to the first one that fails a test, which is built so that the output follows exactly the same distribution as without the draft. The original paper reports a speed-up of 2 to 3 times for its T5-XXL model. If each proposal is accepted with probability `a` and the draft proposes `k`, one step yields `(1 − a^(k+1)) / (1 − a)` tokens on average.',
    },
    {
      type: 'table',
      head: ['Acceptance rate', 'k = 3', 'k = 5', 'What it means'],
      rows: [
        ['0.5', '1.88 tokens per step', '1.97', 'longer drafts are wasted work'],
        ['0.8', '2.95', '3.69', 'a good match, for example code or repeated text'],
        ['0.95', '3.71', '5.30', 'the output is nearly predictable'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'When speculation does not pay',
      text: 'The draft has weights of its own, which are taken from the KV cache, and rejected tokens cost compute. With many concurrent requests the spare compute is gone. The vLLM documentation recommends the technique for low to medium request rates on memory-bound workloads. Measure it at your real load, not with a single test prompt.',
    },
    { type: 'heading', text: 'Sizing a service, step by step' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Measure the traffic: requests per second at the peak, and the distribution of prompt and output lengths. The long tail matters more than the average.',
        'Compute the memory: weights, reserve, and tokens of cache in what is left. Divide by the tokens per request to get the concurrency.',
        'Compute the ceiling for one stream from the bandwidth, and compare it with the pace you need.',
        'Load-test with realistic lengths. Read p95 of TTFT, the longest gap between tokens, the queue and the number of preemptions together.',
        'Change one thing at a time, and run the eval set again whenever the weights change.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The simulator adds up the cost of weights, cache and prompt tokens in each step, uses 60% of the datasheet bandwidth and 4,000 prompt tokens per second, and gives quantization credit for memory only. The eval scores are invented. The shapes of the trade-offs are real; the milliseconds are not a benchmark of any product.',
    },
  ],
  check: [
    {
      question: 'A model has 28 layers, 28 attention heads, 4 KV heads and a head size of 128, and stores its cache in FP16. How much cache does one token need?',
      options: [
        '2 × 28 × 28 × 128 × 2 bytes, about 392 KiB',
        '28 × 4 × 128 × 2 bytes, 28 KiB',
        '2 × 28 × 4 × 128 × 2 bytes, 56 KiB',
        'It depends on the vocabulary size, which is not given',
      ],
      answer: 2,
      explanation: 'One key and one value per layer and per KV head: 2 × 28 × 4 × 128 numbers of 2 bytes, 57,344 bytes. Using the 28 attention heads overstates it seven times, and leaving out the factor 2 forgets the values.',
    },
    {
      question: 'A chat feature starts to send four times as much context. The number of users is the same, and requests now queue although `max_num_seqs` is never reached. What is the most likely limit?',
      options: [
        'The KV cache: each request holds about four times as many tokens, so fewer fit at once',
        'The tokenizer, which cannot keep up with longer prompts',
        'The vocabulary of the model, which is too small for the new context',
        'The number of slots: raising `max_num_seqs` will clear the queue',
      ],
      answer: 0,
      explanation: 'Admission needs a free slot and free cache. When the queue grows below the slot limit, the cache is the binding resource, and more slots do not create memory. Shorter prompts, smaller weights or a smaller cache format do.',
    },
    {
      question: 'Readers complain that their text freezes for about two seconds now and then. TTFT and average tokens per second look fine. What do you look at first?',
      options: [
        'The temperature, because sampling takes longer for unlikely tokens',
        'The size of the weights, because every step reads them',
        'The number of layers, because deep models pause more often',
        'The longest gap between tokens, next to the prompt tokens computed in the same step and the preemption count',
      ],
      answer: 3,
      explanation: 'Occasional long gaps come from steps that also compute a large prompt, or from a preemption. Weights and layers slow every step equally, which would show up in the average. A smaller token budget per step limits the first cause, more cache or fewer requests the second.',
    },
    {
      question: 'What does speculative decoding, as described in the original paper, do to the text that comes out?',
      options: [
        'It is slightly worse, because a small model writes most of it',
        'It follows the same distribution as the large model alone, because every draft token is checked before it is accepted',
        'It is always identical to greedy decoding',
        'It is shorter, because rejected tokens are left out',
      ],
      answer: 1,
      explanation: 'The acceptance test is built so that accepted and corrected tokens together follow the distribution of the large model. The draft changes the speed, not the result. Variants exist that trade exactness for speed, so read the documentation of the one you enable.',
    },
  ],
};
