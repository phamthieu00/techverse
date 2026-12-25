import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A warehouse is a pile of SELECT statements' },
    {
      type: 'p',
      text: 'The first lesson in this building designed the tables. This one is about building them every night, in the right order, with proof that they are correct. **dbt** (data build tool) does the T of ELT: the raw data is already in the warehouse, and every table derived from it is a **model**, one `.sql` file with one `SELECT`. You never write `CREATE TABLE` or `INSERT`. dbt wraps your query in the right statement, runs it, and keeps the project in git, so a change to a mart is reviewed like any other code. Everything here is for dbt Core 1.12, the current stable release of the v1 line. dbt 2.0 came out in September 2026; the ideas are the same, some commands differ.',
    },
    {
      type: 'stack',
      title: 'Layers of a dbt project, from the reader down to the source',
      layers: [
        { label: 'marts/', detail: '`fct_orders`, `dim_customers`: the facts and dimensions people query. Tables or incremental models', tone: 'primary' },
        { label: 'intermediate/', detail: '`int_order_refunds`: one step of logic that several marts share. Views or ephemeral', tone: 'accent' },
        { label: 'staging/', detail: '`stg_orders`: one model per source table. Rename, cast, convert time zones, nothing else. Views', tone: 'good' },
        { label: 'sources', detail: '`raw.orders`: loaded by another tool, declared in YAML, never changed by dbt', tone: 'muted' },
      ],
    },
    {
      type: 'code',
      title: 'One staging model, and one mart that uses it',
      code: `-- models/staging/stg_orders.sql
select
    id                             as order_id,
    customer                       as customer_id,
    cast(total as numeric(12, 0))  as amount,
    created_at                     as ordered_at,
    updated_at
from {{ source('shop', 'orders') }}

-- models/marts/fct_orders.sql
select o.order_id, o.customer_id, o.ordered_at, o.updated_at,
       o.amount - r.refunded_amount as net_amount
from {{ ref('stg_orders') }} as o
join {{ ref('int_order_refunds') }} as r using (order_id)`,
    },
    {
      type: 'p',
      text: '`ref()` does two jobs. It fills in the real name of the table, which is `analytics.stg_orders` in production and `dev_linh.stg_orders` on Linh\'s laptop, so nobody develops on production tables. And it declares a dependency. From all `ref()` and `source()` calls dbt builds a graph without cycles (a DAG) and works out the order, what can run in parallel, and what is affected by a change. A table name written by hand works too, and silently removes that edge from the graph. The same graph is your **lineage**: `dbt docs generate` turns it into a website together with the descriptions from the YAML files, and `dbt ls --select +mart_revenue` lists everything a mart depends on.',
    },
    { type: 'heading', text: 'Materialization, and how incremental models drift' },
    {
      type: 'table',
      head: ['`materialized`', 'dbt creates', 'You pay', 'Use it for'],
      rows: [
        ['`view` (the default)', 'A view, always current', 'On every read', 'Staging, light logic, small data'],
        ['`table`', 'A new table on every run', 'The whole build on every run', 'Marts that dashboards read'],
        ['`incremental`', 'A table that later runs add to or change', 'Only the rows you select, plus the merge', 'Large facts where a full build is too slow or too dear'],
        ['`ephemeral`', 'Nothing: the SQL is pasted into its children', 'As part of the child', 'A small shared step. You cannot query it while debugging'],
      ],
    },
    {
      type: 'p',
      text: 'Move down this list only when you have to. A `table` is replaced completely, so it cannot be wrong for long: whatever happened yesterday, tonight\'s build starts from the source. An incremental model gives up exactly this property. It is a cache of its source, and you are the one who writes the invalidation.',
    },
    {
      type: 'code',
      title: 'models/marts/orders_incremental.sql: a key and a lookback',
      code: `{{ config(materialized='incremental', unique_key='order_id', on_schema_change='append_new_columns') }}

select * from {{ ref('stg_orders') }}
{% if is_incremental() %}
where updated_at > (select max(updated_at) - interval '3 days' from {{ this }})
{% endif %}`,
    },
    {
      type: 'p',
      text: '`is_incremental()` is true when the table already exists, the model is configured as incremental, and `--full-refresh` was not passed. Then the filter applies, and `{{ this }}` is the table as the last run left it. `unique_key` decides what happens to a row whose key is already there: with it the row is replaced (through `MERGE`, or delete and insert, depending on the warehouse and the `incremental_strategy`), without it the row is simply added again. The key must not contain `NULL`, because `NULL` never matches and every run inserts the row once more.',
    },
    {
      type: 'table',
      head: ['The source does this', 'What the simple filter does', 'What helps'],
      rows: [
        ['A row changes and `updated_at` moves', 'Catches it, if you filter on `updated_at` and not on `created_at`', '`unique_key`, so that the old version is replaced'],
        ['A row arrives late with an old timestamp', 'Never sees it', 'A lookback longer than the usual delay, or a filter on the time of **loading**'],
        ['A row is deleted', 'Keeps it forever', 'Soft deletes in the source, CDC (see the ETL Factory), or a full refresh'],
        ['A **joined** table changes, the main row does not', 'Never sees it', 'A condition for each input that can change'],
        ['You change the logic of the model', 'New rows get the new logic, old rows keep the old', '`dbt run --full-refresh --select fct_orders+`'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Green runs, wrong table',
      text: 'None of these cases makes a run fail, and `unique` and `not_null` pass in all of them, because every row that **is** in the table looks fine. Treat drift as certain and plan for it: a full refresh as often as you can afford one, and a test that compares the totals of the model with those of its source. For large event tables, look at the `microbatch` strategy (dbt 1.9 and later). It processes one period at a time, by default reprocesses the previous one as well, and can rebuild a range of days with `--event-time-start` and `--event-time-end`.',
    },
    { type: 'heading', text: 'Snapshots: type 2 history without writing it yourself' },
    {
      type: 'code',
      title: 'snapshots/customers.yml, run by dbt snapshot or dbt build',
      code: `snapshots:
  - name: customers_history
    relation: source('crm', 'customers')
    config:
      unique_key: customer_id
      strategy: timestamp          # or: check, with check_cols: [city, segment]
      updated_at: updated_at
      hard_deletes: invalidate     # default: ignore
      dbt_valid_to_current: "to_date('9999-12-31', 'YYYY-MM-DD')"   # default: NULL`,
    },
    {
      type: 'p',
      text: 'This produces the type 2 dimension from the first lesson: one row per version, with `dbt_valid_from`, `dbt_valid_to` and `dbt_scd_id` as the key of the version. `dbt_valid_to` equals the next version\'s `dbt_valid_from`, so join with `>=` and `<`, never with `BETWEEN`. Two limits matter. A snapshot sees the source only when it runs: a customer who moves twice between two runs leaves one version, not two. And it is the one thing in the project that **cannot be rebuilt**, since the old values exist nowhere else. dbt ignores `--full-refresh` for snapshots for that reason. Put them in a schema of their own that few people may write to.',
    },
    { type: 'heading', text: 'Four kinds of check, and slim CI' },
    {
      type: 'table',
      head: ['Check', 'Question it answers', 'When it runs'],
      rows: [
        ['**Generic data test**: `unique`, `not_null`, `accepted_values`, `relationships`', 'Do the rows in this table obey a rule?', 'After the model is built'],
        ['**Singular data test**: a query in `tests/`', 'Does something specific hold, such as "the last 90 days match the source"? Any row it returns is a failure', 'After the model is built'],
        ['**Unit test**: `given` rows, `expect` rows', 'Is my SQL logic right, for the edge cases I thought of?', 'Before the model is built, with invented data'],
        ['**Contract**: `contract: {enforced: true}` with a `data_type` for every column', 'Does the model still return the columns others rely on?', 'Before the model is built; a mismatch stops it'],
      ],
    },
    {
      type: 'code',
      title: 'models/marts/fct_orders.yml',
      code: `models:
  - name: fct_orders
    columns:
      - name: order_id
        data_tests: [unique, not_null]
      - name: customer_id
        data_tests:
          - relationships:
              arguments: {to: ref('dim_customers'), field: customer_id}
unit_tests:
  - name: a_late_order_is_selected
    model: orders_incremental
    overrides:
      macros: {is_incremental: true}
    given:
      - input: ref('stg_orders')
        rows: [{order_id: 7, updated_at: 2026-03-08}]
      - input: this
        rows: [{order_id: 1, updated_at: 2026-03-10}]
    expect:                        # the rows to be merged, not the final table
      rows: [{order_id: 7, updated_at: 2026-03-08}]`,
    },
    {
      type: 'p',
      text: 'Use `dbt build`, not `dbt run` followed by `dbt test`. `build` tests each model right after it is built and skips everything below a failure, so marts below the failure keep yesterday\'s correct data (a model that fails its own test has already been replaced). A test can be softened with `severity: warn` or `error_if: ">100"`, but a warning that nobody reads is not a test. One check is missing from `build`: whether the source is up to date at all. Declare `freshness` with `warn_after` and `error_after` on the source, and run `dbt source freshness` as the first step of the job. Otherwise a loader that died on Friday gives you three days of green builds over the same old rows.',
    },
    {
      type: 'code',
      title: 'The check on a pull request',
      code: `# manifest.json of the last production run is in prod-artifacts/
$ dbt clone --state prod-artifacts/ \\
    --select state:modified+,config.materialized:incremental,state:old
$ dbt build --select state:modified+ --defer --state prod-artifacts/`,
    },
    {
      type: 'p',
      text: '`target/manifest.json` describes the whole project. `state:modified` compares yours with the one from production, and the `+` adds everything downstream. `--defer` handles the parents that were not selected: if they do not exist in the schema of the pull request, `ref()` points to production. So two changed models are tested on real data in minutes. The trap is the incremental model. In the empty schema it does not exist, `is_incremental()` is false, and CI tests only the full build. The branch that runs every night is first executed in production. `dbt clone` closes the gap on warehouses with zero-copy clones, such as Snowflake, BigQuery and Databricks. Elsewhere it creates a view, and a unit test with `is_incremental: true` is the better protection.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the simulations simplify',
      text: 'Time moves in whole days, the shop has twenty orders a day, and cost is counted as days of data read. A real filter saves money only if the source is partitioned or clustered by the column you filter on; otherwise the warehouse reads everything and then discards most of it. The `MERGE` itself is treated as free, although on a large table it often costs more than the `SELECT`. `incremental_predicates` can limit the part of the target that it scans.',
    },
  ],
  check: [
    {
      question: 'An incremental model filters with `created_at > (select max(created_at) from {{ this }})` and has a correct `unique_key`. Orders are often refunded a few days later, which changes the order row. What happens?',
      options: ['The refunded orders are inserted a second time', 'The refunds never reach the model until the next full refresh', 'The run fails because the key already exists', 'dbt compares all columns and updates the changed rows'],
      answer: 1,
      explanation: 'The filter decides which rows the run sees at all. A refund does not change created_at, so the row is never selected, and unique_key has nothing to replace. Filter on a column that moves with every change.',
    },
    {
      question: 'Every nightly build is green, but an incremental fact is 2% below its source. Which check would have reported it?',
      options: ['`unique` and `not_null` on the key', 'An enforced contract', 'A `relationships` test to the customer dimension', 'A singular test that compares recent totals with the source'],
      answer: 3,
      explanation: 'The first three look at rows and columns that are in the table, and those are fine. What is wrong is what is missing, and only a comparison with the source can show that.',
    },
    {
      question: 'A pull request changes the filter inside `{% if is_incremental() %}`. Slim CI builds the model in a new schema and passes. The job fails that night. Why did CI not notice?',
      options: ['In the new schema the table did not exist, so the block was left out of the SQL', '`--defer` replaces changed models with the production version', '`state:modified` does not see changes inside Jinja blocks', 'CI jobs do not run data tests'],
      answer: 0,
      explanation: 'is_incremental() is false when the table does not exist, so CI ran the full build. Clone the table first, or write a unit test that overrides is_incremental.',
    },
    {
      question: 'Which object in a dbt project cannot be repaired by running it again from scratch?',
      options: ['A staging view', 'An incremental model', 'A snapshot', 'An ephemeral model'],
      answer: 2,
      explanation: 'The others are functions of data that is still there. A snapshot recorded values that the source has since overwritten. This is why dbt does not apply --full-refresh to it.',
    },
  ],
};
