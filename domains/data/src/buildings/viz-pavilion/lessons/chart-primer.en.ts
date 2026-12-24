import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Start from the question' },
    {
      type: 'p',
      text: 'The other buildings on this continent work to make a number correct. This one is about the last metre, where a correct number is turned into a picture and somebody decides something because of it. A chart is an answer, so write the question down first, in one sentence: “Which branch needs attention?” “Is delivery getting faster?” The kind of question picks the kind of chart. If you cannot write the question, you do not need a chart yet; you need a conversation.',
    },
    {
      type: 'table',
      head: ['The question is about', 'Start with', 'Because', 'Watch out for'],
      rows: [
        ['**Comparison**: which is larger?', 'Bars, sorted by value', 'All bars start from the same line', 'An axis that does not start at zero'],
        ['**Trend**: how is it changing?', 'A line, time from left to right', 'The slope is the change', 'A last period that is not finished'],
        ['**Distribution**: how are the values spread?', 'A histogram; box plots for several groups', 'You see the shape, the gaps and the tail', 'An average standing in for all of it'],
        ['**Part of a whole**: what share?', 'One stacked bar, or sorted bars of percentages', 'Shares of one total, side by side', 'A pie with more than two or three slices'],
        ['**Relationship**: do two things move together?', 'A scatter plot', 'Each dot is one shop, one day, one order', 'Reading it as cause and effect'],
      ],
    },
    {
      type: 'p',
      text: 'A single number is often enough. “Revenue last week: 222 million VND, down 0.9%” needs no chart. And a table is the right answer when people will look up exact values.',
    },
    { type: 'heading', text: 'What the eye reads well' },
    {
      type: 'p',
      text: 'In 1984 William Cleveland and Robert McGill measured how accurately people read numbers from different kinds of marks. Their ranking, from most to least accurate:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Position on a common scale**: dots, lines, and bars that share a baseline.',
        '**Position on identical scales that are not aligned**: small multiples, the same little chart repeated per group.',
        '**Length, direction and angle**: the middle segments of a stacked bar, the slope of a line, the slices of a pie.',
        '**Area**: bubbles and treemaps.',
        '**Volume and curvature**: anything in 3D.',
        '**Shading and colour saturation**: heat maps.',
      ],
    },
    {
      type: 'p',
      text: 'This is why sorted bars beat a pie: 24% and 27% are easy to rank as bars and nearly impossible as slices. It is also why only the bottom segment of a stacked bar can be followed over time: the others float at a different height in every bar. Later studies found that the differences are often small and depend on the task, so treat the ranking as a default, not a law. A heat map is still the best way to show 24 hours × 7 days, as long as nobody has to read exact values from it.',
    },
    { type: 'heading', text: 'Axes that exaggerate' },
    {
      type: 'p',
      text: 'A bar states its value with its length. Cut the bottom off the axis and the lengths no longer match the numbers. Edward Tufte’s **lie factor** measures by how much: the size of the effect in the graphic divided by the size of the effect in the data. Tufte calls values above 1.05 or below 0.95 a substantial distortion. For two bars on an axis that starts at `b`, it comes down to `first / (first - b)`.',
    },
    {
      type: 'code',
      title: 'Revenue per quarter in million VND: the same two numbers',
      code: `axis from 2560                      lie factor 52.2
Q1 2610 |███████████
Q2 2688 |█████████████████████████████

axis from 0                         lie factor 1.0
Q1 2610 |███████████████████████████████
Q2 2688 |████████████████████████████████`,
    },
    {
      type: 'p',
      text: 'The data grew by 3.0%, the first picture by 156%. Nobody has to intend this: spreadsheets fit the axis to the data when the values are close together. So set the axis of a bar chart to zero yourself. Lines and dots are read by position, not length, so their axis **may** start higher; label it clearly, and do not stretch a 1% wobble over the full height. Two more ways to exaggerate:',
    },
    {
      type: 'list',
      items: [
        '**Area and depth.** Double the height of an icon and its width doubles too: twice the value, four times the area. In 3D it is eight times the volume, and perspective makes the nearest slice look largest.',
        '**Two value axes.** Where the lines cross, and which one looks steeper, depends only on the limits somebody chose for the second axis. Plot the ratio of the two series, or put two charts above each other with the same time axis.',
      ],
    },
    { type: 'heading', text: 'Time that misleads' },
    {
      type: 'list',
      items: [
        '**The unfinished period.** On the 12th, this month’s bar holds 11 days and looks like a crash. Leave it out, draw it differently and label it, or compare it with the same number of days before.',
        '**The running total.** A cumulative line of sales can never fall. It is right for progress towards a target and wrong for “how are we doing?”.',
        '**Unequal buckets.** “June, July, last week” as three equal bars compares 30 days with 7. Use equal periods or show a rate per day. Months differ too: February is about 10% shorter than January.',
        '**The convenient starting point.** A trend that begins at the lowest day of the year always goes up. Show enough history for a season, and say why the chart starts where it does.',
      ],
    },
    { type: 'heading', text: 'What an average hides' },
    {
      type: 'code',
      title: '1,000 deliveries, by days from payment to delivery: the mean is 2.85 days',
      code: `1d 420 |██████████████████████████████
2d 180 |█████████████
3d  30 |██
4d  40 |███
5d 190 |██████████████
6d 110 |████████
7d  30 |██`,
    },
    {
      type: 'p',
      text: 'Only 30 of these 1,000 orders took three days. There are two groups, local and long-distance, and the mean lands in the empty space between them. Look at the histogram before choosing a summary. For skewed values such as delivery times, response times or order amounts, report the **median** (2 days: half arrive by then) with a high **percentile** (the 90th is 6 days: at least one customer in ten waits that long or longer).',
    },
    {
      type: 'p',
      text: 'An average over groups can even point the wrong way. A shop redesigned its checkout page. Compare the four weeks before with the four weeks after:',
    },
    {
      type: 'table',
      head: ['', 'Visits before', 'Conversion before', 'Visits after', 'Conversion after'],
      rows: [
        ['Mobile', '4,000', '2.0%', '9,000', '2.4%'],
        ['Desktop', '6,000', '5.0%', '3,000', '5.6%'],
        ['**All visits**', '10,000', '**3.8%**', '12,000', '**3.2%**'],
      ],
    },
    {
      type: 'p',
      text: 'Both devices improved and the total fell. This is **Simpson’s paradox**: the mix moved towards mobile, which converts less in both periods. Neither figure is false. The total answers “how many visits become orders?”, the rows answer “did the page get better on each device?”. Before you explain a change in a total, split it by the dimension most likely to have shifted: device, channel, region, new and returning customers.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Never average the averages',
      text: 'The plain mean of the two rates goes from 3.5% to 4.0%, which matches neither answer, because it counts 3,000 visits as much as 9,000. A ratio has to be **recomputed at the grain you display**: `SUM(orders) / SUM(visits)` for that row, that month, that total. Distinct counts have the same problem. A customer who buys on five days is one customer in the month, so daily counts of distinct customers cannot be summed into a monthly one.',
    },
    { type: 'heading', text: 'One metric, one definition' },
    {
      type: 'terms',
      items: [
        { term: 'Metric', definition: 'A number with a rule: what is aggregated, how, and which rows count. “Revenue” is not a metric until you say whether cancelled orders, VAT and shipping are in it.' },
        { term: 'Dimension', definition: 'What you split or filter a metric by: month, branch, device, channel.' },
        { term: 'Semantic layer', definition: 'One place, between the warehouse and the dashboards, that stores the rules and writes the SQL. dbt with MetricFlow, LookML in Looker, Cube, and the semantic models of Power BI are examples.' },
      ],
    },
    {
      type: 'p',
      text: 'Without a shared definition, every dashboard carries its own SQL for “revenue”, and the copies drift apart one edit at a time. With a semantic layer a dashboard asks for a metric and a grain, and gets SQL that applies the same rule every time. A ratio is stored as a numerator and a denominator, and divided last, at the grain that was asked for.',
    },
    {
      type: 'code',
      title: 'models/marts/orders.yml (dbt v1.12 or later)',
      code: `models:
  - name: orders
    semantic_model:
      enabled: true
    agg_time_dimension: ordered_at
    columns:
      - name: order_id
        entity: {name: order, type: primary}
      - name: ordered_at
        granularity: day
        dimension: {type: time}
      - name: status
        dimension: {type: categorical}
      - name: branch
        dimension: {type: categorical}
    metrics:
      - name: revenue
        label: Revenue
        type: simple
        agg: sum
        expr: amount
        filter: "{{ Dimension('order__status') }} = 'paid'"
      - name: paid_orders
        label: Paid orders
        type: simple
        agg: count
        expr: order_id
        filter: "{{ Dimension('order__status') }} = 'paid'"
      - name: average_order_value
        label: Average order value
        type: ratio
        numerator: revenue
        denominator: paid_orders

# $ mf query --metrics average_order_value --group-by metric_time__month,order__branch`,
    },
    {
      type: 'p',
      text: 'When two dashboards disagree, do not start with whose number looks right. Put both side by side and compare, in this order:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'The **definition**: do both mean the same thing by the word in the title?',
        'The **filters**: status, test accounts, refunds, channels.',
        'The **grain**: what is counted per row, and is something being summed that cannot be?',
        'The **time range**: calendar month or last 30 days, and in which time zone?',
        'The **freshness**: when was each one refreshed, and up to which row?',
      ],
    },
    { type: 'heading', text: 'A dashboard answers one question' },
    {
      type: 'list',
      items: [
        'Make the question the title, and give the answer first: the number, what it is compared with, and the chart that explains it.',
        'Ask of every tile: “what would we do differently if this changed?” If the answer is nothing, delete the tile.',
        'Two audiences need two dashboards. The board wants the quarter; the branch manager wants yesterday.',
        'Say on the page when the data was refreshed, which days it covers, and where the definitions are.',
        'Write the finding, not the subject: “TP.HCM has fallen four weeks in a row” instead of “Revenue by branch”.',
      ],
    },
    { type: 'heading', text: 'Charts that everyone can read' },
    {
      type: 'p',
      text: 'About 8% of men of European descent, and 4% to 6.5% of Chinese and Japanese men, have red-green colour blindness, against fewer than 1% of women. In a review with ten men there is probably somebody who cannot use a red-and-green legend. WCAG 2.2, the accessibility standard for the web, gives three rules that apply to charts:',
    },
    {
      type: 'table',
      head: ['Criterion', 'Level', 'For a chart it means'],
      rows: [
        ['1.4.1 Use of Color', 'A', 'Colour is never the only way to tell things apart: add names, line styles or markers'],
        ['1.4.3 Contrast (Minimum)', 'AA', 'Labels have at least 4.5:1 against the background, 3:1 if the text is large'],
        ['1.4.11 Non-text Contrast', 'AA', 'Lines, bars and slices needed to understand the chart have at least 3:1'],
      ],
    },
    {
      type: 'p',
      text: 'The Okabe-Ito palette was designed to stay distinguishable with colour blindness, and it is a good default. That is not the same as contrast: on a white background its blue (5.19:1), vermillion (3.87:1) and bluish green (3.42:1) pass the 3:1 rule, while its orange, sky blue and yellow do not. The most useful single step needs no palette at all: write each name next to its line and delete the legend. Then test the chart by printing it in black and white.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The charts are drawn with text characters, so bars are rounded to whole blocks and lines are shown turned on their side. The sales data is regular on purpose: with real data, ask whether a change is larger than the usual week-to-week noise before you announce it. Colour blindness is simulated for one type, deuteranopia, at full strength. The Excel rule for automatic axes is the one Microsoft published for older versions. Dashboards for people on call, with alerts and service levels, follow rules of their own and are not covered here.',
    },
  ],
  check: [
    {
      question: 'Two bars show 50 and 52 on an axis that starts at 48. What is the lie factor?',
      options: ['1.04', '2', '25', '100'],
      answer: 2,
      explanation: 'The data grows by 2/50 = 4%. The bars are 2 and 4 units long, so the picture grows by 100%. 100 / 4 = 25. The short formula agrees: 50 / (50 - 48) = 25.',
    },
    {
      question: 'Every Wednesday the chart of weekly revenue ends in a steep fall, and every Monday it has disappeared. What is the best fix?',
      options: ['Start the axis higher, so that the fall looks smaller', 'Show only complete weeks, or mark the current one as unfinished', 'Switch to a running total, which does not fall', 'Average the last two weeks'],
      answer: 1,
      explanation: 'On Wednesday the current week holds two complete days. It is not comparable with seven. A running total removes the fall by hiding every fall, real ones included.',
    },
    {
      question: 'Shop A delivered 90 of 100 orders on time, shop B 10 of 20. What should the “all shops” row show?',
      options: ['70%, the average of 90% and 50%', '83.3%, which is 100 of 120', '140%, the sum', 'Nothing: ratios cannot be shown for several shops'],
      answer: 1,
      explanation: 'Recompute the ratio at the grain of the row: (90 + 10) / (100 + 20) = 83.3%. The average of the two percentages gives shop B, with a sixth of the orders, half of the weight.',
    },
    {
      question: 'Conversion rose on mobile and rose on desktop, but the overall conversion fell. What is the most likely explanation?',
      options: ['One of the three queries has a bug, because this is impossible', 'The overall figure was not rounded correctly', 'Visits were counted twice', 'A larger share of the visits now comes from the group that converts less'],
      answer: 3,
      explanation: 'The overall rate is an average weighted by visits. When the weights move towards the lower rate, the total can fall although every rate rises: Simpson’s paradox. Check the visits per group next to the rates.',
    },
    {
      question: 'A line chart tells three branches apart with a green, an amber and a red line and a legend. Which single change helps a colour-blind reader most?',
      options: ['Write each branch’s name at the end of its line', 'Make the colours brighter', 'Add a second legend below the chart', 'Turn the chart into a pie'],
      answer: 0,
      explanation: 'With the names on the lines, colour is no longer needed at all. Brighter colours often lower the contrast on white, and a legend still has to be matched by colour.',
    },
  ],
};
