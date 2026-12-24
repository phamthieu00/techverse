import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Moving data is the easy part' },
    {
      type: 'p',
      text: 'A pipeline copies data from the systems that produce it to the tables where people analyse it. Three verbs describe the work: **extract** the data from its source, **transform** it into a clean and consistent shape, and **load** it where it will be queried. Copying rows is rarely what goes wrong. What makes a pipeline trustworthy is what happens on the bad days: a task that crashes halfway, a run that is retried, a source that changes shape without telling anyone.',
    },
    {
      type: 'table',
      head: ['', 'ETL', 'ELT'],
      rows: [
        ['Where the transform runs', 'In the pipeline, before loading', 'Inside the warehouse, after loading'],
        ['What arrives first', 'Only cleaned, modelled data', 'A raw copy of the source'],
        ['Fits best when', 'Data must be reduced or masked before it may be stored', 'The warehouse is cheap to scale and SQL can do the modelling'],
        ['Fixing a wrong transform', 'Extract from the source again', 'Re-run the SQL over the raw copy'],
      ],
    },
    {
      type: 'stack',
      title: 'The zones a batch passes through',
      layers: [
        { label: 'Serving', detail: 'Dashboards and reports read only from here', tone: 'accent' },
        { label: 'Curated', detail: 'Fact and dimension tables, checked and documented', tone: 'good' },
        { label: 'Staging', detail: 'Deduplicated and typed, waiting for the quality checks', tone: 'primary' },
        { label: 'Raw', detail: 'Exactly what the source sent; never edited', tone: 'muted' },
      ],
    },
    {
      type: 'terms',
      items: [
        {
          term: 'Batch window',
          definition: 'The slice of time one run is responsible for, such as a single day. A run is identified by its window, not by when it happens to start, so a retry processes the same slice.',
        },
        {
          term: 'Incremental load',
          definition: 'Reading only the rows that changed inside the window, usually by filtering on a column such as `updated_at`, instead of copying the whole table every time.',
        },
        {
          term: 'Idempotency',
          definition: 'Running the same step twice leaves the same result as running it once. It is what makes retries and backfills safe.',
        },
        {
          term: 'Schema drift',
          definition: 'The source changes shape — a column is renamed, added or retyped — while the pipeline still expects the old one.',
        },
        {
          term: 'Quarantine',
          definition: 'A place where a rejected batch is kept, together with the reason it was rejected, so that it can be inspected without ever being published.',
        },
      ],
    },
    {
      type: 'code',
      title: 'An idempotent daily load',
      code: `-- Running this twice for the same day leaves the same rows as running it once.
BEGIN;

DELETE FROM analytics.fact_orders
WHERE order_date = DATE '2026-03-14';

INSERT INTO analytics.fact_orders
SELECT * FROM staging.orders_clean
WHERE order_date = DATE '2026-03-14';

COMMIT;

-- A plain INSERT without the DELETE would double the day on every retry.`,
    },
    {
      type: 'list',
      items: [
        '**Schema**: the columns and types that arrived are the ones the contract promises.',
        '**Volume**: the row count is close to what a normal day brings; a batch that is empty or ten times too large is suspicious.',
        '**Keys**: the primary key is unique and never NULL.',
        '**Values**: required columns are filled in and numbers fall inside a sensible range.',
        '**Freshness**: the newest row is as recent as it should be.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Fail closed',
      text: 'When a check fails, stop before the load, quarantine the batch and alert a person. A dashboard that is one day behind is visibly stale and easy to repair with a re-run. A dashboard fed with wrong numbers looks perfectly healthy, and people make decisions with it.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Check before you publish',
      text: 'Write the transformed batch to a staging table first, audit it there, and only then publish it to the table that analysts query. A transform can finish without any error and still produce nonsense; the checks are what turn "the job succeeded" into "the data is right".',
    },
  ],
  check: [
    {
      question: 'What is the essential difference between ETL and ELT?',
      options: [
        'ETL works on batches, while ELT works only on streams',
        'ELT skips the transformation step entirely',
        'Where the transform happens: before the data is loaded, or inside the warehouse after a raw copy has been loaded',
        'ETL is for small datasets and ELT is for large ones',
      ],
      answer: 2,
      explanation: 'Both extract, transform and load. ETL shapes the data in the pipeline and loads only the result; ELT lands a raw copy first and transforms it with the warehouse’s own engine, which keeps the raw data available for re-processing.',
    },
    {
      question: 'A daily load crashes halfway and the scheduler retries it. Which property keeps the day from being counted twice?',
      options: [
        'Idempotency: the load replaces or merges the day’s rows instead of appending them',
        'A longer timeout on the load task',
        'Running the load at a quieter time of night',
        'Compressing the raw files',
      ],
      answer: 0,
      explanation: 'An idempotent step can run any number of times and leave the same result. Deleting and re-inserting the partition, or merging by key, makes a retry harmless; a plain append would add the rows again.',
    },
    {
      question: 'Before the load, a check finds that `amount` is NULL in every row of today’s batch. What should the pipeline do?',
      options: [
        'Load the batch anyway so that the dashboard stays up to date',
        'Replace the NULLs with 0 and load',
        'Delete the raw file and wait for tomorrow’s run',
        'Stop before the load, quarantine the batch, alert someone, and leave yesterday’s data in place',
      ],
      answer: 3,
      explanation: 'Failing closed keeps wrong numbers out of the tables people trust. The dashboard is a day behind, which is obvious and fixable; the raw file and the quarantined batch stay available, so the run can be repeated once the cause is repaired.',
    },
  ],
};
