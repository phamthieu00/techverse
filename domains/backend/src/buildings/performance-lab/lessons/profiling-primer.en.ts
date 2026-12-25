import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A question before a tool' },
    {
      type: 'p',
      text: 'The first lesson of this building showed how to measure latency and how to take a profile. This one is about choosing the right profile and not being fooled by it. Every profile answers one question and is silent about the others. "Where do we burn processor time?" and "why is this request slow?" sound alike, and very often have different answers. So write the question down first.',
    },
    {
      type: 'table',
      head: ['Question', 'Go', 'JVM', 'Node.js'],
      rows: [
        ['What do we compute?', '`/debug/pprof/profile`', '`asprof -e cpu`', '`node --cpu-prof`'],
        ['What do requests wait for?', 'Request traces, `/debug/pprof/block`, goroutine dump', '`asprof -e wall`', 'Request traces; for a busy event loop, the CPU profile'],
        ['Who waits for a lock?', '`/debug/pprof/mutex`', '`asprof -e lock`', 'Rarely a question: one thread runs the JavaScript'],
        ['Who creates garbage?', '`/debug/pprof/allocs`', '`asprof -e alloc`', '`HeapProfiler.startSampling` through `node:inspector`, with `includeObjectsCollectedByMajorGC` and `includeObjectsCollectedByMinorGC` (`--heap-prof` shows only what is still alive)'],
        ['What stays in memory?', '`/debug/pprof/heap`', '`jcmd <pid> GC.heap_dump <file>`', '`node --heapsnapshot-signal=SIGUSR2`'],
      ],
    },
    { type: 'heading', text: 'How sampling works' },
    {
      type: 'p',
      text: 'A **sampling** profiler does not time functions. It interrupts the process at regular intervals and writes down the call stack that is running. Go does it 100 times per second of processor time, so one sample stands for 10 ms. After 30 seconds the stacks are counted. A function in 40 % of the samples used about 40 % of the CPU. This is cheap enough for production, unlike instrumentation, which adds work to every call and makes small functions look worse than they are.',
    },
    {
      type: 'list',
      items: [
        '**Few samples mean noise.** With 60 samples, a difference between 5 % and 8 % is chance. Look at `Total samples` before you look at anything else, and profile longer or under load.',
        '**The total matters.** `Total samples = 5.5s (18%)` over 30 seconds says that the process was idle most of the time. A CPU profile will hardly explain slow requests there.',
        '**It is an average over all requests.** One slow request among a hundred disappears in it. Label the samples by endpoint, or trace the slow request.',
        '**Profile the real load.** A laptop with ten rows in the database shows a different program.',
      ],
    },
    { type: 'heading', text: 'Reading a flame graph' },
    {
      type: 'stack',
      title: 'One stack, from the entry point (bottom) to the running function (top)',
      layers: [
        { label: 'encoding/json.(*encodeState).string', detail: 'top edge: this was on the CPU', tone: 'primary' },
        { label: 'encoding/json.Marshal', detail: 'wide because of what it calls' },
        { label: 'main.(*API).ListOrders', detail: 'your code: the place where you can change something' },
        { label: 'net/http.(*conn).serve', detail: 'as wide as everything it serves' },
      ],
    },
    {
      type: 'p',
      text: '**Width is the only number.** It is the share of samples in which the frame occurs. The order from left to right is alphabetical or by size, depending on the tool, and never the order of events. A frame that is wide while its children are narrow does the work itself (**flat** or self time). A frame that is as wide as its children only passes the time on (**cumulative** time). So look at the top edge for wide plateaus, then go down to the first function that belongs to you. Do not confuse it with a **flame chart**, as in the performance panel of a browser. There the horizontal axis really is time.',
    },
    { type: 'heading', text: 'On the CPU and off it' },
    {
      type: 'code',
      title: 'The same page, seen by two clocks',
      code: `                              CPU samples       wall-clock samples
ListOrders                      61  100%             397  100%
  encoding/json.Marshal         28   46%              31    8%
  store.(*Customers).Get        14   23%             331   83%   <- 50 queries, one per order
  compress/gzip.Write           14   23%              11    3%
  store.(*Orders).List           2    3%              20    5%
  auth.Verify                    3    5%               4    1%

request: 99 ms, of which 15 ms on the CPU`,
    },
    {
      type: 'p',
      text: 'A sleeping thread uses no processor time, so a CPU profile never contains it. Here JSON is the widest frame, and an encoder four times as fast saves less than 6 of 99 ms. The wall-clock view shows an **N+1**: the list is fetched with one query, then one more query runs for each row. In the CPU profile the only hint is that the database driver appears often although the queries are trivial. A trace shows it at once, as a staircase of fifty equal spans.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Amdahl’s law, the version for planning',
      text: 'If a part takes the share `p` of the total and becomes `s` times faster, the whole becomes `1 / ((1 - p) + p / s)` times faster. For JSON, `p` = 0.075: even with an infinitely fast encoder the page is only 1.08 times as fast. The share must come from the total you want to improve: from wall time if you want faster answers, from CPU time if you want fewer servers. The same formula limits more cores: if 5 % of the work cannot run in parallel, 16 cores give a factor of 9, and no number of cores gives more than 20.',
    },
    { type: 'heading', text: 'What the garbage collector costs' },
    {
      type: 'p',
      text: 'Allocating is cheap, cleaning up is not, and the cost appears elsewhere in the profile: in Go as `runtime.gcBgMarkWorker`, far away from the code that caused it. A tracing collector walks over everything that is still **alive**, so one cycle costs roughly in proportion to the live heap, not to the garbage. How often it runs depends on how fast you allocate and how far the heap may grow. In Go, `GOGC=100` lets it grow by 100 % of the live data (plus stacks and globals) before the next cycle.',
    },
    {
      type: 'code',
      title: 'How often does it run? (Go, live heap 100 MB, 500 MB allocated per second)',
      code: `GOGC=50     next cycle at 150 MB    10   cycles/s
GOGC=100    next cycle at 200 MB     5   cycles/s
GOGC=200    next cycle at 300 MB     2.5 cycles/s

# less garbage helps at every setting: 100 MB/s and GOGC=100 -> 1 cycle/s

$ GODEBUG=gctrace=1 ./orders-api          # one line per cycle
$ go tool pprof -sample_index=alloc_space 'http://localhost:6060/debug/pprof/allocs'`,
    },
    {
      type: 'p',
      text: 'So there are two levers. Allocate less: stream instead of building the whole body in memory, reserve the capacity of a slice, reuse buffers. Or give the collector more room, which costs memory. If you raise `GOGC` in a container, set `GOMEMLIMIT` (since Go 1.19) somewhat below the limit of the container. It is a soft limit: the collector works harder as the heap approaches it, instead of letting the kernel kill the process. If the live data alone is near the limit, it does not help, because then the collector runs again and again. Go caps it at about half of the CPU time, and after that memory grows past the limit anyway.',
    },
    { type: 'heading', text: 'Leaks: compare, do not look' },
    {
      type: 'p',
      text: 'In a language with a garbage collector a **leak** is memory that is still reachable and never needed again: a map without expiry, a listener that is never removed, a goroutine that waits forever and holds its request. One heap snapshot shows what is **large**, usually a cache that is meant to be large. Take several, some time apart and under similar load, and look for what **grows in every interval**.',
    },
    {
      type: 'code',
      title: 'Three snapshots, two differences (Go)',
      code: `$ curl -s -o 10h.pb.gz 'http://orders-api-0:6060/debug/pprof/heap?gc=1'   # collect first, then measure
$ curl -s -o 11h.pb.gz 'http://orders-api-0:6060/debug/pprof/heap?gc=1'
$ curl -s -o 12h.pb.gz 'http://orders-api-0:6060/debug/pprof/heap?gc=1'

$ go tool pprof -top -diff_base=11h.pb.gz 12h.pb.gz
Type: inuse_space
      flat  flat%   sum%        cum   cum%
      37MB 12.13% 12.13%       37MB 12.13%  visits.(*Tracker).Record    # also +37 MB the hour before
     -26MB  8.52%  3.61%      -26MB  8.52%  bytes.growSlice             # was only busy at 11:00`,
    },
    {
      type: 'p',
      text: 'A Go heap profile names the code that **allocated** the memory, not the one that keeps it. Heap dumps of the JVM and of Node also show the path of references from a root to the object, the **retaining path**, and that is where the forgotten map is found. If the heap is stable and the process still grows, look outside it: goroutines (`/debug/pprof/goroutine`), native libraries, memory-mapped files. And remember that a dump contains customer data and may stop the process while it is written.',
    },
    { type: 'heading', text: 'Waiting for each other' },
    {
      type: 'p',
      text: 'A lock is a queue with one worker, so the utilisation curve of the first lesson applies. 2,000 requests a second that each hold a lock for 0.4 ms keep it busy 80 % of the time, whatever the number of cores. The signs: throughput stops growing, processors are idle, many threads wait in the same place. The mutex profile of Go is off until you call `runtime.SetMutexProfileFraction`. It books the waiting time on the stack that **released** the lock, which is useful, since the holder is the one to change.',
    },
    {
      type: 'list',
      items: [
        'Hold it for a shorter time: compute first, then lock, change, unlock. **Never do I/O under a lock.** One slow answer from a remote service stops everybody.',
        'Hold less with each lock: one lock per shard of the map instead of one for all.',
        'Do not share: a counter per core that is added up when read, or an immutable snapshot that is replaced through an atomic pointer.',
        'A read-write lock helps only with many readers whose reads take long. A writer still stops all of them, and for very short reads its bookkeeping can cost more than it saves.',
      ],
    },
    { type: 'heading', text: 'Benchmarks that lie' },
    {
      type: 'table',
      head: ['How it lies', 'Why', 'What to do'],
      rows: [
        ['0.3 ns per operation', 'The compiler removed a result that nobody uses', '`for b.Loop()` in Go 1.24 and later, a `Blackhole` in JMH'],
        ['Very fast on the third run', 'Everything is in the cache, the branch predictor knows the input', 'Realistic, varying input of realistic size'],
        ['Slow at first', 'The JIT compiler has not finished', 'Warm-up runs, or JMH, which does it for you'],
        ['4 % faster', 'Another process, a warm CPU, a different machine', 'At least ten runs of each version, compared with statistics'],
        ['Four times faster, and nobody notices', 'The part is 7 % of the request', 'Measure the endpoint as well'],
      ],
    },
    {
      type: 'code',
      title: 'Ten runs each, and a verdict with a p-value',
      code: `$ go test -bench=Encode -benchmem -count=10 > old.txt     # then change the code
$ go test -bench=Encode -benchmem -count=10 > new.txt
$ benchstat old.txt new.txt
         │   old.txt   │              new.txt               │
         │   sec/op    │   sec/op     vs base               │
Encode-8   7.412m ± 2%   1.863m ± 1%  -74.87% (p=0.000 n=10)`,
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'The order that saves time',
      text: 'Is the process busy or idle? If it is idle, follow one slow request through its waiting: trace, goroutine dump, block and mutex profile. If it is busy, take a CPU profile, and check how much of it is the collector. Change one thing, then measure the number that users see. If the profile changed and that number did not, you fixed something else.',
    },
  ],
  check: [
    {
      question: 'A flame graph of a CPU profile has a wide frame at the left and a narrow one at the right. What do you know?',
      options: ['The left one ran first', 'The left one was in more samples, so it used more processor time', 'The left one makes requests slow', 'The right one was called fewer times'],
      answer: 1,
      explanation: 'Width is the share of samples. Position says nothing about time, and the profile does not count calls. Whether the frame matters for latency depends on how much of a request is computing at all.',
    },
    {
      question: 'Requests take 400 ms. A 30-second CPU profile reports `Total samples = 0.9s (3%)`. What next?',
      options: ['Optimize the widest frame', 'Profile for five minutes to get more samples', 'Add processor cores', 'Look at waiting: a trace of a slow request, goroutine dump, block and mutex profile'],
      answer: 3,
      explanation: 'The process hardly computes. More samples would describe the 3 % more precisely, and more cores would idle as well.',
    },
    {
      question: 'Live heap 200 MB, `GOGC=100`, 800 MB allocated per second. Which change halves the number of collections without using more memory?',
      options: ['Allocate 400 MB per second instead of 800', 'Set `GOGC=200`', 'Set `GOGC=50`', 'Add a second pod with the same traffic'],
      answer: 0,
      explanation: 'A cycle starts after about 200 MB of new allocations, so four times a second now, and twice with half the allocation. `GOGC=200` halves it too, but the heap then grows to 600 MB instead of 400.',
    },
    {
      question: 'Three heap snapshots, an hour apart: cache 500, 500, 500 MB; buffers 20, 90, 30 MB; sessions 10, 40, 70 MB. Where is the leak?',
      options: ['In the cache, because it is the largest', 'In the buffers, because they grew fastest', 'In the sessions, because they grow in every interval', 'Nowhere, because the total is under 1 GB'],
      answer: 2,
      explanation: 'A leak grows steadily. The cache is large but stable, and the buffers were only in use at the second snapshot.',
    },
  ],
};
