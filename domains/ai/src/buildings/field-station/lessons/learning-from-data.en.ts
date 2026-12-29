import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A rule you write and a rule that is learned' },
    {
      type: 'p',
      text: 'In ordinary programming a person writes the rule and the computer applies it to data. **Machine learning** turns this around: you supply examples with known answers, and a program searches for a rule that reproduces them. The result is called a **model**. It is worth the trouble when the rule exists but nobody can write it down, such as which combination of fee, usage and tenure comes before a cancellation. It cannot find a rule that is not in the data.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Row, or example', definition: 'One case to learn from: a customer, a pump on one morning, a parcel. Decide early what one row is, because everything else follows from it.' },
        { term: 'Feature', definition: 'A column the model may use: monthly fee, logins in the last 30 days. Its value must be known at the moment of the prediction.' },
        { term: 'Label, or target', definition: 'The column to predict: left within 30 days, yes or no; minutes until delivery.' },
        { term: 'Training', definition: 'The search for the rule, on rows whose label is known. Using the finished rule on new rows is called prediction, or inference.' },
      ],
    },
    {
      type: 'table',
      head: ['Kind of learning', 'What it needs', 'Example', 'What comes out'],
      rows: [
        ['**Supervised**, regression', 'rows with a number as label', 'how long will this delivery take?', 'a number'],
        ['**Supervised**, classification', 'rows with a class as label', 'will this customer leave within 30 days?', 'a score per class, turned into a decision later'],
        ['**Unsupervised**, clustering', 'rows without labels', 'which customers resemble each other?', 'groups, whose meaning a person has to supply'],
      ],
    },
    { type: 'heading', text: 'Start with something simple to beat' },
    {
      type: 'p',
      text: 'A score means nothing until you know what no effort would achieve. In the customer table of this building about 22% leave within 30 days. The sentence “nobody leaves” is therefore right for 78% of the rows, without looking at a single feature. A model with 79% **accuracy** (the share of right answers) has learned almost nothing. For regression the matching **baseline** is to predict the median or the mean of the training labels for everybody. A second baseline is the rule people use today. Write both down before you train anything.',
    },
    {
      type: 'table',
      head: ['A rule or an SQL query is better when', 'A model is worth trying when'],
      rows: [
        ['the answer follows from a definition: contracts that end this month and are not renewed', 'the answer depends on many weak signs that only count together'],
        ['every single decision has to be explained and must never vary', 'being right more often on average is worth more than a short explanation'],
        ['there are few labelled cases, or the labels are really opinions', 'there are thousands of cases, and the outcome was observed later'],
        ['nobody will watch the result after launch', 'somebody owns it, measures it and can switch it off'],
      ],
    },
    { type: 'heading', text: 'Three sets of rows with three jobs' },
    {
      type: 'p',
      text: 'A model can score perfectly on the rows it was trained on by remembering them. What counts is **generalisation**: how well it does on rows it has never seen. So rows are divided before anything else happens, and each part has one job.',
    },
    {
      type: 'stack',
      title: 'A common division of 2,000 rows',
      layers: [
        { label: 'Training set: 1,280 rows', detail: 'the model learns its rule here; its score on these rows says how well it can remember', tone: 'primary' },
        { label: 'Validation set: 320 rows', detail: 'compares models, settings and features; you may look as often as you like', tone: 'accent' },
        { label: 'Test set: 400 rows', detail: 'opened once, for the final figure; every look that changes a decision turns it into a second validation set', tone: 'warn' },
      ],
    },
    {
      type: 'p',
      text: 'The last line has a simple reason. If you try twenty settings and keep the one with the best score, part of that score is luck: each measurement is off by a little, and you picked the one that was off in your favour. The more often a set takes part in a choice, the more its score flatters you. The test set stays honest only as long as nothing was chosen with its help.',
    },
    { type: 'heading', text: 'Underfitting, overfitting, and where the error comes from' },
    {
      type: 'p',
      text: 'A model that is too simple misses the pattern: that is **underfitting**, and both scores are poor. A model that is too flexible also learns the accidents of its training rows: that is **overfitting**, and the two scores part ways. The expected error of a prediction can be split into three parts. **Bias** is how far the model is off on average, over many training sets. **Variance** is how much its answer changes from one training set to the next. The rest is **noise**: customers with identical columns who still act differently. No model removes the noise.',
    },
    {
      type: 'table',
      head: ['Model', 'Bias²', 'Variance', 'Sum'],
      rows: [
        ['tree of depth 1', '0.047', '0.005', '0.052'],
        ['tree of depth 4', '0.011', '0.021', '**0.032**'],
        ['tree of depth 7', '0.004', '0.053', '0.057'],
        ['tree grown to the end', '0.003', '0.126', '0.129'],
        ['forest of 60 such trees', '0.006', '0.011', '**0.017**'],
      ],
    },
    {
      type: 'p',
      text: 'These numbers were measured here, not drawn. The rule behind the invented customers is known, so 200 training tables of 1,280 customers were drawn from it (60 for the forest), a model was trained on each, and all of them scored the same 500 people. A deeper tree gets closer to the truth on average, but any single tree is pulled around by its rows. Averaging many trees keeps the low bias and removes most of the variance, which is the whole idea of a random forest. On top of each sum comes noise of 0.112 that nobody can remove.',
    },
    { type: 'heading', text: 'Cross-validation: let every row judge once' },
    {
      type: 'p',
      text: 'A small validation set is a shaky judge. With 320 rows, of which 70 left, the score of one model has a standard error of about 0.04, which is more than the difference between many models. **k-fold cross-validation** cuts the rows into k parts, trains k times on all parts but one, scores the part left out, and averages. It costs k trainings, and 5 or 10 folds are usual.',
    },
    {
      type: 'table',
      head: ['Tree depth (ROC-AUC)', 'One validation set of 320 rows', 'Mean of five folds'],
      rows: [
        ['4', '0.664', '0.701'],
        ['5', '0.712', '**0.731**'],
        ['6', '0.697', '0.725'],
        ['7', '**0.761**', '0.718'],
        ['8', '0.729', '0.699'],
        ['10', '0.669', '0.675'],
      ],
    },
    {
      type: 'list',
      items: [
        'The folds have to imitate the future. If several rows belong to one customer or one machine, keep them in the same fold (**group** split). If you predict tomorrow from today, train on the past and validate on what came later (**time** split).',
        'With a rare label, keep its share equal in every fold (**stratified** split).',
        'Cross-validation replaces the validation set, not the test set. The best mean out of many settings is still a chosen number.',
        'When the setting is fixed, train once more on all rows and throw the fold models away.',
      ],
    },
    { type: 'heading', text: 'Data leakage: when the answer is already in the table' },
    {
      type: 'p',
      text: '**Leakage** means that training or validation used something that will not be available when the model has to predict. It is the most common reason for a brilliant report and a useless model, because nothing fails: the code runs and the score rises. The test for every column is one question about time.',
    },
    {
      type: 'code',
      title: 'Will this borrower miss a payment in the next 90 days?',
      code: `prediction is made on     1 June

known on 1 June           income, debts, payments up to 31 May      may be used
written after 1 June      reminder calls, late fees, a new address  leaks
label                     missed a payment between 1 June and 29 August

In the old table all these columns stand side by side.
The table does not say when each value was written.`,
    },
    {
      type: 'table',
      head: ['Form of leakage', 'How it happens', 'How to notice or prevent it'],
      rows: [
        ['A column from the future', 'a value is filled in because of the outcome', 'one column carries almost all of the score; ask when it is written'],
        ['The same thing on both sides', 'rows of one customer or duplicates in training and validation', 'count identities that appear in both parts; split by group'],
        ['Preparation before the split', 'scaling, filling gaps or choosing columns with the help of all rows', 'put every step that learns from data into the pipeline, inside each fold'],
        ['Time travel', 'random rows from a period, so training holds days after the validation day', 'split by time; leave a gap as long as the label looks ahead'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Preparation alone can invent a result',
      text: 'We drew 100 rows with 2,000 columns of pure noise and a label that has nothing to do with them. Picking the 20 columns that correlate best with the label over all rows, and then cross-validating a simple classifier on them, gave 84 to 88% accuracy in five repetitions. With the picking done again inside each fold, the same procedure gave 48 to 53%, which is the truth: there is nothing to find.',
    },
    { type: 'heading', text: 'The order of work' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Write down the decision that depends on the prediction, who takes it, and when. This fixes what a row is and which columns may exist.',
        'Put the test set aside, split the way the future will differ from the past.',
        'Compute the baseline and the score of the current rule.',
        'Train one simple model, look at training and validation side by side, and read some of its mistakes.',
        'Add features or flexibility one step at a time, and keep only what helps in cross-validation.',
        'Open the test set once. After launch keep measuring, because customers and machines change and the rule ages.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where to go from here',
      text: 'The next lesson covers what the scores mean and how to turn them into decisions. The Neuron Workshop shows the same gap between training and validation in the loss curves of a network, and the Evaluation Range asks the same questions of systems built around a language model.',
    },
  ],
  check: [
    {
      question: 'Of your customers, 8% cancel each month. A colleague reports a model with 92% accuracy. What do you conclude?',
      options: [
        'The model is good, since it is right for more than nine customers out of ten',
        'Nothing yet, since saying “nobody cancels” reaches the same figure',
        'The model overfits, since accuracy above 90% is not realistic',
        'The test set must be too small for such a high figure',
      ],
      answer: 1,
      explanation: 'The baseline without any feature is right for the 92% who stay. The model may be better or worse than that at finding the 8%, and accuracy alone does not show it.',
    },
    {
      question: 'A tree scores 0.99 on the training rows and 0.68 on validation. Which change is the most likely to help?',
      options: [
        'Let the tree grow deeper so that it can capture more detail',
        'Train longer on the same rows until the two scores meet',
        'Move the validation rows into training and report the training score',
        'Limit the depth or average many trees, and compare in cross-validation',
      ],
      answer: 3,
      explanation: 'A large gap is the sign of variance. A limit on the flexibility or an average over many models lowers it. More depth widens the gap, and a training score cannot show whether anything improved.',
    },
    {
      question: 'You predict every morning whether a machine will fail within 7 days. The table holds 200 machines with one row per day. Which validation set answers “how well will it work on machines we install next year”?',
      options: [
        'All rows of 40 machines that do not appear in training at all',
        'A random fifth of all rows, with the share of failures kept equal',
        'Every fifth day of every machine, so that all machines are covered',
        'The rows with the highest sensor values, because they matter most',
      ],
      answer: 0,
      explanation: 'New machines are new to the model, so the validation machines have to be new as well. With random rows or every fifth day, almost every validation row has a neighbour of the same machine in training, and remembering looks like predicting.',
    },
    {
      question: 'Before the split you fill gaps in the column income with the mean over all rows. What is the problem?',
      options: [
        'None, because the mean does not use the label',
        'Means are never allowed as a replacement for missing values',
        'The training rows now contain information from the validation rows, so the mean belongs inside the pipeline',
        'The model will train more slowly on filled columns',
      ],
      answer: 2,
      explanation: 'Every number that is estimated from data has to be estimated from training rows only. With a mean over many rows the damage is usually small, but the same habit with column selection or target encoding can invent a result.',
    },
    {
      question: 'Your team compared 60 settings on the test set and reports the best score, 0.84. What should you expect in production?',
      options: [
        'About 0.84, because the test set was never used for training',
        'Somewhat less, because the best of 60 noisy measurements is partly luck',
        'Somewhat more, because the final model is trained on more rows',
        'Exactly the mean of the 60 scores, because errors cancel out',
      ],
      answer: 1,
      explanation: 'Choosing the maximum also chooses the measurements that erred upwards. The set took part in the decision, so it worked as a validation set. Fresh rows are needed for an honest figure.',
    },
  ],
};
