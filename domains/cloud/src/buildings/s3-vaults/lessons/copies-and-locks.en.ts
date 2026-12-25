import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'After the 200' },
    {
      type: 'p',
      text: 'The first lesson ended with an object safely stored: strongly consistent, versioned, encrypted. This one follows what S3 can do **after** it has answered your PUT. It can copy the object to another bucket, refuse to delete it until a date, and tell other systems that it exists. All three are configured on the bucket, all three run without your code, and each has a gap that people find during an incident.',
    },
    { type: 'heading', text: 'Replication: a rule for what comes next' },
    {
      type: 'p',
      text: '**Live replication** copies new object versions to one or more other buckets. If the destination is in another Region it is called *Cross-Region Replication* (CRR), in the same Region *Same-Region Replication* (SRR). Both buckets need versioning, and S3 needs an IAM role it may assume to read here and write there. The copy is **asynchronous**: your PUT is answered before it happens. CRR protects against the loss of a Region and brings data closer to readers. SRR is for a second account, or for collecting logs in one place.',
    },
    {
      type: 'code',
      title: 'A rule that says yes and no explicitly',
      code: [
        '$ aws s3api put-bucket-replication --bucket orders-invoices-123456789012 \\',
        '    --replication-configuration file://replication.json',
        '{',
        '  "Role": "arn:aws:iam::123456789012:role/invoices-replication",',
        '  "Rules": [{',
        '    "ID": "invoices-to-frankfurt", "Status": "Enabled", "Priority": 1,',
        '    "Filter": { "Prefix": "invoices/" },',
        '    "DeleteMarkerReplication": { "Status": "Disabled" },',
        '    "SourceSelectionCriteria": { "SseKmsEncryptedObjects": { "Status": "Enabled" } },',
        '    "Destination": {',
        '      "Bucket": "arn:aws:s3:::orders-invoices-copy-123456789012",',
        '      "EncryptionConfiguration": { "ReplicaKmsKeyID": "arn:aws:kms:eu-central-1:123456789012:key/…" },',
        '      "ReplicationTime": { "Status": "Enabled", "Time": { "Minutes": 15 } },',
        '      "Metrics": { "Status": "Enabled", "EventThreshold": { "Minutes": 15 } }',
        '    }',
        '  }]',
        '}',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['What', 'Copied by a live rule?', 'How to get it'],
      rows: [
        ['New versions that match the filter, with metadata and tags', 'Yes', ''],
        ['Objects written before the rule existed', 'No', 'S3 Batch Replication, a job you start'],
        ['Objects under SSE-KMS', 'No, and no error tells you', '`SseKmsEncryptedObjects`, a key in the destination Region, and KMS permissions for the role'],
        ['Delete markers', 'Not unless you ask', '`DeleteMarkerReplication`; not possible for rules that filter by tag'],
        ['Deletes that name a version ID', 'Never', 'By design: a malicious delete does not travel'],
        ['Replicas that another rule made', 'No, copies do not chain', 'A rule from the first bucket to each destination, or Batch Replication'],
        ['What your lifecycle rules do', 'No', 'A lifecycle configuration on the destination too'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Backup or mirror? Decide about delete markers',
      text: 'For a **mirror** that serves readers, replicate delete markers, or deleted files stay visible there. For a **backup**, do not: a script that deletes the wrong prefix would hide the same files in the copy within minutes.',
    },
    { type: 'heading', text: 'Is it there yet?' },
    {
      type: 'p',
      text: 'A HEAD on the source object shows `x-amz-replication-status`: `PENDING`, `COMPLETED` or `FAILED`. The copy says `REPLICA`. A `FAILED` object is not tried again by itself; after you repair the cause, usually a permission, run Batch Replication for the failed ones. Most objects arrive in seconds, but nothing promises it. **Replication Time Control** (RTC) adds the promise: a service level of 99.9 % within 15 minutes, metrics for the backlog, and an event for every object that misses the 15 minutes. It costs extra per GB. Without it, treat the age of your second copy as unknown when you write a recovery plan.',
    },
    { type: 'heading', text: 'Object Lock: a version that cannot be deleted' },
    {
      type: 'p',
      text: 'Versioning protects against accidents, not against somebody who deletes the versions too. **Object Lock** closes that door. It gives a version a *retain until* date, set on the object or taken from a default of the bucket, and until then S3 refuses to delete that version. It needs versioning, and once it is on, neither can be switched off for that bucket.',
    },
    {
      type: 'table',
      head: ['', 'Governance mode', 'Compliance mode', 'Legal hold'],
      rows: [
        ['Ends', 'On its date', 'On its date', 'When somebody removes it'],
        ['Who can delete earlier', 'Whoever has `s3:BypassGovernanceRetention` and sends the bypass header', 'Nobody, the root user included', 'Nobody while it is on'],
        ['Can the date move closer', 'With the same permission', 'No, it can only be extended', 'It has no date'],
        ['Use it for', 'Protection from mistakes, and trying out a policy', 'Regulation, and backups that must survive a stolen admin account', 'A lawsuit or an investigation'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Try compliance mode with one day first',
      text: 'A default retention of ten years in compliance mode, set by mistake, is a bill and possibly a privacy problem for ten years. The only way out is to close the AWS account. Start in governance mode, or with a retention of one day, and check the longest time your erasure rules allow before you set the real one.',
    },
    {
      type: 'p',
      text: 'What a lock does **not** do surprises people. A DELETE without a version ID still succeeds: it adds a delete marker, and the file looks gone. Overwriting the key succeeds too and creates a new version. The locked version sits below, and removing the marker brings it back. Only a DELETE that names the version is refused, with `AccessDenied`. If the data is encrypted with your own KMS key, that key is part of the backup as well: a locked object whose key has been deleted cannot be read.',
    },
    {
      type: 'p',
      text: 'Locks and replication work together. Replicas keep the retention of the source object; if it has none, the default of the destination bucket applies. If the source bucket has Object Lock, the destination needs it as well. A strong and simple layout is an ordinary source bucket and a destination in a separate account with a default retention in compliance mode. The policies for a second account are the subject of the lesson on many accounts in the IAM Gatehouse.',
    },
    { type: 'heading', text: 'Events: at least once, in no particular order' },
    {
      type: 'table',
      head: ['Destination', 'Choose it when', 'Keep in mind'],
      rows: [
        ['Lambda', 'One small reaction per object', 'Asynchronous invocation: configure what happens after the last retry'],
        ['SQS, standard queue', 'Work that may pile up', 'The usual choice in front of a worker; FIFO queues are not accepted directly'],
        ['SNS, standard topic', 'Several readers want the same event', 'Fan-out to one queue per reader'],
        ['EventBridge', 'Filtering on more than prefix and suffix, many targets, archive and replay', 'Switched on once for the bucket; it receives all events and your rules select'],
      ],
    },
    {
      type: 'sequence',
      title: 'Two writes, three messages, wrong order',
      actors: ['orders-app', 'S3', 'SQS', 'consumer'],
      messages: [
        { from: 0, to: 1, label: 'PUT orders/1042.json (paid)' },
        { from: 0, to: 1, label: 'PUT orders/1042.json (refunded)' },
        { from: 1, to: 2, label: 'event: refunded', note: 'sequencer …9CFF0B' },
        { from: 1, to: 2, label: 'event: paid', note: 'sequencer …9BC2E9, smaller, so older' },
        { from: 2, to: 3, label: 'refunded, then paid' },
        { from: 2, to: 3, label: 'paid, delivered once more' },
      ],
    },
    {
      type: 'list',
      items: [
        '**Expect duplicates and disorder.** S3 delivers at least once, usually within seconds, sometimes after a minute or more. Make the consumer idempotent, and for a table that follows the bucket, store the `sequencer` and update only when the new one is greater. Pad the shorter value with zeros on the left, then compare as text, and only for the same key.',
        '**Decode the key.** The key in an event is URL-encoded: `red flower.jpg` arrives as `red+flower.jpg`. Code that skips this works until the first customer uses a space.',
        '**Grant the destination.** The queue policy, topic policy or function policy must allow `s3.amazonaws.com`, limited with `aws:SourceArn` to your bucket. S3 checks this when you save the configuration, and sends an `s3:TestEvent` that your consumer must be able to ignore.',
        '**Never listen where you write.** A function that is triggered by a bucket and writes its result into the same bucket triggers itself. Use a second bucket, or a prefix filter that excludes the output. Lambda detects such loops and stops them after about 16 rounds, if the function writes with a recent AWS SDK. Do not plan with that.',
      ],
    },
    {
      type: 'code',
      title: 'An update that is safe against late messages (PostgreSQL)',
      code: [
        'INSERT INTO catalogue (order_key, status, sequencer)',
        "VALUES (:key, :status, lpad(:sequencer, 32, '0'))",
        'ON CONFLICT (order_key) DO UPDATE',
        '  SET status = EXCLUDED.status, sequencer = EXCLUDED.sequencer',
        '  WHERE catalogue.sequencer < EXCLUDED.sequencer;',
      ].join('\n'),
    },
  ],
  check: [
    {
      question: 'You add a replication rule to a bucket with two years of data. A week later the destination holds only one week of it. What is missing?',
      options: ['Replication Time Control', 'An S3 Batch Replication job for the existing objects', 'Versioning on the source bucket', 'A lifecycle rule on the destination'],
      answer: 1,
      explanation: 'Live replication handles what is written after the rule exists. Existing objects need a Batch Replication job. Without versioning the rule could not have been created at all.',
    },
    {
      question: 'A bucket has a default retention of one year in compliance mode. Somebody runs `aws s3 rm` on a file, without a version ID. What happens?',
      options: ['The command is refused with AccessDenied', 'The file is deleted, because the root user ran it', 'The retention is shortened to today', 'A delete marker hides the file, and the locked version is still there'],
      answer: 3,
      explanation: 'Object Lock protects versions. A delete by name only adds a marker. A delete that names the locked version is the one that gets AccessDenied, for everybody.',
    },
    {
      question: 'A consumer keeps a table in step with a bucket. Which rule makes it correct when events are late, repeated or swapped?',
      options: ['Update a row only if the sequencer of the event is greater than the stored one', 'Skip events whose version ID was already processed', 'Sort every batch by event time', 'Always write the event that arrived last'],
      answer: 0,
      explanation: 'Comparing sequencers for the same key handles all three cases. Skipping duplicates does not help against two different messages in the wrong order, and a batch cannot see the next batch.',
    },
    {
      question: 'New invoices reach the copy, except those encrypted with a KMS key. There is no error in your application. What is the likely reason?',
      options: ['Encrypted objects can never be replicated', 'The copy is still on its way, wait a day', 'The rule does not select SSE-KMS objects, or names no usable key in the destination Region', 'Delete markers are not replicated'],
      answer: 2,
      explanation: 'SSE-KMS objects are an opt-in: the rule must select them, name a key in the Region of the destination, and the role needs permission for both keys.',
    },
  ],
};
