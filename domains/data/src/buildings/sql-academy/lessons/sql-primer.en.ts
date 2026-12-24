import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A query describes a result, not a procedure' },
    {
      type: 'p',
      text: 'SQL is declarative: you describe the rows you want and the database decides how to fetch them. The planner may use an index, reorder joins or run in parallel, but the **result** must always equal what a simple, fixed sequence of steps would produce. Knowing that logical sequence is the key to predicting what a query returns, and to understanding why a correct-looking query is wrong.',
    },
    {
      type: 'code',
      title: 'Paid revenue by city',
      code: `SELECT   c.city, COUNT(*) AS orders, SUM(o.amount) AS revenue   -- 5
FROM     customers c                                              -- 1
JOIN     orders o ON o.customer_id = c.customer_id                -- 1
WHERE    o.status = 'paid'                                        -- 2
GROUP BY c.city                                                   -- 3
HAVING   SUM(o.amount) > 500000                                   -- 4
ORDER BY revenue DESC                                             -- 6
LIMIT    10;                                                      -- 7`,
    },
    {
      type: 'table',
      head: ['Step', 'Clause', 'What it does to the rows'],
      rows: [
        ['1', 'FROM, JOIN', 'Builds the working set: every pair of rows that satisfies the ON condition'],
        ['2', 'WHERE', 'Keeps rows whose condition is TRUE; runs before grouping, so no aggregates'],
        ['3', 'GROUP BY', 'Collapses rows with equal keys into one row per group'],
        ['4', 'HAVING', 'Keeps groups whose condition is TRUE; may use aggregates'],
        ['5', 'SELECT', 'Computes output columns and their aliases; DISTINCT happens here'],
        ['6', 'ORDER BY', 'Sorts the output; the only clause that may use SELECT aliases'],
        ['7', 'LIMIT', 'Cuts the sorted output'],
      ],
    },
    { type: 'heading', text: 'What joins do to row counts' },
    {
      type: 'p',
      text: 'A join pairs rows. If each order has one customer, joining orders to customers keeps one row per order. But joining a table to a **one-to-many** table produces one row per match on the many side, and every column of the one side is repeated on each of them. Summing a column of the one side after such a join adds it once per match. This is **fan-out**, and it raises no error.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Inner join', definition: 'Keeps only the pairs where the ON condition is TRUE. A row with no partner disappears.' },
        { term: 'LEFT JOIN', definition: 'Keeps every row of the left table. A left row with no partner appears once, with NULL in every column of the right table.' },
        { term: 'Grain', definition: 'What one row of a table means: one order, one package, one customer per day. Join only tables whose grain you know.' },
        { term: 'Fan-out', definition: 'A join to the many side of a relationship multiplies rows, so sums and counts of the one side grow.' },
      ],
    },
    { type: 'heading', text: 'NULL: the value that is not there' },
    {
      type: 'p',
      text: 'NULL means unknown or missing. Any comparison with NULL, even `NULL = NULL`, gives **UNKNOWN**, a third truth value next to TRUE and FALSE. WHERE, ON and HAVING keep a row only when the condition is TRUE, so UNKNOWN behaves like FALSE there. Use `IS NULL` and `IS NOT NULL` to test for it.',
    },
    {
      type: 'table',
      head: ['Expression', 'Result'],
      rows: [
        ['NULL = NULL', 'UNKNOWN'],
        ['NULL >= DATE \'2026-03-01\'', 'UNKNOWN'],
        ['TRUE AND UNKNOWN', 'UNKNOWN'],
        ['FALSE AND UNKNOWN', 'FALSE'],
        ['TRUE OR UNKNOWN', 'TRUE'],
        ['NULL IS NULL', 'TRUE'],
      ],
    },
    {
      type: 'list',
      items: [
        '`COUNT(*)` counts rows; `COUNT(column)` counts rows where the column is not NULL.',
        '`SUM`, `AVG`, `MIN` and `MAX` ignore NULLs, and return NULL when there is nothing to aggregate. Wrap them in `COALESCE(…, 0)` when you need a zero.',
        '`NOT IN (subquery)` returns no rows at all if the subquery contains a NULL; prefer `NOT EXISTS`.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A LEFT JOIN undone by WHERE',
      text: 'A condition on the right-hand table placed in WHERE is UNKNOWN for every NULL-padded row, so those rows are removed and the LEFT JOIN acts as an inner join. Put conditions that decide **which rows match** in the ON clause, and conditions that decide **which results you keep** in WHERE.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Check the grain before you sum',
      text: 'Before trusting a total, compare `COUNT(*)` of the joined rows with `COUNT(DISTINCT key)` of the table whose numbers you add. If they differ, aggregate the many side first, in a CTE or subquery, down to one row per key, then join.',
    },
  ],
  check: [
    {
      question: 'Why can ORDER BY use the alias revenue, while WHERE cannot?',
      options: [
        'Aliases only work with numbers',
        'ORDER BY runs after SELECT has computed the aliases; WHERE runs before SELECT',
        'WHERE runs after ORDER BY',
        'It is a bug in most databases',
      ],
      answer: 1,
      explanation: 'Logically FROM, WHERE, GROUP BY and HAVING all run before SELECT, so the alias does not exist yet. ORDER BY runs after SELECT and can refer to it.',
    },
    {
      question: 'A LEFT JOIN from customers to orders has `WHERE o.ordered_on >= \'2026-03-01\'`. What happens to a customer with no orders?',
      options: [
        'They appear once with NULLs',
        'They appear with a count of zero',
        'They are removed, because NULL >= a date is UNKNOWN and WHERE keeps only TRUE',
        'The query fails with an error',
      ],
      answer: 2,
      explanation: 'The LEFT JOIN keeps them with NULL in o.ordered_on, but the WHERE condition is UNKNOWN for that row, so it is filtered out. Move the condition into the ON clause to keep them.',
    },
    {
      question: 'After a LEFT JOIN, a customer with no orders has one NULL-padded row. What do COUNT(*) and COUNT(o.order_id) return for them?',
      options: ['0 and 0', '1 and 0', '1 and 1', 'NULL and 0'],
      answer: 1,
      explanation: 'COUNT(*) counts the row itself; COUNT(o.order_id) skips it because the column is NULL.',
    },
    {
      question: 'Orders are joined to shipments, and an order can have three shipments. What does SUM(o.amount) per customer do?',
      options: [
        'Counts each order once, because order_id is the primary key',
        'Fails, because amount is repeated',
        'Counts each order once per shipment, inflating revenue',
        'Ignores orders with several shipments',
      ],
      answer: 2,
      explanation: 'The join yields one row per shipment and copies the order’s amount onto each. Aggregate shipments to one row per order before joining.',
    },
  ],
};
