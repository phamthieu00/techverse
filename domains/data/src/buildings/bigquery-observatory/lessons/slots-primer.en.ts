import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Time is a different question from bytes' },
    {
      type: 'p',
      text: 'The first lesson in this building was about the bill: how many bytes a query reads. Two queries can read the same bytes, and one takes five seconds and the other twenty minutes. The difference is what happens **after** reading: how rows move between machines, how evenly the work is divided, and how many slots the query really gets. This lesson is about finding out which of these it is, because the cures have nothing in common. Buying slots for a query that is waiting on one task is money for nothing.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Slot', definition: 'A unit of compute: some CPU, some memory, some network. It works on one task at a time.' },
        { term: 'Stage', definition: 'A part of the query plan that can run in parallel, such as "read and filter orders" or "join". Later stages wait for the output of earlier ones.' },
        { term: 'Task (work unit)', definition: 'One slice of a stage\'s data. BigQuery decides how many there are; a stage with 2,000 tasks can use up to 2,000 slots.' },
        { term: 'Shuffle', definition: 'The fast distributed memory between stages. Rows are written there grouped by the hash of a key, so that the next stage finds equal keys together.' },
        { term: 'Slot time', definition: 'The sum over all slots, `total_slot_ms`. It measures work. **Elapsed time** measures waiting for the result. Slot time divided by elapsed time is the average number of slots used.' },
      ],
    },
    { type: 'heading', text: 'Where the slots come from' },
    {
      type: 'table',
      head: ['', 'On-demand', 'Standard', 'Enterprise', 'Enterprise Plus'],
      rows: [
        ['You pay for', 'bytes processed', 'slot-hours', 'slot-hours', 'slot-hours'],
        ['Most slots', 'about 2,000 per project, 20,000 per organization', '1,600 per reservation', 'your quota', 'your quota'],
        ['Baseline and commitments', 'no', 'no, autoscaling only', 'yes; 1 or 3 years at a discount', 'yes; 1 or 3 years at a discount'],
        ['Idle slots from other reservations', 'no', 'no', 'yes, same edition and region', 'yes, same edition and region'],
        ['BI Engine', 'yes', 'no', 'yes', 'yes'],
      ],
    },
    {
      type: 'p',
      text: 'With an edition you create **reservations** and assign projects to them, and one project can use on-demand while another uses an edition. A reservation has a **baseline**, always there and always paid, and a **maximum**. In between, the autoscaler adds slots in steps of 50, takes the free ones of other reservations first where that is allowed, and by default keeps what it added for at least 60 seconds. You pay for the slots it added, not for those the query used. Because a perfectly parallel query needs the same slot-hours on 400 slots as on 1,600, a larger maximum often costs the same and finishes earlier. Two things break that rule: a query that never ends, and a query that cannot use the slots.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Fair, but between projects',
      text: 'Inside a reservation the scheduler first divides the slots equally between **projects** with running queries, and then between the jobs of each project. One heavy query in project A gets as much as twenty dashboards in project B together. So put workloads that must not disturb each other into different projects, and the ones that must never wait into a reservation of their own.',
    },
    { type: 'heading', text: 'Two kinds of join' },
    {
      type: 'table',
      head: ['', 'Broadcast join', 'Hash join (shuffle join)'],
      rows: [
        ['In the step details', '`JOIN EACH WITH ALL`', '`JOIN EACH WITH EACH`'],
        ['What moves', 'The small table, copied to every slot', 'Both tables, every row sent to the slice of its key'],
        ['Used when', 'One side fits into the memory of a slot', 'Both sides are large'],
        ['Fails when', 'The "small" side grows', 'One key has far too many rows'],
      ],
    },
    {
      type: 'p',
      text: 'You do not choose; BigQuery does, and it may change its mind while the query runs. You can influence the sizes. Filter both sides **before** the join, select only the columns you need (every column is carried through the shuffle), and aggregate before joining when the result is an aggregate anyway. A dimension that shrinks below the limit after a filter turns an expensive hash join into a cheap broadcast. And check that the key is unique on at least one side. If it repeats on both, the join multiplies rows, the fan-out from the SQL Academy, and here it also multiplies the time.',
    },
    { type: 'heading', text: 'Skew: one slice with all the work' },
    {
      type: 'p',
      text: 'The hash spreads **keys** evenly, not rows. If one customer, one country or one placeholder value has half of the rows, one slice has half of the rows. A single slot processes a slice from start to end. BigQuery notices slices that are too large and splits them during the query, but it cannot split the rows of one key, since all of them must meet the same partner. The stage then ends when that one task ends, and more slots change nothing. The usual hot keys are not real customers: they are `NULL`, empty strings, `0`, `-1` or `\'unknown\'`.',
    },
    {
      type: 'code',
      title: 'Find the hot key, then keep it out of the join',
      code: `SELECT APPROX_TOP_COUNT(customer_id, 10) FROM shop.page_events;

-- 1. nobody needs those rows (NULL never matches in an inner join)
... WHERE e.customer_id IS NOT NULL

-- 2. aggregate first: every slot shrinks the hot key before the shuffle
WITH per_customer AS (
  SELECT customer_id, COUNT(*) AS events FROM shop.page_events GROUP BY customer_id
)
SELECT c.segment, SUM(p.events) AS events
FROM per_customer AS p JOIN shop.customers AS c USING (customer_id)
GROUP BY c.segment;

-- 3. handle the key on its own
SELECT c.segment, COUNT(*) AS events
FROM shop.page_events AS e JOIN shop.customers AS c USING (customer_id)
WHERE e.customer_id != 0 GROUP BY c.segment
UNION ALL
SELECT 'guest', COUNT(*) FROM shop.page_events WHERE customer_id = 0;`,
    },
    {
      type: 'p',
      text: 'Skew also appears in `GROUP BY` with an exact `COUNT(DISTINCT)`, and in window functions, where one partition must be sorted in one place. An `ORDER BY` over the whole result without a `LIMIT` is the extreme case: one slot sorts everything. These are the queries that end with `Resources exceeded during query execution` instead of merely being slow.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Spilling',
      text: 'Shuffle memory grows with the slots of the reservation. When a query writes more than fits, the rest goes to disk, and everything that reads it slows down. `shuffle_output_bytes_spilled` shows how much. Before you add capacity, look at what is being shuffled: usually columns nobody needs, or rows that a filter should have removed two stages earlier.',
    },
    { type: 'heading', text: 'Reading the evidence' },
    {
      type: 'code',
      title: 'The slowest stages of one job, and whether it waited',
      code: `SELECT s.name, s.parallel_inputs AS tasks,
       s.wait_ms_avg, s.compute_ms_avg, s.compute_ms_max,
       s.shuffle_output_bytes_spilled AS spilled
FROM \`region-us\`.INFORMATION_SCHEMA.JOBS, UNNEST(job_stages) AS s
WHERE job_id = 'bquxjob_5d1c'
ORDER BY s.end_ms - s.start_ms DESC LIMIT 5;

SELECT t.elapsed_ms, t.active_units, t.estimated_runnable_units
FROM \`region-us\`.INFORMATION_SCHEMA.JOBS, UNNEST(timeline) AS t
WHERE job_id = 'bquxjob_5d1c' ORDER BY t.elapsed_ms;`,
    },
    {
      type: 'table',
      head: ['What you see', 'What it means', 'What to do'],
      rows: [
        ['`compute_ms_max` far above `compute_ms_avg` in one stage, few active units', 'Skew', 'Filter, aggregate first, or split off the hot key'],
        ['High `estimated_runnable_units` for most of the run, long waits; same slot time as last week', 'Contention: work is ready, slots are not', 'More slots, another reservation, or another time of day'],
        ['Long gap between `creation_time` and `start_time`', 'The job was queued before it began', 'Fewer concurrent queries, more capacity'],
        ['A join writes many times more rows than it reads', 'The key is not unique', 'Fix the join condition'],
        ['Slot time grew along with the bytes', 'There is simply more data', 'Partition, cluster, or build incrementally'],
      ],
    },
    {
      type: 'p',
      text: 'The **Execution graph** tab in the console shows the same as a picture, with the stages coloured by slot time, and adds *performance insights* such as slot contention, insufficient shuffle quota, high-cardinality join and partition skew. Always compare with an earlier run of the same query. `query_info.query_hashes.normalized_literals` is equal for queries that differ only in their literals, so one filter on it gives you the history. The view keeps 180 days.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'The fastest stage is the one that does not run',
      text: 'For dashboards that ask the same few questions all day, stop optimising the join. A **materialized view** keeps the aggregate up to date and lets BigQuery answer from it; **BI Engine** keeps the hot columns in memory; a **scheduled table** is the simplest of the three. All of them move work from the moment someone is waiting to a moment when nobody is.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Limits, and what the simulations simplify',
      text: 'A query may run for up to six hours. BigQuery decides how many run at once and queues the others, up to 1,000 interactive and 20,000 batch queries per project and region. In the simulations a stage starts only when its inputs are complete, every row costs the same, the speeds are round numbers, and minutes stand in for seconds in the autoscaler. Prices are US list prices at the time of writing.',
    },
  ],
  check: [
    {
      question: 'A query uses 3 slots on average in a reservation of 400, and one stage has a compute average of 6 s and a maximum of 1,200 s. What is the most likely cause?',
      options: ['Slot contention with other projects', 'One join key has a large share of the rows', 'The table is not partitioned', 'The results cache was not used'],
      answer: 1,
      explanation: 'Almost all slots are idle while one task works for twenty minutes. With contention the opposite would be true: all slots busy and many units of work waiting.',
    },
    {
      question: 'The same query took 20 s at night and 80 s at nine in the morning. `total_slot_ms` is identical, and `estimated_runnable_units` was high for most of the slow run. What changed?',
      options: ['It got fewer slots, so its tasks had to wait', 'The data became skewed during the morning', 'It switched from a broadcast join to a hash join', 'It read more partitions'],
      answer: 0,
      explanation: 'The slot time measures the work, and that did not change, so more data is ruled out. Skew can also leave it unchanged, but then few units are runnable. Here much work was ready and waiting: the share of the capacity was smaller.',
    },
    {
      question: 'Two projects share a reservation of 1,000 slots. Project A runs one heavy query, project B runs 20. All of them could use more slots than they get. How are the slots divided?',
      options: ['Each query gets 1/21', 'Project B gets everything because it has more queries', 'Project A gets 500 for its one query, the 20 queries of B share 500', 'The query that started first gets all it wants'],
      answer: 2,
      explanation: 'Fair scheduling divides between projects first and between the jobs of a project second. That is why a separate project is a useful boundary.',
    },
    {
      question: 'Half of the rows in a fact table have `customer_id = NULL`, and the inner join with customers has become very slow. What is the best first step?',
      options: ['Double the reservation', 'Cluster the fact table by `customer_id`', 'Replace `COUNT(*)` with an approximate function', 'Filter out the NULL keys before the join'],
      answer: 3,
      explanation: 'NULL never matches in an inner join, so those rows cannot be in the result. Filtering them removes the skew and changes nothing else.',
    },
  ],
};
