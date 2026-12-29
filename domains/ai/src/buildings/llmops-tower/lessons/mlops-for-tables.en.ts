import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The model is the small part' },
    {
      type: 'p',
      text: 'Most models in companies are not language models. They work on tables: will this customer leave, is this order a fraud, how many loaves will be sold tomorrow. Training one takes minutes. Keeping it right for years takes everything around it: the data that arrives, the features computed from it, the versions, the checks, the way back. This work is called **MLOps**. It differs from the operation of ordinary software in one point above all: a model can become wrong although nobody has changed a line of code, because the world it describes has changed.',
    },
    {
      type: 'stack',
      title: 'The life of a model, from bottom to top',
      layers: [
        { label: 'Raw data', detail: 'orders, clicks, sensors, with the time at which each fact was known', tone: 'muted' },
        { label: 'Features', detail: 'numbers per case, computed the same way for training and for use', tone: 'primary' },
        { label: 'Training and test', detail: 'a fixed snapshot, a fixed version of the code, a test on later weeks', tone: 'primary' },
        { label: 'Registry', detail: 'every trained model with its origin, its results and its state', tone: 'accent' },
        { label: 'Service', detail: 'every night for all, or at the moment of the request', tone: 'accent' },
        { label: 'Watching', detail: 'inputs at once, results when they are known; back to the features', tone: 'warn' },
      ],
    },
    { type: 'heading', text: 'The same feature, computed twice' },
    {
      type: 'p',
      text: 'The most common fault of a new model is **training/serving skew**: a feature has a different value in service than it had in training. It arises because the two are often computed by different programs, a query over the warehouse for training and a few lines in the service for use. They round differently, treat missing values differently, or look at a different moment. The model then does well in every test and poorly from the first day on.',
    },
    {
      type: 'code',
      title: '“Orders in the last 30 days”, for an order of 10 March, 14:00',
      code: `training query, run in June
  WHERE order_day BETWEEN '2026-02-08' AND '2026-03-10'      -> 3
  it counts the order itself and one from 19:00 the same evening

in service, on 10 March at 14:00
  all orders that existed at that moment                     -> 1

correct for training
  WHERE order_time <  '2026-03-10 14:00'
    AND order_time >= '2026-02-08 14:00'                     -> 1`,
    },
    {
      type: 'p',
      text: 'The first query also contains the worse of two faults: it looks into the future. A feature for training must be computed **as of the moment of the decision**, with nothing that became known later. Three habits prevent most of this. Use one piece of code for both sides, or a **feature store**, a service that keeps the values for training and for use from the same definition. Or write down the features that the service really used, and train on this record. And compare the two sides regularly: take a hundred cases from the service, compute their features with the training code, and count the differences. The expected number is zero.',
    },
    { type: 'heading', text: 'Every model has a birth certificate' },
    {
      type: 'p',
      text: 'A **model registry** is a list of all trained models with everything needed to build each one again or to understand it later. Its most important use is unspectacular: when something goes wrong, it says which model is in service, since when, and which one was there before, and it makes the way back a matter of a minute. That works only if the old model still accepts the features of today, so version features and model together.',
    },
    {
      type: 'code',
      title: 'An entry in the registry',
      code: `model:      order-fraud 14
state:      in service since 2026-11-03, before: 13
code:       commit 8c1f2ab, libraries pinned in requirements.lock
data:       orders 2026-06-29 to 2026-09-20, snapshot s-0931, 48,000 rows
features:   order-features v7 (amount, account_age, distance, new_device)
seed:       20261103
test:       weeks 2026-09-21 to 2026-10-11: 51% of frauds caught at 210 reviews a week
compared:   version 13 on the same weeks: 47%
approved:   risk team, 2026-11-02`,
    },
    {
      type: 'table',
      head: ['', 'Batch: all cases every night', 'Online: at the moment of the request'],
      rows: [
        ['Fits', 'customers likely to leave, demand for tomorrow', 'fraud at the checkout, ranking of a search'],
        ['Features', 'from the warehouse, complete', 'partly from the request itself, within milliseconds'],
        ['When it fails', 'yesterday’s results are still there', 'a rule for the case without a model is needed'],
        ['Typical fault', 'the job ran on half the data and nobody noticed', 'skew, and a missing feature quietly replaced by 0'],
      ],
    },
    { type: 'heading', text: 'Drift, and what a number says about it' },
    {
      type: 'p',
      text: 'Under the word **drift** very different things are thrown together. The inputs may shift: more young customers, larger orders during a sale. Often the model copes, since it knows such cases. The relation between input and result may change, which is called **concept drift**: the same order that was harmless in spring is a fraud in autumn. Then the model is wrong. And quite often nothing in the world has changed at all; an upstream system has stopped filling a field. The Evaluation Range showed the counterpart for language models. For tables there is a widely used measure of the shift of an input, the **population stability index**, PSI.',
    },
    {
      type: 'code',
      title: 'PSI by hand: five bins with a fifth of the training data in each',
      code: `PSI = Σ (now − then) × ln(now / then)

account age        then    now     now − then   ln(now/then)   product
up to 90 days      0.20    0.15     −0.05         −0.2877       0.0144
to 220             0.20    0.18     −0.02         −0.1054       0.0021
to 400             0.20    0.20      0.00          0.0000       0.0000
to 800             0.20    0.22     +0.02         +0.0953       0.0019
over 800           0.20    0.25     +0.05         +0.2231       0.0112
                                                         PSI  = 0.0296

the same field when 40% of the orders arrive with the value 0
up to 90 days      0.20    0.52     +0.32         +0.9555       0.3058
each of the others 0.20    0.12     −0.08         −0.5108       0.0409 (four times)
                                                         PSI  = 0.4692`,
    },
    {
      type: 'p',
      text: 'Every product is positive or zero, whichever way a bin moves, so shifts cannot cancel out. By a common rule of thumb, values under 0.10 count as calm and values over 0.25 as a clear shift. This rule comes from practice, not from a theory. The value depends on the number of bins and on the amount of data: with ten bins and 200 cases on each side, chance alone produces about 9 × (1/200 + 1/200) = 0.09; with 4,000 cases on each side it is 0.005. Find your own threshold by computing the PSI for quiet weeks of the past.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'PSI looks at the inputs, not at the truth',
      text: 'A high value can be harmless, and with concept drift it can stay low while the model gets worse every week. Whether a model is still right is known only from the results, and these arrive late: a fraud after weeks, a customer who leaves after months. Watch the inputs because they are fast, and the results because they are true. Where results take very long, have people judge a small sample every week.',
    },
    { type: 'heading', text: 'When to train again' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Repair before you train.** If an upstream field is broken, a new model learns the fault. Look first for a cause in the pipeline: a sudden jump, a single value, only one source.',
        '**By calendar** where the world changes steadily and training is cheap: once a month, with the same test as ever. Simple, and it hides slow changes for you.',
        '**By result** where results arrive in reasonable time: when the measure that counts has fallen by an amount fixed in advance.',
        '**With the right weeks.** After a change of the world, old weeks teach the old world. The newest weeks have incomplete results: frauds that nobody has reported yet look like honest orders.',
        '**Not automatically into service.** The new model must beat the one in service on the same later weeks, then run beside it or for a small share of the cases, as the Evaluation Range describes. Keep the old one ready.',
      ],
    },
    { type: 'heading', text: 'What others need to know' },
    {
      type: 'p',
      text: 'A **model card** is a page that describes a model for people who did not build it. The form was proposed in 2019, and it has become usual for published models. For your own models one page is enough, as long as it answers the questions of those who depend on it.',
    },
    {
      type: 'table',
      head: ['Question', 'A useful answer'],
      rows: [
        ['What is it for, and what not?', 'Chooses orders for a review by a person. Not for refusing customers automatically.'],
        ['What was it trained on?', 'Twelve weeks of orders from two countries, without the business customers.'],
        ['How good is it, and for whom?', '51% of frauds at 210 reviews; for orders from the app 48%, from the web shop 55%.'],
        ['When does it fail?', 'Accounts younger than one day, orders above $5,000, the weeks of a sale.'],
        ['Who looks after it?', 'A team with a name, an address for problems, and the date of the next check.'],
      ],
    },
  ],
  check: [
    {
      question: 'A feature has two bins, each with 50% in training. This week it is 60% and 40%. What is the PSI, with ln 1.2 = 0.182 and ln 0.8 = −0.223?',
      options: ['−0.004', '0.041', '0.200', '0.405'],
      answer: 1,
      explanation: '0.10 × 0.182 + (−0.10) × (−0.223) = 0.0182 + 0.0223 = 0.041. Both products are positive. Whoever gets −0.004 has lost the sign of the second difference.',
    },
    {
      question: 'All PSI values have been under 0.02 for months, yet the model catches only 35% of the frauds instead of 50%. What is the most likely explanation?',
      options: [
        'The PSI was computed with too many bins, so the shift remained hidden',
        'The model has become slower and does not reach all orders any more',
        'The way fraud is committed has changed, while the orders look the same overall',
        'The PSI is too low, because values below 0.05 point to a broken pipeline',
      ],
      answer: 2,
      explanation: 'That is concept drift: the relation between inputs and result has changed, not the distribution of the inputs. PSI cannot see it. Only the results can, and that is why both have to be watched.',
    },
    {
      question: 'On the day after a release of the app, the PSI of one single feature jumps from 0.003 to 0.6. What comes first?',
      options: [
        'Look at the values by source and check whether the field still arrives',
        'Train a new model on the data since the release',
        'Raise the threshold, since releases always cause shifts',
        'Wait until the results of this week are known',
      ],
      answer: 0,
      explanation: 'One feature, one day, one release: this points to the pipeline. The check takes minutes. A new model would learn the broken field, and waiting costs weeks in which the model works with wrong values.',
    },
    {
      question: 'A model was excellent in the test and has been clearly worse in service from the first day. Inputs and customers are the same as in the test period. What do you examine?',
      options: [
        'Whether the model has drifted since it was put into service',
        'Whether the learning rate was too high',
        'Whether the servers have enough memory',
        'Whether the service computes the features exactly as the training code does, and whether training saw the future',
      ],
      answer: 3,
      explanation: 'A difference from the first day is not drift, which needs time. It comes from skew or from a feature that contained later knowledge in training. Recomputing a hundred cases with both programs shows it quickly.',
    },
    {
      question: 'Fraud reports take up to three weeks. Why is it a mistake to train on data up to yesterday?',
      options: [
        'Because the latest orders have not been written to the warehouse yet',
        'Because the unreported frauds of the last weeks count as honest orders, so the model learns that such orders are fine',
        'Because more data always makes a logistic regression worse',
        'Because the features of the last weeks are always broken',
      ],
      answer: 1,
      explanation: 'The latest weeks look cleaner than they are, and it is precisely the new kind of fraud that is missing from the labels. Leave out the weeks whose results are not complete, or give the labels the time they need.',
    },
    {
      question: 'With ten bins and 200 cases on each side you measure a PSI of 0.09. What follows?',
      options: [
        'There is hardly any evidence of a shift, because chance alone produces about this value at this size',
        'The feature has shifted slightly and should be removed from the model',
        'The model has to be trained again, because 0.09 is close to 0.10',
        'The number of bins should be raised so that the value becomes more exact',
      ],
      answer: 0,
      explanation: 'Expected without any change is about 9 × (1/200 + 1/200) = 0.09. More bins would raise this value still further. Collect more cases before you compare, for example a week instead of an hour.',
    },
  ],
};
