import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A model is a directory' },
    {
      type: 'p',
      text: 'What you download is not a program but a set of files, and the server is the program that knows what to do with them. Most of the size is in the weights. Most of the trouble comes from the small files beside them, because a wrong one produces no error message. The server starts, answers quickly, and the answers are bad.',
    },
    {
      type: 'table',
      head: ['File', 'What it decides', 'What happens when it is wrong'],
      rows: [
        ['`config.json`', 'architecture, layers, heads, longest context, format', 'the server does not start, or reserves the wrong amount of memory'],
        ['`*.safetensors`', 'the weights, cut into shards', 'a missing shard stops the start'],
        ['`tokenizer.json`', 'which number stands for which piece of text', 'fluent looking pieces of words without any sense'],
        ['`chat_template.jinja`', 'how a list of messages becomes one text, and how a turn ends', 'answers that ignore the system prompt or never stop'],
        ['`generation_config.json`', 'recommended temperature and top-p, end tokens', 'small mistakes that come and go'],
      ],
    },
    {
      type: 'p',
      text: '**Safetensors** holds nothing but tensors, so opening such a file cannot run code. Older `.bin` files are Python pickles, and loading one from a stranger means running the code of a stranger. The same is true of `--trust-remote-code`, which executes Python files from the repository of the model. **GGUF**, the format of llama.cpp, packs weights, tokenizer and template into one file, usually with quantized weights.',
    },
    { type: 'heading', text: 'Three kinds of server' },
    {
      type: 'table',
      head: ['', 'vLLM', 'llama.cpp server', 'Ollama'],
      rows: [
        ['Made for', 'many users at once on data centre cards', 'one machine of any kind, also without a GPU', 'trying models on your own computer with little work'],
        ['Model files', 'safetensors from a repository or directory', 'one GGUF file', 'GGUF behind a tag such as `sampan:8b`'],
        ['When the VRAM is too small', 'does not start and says how much is missing', 'keeps layers in main memory, slower', 'keeps layers in main memory, slower, and says so only in `ollama ps`'],
        ['Loading', 'one model, at the start', 'at the start', 'at the first request; unloaded after 5 minutes without one'],
        ['Listens on', 'all addresses, port 8000', '`127.0.0.1`', '`127.0.0.1`, port 11434'],
      ],
    },
    {
      type: 'p',
      text: 'The third row matters most in practice. A server that refuses to start is annoying for a minute. A server that quietly moves layers to the CPU works, at a fraction of the speed, and somebody finds out weeks later. Choose vLLM or a server of its kind when several people share a card, because it packs many requests into every step. Choose the other two for a desk, a laptop or a machine without a data centre card.',
    },
    { type: 'heading', text: 'One interface for all of them' },
    {
      type: 'code',
      title: 'The API that OpenAI made common, spoken by all three',
      code: `curl http://gpu-1:8000/v1/chat/completions \\
  -H "Authorization: Bearer $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "paperboat-chat",
       "messages": [{"role": "user", "content": "What is a KV cache?"}],
       "max_tokens": 200, "stream": true}'

data: {"choices":[{"delta":{"content":"A"},"finish_reason":null}]}
data: {"choices":[{"delta":{"content":" KV"},"finish_reason":null}]}
...
data: {"choices":[{"delta":{"content":""},"finish_reason":"stop"}]}
data: [DONE]`,
    },
    {
      type: 'p',
      text: 'Because the interface is the same, an application can change the server behind it by changing one address. Look at two fields in every answer. `finish_reason` is `stop` when the model ended by itself, and `length` when it ran into a limit and the text is cut off. `usage` counts the tokens. An error of 400 usually means a prompt longer than the context, 401 a missing key, and 404 a wrong name for the model.',
    },
    { type: 'heading', text: 'The settings that matter' },
    {
      type: 'table',
      head: ['Flag of vLLM', 'Meaning', 'When you change it'],
      rows: [
        ['`--max-model-len`', 'longest request, prompt and answer together', 'the model allows more than the card can hold'],
        ['`--gpu-memory-utilization`', 'share of the whole card this server may take', 'something else runs on the same card'],
        ['`--max-num-seqs`', 'most requests in one step', 'requests push each other out of the cache'],
        ['`--max-num-batched-tokens`', 'most tokens in one step, prompts included', 'long prompts make other answers stutter (lower), or first tokens come late (higher)'],
        ['`--enable-prefix-caching`', 'keeps the beginning of prompts for the next request', 'on by default; turn it off to measure without it'],
        ['`--tensor-parallel-size`', 'number of cards that split every matrix', 'the model does not fit on one card'],
      ],
    },
    {
      type: 'p',
      text: 'The two families account for the cache differently. vLLM has one pool of blocks, and a request takes blocks as it grows, so a limit of 16,384 tokens costs nothing as long as nobody writes that much. Ollama reserves the context for every parallel request when the model is loaded. With `OLLAMA_CONTEXT_LENGTH=16384` and `OLLAMA_NUM_PARALLEL=4`, a model of 144 KiB per token needs 65,536 × 144 KiB = 9 GiB, even while nobody asks anything. Raising both settings generously is the usual way to push layers onto the CPU.',
    },
    { type: 'heading', text: 'Adapters beside the model' },
    {
      type: 'p',
      text: 'A **LoRA adapter** is a pair of thin matrices for each large one, trained for one task. For Sampan-8B with rank 32 it has 167 MiB, against 8.4 GiB of weights, so one server can hold the base model and several adapters. In vLLM, `--enable-lora` switches the feature on, `--lora-modules support=/srv/adapters/support` loads one, and `--max-lora-rank` has to be at least the rank of the largest, because its default is 16. A client picks the adapter by writing its name into the field `model`. An adapter works only with the exact base model it was trained on.',
    },
    { type: 'heading', text: 'Is it well?' },
    {
      type: 'list',
      items: [
        '`/health` says that the process lives and the engine is running. Point the load balancer at it, and give the start its own, longer limit, because loading takes minutes for large models.',
        '`/metrics` is made for Prometheus. Watch `vllm:num_requests_waiting` (is there a queue?), `vllm:kv_cache_usage_perc` (is the cache full? 1 means yes), `vllm:num_preemptions_total` (are requests thrown out and computed again?) and the histogram `vllm:time_to_first_token_seconds`.',
        'The log prints one line every ten seconds with the same picture in words, and at the start the size of the KV cache in tokens. That line tells you how much this server can promise.',
        'None of these looks at the content of the answers. For that you need a small set of questions with known answers, asked after every change.',
      ],
    },
    { type: 'heading', text: 'An open port' },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The key of the server is a thin lock',
      text: 'vLLM listens on all addresses unless `--host` says otherwise. Its `--api-key` protects the paths under `/v1`; others such as `/metrics` and `/health` answer without it. The key given on the command line is visible to every account in `ps aux`, so put it into the environment, from a file that only root can read. And a port that Docker publishes with `-p` is reachable although `ufw` forbids it, because Docker writes its own rules in front.',
    },
    {
      type: 'p',
      text: 'Treat a model server as an internal service. Users talk to a gateway that knows them, limits them and speaks TLS, and only the gateway may reach port 8000. An open model server is found quickly by scanners, and strangers then use your electricity, fill your queue and read what the metrics give away.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'The licence is part of the choice',
      text: 'Weights that can be downloaded are not always free to use. Some come under Apache 2.0 or MIT, others under terms of their own that forbid commercial use, limit the size of the company or demand a notice. Quantized copies and adapters inherit the terms of the model they were made from. Read the licence file before the work begins, and keep a copy beside the weights with the name of the version.',
    },
  ],
  check: [
    {
      question: 'A new model starts without errors and answers fast. The system prompt is ignored, and every answer runs into `finish_reason: length`. Where do you look first?',
      options: ['At the chat template the server uses', 'At the share of GPU memory it takes', 'At the checksums of the weight files', 'At the number of parallel requests'],
      answer: 0,
      explanation: 'The template marks the roles and the end of a turn. With the marks of another model, the system prompt becomes ordinary text and the model never sees the point where it should stop. Damaged weights or a lack of memory look different.',
    },
    {
      question: 'Ollama runs a model with 144 KiB of cache per token. You set a context of 32,768 tokens and 4 parallel requests. How much memory does the cache need?',
      options: ['4.5 GiB, because the requests share one context', 'Nothing until somebody asks a question', '18 GiB, because it is reserved for every parallel request', '1.1 GiB, because the context is divided by four'],
      answer: 2,
      explanation: '4 × 32,768 = 131,072 tokens at 144 KiB are 18 GiB, reserved when the model is loaded. Together with the weights that is more than a 24 GB card has, and the rest of the layers would go to the CPU.',
    },
    {
      question: 'You add an adapter of rank 32, and vLLM refuses to start with a complaint about the rank. What is the right change?',
      options: ['Train the adapter again with rank 16', 'Set `--max-lora-rank 32`', 'Set `--max-loras 32`', 'Quantize the base model to make room'],
      answer: 1,
      explanation: 'The server prepares room for adapters up to a certain rank, 16 by default. `--max-loras` is the number of different adapters in one batch, which is another question.',
    },
    {
      question: 'A server runs in Docker with `-p 8000:8000`, and `ufw` allows port 8000 for one address only. Who can reach it?',
      options: ['Only the allowed address, because ufw comes first', 'Nobody, because Docker needs a rule of its own in ufw', 'Only programs on the same machine', 'Every machine that can reach the host'],
      answer: 3,
      explanation: 'Docker redirects published ports with its own rules, and the packets never pass the chain that ufw controls. Publish on `127.0.0.1`, use the host network with ufw, or filter in the chain that Docker provides for this purpose.',
    },
    {
      question: 'The dashboard shows `kv_cache_usage_perc` at 0.99 and a rising `num_preemptions_total`. What do users notice?',
      options: ['Errors of type 401 now and then', 'Answers that pause and go on, because their cache was dropped and computed again', 'Answers in the wrong language', 'Nothing, because both numbers describe the disk'],
      answer: 1,
      explanation: 'When the cache is full, the server takes the blocks of one request away and computes them again later. The answer stands still meanwhile. More room for the cache or fewer requests at a time cure it.',
    },
  ],
};
