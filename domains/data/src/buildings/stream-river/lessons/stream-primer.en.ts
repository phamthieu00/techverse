import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A table that never ends' },
    {
      type: 'p',
      text: 'A nightly job asks: what happened yesterday? The day is over, all rows are there, and the answer is final. A streaming job asks the same question while the day is still going on. Its input has no end, so it can never be sure that everything has arrived. Most of what is special about stream processing follows from this one problem: **when is a result finished, and what if it was not?** The terms here are those of Apache Flink (version 2.4); Spark Structured Streaming and Apache Beam share most of them. Kafka Streams has the same ideas under other names: stream time and a grace period instead of watermarks, and hopping windows for what Flink calls sliding.',
    },
    { type: 'heading', text: 'Two clocks, three windows' },
    {
      type: 'p',
      text: '**Event time** is when something happened: the timestamp inside the record. **Processing time** is when the machine handles it: the clock on the wall. An order made in a lift at 12:00:40 and sent at 12:01:18 belongs to 12:00 by the first clock and to 12:01 by the second. Processing time is simple and never waits, and fits when nobody will compare the numbers later, for example in a load alarm. For anything that is counted, billed or compared, use event time. The deciding argument is the **replay**: after a bug you read three days of events again within an hour. By event time you get the same windows as before. By processing time, three days end up in one hour.',
    },
    {
      type: 'table',
      head: ['Window', 'Shape', 'Question', 'Watch out for'],
      rows: [
        ['**Tumbling**', 'fixed size, side by side', 'orders per minute, revenue per day', 'A day window follows UTC unless you give it an offset'],
        ['**Sliding**', 'fixed size, starts every *slide*', 'average of the last hour, every minute', 'Each event is in size / slide windows: here 60 copies'],
        ['**Session**', 'ends after a gap without events', 'how long was the visit?', 'A late event can merge two sessions'],
      ],
    },
    { type: 'heading', text: 'Watermarks: how a stream tells the time' },
    {
      type: 'p',
      text: 'A **watermark** of 12:01:00 is a statement in the stream: "I do not expect events older than 12:01:00 any more." When it passes the end of a window, the window **fires**. The usual strategy takes the newest timestamp seen so far and subtracts a bound for disorder. The bound is a trade: a small one gives fast results and more late events, a large one makes every window wait. A watermark is an estimate, not a guarantee.',
    },
    {
      type: 'sequence',
      title: 'A bound of 5 seconds, windows of one minute, one minute of allowed lateness',
      actors: ['Phone', 'Flink', 'Table'],
      messages: [
        { from: 0, to: 1, label: 'order from 12:00:52', note: 'watermark 12:00:47' },
        { from: 0, to: 1, label: 'order from 12:01:06', note: 'watermark 12:01:01' },
        { from: 1, to: 2, label: 'window 12:00 = 3', note: 'first firing' },
        { from: 0, to: 1, label: 'order from 12:00:40', note: 'late, window still kept' },
        { from: 1, to: 2, label: 'window 12:00 = 4', note: 'late firing, replaces 3' },
        { from: 0, to: 1, label: 'order from 12:00:30, at 12:02:30', note: 'too late: side output' },
      ],
    },
    {
      type: 'p',
      text: 'Three settings decide what happens to an event that comes after the watermark. **Allowed lateness** keeps the window for a while longer, and each late event publishes a corrected result. Its default is 0. After that the event is **dropped without an error**; only the metric `numLateRecordsDropped` grows. With a **side output** it goes to a second stream instead, where you can store it and correct the total later. So the first result can be fast and the final one right, provided the table can replace a row.',
    },
    {
      type: 'code',
      title: 'LiveCounter.java (Flink 2.4, DataStream API)',
      code: `WatermarkStrategy<Order> strategy = WatermarkStrategy
    .<Order>forBoundedOutOfOrderness(Duration.ofSeconds(10))
    .withTimestampAssigner((order, ts) -> order.orderedAt())
    .withIdleness(Duration.ofSeconds(60));

OutputTag<Order> tooLate = new OutputTag<>("too-late") {};

SingleOutputStreamOperator<StoreMinute> perMinute = env
    .fromSource(kafkaSource, strategy, "orders")
    .keyBy(Order::store)
    .window(TumblingEventTimeWindows.of(Duration.ofMinutes(1)))
    .allowedLateness(Duration.ofMinutes(3))
    .sideOutputLateData(tooLate)
    .aggregate(new CountOrders(), new WithWindowStart());

perMinute.sinkTo(upsertByStoreAndMinute);
perMinute.getSideOutput(tooLate).sinkTo(lateOrdersTable);`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'One silent partition stops the clock',
      text: 'With several inputs an operator follows the **smallest** watermark. If one Kafka partition gets no events, its watermark stands still and no window fires, although the other partitions are busy. There is no error and no lag; the state just grows. `withIdleness` leaves a silent partition out of the minimum. In Flink SQL the setting is `table.exec.source.idle-timeout`, and it is off by default. If *all* partitions may be silent, for example at night, have the producers send small heartbeat events.',
    },
    { type: 'heading', text: 'State, checkpoints and "exactly once"' },
    {
      type: 'p',
      text: 'Open windows, counters and join buffers are **state**. Flink keeps it next to the computation, on the heap or, if it is large, in RocksDB on the local disk. To survive a crash the job takes **checkpoints**: the sources insert barriers into the stream, every operator saves its state when the barrier passes, and the read positions are saved with it. The result is one consistent picture of state *and* offsets. After a crash both go back to it, and the records after it are read again. Checkpointing is **off** until you enable it. A **savepoint** is a picture that you take yourself, for an upgrade or a change of parallelism.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'State without an end',
      text: 'State per key stays until something removes it. A window removes its own. A `GROUP BY user_id` or a regular join in Flink SQL keeps every key forever, because `table.exec.state.ttl` is 0 by default. The job runs well for three months, and then its checkpoints no longer finish in time. Ask of every operator: when does this entry disappear?',
    },
    {
      type: 'p',
      text: '"Exactly once" does not mean that each event is *processed* once. After a crash some are processed again. It means that each event affects **the state of the job** exactly once. What the job has already sent out is not taken back: an e-mail, an HTTP call, an inserted row. For the whole way from end to end you need a source that can be read again **and** one of these two sinks:',
    },
    {
      type: 'table',
      head: ['Sink', 'How', 'Price'],
      rows: [
        ['**Idempotent**', 'Upsert with a key that is the same in a replay, such as store + window start', 'Between crash and catch-up, readers may briefly see an older value again'],
        ['**Transactional**', 'Write into a transaction, commit when the checkpoint is complete', 'Results become visible only with each checkpoint. Readers of Kafka must use `isolation.level=read_committed`'],
      ],
    },
    {
      type: 'p',
      text: 'Flink\'s `KafkaSink` guarantees nothing by default (`DeliveryGuarantee.NONE`). With `EXACTLY_ONCE` it needs its own `transactionalIdPrefix`, and a transaction timeout well above the longest checkpoint plus restart, otherwise Kafka discards data that was never committed. For a dashboard table the upsert is nearly always the better choice, and late corrections need a key anyway. How Kafka itself handles transactions and offsets is a subject of the Kafka Junction on Backend Island.',
    },
    { type: 'heading', text: 'Joins and backpressure' },
    {
      type: 'p',
      text: '**Joins.** In a database both tables are there. In a stream, the payment may come before the order, so each side has to **wait in state** for the other, and the question is for how long. A **window join** matches events of the same window and loses pairs across its border: order at 11:59:58, payment at 12:00:03. An **interval join** says it directly: payment between 0 and 15 minutes after the order. Both are inner joins in the DataStream API, so an order without a payment simply gives no result; to report those you need a timer of your own. To add the *price at that moment* from a changing table, use a temporal join in Flink SQL, `FOR SYSTEM_TIME AS OF o.ordered_at`. A plain lookup would use the price of today when you replay last week.',
    },
    {
      type: 'p',
      text: '**Backpressure.** If one operator cannot keep up, its input buffers fill, and the operator before it has to wait, up to the source, which then reads less from Kafka. This is a protection: nothing is lost, the lag grows. In the web interface look for the first operator that is **busy** while everything before it is back pressured; that one is the bottleneck. Often it is a slow call to a database, or one hot key: more parallelism does not split a key. Barriers have to travel through the same full buffers, so checkpoints get slower too. **Unaligned checkpoints** let them overtake the records. That rescues the checkpoints and not the throughput.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Do you need a stream at all?',
      text: 'A streaming job runs day and night, has state to look after, and wakes somebody when it stops. A small batch every five minutes is easier to test, to repeat and to repair, and with incremental models it is often enough. Ask what somebody will **do** within seconds of a new number. Fraud checks, alarms and live stock have an answer. A report that is read on Monday does not.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the simulations simplify',
      text: 'Time advances in whole seconds, one operator reads all partitions, and the job processes each record at once, except after a crash. Volumes, sizes and restart times are invented. Flink checks for idleness only when it emits watermarks, every 200 ms by default, so real timeouts are slightly longer than the number you set.',
    },
  ],
  check: [
    {
      question: 'A Flink job counts orders per minute in event time. All partitions are read without lag, there is no error, and no new window has been produced for an hour. What do you check first?',
      options: ['Whether the watermark is standing still because one partition has no events', 'Whether the sink has duplicates', 'Whether the parallelism is too low', 'Whether the checkpoint interval is too long'],
      answer: 0,
      explanation: 'Windows in event time fire only when the watermark passes their end, and the watermark is the minimum over all inputs. Too little capacity would show as lag or backpressure.',
    },
    {
      question: 'A window of 12:00 to 12:01 has fired. Allowed lateness is 3 minutes. An order from 12:00:50 arrives when the watermark is 12:02:30. What happens?',
      options: ['It is counted in the window 12:02', 'It is dropped', 'The job goes back to the last checkpoint', 'The window fires again with a corrected count'],
      answer: 3,
      explanation: 'The window is kept until the watermark reaches 12:04. The late order is added and the result is published once more, so the sink must be able to replace the first one.',
    },
    {
      question: 'Checkpointing is on, in the mode exactly-once. The job inserts each result into a PostgreSQL table with a plain INSERT. What can happen after a crash?',
      options: ['Nothing, exactly-once covers the table', 'Results are missing from the table', 'Results written since the last checkpoint are in the table twice', 'The table is rolled back to the checkpoint'],
      answer: 2,
      explanation: 'The state goes back to the checkpoint and the records after it are processed again. The rows that were already inserted stay. An upsert with a stable key, or a transaction tied to the checkpoint, solves it.',
    },
    {
      question: 'You replay last week\'s events through a job within one hour. In which case do you get the same windows as last week?',
      options: ['With windows in processing time and a fast cluster', 'With windows in event time', 'In both cases', 'In neither case, streams cannot be repeated'],
      answer: 1,
      explanation: 'Event time comes from the records, and the records have not changed. Processing time is the clock during the replay, so a week of events would fall into one hour of windows.',
    },
  ],
};
