import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A warehouse with no server to size' },
    {
      type: 'p',
      text: 'BigQuery keeps storage and compute apart. Tables live in Google’s distributed storage in a columnar format, where each column is stored separately. Queries run on **slots**, units of compute that BigQuery assigns to a query when it starts and takes back when it ends; no slot owns any data. So you never choose a machine size, a table costs only its storage while nobody queries it, and a badly written query does not run out of server. It simply reads more, and on the default pricing model reading is what you pay for. This building is about knowing how much a query will read before you run it.',
    },
    {
      type: 'table',
      head: ['', 'On-demand (the default)', 'Capacity (editions)'],
      rows: [
        ['You pay for', 'Bytes processed by each query', 'Slots, for as long as they are allocated'],
        ['US list price', '$6.25 per TiB; the first 1 TiB each month is free', '$0.04, $0.06 or $0.10 per slot-hour: Standard, Enterprise, Enterprise Plus'],
        ['Compute available', 'Up to 2,000 concurrent slots per project, shared by its queries', 'The baseline and maximum you set on a reservation'],
        ['A careless full scan', 'Costs money', 'Costs time, and slows down everything else in the reservation'],
        ['Guardrails', '`maximum_bytes_billed`, custom daily quotas', 'The maximum size of the reservation'],
      ],
    },
    { type: 'heading', text: 'The bill is columns × partitions' },
    {
      type: 'p',
      text: 'On demand, a query is charged for the full size of every column it mentions, in every partition it cannot rule out. The size is **logical**: it follows from the data type, not from how well the data compresses. An `INT64`, `DATE` or `TIMESTAMP` value is 8 bytes, a `NUMERIC` 16, a `STRING` 2 bytes plus its UTF-8 length, an `ARRAY` or `STRUCT` the sum of its contents, and a `NULL` 0. That makes the price predictable, and it explains two surprises. `SELECT *` is expensive because it asks for every column, including the wide ones nobody looks at. And `LIMIT 10` saves nothing on an ordinary table, because it is applied to the result, after the columns have been read. (On a clustered table a bare `LIMIT` can stop the scan early, but do not count on it for cost control.) To look at a few rows, use `bq head` or the Preview tab, which are free.',
    },
    {
      type: 'code',
      title: 'Ask for the price first, then set a limit',
      code: `$ bq query --use_legacy_sql=false --dry_run \\
    'SELECT * FROM analytics.events LIMIT 10'
Query successfully validated. Assuming the tables are not modified, running this query will process 6688546825000 bytes of data.
# 6.08 TiB x $6.25 = about $38, for ten rows

$ bq query --use_legacy_sql=false --maximum_bytes_billed=10737418240 \\
    'SELECT * FROM analytics.events LIMIT 10'
BigQuery error in query operation: Error processing job '...': Query exceeded limit for bytes billed: 10737418240. 6688547536896 or higher required.
# refused before reading anything: no charge`,
    },
    {
      type: 'p',
      text: 'The query validator in the console shows the same estimate while you type: “This query will process 6.08 TiB when run.” Bytes are rounded up to the next megabyte, with a minimum of 10 MB per query and per table it references, so thousands of tiny queries are not free either. By default a project may process 200 TiB a day on demand; lower that `QueryUsagePerDay` quota to an amount you could afford to lose in one afternoon.',
    },
    { type: 'heading', text: 'Partitioned tables: skip days before reading' },
    {
      type: 'p',
      text: 'A partitioned table is divided by one column: a `DATE`, `TIMESTAMP` or `DATETIME` by hour, day, month or year, the ingestion time, or ranges of an integer. When a filter on that column can be worked out from the query text alone, BigQuery drops the other partitions before the query starts, and they are neither read nor charged. The dry run already reflects this, so it is also how you check that pruning works. A table can have at most 10,000 partitions and one job can modify at most 4,000. Google suggests partitions of at least 10 GB on average; hourly partitions of a small table only add metadata.',
    },
    {
      type: 'list',
      items: [
        '**Prunes**: `event_ts >= TIMESTAMP \'2026-03-09\'`, and `event_ts > CURRENT_TIMESTAMP() - INTERVAL 1 DAY`. The column stands alone and the other side is a constant expression.',
        '**Also prunes**: `DATE(event_ts) = \'2026-03-15\'`, `TIMESTAMP_TRUNC(event_ts, DAY)`, `EXTRACT(YEAR FROM event_ts)`, and `FORMAT_TIMESTAMP` with `%F`, `%Y-%m-%d` or `%Y%m%d`. These are on a short list of supported functions.',
        '**Scans everything**: any other function, such as `EXTRACT(HOUR FROM event_ts) = 20` or `FORMAT_TIMESTAMP(\'%G-W%V\', event_ts)`, and arithmetic on the column, such as `event_ts + INTERVAL 1 DAY > CURRENT_TIMESTAMP()`.',
        '**Scans everything**: a value that is known only at run time, such as `event_ts > (SELECT MAX(loaded_at) FROM etl.state)` or a comparison with another column.',
        '**Scans everything**: `event_ts >= … OR user_id = 42`. A row in any partition could satisfy the second half.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Make the filter compulsory',
      text: 'With `ALTER TABLE analytics.events SET OPTIONS (require_partition_filter = TRUE)`, a query without a usable filter fails immediately: `Cannot query over table \'shop-prod.analytics.events\' without a filter that can be used for partition elimination`. An error on the first day is much cheaper than a full scan every hour.',
    },
    { type: 'heading', text: 'Clustered tables: skip blocks while reading' },
    {
      type: 'p',
      text: 'Clustering sorts the rows, inside each partition if there are partitions, by up to four columns, and stores them in blocks. BigQuery keeps the minimum and maximum of the clustering columns for every block, and a filter skips the blocks that cannot match. Order matters exactly as in a phone book: with `CLUSTER BY event_name, country`, filtering on `event_name`, or on both, is fast; filtering on `country` alone is not optimised. As with partitions, wrapping the column in a function defeats it. Clustering suits columns with many values, such as `user_id`, that would create far too many partitions, and it costs nothing to maintain: BigQuery re-sorts new data in the background. Changing the clustering of an existing table affects only data written afterwards.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'With clustering, the estimate is an upper bound',
      text: 'Which blocks can be skipped is discovered while the query runs, so a dry run counts all the blocks in the remaining partitions and says so: `running this query will process upper bound of 5607630000 bytes of data`. The bill can be far lower. `maximum_bytes_billed` is compared with that upper bound, however, so a query on a clustered table can be refused although it would have cost less than the limit. If you need a dependable estimate, partition the table as well.',
    },
    { type: 'heading', text: 'Nested fields: the join you do not need' },
    {
      type: 'code',
      title: 'An order and its lines in one row',
      code: `CREATE TABLE shop.orders (
  order_id     INT64,
  customer_id  INT64,
  ordered_at   TIMESTAMP,
  shipping_fee NUMERIC,
  items ARRAY<STRUCT<sku STRING, quantity INT64, price NUMERIC>>
)
PARTITION BY DATE(ordered_at);

-- Units per product. UNNEST turns each array element into a row.
SELECT i.sku, SUM(i.quantity) AS units
FROM shop.orders AS o, UNNEST(o.items) AS i
WHERE DATE(o.ordered_at) = '2026-03-15'
GROUP BY i.sku;

-- One row per order: aggregate the array in place, so the fee is counted once.
SELECT o.order_id,
       o.shipping_fee,
       (SELECT SUM(i.quantity * i.price) FROM UNNEST(o.items) AS i) AS goods
FROM shop.orders AS o
WHERE DATE(o.ordered_at) = '2026-03-15';`,
    },
    {
      type: 'p',
      text: 'With separate `orders` and `order_items` tables, the query reads `order_id` from both and has to **shuffle** rows between slots to bring matching keys together. Stored as an `ARRAY<STRUCT>`, the lines already sit next to their order: no join, no shuffle, and only the subfields you name are read (`items.sku` and `items.quantity` in the first query, not `items.price`). `UNNEST` still multiplies rows, so `SUM(o.shipping_fee)` in the first query would count the fee once per line, just as a join would; the second query avoids that. The comma join also drops orders whose array is empty. Use `LEFT JOIN UNNEST(o.items) AS i` to keep them.',
    },
    { type: 'heading', text: 'Do not compute it twice' },
    {
      type: 'table',
      head: ['', 'Results cache', 'Materialized view', 'Scheduled query into a table'],
      rows: [
        ['Set-up', 'None, on by default', '`CREATE MATERIALIZED VIEW`', 'A query and a schedule'],
        ['Used when', 'The text is identical and no referenced table has changed', 'It covers the rows and columns a query needs, even if the query names only the base table', 'You query the result table yourself'],
        ['Fresh?', 'Yes; any change to a table discards the result', 'Yes; new rows are read from the base table and merged in', 'As of the last run'],
        ['You pay', 'Nothing', 'Storage, refreshes, and a small scan per query', 'The whole query on every run'],
        ['Does not work with', '`CURRENT_DATE()` and similar, streaming inserts, a changed comment', 'Window functions, most outer joins, `CURRENT_DATE()`', 'Anything that must be current'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Approximate answers save time, not bytes',
      text: '`COUNT(DISTINCT user_id)` must remember every user it has seen. `APPROX_COUNT_DISTINCT(user_id)` keeps a small fixed-size sketch (HyperLogLog++) and is usually within about 1% of the exact figure. Both read the same column, so on demand they cost **the same**; what you save is slot time and memory, which matters with capacity pricing and on queries that fail with `Resources exceeded during query execution`. To save bytes too, store one sketch per day with `HLL_COUNT.INIT` and combine them with `HLL_COUNT.MERGE`. Exact daily counts cannot be added up like that: a user who comes back would be counted twice.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'What the simulations simplify',
      text: 'The table in this building is a model: 540 days, about 25 million events a day, fixed average string lengths, and blocks of exactly 500,000 rows, where real BigQuery sizes blocks adaptively. A filter that skips the first clustering column is assumed to prune nothing, which is what the documentation promises rather than what you might occasionally see. Prices are US list prices as of December 2026, without the free tier; other regions differ, so check the pricing page.',
    },
  ],
  check: [
    {
      question: '`SELECT * FROM analytics.events LIMIT 10` runs on demand against a 6 TiB table that is partitioned but not clustered. What is billed?',
      options: ['Ten rows, rounded up to the 10 MB minimum', 'One partition, because ten rows fit in it', 'About 6 TiB', 'Nothing, because a query with LIMIT counts as a preview'],
      answer: 2,
      explanation: 'The charge is for every selected column in every partition that is not pruned. There is no filter on the partitioning column and `*` selects all columns, so that is the whole table. `LIMIT` only trims the result. `bq head` or the Preview tab would have been free.',
    },
    {
      question: 'The table is partitioned by `DATE(event_ts)`. Which filter still scans every partition?',
      options: [
        '`event_ts > (SELECT MAX(loaded_at) FROM etl.state)`',
        '`event_ts >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)`',
        '`DATE(event_ts) = \'2026-03-15\'`',
        '`event_ts >= TIMESTAMP \'2026-03-09\' AND user_id = 42`',
      ],
      answer: 0,
      explanation: 'Partitions are chosen before the query runs, so the bound has to be a constant expression. A subquery’s result is not known yet. `CURRENT_TIMESTAMP()` is constant for the query, `DATE()` is a supported function, and an extra condition joined with `AND` does no harm.',
    },
    {
      question: 'A dry run on a partitioned and clustered table reports an upper bound of 40 GiB. With `--maximum_bytes_billed` set to 10 GiB the query is refused, yet without the limit it is billed 1 GiB. Why?',
      options: [
        'The dry run ignored the partition filter',
        'The limit is compared with the estimate, and block pruning only happens while the query runs',
        'The second run was answered from the results cache',
        'Clustered tables are billed at a lower rate',
      ],
      answer: 1,
      explanation: 'Partition pruning is known when the query is planned, block pruning is not. The limit is checked against the plan’s upper bound. A cached result would have been billed 0 bytes, and there is no special rate for clustered tables.',
    },
    {
      question: 'A table has `CLUSTER BY country, event_name`. Nearly every query filters on `event_name` alone. What should change?',
      options: [
        'Nothing; the order of clustering columns does not matter',
        'Partition by `event_name` instead',
        'Add `LIMIT` to the queries',
        'Put `event_name` first in the clustering columns, and rewrite the existing data',
      ],
      answer: 3,
      explanation: 'Blocks are sorted by the first clustering column, so a filter has to start from it. Changing the specification affects only new data; the existing rows have to be rewritten to be sorted the new way. Tables cannot be partitioned by a `STRING` column.',
    },
    {
      question: 'On demand, a query with `COUNT(DISTINCT user_id)` is replaced by one with `APPROX_COUNT_DISTINCT(user_id)`. What happens to the price?',
      options: ['It stays the same: both read the whole `user_id` column', 'It falls, because only a sample of the rows is read', 'It falls by about 1%', 'It rises, because the sketch has to be stored'],
      answer: 0,
      explanation: 'The approximation is in the aggregation, not in the scan. It needs less memory and fewer slot-seconds, which can save money with capacity pricing, but the bytes processed are identical.',
    },
  ],
};
