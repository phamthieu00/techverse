import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A table that never overwrites anything' },
    {
      type: 'p',
      text: 'The first lesson of this building ended with table formats: a catalog points at metadata, metadata names snapshots, and a snapshot names its Parquet files. That design gives you atomic commits and time travel. It also means that **nothing is ever overwritten**. Every update, delete and compaction adds files, and the old ones stay until somebody removes them. A database cleans up after itself. An Iceberg table needs a maintenance plan. Behaviour and defaults here are those of Apache Iceberg 1.12 with Spark.',
    },
    {
      type: 'stack',
      title: 'From the table name to the rows',
      layers: [
        { label: 'Catalog', detail: 'Maps lake.orders to the current metadata file (one pointer, swapped atomically)', tone: 'primary' },
        { label: 'Metadata file', detail: 'Schemas, partition specs, properties, list of snapshots (00042-….metadata.json)', tone: 'accent' },
        { label: 'Manifest list', detail: 'One per snapshot: its manifests with the range of partitions in each (snap-….avro)', tone: 'accent' },
        { label: 'Manifests', detail: 'Lists of files with partition, row count, and min/max per column (….avro)', tone: 'accent' },
        { label: 'Data and delete files', detail: 'The rows, and notes about rows to skip (….parquet)', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'A query plans from the top. The manifest list rules out whole manifests, the manifests rule out files, and only then does the engine open Parquet. There is no `LIST` call on the bucket. The price is metadata that grows with every commit and every file, so a table with a million small files is slow before the first row is read.',
    },
    { type: 'heading', text: 'Partitions the reader does not have to know' },
    {
      type: 'p',
      text: 'With Hive-style folders a query had to filter on `dt`, and a filter on `event_time` read everything. Iceberg stores the **transform** instead: "partitioned by the day of `order_time`". The engine derives the partition filter from the ordinary predicate, which is called **hidden partitioning**. Because the layout is only metadata, you can change it later. That is **partition evolution**: old files keep the old layout, new files get the new one, and each part is planned with its own filter.',
    },
    {
      type: 'code',
      title: 'Hidden partitioning, and a change of mind (Spark SQL with the Iceberg extensions)',
      code: `CREATE TABLE lake.orders (order_id BIGINT, customer_id BIGINT,
                          status STRING, amount DECIMAL(12,0), order_time TIMESTAMP)
USING iceberg
PARTITIONED BY (months(order_time));

-- prunes to one month, although no partition column is named
SELECT sum(amount) FROM lake.orders
WHERE order_time >= TIMESTAMP '2026-04-01' AND order_time < TIMESTAMP '2026-04-08';

-- the table has grown: use days from now on; no file is rewritten
ALTER TABLE lake.orders REPLACE PARTITION FIELD order_time_month WITH days(order_time);`,
    },
    { type: 'heading', text: 'Two ways to change a row' },
    {
      type: 'table',
      head: ['', 'Copy-on-write (default)', 'Merge-on-read'],
      rows: [
        ['An update writes', 'Every file that holds a changed row, in full', 'A small delete file plus the new rows'],
        ['A read opens', 'Data files only', 'Data files and their delete files'],
        ['Suits', 'Rare, large changes; many readers', 'Frequent, small changes such as CDC'],
        ['Without care', 'Old copies pile up in the history', 'Delete files pile up and slow every reader'],
        ['Set with', 'write.delete.mode, write.update.mode, write.merge.mode', 'The same three; needs format version 2 or newer'],
      ],
    },
    {
      type: 'p',
      text: 'Think of a MERGE that touches one row in each of a hundred files, once an hour. Copy-on-write reads and writes all hundred files 24 times a day. Merge-on-read writes a few kilobytes each time and leaves the work for later. "Later" is a compaction job, and choosing merge-on-read without one only moves the bill to the readers.',
    },
    { type: 'heading', text: 'The four chores' },
    {
      type: 'code',
      title: 'A nightly plan for a table partitioned by day',
      code: `-- 1. Merge small files and apply delete files, only where nobody writes any more
CALL lake_cat.system.rewrite_data_files(
  table => 'lake.orders',
  where => 'order_time >= TIMESTAMP "2026-04-13 00:00:00" AND order_time < TIMESTAMP "2026-04-14 00:00:00"');

-- 2. Forget old snapshots, and delete files only they needed
CALL lake_cat.system.expire_snapshots(
  table => 'lake.orders', older_than => TIMESTAMP '2026-04-07 00:00:00', retain_last => 50);

-- 3. Delete files that no snapshot ever named (weekly is often enough)
CALL lake_cat.system.remove_orphan_files(
  table => 'lake.orders', older_than => TIMESTAMP '2026-04-11 00:00:00', dry_run => true);

-- 4. Regroup metadata if planning is slow
CALL lake_cat.system.rewrite_manifests('lake.orders');`,
    },
    {
      type: 'list',
      items: [
        '**Compaction** aims at 512 MB per file. The default strategy, bin-pack, picks files below 75% or above 180% of that size, and rewrites a group when it has at least five files, or at least two that together exceed the target size. A file of good size with a few deleted rows is not picked, unless you set `delete-file-threshold` or the deleted share reaches `delete-ratio-threshold` (0.3).',
        '**Compaction frees nothing.** Older snapshots still name the small files, so the bucket grows until those snapshots expire. Expiry is the step that deletes. Without arguments it keeps 5 days and at least 1 snapshot.',
        '**Orphans** are files a crashed job wrote and never committed. Expiry cannot see them, because no snapshot ever named them.',
        '**Metadata files** are kept too: one per commit. For a streaming table set `write.metadata.delete-after-commit.enabled=true`; it is off by default, and keeps the last 100 when on.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'An orphan and a file being written look the same',
      text: 'A backfill that writes for six hours has six hours of files that no snapshot names yet. If the orphan cleaner uses an age limit of one hour, it deletes them, the backfill commits, and the table now names files that do not exist. No snapshot can repair that. Keep the limit well above your longest write. The default is 3 days, and the Spark procedure refuses anything below 24 hours.',
    },
    { type: 'heading', text: 'Many writers, no locks' },
    {
      type: 'sequence',
      title: 'Compaction against a MERGE on the same partition',
      actors: ['Compaction', 'Catalog', 'MERGE job'],
      messages: [
        { from: 0, to: 1, label: 'read snapshot 7', note: 'plans to replace files A and B' },
        { from: 2, to: 1, label: 'read snapshot 7' },
        { from: 2, to: 1, label: 'commit 8: A replaced by A2' },
        { from: 1, to: 2, label: 'accepted' },
        { from: 0, to: 1, label: 'commit on top of 7', note: 'pointer has moved' },
        { from: 1, to: 0, label: 'refused' },
        { from: 0, to: 0, label: 'is A still in the table?', note: 'no: give up' },
      ],
    },
    {
      type: 'p',
      text: 'Commits are **optimistic**. Each writer works alone and tries to swap the catalog pointer at the end. If somebody else was faster, it checks whether its assumptions still hold. An append assumes nothing and simply tries again, up to 4 times by default (`commit.retry.num-retries`). A compaction assumes that its input files are still there. If a MERGE replaced one of them, a retry cannot help, because writing the old rows back would undo the update. So plan around it: compact partitions that are closed, or set `partial-progress.enabled=true` so that a large rewrite commits in groups and a conflict costs one group.',
    },
    {
      type: 'code',
      title: 'How long is the past? Time travel, a tag for the auditor, and the way back',
      code: `SELECT count(*) FROM lake.orders TIMESTAMP AS OF '2026-04-13 18:00:00';
SELECT committed_at, snapshot_id, operation FROM lake.orders.snapshots;

-- keep one state for longer than all others
ALTER TABLE lake.orders CREATE TAG \`month-end-2026-03\` AS OF VERSION 5781947118336215154 RETAIN 400 DAYS;
SELECT sum(amount) FROM lake.orders VERSION AS OF 'month-end-2026-03';

-- undo a bad load: the table points at an older snapshot again
CALL lake_cat.system.rollback_to_snapshot('lake.orders', 5781947118336215154);`,
    },
    {
      type: 'p',
      text: 'Retention is a trade between three wishes: undo a mistake, read an old state, and pay for little storage. Keep ordinary snapshots for as long as it takes you to notice a bad load, often a week. Do not stretch that for the one state an auditor needs; **tag** it. A tag keeps exactly one snapshot and its files alive. The same power makes a forgotten tag or branch expensive, so give it a `RETAIN` and look at `lake.orders.refs` now and then. When a person must be erased, a DELETE is only the start: the rows are gone when the files are rewritten **and** every snapshot that names the old files, tagged ones included, has expired.',
    },
    { type: 'heading', text: 'Different zones, different care' },
    {
      type: 'table',
      head: ['Zone', 'What is in it', 'How it is loaded', 'Care'],
      rows: [
        ['Raw', 'Data as it arrived, append only, schema applied when reading', 'Streaming, many small commits', 'Compact closed days; keep the data long, the snapshots short'],
        ['Staging', 'Cleaned, typed, one row per key', 'Hourly MERGE, often from CDC', 'Merge-on-read plus nightly compaction'],
        ['Curated', 'Tables for reports, agreed with their users', 'Batch, once a day', 'Copy-on-write; tag the states that are reported'],
      ],
    },
    {
      type: 'p',
      text: 'Batch and streaming loads differ mostly in how often they commit. A commit every minute makes 1,440 snapshots and at least as many files a day; one every ten minutes makes 144. Ask how fresh the data must really be before you pay for the difference. The zones also give you a way back: as long as raw is complete, staging and curated can be built again.',
    },
  ],
  check: [
    {
      question: 'Compaction runs every night and succeeds. Queries are fast, but the bucket keeps growing much faster than the data. What is the most likely reason?',
      options: ['The compacted files are too large', 'The catalog keeps every version of the pointer', 'Old snapshots are never expired, so all replaced files are still needed', 'Compaction writes Parquet without compression'],
      answer: 2,
      explanation: 'A rewrite adds files and removes none. The replaced files are deleted only when no remaining snapshot names them, which is what `expire_snapshots` takes care of.',
    },
    {
      question: 'A nightly `rewrite_data_files` on today\'s partition fails with a conflict almost every time, while a MERGE updates that partition every few minutes. What helps?',
      options: ['Compact only partitions the MERGE no longer changes', 'Raise `commit.retry.num-retries` to 50', 'Expire snapshots before compacting', 'Give the compaction job more memory'],
      answer: 0,
      explanation: 'Each retry finds the same thing: a file it wants to replace has been replaced already. Retries solve a race for the pointer, not a broken assumption. More memory makes the job shorter at best.',
    },
    {
      question: 'Why is `remove_orphan_files` with an age limit of one hour dangerous?',
      options: ['It also removes delete files that are in use', 'It expires snapshots younger than one hour', 'It rewrites the manifests while queries read them', 'It can delete files that a running job has written but not yet committed'],
      answer: 3,
      explanation: 'Until the commit, files of a running write look exactly like leftovers of a crashed one. Only their age tells them apart, so the limit must exceed the longest write.',
    },
    {
      question: 'A table was partitioned by month. You replace that partition field with days. What happens to last year\'s files?',
      options: ['They are rewritten in the background', 'They stay as they are and are planned with the monthly layout', 'They can no longer be pruned until compaction runs', 'Queries on them must name the old partition column'],
      answer: 1,
      explanation: 'Partition evolution changes metadata only. Iceberg remembers which spec wrote each file and derives a filter for each layout from the same predicate.',
    },
  ],
};
