import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Start with numbers, not boxes' },
    {
      type: 'p',
      text: 'A design starts from what the system has to do and how much of it. Before drawing anything, turn the requirements into four numbers: **requests per second**, **stored bytes**, **bandwidth**, and the ratio of **peak to average**. You want the order of magnitude, not precision: whether you need one node, ten or a thousand. A day has 86,400 seconds, call it 10⁵, so one million requests a day is only about 12 a second. Users do not spread themselves evenly over the day, though, and it is the peak that breaks things.',
    },
    {
      type: 'code',
      title: 'An order-status store, estimated in seven lines',
      code: `orders            12,000,000 per day
writes   average  12M × 6 events / 86,400 s        =    833 /s
writes   peak     × 5 (flash sale)                 =  4,167 /s
reads    average  12M × 20 lookups / 86,400 s      =  2,778 /s
reads    peak     × 5                              = 13,889 /s
storage           72M events/day × 1 KB × 90 days  =   6.48 TB per copy, × 3 copies = 19.4 TB
traffic  out      13,889 reads/s × 1 KB × 8        =    111 Mbit/s`,
    },
    {
      type: 'list',
      items: [
        'Ask which operations matter, how large one item is, how long it must be kept, and how the load moves over a day and a year.',
        'Divide by what **one node** really sustains, measured on your hardware with your schema. At 1,000 durable writes a second per node, 4,167 writes need at least five shards.',
        'Copies multiply storage and write work. They do not add write capacity, because every copy performs every write.',
        'Leave headroom: for the disk (compaction, rebuilds), for growth, and for the load that moves to the other nodes when one of them dies.',
        'Then ask the question no arithmetic answers: when things go wrong, what may this system get wrong, and what may it never get wrong?',
      ],
    },
    { type: 'heading', text: 'Replication: one leader, some followers' },
    {
      type: 'p',
      text: 'Keeping copies on several machines lets data survive a failure and spreads reads. In the most common arrangement one node, the **leader** (primary), accepts every write and streams its log to **followers** (standbys, replicas), which apply it in the same order. The important choice is what `COMMIT` waits for.',
    },
    {
      type: 'table',
      head: ['PostgreSQL setting', 'COMMIT returns after', 'If the primary dies for good', 'Price'],
      rows: [
        ['No synchronous standby (default)', 'The primary’s own disk has the WAL', 'The last moments of acknowledged writes can be lost', 'None on writes; reads from standbys may be stale'],
        ['`synchronous_commit = on` with `synchronous_standby_names`', 'A synchronous standby has flushed the WAL as well', 'The write is on another disk', 'One round trip per commit; commits wait if no such standby answers'],
        ['`synchronous_commit = remote_apply`', 'A synchronous standby has replayed it', 'As above, and that standby already shows the write to readers', 'Also waits for replay'],
      ],
    },
    {
      type: 'p',
      text: 'With asynchronous replication a follower is always a little in the past. That **replication lag** is usually milliseconds, and sometimes seconds or minutes: after a bulk load, during a long query on the standby, on a slow link. Users notice when they save something, the next page reads from a follower, and their change has vanished. They need **read-your-writes**: a session sees at least its own writes. Three common ways to provide it:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Read from the leader for a short while after a write, or always for data that only its owner edits (their profile, their basket).',
        'Remember the log position of the session’s last write and use a follower only once it has replayed that far. That is the code below.',
        'Keep each session on one follower. This gives **monotonic reads**, so time never runs backwards, but not read-your-writes by itself.',
      ],
    },
    {
      type: 'code',
      title: 'Read-your-writes with WAL positions (PostgreSQL)',
      code: `-- on the primary, right after COMMIT; keep the result in the user's session
SELECT pg_current_wal_lsn();                              -- 0/3A39DA8

-- on a standby, before reading for that user
SELECT pg_last_wal_replay_lsn() >= '0/3A39DA8'::pg_lsn;   -- t: read here
                                                          -- f: try another standby or the primary

-- how far behind is everyone? (on the primary)
SELECT application_name, sync_state, replay_lag,
       pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) AS bytes_behind
FROM pg_stat_replication;`,
    },
    { type: 'heading', text: 'Quorums: N, W and R' },
    {
      type: 'p',
      text: 'Dynamo-style stores such as Cassandra and ScyllaDB have no leader. Each item has **N** copies, any of them can take a write, a write counts as done when **W** copies confirm it, and a read asks **R** copies and keeps the newest answer. If `R + W > N`, the copies you read and the copies that confirmed must share at least one, so a read that starts after a write was acknowledged meets that write. In Cassandra, N is the replication factor and W and R are consistency levels: `QUORUM` is ⌊N/2⌋ + 1.',
    },
    {
      type: 'table',
      head: ['N / W / R', 'R + W > N', 'Copies that may be down', 'Fits'],
      rows: [
        ['3 / 1 / 1', 'No', '2 for writes, 2 for reads', 'Metrics, likes, caches: fast, may be stale, an acknowledged write can die with one node'],
        ['3 / 2 / 2', 'Yes', '1 and 1', 'The usual choice across three zones'],
        ['3 / 3 / 1', 'Yes', '0 for writes', 'Fast reads, but one lost node stops all writes'],
        ['3 / 1 / 3', 'Yes', '0 for reads', 'Fast writes, but one lost node stops all reads'],
        ['5 / 3 / 3', 'Yes', '2 and 2', 'Survives any two lost copies, for 5/3 of the hardware'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'What the overlap does not promise',
      text: 'It is not a transaction and not linearizability. Two concurrent writes to one key still conflict, and last-write-wins by timestamp silently drops one of them, the wrong one if clocks disagree. A write that reached fewer than W copies returns an error but is not rolled back, so a later read may still find it. While a write is in progress, one reader can see the new value and the next reader the old one. And with a **sloppy quorum**, where stand-in nodes hold writes for unreachable ones, the W and R sets may not overlap at all. For “only if it has not changed” you need compare-and-set, which is a consensus operation: Cassandra’s `IF` clause runs Paxos.',
    },
    { type: 'heading', text: 'CAP, stated correctly' },
    {
      type: 'p',
      text: '“Pick two of three” is misleading, because a network partition is not something you pick: links fail. CAP says something narrower. **While a partition lasts**, a node that cannot reach the others must either answer from what it has, and risk being wrong (**A**, available), or refuse to answer (**C**, consistent). Here C means linearizable, and A means that every working node answers every request, which is stricter than “99.99 % uptime”. When the network is healthy, CAP asks nothing of you. The choice can also differ per operation: showing a basket may be A while paying for it is C.',
    },
    {
      type: 'p',
      text: '**PACELC** adds the part you pay for every day: if there is a **P**artition, choose **A** or **C**; **E**lse, choose **L**atency or **C**onsistency. A coordinated read or write needs at least one round trip to other copies: about a millisecond between zones, often 100 ms or more between continents. DynamoDB makes the trade visible in its API: reads are eventually consistent by default, and `ConsistentRead: true` costs twice the read capacity.',
    },
    {
      type: 'table',
      head: ['Model, strongest first', 'What a reader may assume', 'Where you meet it'],
      rows: [
        ['Linearizable', 'One copy, as it were: once a write is acknowledged, every later read by anyone sees it', 'etcd by default, Spanner, a single leader that checks it still leads'],
        ['Causal', 'If B was written by someone who had seen A, nobody sees B without A', 'MongoDB causally consistent sessions'],
        ['Read-your-writes, monotonic reads', 'My own writes are there, and time does not run backwards for me', 'LSN routing, sticky sessions'],
        ['Eventual', 'If writes stop, the copies agree some day', 'Asynchronous followers, DNS, Cassandra at `ONE`'],
      ],
    },
    { type: 'heading', text: 'Partitioning: splitting the data' },
    {
      type: 'p',
      text: 'Replication copies all the data; **partitioning** (sharding) splits it, and it is the only way to add write capacity and storage. Everything depends on the **partition key**: it decides which shard owns a row and which queries can be answered by one shard. Most systems combine both, with every shard replicated on its own.',
    },
    {
      type: 'table',
      head: ['', 'By range of the key', 'By hash of the key'],
      rows: [
        ['Good at', 'Range scans in key order', 'Spreading keys evenly'],
        ['Bad at', 'Keys that grow, such as timestamps and sequences: every new row lands on the last shard', 'Range scans: they have to ask every shard'],
        ['Hot spots', 'A busy range; systems split it automatically or by hand', 'One very busy key: hashing spreads keys, not the traffic to a single key'],
        ['Examples', 'HBase, CockroachDB, Spanner, MongoDB ranged sharding', 'Cassandra, DynamoDB, Redis Cluster, MongoDB hashed sharding'],
      ],
    },
    {
      type: 'p',
      text: 'A **hot partition** is a shard that gets far more than its share: a celebrity, a flash-sale merchant, today’s date. More shards do not help when one key is hot, because a key is never split. DynamoDB, for example, caps every partition at 1,000 write units and 3,000 read units a second. The remedies are a better key (`order_id` instead of `merchant_id`), or salting the hot key into a fixed number of buckets (`merchant_id#07`), which costs a read of every bucket when you want the whole. A cache in front helps with hot reads, not with hot writes.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Resharding is moving data under load',
      text: 'With `hash(key) % shards`, going from 5 to 6 shards gives 5 of every 6 keys a new home: 5.4 TB of a 6.5 TB data set crosses the network while the system serves its peak. So systems fix the number of logical partitions up front, far more than the nodes, and move whole partitions: Redis Cluster always has 16,384 slots, and Cassandra gives each node several ranges of a hash ring (consistent hashing, which the Load Balancer Plaza covers). Choose the partition key as if you could never change it, because changing it means rewriting everything.',
    },
    { type: 'heading', text: 'Consensus, elections and split brain' },
    {
      type: 'p',
      text: 'Someone has to decide who the leader is, also when messages get lost and nodes pause. Consensus protocols such as **Raft** and Paxos do it with **majorities**. Time is divided into numbered **terms**. A follower that hears no heartbeat for an election timeout starts a new term and asks for votes; each node votes at most once per term, and only for a candidate whose log is at least as up to date as its own. Two majorities of the same group always overlap, so a term has at most one leader, and every committed entry is known to at least one voter of every future election. An entry is committed once a majority has stored it.',
    },
    {
      type: 'table',
      head: ['Members', 'Majority', 'May fail', 'Remark'],
      rows: [
        ['1', '1', '0', 'No redundancy'],
        ['2', '2', '0', 'Worse than one: either failure stops it'],
        ['3', '2', '1', 'The usual choice: one member per zone'],
        ['4', '3', '1', 'Costs more than 3 and tolerates no more'],
        ['5', '3', '2', 'Survives a failure during maintenance'],
      ],
    },
    {
      type: 'p',
      text: 'The opposite is **split brain**: two nodes that both believe they lead. It happens when failover is decided by a timeout seen from one place, since “I cannot reach it” and “it is dead” look the same. A majority stops a second leader from being **elected**. It does not stop the old one from still **acting**: a process can pause for 40 seconds in a garbage collection or a VM migration, wake up, and write as if nothing had happened. The cure is a **fencing token**: every lease carries a number that only grows, every write carries the number, and the storage rejects a number lower than the highest it has seen.',
    },
    {
      type: 'sequence',
      title: 'A paused leader and a fencing token',
      actors: ['worker 1', 'lease service', 'worker 2', 'storage'],
      messages: [
        { from: 0, to: 1, label: 'acquire lease', note: 'granted: token 33, 30 s' },
        { from: 0, to: 0, label: 'pauses for 40 s', note: 'the lease expires meanwhile' },
        { from: 2, to: 1, label: 'acquire lease', note: 'granted: token 34' },
        { from: 2, to: 3, label: 'write, token 34', note: 'accepted: highest is now 34' },
        { from: 0, to: 3, label: 'write, token 33', note: 'rejected: 33 < 34' },
      ],
    },
    {
      type: 'code',
      title: 'The storage side of a fencing token (SQL)',
      code: `UPDATE ledger_state
SET    balance = $1, fencing_token = $2
WHERE  account_id = $3
  AND  fencing_token <= $2;
-- UPDATE 1: accepted
-- UPDATE 0: a newer leader has already written here; stop, you are not the leader any more`,
    },
    { type: 'heading', text: 'Choosing means naming the trade-off' },
    {
      type: 'p',
      text: 'There is no best architecture, only one whose costs you accept. A good design document says for each decision what you gain, **what you give up**, and what would make you change your mind. If you cannot name the price of a choice, you have not finished evaluating it.',
    },
    {
      type: 'table',
      head: ['Requirement', 'Choice', 'What it costs'],
      rows: [
        ['Money must never be counted twice', 'One leader per account, synchronous copy, consensus for failover', 'Tens of seconds without writes during a failover; a round trip per commit'],
        ['A user must see their own edit', 'Asynchronous followers with LSN routing', 'A little code in the read path; others see the edit later'],
        ['Order tracking survives losing a zone', 'N = 3, W = 2, R = 2, hashed by order id', 'Three times the storage; per-merchant queries ask every shard'],
        ['Product views may be off by a few', 'N = 3, W = 1, R = 1', 'Stale reads, and a small loss when a node dies'],
        ['One primary is enough for two years', 'A single PostgreSQL with a standby', 'A migration later, if growth proves the estimate wrong'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where this building simplifies',
      text: 'The visualization uses fixed replication lags and hop times, and a Raft group without pre-vote whose first election succeeds. The lab replays 4,000 write-then-read pairs in which every operation draws its own replica delays; it leaves out read repair, hinted handoff and concurrent writers, and its per-node limits are round numbers you should replace with your own measurements. The challenge steps one second at a time with a fixed 400 ms of replication lag, a one-second promotion and Patroni’s default timers at one fixed phase. Real systems add variance; the failure modes are the same.',
    },
  ],
  check: [
    {
      question: 'A service handles 50 million requests a day and its peak is four times the average. Roughly how many requests a second must it survive?',
      options: ['About 580', 'About 2,300', 'About 14,000', 'About 35,000'],
      answer: 1,
      explanation: '50M / 86,400 ≈ 580 a second on average, and four times that is about 2,300. Size for the peak, plus the headroom you need when a node is down.',
    },
    {
      question: 'With N = 3, W = 1 and R = 1, a read right after an acknowledged write returns the old value. Which change guarantees that such a read meets the write, and still lets both reads and writes continue with one copy down?',
      options: ['N = 5, W = 1, R = 1', 'N = 3, W = 3, R = 1', 'N = 3, W = 2, R = 2', 'N = 3, W = 1, R = 2'],
      answer: 2,
      explanation: '2 + 2 > 3, so the two sets share a copy, and both quorums can still be reached with two copies left. W = 3 also overlaps, but a single lost copy stops every write. 1 + 2 = 3 is not greater than 3.',
    },
    {
      question: 'Which statement about CAP is correct?',
      options: [
        'A system must permanently give up one of consistency, availability and partition tolerance',
        'During a partition, a node cut off from the others must either refuse requests or risk an inconsistent answer',
        'Asynchronous replication makes a system both consistent and available',
        'CAP requires every system to trade latency for consistency at all times',
      ],
      answer: 1,
      explanation: 'The choice exists only while a partition lasts, and it can differ per operation. The everyday trade between latency and consistency is the “else” part of PACELC, not CAP.',
    },
    {
      question: 'Events are partitioned by `merchant_id`. During a sale one merchant produces 30 % of all writes and its shard is overloaded. You double the number of shards. What happens?',
      options: [
        'The hot shard’s load is halved',
        'All shards become equally loaded',
        'The hot shard still receives that merchant’s 30 %, because one key is never split',
        'The merchant’s data is lost during the move',
      ],
      answer: 2,
      explanation: 'Hashing spreads keys, not the traffic of a single key. Use a finer key such as the order id, or salt the hot key into several buckets and read them all when you need the whole.',
    },
    {
      question: 'A monitor in zone B promotes the standby because it cannot reach the primary in zone A, which is in fact alive. Which design prevents two writable primaries?',
      options: [
        'A longer timeout before the promotion',
        'A second monitor, promoting when either of them loses contact',
        'A lease held by a majority of three zones, which the old primary must renew or stop writing',
        'Synchronising the clocks of both nodes',
      ],
      answer: 2,
      explanation: 'No timeout distinguishes “dead” from “unreachable”. A majority can choose only one leader, and a lease makes the old one stop by itself. Fencing tokens protect the storage from a leader that has not noticed yet.',
    },
  ],
};
