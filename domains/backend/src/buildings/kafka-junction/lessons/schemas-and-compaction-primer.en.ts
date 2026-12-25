import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A topic outlives the code that wrote it' },
    {
      type: 'p',
      text: 'An HTTP answer is read once, seconds after it was written. A record in Kafka may be read next year, by a program that does not exist yet, and it was written by a version of the producer that nobody runs any more. Two questions follow. Can the reader still **understand** the record? That is a matter of schemas. And is the record still **there**? That is a matter of retention and compaction. Kafka itself helps only with the second. To a broker, key and value are just bytes, and it stores a broken record as gladly as a good one.',
    },
    { type: 'heading', text: 'Three formats' },
    {
      type: 'table',
      head: ['', 'Avro', 'Protobuf', 'JSON Schema'],
      rows: [
        ['On the wire', 'Binary, values only, in the order of the schema', 'Binary, each value with its field number', 'JSON text with all field names'],
        ['Reading needs', 'The exact schema it was written with, plus your own', 'Your own `.proto`; unknown numbers are skipped', 'Nothing; the schema only validates'],
        ['A field is identified by', 'Its name', 'Its number. Never use a number again: mark it `reserved`', 'Its name'],
        ['A missing field', 'The default in the reader’s schema, otherwise an error', 'The type’s zero value (0, "", false)', 'Whatever the code does with it'],
        ['Fits when', 'Kafka and data pipelines are the centre', 'You use gRPC as well', 'People must be able to read it, and size does not matter much'],
      ],
    },
    {
      type: 'p',
      text: 'Avro is the most common one around Kafka. The reader holds two schemas side by side, the one of the writer and its own, and **resolves** the differences. A field that only the writer knows is skipped. A field that only the reader knows gets the default from the reader’s schema. An `int` may be read as a `long`, but not the reverse. If a rule is missing, reading fails, for example with `Found shop.Payment, expecting shop.Payment, missing required field currency`.',
    },
    {
      type: 'code',
      title: 'payment.avsc, version 3',
      code: `{
  "type": "record", "name": "Payment", "namespace": "shop",
  "fields": [
    {"name": "payment_id", "type": "string"},
    {"name": "cents",      "type": "long"},
    {"name": "channel",    "type": "string", "default": "web"},
    {"name": "currency",   "type": "string", "default": "EUR"}
  ]
}`,
    },
    {
      type: 'p',
      text: 'A default is a statement about the **past**. "EUR" is right here only because every payment before this version really was in euros. If you do not know, use a nullable field (`["null", "string"]` with the default `null`), so that a reader can tell "unknown" from a value.',
    },
    { type: 'heading', text: 'What a schema registry does' },
    {
      type: 'p',
      text: 'Nobody wants to send the whole schema with each record. A **schema registry** stores the versions and gives each schema an id. With Confluent’s serializers a value starts with a zero byte and four bytes with the id. A consumer fetches an id it has not seen before once, and keeps it in memory. Versions are collected under a **subject**, by default the topic name plus `-value` or `-key`. Its second task is the more important one: before it accepts a new version, it compares it with the earlier ones.',
    },
    {
      type: 'sequence',
      title: 'From the first record to the first read',
      actors: ['Producer', 'Schema registry', 'Broker', 'Consumer'],
      messages: [
        { from: 0, to: 1, label: 'POST /subjects/payments-value/versions', note: 'compatibility check' },
        { from: 1, to: 0, label: '{"id": 103}' },
        { from: 0, to: 2, label: 'record: 00 | 00 00 00 67 | Avro bytes', note: '0x67 = 103' },
        { from: 2, to: 3, label: 'the same bytes', note: 'the broker checks nothing' },
        { from: 3, to: 1, label: 'GET /schemas/ids/103', note: 'only the first time' },
        { from: 1, to: 3, label: 'the writer’s schema' },
      ],
    },
    {
      type: 'code',
      title: 'Ask before you merge',
      code: `$ curl -s localhost:8081/config/payments-value?defaultToGlobal=true
{"compatibilityLevel":"BACKWARD"}

# would this version be accepted? (nothing is stored)
$ curl -s -X POST -H 'Content-Type: application/vnd.schemaregistry.v1+json' \\
    --data @payment-v4.json \\
    'localhost:8081/compatibility/subjects/payments-value/versions/latest?verbose=true'
{"is_compatible":false,"messages":["…READER_FIELD_MISSING_DEFAULT_VALUE…"]}

$ curl -s -X PUT -H 'Content-Type: application/vnd.schemaregistry.v1+json' \\
    --data '{"compatibility": "BACKWARD_TRANSITIVE"}' localhost:8081/config/payments-value
{"compatibility":"BACKWARD_TRANSITIVE"}`,
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Register in the pipeline, not in production',
      text: 'By default the serializer registers new schemas by itself (`auto.register.schemas=true`). Then the first instance with a bad schema finds out at run time, with a 409 on every send. Set it to `false`, check and register schemas in CI, and an incompatible change fails in the pull request.',
    },
    { type: 'heading', text: 'Compatibility tells you whom to deploy first' },
    {
      type: 'table',
      head: ['Level', 'Promise', 'Safe changes in Avro', 'Deploy first'],
      rows: [
        ['`BACKWARD` (default)', 'The **new** schema reads **old** data', 'Remove a field; add one with a default; `int` → `long`', 'Consumers'],
        ['`FORWARD`', 'The **old** schema reads **new** data', 'Add a field; remove one that has a default', 'Producers'],
        ['`FULL`', 'Both', 'Add or remove only fields with a default', 'Any order'],
        ['`NONE`', 'Nothing', 'You check it yourself', 'Everyone together, or a new topic'],
      ],
    },
    {
      type: 'p',
      text: 'The order follows from the promise. With `BACKWARD`, an updated consumer understands old and new records, so it can go first, while a consumer that is still on the old version may fail on the first new record. The usual accident is therefore a change that passed the registry and still stops a service, because the producer was deployed on Tuesday and the consumers on Thursday.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'BACKWARD only looks at the latest version',
      text: 'Without the suffix `_TRANSITIVE` the registry compares with **one** version, the last. Version 2 adds `channel` with a default, version 3 removes the default: 3 can read 2, so it is accepted. It cannot read version 1. As long as records of version 1 are in the topic, a replay from offset 0 fails on them. If you keep data for long or rebuild state from it, use `BACKWARD_TRANSITIVE`.',
    },
    {
      type: 'list',
      items: [
        '**Renaming** is adding plus removing. In Avro an `alias` in the reader’s schema helps readers of old data. Often it is wiser to live with the old name.',
        '**Meaning** has no check. If `amount` holds euros until May and cents from June, every registry says yes. Add a new field for a new meaning.',
        '**A change that breaks for good** gets a new topic, `payments.v2`. Publish to both for a while, or translate with a small service, move the consumers one by one, and then switch the old one off.',
        '**Key schemas** should practically never change. Other bytes mean another partition, and in a compacted topic another key.',
      ],
    },
    { type: 'heading', text: 'Retention forgets by age, compaction by key' },
    {
      type: 'p',
      text: 'With `cleanup.policy=delete`, the default, Kafka deletes whole segments when they are older than `retention.ms` (7 days) or the partition exceeds `retention.bytes` (no limit by default). That suits events whose value fades. With `cleanup.policy=compact` age is irrelevant: for each key the **newest** record stays, and older ones may go. The topic becomes a table that others can load by reading it from the beginning. Kafka uses this itself, for `__consumer_offsets` and for the changelog topics behind Kafka Streams’ state stores.',
    },
    {
      type: 'table',
      head: ['', '`delete`', '`compact`', '`compact,delete`'],
      rows: [
        ['Question', 'What happened lately?', 'What is true now?', 'What is true now, for things that were active lately?'],
        ['Example', 'Clicks, order events', 'Customer addresses, prices, settings', 'Sessions, changelogs of time windows'],
        ['Key', 'Optional', '**Required**: a record without a key is refused', '**Required**'],
        ['A new consumer gets', 'The last seven days', 'At least the newest value per key', 'The same, except for what has expired'],
      ],
    },
    {
      type: 'list',
      items: [
        'The **active segment** is never compacted. It is closed after 1 GiB (`segment.bytes`) or 7 days (`segment.ms`). In a small topic, duplicates can therefore stay for a week.',
        'A log is cleaned when about half of it is new since the last pass (`min.cleanable.dirty.ratio`, 0.5). `max.compaction.lag.ms` forces a pass after a given time, `min.compaction.lag.ms` protects young records.',
        'Order and offsets stay as they are. Gaps are normal, so never compute the number of records from offsets.',
        'Compaction promises **at least** the newest value, not exactly one record per key. Consumers apply records in order, and the last one wins.',
      ],
    },
    { type: 'heading', text: 'Tombstones, and choosing the key' },
    {
      type: 'code',
      title: 'A compacted topic, and how to delete from it (since Kafka 4.2 the last options are called --reader-property)',
      code: `$ kafka-topics --bootstrap-server kafka-1:9092 --create --topic customer-cities \\
    --partitions 6 --replication-factor 3 \\
    --config cleanup.policy=compact --config delete.retention.ms=604800000
Created topic customer-cities.

# a key with a null value is a tombstone: "forget c-102"
$ echo 'c-102:NULL' | kafka-console-producer --bootstrap-server kafka-1:9092 --topic customer-cities \\
    --property parse.key=true --property key.separator=: --property null.marker=NULL`,
    },
    {
      type: 'p',
      text: 'A tombstone removes the older values at the next pass. It stays itself for another `delete.retention.ms` (24 hours by default), so that consumers which are a little behind get to see it. After that it is removed too, **whether or not every group has read it**. A consumer that was away for longer keeps the deleted key forever, with a lag of zero. Set the value above your longest possible outage. If a consumer was away longer, let it start again with an empty store from the beginning. The same applies to erasing personal data: a tombstone starts the deletion, and `max.compaction.lag.ms` limits how long the old value can stay on disk.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'In a compacted topic the key is a primary key',
      text: 'The key must name exactly the thing the value describes in full. If the key is the customer, but each value is about one channel or one address, the newer record deletes unrelated data. Records that only carry a change ("+5 points") are just as unsuitable: only the last change would be left. Such losses stay invisible until the first consumer rebuilds its state.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where this building simplifies',
      text: 'The simulations show one partition, count time in hours and let the cleaner run on cue. The lab knows only records with three simple types and leaves out unions, aliases and nested records. Error texts and JSON answers differ a little between versions of the clients and of the registry.',
    },
  ],
  check: [
    {
      question: 'A subject is set to `BACKWARD`, and version 3 turns `cents` from `int` into `long`. The registry accepts it. Which deployment is safe?',
      options: ['Producers first, because the registry has approved the schema', 'Consumers first: the new schema reads old and new records, while old consumers cannot read a `long` as an `int`', 'Any order, because both types are whole numbers', 'None, because a type may never change in Avro'],
      answer: 1,
      explanation: '`BACKWARD` promises that the new schema reads old data and nothing about old consumers. An Avro `int` can be promoted to `long`, not the other way round. Only when all consumers are updated may the first `long` be written.',
    },
    {
      question: 'Version 2 added a field with a default, version 3 removes the default. The level is `BACKWARD`. What happens?',
      options: ['The registry refuses version 3', 'It is accepted and harmless, because all producers send the field by now', 'The old records are rewritten to version 3', 'It is accepted, but a consumer with version 3 fails on records of version 1 that are still in the topic'],
      answer: 3,
      explanation: 'The check only covers version 2, in which the field exists. Records of version 1 have no such field, and the reader has no default any more. `BACKWARD_TRANSITIVE` compares with all versions and refuses the change.',
    },
    {
      question: 'A consumer of a compacted topic was switched off for five days. `delete.retention.ms` has its default. What can go wrong when it continues from its committed offset?',
      options: ['It may have missed tombstones and keeps keys that were deleted', 'It gets an error, because the offset has been compacted away', 'It misses the newest values of some keys', 'Nothing, because compaction waits for all consumer groups'],
      answer: 0,
      explanation: 'The newest value of every living key is still there, so nothing current is lost. A tombstone, however, may go 24 hours after its first pass. The consumer never hears of the deletion. It should rebuild its state from the beginning.',
    },
    {
      question: 'A compacted topic `stock` has the key `product_id`, and each value contains a warehouse and the quantity there. What is the problem?',
      options: ['Compaction needs values without nested data', 'The order of the records of one product is lost', 'The record of one warehouse removes the records of the others; the key should be `product_id:warehouse`, or the value should list all warehouses', 'There is none, as long as `retention.ms` is long enough'],
      answer: 2,
      explanation: 'For compaction, two records with the same key are two versions of the same thing. Key and value must describe the same unit. `retention.ms` plays no part with `cleanup.policy=compact`.',
    },
  ],
};
