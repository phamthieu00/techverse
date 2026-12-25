import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A table is a heap, an index is a sorted list' },
    {
      type: 'p',
      text: 'PostgreSQL keeps the rows of a table in 8 kB pages, in no useful order. That storage is called the **heap**. To find one customer’s orders without help, the database reads every page. An index is a second structure that holds the values of some columns **in sorted order**, each with a pointer to its row. The examples here use one table, `orders`, with 12 million rows on 150,000 pages. The visualization, the lab and the challenge use the same one, and the plans below come from the same small model.',
    },
    {
      type: 'stack',
      title: 'The way down a B-tree on 12 million rows',
      layers: [
        { label: 'Root page', detail: 'Which part of the key range?', tone: 'primary' },
        { label: 'Inner pages', detail: 'One more choice among a few hundred', tone: 'accent' },
        { label: 'Leaf pages', detail: 'Sorted entries, linked to the neighbouring leaves; about 260 per page for two 8-byte keys', tone: 'good' },
        { label: 'Heap', detail: 'The rows themselves, one page visit for each scattered row', tone: 'muted' },
      ],
    },
    {
      type: 'p',
      text: 'Three page reads lead to the first match, and a table ten times the size adds one more at most. From there the scan walks along the leaves for as long as the entries match. So the cost of an index scan is not the way down. It is the **number of entries walked** plus the **number of heap pages visited** afterwards. Good index design keeps both close to the number of rows you want.',
    },
    { type: 'heading', text: 'Column order in a composite index' },
    {
      type: 'p',
      text: 'An index on `(customer_id, created_at)` is sorted like a phone book: by customer, and by date within each customer. For `WHERE customer_id = 8812 AND created_at >= …` all matches lie next to each other. Swap the columns, and the index is sorted by date: the scan must walk through 90 days of **everybody’s** orders and pick out one customer. The rule: columns compared with `=` come first, then **one** column with a range or the sort order. A condition on a column after the first range is still checked inside the index, which saves visits to the table, but it does not shorten the stretch that is read.',
    },
    {
      type: 'table',
      head: ['Query', '`(customer_id, created_at)`', '`(created_at, customer_id)`'],
      rows: [
        ['One customer, last 90 days', '493 entries walked', '986,301 entries walked'],
        ['One customer, all time', 'Good: leading column', 'Hardly any use'],
        ['All orders of last week', 'Hardly any use', 'Good: leading column'],
        ['One customer, newest first, `LIMIT 20`', 'Reads 20 entries, no sort', 'Walks back through all customers until 20 are found'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Skip scan in PostgreSQL 18',
      text: 'Since version 18 a B-tree can also be used when the condition on a leading column is missing: the scan searches once for each distinct value of that column. This pays off only when there are few of them, a handful of countries but not 300,000 customers. The line `Index Searches` in the plan shows how many searches there were. It rescues some queries; it does not replace the right column order.',
    },
    { type: 'heading', text: 'Smaller and cleverer indexes' },
    {
      type: 'code',
      title: 'Four ways to index only what the query needs',
      code: `-- Partial: only the one order in a thousand that is still pending
CREATE INDEX orders_pending_idx ON orders (created_at) WHERE status = 'pending';

-- Covering: total_cents is stored in the leaves, but is not part of the sort key
CREATE INDEX orders_customer_created_idx ON orders (customer_id, created_at) INCLUDE (total_cents);

-- Expression: the query must use exactly the same expression
CREATE INDEX orders_lower_email_idx ON orders (lower(email));

-- GIN: many keys per row, for jsonb, arrays and full-text search
CREATE INDEX orders_attributes_idx ON orders USING gin (attributes jsonb_path_ops);
SELECT id FROM orders WHERE attributes @> '{"gift": true}';`,
    },
    {
      type: 'list',
      items: [
        'A **partial index** is used only if the planner can prove that the query’s condition implies the index’s. `status = \'pending\'` as a literal does; `status = $1` in a generic plan does not.',
        'A **covering index** allows an *index-only scan*, which skips the heap. It needs the **visibility map** to say that a page is visible to everybody, and that map is kept up by `VACUUM`. After many updates you see `Heap Fetches` in the plan, and the advantage shrinks.',
        'An **expression index** stores the result, so the function must be `IMMUTABLE`. After creating one, run `ANALYZE`: only then does the planner have statistics on the expression.',
        '**GIN** turns the structure round: for each key it lists the rows that contain it. It answers "contains" very quickly and is expensive to update, because one row brings many keys.',
      ],
    },
    { type: 'heading', text: 'Reading a plan' },
    {
      type: 'code',
      title: 'The queue query before and after the partial index (PostgreSQL 18)',
      code: `EXPLAIN (ANALYZE, BUFFERS)
SELECT id, customer_id, created_at FROM orders WHERE status = 'pending' ORDER BY created_at LIMIT 50;

 Limit  (actual time=904.780..904.800 rows=50.00 loops=1)
   ->  Sort  (actual time=904.780..904.800 rows=50.00 loops=1)
         Sort Key: created_at
         Sort Method: top-N heapsort
         ->  Seq Scan on orders  (cost=0.00..300000.00 rows=12000 width=16) (actual time=0.021..899.980 rows=12000.00 loops=1)
               Filter: (status = 'pending'::text)
               Rows Removed by Filter: 11988000
               Buffers: shared hit=150000

 Limit  (actual time=0.022..0.642 rows=50.00 loops=1)
   ->  Index Scan using orders_pending_idx on orders  (cost=0.56..212.72 rows=50 width=16) (actual time=0.021..0.642 rows=50.00 loops=1)
         Index Searches: 1
         Buffers: shared hit=53`,
    },
    {
      type: 'p',
      text: 'The Performance Lab teaches the details of `loops`, estimates and buffers. For indexes, ask four questions. Is the condition in `Index Cond` (it limits what is read) or in `Filter` (it throws away what was read)? How large is `Rows Removed by Filter`? Is there a `Sort` that the index could have made unnecessary? And how many `Buffers` were touched per row returned? Between an index scan and a sequential scan there is a third way, the **bitmap scan**: it first collects all row pointers from the index, sorts them by page, and then visits each heap page once. PostgreSQL likes it for a few hundred to many thousands of scattered rows. It loses the order of the index, so an `ORDER BY` needs a sort again.',
    },
    { type: 'heading', text: 'Why the planner ignores your index' },
    {
      type: 'p',
      text: 'The planner does not try plans out. It estimates how many rows each condition keeps (its **selectivity**) from statistics that `ANALYZE` collects from a sample: the most common values with their frequencies, the number of distinct values, and a histogram for the rest. You can read them in `pg_stats`. Then it adds up costs, in which one page read at random counts 4 (`random_page_cost`) and one read in sequence counts 1. For `status = \'delivered\'`, 95 % of the table, the index would lead to nearly every page anyway. The sequential scan wins, and rightly so.',
    },
    {
      type: 'table',
      head: ['What you find', 'Reason', 'What to do'],
      rows: [
        ['The condition keeps a large part of the table', 'A sequential scan really is cheaper', 'Nothing, or a covering index'],
        ['The estimated rows are far from the actual ones', 'Statistics are old, or too coarse for a skewed column', '`ANALYZE`; raise the target with `ALTER TABLE … ALTER COLUMN … SET STATISTICS`'],
        ['Two conditions that depend on each other, such as city and postcode', 'The planner multiplies their selectivities as if they were independent', '`CREATE STATISTICS … (dependencies)` on both columns, then `ANALYZE`'],
        ['A function or cast on the column', 'The index holds other values', 'An expression index, or rewrite the condition'],
        ['The index is not even a candidate', 'Wrong leading column, a partial condition that is not implied, or an index marked `INVALID`', 'Look at `\\d table`'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'An experiment, not a setting',
      text: '`SET enable_seqscan = off;` in your own session shows what the planner would do otherwise. If the index now appears, compare the two costs: the planner found it too expensive. If the plan is still a sequential scan, marked `Disabled: true`, no index can serve this query, and no cost setting will change that. If another index appears, yours may just be the more expensive one. Reset the option afterwards.',
    },
    { type: 'heading', text: 'What an index costs' },
    {
      type: 'p',
      text: 'Each `INSERT` writes an entry into every index. An `UPDATE` creates a new row version, as you saw in the lesson on MVCC, and normally that needs a new entry in **every** index too, even in those whose columns did not change. There is one important way out. If no indexed column changed, and the page has room for the new version, PostgreSQL makes a **HOT** update (heap-only tuple) and writes no index entry at all. (BRIN indexes are an exception: they do not prevent HOT.) A single index on a column that changes often, such as `status` or `updated_at`, takes this away from the whole table. Columns in `INCLUDE` and in the condition of a partial index count as well. Every entry also goes into the WAL, to the replicas and through `VACUUM`. So look for indexes that nobody reads (`idx_scan = 0` in `pg_stat_user_indexes`, on the replicas too), and for those whose columns are only the beginning of a longer index. Leave unique indexes alone: they enforce a rule even if no query reads them.',
    },
    { type: 'heading', text: 'Building an index while people work' },
    {
      type: 'p',
      text: 'A plain `CREATE INDEX` takes a lock that lets reads continue but blocks every write to the table until it is finished. `CREATE INDEX CONCURRENTLY` lets writes go on. In exchange it scans the table twice, waits for older transactions in between, and cannot run inside a transaction block, so tell your migration tool. If it fails (a timeout, a deadlock, a duplicate in a unique index) it leaves an index behind that is marked `INVALID`: queries ignore it, writes still have to maintain it.',
    },
    {
      type: 'code',
      title: 'Build online, and check the result',
      code: `SET statement_timeout = 0;          -- the build may take longer than any normal query
SET lock_timeout = 0;               -- it also waits for older transactions; a timeout there leaves an INVALID index
CREATE INDEX CONCURRENTLY orders_pending_idx ON orders (created_at) WHERE status = 'pending';

SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;   -- must return no rows

-- If it does: drop it and start again, or rebuild it in place
REINDEX INDEX CONCURRENTLY orders_pending_idx;`,
    },
    { type: 'heading', text: 'Replicas: copies that are a moment behind' },
    {
      type: 'p',
      text: 'In **streaming replication** a standby receives the primary’s WAL and replays it, so it has the same tables and the same indexes, byte for byte. It can answer read-only queries. By default this is **asynchronous**: `COMMIT` does not wait for the standby. If the primary is lost, the last moments may be missing on the promoted standby. The second consequence comes up every day. A user saves an address on the primary, the next page reads from a replica that is 300 ms behind, and the old address is back. Send reads that follow a write to the primary, or wait until the replica has replayed the position of your commit.',
    },
    {
      type: 'table',
      head: ['`synchronous_commit`, with a synchronous standby', '`COMMIT` returns when', 'What it buys'],
      rows: [
        ['`local`', 'the primary has flushed its WAL', 'Same as asynchronous: the standby may lack the last commits'],
        ['`remote_write`', 'the standby has written it, not yet flushed', 'Survives a crash of PostgreSQL on the standby'],
        ['`on` (default)', 'the standby has flushed it to disk', 'No acknowledged commit is lost while one of the two survives'],
        ['`remote_apply`', 'the standby has replayed it', 'In addition, a read on that standby sees the commit'],
      ],
    },
    {
      type: 'p',
      text: 'A single synchronous standby that goes down stops all commits, so name several and require one: `synchronous_standby_names = \'ANY 1 (s1, s2)\'`. Measure lag in `pg_stat_replication` on the primary: `replay_lag` as time, or `pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)` in bytes. Two traps. A **replication slot** keeps WAL for a standby that is away, until the disk is full, unless `max_slot_wal_keep_size` sets a limit. And a long query on a standby can be stopped with `canceling statement due to conflict with recovery`, because replay needs to remove rows that it still reads. A replica is not a backup either: it repeats a wrong `DELETE` within milliseconds.',
    },
    { type: 'heading', text: 'PgBouncer: many clients, few connections' },
    {
      type: 'p',
      text: 'Each PostgreSQL connection is a process of its own. The Performance Lab shows why a small number of busy connections is faster than a large one. When fifty pods each want a pool, put **PgBouncer** in between. In `transaction` mode a client gets a server connection only from `BEGIN` to `COMMIT`; hundreds of mostly idle clients share twenty connections (`default_pool_size`). The price: your next transaction may run on **another** connection, so everything that belongs to a session is gone.',
    },
    {
      type: 'table',
      head: ['In transaction mode', 'Works?', 'Instead'],
      rows: [
        ['`SET statement_timeout = …`', 'No, it stays on a connection that someone else gets next', '`SET LOCAL` inside the transaction, or a setting on the role'],
        ['`LISTEN`', 'No (`NOTIFY` does work)', 'One direct connection for the listener'],
        ['`pg_advisory_lock()`', 'No', '`pg_advisory_xact_lock()`'],
        ['Prepared statements of the driver', 'Yes, since PgBouncer 1.21 with `max_prepared_statements` above 0 (default 200 since 1.24)', 'With older versions, turn them off in the driver'],
        ['SQL `PREPARE`, temporary tables across transactions', 'No', '`ON COMMIT DROP`, or session mode'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where this building simplifies',
      text: 'The model behind the visualization, the lab and the challenge uses PostgreSQL’s default cost constants, but it has perfect statistics, spreads each customer’s rows evenly, knows no parallel workers and counts every page as found in memory. It also assumes that every non-HOT update adds one entry per index. The number of pages and the shape of a plan carry over to a real server; the milliseconds do not.',
    },
  ],
  check: [
    {
      question: 'Which index serves `WHERE tenant_id = $1 AND status = $2 AND created_at > $3` best?',
      options: ['`(created_at, tenant_id, status)`', 'Three separate indexes, one for each column', '`(tenant_id, created_at, status)`', '`(tenant_id, status, created_at)`'],
      answer: 3,
      explanation: 'The two equality columns come first and the range last, so all matches lie in one stretch. With the range earlier, the scan walks over rows of other statuses or even other tenants. PostgreSQL can combine separate indexes in a bitmap, but it reads much more to do so.',
    },
    {
      question: '`EXPLAIN` shows a sequential scan for `WHERE status = \'delivered\'` although there is an index on `status`. 95 % of the orders are delivered. What should you do?',
      options: ['Set `enable_seqscan = off` in `postgresql.conf`', 'Nothing about the index: reading the whole table is the cheaper plan here', 'Run `REINDEX`, because the index must be damaged', 'Lower `random_page_cost` until the index is used'],
      answer: 1,
      explanation: 'An index pays off when it leads to a small part of the table. Here nearly every page would be visited anyway, in an unfavourable order and with the index on top. If the query matters, a covering index or a prepared sum may help.',
    },
    {
      question: 'You add an index on `updated_at` to a table whose rows are updated constantly. Reads that do not use it stay the same, but writes become much more expensive. What is the main reason?',
      options: ['Updates change an indexed column, so they can no longer be HOT, and each one writes to every index of the table', 'The new index holds a lock on the table while it exists', 'The planner needs more time because there is one more index to consider', 'Timestamps compress badly in a B-tree'],
      answer: 0,
      explanation: 'Before, an update that touched no indexed column wrote no index entries at all. Now each update changes `updated_at`, and the new row version needs an entry in all indexes, not only in the new one.',
    },
    {
      question: 'Behind PgBouncer in transaction mode, a service runs `SET statement_timeout = \'2s\'` once after connecting. What happens?',
      options: ['It applies to all later transactions of this client', 'PgBouncer refuses the statement', 'It stays on whichever server connection ran it, so it hits other clients and is missing for this one', 'It applies to all clients until PgBouncer is restarted'],
      answer: 2,
      explanation: 'In transaction mode a client keeps its server connection only for one transaction. A session setting remains on that connection, which is handed to somebody else next. Use `SET LOCAL` in the transaction, or set the value on the role.',
    },
  ],
};
