import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A score is not yet a decision' },
    {
      type: 'p',
      text: 'A classifier returns a **score**, for example 0.31 for “this screen is defective”. Somebody still has to choose the **threshold** from which the score counts as a yes. The two questions are separate and need separate measurements: how well do the scores put the cases in order, and which threshold serves the business best. Many disappointing projects have a good model behind a threshold of 0.5 that nobody ever chose.',
    },
    { type: 'heading', text: 'The confusion matrix' },
    {
      type: 'p',
      text: 'A factory inspects 10,000 phone screens, of which 100 are defective. With a threshold of 0.2 the model flags 150 screens, and 80 of those really are defective. Every case falls into one of four boxes, and every measure is a ratio of these boxes.',
    },
    {
      type: 'code',
      title: 'Four counts and what follows from them',
      code: `                     really defective    really fine
flagged                TP =    80          FP =     70        150
not flagged            FN =    20          TN =  9,830      9,850
                             100               9,900      10,000

precision            TP / (TP + FP)     80 / 150      0.533
recall (TPR)         TP / (TP + FN)     80 / 100      0.800
false positive rate  FP / (FP + TN)     70 / 9,900    0.0071
accuracy             (TP + TN) / all    9,910/10,000  0.991
F1                   2TP/(2TP+FP+FN)    160 / 250     0.640

"every screen is fine"                accuracy        0.990`,
    },
    {
      type: 'terms',
      items: [
        { term: 'Precision', definition: 'Of everything flagged, the share that deserved it. Low precision wastes the time of whoever follows up.' },
        { term: 'Recall', definition: 'Of everything that should have been flagged, the share that was. Low recall lets damage through.' },
        { term: 'F1', definition: 'The harmonic mean of precision and recall. It treats both as equally important, which is an assumption about your costs that is rarely true.' },
        { term: 'Accuracy', definition: 'The share of right answers. With rare classes it is close to useless: here the model gains 0.001 over doing nothing, although it finds 80 of 100 defects.' },
      ],
    },
    { type: 'heading', text: 'Judging the order: ROC-AUC and average precision' },
    {
      type: 'p',
      text: 'Move the threshold from the top to the bottom and each position gives one confusion matrix. The **ROC curve** draws recall against the false positive rate, the **precision-recall curve** draws precision against recall. The area under the ROC curve, **ROC-AUC**, has a plain meaning: the chance that a randomly drawn positive case scores higher than a randomly drawn negative one. Guessing gives 0.5. The area under the other curve is usually computed as **average precision** (AP): the mean of the precision at each positive case, going down the list. Guessing gives the share of positives.',
    },
    {
      type: 'code',
      title: 'Ten cases by falling score, two of them positive',
      code: `rank        1    2    3    4    5    6    7    8    9    10
label       -    +    -    +    -    -    -    -    -    -

ROC-AUC     the first + beats 7 of the 8 negatives, the second beats 6
            (7 + 6) / (2 × 8) = 13 / 16                   0.813

AP          at rank 2, 1 of 2 is positive; at rank 4, 2 of 4
            (1/2 + 2/4) / 2                               0.500
            guessing would give 2/10                      0.200`,
    },
    {
      type: 'p',
      text: 'The same list looks good in one number and mediocre in the other, and both are right. ROC-AUC compares positives with negatives one pair at a time, so it does not depend on how rare the positives are. Precision does, because a small share of a huge group is still a large number of people. Here is one and the same point on a ROC curve, recall 0.80 at a false positive rate of 0.05, for four different shares of positives.',
    },
    {
      type: 'table',
      head: ['Share of positives', 'Found per 100,000 cases', 'False alarms', 'Precision'],
      rows: [
        ['50%', '40,000', '2,500', '0.94'],
        ['10%', '8,000', '4,500', '0.64'],
        ['1%', '800', '4,950', '0.14'],
        ['0.1%', '80', '4,995', '0.02'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Which of the two to report',
      text: 'With rare positives and a team that works through the alarms, average precision or the precision at the recall you need is closer to what people will experience. Always state the share of positives next to it, because an AP of 0.30 is excellent at 1% and poor at 25%. ROC-AUC is the better choice for comparing the same model across groups or months with different shares.',
    },
    { type: 'heading', text: 'Calibration: does 0.2 mean one in five?' },
    {
      type: 'p',
      text: 'Scores are **calibrated** when the numbers can be taken at their word: among all cases that get about 0.2, about 20% turn out positive. ROC-AUC cannot see this, because it only looks at the order. If you take the square root of every score, no ranking and no AUC changes, but 0.04 becomes 0.2. To check, sort validation cases into bins by score and compare the mean score of each bin with the share of positives in it.',
    },
    {
      type: 'table',
      head: ['Bin of scores', 'Cases', 'Mean score', 'Really positive', 'Reading'],
      rows: [
        ['0.0 to 0.1', '6,000', '0.03', '180 (3%)', 'fits'],
        ['0.1 to 0.3', '2,500', '0.19', '300 (12%)', 'too high'],
        ['0.3 to 0.6', '1,000', '0.44', '290 (29%)', 'too high'],
        ['0.6 to 1.0', '500', '0.78', '275 (55%)', 'too high'],
      ],
    },
    {
      type: 'list',
      items: [
        'Usual causes: strongly overfitted models, class weights, and training on a sample in which the rare class was made more frequent.',
        'The usual cure is a small second model that maps scores to probabilities, fitted on rows the first model did not train on: a sigmoid (**Platt scaling**) for little data, a rising step function (**isotonic regression**) for a lot.',
        'If only the share of positives has changed, the odds can be corrected directly. A model trained on a half-and-half sample says 0.80, which is odds of 4 to 1. With a real share of 3% the odds shrink by (0.03/0.97) / (0.5/0.5): 4 × 0.0309 = 0.124, a probability of 0.11.',
      ],
    },
    { type: 'heading', text: 'The threshold comes from the costs' },
    {
      type: 'p',
      text: 'Suppose a false alarm costs `C_FP` and a missed case costs `C_FN`. Flagging a case with probability `p` risks `(1 − p) × C_FP`; letting it pass risks `p × C_FN`. Flagging is cheaper as soon as `p` exceeds `C_FP / (C_FP + C_FN)`. In the factory, a second look at a flagged screen costs $5 and a defective phone at a customer’s costs $95 more than one that is caught. The threshold is 5 / (5 + 95) = 0.05, far from 0.5. The formula needs calibrated scores. Without them, or as a check, add up the costs on validation data at every threshold.',
    },
    {
      type: 'table',
      head: ['Threshold', 'Found', 'False alarms', 'Missed', 'Precision', 'Cost'],
      rows: [
        ['nothing flagged', '0', '0', '100', 'none', '$9,500'],
        ['0.50', '55', '10', '45', '0.85', '$4,325'],
        ['0.20', '80', '70', '20', '0.53', '$2,250'],
        ['0.05', '92', '168', '8', '0.35', '**$1,600**'],
        ['0.01', '97', '393', '3', '0.20', '$2,250'],
        ['everything flagged', '100', '9,900', '0', '0.01', '$49,500'],
      ],
    },
    {
      type: 'p',
      text: 'The cheapest threshold here has a precision of 0.35 and would look bad in a report about precision or F1. It is right all the same, because looking twice is cheap. When either cost changes, or the share of positives moves, the best threshold moves as well while the model stays the same. When the costs cannot be named, agree on a constraint instead: the highest precision with recall of at least 0.9, or the 200 most suspicious cases a day, because that is what the team can handle.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The threshold is learned too',
      text: 'Choose it on validation data, never on the test set, and store it together with the version of the model. A retrained model spreads its scores differently, and an old threshold on a new model is one of the quietest ways to break a system.',
    },
    { type: 'heading', text: 'Errors of a number: MAE and RMSE' },
    {
      type: 'p',
      text: 'For regression there is no threshold; the question is how to add up the misses. Two delivery models predict the minutes for the same five parcels.',
    },
    {
      type: 'code',
      title: 'Same mean miss, different character',
      code: `model A misses by   4   -4    4   -4    4     MAE 4.0    RMSE 4.0
model B misses by   2   -1    3   -2   12     MAE 4.0    RMSE 5.7

MAE  = mean of |miss|                  (2 + 1 + 3 + 2 + 12) / 5 = 4.0
RMSE = root of the mean squared miss   √((4 + 1 + 9 + 4 + 144) / 5)
                                       = √32.4 = 5.7`,
    },
    {
      type: 'table',
      head: ['', 'MAE', 'RMSE'],
      rows: [
        ['Unit', 'that of the label: minutes', 'that of the label: minutes'],
        ['One miss of 12', 'counts like four misses of 3', 'weighs as much as sixteen misses of 3'],
        ['Best constant answer', 'the median of the labels', 'the mean of the labels'],
        ['Fits when', 'a miss of 12 is twice as bad as one of 6, and outliers are often recording errors', 'large misses do disproportionate harm'],
      ],
    },
    {
      type: 'p',
      text: 'Compare either one with a baseline, as always: the MAE of always predicting the median. Percentage errors (**MAPE**) are popular in reports and treacherous, because they explode when the true value is close to zero and reward models that predict too low.',
    },
    { type: 'heading', text: 'Reading a report critically' },
    {
      type: 'list',
      items: [
        'Ask for the share of positives and the baseline before you look at any score.',
        'Ask how sure the figure is. A recall of 0.80 measured on 100 positive cases has a standard error of 0.04, whatever the size of the rest of the table.',
        'Ask for the score per segment. An average can hide a region or a customer group for which the model does not work at all.',
        'Ask who chose the threshold, on which data, and with which costs in mind.',
        'After launch, watch the share of flagged cases each day. Labels arrive late, but a jump in that share is visible at once.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Related buildings',
      text: 'The Evaluation Range deals with precision for ranked search results, agreement between judges and tests for the difference between two systems. The Guardian Wall applies the arithmetic of rare cases to filters for attacks, and asks what a single threshold does to different groups of people.',
    },
  ],
  check: [
    {
      question: 'A filter for rare fraud finds 60 of 100 frauds and raises 240 false alarms among 100,000 payments. What are precision and recall?',
      options: [
        'Precision 0.60, recall 0.20',
        'Precision 0.998, recall 0.60',
        'Precision 0.20, recall 0.60',
        'Precision 0.25, recall 0.40',
      ],
      answer: 2,
      explanation: 'It flags 60 + 240 = 300 payments, and 60 of them are frauds: 60/300 = 0.20. Of the 100 frauds it finds 60, so recall is 0.60. The figure 0.998 is the share of all payments judged correctly.',
    },
    {
      question: 'Somebody squares every score of a model that returns numbers between 0 and 1. What happens?',
      options: [
        'ROC-AUC and average precision stay the same, calibration changes',
        'ROC-AUC drops because the scores become smaller',
        'Calibration stays the same because the order is preserved',
        'Nothing changes, whatever threshold is in use',
      ],
      answer: 0,
      explanation: 'Squaring keeps the order of numbers between 0 and 1, and both areas depend on the order alone. The values themselves are lower now, so they no longer mean the same probability, and a fixed threshold flags fewer cases.',
    },
    {
      question: 'A false alarm costs $20 and a missed case $180. The scores are calibrated. From which score on should a case be flagged?',
      options: [
        'From 0.50, the neutral middle',
        'From 0.11, which is 20 / 180',
        'From 0.90, which is 180 / 200',
        'From 0.10, which is 20 / 200',
      ],
      answer: 3,
      explanation: 'C_FP / (C_FP + C_FN) = 20 / 200 = 0.10. At p = 0.10 both choices risk the same: 0.9 × 20 = 18 and 0.1 × 180 = 18. The ratio 20/180 is the break-even value of the odds, not of the probability.',
    },
    {
      question: 'A model is moved to a country where positives are ten times rarer. It ranks cases there just as well. Which figures will you see?',
      options: [
        'ROC-AUC falls sharply, precision stays about the same',
        'ROC-AUC stays about the same, precision at the old threshold falls',
        'Both stay the same, because the model has not changed',
        'Both rise, because there are fewer cases to find',
      ],
      answer: 1,
      explanation: 'Recall and the false positive rate describe the two classes separately and stay where they were. But the false alarms now come from a relatively larger group, so they make up more of what is flagged. The old scores are also too high there and need recalibration.',
    },
    {
      question: 'Two models predict repair times. A has MAE 9 and RMSE 10, B has MAE 8 and RMSE 21. What does this tell you about B?',
      options: [
        'B is better in every respect, since its mean miss is smaller',
        'B must contain an arithmetic error, since RMSE cannot exceed twice the MAE',
        'B is closer in most cases and far off in a few, so the choice depends on what a large miss costs',
        'B predicts the mean and A predicts the median of the labels',
      ],
      answer: 2,
      explanation: 'RMSE is never smaller than MAE, and the distance between them grows when a few misses are much larger than the rest. Look at the largest misses of B before you decide. They may be recording errors, or exactly the repairs that matter.',
    },
  ],
};
