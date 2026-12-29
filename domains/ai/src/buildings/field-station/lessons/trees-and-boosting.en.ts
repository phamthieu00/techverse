import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A tree is a list of questions' },
    {
      type: 'p',
      text: 'Most business data is a table: columns with different units, some of them categories, some with gaps. For such data a handful of models does most of the work. The first is the **decision tree**. It asks one question about one column, splits the rows by the answer, and repeats this on each side. A new row follows the questions down to a **leaf**, and the share of positives among the training rows of that leaf is its prediction.',
    },
    {
      type: 'p',
      text: 'To choose a question the tree needs a measure of how mixed a group is. The usual one is **Gini impurity**: `1 − p² − (1 − p)²` for a share `p` of positives. It is 0 for a pure group and 0.5 for an even mix. The tree tries every column and every cut, and takes the one that leaves the least impurity, each side weighted by its rows. Here are twelve customers and the cut that wins.',
    },
    {
      type: 'code',
      title: 'Logins in 30 days, months as a customer, and who left (*)',
      code: `logins   2*   3*   5    6*   8*  |  11   12   14   15   18*  21   24
months   5    28   30   3    9   |  26   4    40   8    2    12   33

before the cut   5 of 12 left    1 - (5/12)² - (7/12)²          0.486

logins <= 9.5    yes: 4 of 5     1 - 0.8² - 0.2²       0.320
                 no:  1 of 7     1 - (1/7)² - (6/7)²   0.245
                 weighted        5/12 × 0.320 + 7/12 × 0.245    0.276
months <= 3.5    yes: 2 of 2, no: 3 of 10
                 weighted        2/12 × 0 + 10/12 × 0.420       0.350`,
    },
    {
      type: 'p',
      text: 'The cut at 9.5 logins wins. On the left side the next question separates months up to 29 from the customer with 30, and on the right side months up to 3 from the rest. After three questions every training row is right, and two of the four leaves rest on a single person. This is the weakness of the method: left alone, a tree grows until it has explained every accident. Limits such as a maximum depth or a minimum number of rows per leaf hold it back.',
    },
    {
      type: 'list',
      items: [
        'Trees need no scaling. Only the order of the values in a column matters, so dollars or cents make no difference.',
        'They find interactions by themselves: a threshold holds only inside its own branch, so “few logins” can be bad for one group and harmless for another.',
        'They cannot extrapolate. Beyond the largest value seen in training the answer stays that of the last leaf, which matters for prices or demand that keep growing.',
        'They are unstable. A few different rows can change the first question, and with it everything below.',
      ],
    },
    { type: 'heading', text: 'Random forests: many trees, one average' },
    {
      type: 'p',
      text: 'A **random forest** turns the instability into a strength. Each tree is trained on rows drawn with replacement (a **bootstrap** sample), and at each split it may choose only among a few randomly drawn columns, for classification often the square root of their number. The trees then make different mistakes, and the average of their answers cancels many of them.',
    },
    {
      type: 'code',
      title: 'Why more trees help, and when they stop helping',
      code: `variance of the average = ρ·σ² + (1 - ρ)·σ² / B
  σ²  variance of one tree     ρ  correlation between trees     B  number of trees

with σ² = 1 and ρ = 0.3      B = 1     1.000
                             B = 10    0.370
                             B = 100   0.307
                             B = ∞     0.300

More trees never make a forest overfit, but they cannot go below ρ·σ².
The random choice of columns lowers ρ.`,
    },
    {
      type: 'p',
      text: 'Each bootstrap sample leaves out about 37% of the rows, because `(1 − 1/n)^n` approaches `1/e`. Scoring every row with only the trees that never saw it gives the **out-of-bag** score, a validation at no extra cost. It has the same blind spot as a random split: if several rows belong to the same customer, they help each other.',
    },
    { type: 'heading', text: 'Gradient boosting: each tree repairs the last' },
    {
      type: 'p',
      text: '**Gradient boosting** builds its trees one after the other. Each new small tree is trained on what is still wrong, the **residuals**, and only a fraction of its answer is added, the **learning rate**. For squared error the residual is simply the label minus the prediction. For classification it is the label minus the predicted probability, which is the gradient of the log loss and gives the method its name.',
    },
    {
      type: 'table',
      head: ['Four rows, learning rate 0.5', 'Row 1', 'Row 2', 'Row 3', 'Row 4', 'Mean squared error'],
      rows: [
        ['Label', '10', '12', '20', '22', ''],
        ['Start: the mean', '16', '16', '16', '16', '26.0'],
        ['Residuals', '-6', '-4', '4', '6', ''],
        ['Tree 1, one split in the middle', '-5', '-5', '5', '5', ''],
        ['Prediction after tree 1', '13.5', '13.5', '18.5', '18.5', '7.25'],
        ['Residuals', '-3.5', '-1.5', '1.5', '3.5', ''],
        ['Prediction after tree 2', '12.25', '12.25', '19.75', '19.75', '2.56'],
      ],
    },
    {
      type: 'table',
      head: ['', 'Random forest', 'Gradient boosting'],
      rows: [
        ['Trees', 'deep, independent of each other', 'small, each built on the ones before'],
        ['What mainly shrinks', 'variance', 'bias'],
        ['More trees', 'harmless, only slower', 'overfits at some point, so stop when validation gets worse (**early stopping**)'],
        ['Settings', 'good with the defaults', 'learning rate, number and size of trees belong together and want tuning'],
        ['Typical result', 'a strong second place without effort', 'usually the best score on tables, after some work'],
      ],
    },
    { type: 'heading', text: 'Two models without trees' },
    {
      type: 'p',
      text: '**Logistic regression** adds up the columns with one weight each and turns the sum into a probability with the sigmoid function. A weight has a direct reading. If a scaled column has the weight 0.8, one standard deviation more multiplies the **odds** by e^0.8 = 2.23. Somebody at a probability of 0.20 then moves to 0.36. It trains in milliseconds, hardly overfits as long as the columns are few, and is often well calibrated. It cannot see interactions or bends unless you add columns for them.',
    },
    {
      type: 'p',
      text: '**k-nearest neighbours** learns nothing in advance. It keeps all training rows, looks up the k most similar ones for each question and returns their share of positives. With k = 1 it remembers everything, with a large k it blurs. Everything depends on what “similar” means, and this is where scaling decides.',
    },
    {
      type: 'code',
      title: 'Who is the nearest neighbour of a person of 27 with an income of 52,200?',
      code: `           age   income    raw distance               scaled by the deviation (12 and 15,000)
Bao         61   52,300    √(34² + 100²)   =  106     √(2.83² + 0.01²) = 2.83
Lan         26   50,000    √(1² + 2,200²)  = 2,200    √(0.08² + 0.15²) = 0.17

Raw, income drowns age and Bao is the neighbour. Scaled, it is Lan.`,
    },
    { type: 'heading', text: 'Which one to try first' },
    {
      type: 'table',
      head: ['Model', 'Scaling', 'Interactions', 'Good first choice when'],
      rows: [
        ['Logistic regression', 'yes, for the penalty and to compare weights', 'only those you add', 'few rows, reasons must be given, or as the baseline for the rest'],
        ['k-NN', 'essential', 'yes', 'few columns with a natural distance; slow to answer on large tables'],
        ['Single tree', 'no', 'yes', 'people have to follow the rule on paper'],
        ['Random forest', 'no', 'yes', 'you want a solid result with almost no tuning'],
        ['Gradient boosting', 'no', 'yes', 'the score matters and there are thousands of rows or more'],
      ],
    },
    {
      type: 'p',
      text: 'The order is no accident of taste. A comparison on 45 tabular data sets (Grinsztajn, Oyallon and Varoquaux, NeurIPS 2022) found tree-based models still ahead of deep networks at around 10,000 training rows, with much less computing time. The picture is moving for small tables: TabPFN, a transformer trained in advance on millions of synthetic tables, reported better results than tuned gradient boosting on data sets of up to 10,000 rows (Nature, January 2025). Both are good reasons to begin with a cheap model and a clean validation, and to let the numbers decide.',
    },
    { type: 'heading', text: 'Preparing the columns' },
    {
      type: 'list',
      items: [
        '**Scaling.** Subtract the mean and divide by the standard deviation, both computed on the training rows only. Needed for logistic regression with a penalty, k-NN, k-means and neural networks, and pointless for trees.',
        '**Categories.** One-hot encoding makes one 0/1 column per value and suits short lists. Numbering the values from 1 to n invents an order, which hurts linear models and k-NN most.',
        '**Categories with many values.** Target encoding replaces a value by the mean label of its rows. A postcode that occurs once would then receive its own label, a perfect leak. Compute the code for each row from the other folds, and pull rare values towards the overall mean.',
        '**Missing values.** Ask first why they are missing, because the gap itself can be a signal. Fill with the median and add a column “was missing”, or use a boosting library that learns at each split to which side the gaps go.',
      ],
    },
    { type: 'heading', text: 'Feature importance and its traps' },
    {
      type: 'p',
      text: 'Libraries offer two kinds of importance. **Impurity importance** adds up how much each column lowered the impurity while the trees grew. It comes for free, but it is measured on the training rows and favours columns with many different values, because these offer more places to cut. **Permutation importance** shuffles one column in the validation rows and measures how much the score drops. In the customer data of this building there is one column of pure chance. In a forest of 60 trees it collects 17% of the impurity gain, and shuffling it changes the validation score by less than 0.01.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'What importance does not say',
      text: 'If two columns carry the same information, shuffling one hardly hurts, because the model reads the other. Both then look unimportant. And no importance is a cause. A column can predict cancellations without anybody staying longer when you change it. To learn what an action does, you need an experiment. High importance is also the first sign of a leak: when one column carries nearly everything, ask when it is written.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'A sensible first day with a new table',
      text: 'Baseline, then logistic regression, then gradient boosting with default settings and early stopping, all on the same folds. If boosting is hardly better than the straight line, keep the line. If it is far better, there are interactions worth understanding. After that, a new column with real information usually brings more than another week of tuning.',
    },
  ],
  check: [
    {
      question: 'A group of 10 rows has 5 positives. A cut puts 4 rows with 4 positives on the left and 6 rows with 1 positive on the right. What impurity is left?',
      options: [
        '0.50, because half of all rows are still positive',
        '0.14, because the two sides count equally',
        '0.00, because the left side is pure',
        '0.17, which is 4/10 × 0 + 6/10 × 0.278',
      ],
      answer: 3,
      explanation: 'The left side is pure and has impurity 0. The right side has 1 − (1/6)² − (5/6)² = 0.278. Each side is weighted by its share of the rows, which gives 0.167.',
    },
    {
      question: 'A forest has 100 trees and overfits clearly. Which change is the least likely to help?',
      options: [
        'Train 1,000 trees instead of 100',
        'Require at least 20 rows in every leaf',
        'Remove columns that carry no signal',
        'Collect more training rows',
      ],
      answer: 0,
      explanation: 'More trees only push the average closer to its limit. They neither cause nor cure overfitting. Larger leaves, fewer useless columns and more rows change what every single tree learns.',
    },
    {
      question: 'What does the third tree of a gradient boosting model learn from?',
      options: [
        'A fresh random sample of rows with their original labels',
        'The rows that the first two trees placed in their largest leaves',
        'What is still missing between the labels and the current sum of the prediction',
        'The mean of the predictions of the first two trees',
      ],
      answer: 2,
      explanation: 'Each tree is fitted to the residuals, in general to the negative gradient of the loss at the current prediction. Independent trees on fresh samples with the original labels are the recipe of a random forest.',
    },
    {
      question: 'You express income in thousands instead of single dollars and train again with the same settings. Whose predictions can change?',
      options: [
        'Those of the decision tree and the random forest',
        'Those of k-NN on unscaled columns',
        'Those of all models, because the data are different',
        'Those of none, because the information is the same',
      ],
      answer: 1,
      explanation: 'k-NN measures distances, and with smaller numbers income loses influence on them. Trees only use the order of the values, which stays the same. If k-NN scales its columns first, its answers do not change either.',
    },
    {
      question: 'Impurity importance puts the column customer number in second place. Permutation importance on validation rows puts it at zero. What is the best reading?',
      options: [
        'The permutation result is wrong, because it uses fewer rows',
        'The column is important, but only for old customers',
        'The two should be averaged to get a stable ranking',
        'The trees used its many values to fit the training rows, and nothing of this holds on new rows',
      ],
      answer: 3,
      explanation: 'A number that is different for everybody offers a cut for every accident, so it collects impurity gain in training. On rows the model has not seen it does nothing. Leave it out and check that the score holds.',
    },
    {
      question: 'Logistic regression reaches a ROC-AUC of 0.71 on your data, gradient boosting 0.83, both in the same cross-validation. What does the distance suggest?',
      options: [
        'The effect of some columns depends on others or bends, which a single weighted sum cannot express',
        'The logistic regression overfits, so its penalty should be raised',
        'The boosting model must have seen the validation rows',
        'The classes are too rare for logistic regression to work',
      ],
      answer: 0,
      explanation: 'A straight line that stays behind on the same folds is a sign of bias. Look for the interaction in the trees, then you can keep boosting or add the combined column to the simple model. A leak would usually lift both.',
    },
  ],
};
