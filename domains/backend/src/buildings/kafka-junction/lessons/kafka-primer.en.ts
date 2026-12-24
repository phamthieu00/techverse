import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A log, not a queue' },
    {
      type: 'p',
      text: 'A Kafka **topic** is split into **partitions**, and each partition is an append-only log replicated across brokers. Every record gets the next **offset** in its partition: 0, 1, 2 and so on, never reused. Consumers do not remove what they read. They fetch from an offset and later **commit** the offset they want to resume from, and records stay until retention removes them (`retention.ms`, 7 days by default) or compaction keeps only the latest value per key. That is what lets a new service replay last week’s events, and what lets several independent services read the same stream at their own pace.',
    },
    {
      type: 'code',
      title: 'A topic as the brokers see it (Kafka 3.x; Apache tarballs call it kafka-topics.sh)',
      code: `$ kafka-topics --bootstrap-server kafka-1:9092 --describe --topic payments
Topic: payments	TopicId: 3Lk1m0ZbQ0iX8m0Vb9xkxQ	PartitionCount: 6	ReplicationFactor: 3	Configs: min.insync.replicas=2,retention.ms=604800000
	Topic: payments	Partition: 0	Leader: 1	Replicas: 1,2,3	Isr: 1,2,3
	Topic: payments	Partition: 1	Leader: 2	Replicas: 2,3,1	Isr: 2,3,1
	Topic: payments	Partition: 2	Leader: 3	Replicas: 3,1,2	Isr: 3,1
	...`,
    },
    { type: 'heading', text: 'The key picks the partition, and the partition is the order' },
    {
      type: 'p',
      text: 'Kafka only orders records **within a partition**. The Java producer’s default partitioner hashes the serialized key with murmur2 and takes it modulo the partition count, so every event with key `ord-88213` lands in the same partition and is read in the order it was written. Choose the key as the thing whose events must stay in order: the order id, the account id. Records with a `null` key are spread by the sticky partitioner and have no ordering relationship at all. A hot key is a hot partition: one customer sending a tenth of the traffic puts a tenth of the load on one partition and one consumer. Note that clients built on librdkafka default to a CRC32-based partitioner; set `partitioner=murmur2_random` if they share keys with Java producers.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Adding partitions moves keys',
      text: 'With 6 partitions, `murmur2(key) % 6` and `murmur2(key) % 12` usually disagree. After `kafka-topics --alter --partitions 12`, new events for an existing order can go to a different partition than its old ones, and a consumer may process them before the old ones. Size partitions up front for the consumer parallelism you expect, or plan the change: drain, or migrate to a new topic.',
    },
    { type: 'heading', text: 'Consumer groups and rebalancing' },
    {
      type: 'p',
      text: 'Consumers that share a `group.id` split the partitions between them: each partition belongs to exactly one member at a time, so parallelism is capped by the partition count and extra members sit idle. The **group coordinator**, one of the brokers, tracks membership and stores committed offsets in the internal `__consumer_offsets` topic. A **rebalance** reassigns partitions whenever a member joins, leaves, misses heartbeats or stops polling. With the classic eager protocol (the `RangeAssignor`, first in the default `partition.assignment.strategy`) every member revokes everything and nobody processes until all members have rejoined. The `CooperativeStickyAssignor` moves only the partitions that change owner, static membership (`group.instance.id`) lets a restarted pod reclaim its partitions without a rebalance, and Kafka 4.0’s new protocol (`group.protocol=consumer`, KIP-848) moves assignment to the broker and makes it incremental.',
    },
    {
      type: 'table',
      head: ['Setting', 'Default', 'What it guards', 'When it fires'],
      rows: [
        ['`session.timeout.ms`', '45000 (since 3.0)', 'The process is alive: heartbeats from a background thread', 'A crash, a SIGKILL, a long GC pause or a network partition'],
        ['`heartbeat.interval.ms`', '3000', 'How often heartbeats are sent', 'Keep it at most a third of the session timeout'],
        ['`max.poll.interval.ms`', '300000', 'The poll loop is making progress: time between `poll()` calls', 'A batch that takes too long, or a handler that never returns'],
        ['`max.poll.records`', '500', 'How many records one `poll()` returns', 'Multiply by the slowest per-record time and compare with the line above'],
        ['`auto.offset.reset`', 'latest', 'Where a group with no committed offset starts', 'A new group, or offsets deleted after `offsets.retention.minutes` (7 days)'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Rebalance storms',
      text: 'If the code between two `poll()` calls runs longer than `max.poll.interval.ms`, the client logs `consumer poll timeout has expired. This means the time between subsequent calls to poll() was longer than the configured max.poll.interval.ms…`, leaves the group and loses its partitions. Its next commit fails with `CommitFailedException`, and the batch is processed again by the new owner, which may time out the same way. Each leave and rejoin is another rebalance that pauses the whole group, and the rebalance timeout equals `max.poll.interval.ms`, so a member that never polls stalls it for that long. Fix the loop (smaller `max.poll.records`, bounded work per record), not the timer.',
    },
    { type: 'heading', text: 'When you commit decides what a crash costs' },
    {
      type: 'table',
      head: ['Strategy', 'Guarantee', 'Crash between poll and commit', 'Use it for'],
      rows: [
        ['Commit, then process', 'At-most-once', 'Records not yet processed are skipped for good', 'Metrics or telemetry where a gap is cheaper than a duplicate'],
        ['Process, then commit', 'At-least-once', 'Everything since the last commit is delivered again', 'The normal choice, with a consumer that tolerates duplicates'],
        ['Process idempotently, then commit', 'At-least-once delivery, one effect', 'Redelivered records are recognised and skipped', 'Anything that moves money, stock or sends messages'],
        ['Auto commit (`enable.auto.commit=true`, the default, every 5000 ms)', 'At-least-once if each batch finishes before the next `poll()`', 'Up to 5 s of records again; lost if processing was handed to another thread', 'Simple synchronous loops only'],
      ],
    },
    {
      type: 'p',
      text: 'The committed offset is the **next** offset to read, not the last one processed: after handling offset 42 you commit 43. Auto commit happens inside `poll()` for the records the previous `poll()` returned, so it is safe only when your loop finishes them first. Kafka’s exactly-once semantics (a transactional producer with `sendOffsetsToTransaction` and consumers using `isolation.level=read_committed`) cover read-process-write pipelines that stay inside Kafka. The moment the effect is a database row, an email or an HTTP call, Kafka cannot make it exactly once for you: the consumer has to.',
    },
    { type: 'heading', text: 'Idempotent consumers and the outbox' },
    {
      type: 'p',
      text: 'An **idempotent consumer** makes a second delivery change nothing. Give every event an id, and record that id in the same database transaction as the effect: either the business row is keyed by it (`ON CONFLICT DO NOTHING`), or a `processed_events` table with a unique key is written alongside. The producing side has the mirror problem, the **dual write**: updating your database and publishing to Kafka are two systems, and a crash between them leaves one without the other. The **outbox pattern** writes the event to an `outbox` table in the same transaction as the state change; a relay (a poller, or Debezium reading the write-ahead log) publishes outbox rows afterwards. The relay itself is at-least-once, which is one more reason every consumer must be idempotent.',
    },
    {
      type: 'code',
      title: 'Both halves in SQL',
      code: `-- Consumer: the effect is keyed by the event id, so a redelivery is a no-op
INSERT INTO ledger (event_id, order_id, amount)
VALUES ('evt-5101', 'ord-88213', 125000)
ON CONFLICT (event_id) DO NOTHING;          -- INSERT 0 0 the second time

-- Producer: the event is written in the same transaction as the state change
BEGIN;
UPDATE orders SET status = 'paid' WHERE id = 'ord-88213';
INSERT INTO outbox (id, topic, key, payload)
VALUES (gen_random_uuid(), 'payments', 'ord-88213', '{"event_id":"evt-5101","amount":125000}');
COMMIT;
-- A relay publishes unsent outbox rows with the producer, then marks them sent.`,
    },
    { type: 'heading', text: 'Producer durability: acks, ISR and min.insync.replicas' },
    {
      type: 'table',
      head: ['`acks`', 'The leader answers when', 'An acknowledged record is lost if'],
      rows: [
        ['`0`', 'Never: the producer counts the record as sent once it is on the socket', 'Anything goes wrong at all, and nobody hears about it'],
        ['`1`', 'It has appended the record to its own log', 'The leader dies before a follower fetched it; the new leader never had it'],
        ['`all` (default since Kafka 3.0)', 'Every replica currently in the ISR has it', 'Only if every in-sync replica is lost; how many that is depends on `min.insync.replicas`'],
      ],
    },
    {
      type: 'p',
      text: 'The **ISR** (in-sync replicas) is the set of replicas that have kept up with the leader within `replica.lag.time.max.ms` (30000). `acks=all` waits for the ISR as it is at that moment, and the ISR can shrink to the leader alone. `min.insync.replicas` (topic or broker setting, default 1) is the floor: below it the leader rejects `acks=all` writes with `NOT_ENOUGH_REPLICAS`, which the producer retries until the ISR recovers or `delivery.timeout.ms` (120000) expires. The usual production choice is replication factor 3, `min.insync.replicas=2` and `acks=all`: one broker can be down for maintenance while every write still lands on two. Setting it to 3 with three replicas turns any single broker restart into an outage for writers. Kafka does not `fsync` each write by default; it relies on replication, which is why `acks=1` plus a power loss loses data. Leave `unclean.leader.election.enable=false` (the default) so an out-of-sync replica is never elected. Finally, the **idempotent producer** (`enable.idempotence=true`, also the default since 3.0) tags batches with a producer id and sequence numbers so the broker drops retried duplicates; it requires `acks=all`.',
    },
    { type: 'heading', text: 'Lag, poison messages and dead letters' },
    {
      type: 'p',
      text: 'Consumer **lag** for a partition is its log-end offset minus the group’s committed offset; `kafka-consumer-groups --describe` prints it per partition. Watch the trend and the worst partition, not the total: a constant lag of 2,000 on a busy topic can be seconds of delay, while lag that grows steadily on one partition means a stuck consumer. Lag measured in time (how old the oldest unprocessed record is) is easier to alert on than lag in records. And remember that lag only measures commits: a consumer that commits before processing can show zero lag while dropping work.',
    },
    {
      type: 'list',
      items: [
        'A **poison message** is a record your consumer can never process: it fails to deserialize, breaks a validation rule, or references something that does not exist. Retrying it forever blocks its partition, and every other partition owned by the same member, because the poll loop never moves on.',
        'Classify errors. Retriable ones (a timeout, a deadlock, a 503) get a bounded number of retries with backoff, short enough to stay well inside `max.poll.interval.ms`; for longer waits, publish to a delay topic such as `payments.retry.5m` instead of sleeping in the loop.',
        'Non-retriable ones go to a **dead-letter topic** such as `payments.DLT`, with headers that record the original topic, partition, offset and exception, and then the offset is committed. Spring Kafka’s `DeadLetterPublishingRecoverer` and Kafka Connect’s `errors.deadletterqueue.topic.name` do exactly this. Alert on anything arriving there, and replay it once the cause is fixed.',
        'Skipping a record changes ordering for its key: a later event for the same order may be applied before the one in the DLT. That is acceptable when the effect is idempotent or commutative; when it is not, pause the key or the partition instead.',
        'Prevent poison at the source: a schema registry with compatibility checks (for example `BACKWARD`) rejects a producer whose new schema old consumers cannot read. Plain JSON with no schema has no such guard.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where this building simplifies',
      text: 'The visualization uses one partition and one poll. The lab models a single partition, treats replication to in-sync followers as instant except for the crash it stages, and checks `min.insync.replicas` before the append, as the broker does. The challenge steps one second at a time with a fixed processing rate, a 5-second rebalance once all members have rejoined, and commits after every poll. Real clusters add fetch sessions, batching, leader epochs and cooperative rebalancing; the failure modes are the same.',
    },
  ],
  check: [
    {
      question: 'Order events are keyed by order id on a 6-partition topic. You raise it to 12 partitions. What happens to per-order ordering?',
      options: ['Nothing: Kafka migrates old records to their new partitions', 'New events for an existing order may land on a different partition than its earlier ones, so a consumer can see them out of order', 'Ordering becomes global across the topic', 'The producer rejects keys that would move'],
      answer: 1,
      explanation: 'The default partitioner computes `murmur2(key) % partitions`. Existing records stay where they are, and the same key now usually maps somewhere else. Order is only guaranteed within a partition.',
    },
    {
      question: 'A consumer group has 8 members and the topic has 6 partitions. What do the extra members do?',
      options: ['Each partition is split between them', 'They read the same partitions for redundancy', 'Two members sit idle with no partitions until a rebalance gives them one', 'The coordinator rejects them'],
      answer: 2,
      explanation: 'A partition belongs to exactly one member of a group at a time, so parallelism is capped by the partition count. Idle members are useful only as warm standbys.',
    },
    {
      question: 'Your handler calls `commitSync()` right after `poll()` and then writes each record to the database. The pod is OOM-killed halfway through a batch. What happens to the unprocessed records?',
      options: ['They are skipped: the next owner starts after the committed offset', 'They are redelivered to the next owner', 'Kafka rolls the commit back', 'They are moved to a dead-letter topic'],
      answer: 0,
      explanation: 'Committing first gives at-most-once delivery. The committed offset already covers the whole batch, so the new owner starts after it and lag shows nothing missing.',
    },
    {
      question: 'A topic has replication factor 3 and `min.insync.replicas=2`; producers use `acks=all`. Two of the three brokers go down. What do producers see?',
      options: ['Writes succeed on the remaining broker', 'Writes succeed but are marked unsafe', 'The topic is deleted', 'Writes are rejected with NOT_ENOUGH_REPLICAS and retried until the ISR recovers or delivery.timeout.ms runs out'],
      answer: 3,
      explanation: 'With one replica in sync the leader refuses `acks=all` writes rather than accept data that exists on one broker. That is the trade: availability for writes in exchange for never acknowledging a single copy.',
    },
    {
      question: 'A consumer’s handler takes about 2 s per record. It runs with the defaults `max.poll.records=500` and `max.poll.interval.ms=300000`. What happens, and what is the first thing to change?',
      options: ['Nothing: heartbeats keep it in the group', 'A batch takes about 1,000 s, so the member exceeds the poll interval and leaves on every batch; lower `max.poll.records` or make the per-record work faster', 'Raise `session.timeout.ms`', 'Add consumers until each has one partition'],
      answer: 1,
      explanation: '500 records × 2 s is far beyond 300 s between polls. Heartbeats come from a background thread and do not help; the poll interval is what is exceeded. Fewer records per poll keeps each loop short.',
    },
  ],
};
