import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Measure first' },
    {
      type: 'p',
      text: 'Most performance work that fails was done on the wrong part of the system. Someone had a theory, it sounded plausible, and a week later the code was more complicated and just as slow. The way out is a loop: state a goal, measure where the time goes, change **one** thing, measure again. A goal has three parts: an operation, a percentile and a load. “The order page answers within 200 ms for 99 % of requests, at 300 requests a second” can be tested. “The page should be fast” cannot.',
    },
    {
      type: 'p',
      text: 'The measurement tells you what is worth touching. Making a part faster can never save more than the time spent in that part. This is **Amdahl’s law**, and it takes one line of arithmetic to apply:',
    },
    {
      type: 'code',
      title: 'One request of 200 ms, two proposals',
      code: `database  160 ms   JSON  30 ms   everything else  10 ms

JSON encoder 10 times faster    160 +  3 + 10  =  173 ms     -13.5 %
database part 2 times faster     80 + 30 + 10  =  120 ms     -40 %`,
    },
    { type: 'heading', text: 'Percentiles: why the average misleads' },
    {
      type: 'p',
      text: 'The **99th percentile** (p99) is the time that 99 % of the requests did not exceed. The **median** (p50) is the time of the request in the middle. Latency has a floor and no ceiling: a few requests are many times slower than the rest, and an average mixes both groups into a number that describes neither. Suppose 98 requests take 20 ms and 2 take 2 s. The mean is 60 ms, a time that nobody experienced. The median is 20 ms, the p99 is 2 s, and together they tell the story.',
    },
    {
      type: 'list',
      items: [
        '**The tail is not rare.** If one page makes 100 backend calls and each has a 1 % chance of being slow, then 63 % of all pages contain at least one slow call. With 10 calls it is still almost 10 %.',
        '**Percentiles cannot be averaged.** The mean of the p99s of ten servers is not the p99 of the service. Combine the raw values or their histograms, then compute the percentile.',
        '**A percentile needs enough samples.** Out of 200 requests, the p99 rests on the slowest two or three. Say how many requests a number comes from.',
        '**Split before you conclude.** Endpoint, customer, payload size, server: a slow tail is often a fast group and a slow group that were counted together.',
      ],
    },
    { type: 'heading', text: 'Throughput, utilisation and the queue' },
    {
      type: 'p',
      text: '**Throughput** is how many requests finish in a second, and **latency** is how long one of them takes. **Little’s law** connects them: the average number of requests inside a system equals the arrival rate times the average time each one spends there. At 500 requests a second and 40 ms each, 500 × 0.040 = 20 requests are in progress at any moment. The law holds for any stable system, whatever the distributions, so use it to check your measurements: if two of the three numbers are right and the third does not fit, something is being measured wrongly.',
    },
    {
      type: 'p',
      text: '**Utilisation** is the share of time in which the workers are busy. Requests arrive at random moments, so they sometimes come in clusters, and a cluster has to queue even when there is enough capacity on average. The busier the workers, the less slack there is to absorb it. The table shows the average response time as a multiple of the pure service time, for random arrivals and exponentially distributed work:',
    },
    {
      type: 'table',
      head: ['Workers sharing one queue', '50 % busy', '80 % busy', '90 % busy', '95 % busy'],
      rows: [
        ['1', '2.0 ×', '5.0 ×', '10.0 ×', '20.0 ×'],
        ['8', '1.0 ×', '1.3 ×', '1.9 ×', '3.1 ×'],
        ['32', '1.0 ×', '1.0 ×', '1.1 ×', '1.4 ×'],
      ],
    },
    {
      type: 'p',
      text: 'Two lessons are in there. The curve is flat for a long time and then turns steeply upwards, so “it was fine at 80 %” says little about 95 %. And one queue in front of many workers does much better than many separate queues, because a free worker can always take the next request. These are averages; the p99 climbs earlier and faster. Above 100 % there is no steady state at all: the queue grows until something gives.',
    },
    { type: 'heading', text: 'Where does the time go?' },
    {
      type: 'p',
      text: 'While a request is being handled, its thread is either **on the CPU**, computing, or **off the CPU**, waiting: for a database, a lock, a disk, a free connection. First find out which of the two dominates, because a CPU profile shows only the first kind. If a request takes 2 s and the process used 20 ms of CPU for it, no change to the code that computes will help.',
    },
    {
      type: 'table',
      head: ['Question', 'Profile', 'Go (`net/http/pprof`)', 'JVM (async-profiler)'],
      rows: [
        ['Which code burns CPU?', 'CPU', '`/debug/pprof/profile?seconds=30`', '`-e cpu`'],
        ['Who allocates, and so keeps the garbage collector busy?', 'Allocation', '`/debug/pprof/allocs`', '`-e alloc`'],
        ['Where do threads wait for locks and channels?', 'Blocking, contention', '`/debug/pprof/block` after `runtime.SetBlockProfileRate`, `/debug/pprof/mutex` after `runtime.SetMutexProfileFraction`', '`-e lock`'],
        ['Where does the time pass, waiting included?', 'Wall clock', 'A trace of the request, or timers around each remote call', '`-e wall`'],
      ],
    },
    {
      type: 'code',
      title: 'Taking a profile',
      code: `# Go: 30 seconds of CPU samples, opened in the browser (flame graph included)
go tool pprof -http=:8081 'http://localhost:6060/debug/pprof/profile?seconds=30'

# JVM: the same as a flame graph in one HTML file
asprof -d 30 -f flamegraph.html <PID>

# JVM: every thread, running or not
asprof -e wall -d 30 -f wall.html <PID>`,
    },
    {
      type: 'p',
      text: 'A **flame graph** draws thousands of sampled call stacks on top of each other. Height is stack depth. **Width is the share of samples**, so a wide box is where the time is. The horizontal axis is **not** time: neighbouring stacks are sorted by name so that equal ones merge. The top edge shows the functions that were running when the sample was taken. Look for wide plateaus there, then walk down to see who called them. The colours usually mean nothing.',
    },
    { type: 'heading', text: 'Slow queries' },
    {
      type: 'p',
      text: 'In many backends most of the waiting is for the database. Start with what costs the most **in total**, not with the slowest single query: a statement of 3 ms that runs 50,000 times a minute costs more than a report of 20 s that runs once an hour. In PostgreSQL the `pg_stat_statements` extension keeps the count. It has to be listed in `shared_preload_libraries`, which needs a restart, and then be created in the database.',
    },
    {
      type: 'code',
      title: 'The five most expensive statements since the last reset',
      code: `SELECT calls,
       round(total_exec_time)                 AS total_ms,
       round(mean_exec_time::numeric, 2)      AS mean_ms,
       rows / calls                           AS rows_per_call,
       query
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 5;`,
    },
    {
      type: 'p',
      text: 'Many calls with a tiny mean are often an **N+1**: one query fetches a list, then the code runs one more query for each item. Every single one looks innocent in a slow-query log, and the round trips add up. Replace them with a join or with one query for all the ids, `WHERE id = ANY($1)`. If a statement is itself slow, ask for its plan **with the parameters of a slow call**. `ANALYZE` really runs the statement, so wrap an `UPDATE` or `DELETE` in a transaction that you roll back.',
    },
    {
      type: 'code',
      title: 'Reading a plan: from the inside out, estimate against reality',
      code: `EXPLAIN (ANALYZE, BUFFERS)
SELECT o.id, o.total_cents FROM coupons c JOIN orders o ON o.coupon_id = c.id
WHERE c.campaign = 'tet-2027';

 Nested Loop  (cost=0.43..3412.82 rows=192 width=16) (actual time=0.061..1893.442 rows=31680 loops=1)
   Buffers: shared hit=98214 read=27106
   ->  Seq Scan on coupons c  (cost=0.00..18.50 rows=4 width=8) (actual time=0.011..0.402 rows=960 loops=1)
         Filter: (campaign = 'tet-2027'::text)
         Rows Removed by Filter: 40
         Buffers: shared hit=6
   ->  Index Scan using orders_coupon_id_idx on orders o  (cost=0.43..848.10 rows=48 width=16) (actual time=0.038..1.940 rows=33 loops=960)
         Index Cond: (coupon_id = c.id)
         Buffers: shared hit=98208 read=27106
 Planning Time: 0.214 ms
 Execution Time: 1896.530 ms`,
    },
    {
      type: 'list',
      items: [
        '**`loops`**: time and rows are averages **per loop**. The inner index scan looks harmless at 1.940 ms, but it ran 960 times: 1.86 s, nearly all of the query.',
        '**Estimated against actual rows**: the planner expected 4 coupons and got 960. With a wrong estimate it picks a plan that would suit a small case. Run `ANALYZE coupons` and see whether the estimate improves.',
        '**`Rows Removed by Filter`**: rows that were read and thrown away. A large number means that the work is out of proportion to the answer, even if an index was used.',
        '**`Buffers`**: 8 kB pages found in PostgreSQL’s cache (`hit`) or requested from the operating system (`read`). They vary less from run to run than milliseconds do. From PostgreSQL 18 on, `EXPLAIN ANALYZE` prints them without being asked.',
        '**Under a `LIMIT`**, the cost of the node below is quoted as if it ran to the end, while its actual time stops early. That gap alone is not an error.',
      ],
    },
    {
      type: 'p',
      text: 'An index can be missing, and it can also exist and be of no use to the query. The usual reasons:',
    },
    {
      type: 'table',
      head: ['In the query', 'Why the index does not help', 'Instead'],
      rows: [
        ['`WHERE lower(email) = $1`', 'The index holds `email`, not `lower(email)`', 'An index on the expression: `CREATE INDEX ON users (lower(email))`'],
        ['`WHERE created_at::date = $1`', 'A cast is a function too', 'A range: `created_at >= $1 AND created_at < $1 + 1`'],
        ['`WHERE city = $1`, with an index on `(country, city)`', 'The entries are sorted by country first (PostgreSQL 18 can skip through them if there are few countries)', 'An index that starts with the column you filter by'],
        ['`WHERE name LIKE \'%son\'`', 'A sorted list is of no help without the first letters', 'A trigram index (`pg_trgm`) or full-text search'],
        ['A join or a delete over a foreign key', 'PostgreSQL does not index the referencing column by itself', 'Create that index yourself'],
        ['A condition that matches much of the table', 'Nothing is wrong: reading the whole table is cheaper', 'Ask for less, or prepare the result in advance'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Indexes are not free',
      text: 'Every index takes disk space and cache, and most writes to the table have to maintain it. On a live table use `CREATE INDEX CONCURRENTLY`, so that writes can go on while it is built. Later, look in `pg_stat_user_indexes` for indexes with `idx_scan = 0`, on the replicas as well, and drop what nothing uses.',
    },
    { type: 'heading', text: 'Connection pools: smaller than you think' },
    {
      type: 'p',
      text: 'A pool keeps connections open, because opening one costs round trips and, in PostgreSQL, a new process. Its second job is easily forgotten: **the pool limits how much work the database does at the same time**. A database with 4 cores can compute for 4 queries at once. More queries than that make sense only while some of them wait for the disk. A useful first estimate is `cores × (1 + waiting time / CPU time)`. The table comes from a small simulation: 4 cores, queries with 2 ms of CPU and 6 ms of disk on average, and always more requests waiting.',
    },
    {
      type: 'table',
      head: ['Connections in total', 'Queries per second', 'Time of one query in the database', 'What happens'],
      rows: [
        ['4', '500', '8 ms', 'Three quarters of the CPU is idle while all four wait for the disk'],
        ['8', '990', '8 ms', 'Twice as many, still no queueing for the CPU'],
        ['16', '1,780', '9 ms', '4 × (1 + 6/2) = 16: close to the limit of 2,000'],
        ['24', '1,920', '13 ms', 'The best of these, with a little reserve'],
        ['64', '1,560', '41 ms', 'Queries take turns, and switching between them costs work'],
        ['200', '950', '211 ms', 'Half the throughput, with 26 times the time per query'],
      ],
    },
    {
      type: 'p',
      text: 'The PostgreSQL project suggests a similar starting point, quoted by HikariCP: `(core_count × 2) + effective_spindle_count`. Both formulas give the number for the **whole database**, so divide it by the number of application instances, and remember that autoscaling multiplies the pools. Then test, because the ratio of waiting to CPU is different for every workload. A pool that is exhausted is a symptom. Before you enlarge it, find out what holds the connections: a slow query, a transaction that stays open during an HTTP call, a connection that is never returned.',
    },
    { type: 'heading', text: 'Backpressure: say no early' },
    {
      type: 'p',
      text: 'When more arrives than can be done, something has to wait or be refused; no configuration changes that. A queue is useful for short bursts, since it turns a peak into a small delay. A queue without a limit turns an overload into an outage: everybody waits longer than they are willing to, and the server spends its time on answers that nobody is waiting for any more. **Backpressure** means that a full system tells its callers so.',
    },
    {
      type: 'list',
      items: [
        '**Limit the queue.** The last one in line waits roughly `queue length ÷ throughput`. With 100 waiting and 500 finished a second, that is 200 ms. Choose the length from the delay you can accept, not the other way round.',
        '**Limit the wait**, to less than the caller’s own timeout. A request that is given up after the caller has left was queued for nothing.',
        '**Refuse quickly and clearly:** `503 Service Unavailable` or `429 Too Many Requests`, with `Retry-After`. Shedding a part of the load keeps the rest fast.',
        '**Shed the unimportant first**: background refreshes before checkouts.',
      ],
    },
    {
      type: 'table',
      head: ['Where a queue forms', 'Defaults to know'],
      rows: [
        ['HikariCP', '`maximumPoolSize` 10; a thread waits up to `connectionTimeout` = 30 s (at least 250 ms); no limit on the number of waiting threads'],
        ['pgxpool (Go)', '`pool_max_conns` is the larger of 4 and the number of CPUs; waits as long as the `context` allows, so give it a deadline'],
        ['PgBouncer', '`default_pool_size` 20, `query_wait_timeout` 120 s'],
        ['Envoy', '`max_pending_requests` 1,024 per cluster, then it answers `503`'],
      ],
    },
    { type: 'heading', text: 'Load tests that tell the truth' },
    {
      type: 'p',
      text: 'In a **closed** test a fixed number of virtual users each send a request, wait for the answer and send the next. If the server slows down, so does the test. In an **open** test requests start at a fixed rate, whatever has happened to earlier ones. Visitors of a public website behave like the open kind, since they do not know about each other. A batch job with 20 threads behaves like the closed kind. Use the model that matches your traffic.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Coordinated omission',
      text: 'When the server hangs, a closed test stops sending. The requests that would have suffered the most are never sent, so they are missing from the statistics, and the reported p99 is far too good. The cure is to send on a schedule and to measure from the moment a request **should** have been sent.',
    },
    {
      type: 'table',
      head: ['Tool', 'Model', 'Note'],
      rows: [
        ['wrk, hey', 'Closed', 'Good for finding the maximum throughput. In hey, `-q` limits the rate of each worker, which still waits for its answers'],
        ['wrk2', 'Constant rate (`-R`)', 'Measures latency from the intended send time'],
        ['vegeta', 'Open (`-rate`)', 'Sends on schedule and reports percentiles and errors'],
        ['k6', 'Both', '`constant-arrival-rate` is open. If `dropped_iterations` is above zero, there were too few virtual users to keep the rate'],
      ],
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Test with data of a realistic size and distribution. A table of 1,000 rows makes every plan fast, and a load test that uses one customer id measures the cache.',
        'Warm up first (JIT, caches, pools) and leave that part out. Then hold each level for several minutes.',
        'Raise the rate in steps until it breaks. The step at which the p99 bends matters more than the last one that survived.',
        'Watch the load generator too. If its CPU is at 100 %, you are measuring your laptop.',
        'Report the rate, the duration, the percentiles **and** the errors. A server that refuses half of the requests has an excellent p99.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where this building simplifies',
      text: 'The visualization, the lab and the challenge replay every request in a small model, with random arrivals from a fixed seed. In that model the disk serves any number of reads at once, reading a row takes a fixed time, and the cost of too many running queries is a single constant. The planner in the challenge uses PostgreSQL’s real cost constants but knows only a few of its plans; a real one could also choose a bitmap scan, for example. The shapes of the curves carry over to real systems. The exact numbers do not, so measure your own.',
    },
  ],
  check: [
    {
      question: 'A service handles 98 requests in 20 ms each and 2 requests in 2 s each. Which statement is right?',
      options: ['The mean of 60 ms is what a typical user experiences', 'The median is 20 ms and the p99 is 2 s; the mean describes neither group', 'The p99 is 20 ms, because 98 % of the requests are that fast', 'The numbers cannot be judged without the standard deviation'],
      answer: 1,
      explanation: 'The 50th of the 100 sorted values is 20 ms and the 99th is 2 s. The mean, (98 × 20 + 2 × 2,000) / 100 ≈ 60 ms, is a time that no request actually took.',
    },
    {
      question: 'Requests take 1.8 s. A 30-second CPU profile of the process contains 0.9 s of samples, 60 % of them in a JSON encoder. What do you do next?',
      options: ['Replace the JSON encoder, since it is the hottest function', 'Add CPU cores, since the process is overloaded', 'Find out what the requests are waiting for, because the process hardly uses the CPU', 'Take a longer CPU profile until the slow function shows up'],
      answer: 2,
      explanation: '0.9 s of CPU in 30 s means that the process was idle 97 % of the time. The requests spend their time off the CPU: database, locks, a pool, another service. A CPU profile cannot show that, however long it runs.',
    },
    {
      question: 'In a plan, an index scan says `actual time=0.020..0.500 rows=12 loops=4000`. How much time did that node take in total?',
      options: ['0.5 ms', '6 ms', 'It cannot be known without `BUFFERS`', 'About 2 s'],
      answer: 3,
      explanation: 'Time and rows are averages per loop: 0.5 ms × 4,000 loops = 2,000 ms. It also returned about 48,000 rows, not 12.',
    },
    {
      question: 'All 64 connections to a database with 4 cores are in use, its CPU is at 100 %, and requests wait for a connection. What is the most sensible first step?',
      options: ['Double the pool so that nobody has to wait', 'Raise the time a request may wait for a connection', 'Find the statements that use the CPU, and test a smaller pool with a short, limited queue', 'Remove the limit on waiting requests so that no errors occur'],
      answer: 2,
      explanation: 'The cores are the bottleneck, not the number of connections. More connections only move the queue into the database and add switching costs. Make the work cheaper, keep the number of running queries near what the cores can use, and refuse what does not fit.',
    },
    {
      question: 'A load test with 20 connections reports a p99 of 40 ms, although the service hung for three seconds in the middle. Why does the report not show it?',
      options: ['During the hang, each connection waited for its one answer and sent nothing, so there are only about 20 slow samples', 'Three seconds are too short to matter in a load test', 'The p99 leaves out the slowest 1 % on purpose, so it can never show a freeze', 'The tool measures only the server’s CPU time'],
      answer: 0,
      explanation: 'This is coordinated omission. Independent users would have kept arriving, and well over a thousand of them could have waited. The closed test recorded one slow request per connection, less than 1 % of all samples, so the p99 did not move.',
    },
  ],
};
