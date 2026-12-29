import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The rule comes before the examples' },
    {
      type: 'p',
      text: 'A training script takes an afternoon. The data behind it take weeks, and they decide the result. A model learns whatever is regular in its examples, whether you meant it or not. So the work begins with a **guideline**: one page that says what belongs into each category, what a good answer contains, and what to do in the cases on the border. If two careful people cannot apply it in the same way, no model can learn it.',
    },
    {
      type: 'p',
      text: 'You find out by letting two people label the same 200 examples without talking to each other. The share of equal labels is not enough, because some of it is luck. **Cohen’s kappa** removes the luck: take the agreement you saw, subtract the agreement that chance would give, and divide by the most that was left to gain.',
    },
    {
      type: 'table',
      head: ['Both agree on 85%', 'By chance', 'Kappa', 'Reading'],
      rows: [
        ['four categories, equally frequent', '4 × 0.25² = 25%', '(0.85 − 0.25) / 0.75 = 0.80', 'the guideline works'],
        ['two categories, 90% and 10%', '0.9² + 0.1² = 82%', '(0.85 − 0.82) / 0.18 = 0.17', 'hardly better than guessing'],
      ],
    },
    {
      type: 'p',
      text: 'The second row is common in practice: fraud, safety reports, complaints. There 85% sounds fine and means almost nothing. Read the examples on which the two differ. Most of them point at a sentence that is missing in the guideline, and adding it is cheaper than any training run.',
    },
    { type: 'heading', text: 'What one example weighs' },
    {
      type: 'p',
      text: 'The loss of a language model is an average over **tokens**, not over examples. A hundred short answers of 30 tokens are 3,000 tokens. Ten long ones of 900 tokens are 9,000, and they make up 75% of what the model is corrected for. A data set that looks balanced in a table can be a data set about long answers. Count the answer tokens per category and per origin before you start.',
    },
    {
      type: 'list',
      items: [
        '**Copies are weight.** A ticket that occurs 180 times counts 180 times. Sometimes that is wanted. Usually a robot, an export or a retry did it.',
        '**Frequency is a lesson as well.** If 60% of the examples end in an apology, the model learns to apologise. The mix should follow what the model will meet, with the rare and costly cases raised on purpose.',
        '**Copying a rare case adds weight and no knowledge.** Ten copies of one ticket about a hot lamp teach that ticket. Ten different ones teach the topic.',
      ],
    },
    { type: 'heading', text: 'Shortcuts' },
    {
      type: 'p',
      text: 'A model takes the easiest path to a low loss. If the old ticket system wrote its category into the text, or one team signs its tickets and handles only refunds, then the model learns the code or the signature and not the content. In training and validation this looks like success, because both contain the mark. In production the mark is missing. Such a mark is called a **leak**, and the matching habit of the model a **shortcut**.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Two quick tests for leaks',
      text: 'Train a tiny classifier on everything that should not matter: origin, length, date, file name. If it predicts the label well, the data have a side door. Then look at the strongest features of a simple text model per category. A code, a name or a footer at the top of that list tells you what your large model will rely on too.',
    },
    { type: 'heading', text: 'Synthetic data' },
    {
      type: 'p',
      text: 'When real examples are missing, a strong model can write some. The Self-Instruct study of 2022 started from 175 tasks written by hand and let a model grow them into about 52,000 instructions. A new one was kept only if its overlap with the existing ones stayed below a limit. Its authors also checked 200 at random and noted that 46% might have a problem of some kind. Both halves matter: the method scales, and what comes out is raw material.',
    },
    {
      type: 'table',
      head: ['Check', 'Finds', 'Misses'],
      rows: [
        ['**Format**: parse it, compare the label with the list', 'cut-off answers, invented categories', 'everything that is well-formed and wrong'],
        ['**Near copies**: shared runs of words, or embeddings', 'the same sentence with another name', 'word overlap misses copies in other words'],
        ['**Second model**, which does not see the first label', 'ambiguous and wrong labels', 'mistakes that both models share'],
        ['**Overlap with the test set**', 'examples that would lift the score for free', 'a test set that is itself outdated'],
        ['**People read a random sample**', 'what nobody thought of', 'rare faults, if the sample is small'],
      ],
    },
    {
      type: 'p',
      text: 'A sample gives an estimate, not a verdict. If 4 of 100 examples are wrong, the true share lies roughly between 1.6% and 9.8% (95% interval). If none of 100 is wrong, up to 3% still may be. Decide beforehand what you accept. Keep the test set real: a model that is tested on invented questions proves that it understands the inventor. And do not feed generated text back generation after generation. A study in Nature in 2024 showed that models trained this way lose the rare cases first and in the end the meaning, which is known as **model collapse**.',
    },
    { type: 'heading', text: 'Learning from a teacher' },
    {
      type: 'p',
      text: 'In **distillation** a small model learns from a large one. The simple form uses the written answers of the teacher as training examples. The stronger form uses its **probabilities**. A label says “Damage”. The teacher says “Damage 66%, Refund 30%, Delivery 4%”, and that also explains which categories lie close to each other. Dividing the logits of both models by a temperature *T* above 1 makes the small probabilities count. The gradients shrink by about 1/*T*², so the loss is multiplied by *T*² to keep its weight beside the ordinary one.',
    },
    {
      type: 'code',
      title: 'Distillation for a classifier (PyTorch)',
      code: `T = 3.0
soft = F.kl_div(
    F.log_softmax(student_logits / T, dim=-1),
    F.softmax(teacher_logits / T, dim=-1),
    reduction="batchmean",
) * T * T                                     # gradients shrink by 1/T^2
hard = F.cross_entropy(student_logits, labels)

loss = 0.7 * soft + 0.3 * hard                # the mix is a setting to test`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'May this teacher teach?',
      text: 'Several providers forbid using the output of their models to develop competing models, and some rules go further. Models with open weights come with licences that differ from one to the next. Read the terms that apply on the day you generate the data, and keep a copy beside the data set.',
    },
    { type: 'heading', text: 'Which examples to collect next' },
    {
      type: 'p',
      text: 'The first training run is mainly a tool for finding out what is missing. Sort its mistakes on the validation set by cause, not by category: guideline unclear, topic missing, information not in the input, label wrong. Each cause has its own remedy, and only the second one asks for more examples of a kind. Next in line are the inputs on which the model hesitates between two answers, because a label teaches most there. More of what already works changes very little.',
    },
    { type: 'heading', text: 'After the training' },
    {
      type: 'p',
      text: 'An adapter is the product of two thin matrices, scaled by `lora_alpha / r`. The product has the shape of the large matrix, so there are two ways to use it. You can **merge** it, which gives one ordinary model for one task. Or you can **load it beside** the base, and then many adapters share one copy of the weights.',
    },
    {
      type: 'code',
      title: 'Both ways (Hugging Face PEFT)',
      code: `base = AutoModelForCausalLM.from_pretrained(BASE, dtype=torch.bfloat16)

model = PeftModel.from_pretrained(base, "adapters/customer-a")
model.load_adapter("adapters/customer-b", adapter_name="b")
model.set_adapter("b")                # switch, the base stays as it is

merged = PeftModel.from_pretrained(base_16bit, "adapters/customer-a")
merged = merged.merge_and_unload()    # an ordinary model again`,
    },
    {
      type: 'p',
      text: 'Merge into weights with 16 bits, also after QLoRA. A correction is small, and in weights that have been rounded to 4 bits part of it is lost. Test the merged model again before you ship it, and test it once more if you quantize it afterwards.',
    },
    { type: 'heading', text: 'The papers of a data set' },
    {
      type: 'list',
      items: [
        '**Origin per example**: which system, which customer, written by a person or by which model. Only then can you take out a bad origin later, or a customer who objects.',
        '**Version of the guideline and of the filters.** A better guideline makes old labels wrong.',
        '**Permission**: contract, licence, consent, and until when.',
        '**Known gaps**: languages, products and cases that do not occur. Whoever uses the model next should not have to find them.',
        '**Fingerprint of the test set**, so that everybody can prove that training never saw it.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the labs here simplify',
      text: 'The two benches of this set train a real model in your browser, but a tiny one: a single matrix that counts phrases. The need for a high enough rank, forgetting, shortcuts and wrong labels show in it as they do in large models. The percentages belong to these invented tickets and to nothing else.',
    },
  ],
  check: [
    {
      question: 'Two people label 200 transactions as normal or fraud. They agree on 85%. Both chose “normal” for about 90% of them. What follows?',
      options: [
        'The labels are good, because 85% is far above the 50% of a coin toss',
        'Chance alone would give about 82%, so the guideline needs work',
        'A third person has to decide the remaining 15%, then all is well',
        'Fraud is too rare to be learned, so it should be left out',
      ],
      answer: 1,
      explanation: 'Two people who say “normal” nine times out of ten agree by luck in 0.9² + 0.1² = 82% of the cases. Kappa is only about 0.17. A third opinion settles single cases, but the unclear rule stays.',
    },
    {
      question: 'A classifier reaches 97% in validation and 61% in production. Its strongest sign for “invoice” is the text `[CAT 4]`. What happened?',
      options: [
        'The model is too small and has memorised single examples',
        'The learning rate was too high for the invoice category',
        'Invoices are more difficult in production than in the past',
        'The old system wrote its category into the text, and live tickets do not contain it',
      ],
      answer: 3,
      explanation: 'The code gives the answer away, in training and in validation alike, so both scores look excellent. Where it is missing, the model has never had to learn the content. Removing the code from the text repairs the data without losing a ticket.',
    },
    {
      question: 'Why does a student learn more from the probabilities of its teacher than from the teacher’s top answer?',
      options: [
        'They also say which other answers are nearly right and which are out of the question',
        'They are always correct, while a single answer can be wrong',
        'They need less memory than a label during the training',
        'They make the learning rate unnecessary',
      ],
      answer: 0,
      explanation: 'The distribution carries the relations between the categories with every example. It is as right or wrong as the teacher itself, and it takes more memory than a label, not less.',
    },
    {
      question: 'You have 12 real tickets about a rare but dangerous fault, and 3,000 about everything else. Which step helps most?',
      options: [
        'Copying the 12 tickets until there are 1,000 of them',
        'Leaving them out, so that the data set stays balanced',
        'Collecting or writing different tickets about the fault, and having them checked',
        'Lowering the temperature when the model answers',
      ],
      answer: 2,
      explanation: 'Copies raise the weight of twelve sentences, and the model still knows only those. What is missing is variety: other words, other products, other people. Written examples are fine if somebody checks them and the test set stays real.',
    },
    {
      question: 'One base model serves 20 customers, each with an adapter of 80 MB. The base is replaced by a newer version of the same size. All adapters load without an error. What is to be expected?',
      options: [
        'Everything works better, because the new base is stronger',
        'Worse answers without any error message, because each adapter corrects the numbers of the old base',
        'The server refuses to start as soon as the first request arrives',
        'Nothing changes, because adapters are independent of the base',
      ],
      answer: 1,
      explanation: 'The shapes fit, so nothing fails. But an adapter is a difference to particular weights. Store the exact version of the base with every adapter, compare it when loading, and train the adapters again for the new version.',
    },
  ],
};
