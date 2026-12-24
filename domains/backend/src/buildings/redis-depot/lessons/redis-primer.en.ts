import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Pick the structure, not just the key' },
    {
      type: 'p',
      text: 'Redis keeps every key in memory and answers most commands in microseconds. It is not a key-value store of opaque strings: each key holds a **typed structure**, and the commands that come with that type do the work on the server. Choosing the type is the main design decision. The right one turns a read-modify-write in your code into a single atomic command; the wrong one turns a lookup into a scan of a million elements.',
    },
    {
      type: 'table',
      head: ['Type', 'Good for', 'Core commands', 'Watch out for'],
      rows: [
        ['String', 'Cached blobs, counters, flags, locks', '`GET` `SET … EX` `INCR` `SET … NX`', 'Values up to 512 MB are allowed, which does not make them a good idea'],
        ['Hash', 'An object’s fields, edited one at a time', '`HSET` `HGET` `HINCRBY`', '`HGETALL` on a hash with millions of fields'],
        ['List', 'Simple queues, recent-items feeds', '`LPUSH` `BRPOP` `LMOVE` `LTRIM`', '`LINDEX` and `LRANGE` deep into a long list are O(N)'],
        ['Set', 'Membership, unique visitors, tags', '`SADD` `SISMEMBER` `SINTER`', '`SMEMBERS` on a huge set, `SINTER` of two huge sets'],
        ['Sorted set', 'Leaderboards, sliding windows, delayed jobs', '`ZADD` `ZRANGE … BYSCORE` `ZREMRANGEBYSCORE`', 'Unbounded growth when nothing ever trims it'],
        ['Stream', 'An append-only event log with consumer groups', '`XADD` `XREADGROUP` `XACK`', 'A pending list that grows when consumers never `XACK`'],
      ],
    },
    { type: 'heading', text: 'One thread executes every command' },
    {
      type: 'p',
      text: 'Redis runs commands on a **single main thread**, one after another, in the order it reads them from the sockets. That is why every command is atomic without locks, and why a single-key command costs a few microseconds. It is also the main operational risk: while one command runs, every other client waits. Since Redis 6, `io-threads` can spread socket reads and writes over several threads, but commands still execute on the main thread one at a time.',
    },
    {
      type: 'list',
      items: [
        '`KEYS pattern` walks the whole keyspace before it replies. The Redis documentation puts it at about 40 ms per million keys on an entry-level laptop: half a second on a 12-million-key instance.',
        'Big keys: `HGETALL`, `SMEMBERS`, `LRANGE 0 -1` or `ZRANGE 0 -1` on a key with millions of elements is O(N), and the reply has to be built and sent too.',
        '`DEL` on a big key frees every element on the main thread. `UNLINK` (or `lazyfree-lazy-user-del yes`) frees it in a background thread instead.',
        '`FLUSHALL` and `FLUSHDB` without `ASYNC`, and Lua scripts that loop over many keys, hold the thread for their whole run.',
        'A rule of thumb many teams use: treat a string over about 1 MB, or a collection over about 10,000 elements, as a big key and look at how it is read.',
      ],
    },
    {
      type: 'code',
      title: 'Finding what blocks the thread',
      code: `127.0.0.1:6379> SLOWLOG GET 5          # commands slower than slowlog-log-slower-than (10000 µs by default)
127.0.0.1:6379> CONFIG SET latency-monitor-threshold 100
127.0.0.1:6379> LATENCY LATEST         # worst event per class since the monitor was enabled
$ redis-cli --bigkeys                  # largest key of each type, found with SCAN
$ redis-cli --memkeys                  # the same, ranked by MEMORY USAGE
127.0.0.1:6379> SCAN 0 MATCH sess:* COUNT 1000   # instead of KEYS: returns a cursor, repeat until it is 0`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Keep O(N) commands away from production',
      text: '`SCAN` does the same walk in small slices and lets other commands run in between. It may return a key more than once and does not promise to see keys added during the walk, so treat its result as approximate. On shared instances, take `KEYS`, `FLUSHALL` and `DEBUG` away from application users with an ACL such as `-@dangerous`.',
    },
    { type: 'heading', text: 'Expiry, maxmemory and eviction' },
    {
      type: 'p',
      text: 'A key with a TTL (`SET … EX 600`, `EXPIRE`) is removed when it is next accessed after its deadline, and a background cycle also samples keys with a TTL and deletes the expired ones; both count in `expired_keys`. **Eviction** is different: when `used_memory` is above `maxmemory`, Redis deletes keys chosen by `maxmemory-policy` before it runs a command that could use more memory, and counts them in `evicted_keys`. The defaults are `maxmemory 0` (no limit on 64-bit systems, so the kernel’s OOM killer has the last word) and `noeviction`.',
    },
    {
      type: 'table',
      head: ['Policy', 'Candidates', 'What happens when memory is full'],
      rows: [
        ['`noeviction` (default)', 'None', 'Writes that need memory fail: `OOM command not allowed when used memory > \'maxmemory\'.`'],
        ['`allkeys-lru`', 'Every key', 'The least recently used key goes. The usual choice for a pure cache'],
        ['`allkeys-lfu`', 'Every key', 'The least frequently used key goes; better when a few keys are hot for a long time'],
        ['`volatile-lru`, `volatile-lfu`', 'Keys with a TTL', 'As above, but keys without a TTL are never evicted; if no candidate is left, writes fail as with `noeviction`'],
        ['`volatile-ttl`', 'Keys with a TTL', 'The key closest to expiring goes first'],
        ['`allkeys-random`, `volatile-random`', 'Every key, or keys with a TTL', 'A random candidate goes'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'One eviction policy per kind of data',
      text: 'LRU and LFU know nothing about what a key means. On an instance where a busy cache shares memory with sessions or a job queue, the cache’s churn decides how long everything else survives. Give data that may be lost (a cache) and data that must not be (sessions, queues, locks) separate instances, each with the policy and persistence that fit it. Note that the LRU is approximate: Redis samples `maxmemory-samples` keys (5 by default) and evicts the best candidate among them.',
    },
    { type: 'heading', text: 'Persistence: RDB and AOF' },
    {
      type: 'table',
      head: ['', 'RDB snapshot', 'Append-only file (AOF)'],
      rows: [
        ['How it works', '`BGSAVE` forks a child that writes the whole dataset to `dump.rdb`; the default `save 3600 1 300 100 60 10000` triggers it automatically', 'Every write command is appended to the log; `BGREWRITEAOF` compacts it in a forked child (a base file plus increments since Redis 7)'],
        ['Lost on a crash', 'Everything since the last snapshot: minutes', 'With `appendfsync everysec` (default) about one second; `always` fsyncs every write, slowly; `no` leaves it to the OS'],
        ['Restart', 'Fast: load one compact file', 'Replay the log; with `aof-use-rdb-preamble yes` the base is an RDB image, so it is fast too'],
        ['Cost', 'The fork, plus copy-on-write memory for every page written while the child runs', 'Disk writes on every command, the same fork for rewrites'],
      ],
    },
    {
      type: 'p',
      text: 'You can enable both; when AOF is on, Redis loads the AOF at startup because it is the more complete of the two. The fork is the part that bites: on a write-heavy instance the child can need a large share of the dataset again as copy-on-write pages, so leave memory headroom and set `vm.overcommit_memory = 1` as the Redis docs advise. Replication is asynchronous too: a replica promoted after a crash may miss the last writes, and `WAIT` only tells you how many replicas acknowledged, it does not make Redis a consensus store. Persistence protects against restarts, never against eviction: an evicted key is written to the AOF and sent to replicas as a `DEL`.',
    },
    { type: 'heading', text: 'Atomic multi-step operations: MULTI and Lua' },
    {
      type: 'p',
      text: 'Each command is atomic, but two commands from one client can have other clients’ commands between them. `MULTI` … `EXEC` queues commands and runs them together, with nothing in between. It is not a SQL transaction: you cannot read a value and branch on it inside the block, and there is no rollback. A command that fails at run time (`WRONGTYPE`) does not undo the others; only an error while queueing aborts the whole block with `EXECABORT`. To make a decision that depends on a read, either `WATCH` the key (`EXEC` then returns nil if someone changed it and you retry), or move the logic into a Lua script, which runs atomically on the server and can branch.',
    },
    {
      type: 'code',
      title: 'A sliding-window limiter as one atomic script',
      code: `-- KEYS[1] = rl:login:alice   ARGV = now_ms, window_ms, limit, request_id
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
  return 0                                   -- over the limit: record nothing
end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])      -- the TTL is set in the same atomic step
return 1

-- Load once with SCRIPT LOAD, then call: EVALSHA <sha1> 1 rl:login:alice 1766491200000 60000 5 req-8812`,
    },
    {
      type: 'p',
      text: 'A script blocks the server just like a slow command, so keep it short and bounded. After `busy-reply-threshold` (5 seconds by default, formerly `lua-time-limit`) other clients get `BUSY` errors, and a script that has already written can only be stopped with `SHUTDOWN NOSAVE`. Pass every key the script touches in `KEYS` so it also works on Redis Cluster. Redis 7 adds `FUNCTION LOAD` for scripts that are managed like stored procedures.',
    },
    { type: 'heading', text: 'Patterns that rely on these rules' },
    {
      type: 'terms',
      items: [
        { term: 'Rate limiter', definition: 'Fixed window: `INCR` a per-user counter and set its TTL in the same `MULTI` or script (`EXPIRE … NX` in Redis 7). Cheap, but it allows up to twice the limit across a window boundary. Sliding log: one sorted-set member per attempt, trimmed by score, exact but one member per request.' },
        { term: 'Queue', definition: '`LPUSH` + `BRPOP` loses a job if the worker dies after popping it. `LMOVE` into a per-worker processing list, or a Stream with a consumer group (`XREADGROUP`, `XACK`, `XAUTOCLAIM` for jobs whose worker vanished), gives at-least-once delivery.' },
        { term: 'Lock', definition: '`SET lock:job <token> NX PX 30000`, released by a script that deletes the key only if it still holds your token. Good enough to avoid duplicate work; not a correctness guarantee across failover, so protect the real resource with a fencing token.' },
        { term: 'Pub/Sub vs Streams', definition: 'Pub/Sub delivers to whoever is connected right now and keeps nothing: a subscriber that is offline or slow (past `client-output-buffer-limit pubsub`) loses messages. A Stream stores entries until trimmed and lets consumers resume from an id.' },
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where this building simplifies',
      text: 'The simulations use round numbers: microseconds per command, 1 ms network hops, 40 ns per key for a keyspace walk. The eviction model uses exact LRU and a fixed revisit interval per user; real Redis samples five keys per eviction, so the cut-off is blurred rather than sharp. The limiter lab passes the client’s clock to its script for clarity; in Redis 7 a script may call `TIME` so that every API instance uses the same clock.',
    },
  ],
  check: [
    {
      question: 'A reporting job runs `KEYS sess:*` on an instance with 12 million keys. What do the API clients see while it runs?',
      options: ['Nothing: KEYS runs in a background thread', 'Every command from every client waits until KEYS has finished, about half a second', 'Only commands on sess:* keys wait', 'Reads continue, writes wait'],
      answer: 1,
      explanation: 'Commands execute one at a time on the main thread. KEYS walks all 12 million keys before replying, so every other command queues behind it. `io-threads` only parallelise socket I/O, not execution. Use `SCAN` with a cursor instead.',
    },
    {
      question: 'Three API instances limit logins with `GET` (check < 5 in code) followed by `INCR`. A burst of six concurrent attempts gets all six through. Which change fixes the race?',
      options: ['Pipeline the GET and the INCR together', 'Decide from the value `INCR` returns, or check and record inside one Lua script', 'Use a longer TTL on the counter', 'Move the counter into a hash'],
      answer: 1,
      explanation: 'All six GETs ran before any INCR, so all six saw the old count. INCR is atomic and returns the new value, so deciding on its result (or doing check-and-record in a script) leaves no gap between reading and writing. A plain pipeline only saves round trips: the code still decides after both replies are back.',
    },
    {
      question: 'Sessions (TTL 30 min) and a busy page cache (TTL 10 min) share one Redis with `allkeys-lru`. Users are logged out after a few idle minutes. `evicted_keys` climbs fast, `expired_keys` barely moves. What is the most robust fix?',
      options: ['Switch to `volatile-lru`', 'Switch to `noeviction`', 'Put sessions on their own instance with `noeviction`, and keep the cache on `allkeys-lru`', 'Enable AOF'],
      answer: 2,
      explanation: 'Both key families have a TTL, so `volatile-lru` sees the same candidates. `noeviction` turns lost sessions into failed writes on login. AOF records evictions as DEL. Data with different loss rules needs separate eviction domains.',
    },
    {
      question: 'With `appendonly yes` and the default `appendfsync everysec`, how much acknowledged data can a power loss cost you?',
      options: ['None', 'About one second of writes', 'Everything since the last RDB snapshot', 'Everything since the last BGREWRITEAOF'],
      answer: 1,
      explanation: 'With everysec, Redis fsyncs the AOF about once per second, so roughly the last second of writes may be lost. `always` closes the gap at a large throughput cost; RDB alone loses everything since the last snapshot.',
    },
    {
      question: 'Inside `MULTI` … `EXEC`, the first command succeeds and the second fails at run time with `WRONGTYPE`. What is the state afterwards?',
      options: ['Both are rolled back', 'The first command’s effect stays; Redis has no rollback', 'EXEC returns nil and nothing is applied', 'The whole server rejects further writes'],
      answer: 1,
      explanation: 'Redis transactions guarantee that the queued commands run together without interleaving, not all-or-nothing on run-time errors. Only errors detected while queueing abort the block (EXECABORT). Check types up front or use a script that validates before writing.',
    },
  ],
};
