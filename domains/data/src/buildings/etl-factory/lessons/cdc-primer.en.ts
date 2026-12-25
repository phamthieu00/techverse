import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'From "copy the day" to "copy the changes"' },
    {
      type: 'p',
      text: 'The nightly load in this building asks the source which rows changed yesterday. That works until somebody needs the copy to be minutes old, needs to know about deleted rows, or needs every state a row went through. **Change data capture** (CDC) turns the question around: instead of asking a table what it looks like now, a pipeline receives each insert, update and delete as an event and applies it to the copy.',
    },
    {
      type: 'table',
      head: ['', 'Polling updated_at', 'Triggers', 'Reading the log'],
      rows: [
        ['How', 'SELECT … WHERE updated_at > :last', 'A trigger writes every change to a side table', 'Decode the write-ahead log (WAL)'],
        ['Deletes', 'Never seen', 'Seen', 'Seen'],
        ['States between two reads', 'Lost', 'Seen', 'Seen'],
        ['Rows of late commits', 'Can be skipped', 'Seen', 'Seen, in commit order'],
        ['Cost for the source', 'A query with an index per poll', 'Extra writes in every transaction', 'Little CPU, but WAL is kept until it is read'],
        ['Needs', 'A reliable updated_at column', 'Permission to add triggers', 'Replication rights and a log reader to operate'],
      ],
    },
    { type: 'heading', text: 'What polling cannot see' },
    {
      type: 'list',
      items: [
        '**Deleted rows.** A row that is gone does not match any WHERE clause. The copy keeps it for ever unless the application marks rows as deleted, or a job compares all keys from time to time.',
        '**Late commits.** In PostgreSQL `now()` is the start of the transaction. A transaction that runs from 09:08 to 09:18 commits rows stamped 09:08, and a poll at 09:16 has already moved its watermark past them. Reading the last few minutes again on every poll covers this, as long as no transaction is longer than the overlap.',
        '**Equal timestamps.** With `updated_at > :last`, rows that share the last timestamp but arrive later are skipped. With `>=` they are read twice, which is harmless if the write is a merge.',
        '**Updates that forget the column.** One manual `UPDATE` without `updated_at = now()` is invisible. A trigger that sets the column is safer than a convention.',
      ],
    },
    { type: 'heading', text: 'Reading the log' },
    {
      type: 'p',
      text: 'PostgreSQL writes each change to the WAL before the changed table pages go to disk, for its own recovery. **Logical decoding** turns those records back into row changes and hands them over one transaction at a time, in commit order. It needs `wal_level = logical` (a restart in PostgreSQL 18 and earlier), a role with the `REPLICATION` attribute, a **publication** that lists the tables, and a **replication slot** that remembers how far the consumer has read. Debezium is a widely used reader: it runs as a Kafka Connect source connector and writes one topic per table.',
    },
    {
      type: 'code',
      title: 'Looking at a slot by hand, with the test_decoding plugin',
      code: `SELECT pg_create_logical_replication_slot('peek', 'test_decoding');

BEGIN;
UPDATE orders SET amount = 150 WHERE order_id = 1003;
UPDATE orders SET status = 'paid' WHERE order_id = 1003;
COMMIT;
DELETE FROM orders WHERE order_id = 1001;

SELECT data FROM pg_logical_slot_peek_changes('peek', NULL, NULL);
 BEGIN 771
 table public.orders: UPDATE: order_id[integer]:1003 status[text]:'pending' amount[integer]:150
 table public.orders: UPDATE: order_id[integer]:1003 status[text]:'paid' amount[integer]:150
 COMMIT 771
 BEGIN 772
 table public.orders: DELETE: order_id[integer]:1001
 COMMIT 772

SELECT pg_drop_replication_slot('peek');   -- never leave a slot behind`,
    },
    {
      type: 'terms',
      items: [
        { term: 'LSN', definition: 'Log sequence number: a position in the WAL. It only grows, so it can decide which of two changes is newer.' },
        { term: 'Replication slot', definition: 'A named position on the server. PostgreSQL keeps all WAL the slot still needs, even while no consumer is connected.' },
        { term: 'Initial snapshot', definition: 'One full read of the tables at exactly the slot\'s starting position. The log does not go back to the first row, so without it the copy knows only rows that changed since.' },
        { term: 'Replica identity', definition: 'Which old values the WAL records for an update or delete. By default the primary key only. `ALTER TABLE … REPLICA IDENTITY FULL` records the whole old row, at the price of more WAL.' },
        { term: 'Tombstone', definition: 'A Kafka message with a key and a null value. Debezium sends one after each delete event (`tombstones.on.delete`, default true), so that log compaction can remove all messages of that key.' },
      ],
    },
    {
      type: 'sequence',
      title: 'Starting a connector without losing or repeating a change',
      actors: ['Connector', 'PostgreSQL', 'Kafka'],
      messages: [
        { from: 0, to: 1, label: 'create slot at position L', note: 'exports a snapshot at L' },
        { from: 0, to: 1, label: 'SELECT all rows at that snapshot' },
        { from: 1, to: 0, label: 'rows', note: 'op = r' },
        { from: 0, to: 2, label: 'one message per row' },
        { from: 0, to: 1, label: 'START_REPLICATION from L' },
        { from: 1, to: 0, label: 'changes after L', note: 'op = c, u, d' },
        { from: 0, to: 2, label: 'messages keyed by primary key' },
        { from: 0, to: 1, label: 'confirm position', note: 'older WAL may go' },
      ],
    },
    {
      type: 'code',
      title: 'A Debezium update event, shortened',
      code: `key:   {"order_id": 1003}
value: {
  "op": "u",
  "before": null,
  "after": {"order_id": 1003, "status": "paid", "amount": 150},
  "source": {"db": "shop", "schema": "public", "table": "orders",
             "txId": 771, "lsn": 24023128, "ts_ms": 1776330600000}
}`,
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Two fields that are emptier than expected',
      text: '`before` is null on updates and holds only the key on deletes, unless the replica identity is FULL. And a large value stored out of line (TOAST) that did not change is not in the WAL record at all: Debezium puts the placeholder `__debezium_unavailable_value` there. An apply job that writes it blindly destroys the real value. A table without a primary key is worse: PostgreSQL refuses its updates and deletes once it is in a publication that includes them.',
    },
    { type: 'heading', text: 'Applying changes so that repeats do no harm' },
    {
      type: 'p',
      text: 'Delivery is **at least once**. The connector stores its position from time to time, so after a crash it sends the last stretch again. Order is guaranteed only per key: the primary key is the message key, so all changes of one row share a partition. Three rules turn that into a correct copy. Reduce each batch to the newest change per key. Accept a change only if its LSN is higher than the one the row already has. Keep deleted rows as marked rows, because an empty place cannot refuse an old insert that arrives again.',
    },
    {
      type: 'code',
      title: 'An idempotent apply for one micro-batch',
      code: `MERGE INTO orders_replica t
USING (
  SELECT * FROM (
    SELECT b.*, ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY lsn DESC) AS rn
    FROM batch b
  ) x WHERE rn = 1                       -- MERGE fails if two source rows hit one target row
) s
ON t.order_id = s.order_id
WHEN MATCHED AND s.lsn > t.lsn THEN      -- old news is ignored
  UPDATE SET status = s.status, amount = s.amount,
             lsn = s.lsn, is_deleted = (s.op = 'd')
WHEN NOT MATCHED THEN
  INSERT (order_id, status, amount, lsn, is_deleted)
  VALUES (s.order_id, s.status, s.amount, s.lsn, s.op = 'd');

CREATE VIEW orders_current AS
SELECT order_id, status, amount FROM orders_replica WHERE NOT is_deleted;`,
    },
    {
      type: 'p',
      text: 'Do not use `updated_at` to choose the newest change. Two updates in one transaction carry the same value, and a delete event has no new one: by default it carries only the key, and with `REPLICA IDENTITY FULL` the timestamp of the last update. If the source server is replaced, LSNs start over in a new history: plan a fresh snapshot for that day. Marked rows can be purged once they are older than any replay you allow, for example longer than the retention of the topic. If the source must really forget a person, the purge has to reach the copy and the topic as well.',
    },
    { type: 'heading', text: 'The slot that fills the disk' },
    {
      type: 'p',
      text: 'A slot keeps WAL until its consumer confirms it, and by default there is no limit (`max_slot_wal_keep_size = -1`). A stopped connector, a slot left over from a test, or a connector on a quiet database beside a busy one all end the same way: `pg_wal` grows until the disk is full and PostgreSQL stops. The busy-neighbour case surprises people, because everything is green: WAL is shared by the whole server, but the connector sees changes of its own database only and has nothing to confirm.',
    },
    {
      type: 'code',
      title: 'The query to alert on',
      code: `SELECT slot_name, database, active, wal_status,
       pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS retained
FROM pg_replication_slots
ORDER BY pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn) DESC;

  slot_name  | database | active | wal_status | retained
-------------+----------+--------+------------+----------
 old_test    | shop     | f      | extended   | 212 GB
 dbz_orders  | shop     | t      | reserved   | 38 MB
(2 rows)`,
    },
    {
      type: 'list',
      items: [
        '**Alert** on retained WAL per slot, not only on disk usage, and drop slots that nobody reads.',
        '**Heartbeats** (`heartbeat.interval.ms` with `heartbeat.action.query`) write a small row in the captured database at a regular interval, so the position moves even when the business is quiet. Heartbeats are off by default.',
        '**`max_slot_wal_keep_size`** is the last resort. A slot beyond the limit becomes `lost`, the database lives, and the consumer needs a new snapshot. PostgreSQL 18 adds `idle_replication_slot_timeout` for slots nobody is connected to.',
        '**Failover**: a logical slot exists on one server. From PostgreSQL 17 it can be synchronized to a standby; before that, a failover means recreating the slot and checking for a gap.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'When the table changes shape',
      text: 'Logical decoding does not transport DDL. After `ALTER TABLE … ADD COLUMN` the next event simply has one more field. Adding a nullable column is safe if the copy gets the column first. A rename looks like one field disappearing and another appearing, and a consumer that fills missing fields with NULL will quietly empty a column, the same accident as in the renamed-column scenario of this building. Do it in steps: add the new column, write both, move the readers, then drop the old one. A schema registry with a compatibility rule rejects the breaking version before it reaches the topic.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Rows or facts?',
      text: 'CDC on business tables publishes your internal schema: every consumer now depends on column names. For a copy in the warehouse that is fine. To tell other services that an order was paid, publish a deliberate event through an **outbox** table, taught in Kafka Junction on the Backend island; the same log reader can carry it. And if a copy once a day is enough, the plain incremental load remains the cheaper machine to run.',
    },
  ],
  check: [
    {
      question: 'A poller reads `WHERE updated_at > :last` every 15 minutes and never fails. Which row will it miss for good?',
      options: [
        'A row that was updated three times between two polls',
        'A row inserted by a transaction that started before the last poll and committed after it',
        'A row whose update set the same values again',
        'A row inserted one second after the last poll',
      ],
      answer: 1,
      explanation: 'The row carries the start time of its transaction, which is older than the watermark when it becomes visible. A row updated three times is read once with its latest state: the steps in between are lost, but not the row.',
    },
    {
      question: 'Why does the apply job keep deleted orders as rows with `is_deleted = true`?',
      options: [
        'Kafka needs them to compact the topic',
        'MERGE cannot delete rows',
        'The LSN of the deletion must stay, so that an older insert or update that arrives again is refused',
        'So that the row count matches the source',
      ],
      answer: 2,
      explanation: 'After a replay the creation of a deleted order arrives again. If the row is gone, nothing says that this event is old, and the order comes back. Compaction uses tombstones in the topic, which is a separate matter.',
    },
    {
      question: '`pg_wal` grows by gigabytes an hour. The only slot is active, its connector is healthy, and its database has had no writes since yesterday. What is happening?',
      options: [
        'The connector is too slow and has fallen behind',
        'Autovacuum is blocked, so WAL cannot be removed',
        'The slot is corrupt and must be recreated',
        'Another database on the server writes the WAL, and the connector has no change of its own to confirm a position with',
      ],
      answer: 3,
      explanation: 'WAL is shared by all databases of a server, while a logical slot belongs to one of them. A regular heartbeat change in the captured database lets the connector confirm newer positions.',
    },
    {
      question: 'A batch contains two updates of order 1003 with the same `updated_at`. How do you pick the right one before the MERGE?',
      options: [
        'By the highest LSN',
        'Either will do, since the timestamps are equal',
        'By the latest `updated_at`, with ROW_NUMBER',
        'Pass both on; MERGE applies them in order',
      ],
      answer: 0,
      explanation: 'Changes of one transaction share `now()`, so only the position in the log tells them apart. MERGE raises an error when a second source row tries to change the same target row.',
    },
  ],
};
