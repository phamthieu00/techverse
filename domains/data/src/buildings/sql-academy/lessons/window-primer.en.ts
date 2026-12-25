import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A window function keeps the rows' },
    {
      type: 'p',
      text: 'GROUP BY answers "how much per customer?" and pays for it by collapsing the rows. Many questions need both the row and its surroundings: each order next to the customer\'s total, each day next to the day before, the balance after every entry. A **window function** computes a value from other rows and leaves every row where it is. The `OVER` clause says which rows it may look at: `PARTITION BY` splits the rows into independent groups, `ORDER BY` puts each group in order.',
    },
    {
      type: 'code',
      title: 'Six rows in, six rows out',
      code: `SELECT order_id, customer_id, ordered_on, amount,
       SUM(amount)     OVER (PARTITION BY customer_id) AS customer_total,
       LAG(ordered_on) OVER (PARTITION BY customer_id ORDER BY ordered_on) AS previous
FROM   orders
WHERE  customer_id IN (1, 2);

 order_id | customer_id | ordered_on | amount | customer_total |  previous
----------+-------------+------------+--------+----------------+------------
      101 |           1 | 2026-02-27 | 250000 |         770000 |
      102 |           1 | 2026-03-03 | 180000 |         770000 | 2026-02-27
      103 |           1 | 2026-03-08 |  90000 |         770000 | 2026-03-03
      108 |           1 | 2026-03-21 | 250000 |         770000 | 2026-03-08
      104 |           2 | 2026-03-05 | 420000 |         840000 |
      105 |           2 | 2026-03-19 | 420000 |         840000 | 2026-03-05
(6 rows)`,
    },
    {
      type: 'p',
      text: 'In the logical order of a query, window functions run after WHERE, GROUP BY and HAVING, and before DISTINCT, the final ORDER BY and LIMIT. Two things follow. They see only the rows that survived WHERE, so filtering to March also hides February from `LAG`. And WHERE cannot use their result, because it does not exist yet: compute it in a subquery or CTE and filter outside. (BigQuery, Snowflake and DuckDB offer `QUALIFY` as a shortcut; PostgreSQL does not.)',
    },
    { type: 'heading', text: 'The frame, and the default nobody wrote' },
    {
      type: 'p',
      text: 'Aggregates used as window functions, and `FIRST_VALUE`, `LAST_VALUE` and `NTH_VALUE`, do not look at the whole partition. They look at a **frame**, a range of rows around the current one. If you write ORDER BY and no frame, the SQL standard fills in `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`. In RANGE mode "current row" means the current row and all its **peers**, the rows that are equal in the window\'s ORDER BY. Without ORDER BY all rows are peers, so the frame is the whole partition, which is why `customer_total` above is a full total.',
    },
    {
      type: 'table',
      head: ['Frame mode', 'What it counts', '2 PRECEDING means', 'Use it for'],
      rows: [
        ['ROWS', 'Physical rows, one by one', 'The two rows before this one, however far away in time', 'Running totals over a unique order; "the last N events"'],
        ['RANGE', 'Values of the ORDER BY column', 'Rows whose value is at most 2 smaller; for dates an interval such as INTERVAL \'2 days\'', '"The last N days" when some days have no row'],
        ['GROUPS', 'Groups of peers', 'The two previous distinct values, with all their rows', 'Rare: "the last N dates that have data"'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Two results of the default frame that surprise everyone once',
      text: '**Running totals jump.** If two entries share a date, both get the total at the end of that date, and the error only appears on the first day with two entries. **`LAST_VALUE` returns the current row**, or its last peer, because the frame ends there. Neither raises an error. End the window\'s ORDER BY in a unique key, and write the frame whenever the function uses one.',
    },
    {
      type: 'code',
      title: 'Saying what you mean',
      code: `-- Running balance: unique order, one row at a time.
SUM(amount) OVER (PARTITION BY account ORDER BY booked_on, entry_id
                  ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)

-- Last value of the partition: let the frame reach the end...
LAST_VALUE(status) OVER (PARTITION BY order_id ORDER BY changed_at, change_id
                         ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
-- ...or turn the order around and take the first.
FIRST_VALUE(status) OVER (PARTITION BY order_id ORDER BY changed_at DESC, change_id DESC)

-- Seven calendar days, even if some days have no row.
SUM(revenue) OVER (PARTITION BY branch ORDER BY day
                   RANGE BETWEEN INTERVAL '6 days' PRECEDING AND CURRENT ROW)`,
    },
    { type: 'heading', text: 'Ranking, neighbours and the patterns built on them' },
    {
      type: 'table',
      head: ['Function', 'For the values 900, 900, 700', 'Uses the frame?', 'Typical use'],
      rows: [
        ['ROW_NUMBER()', '1, 2, 3 (ties in any order)', 'No', 'Exactly one or N rows per group, deduplication'],
        ['RANK()', '1, 1, 3', 'No', 'Competition ranking: a shared place, then a gap'],
        ['DENSE_RANK()', '1, 1, 2', 'No', 'The N highest distinct values, with all their rows'],
        ['LAG(x), LEAD(x)', 'Value of the previous or next row', 'No', 'Change since last time, gap between events'],
        ['SUM, AVG, COUNT, MIN, MAX', 'Depends on the frame', 'Yes', 'Running and moving totals'],
        ['FIRST_VALUE, LAST_VALUE, NTH_VALUE', 'Depends on the frame', 'Yes', 'Opening and closing value'],
      ],
    },
    {
      type: 'code',
      title: 'Top N per group, and keeping the newest version of a row',
      code: `-- The two largest orders of every customer.
SELECT customer_id, order_id, amount
FROM (
  SELECT o.*, ROW_NUMBER() OVER (PARTITION BY customer_id
                                 ORDER BY amount DESC, order_id) AS rn
  FROM orders o
) ranked
WHERE rn <= 2;

-- One row per payment: the newest event wins, and event_id settles ties.
SELECT *
FROM (
  SELECT e.*, ROW_NUMBER() OVER (PARTITION BY payment_id
                                 ORDER BY received_at DESC, event_id DESC) AS rn
  FROM payment_events e
) latest
WHERE rn = 1;`,
    },
    {
      type: 'p',
      text: '`SELECT DISTINCT` is no substitute for the second query: it removes rows that are equal in every selected column, and a corrected amount makes the rows different. Without the tiebreaker, `ROW_NUMBER` still returns one row per payment, but which one may change between two runs of the same query. That is how a pipeline stops being repeatable without anyone changing it.',
    },
    {
      type: 'p',
      text: '**Gaps and islands** is the third classic: find the unbroken stretches in a series. Number the rows by date and subtract that number from the date. Inside a stretch both grow by one per row, so the difference stays the same; a gap changes it. Group by the difference and take MIN, MAX and COUNT. The other form of the pattern marks a new island where `LAG` shows a jump, `CASE WHEN ts - LAG(ts) OVER (ORDER BY ts) > INTERVAL \'30 minutes\' THEN 1 ELSE 0 END`, and turns the marks into group numbers with a running SUM. That is how events become sessions.',
    },
    { type: 'heading', text: 'CTEs: names, copies and recursion' },
    {
      type: 'p',
      text: 'A **common table expression** (`WITH daily AS (…)`) gives a subquery a name, so that a long query reads from top to bottom. Is it also computed separately? In PostgreSQL 12 and later a CTE that is a plain SELECT, not recursive, without volatile functions and referenced **once**, is folded into the outer query, exactly like a subquery in FROM. Referenced twice or more, it is **materialized**: computed once and stored, and filters of the outer query are not pushed into it. `AS MATERIALIZED` and `AS NOT MATERIALIZED` override the choice. Before version 12 every CTE was materialized, and many old tricks and warnings date from then.',
    },
    {
      type: 'code',
      title: 'A recursive CTE walks a tree of categories',
      code: `WITH RECURSIVE tree AS (
    SELECT id, name, 1 AS depth
    FROM   categories
    WHERE  id = 10                          -- where to start
  UNION ALL
    SELECT c.id, c.name, t.depth + 1
    FROM   categories c
    JOIN   tree t ON c.parent_id = t.id     -- children of the last round
) CYCLE id SET is_cycle USING path          -- PostgreSQL 14 and later
SELECT id, name, depth FROM tree WHERE NOT is_cycle ORDER BY path;`,
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'The first SELECT runs once. Its rows go to the result and to a **working table**.',
        'The second SELECT runs with `tree` meaning only the working table, that is, the rows found in the previous round. Its rows go to the result and become the next working table.',
        'The query ends when a round finds nothing. A category that is its own ancestor would keep it running for ever; the `CYCLE` clause, or `UNION` instead of `UNION ALL` when the rows carry no depth, stops it.',
      ],
    },
    { type: 'heading', text: 'Reading the plan' },
    {
      type: 'code',
      title: 'EXPLAIN (COSTS OFF) of the top-2 query, PostgreSQL 18',
      code: ` Subquery Scan on ranked
   ->  WindowAgg
         Window: w1 AS (PARTITION BY o.customer_id ORDER BY o.amount, o.order_id ROWS UNBOUNDED PRECEDING)
         Run Condition: (row_number() OVER w1 <= 2)
         ->  Sort
               Sort Key: o.customer_id, o.amount DESC, o.order_id
               ->  Seq Scan on orders o`,
    },
    {
      type: 'list',
      items: [
        '**Read from the inside out.** The scan reads the table, Sort brings partitions together in window order, WindowAgg walks through the sorted rows once. The sort is usually what costs: if it does not fit in `work_mem` (4 MB by default) it goes to disk, and `EXPLAIN (ANALYZE)` says `Sort Method: external merge  Disk: …`.',
        '**An index can replace the sort.** With an index on `(customer_id, amount DESC, order_id)` the rows can arrive in order. Whether the planner uses it depends on how many rows it must fetch from the table.',
        '**Every different window order may need its own Sort.** Windows that agree on PARTITION BY and ORDER BY share one. Define them once with `WINDOW w AS (…)` and use `OVER w`.',
        '**Run Condition** (PostgreSQL 15 and later) means that the filter on the row number was pushed into WindowAgg, so it stops counting a partition once the condition can no longer hold.',
        '**A `CTE Scan` node** means the CTE was materialized. If a selective filter sits above it, try `NOT MATERIALIZED`.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Test a window query with ties',
      text: 'Most mistakes in this lesson are invisible on tidy data. Before trusting a window query, run it on two rows with the same date, a day without rows, a partition with one row and a NULL in the ordered column (PostgreSQL sorts NULLs last in ascending order and first in descending order).',
    },
  ],
  check: [
    {
      question: '`SUM(amount) OVER (PARTITION BY account ORDER BY booked_on)` gives two entries of the same day the same balance. Why?',
      options: [
        'SUM ignores rows with equal amounts',
        'PARTITION BY merges rows that have the same date',
        'The default frame is RANGE up to the current row, and in RANGE mode that includes all rows with the same booked_on',
        'The query needs an ORDER BY at the end to add the rows up in order',
      ],
      answer: 2,
      explanation: 'Rows equal in the window order are peers, and a RANGE frame that ends at CURRENT ROW ends at the last peer. A unique key at the end of the window order removes the peers and also defines which entry came first.',
    },
    {
      question: 'Sales per day has no row for days without sales. Which frame gives the sum of the last seven calendar days?',
      options: [
        "RANGE BETWEEN INTERVAL '6 days' PRECEDING AND CURRENT ROW",
        'ROWS BETWEEN 6 PRECEDING AND CURRENT ROW',
        'GROUPS BETWEEN 6 PRECEDING AND CURRENT ROW',
        'No frame clause, with PARTITION BY day',
      ],
      answer: 0,
      explanation: 'RANGE with an interval compares dates. ROWS and GROUPS count rows and distinct dates that exist, so they reach further back whenever a day is missing.',
    },
    {
      question: 'You need the newest event of each payment, and some events have the same received_at. What makes the result the same on every run?',
      options: [
        'SELECT DISTINCT ON the amount',
        'RANK() instead of ROW_NUMBER()',
        'A LIMIT in the subquery',
        'A unique column such as event_id at the end of the ORDER BY inside OVER',
      ],
      answer: 3,
      explanation: 'With ties ROW_NUMBER picks one of them, and nothing says which. RANK would return both. A unique last key leaves no ties to decide.',
    },
    {
      question: 'In PostgreSQL 16, a CTE without volatile functions is used twice in the outer query, each time with a selective filter. What happens by default?',
      options: [
        'It is folded into the outer query and both filters use the index of the table',
        'It is computed once in full and stored; the filters are applied to the stored rows',
        'PostgreSQL rejects the query because a CTE can be used only once',
        'It is computed twice, once per reference',
      ],
      answer: 1,
      explanation: 'A CTE referenced more than once is materialized unless you write NOT MATERIALIZED. Referenced once, it would be folded and the filter could reach the table.',
    },
  ],
};
