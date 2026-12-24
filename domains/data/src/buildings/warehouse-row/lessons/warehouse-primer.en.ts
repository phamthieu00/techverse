import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Two shapes for the same data' },
    {
      type: 'p',
      text: 'The shop’s application database is an **OLTP** system: it handles thousands of small transactions a minute, each reading or changing a handful of rows, and it keeps only the current state. When a customer changes address, the old address is overwritten. A data warehouse is an **OLAP** system: it answers a few large questions, each scanning millions of rows, and it is expected to remember what was true last year. The two workloads want different table designs. Warehouse engines such as BigQuery, Snowflake, Redshift and ClickHouse also store data **by column**, so a query reads only the columns it names; what that does to cost is the subject of the BigQuery Observatory. This building is about the tables themselves.',
    },
    {
      type: 'table',
      head: ['', 'OLTP (the application)', 'OLAP (the warehouse)'],
      rows: [
        ['Typical query', 'Fetch or update order 108', 'Revenue by city and month for two years'],
        ['Rows touched', 'A few, through an index', 'Millions, by scanning'],
        ['Schema', 'Normalised (3NF), to avoid update anomalies', 'Dimensional: facts and dimensions, deliberately denormalised'],
        ['History', 'Current state; old values are overwritten', 'Kept, so last year’s report can be reproduced'],
        ['Storage layout', 'Row by row', 'Usually column by column'],
      ],
    },
    { type: 'heading', text: 'Declare the grain first' },
    {
      type: 'p',
      text: 'Ralph Kimball’s design process has four steps, in this order: choose the **business process** (taking orders), declare the **grain** (one row per paid order), identify the **dimensions** (who, what, when, where), and only then identify the **facts**, the numbers measured at that grain. The grain is a sentence you can write on the table’s description, and every row must obey it. Mixing grains is the most common modelling mistake: put order totals and order-line amounts in one table, and any SUM counts some money twice.',
    },
    {
      type: 'code',
      title: 'A fact table and one of its dimensions (PostgreSQL)',
      code: `-- Grain: one row per paid order.
CREATE TABLE fact_orders (
  order_id     bigint  PRIMARY KEY,                 -- degenerate dimension
  customer_sk  integer NOT NULL REFERENCES dim_customer (customer_sk),
  date_sk      integer NOT NULL REFERENCES dim_date (date_sk),
  amount       numeric(12, 0) NOT NULL              -- additive measure, VND
);

-- One row per version of a customer.
CREATE TABLE dim_customer (
  customer_sk  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,  -- surrogate key
  customer_id  bigint,                               -- natural key from the CRM
  name         text NOT NULL,
  city         text NOT NULL,
  valid_from   date NOT NULL,
  valid_to     date NOT NULL DEFAULT '9999-12-31',
  is_current   boolean NOT NULL DEFAULT true
);`,
    },
    {
      type: 'terms',
      items: [
        { term: 'Fact table', definition: 'One row per event or measurement at the declared grain: numeric measures plus foreign keys to dimensions. Long and narrow.' },
        { term: 'Dimension table', definition: 'The context for facts: the who, what, where and when, in descriptive text columns you filter and group by. Short and wide.' },
        { term: 'Grain', definition: 'What exactly one row of a fact table represents. Declared before anything else, and never mixed.' },
        { term: 'Natural key', definition: 'The identifier the source system uses, such as the CRM’s customer_id. It identifies the customer, not a version of the customer.' },
        { term: 'Surrogate key', definition: 'A meaningless integer the warehouse assigns to each dimension row. Facts point at it, so each fact points at one exact version.' },
        { term: 'Conformed dimension', definition: 'One dimension, with the same keys and the same values, shared by several fact tables, so that their numbers can be compared side by side.' },
      ],
    },
    { type: 'heading', text: 'Star and snowflake schemas' },
    {
      type: 'p',
      text: 'In a **star schema** every dimension is one table, one join away from the fact: `dim_customer` carries city and region as plain columns, even though region repeats for every customer in the same city. A **snowflake schema** normalises dimensions into further tables: `dim_customer` → `dim_city` → `dim_region`. The name has nothing to do with the Snowflake product. Stars are the default for analytics: dimensions are small compared with facts, so the duplication costs little, while every extra join costs every query and every analyst.',
    },
    {
      type: 'table',
      head: ['', 'Star', 'Snowflake'],
      rows: [
        ['Joins to group by region', 'One', 'Three'],
        ['Dimension storage', 'Some repeated text', 'No repetition'],
        ['For BI tools and analysts', 'Simple, predictable', 'More joins to get right'],
        ['Renaming a region', 'Update many dimension rows', 'Update one row'],
      ],
    },
    { type: 'heading', text: 'Slowly changing dimensions' },
    {
      type: 'p',
      text: 'Customers move, products change category, salespeople change teams. How the dimension handles such a change decides whether old facts keep their old context. The choice is made **per attribute**: a corrected spelling of a name should overwrite, a move to another city that regional revenue is reported by should keep history.',
    },
    {
      type: 'table',
      head: ['Type', 'On change', 'History', 'Use for'],
      rows: [
        ['0', 'Ignore the change', 'The original value forever', 'Date of birth, signup channel'],
        ['1', 'Overwrite the row', 'None: old facts now show the new value', 'Corrections, attributes nobody reports history by'],
        ['2', 'Close the current row, insert a new version with a new surrogate key', 'Full', 'Anything you group historical facts by'],
        ['3', 'Keep the old value in a `previous_city` column', 'One step back', 'Before-and-after comparisons of one reorganisation'],
      ],
    },
    {
      type: 'code',
      title: 'Type 2 rows for one customer, and the point-in-time lookup at load time',
      code: ` customer_sk | customer_id | name |  city  | valid_from |  valid_to  | is_current
-------------+-------------+------+--------+------------+------------+------------
           1 |           1 | An   | Hà Nội | 2026-01-01 | 2026-03-21 | f
           6 |           1 | An   | TP.HCM | 2026-03-21 | 9999-12-31 | t

-- Resolve the surrogate key once, when the fact is loaded.
INSERT INTO fact_orders (order_id, customer_sk, order_date, amount)
SELECT o.order_id, d.customer_sk, o.ordered_on, o.amount
FROM   staging.orders o
JOIN   dim_customer d
       ON  d.customer_id = o.customer_id
       AND o.ordered_on >= d.valid_from      -- half-open interval:
       AND o.ordered_on <  d.valid_to;       -- [valid_from, valid_to)`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'BETWEEN double-counts the day of the change',
      text: 'When a closed version’s `valid_to` equals the next version’s `valid_from`, as above, `ordered_on BETWEEN valid_from AND valid_to` is true for **both** versions on `2026-03-21`, and an order placed that day is loaded twice. Either use the half-open test, or store `valid_to` as the day before the change and use BETWEEN. Pick one convention for the whole warehouse and write it down.',
    },
    {
      type: 'p',
      text: 'Because the fact stores the surrogate key, the report needs no date logic: `JOIN dim_customer d ON d.customer_sk = f.customer_sk` gives each order the customer **as was** on the order date. To report by the customer **as is** today, join from that version to the current row of the same `customer_id`. What you must not do is join a type 2 dimension on the natural key alone: every fact then meets every version and is counted once per version.',
    },
    { type: 'heading', text: 'Additive, semi-additive and non-additive measures' },
    {
      type: 'table',
      head: ['Kind', 'Can be summed across', 'Examples'],
      rows: [
        ['Additive', 'Every dimension, time included', 'Revenue, units shipped, order count'],
        ['Semi-additive', 'Some dimensions, never across time', 'Stock on hand, account balance, open tickets'],
        ['Non-additive', 'No dimension', 'Ratios, percentages, unit prices, distinct counts'],
      ],
    },
    {
      type: 'p',
      text: 'A balance is a level, not a flow: the sum of seven daily balances is not a balance of anything. Across time, take the value at the end of the period or an average; across accounts or warehouses on one day, SUM is fine. For a ratio such as fill rate, store the numerator and denominator, which are additive, and divide after summing. An average of daily percentages weights a quiet day the same as a busy one.',
    },
    { type: 'heading', text: 'Conformed and late-arriving dimensions' },
    {
      type: 'p',
      text: 'A warehouse grows one business process at a time: orders, then shipments, then returns. If each fact table gets its own customer dimension, their cities will disagree and nobody can put returns next to revenue. Build `dim_customer` and `dim_date` once, as **conformed dimensions**, and point every fact table at them. A list of processes against the dimensions they share, the bus matrix, is how teams plan this.',
    },
    {
      type: 'p',
      text: 'Sources rarely arrive in order. An order can reach the warehouse before its customer does, because the CRM export runs later or a partner sends its file a day late. An inner-join lookup then silently drops the order. Two standard patterns exist. A fixed **unknown member**, usually `customer_sk = -1`, keeps facts that will never have a customer. An **inferred member** is a placeholder row inserted with the natural key as soon as a fact needs it, flagged `is_inferred`, and completed in place, keeping its surrogate key, when the real record arrives.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'Validity is tracked by day, so a change and an order on the same day are both given to the new version; real systems often use timestamps. Time zones are ignored (see the ETL Factory for what they do to a daily batch). Dimensions are tiny and loaded row by row, where real merges are set-based `MERGE` or `INSERT … ON CONFLICT` statements, often generated by dbt snapshots. There is no `dim_date` in the simulations, and the inferred-member fix ignores the case where a customer changes city between the placeholder and the first real record.',
    },
  ],
  check: [
    {
      question: 'A new fact table should hold both order totals and order-line amounts, “to save a join”. What is wrong with that?',
      options: ['Nothing, as long as both columns are numeric', 'It mixes two grains, so any SUM over the table counts some money twice', 'Fact tables may not have more than one measure', 'It makes the table a snowflake schema'],
      answer: 1,
      explanation: 'Each row must mean the same thing. With orders and order lines in one table, the order total and its lines describe the same money at two grains.',
    },
    {
      question: 'dim_customer is type 2, and fact_orders stores customer_id instead of customer_sk. The report joins `ON d.customer_id = f.customer_id`. What happens to a customer with two versions?',
      options: ['Each order is joined to the current version only', 'Each order is joined to the version valid on its date', 'Each order is joined to both versions and counted twice', 'The join fails because customer_id is not unique'],
      answer: 2,
      explanation: 'The natural key identifies the customer, not a version. In a type 2 dimension it repeats, so the join fans out. Store the surrogate key, resolved at load time.',
    },
    {
      question: 'Version A has `valid_to = 2026-03-21`, version B has `valid_from = 2026-03-21`. An order on 2026-03-21 is looked up with `ordered_on BETWEEN valid_from AND valid_to`. How many fact rows does it produce?',
      options: ['Zero', 'One, for version A', 'One, for version B', 'Two'],
      answer: 3,
      explanation: 'BETWEEN includes both ends, so the date matches A’s last day and B’s first. Use `>= valid_from AND < valid_to` with this convention.',
    },
    {
      question: 'fact_account_balance has one row per account per day. What is the right total balance for March?',
      options: ['SUM(balance) over all days in March', 'SUM(balance) over all accounts on 31 March', 'AVG(balance) over all accounts and days, times the number of accounts', 'COUNT(DISTINCT balance)'],
      answer: 1,
      explanation: 'A balance is semi-additive: it can be summed across accounts at one point in time, but never across days.',
    },
    {
      question: 'Orders keep arriving before their customer’s CRM record. Which approach keeps every order and attributes it to the real customer once the record arrives?',
      options: ['Load them with customer_sk NULL', 'Point them at the unknown member, -1', 'Insert an inferred placeholder row and later fill it in place, keeping its surrogate key', 'Insert an inferred placeholder row and treat the real record as a type 2 change'],
      answer: 2,
      explanation: 'NULL keys are dropped by joins, the unknown member never gives the facts back, and a type 2 change leaves the facts on the placeholder. Filling the inferred row in place keeps the key the facts already use.',
    },
  ],
};
