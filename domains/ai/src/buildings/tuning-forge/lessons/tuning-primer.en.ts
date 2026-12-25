import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The third tool, not the first' },
    {
      type: 'p',
      text: 'A language model comes out of a long training run with its weights fixed. Everything so far on this island left them alone: prompts give instructions, retrieval adds facts, tools add abilities. **Fine-tuning** continues the training for a short while on your own examples, so the weights change. That sounds like the thorough solution, which is why it is often chosen too early. It takes the most work, it is the slowest to correct, and there is one large group of faults that it cannot fix.',
    },
    {
      type: 'table',
      head: ['What goes wrong', 'Try first', 'Why'],
      rows: [
        ['The model misunderstands the task', 'a better **prompt**, with examples', 'a change takes minutes and can be tested at once'],
        ['It does not know your facts, or they change', '**retrieval** or a tool call', 'one row in a database can be corrected and cited; a weight cannot'],
        ['It knows everything and misses the form, the tone or a house classification', '**fine-tuning**, if the prompt has reached its limit', 'a habit that is the same in every example is what training teaches best'],
        ['The prompt works, but it is long and the model large and dear', '**fine-tuning** or distillation of a smaller model', 'examples move from the prompt into the weights; it pays off with many calls'],
      ],
    },
    {
      type: 'p',
      text: 'The second row deserves a reason. A model can be made to repeat new facts, and that has a side effect. In a controlled study of closed-book question answering, examples with **new** knowledge were learned more slowly than examples that fitted what the model already knew, and once they were learned, the model invented more answers elsewhere. Training on facts it does not have teaches it to state things without a basis. So measure the best prompt first. Its score is the bar that a tuned model has to clear, and quite often the project ends there, successfully.',
    },
    { type: 'heading', text: 'From a conversation to a training step' },
    {
      type: 'p',
      text: 'In **supervised fine-tuning** (SFT) each example is a conversation with the answer you would have liked. A model does not read conversations, though. It reads one row of tokens. The **chat template** turns one into the other: it puts special tokens around each message, and it belongs to the model. Hugging Face’s documentation points out that even two chat models tuned from the same base can use different templates, and that the wrong control tokens make a model drastically worse.',
    },
    {
      type: 'code',
      title: 'The same function for training and serving',
      code: `messages = [
    {"role": "system", "content": "Summarise the ticket. End with a category."},
    {"role": "user", "content": "My lamp arrived broken, order ord_1042."},
    {"role": "assistant", "content": "Lamp damaged in transit. Category: D-07"},
]

# training: the whole conversation, answer included
tokenizer.apply_chat_template(messages, tokenize=False)

# serving: without the answer, but with the mark that opens it
tokenizer.apply_chat_template(messages[:-1], tokenize=False,
                              add_generation_prompt=True)

# the text already contains the special tokens, so do not add them twice
tokenizer(text, add_special_tokens=False)`,
    },
    {
      type: 'p',
      text: 'During training the model predicts every next token, and the **loss** measures how surprised it was by the real one. You want it to learn the answers, not the complaints of your customers. So the tokens before the answer are **masked**: their label is set to -100, which the loss ignores. Whether this happens depends on the format of your data. In the TRL library, a data set with separate fields for prompt and completion counts only the completion, while a plain list of messages counts everything unless you set `assistant_only_loss=True`. Print one example with its mask before you start. It takes a minute, and it shows two more classics: answers cut off at the maximum length, and a missing end token, which gives you a model that never stops talking.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Two strings that must be equal',
      text: 'If training uses the template and the server glues messages together with “User:” and “Assistant:”, nothing fails. The answers are merely bad, while validation looks excellent, because the validation ran inside the training script. Compare the token ids of one conversation on both sides, as an automatic test. The challenge of this building is about this kind of gap.',
    },
    { type: 'heading', text: 'LoRA: train a small part next to the model' },
    {
      type: 'p',
      text: 'Training all weights needs far more memory than using them. Next to each weight there is its gradient, and the usual optimizer, Adam, keeps two running averages per weight. **LoRA** (low-rank adaptation) freezes the model and learns only a correction. Next to a weight matrix of 4,096 × 4,096 numbers it places two thin ones, 4,096 × *r* and *r* × 4,096, and adds their product. The **rank** *r* sets how rich the correction can be. One of the two matrices starts at zero, so training begins with exactly the original model.',
    },
    {
      type: 'table',
      head: ['7 billion parameters, rank 16', 'Trained', 'Frozen weights', 'Trained part with gradient and Adam', 'Sum'],
      rows: [
        ['All weights', '7,000 million', 'none', '12 bytes each: 84 GB', '84 GB'],
        ['LoRA', '40 million', '16 bits: 14 GB', '16 bytes each: 0.6 GB', '14.6 GB'],
        ['QLoRA', '40 million', '4 bits: 3.6 GB', '16 bytes each: 0.6 GB', '4.3 GB'],
      ],
    },
    {
      type: 'p',
      text: 'This is arithmetic, not a measurement. It assumes 16-bit weights and gradients with 32-bit averages for full training, 32-bit numbers throughout for the adapter, and LoRA on all attention and feed-forward matrices of a 7B Llama. The activations of the current batch come on top, often several gigabytes, and grow with the length of the examples. **QLoRA** stores the frozen weights in 4 bits and calculates in 16; its authors tuned a model with 65 billion parameters on a single GPU with 48 GB. Two properties of adapters matter in daily work. An adapter is a small file, so ten tasks can share one base model. And it fits only that one base model, in the version it was trained on.',
    },
    {
      type: 'code',
      title: 'A LoRA configuration (Hugging Face PEFT)',
      code: `from peft import LoraConfig

config = LoraConfig(
    r=16,                         # rank; the default is 8
    lora_alpha=32,                # the correction is scaled by lora_alpha / r
    target_modules="all-linear",  # every linear layer except the output layer
    lora_dropout=0.05,
    task_type="CAUSAL_LM",
)`,
    },
    { type: 'heading', text: 'Data decides' },
    {
      type: 'list',
      items: [
        '**Quality before quantity.** The LIMA study tuned a 65-billion-parameter model on only 1,000 carefully chosen examples and got strong results. OpenAI’s guide advises starting with 50 well-made ones and looking for improvement before you collect more.',
        '**Errors are learned like everything else.** If a fifth of your logged answers are sloppy, sloppiness is part of the lesson.',
        '**Everything the answer needs must be in the example.** If the agent knew the delivery date from another screen, and it is not in the text, you are teaching the model to make up dates.',
        '**Cover the refusals and the odd cases**: the empty ticket, the wrong language, the question that is none of its business. What is missing in the data is left to chance.',
        '**Three sets, split by origin.** Training teaches, validation chooses settings and the stopping point, and the test set is used once at the end. Put whole customers, documents or months on one side, and remove near copies first.',
      ],
    },
    {
      type: 'p',
      text: 'The last point is where good-looking projects die. Tickets, forms and web pages repeat themselves. If a validation example has a twin in training, the model can recite the answer, and the score rises without any skill. When researchers searched well-known language data sets for duplicates, they found that in some of them more than 4% of the validation examples also appeared in the training data. A random split of a table with many rows per customer is worse. The question for the split is: what will be new in production? A new customer? Then the validation set must consist of new customers.',
    },
    { type: 'heading', text: 'When to stop' },
    {
      type: 'p',
      text: 'One pass over the data is an **epoch**. At first the model gets better on training and validation alike. Then the training loss goes on falling while the validation gets worse: the model has started to memorise. That is **overfitting**, and the best model is the checkpoint from before the turn, not the last one. A second loss is easier to overlook. While the model learns your task, it can get worse at everything else, which is called **catastrophic forgetting**. An adapter limits it: a comparison on programming and mathematics found that LoRA learned less than full fine-tuning and also forgot less. Keep a small set of general questions, instructions and safety refusals, and ask them before and after.',
    },
    { type: 'heading', text: 'Beyond copying: preferences and teachers' },
    {
      type: 'terms',
      items: [
        { term: 'Preference tuning (DPO)', definition: 'For tone, helpfulness and safety there is often no single right answer, but people can say which of two is better. Direct preference optimization learns from such triples of prompt, chosen and rejected answer. It raises the probability of the better one against the worse one and stays close to a frozen copy of the starting model. It needs no separate reward model and no reinforcement learning loop. It usually follows SFT. Whatever bias the people have, for example towards long answers, is learned as well.' },
        { term: 'Distillation', definition: 'A large model, the teacher, produces answers, and a small one, the student, is trained on them. For one narrow task the student can come close at a fraction of the cost per call. It also inherits the mistakes of the teacher, so check the answers first, and check whether the licence or the terms of the teacher allow it.' },
      ],
    },
    { type: 'heading', text: 'What the model costs after the training' },
    {
      type: 'table',
      head: ['Obligation', 'What it means'],
      rows: [
        ['**Compare honestly**', 'the same test set for the base model with its best prompt, the tuned model, and a newer base model; look at cost and speed too'],
        ['**The base model ages**', 'an adapter does not move to a new base. Keep data, scripts and tests so that you can train again. OpenAI, for example, shut down its self-service fine-tuning on 15 December 2026; existing tuned models run only until their base model is shut down'],
        ['**Licences**', '“open” weights have conditions. The licence of Llama 3.3, for example, wants “Llama” at the beginning of the name of a distributed derived model and a notice that says “Built with Llama”'],
        ['**Personal data**', 'what is in the examples can come out again in answers, and a single person cannot be deleted from weights. Replace names and numbers before training. European data protection authorities hold that whether a model counts as anonymous has to be examined case by case'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The memory in the visualization and the lab is calculated as in the table above, with an assumed 6 GB for activations. The learning curves are invented: their shape is typical, their values cannot be transferred to your task. `forge-7b` and its template exist only here, and a few words stand in for real tokens.',
    },
  ],
  check: [
    {
      question: 'An assistant answers in the right tone but quotes last year’s delivery fees. A colleague suggests fine-tuning on the new fees. What do you recommend?',
      options: [
        'Fine-tuning, but with a high rank so that the numbers fit in',
        'Preference tuning with the old fee as the rejected answer',
        'Looking the fees up at answer time, through retrieval or a tool',
        'A lower temperature, so that the model sticks to the facts',
      ],
      answer: 2,
      explanation: 'Fees change and must be right to the cent. A looked-up value can be corrected in one place and shown as evidence. In the weights it would be stale after the next change, and nobody could see where it came from.',
    },
    {
      question: 'Validation shows 95%, production about 60%. The same validation examples, sent through the production server, also reach only 60%. What is the most likely cause?',
      options: [
        'The server builds the prompt differently from training, for example without the chat template',
        'The validation set contains copies of training examples',
        'The questions in production have changed',
        'The model was trained for too many epochs',
      ],
      answer: 0,
      explanation: 'The examples are the same and the weights are the same, so what is left is the way of asking. Leaked copies or overfitting would keep the high score on these examples wherever they are run, and new questions play no part in this comparison.',
    },
    {
      question: 'Why does LoRA with rank 16 need so much less memory for training than changing all weights?',
      options: [
        'It loads only the layers that are needed at the moment',
        'It uses fewer training examples',
        'It removes most of the weights from the model',
        'Only the small matrices need gradients and optimizer averages; the frozen weights are just read',
      ],
      answer: 3,
      explanation: 'The whole model is still in memory and in use. But the expensive companions of a weight, its gradient and its running averages, exist only for the 40 million trained numbers and not for 7 billion. QLoRA then also shrinks the frozen part.',
    },
    {
      question: 'You have 6,000 tickets from 300 customers, many of them nearly identical per customer. How do you split off a validation set that predicts the quality for new customers?',
      options: [
        'Pick 600 tickets at random',
        'Set aside all tickets of 30 customers, after removing near copies',
        'Take the 600 shortest tickets, because they are the clearest',
        'Validate on the training data, because it contains all customers',
      ],
      answer: 1,
      explanation: 'With a random choice nearly every validation ticket has a sibling in training, and the score measures memory. The split has to imitate what will be new later, and here that is the customer.',
    },
  ],
};
