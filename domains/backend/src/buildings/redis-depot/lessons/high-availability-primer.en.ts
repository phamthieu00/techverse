import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'OK means: one machine has it' },
    {
      type: 'p',
      text: 'The first lesson of this depot dealt with one Redis server. One server can fail, and it can be too small. Replication and **Sentinel** answer the first problem, **Redis Cluster** the second (and it brings its own failover). Both rest on one decision that explains most surprises: replication is **asynchronous**. The primary applies a write, answers `OK`, and sends the command to its replicas a moment later. That is why Redis stays fast with replicas attached. It also means that a write you have an `OK` for may exist on a single machine. (Redis commands and log lines still say *master* and *slave* in places; this lesson says primary and replica.)',
    },
    {
      type: 'sequence',
      title: 'How an acknowledged write disappears',
      actors: ['Client', 'redis-a (primary)', 'redis-b (replica)', 'Sentinels'],
      messages: [
        { from: 0, to: 1, label: 'INCR orders:count' },
        { from: 1, to: 0, label: '(integer) 1042' },
        { from: 1, to: 2, label: 'replication stream', note: 'never sent: power loss' },
        { from: 3, to: 1, label: 'PING', note: 'no answer: +sdown, +odown' },
        { from: 3, to: 2, label: 'REPLICAOF NO ONE' },
        { from: 0, to: 2, label: 'INCR orders:count' },
        { from: 2, to: 0, label: '(integer) 1042', note: 'the same number again' },
      ],
    },
    {
      type: 'p',
      text: 'A replica that was away for a moment asks for what it missed, and the primary sends it from the **replication backlog** (`repl-backlog-size`, 1 MB by default). If the gap is larger than the backlog, a **full resync** follows: a new RDB image and a copy of the whole dataset over the network. On a busy instance 1 MB covers less than a second. Raise it, so that a short network problem does not turn into a copy of 20 GB.',
    },
    { type: 'heading', text: 'Two tools against lost writes, and their limits' },
    {
      type: 'code',
      title: 'WAIT for one write, min-replicas for all of them',
      code: `192.0.2.11:6379> SET order:8812 paid
OK
192.0.2.11:6379> WAIT 1 100          # at least 1 replica, at most 100 ms
(integer) 0                          # nobody has confirmed in time: the write stands, but only here

# redis.conf: refuse writes when no replica has confirmed for more than 5 seconds
min-replicas-to-write 1
min-replicas-max-lag 5

192.0.2.11:6379> SET order:8813 paid
(error) NOREPLICAS Not enough good replicas to write.`,
    },
    {
      type: 'list',
      items: [
        '**`WAIT`** blocks one client until enough replicas have confirmed, or the time is up. It returns the number, and it is your job to look at it. It does not undo anything, and it does not make Redis strongly consistent: a failover can still promote a replica without the write. It lowers the risk for the few writes that matter.',
        '**`min-replicas-to-write`** is a fence for the primary itself. Replicas report once a second. If too few have reported within `min-replicas-max-lag` seconds, the primary refuses all writes. It does not prevent loss. It **limits** it, when a primary is cut off from the rest and does not know that it has been replaced.',
        'Setting it to 2 with two replicas turns every restart of a replica into an outage for writers. The default is 0, which switches the check off.',
        'What must never be lost belongs in a database that commits to a majority. Whoever needs unique order numbers should not count them in Redis.',
      ],
    },
    { type: 'heading', text: 'Sentinel: who decides that the primary is dead?' },
    {
      type: 'p',
      text: 'Sentinels are small separate processes that watch the primary, agree on its failure, promote a replica and tell clients the new address. A Sentinel that gets no valid answer for `down-after-milliseconds` (30,000 by default) considers the primary **subjectively down** (`+sdown`). When as many of them agree as the **quorum** says, it is **objectively down** (`+odown`). Then one of them asks for votes and needs a **majority of all Sentinels** to carry out the failover. These are two different numbers. With five Sentinels and a quorum of 2, two are enough to raise the alarm, but three must be reachable to act. The majority rule guarantees that only one side of a split network can promote.',
    },
    {
      type: 'table',
      head: ['Sentinels', 'Majority', 'What happens when the zone of the primary is cut off'],
      rows: [
        ['2 (one beside the primary)', '2', 'One is left on the other side: **no failover**. Two Sentinels are worse than they look'],
        ['3 in three zones, quorum 2', '2', 'Two are left: failover. The usual minimum'],
        ['3 in three zones, quorum 3', '2', 'The two that are left never reach the quorum: no failover'],
        ['5 in three zones, quorum 2 or 3', '3', 'Works, and survives the loss of one more Sentinel, if at most two stand beside the primary'],
      ],
    },
    {
      type: 'code',
      title: 'sentinel.conf, and the questions to ask it',
      code: `sentinel monitor orders 192.0.2.11 6379 2          # name, address, quorum
sentinel down-after-milliseconds orders 5000
sentinel failover-timeout orders 60000
sentinel parallel-syncs orders 1                   # replicas that resync at the same time

$ redis-cli -p 26379 SENTINEL CKQUORUM orders
OK 3 usable Sentinels. Quorum and failover authorization can be reached
$ redis-cli -p 26379 SENTINEL GET-MASTER-ADDR-BY-NAME orders
1) "192.0.2.12"
2) "6379"`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Two primaries for a while',
      text: 'When the zone with the primary is cut off, the rest elects a new one, while the old one keeps running and answering `OK` to clients in its zone. When the link is back, it becomes a replica, **discards its data** and copies the new primary. Everything written to it in between is gone. `min-replicas-max-lag` decides how many seconds of writes that can be.',
    },
    {
      type: 'p',
      text: '`down-after-milliseconds` is a compromise. A low value shortens the outage, and turns a slow fork, a long Lua script or a network hiccup into a failover that nobody needed, with lost writes and broken connections. Measure how long your worst harmless pause is and stay well above it. Among the replicas Sentinel prefers the lowest `replica-priority` (0 means never), and then the one that has received the most data.',
    },
    { type: 'heading', text: 'Redis Cluster: 16,384 slots' },
    {
      type: 'p',
      text: 'A cluster divides the data. Each key belongs to one of **16,384 hash slots**: `CRC16(key) mod 16384`. Each primary serves some of the slots and has replicas of its own. Growing means moving slots, not hashing everything anew. Nodes watch each other over a second port (the client port plus 10,000) and need no Sentinels: when a majority of the primaries finds that one of them has not answered for `cluster-node-timeout` (15,000 ms by default), its replica asks the other primaries for their votes. You therefore need at least three primaries. A primary that has lost sight of the majority stops accepting writes after about the same time, which limits the loss here.',
    },
    {
      type: 'p',
      text: 'There is no proxy. A client may ask any node, and a node that is not responsible answers with a redirection. Cluster clients load the slot map once, compute the slot themselves and go straight to the right node. That is also why a client without cluster support does not work here: it takes the redirection for an error.',
    },
    {
      type: 'table',
      head: ['Answer', 'Meaning', 'What the client must do'],
      rows: [
        ['`MOVED 3534 192.0.2.21:6379`', 'This slot belongs to that node, for good', 'Go there **and** reload the slot map'],
        ['`ASK 3534 192.0.2.24:6379`', 'The slot is on the move, and this key is no longer here', 'Send `ASKING` and then this one command to that node; **do not** change the map'],
        ['`TRYAGAIN`', 'A command on several keys, which are split between the two nodes at this moment', 'Wait briefly and try again'],
        ['`CROSSSLOT`', 'The keys of one command lie in different slots', 'Nothing at run time: the key names are wrong'],
        ['`CLUSTERDOWN`', 'A slot has no node, or this node has lost the majority', 'Retry with backoff; look at the cluster'],
      ],
    },
    { type: 'heading', text: 'Hash tags decide what may be used together' },
    {
      type: 'p',
      text: 'A command, a transaction or a Lua script may touch several keys only if they all lie in the **same slot**. The same node is not enough. If a key contains `{…}`, only the text between the first `{` and the next `}` is hashed. So `cart:{48213}` and `hold:{48213}` always live together, and different carts are still spread. Tag with the smallest thing that has to change atomically. A tag that covers a whole tenant or shop sends all its load and memory to one shard, and no additional node can relieve it. A single very hot key has the same effect, with or without a tag.',
    },
    {
      type: 'code',
      title: 'Slots, tags and a refusal',
      code: `$ redis-cli -c -h 192.0.2.21
192.0.2.21:6379> CLUSTER KEYSLOT cart:48213
(integer) 3534
192.0.2.21:6379> CLUSTER KEYSLOT hold:48213
(integer) 4579
192.0.2.21:6379> DEL cart:48213 hold:48213
(error) CROSSSLOT Keys in request don't hash to the same slot
192.0.2.21:6379> CLUSTER KEYSLOT cart:{48213}
(integer) 14227
192.0.2.21:6379> CLUSTER KEYSLOT hold:{48213}
(integer) 14227`,
    },
    {
      type: 'p',
      text: '**Resharding** moves slots while clients keep working, for example with `redis-cli --cluster reshard` or `--cluster rebalance`. The source marks a slot as `MIGRATING`, the target as `IMPORTING`, and the keys move in small batches. During that time the source answers `ASK` for keys that have already left. A big key blocks both nodes while it is moved, one more reason to avoid them. Redis 8.4 adds atomic slot migration (`CLUSTER MIGRATION IMPORT`), which copies slots in the background and switches them over in one step.',
    },
    { type: 'heading', text: 'What the client has to do' },
    {
      type: 'list',
      items: [
        '**Discover, do not hard-code.** Give the client the Sentinels’ addresses and the name of the primary, or several cluster nodes. A fixed address points to a demoted server after a failover, and every write gets `READONLY You can\'t write against a read only replica.`',
        '**Expect ten seconds without an answer.** Connections break, commands fail. Use short connect and command timeouts and retries with backoff and jitter.',
        '**Retry only what may run twice.** After a timeout you do not know whether an `INCR` was executed. `SET` with a fixed value can be repeated.',
        '**Reads from replicas may be old**, and in a cluster they need `READONLY` on the connection. Do not read your own writes there.',
        '**Practise it**: `SENTINEL FAILOVER orders`, or `CLUSTER FAILOVER` on a replica, on an ordinary Tuesday. In a planned failover the cluster waits until the replica has caught up, so nothing is lost.',
      ],
    },
    { type: 'heading', text: 'Pub/Sub and Streams when nodes come and go' },
    {
      type: 'table',
      head: ['', 'Pub/Sub', 'Streams'],
      rows: [
        ['Subscriber is away for five seconds', 'Messages are lost', 'It reads on from its last id'],
        ['Several workers share the work', 'No, everybody gets everything', '`XREADGROUP`: each entry goes to one member of the group'],
        ['A worker dies with a message', 'Nobody notices', 'The entry stays pending; `XAUTOCLAIM` hands it to another worker'],
        ['Memory', 'None', 'Grows until trimmed: `XADD events MAXLEN ~ 100000 * …`'],
        ['After a failover', 'Subscribe again; the gap is lost', 'Like all data: the last moments may be missing, so an entry can be lost or processed twice'],
        ['In a cluster', '`PUBLISH` goes to every node; `SPUBLISH` (7.0) stays within one shard', 'One stream is one key, so it lives on one shard'],
      ],
    },
    {
      type: 'p',
      text: 'Use Pub/Sub for signals whose loss does no harm, such as "drop this entry from your local cache" with a TTL as a safety net. Use a Stream when each message must be processed, and make the processing idempotent. If the history is long, or many teams read it independently, you want a real log: that is the Kafka Junction’s subject.',
    },
    {
      type: 'code',
      title: 'A consumer group that survives a dead worker',
      code: `> XGROUP CREATE mail:queue senders $ MKSTREAM
> XADD mail:queue MAXLEN ~ 100000 * order ord-7301 kind receipt
"1766307600000-0"
> XREADGROUP GROUP senders worker-1 COUNT 10 BLOCK 5000 STREAMS mail:queue >
> XACK mail:queue senders 1766307600000-0

# worker-1 died before XACK: worker-2 takes over what has been pending for a minute
> XAUTOCLAIM mail:queue senders worker-2 60000 0-0 COUNT 10`,
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where this building simplifies',
      text: 'The Sentinel simulation counts lag in whole seconds, lets an election take exactly one second and does not model `failover-timeout` or a failed election. The cluster challenge computes the real CRC16 slots but treats all carts as equally large. Real failovers vary from run to run, so test your own.',
    },
  ],
  check: [
    {
      question: 'Two Sentinels run, one on the primary’s host and one on the replica’s host, with a quorum of 1. The primary’s host loses power. What happens?',
      options: ['The remaining Sentinel promotes the replica, because the quorum is 1', 'Both Sentinels wait for `failover-timeout` and then promote', 'No failover: the remaining Sentinel sees the failure but cannot get the votes of a majority of two', 'The replica promotes itself after `cluster-node-timeout`'],
      answer: 2,
      explanation: 'The quorum only decides when the primary counts as down. The failover needs a majority of all known Sentinels, which is 2 of 2, and one of them died with the primary. Three Sentinels on three independent hosts are the minimum.',
    },
    {
      question: 'What does `min-replicas-to-write 1` with `min-replicas-max-lag 5` achieve?',
      options: ['Every write is on two machines before the client gets `OK`', 'A primary that is cut off from its replicas stops accepting writes after about five seconds, which limits what can be lost', 'Sentinel fails over after five seconds', 'Replicas refuse reads that are older than five seconds'],
      answer: 1,
      explanation: 'The check looks at when the replicas last reported, not at the individual write. Writes accepted in those first seconds can still disappear. For a single important write, `WAIT` asks for confirmation.',
    },
    {
      question: 'During resharding, a cluster client gets `ASK 3534 192.0.2.24:6379`. What is correct?',
      options: ['Send `ASKING` and this command to that node, and keep the slot map as it is', 'Update the slot map: slot 3534 now belongs to that node', 'Report an error to the user, because the slot is locked', 'Wait until the resharding is complete'],
      answer: 0,
      explanation: '`ASK` is valid for this one request. The slot still belongs to the old node, which serves all keys that have not moved yet. Only `MOVED` is a permanent change. A client that confuses the two bounces between the nodes.',
    },
    {
      question: 'Which key names let one Lua script change a user’s profile and session on Redis Cluster while the load stays spread?',
      options: ['`{app}:profile:42` and `{app}:session:42`', '`profile:42` and `session:42`, because both end in 42', '`profile:42:{}` and `session:42:{}`', '`profile:{42}` and `session:{42}`'],
      answer: 3,
      explanation: 'Only the text in the first pair of braces is hashed: 42 for both keys, and something else for the next user. `{app}` puts all users into one slot, and empty braces are ignored, so the entire key is hashed.',
    },
  ],
};
