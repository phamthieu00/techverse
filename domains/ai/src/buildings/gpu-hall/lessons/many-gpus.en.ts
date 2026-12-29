import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Why a second card' },
    {
      type: 'p',
      text: 'There are three reasons to use more than one GPU, and each has its own cure. The model does not **fit**: then it has to be cut into pieces. There are too many **requests**: then you need copies. One answer is too **slow**: then the work of a single step has to be shared, which helps only up to a point, because the cards have to talk to each other. Name your reason before you choose, since the cures cost different things.',
    },
    {
      type: 'table',
      head: ['', 'Data parallel', 'Tensor parallel', 'Pipeline parallel'],
      rows: [
        ['What each card holds', 'a complete copy', 'a part of every matrix', 'some of the layers'],
        ['Who talks to whom', 'nobody', 'all cards, twice in every layer', 'each stage to the next, once per step'],
        ['Helps with', 'more requests', 'models that do not fit, and the speed of one answer', 'models that do not fit, also across machines'],
        ['Does not help with', 'models that do not fit', 'slow links between the cards', 'the speed of one answer'],
        ['In vLLM', 'several servers, or `--data-parallel-size`', '`--tensor-parallel-size`', '`--pipeline-parallel-size`'],
      ],
    },
    { type: 'heading', text: 'Copies' },
    {
      type: 'p',
      text: 'If the model fits on one card, copies behind a load balancer are the simplest way to grow. Two copies serve twice the requests, and when one fails the other goes on. One detail costs people a lot of speed. Each copy has its own prefix cache, so a conversation that lands on a different copy each time is computed from the start again and again. Send requests with the same beginning to the same copy. Routers made for language models do this, and an ordinary balancer can do it by hashing the user or the session.',
    },
    { type: 'heading', text: 'Splitting every matrix' },
    {
      type: 'p',
      text: 'With **tensor parallelism**, two cards each multiply with half of a matrix and then add up their partial results. The addition across cards is called **all-reduce**: everybody contributes a part, and everybody receives the whole sum. It is needed after the attention and after the feed-forward part of every layer. Between two exchanges a card can work alone, and during an exchange all of them wait.',
    },
    {
      type: 'code',
      title: 'Sampan-30B in FP8 on two A10, one step',
      code: `weights         31.8 GB, which is 15.9 GB on each card
decode          one card with enough room    92.1 ms per token
                two cards                    51.5 ms, 1.79 times as fast
                of which exchange             3.9 ms, 128 exchanges

prefill of 2,000 tokens
  one exchange  2,000 × 5,120 numbers × 2 bytes       = 20.5 MB
  one step      64 layers × 2 exchanges × 20.5 MB     = 2.62 GB
  over PCIe     at 25 GB/s                              105 ms
  over NVLink   at 450 GB/s in one direction              6 ms`,
    },
    {
      type: 'p',
      text: 'The example shows when the **interconnect** matters. In decode the messages are tiny, and the time goes into starting them. In prefill they are large, and the width of the road decides. Cards without NVLink still work well as a pair. For four or eight cards and long prompts the link becomes the bottleneck, and between machines a normal network is far too slow for tensor parallelism. The number of attention heads must also be divisible by the number of cards, which is why 2, 4 and 8 are common and 3 is not.',
    },
    { type: 'heading', text: 'Splitting the layers' },
    {
      type: 'sequence',
      title: 'Pipeline parallelism: layers 1 to 32 on one card, 33 to 64 on the other',
      actors: ['Scheduler', 'GPU 0', 'GPU 1'],
      messages: [
        { from: 0, to: 1, label: 'batch A' },
        { from: 1, to: 2, label: 'hidden states of A', note: 'one message per step instead of 128' },
        { from: 0, to: 1, label: 'batch B, while A is on GPU 1' },
        { from: 2, to: 0, label: 'next tokens of A' },
      ],
    },
    {
      type: 'p',
      text: 'With **pipeline parallelism** each token passes through both cards in turn, so a single answer is no faster than on one large card. The gain appears when there are at least as many batches as stages, because then no card stands idle. The cards exchange little, and a normal data centre network is enough. The documentation of vLLM recommends the obvious order: one card if the model fits, tensor parallelism inside one machine if it does not, and a combination, with tensor parallelism inside the machines and a pipeline between them, if one machine is too small.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Prefill and decode on different cards',
      text: 'Prefill needs compute and decode needs bandwidth, and in one server they disturb each other: a long prompt makes running answers stutter. Large installations therefore separate them. One group of servers reads the prompts and sends the finished KV cache to a second group, which writes the answers. A prompt of 4,000 tokens on Sampan-8B has a cache of 0.59 GB, which takes 189 ms at 25 Gbit/s and 47 ms at 100 Gbit/s, so the network has to be good. vLLM states clearly that this does not raise the throughput. It lets you set the time to the first token and the pace of the answer independently.',
    },
    { type: 'heading', text: 'Training on many cards' },
    {
      type: 'p',
      text: 'Training uses the same ideas with more to carry. In data parallel training each card computes gradients on its own part of the batch, and an all-reduce averages them after every step, so the message is as large as the trained weights. The memory is the harder part. Full training with Adam in 32 bits needs a weight, a gradient and two moments for each parameter, 16 bytes together, or 128 GB for an 8B model before a single activation is stored. **FSDP** and ZeRO therefore spread these states over the cards and gather each layer only when it is needed. A LoRA adapter with rank 32 trains 87 million numbers instead of 8 billion, which needs 1.4 GB for the same four values, and fits on one card.',
    },
    { type: 'heading', text: 'GPUs in Kubernetes' },
    {
      type: 'code',
      title: 'A Pod that asks for one GPU',
      code: `spec:
  nodeSelector:
    nvidia.com/gpu.product: NVIDIA-A10
  containers:
    - name: vllm
      image: vllm/vllm-openai:v0.36.0
      args: ["--model", "/models/sampan-8b-fp8", "--max-model-len", "16384"]
      resources:
        limits:
          nvidia.com/gpu: 1        # whole numbers only, the request follows
      startupProbe:                # loading may take minutes
        httpGet: { path: /health, port: 8000 }
        periodSeconds: 10
        failureThreshold: 60
      readinessProbe:
        httpGet: { path: /health, port: 8000 }`,
    },
    {
      type: 'table',
      head: ['Several programs on one card', 'Separation', 'Fits when'],
      rows: [
        ['One Pod for each card', 'complete', 'a model server, which wants the whole memory anyway'],
        ['**MIG**: the card is cut into fixed parts, an H100 into at most seven', 'memory and compute units of its own for each part', 'several small models or teams on one large card'],
        ['Time-slicing', 'none: programs take turns and share the memory', 'notebooks and tests that are idle most of the time'],
        ['Two servers with fixed shares', 'none: each has to keep its promise', 'you control both programs and have added up their peaks'],
      ],
    },
    {
      type: 'p',
      text: 'Kubernetes counts GPUs in whole numbers and knows neither how much memory a Pod uses nor how busy the card is. A device plugin reports the cards of each node, and labels say which type they are. Newer clusters can use **Dynamic Resource Allocation**, stable since Kubernetes 1.34, where a Pod describes the device it needs, such as at least 40 GB of memory. In both cases the pull of a large image and the loading of the weights take minutes, so scaling up at the moment of the rush comes too late.',
    },
    { type: 'heading', text: 'Rent or buy' },
    {
      type: 'code',
      title: 'A calculation with assumed prices: put your own in',
      code: `buy     server with two cards, $18,000 over 36 months      $500 a month
        electricity, 0.6 kW × 730 h × $0.15                  $66
        rack space, spare parts, somebody's time            $150
                                                           ------
                                                            $716 a month, used or not

rent    the same machine at $1.80 an hour, only while it runs
        break-even  716 / 1.80 = 398 hours a month, 54% of the time

per million tokens, rented, at 700 tokens per second
        always busy          1.80 / 2.52 million           $0.71
        busy 20% of the time                               $3.57`,
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'The last line decides most cases',
      text: 'With these figures, renting costs $263 against $716 at 146 hours a month, and $1,314 against $716 when the machine never stops. How busy the card is while you pay for it matters more: a token costs five times as much when the card works only 20% of that time. Before you order hardware, measure how many tokens you need in the busiest hour and in an average one, and compare with the price of a hosted API for a model of the same quality. Reasons to run your own remain: data that must not leave the house, an adapter of your own, or steady load through the whole day.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Try quantization before a second card: a model that fits on one card has no exchange at all.',
        'Use cards of the same kind in a group. The slowest one, or the one with the least free memory, sets the limit for all.',
        'Look at the topology with `nvidia-smi topo -m` before you choose which cards form a pair.',
        'Measure at the load you expect, with the prompt lengths you expect. A test with one short prompt shows none of the effects of this lesson.',
      ],
    },
  ],
  check: [
    {
      question: 'A model fits on one card and answers fast enough, but at noon requests queue. A second card of the same kind is free. What is the best use?',
      options: ['Split every matrix over both cards', 'Put half of the layers on each card', 'Start a second copy and distribute the requests', 'Move the KV cache to the second card'],
      answer: 2,
      explanation: 'The problem is the number of requests, and two copies serve twice as many without any exchange between the cards. Splitting would work as well, with the overhead of the exchange and with one failure stopping everything.',
    },
    {
      question: 'Why does tensor parallelism between two machines on a 10 Gbit/s network usually disappoint?',
      options: ['All cards wait for an exchange twice in every layer', 'The weights have to be sent again for every token', 'Attention heads cannot be divided between machines', 'The tokenizer has to run on both machines'],
      answer: 0,
      explanation: 'A model with 64 layers needs 128 exchanges per step, each with the delay of the network, and prefill moves gigabytes. A pipeline sends one message per step and fits the network better.',
    },
    {
      question: 'After you add a second copy behind a round-robin balancer, the time to the first token gets worse for long conversations. What is the likely cause?',
      options: ['Two copies share the memory bandwidth of one card', 'The balancer changes the order of the messages', 'The copies have to synchronise their weights', 'Each turn often lands on the copy that has no cache of the conversation'],
      answer: 3,
      explanation: 'The prefix cache lives inside each server. With round robin, half of the turns find nothing and compute the whole history again. Routing by session or by prefix brings the hits back.',
    },
    {
      question: 'Two teams share one card by time-slicing. Team A starts a server that reserves all free memory. What happens to team B?',
      options: ['B gets its fair half, because the scheduler divides the memory', 'B may fail with an out-of-memory error, because the memory is not separated', 'B is moved to another card automatically', 'B runs twice as slowly but always starts'],
      answer: 1,
      explanation: 'Time-slicing divides time only. All programs see the same memory, and the first one can take it all. MIG gives each part its own memory.',
    },
    {
      question: 'With the assumed prices of the lesson, a rented machine runs 200 hours a month. Which statement is right?',
      options: ['Buying is cheaper from the first month', 'Both cost the same, because the hardware is the same', 'Buying is cheaper as soon as it runs more than 100 hours', 'Renting is cheaper: $360 against $716'],
      answer: 3,
      explanation: '200 × $1.80 = $360. The bought machine costs $716 whether it works or not, and the two meet at 398 hours. Below that, hours that are not used cost nothing when you rent.',
    },
  ],
};
