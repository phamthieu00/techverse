import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What is in the box' },
    {
      type: 'p',
      text: 'A GPU server is an ordinary server with one or more accelerator cards in it. The **host** has a CPU, main memory and disks. Each **GPU** has its own processor and its own memory, called **VRAM**, placed right beside the chip. The weights of a model travel from the disk into main memory, over the **PCIe** bus into the VRAM, and from there they are read again for every token. The roads differ enormously in width: an NVMe disk gives a few GB/s, PCIe 4.0 with 16 lanes carries 32 GB/s in each direction, and the VRAM of a data centre card delivers hundreds or thousands of GB/s. A model is fast as long as it stays at the end of that road.',
    },
    {
      type: 'table',
      head: ['From the datasheets', 'A10', 'L40S', 'H100 SXM'],
      rows: [
        ['Memory', '24 GB GDDR6', '48 GB GDDR6', '80 GB HBM3'],
        ['Memory bandwidth', '600 GB/s', '864 GB/s', '3,350 GB/s'],
        ['Reading 9 GB of weights once', '15.0 ms', '10.4 ms', '2.7 ms'],
        ['Road to a second card', 'PCIe 4.0', 'PCIe 4.0', 'NVLink, 900 GB/s'],
        ['Maximum power', '150 W', '350 W', '700 W'],
      ],
    },
    {
      type: 'p',
      text: 'Three numbers of a card answer three different questions. The **size** of the memory decides whether a model runs at all. The **bandwidth** of the memory limits how fast an answer flows, because every generated token needs one pass over all weights. The **compute** speed, given in teraFLOPS, limits how fast a prompt is read. The lesson “From attention to a served model” in the LLM Core derives this; here it is enough to remember which number to look at.',
    },
    { type: 'heading', text: 'What has to fit into the VRAM' },
    {
      type: 'p',
      text: 'Weights, KV cache and the needs of the runtime share the memory. The weights are fixed. The **KV cache** grows with every token that a running request has read or written, and its size per token follows from `config.json`. Take Sampan-8B, the invented model of this hall, with the shape of a common 8B model: 36 layers, 8 KV heads of 128 numbers, 16 bits each.',
    },
    {
      type: 'code',
      title: 'Sampan-8B in BF16 on an A10, worked out',
      code: `card       22,731 MiB, as nvidia-smi reports it        22.20 GiB
weights    7.994 billion × 2 bytes = 15.99 GB          14.89 GiB
runtime    CUDA context 0.45, activations 0.31,
           compiled graphs 0.58                         1.34 GiB
reserve    for short-lived buffers                      0.35 GiB
                                                       ---------
KV cache   what is left                                 5.61 GiB

per token  2 × 36 × 8 × 128 × 2 bytes = 147,456 bytes = 144 KiB
tokens     5.61 GiB / 144 KiB = about 40,900

one request with the full context of 131,072 tokens    18.00 GiB
twenty chats of 2,000 tokens                            5.49 GiB`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'GB, GiB and the size on the box',
      text: 'Files and datasheets count in GB, powers of ten. `nvidia-smi` and most logs count in MiB and GiB, powers of two, and 1 GiB is 7% more than 1 GB. The A10 is sold with 24 GB and reports 22,731 MiB, which is 23.8 GB or 22.2 GiB, because ECC and the driver keep a part. Convert everything into one unit before you subtract, or a model that fits on paper will miss by a gigabyte.',
    },
    { type: 'heading', text: 'Number formats' },
    {
      type: 'table',
      head: ['Name', 'Bytes per weight', 'What it is', 'Good to know'],
      rows: [
        ['FP16', '2', '5 bits of exponent, 10 of fraction', 'largest value 65,504, so it can overflow'],
        ['BF16', '2', '8 bits of exponent, 7 of fraction', 'the range of FP32 with less precision; how most weights are published'],
        ['FP8', '1', '8-bit floating point, usually 4 bits of exponent', 'arithmetic needs an Ada, Hopper or newer chip; older ones such as the A10 store it and compute in 16 bits'],
        ['INT8', '1', 'integers with a scale for each group', 'runs on older chips as well; needs careful calibration'],
        ['AWQ, GPTQ', 'about 0.5', '4-bit integers with scales, activations in 16 bits', 'two methods to choose the roundings; decode gets faster, prefill hardly'],
        ['Q8_0, Q5_K_M, Q4_K_M', '1.06, 0.71, 0.61', 'mixtures of formats in GGUF files', 'names of llama.cpp; the digit is the main number of bits, the average is higher'],
      ],
    },
    {
      type: 'p',
      text: 'Fewer bits help twice: the weights leave more room for the cache, and each token needs fewer bytes to be read. Sampan-8B takes 14.89 GiB in BF16, 8.42 GiB in FP8 and 5.32 GiB in AWQ, and the cache on the A10 grows from about 40,900 to 88,000 and 110,600 tokens. The sizes do not shrink exactly to a half and a quarter, because the embedding matrices usually stay in 16 bits and 4-bit formats carry scales along. What the rounding costs in quality has to be measured with your own questions.',
    },
    { type: 'heading', text: 'Driver, CUDA and containers' },
    {
      type: 'p',
      text: 'Software for a GPU has two halves. The **driver** belongs to the kernel of the host, and there is one for the whole machine. The **CUDA** libraries belong to the application: PyTorch wheels and container images bring their own copy. The driver has to be new enough for the CUDA version of the application, and a newer driver runs older applications. This is why `CUDA Version` in the header of `nvidia-smi` confuses people. It is the newest version this driver supports, and it says nothing about what is installed. Inside a container the driver must come from the host, and that is the task of the **NVIDIA Container Toolkit**.',
    },
    {
      type: 'sequence',
      title: 'docker run --gpus all',
      actors: ['You', 'Docker', 'Container Toolkit', 'Container'],
      messages: [
        { from: 0, to: 1, label: 'run --gpus all vllm/vllm-openai' },
        { from: 1, to: 2, label: 'prepare this container for GPUs' },
        { from: 2, to: 3, label: 'device files and driver libraries of the host', note: 'the image holds CUDA, never the driver' },
        { from: 1, to: 3, label: 'start the program' },
        { from: 3, to: 0, label: 'nvidia-smi works inside as well' },
      ],
    },
    { type: 'heading', text: 'Reading nvidia-smi' },
    {
      type: 'table',
      head: ['Field', 'What it says', 'What it does not say'],
      rows: [
        ['`Memory-Usage`', 'memory that processes have reserved', 'how much of it holds anything: a server that takes 97% at the start may be idle'],
        ['`GPU-Util`', 'share of the last sample period in which at least one kernel ran', 'how much of the chip that kernel used, or whether it was waiting for memory'],
        ['`Pwr:Usage/Cap`', 'power now, and the limit', 'why it is low; still the better sign of real work'],
        ['`Perf`', 'performance state, `P0` is the fastest', 'which clock rate the chip has at the moment'],
        ['`Processes`', 'who holds memory, by PID', 'processes in other containers may be missing, the memory they hold is not'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Utilisation is not efficiency',
      text: 'NVIDIA defines GPU utilisation as the percentage of time in which one or more kernels were executing. One chat that decodes alone keeps it near 90%, and so do forty chats, at many times the output. A high value therefore does not mean that the card is full, and only a low one is clear: the GPU is waiting for something. Tokens per second, running requests and the use of the KV cache tell how much work is done.',
    },
    { type: 'heading', text: 'Power and heat' },
    {
      type: 'p',
      text: 'A card lowers its clock when it reaches its power limit or gets too hot, and everything goes on, only slower. `nvidia-smi -q -d PERFORMANCE` lists the reasons, such as `SW Power Cap` or `HW Thermal Slowdown`. Reaching the power limit under full load is normal. Thermal slowdown is not: look at fans, air flow and the neighbour in the rack. Plan the electricity as well. Eight cards of 700 W draw 5.6 kW before the first CPU is counted, and all of it comes out again as heat.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'On a strange machine run `nvidia-smi`, `free -h` and `df -h` first: cards, other users, main memory, disk space for the weights.',
        'Read `config.json` of the model: layers, KV heads, head size, context, format.',
        'Add weights, 1 to 2 GiB for the runtime, and cache for the requests that have to run at the same time.',
        'Compare with the memory that is free now, not with the number on the box.',
        'Start the server and compare your sum with the line about the KV cache in its log. A large difference means that you have misunderstood something, and it is worth finding out what.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the machines of this hall simplify',
      text: 'The labs compute memory and time from the shape of the models and the datasheet of the A10, at 60% of its bandwidth and 50% of its compute speed. The runtime figures are assumptions of the right size, and the models and their scores are invented. The commands and messages follow the real tools closely; a real server prints more.',
    },
  ],
  check: [
    {
      question: 'A model has 32 layers, 8 KV heads of 128 numbers and a 16-bit cache. The log reports 10 GiB for the KV cache. How many tokens fit in it?',
      options: ['About 41,000', 'About 164,000', 'About 82,000', 'About 10,000'],
      answer: 2,
      explanation: 'One token takes 2 × 32 × 8 × 128 × 2 = 131,072 bytes, which is 128 KiB. 10 GiB are 10,485,760 KiB, and divided by 128 that is 81,920 tokens. Forgetting that there are a key and a value gives twice as many.',
    },
    {
      question: '`nvidia-smi` shows 98% memory in use and 0% GPU-Util on a machine that runs a vLLM server. What is the most likely state?',
      options: ['The server is loaded and nobody is asking anything', 'The server has crashed and left its memory behind', 'The card is overloaded and refuses new kernels', 'The model is running on the CPU by mistake'],
      answer: 0,
      explanation: 'A server of this kind reserves its KV cache at the start and keeps it. Without requests no kernel runs, so the utilisation is zero. When a process ends, the driver frees its memory.',
    },
    {
      question: 'The header of `nvidia-smi` says `CUDA Version: 13.2`. What do you know?',
      options: ['CUDA 13.2 is installed on the host', 'PyTorch on this machine was built for CUDA 13.2', 'Containers need an image with exactly CUDA 13.2', 'The driver supports applications up to CUDA 13.2'],
      answer: 3,
      explanation: 'The number belongs to the driver and is an upper limit. The libraries come with the application or with the image, and older versions run on this driver as well.',
    },
    {
      question: 'You move Sampan-8B from an A10 to an H100. Which effect do you expect for a single long answer?',
      options: ['It flows about as fast, because the model is the same', 'It flows several times faster, because the memory has 5.6 times the bandwidth', 'It flows three times faster, because the memory is three times as large', 'Only the first token comes earlier, the rest does not change'],
      answer: 1,
      explanation: 'Decode reads all weights for each token, so bandwidth sets the pace: 3,350 against 600 GB/s. The larger memory allows more requests at the same time and does not speed up a single one.',
    },
    {
      question: 'An 8B model with 4-bit weights still takes more than a quarter of its BF16 size. Why?',
      options: ['The KV cache is stored in the same file', 'Files are rounded up to whole gigabytes', 'Embeddings often stay in 16 bits, and 4-bit blocks carry scales', 'The tokenizer grows when the weights shrink'],
      answer: 2,
      explanation: 'The name gives the main format of the layers, not the average. Matrices that react badly to rounding are left alone, and every block of weights needs its own scale. Look at the size of the files instead of calculating with 4 bits.',
    },
  ],
};
