import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'In a lake, the files are the table' },
    {
      type: 'p',
      text: 'A data lake is object storage — Amazon S3, Google Cloud Storage, Azure Blob Storage — holding files that query engines such as Trino, Athena or Spark read directly. Object storage is cheap and durable, but it is not a file system. There are no directories, only keys such as `events/dt=2026-03-14/part-00000.snappy.parquet`; a "folder" is just a shared prefix. Finding files means calling `ListObjectsV2`, which returns at most 1,000 keys per request. An object is written whole and replaced whole, and there is no rename: moving an object is a copy followed by a delete. S3 has been strongly consistent since December 2020, so a LIST after a PUT sees the new object, but there is still no transaction that spans more than one object. Nearly everything in this building follows from those few facts.',
    },
    {
      type: 'table',
      head: ['', 'CSV', 'JSON Lines', 'Avro', 'Parquet'],
      rows: [
        ['Layout', 'Rows of text', 'One JSON object per line', 'Binary rows in blocks', 'Binary columns in row groups'],
        ['Schema travels with the file', 'No, not even types', 'Field names only', 'Yes, in the header', 'Yes, in the footer'],
        ['Read 3 of 18 columns', 'Parse every byte', 'Parse every byte', 'Decode every row', 'Read only those 3 column chunks'],
        ['Skip data without reading it', 'No', 'No', 'No', 'Yes: min/max per row group and column'],
        ['Best at', 'Exchange with people and spreadsheets', 'Raw API payloads, logs', 'Record streams, e.g. Kafka', 'Analytical queries'],
      ],
    },
    {
      type: 'stack',
      title: 'Inside one Parquet file',
      layers: [
        { label: 'PAR1', detail: '4-byte magic number at the start', tone: 'muted' },
        { label: 'Row group 0', detail: 'One column chunk per column, each split into pages of about 1 MiB', tone: 'primary' },
        { label: 'Row group 1 … n', detail: 'The Java writer (parquet-mr) aims for about 128 MiB per row group by default', tone: 'primary' },
        { label: 'Footer', detail: 'Schema, row-group offsets, and min, max and null count for every column chunk', tone: 'accent' },
        { label: 'Footer length + PAR1', detail: 'The last 8 bytes, so a reader can find the footer with one ranged GET', tone: 'muted' },
      ],
    },
    {
      type: 'terms',
      items: [
        {
          term: 'Hive-style partitioning',
          definition: 'Encoding a column’s value in the key, as in `dt=2026-03-14/`. The metastore records each partition and its location; the files inside are whatever a LIST of that location returns.',
        },
        {
          term: 'Partition pruning',
          definition: 'Skipping whole partitions before any object is listed, because the WHERE clause names the partition column. A filter on another column, even one that is perfectly correlated such as `event_time`, cannot prune.',
        },
        {
          term: 'Schema-on-read',
          definition: 'The files are stored as they arrive and a schema is applied when they are read. Loading never fails on a bad shape; reading may, or may quietly return NULL.',
        },
        {
          term: 'Small-files problem',
          definition: 'Many tiny objects cost more than their bytes: each one is a LIST entry, a GET for its footer, a task to schedule and a row in a metastore or manifest. Engines do best with objects of roughly 128 MiB to 1 GiB.',
        },
        {
          term: 'Compaction',
          definition: 'Rewriting many small files of a partition into a few large ones. It changes the files, never the rows.',
        },
        {
          term: 'Table format',
          definition: 'Apache Iceberg, Delta Lake or Apache Hudi: metadata files that list exactly which data files make up each version of a table, so that a change is published by one atomic commit instead of by adding and deleting objects one at a time.',
        },
      ],
    },
    {
      type: 'code',
      title: 'A Hive-style table on S3, as Athena or Hive defines it',
      code: `s3://lake/events/
├── dt=2026-03-13/
│   ├── part-00000.snappy.parquet      256 MiB
│   └── part-00001.snappy.parquet      256 MiB
└── dt=2026-03-14/
    └── part-00000.snappy.parquet      256 MiB

-- The table is a schema plus a location. Nothing is loaded.
CREATE EXTERNAL TABLE lake.events (
  event_id   string,
  user_id    bigint,
  event_type string,
  country    string,
  event_time timestamp
)
PARTITIONED BY (dt string)
STORED AS PARQUET
LOCATION 's3://lake/events/';

-- A new dt=... prefix is invisible until it is registered:
MSCK REPAIR TABLE lake.events;
-- or, cheaper for one day:
ALTER TABLE lake.events ADD PARTITION (dt = '2026-03-15');

-- Pruned: only 7 partitions are listed and read.
SELECT count(*) FROM lake.events
WHERE dt BETWEEN '2026-03-08' AND '2026-03-14';

-- Not pruned: every partition is listed and every footer opened,
-- although the min/max of event_time still skips most row groups.
SELECT count(*) FROM lake.events
WHERE event_time >= TIMESTAMP '2026-03-08 00:00:00';`,
    },
    {
      type: 'p',
      text: 'Choose partition columns by how the data is queried and how much of it there is. A daily `dt` partition with a few files of a few hundred MiB each is the common case for event data. Partitioning by hour when a day is only a gigabyte produces 24 small files a day; partitioning by a high-cardinality column such as `user_id` produces millions of partitions with a few kilobytes in each, which the metastore and every query planner then have to enumerate.',
    },
    {
      type: 'list',
      items: [
        '**Add a column at the end**: safe in every format. Old files have no such column and return NULL for it.',
        '**CSV is matched by position**: insert a column in the middle and every later column silently shifts by one, so values land under the wrong names.',
        '**Parquet in a Hive table is matched by name** (Athena’s default): rename `country` to `country_code` and every older file returns NULL for the new name.',
        '**Change a type**: widening `int` to `bigint` is usually accepted; most other changes fail at read time with errors such as `HIVE_BAD_DATA: Field amount\'s type INT64 in parquet is incompatible with type string defined in table schema`.',
        '**Iceberg tracks columns by ID, not by name or position**: rename, drop and reorder are metadata-only changes, and old files keep working.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Streaming writes small files',
      text: 'An ingest job that flushes every few minutes — Spark Structured Streaming, Kafka Connect’s S3 sink, Amazon Data Firehose — writes a new object on each flush, whether it holds 3 GiB or 3 KiB. Left alone, a quiet table ends up with hundreds of objects a day, and every query pays to list and open them. Plan a compaction job from the start, and run it on partitions that are no longer being written to.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Why table formats exist',
      text: 'In a plain Hive table, compaction must write the new files and then delete the old ones, and a reader that lists the prefix between those two steps sees both. Iceberg and Delta Lake avoid this by never asking readers to LIST. Iceberg keeps a pointer in a catalog to the current metadata file, which leads to a snapshot, its manifests and an exact list of data files; a commit writes new metadata and swaps the pointer atomically. Delta Lake appends a numbered JSON file such as `_delta_log/00000000000000000042.json` and writes a Parquet checkpoint every 10 commits. Both give atomic commits, time travel and schema evolution. This building shows the idea, not each format’s exact file layout.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'What the lab simplifies',
      text: 'The lab’s numbers come from a small cost model: a fixed size per day for each format, fixed engine concurrency, and Parquet assumed to compress small files as well as large ones, which in reality it does not. Real engines also cache listings and footers. The proportions are realistic; the exact seconds are not.',
    },
  ],
  check: [
    {
      question: 'A table is partitioned by `dt`. A query filters only on `event_time >= TIMESTAMP \'2026-03-08 00:00:00\'`. What does the engine do?',
      options: [
        'It reads only the partitions from 8 March onwards, because event_time and dt always agree',
        'It lists every partition and opens every file, though Parquet statistics may still skip row groups outside the range',
        'It rejects the query because the partition column is missing from the WHERE clause',
        'It reads only the metastore, because the answer is a count',
      ],
      answer: 1,
      explanation: 'Pruning only works on a predicate over the partition column. The engine does not know that event_time and dt are correlated, so it must consider every partition; footer statistics can avoid reading most data, but every object is still listed and opened. Add the `dt` filter as well.',
    },
    {
      question: 'Why does `SELECT country, count(*) … WHERE event_type = \'purchase\'` read so much less from Parquet than from gzipped JSON?',
      options: [
        'Parquet files are always smaller than gzipped JSON',
        'Parquet is stored in the metastore and JSON is not',
        'Parquet stores each column separately, so only the needed column chunks are fetched, and its footer statistics let whole row groups be skipped',
        'JSON must be converted to CSV before it can be queried',
      ],
      answer: 2,
      explanation: 'A row format forces the reader to decompress and parse every field of every row. Parquet’s columnar layout and per-row-group statistics let the reader fetch a few column chunks with ranged GETs and skip the rest.',
    },
    {
      question: 'A streaming job writes one Parquet file per partition every minute. Queries are getting slower although the data volume is flat. What is the usual fix?',
      options: [
        'Switch the files to CSV, which is faster to parse',
        'Partition the table by minute as well',
        'Add more partitions so each holds fewer files',
        'Compact each closed partition into a few files of roughly 128 MiB to 1 GiB',
      ],
      answer: 3,
      explanation: 'The cost is per object: LIST entries, footer reads, task scheduling. Compaction rewrites the many small files into a few large ones without changing any row. Finer partitions make the problem worse, not better.',
    },
    {
      question: 'What does a table format such as Iceberg add on top of Parquet files in object storage?',
      options: [
        'Metadata that lists exactly which files make up each snapshot, so a change becomes visible through one atomic commit',
        'A faster compression codec than Snappy',
        'A server that holds the data in memory',
        'Automatic conversion of CSV files into Parquet',
      ],
      answer: 0,
      explanation: 'Object storage cannot replace several objects in one step. A table format moves the definition of "which files are in the table" into metadata, and a commit swaps that metadata atomically. Readers see the old snapshot or the new one, never a mixture.',
    },
  ],
};
