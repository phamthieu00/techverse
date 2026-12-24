import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Impressions are not evidence' },
    {
      type: 'p',
      text: 'You change a prompt, try five questions in a chat window, and it feels better. That tells you the new version **can** work, not how often it does. You picked the questions, you knew which answer was new, and you remember the striking ones. An **evaluation** (eval) replaces the feeling with a measurement that somebody else could repeat: fixed inputs, a grader, a number with its uncertainty, and a rule that turns the number into a decision.',
    },
    {
      type: 'p',
      text: 'Write the rule down **before** you make the change. For example: “v13 ships if its pass rate on the held-out support set is higher than v12’s with p < 0.05, no slice is significantly worse, and an answer costs less than $0.01.” If you write the criterion after you have seen the results, you will find one that the new version happens to meet.',
    },
    {
      type: 'stack',
      title: 'From a question to a decision',
      layers: [
        { label: 'Criterion', detail: 'what “better” means, written before the change', tone: 'primary' },
        { label: 'Dataset', detail: 'representative, held-out questions, divided into slices', tone: 'accent' },
        { label: 'Grader', detail: 'code, a validated model judge, or people', tone: 'accent' },
        { label: 'Statistics', detail: 'an interval, and a paired comparison with the version in production', tone: 'muted' },
        { label: 'Gate', detail: 'ship or hold, decided in CI by the rule', tone: 'good' },
        { label: 'Production', detail: 'a random sample reviewed every week, and failures fed back into the dataset', tone: 'primary' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Golden dataset', definition: 'Inputs with a trusted expected result: a reference answer, the documents that should be found, or the facts an answer must contain. Versioned and reviewed like code.' },
        { term: 'Slice', definition: 'A part of the dataset that you report separately, such as billing questions or questions in Vietnamese.' },
        { term: 'Held-out set', definition: 'Examples nobody looks at while tuning. They answer the question “does it work on something new?”.' },
        { term: 'Grader', definition: 'Whatever turns an output into a verdict. A model used this way is often called an LLM judge.' },
        { term: 'Regression suite', definition: 'Cases that used to fail and were fixed. Every release must still pass them.' },
      ],
    },
    { type: 'heading', text: 'The golden dataset' },
    {
      type: 'list',
      items: [
        '**Sample at random from production logs** (with personal data removed). Questions that the team invents are easier and cleaner than what users type, so the score comes out too high.',
        '**Name your slices and count them.** If 3% of traffic is in Vietnamese, 500 random questions contain about 15 of them, too few to notice even a serious regression. Add extra examples for small slices, and keep them out of the headline average, or weight them by their share of traffic.',
        '**Keep edge cases in their own suite**: empty input, attacks, questions the documents cannot answer. They matter, but mixing them into the average makes it describe nothing in particular.',
        '**Hold a set back.** Tune on one set and decide on another.',
        '**Keep it current.** Every failure found in production becomes a test case. Retire examples whose correct answer has changed, and draw a new sample as the traffic changes.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Leakage: when the test has seen the answers',
      text: 'If a few-shot example is also a test question, the model only has to copy. Near duplicates leak too, and so does patience: after thirty rounds of “change the prompt, look at the test score”, you have tuned on the test set without copying anything. Remove duplicates between the two sets, look at the held-out score rarely, and replace the set when it is worn out.',
    },
    { type: 'heading', text: 'Choosing a grader' },
    {
      type: 'table',
      head: ['Grader', 'Good for', 'Blind spot', 'Per 1,000 answers*'],
      rows: [
        ['Code', 'valid JSON and schema, exact labels, numbers, a cited source that exists, latency, cost', 'free text: a correct answer in other words fails', 'about $0'],
        ['Model judge', 'free text against a rubric or a reference answer', 'its own biases; must be validated first', '$12'],
        ['People', 'the ground truth, and new kinds of failure', 'slow, tiring, and they disagree as well', '$1,500'],
      ],
    },
    {
      type: 'p',
      text: 'Use the cheapest grader that can see the failure. Check with code everything that code can check, use a judge for what is left, and spend people’s time on the labels that keep the judge honest. (*Prices are the ones this building’s lab assumes: $0.012 per judge call, and three minutes of a person’s time at $30 an hour.)',
    },
    { type: 'heading', text: 'Retrieval metrics, by hand' },
    {
      type: 'p',
      text: 'In a RAG system, evaluate retrieval separately from the final answer; otherwise you cannot tell which part failed. A person labels which chunks are relevant to each question, sometimes with grades. (Recall against brute force, from the Embedding Observatory, is a different thing: it asks whether an index finds the same neighbours as exact search, not whether they are useful.)',
    },
    {
      type: 'code',
      title: 'One ranking, four numbers (k = 3)',
      code: `question   How long should I wait after a 429?
relevant   rate-limits.md#4 (grade 3), rate-limits.md#3 (grade 1)

rank  chunk              grade  discount = 1/log2(rank+1)
1     webhooks.md#2      0      1.000
2     rate-limits.md#4   3      0.631
3     rate-limits.md#3   1      0.500

precision@3      2 relevant / 3 returned           = 0.67
recall@3         2 found / 2 relevant              = 1.00
reciprocal rank  first relevant at rank 2: 1/2     = 0.50
DCG@3            0×1.000 + 3×0.631 + 1×0.500       = 2.393
ideal DCG@3      3×1.000 + 1×0.631                 = 3.631
nDCG@3           2.393 / 3.631                     = 0.66`,
    },
    {
      type: 'table',
      head: ['Metric', 'The question it answers', 'What it ignores'],
      rows: [
        ['precision@k', 'How much of what I returned is useful?', 'order, and what was missed'],
        ['recall@k', 'How much of what is useful did I return?', 'order, and the noise around it'],
        ['MRR', 'How far down is the first useful result, on average?', 'everything after the first hit'],
        ['nDCG@k', 'How close is the order to the best possible one?', 'everything below rank k; it is also the hardest to explain'],
      ],
    },
    {
      type: 'p',
      text: 'When a model reads all k chunks, recall@k is usually the one to watch: what is not retrieved cannot be used. When a person scans a list, order matters, so report MRR or nDCG too. Two warnings. The code above uses linear gains, like scikit-learn’s `ndcg_score`; other tools use 2^grade − 1, and their numbers are not comparable. And recall is undefined for a question that has no relevant document, so test those separately: the right result there is an empty one.',
    },
    { type: 'heading', text: 'When a model is the grader' },
    {
      type: 'list',
      items: [
        'Give the judge a **reference answer and a rubric**: one yes/no question per criterion, such as “Does the answer state the 60-per-minute limit?”. A score from 1 to 10 for “quality” means something different every time.',
        'Ask for a short reason before the verdict, and return both as structured output, so that you can read why it failed something.',
        'Pin the exact judge model and version the judge prompt. When either changes, old and new scores are not comparable.',
      ],
    },
    {
      type: 'table',
      head: ['Bias', 'What happens', 'What to do'],
      rows: [
        ['Position', 'in a pairwise comparison, one position wins more often', 'judge both orders; a win needs both verdicts'],
        ['Length', 'longer answers look better', 'say in the rubric that length is not a criterion; compare error rates by length'],
        ['Self-preference', 'a model can favour text from itself or its family', 'use a judge from another family, or check it against people'],
      ],
    },
    {
      type: 'p',
      text: 'Then **grade the grader**. Take 100 to 200 real outputs, have people label them without seeing the judge’s verdict, and compare. Raw agreement misleads when most answers pass: a judge that always says “pass” agrees with people whenever the answer is good. **Cohen’s kappa** corrects for that: κ = (observed − expected) / (1 − expected), where “expected” is the agreement of two graders who guess at random with the same pass rates. 1 is perfect, 0 is no better than chance.',
    },
    {
      type: 'code',
      title: 'Kappa for the vague judge in this building’s visualization',
      code: `               judge pass  judge fail
people pass        157          10       167 of 200 = 0.835
people fail         21          12
               178 of 200 = 0.890

observed   (157 + 12) / 200                    = 0.845
expected   0.835×0.890 + 0.165×0.110           = 0.761
kappa      (0.845 - 0.761) / (1 - 0.761)       = 0.35

"always pass": observed 0.835, expected 0.835, kappa 0.00`,
    },
    {
      type: 'p',
      text: 'Measure the kappa between two people as well: it is the ceiling. If they cannot agree, rewrite the criterion before you blame the judge.',
    },
    { type: 'heading', text: 'Noise: is 85% better than 82%?' },
    {
      type: 'p',
      text: 'On 100 examples, 82% has a 95% confidence interval of roughly 73% to 88%, and 85% of 77% to 91%. The **Wilson interval** used here behaves well for small samples and for rates near 0 or 1, where the textbook p ± 1.96·SE does not. Both versions answered the same questions, so do better than comparing two totals: look only at the examples where they **disagree**. That is **McNemar’s test**.',
    },
    {
      type: 'code',
      title: 'The same numbers in Python (statsmodels)',
      code: `from statsmodels.stats.proportion import proportion_confint
from statsmodels.stats.contingency_tables import mcnemar

# the default method is "normal", so ask for Wilson
proportion_confint(82, 100, method="wilson")   # 0.733, 0.883
proportion_confint(85, 100, method="wilson")   # 0.767, 0.907

#         v13 pass  v13 fail
table = [[79,       3],         # v12 pass
         [ 6,      12]]         # v12 fail
mcnemar(table, exact=True).pvalue              # 0.508

# by hand: 9 disagreements, split 6 to 3, against a fair coin
# 2 × (1 + 9 + 36 + 84) / 2^9 = 260 / 512 = 0.508`,
    },
    {
      type: 'list',
      items: [
        'A gap of 3 on 100 examples can never be convincing: even 3 fixed and 0 broken gives p = 0.25. Below 6 one-sided changes, the test cannot reach 0.05.',
        'To detect a true rise from 82% to 85% (5% significance, 80% power) you need about 2,400 examples per version if each gets its own questions. If both answer the same questions and disagree on 7% of them, about 600 are enough.',
        'Halving the width of an interval takes four times as many examples.',
        'Look often and you will find something. At the 5% level, up to one in twenty comparisons between equal versions looks “significant”, so decide in advance what you will test, and confirm a surprise on fresh examples.',
        'Not significant does not mean equal. It means that this eval cannot tell.',
        'If outputs vary from run to run, repeat each example and average **per example**. Ten runs of 100 questions are still 100 questions, not 1,000.',
      ],
    },
    { type: 'heading', text: 'A better average can hide a regression' },
    {
      type: 'table',
      head: ['Slice', 'Traffic', 'v12', 'compact', 'Change'],
      rows: [
        ['how-to', '55%', '88%', '95%', '+7'],
        ['errors', '28%', '80%', '91%', '+11'],
        ['billing', '14%', '80%', '80%', '0'],
        ['Vietnamese', '3%', '80%', '50%', '−30'],
        ['overall', '100%', '84.4%', '90.4%', '+6'],
      ],
    },
    {
      type: 'p',
      text: 'This is the `compact` candidate from the lab. The average improves by six points although half of the Vietnamese answers are now wrong: a slice with 3% of the traffic that loses 30 points costs the average less than one. Report every slice next to the headline, and give each slice enough examples for its own test. More slices also mean more chances of a false alarm, so rerun a slice that looks bad on fresh examples before you block a release for good.',
    },
    { type: 'heading', text: 'Gate the release, then keep watching' },
    {
      type: 'list',
      items: [
        'In CI, run a small, fast suite on every pull request that touches prompts, models, retrieval or tools, and the full held-out suite before a release.',
        'Compare the candidate with the version in production on the same examples, and with a fixed reference version as well, so that a series of small losses cannot add up unnoticed.',
        'Test the gate itself: compare a version with **itself**. If the gate reports an improvement, it is measuring something else.',
        'Store the dataset version, prompt version, model id, judge version and every verdict with the result, so that you can explain a score three months later.',
      ],
    },
    {
      type: 'p',
      text: 'An offline eval only knows yesterday’s questions. In production, have people or a validated judge grade a **random sample** of conversations every week, and watch the mix of topics: a new product or a new market brings questions that your dataset does not contain. This is **drift**, and the answer is a new sample. Treat thumbs-up and thumbs-down as a source of examples, not as a metric. Few users rate anything, and unhappy ones rate far more often: in this building’s simulation, v30 gets 43% thumbs up while people reviewing random conversations pass 86%.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'About the models in this building',
      text: 'No real model is called. Assistants and graders are **simulated with fixed probabilities and seeds**, so the true quality of every version is known and the evals can be marked right or wrong. The metrics, intervals, p-values and kappas are computed with the real formulas. Real graders make errors that depend on the topic and on each other, which is harder to deal with than the independent errors here.',
    },
  ],
  check: [
    {
      question: 'v13 passes 85 of 100 examples and v12 passes 82 of the same 100. What can you conclude?',
      options: [
        'v13 is 3 points better, so ship it',
        'Very little: even in the best case (3 fixed, 0 broken) p = 0.25',
        'The versions are equally good',
        'The dataset is broken, because the scores should differ more',
      ],
      answer: 1,
      explanation: 'Only the examples on which the versions disagree carry information, and a net difference of 3 cannot be significant. That does not prove they are equal; this eval is too small to tell. Use more examples, on both versions.',
    },
    {
      question: '84% of answers are good. A judge agrees with people on 85% of them, with κ = 0.35. How should you read that?',
      options: [
        '85% agreement is enough to use the judge',
        'Kappa must be a calculation error, because it should be close to the agreement',
        'A judge that always says “pass” would agree on 84%, so this one adds little; improve the rubric and measure again',
        'People should be replaced, since they disagree with the judge',
      ],
      answer: 2,
      explanation: 'With such a high pass rate, chance alone produces high agreement. Kappa removes it and shows that the judge catches few of the bad answers, which are exactly the ones it is there to find.',
    },
    {
      question: 'Your assistant puts the top 5 chunks into the prompt. Answers are often wrong because a needed chunk is missing. Which metric tracks this problem most directly?',
      options: ['precision@5', 'recall@5', 'MRR', 'The thumbs-up rate'],
      answer: 1,
      explanation: 'recall@5 measures the share of relevant chunks that were retrieved. Precision measures noise, MRR only looks at the first hit, and thumbs mix retrieval with everything else the user felt.',
    },
    {
      question: 'A candidate raises the overall pass rate from 84% to 90%, p < 0.001. What do you check before shipping?',
      options: [
        'Nothing: the result is significant',
        'Whether the p-value stays below 0.001 with a different test',
        'The results per slice, with enough examples in the small ones',
        'Whether the users who gave a thumbs-up like it',
      ],
      answer: 2,
      explanation: 'A significant average can hide a slice that got much worse. 3% of the traffic can collapse while the average rises, and a random sample contains too few of those examples to show it unless you add more.',
    },
    {
      question: 'A pairwise judge says that v30 beats v30 in 73% of the pairs. What does this tell you?',
      options: [
        'v30 is an unusually good version',
        'The eval needs more examples',
        'The judge needs a temperature of 0',
        'Something other than quality decides the verdict, such as the position of the answer',
      ],
      answer: 3,
      explanation: 'Against itself, a version should win about half of the decided pairs. A stable 73% is bias, not noise: more examples or a temperature of 0 only make the wrong number more precise. Judge both orders and count disagreements as ties.',
    },
  ],
};
