import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Was it the change, or was it the week?' },
    {
      type: 'p',
      text: 'You launch a new checkout page and orders rise by 6%. So do they in the week of a holiday, after a newsletter, or by accident. An **experiment** separates the causes: visitors are split at random between the old page (A, the control) and the new one (B), at the same time. Holiday, newsletter and weather then hit both groups alike, and only two explanations remain for a difference: the page, or chance in the split. Statistics is about the second one. This lesson is about reading and showing the answer. The Evaluation Range on AI Island uses the same tools to compare two versions of a model.',
    },
    { type: 'heading', text: 'Uncertainty on a chart' },
    {
      type: 'table',
      head: ['Error bar', 'What it describes', 'With four times the data', 'Use it for'],
      rows: [
        ['**Standard deviation** (SD)', 'How much single orders or people differ from each other', 'stays about the same', 'describing the data'],
        ['**Standard error** (SE)', 'How far the average of such a sample typically is from the true one: `SD / √n`', 'half as long', 'calculations, rarely a chart'],
        ['**95% confidence interval**', 'About ± 1.96 × SE. The method catches the true value in 95 of 100 samples', 'half as long', 'comparing averages and rates'],
      ],
    },
    {
      type: 'p',
      text: 'The three look identical on a chart and can differ in length by a factor of twenty, so an error bar without a label is worthless. Write "bars: 95% confidence interval" under it. If the question is about a **difference**, draw the interval of the difference, with a line at zero. Two separate intervals can overlap although the difference is clear, because it is unlikely that one is at its upper and the other at its lower end at the same time.',
    },
    { type: 'heading', text: 'What a p-value says' },
    {
      type: 'p',
      text: 'The **p-value** is the probability of a difference at least as large as the observed one **if A and B were in truth equal**. A small p means that the data fit badly with "no difference". That is all. In 2016 the American Statistical Association published six principles, because the misreadings had become so common:',
    },
    {
      type: 'table',
      head: ['Often read as', 'Why it is wrong'],
      rows: [
        ['"p = 0.03: there is a 3% chance that B is not better"', 'p assumes that there is no difference. It cannot also be the probability of that assumption'],
        ['"p = 0.03: a large effect"', 'With enough visitors even a useless difference gets a tiny p. The size is in the interval'],
        ['"p = 0.30: B has no effect"', 'It may only mean that the test was too small. Look at how wide the interval is'],
        ['"0.049 is a success and 0.051 a failure"', 'The two results say practically the same. The line at 0.05 is a convention'],
      ],
    },
    { type: 'heading', text: 'How many visitors?' },
    {
      type: 'p',
      text: 'Decide this before the test. First the **smallest effect worth having**: below which gain would you not bother to keep the new page? Then the **power**, the chance to find such an effect if it exists, usually 80%. For a conversion rate `p` and an effect `d`, both as fractions (4% = 0.04, 0.4 points = 0.004), the rule of thumb is `16 × p × (1 - p) / d²` visitors **per group**.',
    },
    {
      type: 'code',
      title: 'Visitors per group for a base rate of 4%, 5% significance, 80% power',
      code: `gain              visitors per group      at 4,800 visitors a day
+1.0 point                     6,743                   3 days
+0.4 points                   39,473                  17 days
+0.2 points                  154,302                  65 days
+0.1 points                  610,008                 255 days`,
    },
    {
      type: 'p',
      text: 'Half the effect needs four times the visitors. This table is why small sites should test bold changes and not button colours. Round the length up to **whole weeks**, since Tuesday customers differ from Sunday customers. An uneven split such as 90/10 protects customers from a risky page, and costs power: the smaller group decides how much you learn. And a test with too little power has a second problem. When it does find something, chance must have helped, so the reported gain is usually too large.',
    },
    { type: 'heading', text: 'Four ways to fool yourself' },
    {
      type: 'list',
      items: [
        '**Peeking.** Somebody looks every morning and stops at the first p < 0.05. The 5% error rate is meant for one look. With 14 daily looks at two identical pages, 22% of the tests name a winner. Either fix the last day in advance, or use a **sequential test**, whose stricter threshold pays for the looks. Many experiment platforms offer one. Looking to see whether something is *broken* is fine and necessary; stopping early for a win is what needs the correction.',
        '**Many metrics, many segments.** Twenty independent comparisons at 5% find at least one false winner in 64% of cases: `1 - 0.95^20`. "It did not work overall, but it did for women on tablets in Hải Phòng" is how that looks in a meeting. Name **one** decision metric in advance, add a few **guardrails** that must not get worse (loading time, refunds, cancellations), and treat everything else as an idea for the next test. If several metrics can decide, correct for it: Bonferroni divides 5% by their number.',
        '**Counting the wrong thing.** Visitors were split at random, but the report counts sessions or page views. Ten page views of one person are not ten independent facts, so the interval comes out too narrow. Analyse by the unit that you split.',
        '**Novelty.** Regular customers click on a new button because it is new, and stop after two weeks. Or they are annoyed at first and get used to it. Plot the difference per week, or per day since the first visit. If it shrinks from week to week, the launch will not bring what the average promises. New visitors know no old page, so comparing them with regular ones helps too.',
      ],
    },
    { type: 'heading', text: 'First check the split' },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Sample ratio mismatch: do not read the result',
      text: 'You planned 50/50 and got 198,840 and 189,692. It looks like nearly half, and chance produces such a gap practically never. Something removed people from one group: a redirect that loses slow phones, a bot filter that reacts to the new page, an event that is sent too late. The missing people are not random, so the rates cannot be compared. Test the counts with a chi-square test **before** looking at any metric. Microsoft reports a threshold of p < 0.0005 for this check, and that about 6% of its tests failed it. Making the groups equal by deleting rows repairs the count and not the comparison.',
    },
    { type: 'heading', text: 'Significant, and does it matter?' },
    {
      type: 'table',
      head: ['95% interval of the difference (worth having: +0.4)', 'What you can say', 'What to do'],
      rows: [
        ['+0.42 to +0.98', 'Better, and enough even in the cautious case', 'Launch'],
        ['+0.05 to +0.71', 'Better, perhaps not enough', 'Decide with the costs in mind, or test longer'],
        ['+0.01 to +0.07', 'Real and too small', 'Keep A, unless B is also simpler'],
        ['-0.71 to +1.31', 'We do not know', 'The test was too small. Do not call it "no effect"'],
        ['-0.10 to +0.08', 'No difference that matters', 'Free choice: take the cheaper one'],
      ],
    },
    { type: 'heading', text: 'Showing the result' },
    {
      type: 'code',
      title: 'A summary that a meeting cannot misread',
      code: `Checkout test, 2 to 29 March, visitors split 50/50 (split check: passed)

Orders per visitor   A 4.00%   B 4.34%
Difference           +0.34 points   95% interval +0.13 to +0.55
                     -0.2      0                             +0.6
                               |      ├─────────●──────────┤  
                                                   ^ worth having: +0.4

Guardrails           loading time +20 ms, refunds unchanged
Decided in advance   one metric, 28 days, no early stop
In words             B sells more. Whether it is enough to pay for
                     the upkeep is still open.`,
    },
    {
      type: 'list',
      items: [
        '**Points, not only percent.** From 4.0% to 4.4% is "+0.4 points" and "+10%". Say which one you mean, and give the base.',
        '**The range in the headline**, not only the middle. "Between 0.13 and 0.55 points" makes it hard to promise 0.34.',
        '**What was planned**: metric, length, and how many other things were looked at.',
        '**Failures too.** If only the wins are presented, about one in forty useless ideas becomes company knowledge.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the simulations assume',
      text: 'They use the normal approximation for rates, which is good for thousands of visitors and bad for a handful of orders. "Random" visitors come from a fixed seed, so you see the same course each time. The error rates of repeated looks are calculated, not simulated. The sequential threshold is the simplest one, equal at every look (Pocock). It assumes a number of looks that is fixed in advance, while many platforms use methods that allow any number.',
    },
  ],
  check: [
    {
      question: 'A test ends with p = 0.03. Which sentence is correct?',
      options: ['The probability that B is better is 97%', 'The effect is large enough to be useful', 'If A and B were equal, a difference at least this large would appear in about 3% of tests', 'A repetition would be significant with 97% probability'],
      answer: 2,
      explanation: 'The p-value starts from the assumption of no difference and describes the data. It gives no probability for the assumption itself, no size of the effect, and no forecast for a repetition.',
    },
    {
      question: 'The interval of the difference goes from -0.7 to +1.3 points, and +0.4 would be worth having. What do you report?',
      options: ['We do not know yet; a useful gain and a real loss are both possible', 'The new page has no effect', 'The new page wins by 0.3 points', 'The test failed the check of the split'],
      answer: 0,
      explanation: 'Not significant is not the same as "no effect". The interval contains everything from a painful loss to a large gain, so the test was too small for the question.',
    },
    {
      question: 'A test was planned as 50/50 and has 101,900 visitors on A and 98,100 on B. The new page wins with p = 0.01. What comes first?',
      options: ['Launch, since the result is significant', 'Remove 3,800 random visitors from A', 'Wait two more weeks for a smaller p', 'Find out why B has too few visitors, and ignore the result until then'],
      answer: 3,
      explanation: 'With 200,000 visitors a gap of 3,800 is more than eight standard deviations. Visitors of a certain kind are missing, so the groups cannot be compared. More data or trimming leaves the reason in place.',
    },
    {
      question: 'A team looks at its test every morning and wants to stop as soon as there is a winner. What makes this honest?',
      options: ['Stopping only if p < 0.05 on two metrics', 'A sequential test with a stricter threshold for every look', 'Looking only at the difference, not at the p-value', 'Using more visitors per day'],
      answer: 1,
      explanation: 'Every look is another chance for a false winner. A sequential test spreads the 5% over all of them. More visitors per day do not change the error rate of repeated looks.',
    },
  ],
};
