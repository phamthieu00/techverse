import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Two worlds: user space and kernel space' },
    {
      type: 'p',
      text: 'The CPU runs code in two privilege levels. Your programs run in **user mode**: they can compute, but they cannot touch a device, another process\'s memory or the page tables. The **kernel** runs in **kernel mode** and owns all of that. The only way across is a **system call**: the program puts a call number and its arguments in registers and executes the `syscall` instruction (on x86-64), the CPU jumps to the kernel\'s single entry point, and the kernel does the work, checks permissions, and returns a result or a negative error such as `-ENOENT`, which glibc turns into `-1` and `errno`. Crossing costs from about a hundred nanoseconds to a microsecond, which is why programs read in large chunks, and why a few calls such as `clock_gettime()` are served from user space by the **vDSO** without entering the kernel at all.',
    },
    {
      type: 'sequence',
      title: 'cat reading a file',
      actors: ['cat (user mode)', 'kernel', 'disk'],
      messages: [
        { from: 0, to: 1, label: 'openat("access.log", O_RDONLY)' },
        { from: 1, to: 0, label: '= 3', note: 'a file descriptor' },
        { from: 0, to: 1, label: 'read(3, buf, 131072)' },
        { from: 1, to: 2, label: 'page cache miss: read', note: 'cat sleeps in state D' },
        { from: 2, to: 1, label: 'data' },
        { from: 1, to: 0, label: '= 131072', note: 'copied into buf' },
      ],
    },
    {
      type: 'code',
      title: 'Counting system calls with strace -c (rows trimmed)',
      code: [
        '$ strace -c cat /var/log/nginx/access.log.1 > /dev/null',
        '% time     seconds  usecs/call     calls    errors syscall',
        '------ ----------- ----------- --------- --------- ----------------',
        ' 98.82    0.092520         180       514           read',
        '  1.09    0.001024           2       512           write',
        '  0.03    0.000024           3         8           mmap',
        '  0.00    0.000004           4         1         1 access',
        '------ ----------- ----------- --------- --------- ----------------',
        '100.00    0.093623          88      1066         1 total',
      ].join('\n'),
    },
    {
      type: 'p',
      text: '`strace` uses `ptrace()` to stop the program at every system call, so it shows exactly what a program asks the kernel for: `-f` follows child processes, `-e trace=openat,connect` filters, `-p PID` attaches to a running process, and `-c` prints the summary above instead of every call. A failing `openat()` with `ENOENT` or `EACCES` is often the whole answer to "why won\'t it start". The price is speed: every call now involves two extra context switches, so a busy program can slow down by an order of magnitude. Do not leave it attached to production traffic; `perf trace` is far cheaper.',
    },
    { type: 'heading', text: 'Virtual memory: VSZ and RSS' },
    {
      type: 'p',
      text: 'Every process sees its own **virtual address space**, divided into 4 KiB **pages**. The kernel maps each virtual page to a physical **page frame** only when the page is first touched: `malloc()` of 1 GiB just reserves addresses, and the first write to each page triggers a **page fault** that the kernel answers with a zeroed frame. This is why the two numbers `ps` prints differ so much, and why summing them is misleading.',
    },
    {
      type: 'terms',
      items: [
        { term: 'VSZ', definition: 'Virtual size: every mapping in the address space, reserved or not, including libraries and thread stacks. A JVM or a Go program with tens of GiB of VSZ is normal; it costs no RAM by itself.' },
        { term: 'RSS', definition: 'Resident set size: pages of this process that are in RAM right now. Shared libraries are counted in full in every process that maps them, so the RSS of all processes adds up to more than is in use. `smem` or `/proc/PID/smaps_rollup` (Pss) divides shared pages fairly.' },
        { term: 'Minor and major page faults', definition: 'A minor fault is resolved from memory: a fresh zeroed page, or a page already in the page cache. A major fault has to read from disk, from a file or from swap, and costs microseconds to milliseconds. `ps -o min_flt,maj_flt` and `sar -B` show them.' },
        { term: 'Anonymous and file-backed memory', definition: 'Anonymous pages (heaps, stacks) have no file behind them; the only place to evict them to is swap. File-backed pages (program code, the page cache, mmap\'d files) can be dropped when clean and read back later.' },
      ],
    },
    { type: 'heading', text: 'The page cache, and why free memory is low' },
    {
      type: 'p',
      text: 'The kernel keeps file data in RAM after it has been read or written, in the **page cache**, because unused RAM is wasted RAM. A host that has been up for a week will show almost no free memory, and that is healthy. When a program needs memory, the kernel\'s `kswapd` thread reclaims the least recently used clean cache pages; their data is already on disk, so dropping them costs nothing but a re-read later.',
    },
    {
      type: 'code',
      title: 'free -m on a healthy, busy 8 GiB host',
      code: [
        '$ free -m',
        '               total        used        free      shared  buff/cache   available',
        'Mem:            7851        4680         131          14        3040        2979',
        'Swap:              0           0           0',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Column', 'What it means'],
      rows: [
        ['used', 'Memory in use by processes and the kernel. procps-ng 3.3 computes it as total − free − buff/cache.'],
        ['free', 'Pages nobody is using at all, not even the cache. Low is normal.'],
        ['shared', 'tmpfs and shared memory. It is counted inside buff/cache but cannot be dropped, only swapped.'],
        ['buff/cache', 'Page cache, block-device buffers and reclaimable kernel slab.'],
        ['available', 'The kernel\'s estimate (`MemAvailable`) of how much a new program could get without swapping: free memory plus the cache it can reclaim. This is the number to alert on.'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Alert on available, never drop caches',
      text: '`echo 3 > /proc/sys/vm/drop_caches` makes `free` jump and leaves `available` almost unchanged, because the kernel would have given that cache up on demand anyway. All it achieves is a cold cache. It exists for benchmarking.',
    },
    {
      type: 'p',
      text: 'Writes land in the page cache too, as **dirty** pages, and the `write()` returns before anything reaches the disk. Kernel flusher threads write them back in the background once they are older than `vm.dirty_expire_centisecs` (30 s) or exceed `vm.dirty_background_ratio` (10% of reclaimable memory); a process that dirties pages past `vm.dirty_ratio` (20%) is throttled until writeback catches up. Data is only durable after `fsync()`, which is why databases call it on every commit.',
    },
    { type: 'heading', text: 'Overcommit and the OOM killer' },
    {
      type: 'p',
      text: 'Because memory is only assigned when it is touched, Linux lets processes reserve more than exists. This is **overcommit**, and `vm.overcommit_memory` decides how far it goes. Each private writable mapping is counted in `Committed_AS` in `/proc/meminfo`; in strict mode that total may not pass `CommitLimit`.',
    },
    {
      type: 'table',
      head: ['vm.overcommit_memory', 'Behaviour'],
      rows: [
        ['0 (default)', 'Heuristic: refuse only a single request that could never fit (larger than RAM + swap). Everything else succeeds, and the reckoning comes at page-fault time.'],
        ['1', 'Always succeed. Used for workloads that map huge sparse areas, and recommended by Redis so that `fork()` for a snapshot never fails.'],
        ['2', 'Strict accounting: refuse with `ENOMEM` once `Committed_AS` would pass `CommitLimit` = swap + RAM × `vm.overcommit_ratio` / 100 (default 50). Allocation fails early and visibly, but a host with no swap can then commit only half its RAM.'],
      ],
    },
    {
      type: 'p',
      text: 'When pages are actually needed and nothing can be reclaimed, the kernel runs the **OOM killer**. It does not look for the process that misbehaved; it scores every task by its resident memory plus swap plus page tables, as a share of RAM + swap, adds `oom_score_adj` (from -1000 to 1000, scaled the same way) and sends SIGKILL to the highest score. `/proc/PID/oom_score` shows the current score. `-1000` exempts a process entirely; any process may raise its own value, but lowering it needs `CAP_SYS_RESOURCE`, which is why you set it in the unit file with `OOMScoreAdjust=`. Limits for a group of processes, and the OOM kills they cause, belong to cgroups, covered in the Namespace Vaults.',
    },
    {
      type: 'code',
      title: 'A global OOM kill in dmesg (kernel 5.15, Mem-Info section trimmed)',
      code: [
        '[ 9273.718523] python3 invoked oom-killer: gfp_mask=0x100cca(GFP_HIGHUSER_MOVABLE), order=0, oom_score_adj=0',
        '[ 9273.718537] CPU: 1 PID: 3311 Comm: python3 Not tainted 5.15.0-1052-aws #57-Ubuntu',
        '[ 9273.718871] Tasks state (memory values in pages):',
        '[ 9273.718872] [  pid  ]   uid  tgid total_vm      rss pgtables_bytes swapents oom_score_adj name',
        '[ 9273.718882] [    912]   999   912  1182720  1102336  9031680        0             0 redis-server',
        '[ 9273.718883] [   1204]  1001  1204  2877440   240128  3493888        0             0 node',
        '[ 9273.718884] [   3311]  1001  3311   489216   484864  3958784        0             0 python3',
        '[ 9273.718944] oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=/,mems_allowed=0,global_oom,task_memcg=/system.slice/redis-server.service,task=redis-server,pid=912,uid=999',
        '[ 9273.718970] Out of memory: Killed process 912 (redis-server) total-vm:4730880kB, anon-rss:4403200kB, file-rss:6144kB, shmem-rss:0kB, UID:999 pgtables:8820kB oom_score_adj:0',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Reading an OOM report',
      text: 'The first line names the process that **asked** for memory, which is often not the one killed. The task table is in **pages** of 4 KiB: multiply `rss` by 4 to get KiB. `constraint=CONSTRAINT_NONE` and `global_oom` mean the whole machine ran out; `CONSTRAINT_MEMCG` would mean a cgroup limit. The last line names the victim and what it held. Search for these with `journalctl -k | grep -i "killed process"`.',
    },
    { type: 'heading', text: 'Swap and swappiness' },
    {
      type: 'p',
      text: 'Swap gives anonymous pages somewhere to go, so that memory a process allocated and then forgot about can leave RAM and make room for cache. It is not extra RAM: a page that is needed again must be read back, and a host whose working set no longer fits will **thrash**, spending its time moving pages in and out while everything stalls, which `vmstat` shows as high `si` and `so`. `vm.swappiness` (0 to 200, default 60) sets the relative cost of reclaiming anonymous pages compared with file cache. It is not a percentage of free memory, and `0` does not disable swap; it only tells the kernel to avoid it until there is no other choice. On hosts where latency matters, a little swap for cold pages, or compressed swap in RAM with zram, is usually better than none or a lot.',
    },
    { type: 'heading', text: 'The scheduler, nice and load average' },
    {
      type: 'p',
      text: 'On each CPU the scheduler picks which runnable task runs next. Since Linux 6.6 that is EEVDF, before it CFS; both give each task CPU time in proportion to its **weight**. `nice` (from -20 to 19, default 0) sets the weight: 1024 at nice 0, and each step changes it by about 25%, so two CPU-bound tasks at nice 0 and nice 10 on one CPU get about 90% and 10%. Anyone may raise a task\'s nice value; lowering it needs `CAP_SYS_NICE`. Nice only divides CPU time among tasks that want it; it does nothing for a task waiting on a disk (that is `ionice`, and only some I/O schedulers honour it).',
    },
    {
      type: 'list',
      items: [
        'The **load average** in `uptime`, `top` and `/proc/loadavg` is the number of tasks that are runnable (state R) **or in uninterruptible sleep** (state D), averaged over 1, 5 and 15 minutes with exponential damping, sampled every 5 seconds.',
        'Compare it with the number of CPUs (`nproc`): a load of 4 on 4 CPUs is full use with no queue, a load of 8 means tasks are waiting.',
        'D-state tasks are usually waiting for disk or network storage. They use no CPU, so a high load with idle CPUs and high `wa` (iowait) points at storage, not at a lack of CPUs.',
        'Pressure stall information in `/proc/pressure/cpu`, `memory` and `io` (since 4.20) says directly what share of time tasks were stalled on each resource, which is often clearer than load.',
      ],
    },
    {
      type: 'code',
      title: 'High load, idle CPUs: top and vmstat',
      code: [
        '$ top -bn1 | head -3',
        'top - 10:08:00 up 41 days,  3:16,  2 users,  load average: 12.06, 5.73, 2.27',
        'Tasks: 187 total,   1 running, 186 sleeping,   0 stopped,   0 zombie',
        '%Cpu(s):  1.8 us,  1.6 sy,  0.0 ni, 24.9 id, 71.4 wa,  0.0 hi,  0.3 si,  0.0 st',
        '$ vmstat 5 2 | tail -1',
        ' 1 12      0 646144  88312 4622088    0    0 47800   140 9020 6100  2  2 25 71  0',
      ].join('\n'),
    },
    { type: 'heading', text: 'Talking to the kernel: /proc, /sys, sysctl, modules and dmesg' },
    {
      type: 'table',
      head: ['Interface', 'What it is', 'Example'],
      rows: [
        ['/proc', 'A virtual filesystem: one directory per process, plus system-wide files', '`/proc/meminfo`, `/proc/loadavg`, `/proc/1234/status`'],
        ['/proc/sys', 'Tunable kernel parameters; `sysctl` is a front end to it', '`vm.swappiness` is `/proc/sys/vm/swappiness`'],
        ['/sys', 'sysfs: devices, drivers and kernel objects, one value per file', '`/sys/block/nvme0n1/queue/scheduler`'],
        ['Modules', 'Code loaded into the running kernel: drivers, filesystems, netfilter', '`lsmod`, `modinfo ext4`, `modprobe br_netfilter`'],
        ['dmesg', 'The kernel\'s ring buffer of messages since boot', '`dmesg -T --level=err,warn`, `journalctl -k -b -1`'],
      ],
    },
    {
      type: 'code',
      title: 'Changing a kernel parameter, now and at every boot',
      code: [
        '$ sysctl vm.swappiness',
        'vm.swappiness = 60',
        '$ sudo sysctl -w vm.swappiness=10          # running kernel only',
        '$ echo "vm.swappiness = 10" | sudo tee /etc/sysctl.d/99-swappiness.conf',
        '$ sudo sysctl --system                     # apply every file, in lexical order: later files win',
        '$ lsmod | head -3',
        'Module                  Size  Used by',
        'tls                   114688  0',
        'nvme                   49152  2',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The visualization and the lab use round numbers for an 8 GiB VM. `MemAvailable` is computed with the kernel\'s formula but with slab folded into the cache. The lab treats swap-out as limited only by the volume\'s 125 MiB/s and assumes the job\'s own cold pages are the ones swapped; real reclaim mixes pages from every process and is harder to predict, but the shape (a long stall before the OOM kill) is what people see. The scheduler is described as a weighted share and ignores CPU affinity, real-time classes and cgroup CPU limits. Output formats are those of Ubuntu 22.04: kernel 5.15 and procps-ng 3.3.17; newer kernels add `rss_anon`, `rss_file` and `rss_shmem` columns to the OOM task table, and newer procps can compute `used` differently.',
    },
  ],
  check: [
    {
      question: '`free -m` on a database host shows `free 180`, `buff/cache 5900`, `available 5600`. A new service needs 2 GiB. What do you conclude?',
      options: [
        'The host is out of memory; add RAM first.',
        'It fits: almost all of buff/cache is reclaimable page cache, and `available` already accounts for that.',
        'Drop the caches first so that `free` is high enough.',
        'Add swap, because `free` is under 200 MiB.',
      ],
      answer: 1,
      explanation: '`available` estimates what a new program can get without swapping: free memory plus the cache the kernel can drop. Low `free` on a host that has been up for a while is normal.',
    },
    {
      question: 'A Java service shows `VSZ 12.1 GB` and `RSS 1.4 GB` on an 8 GiB host. What does that say?',
      options: [
        'It is using 12 GB and will be OOM-killed any moment.',
        'It has reserved 12 GB of address space but only 1.4 GB of it is in RAM; VSZ by itself costs nothing.',
        'RSS counts swap, so it is actually using 13.5 GB.',
        'The kernel has a memory leak.',
      ],
      answer: 1,
      explanation: 'Pages are only given RAM when first touched. VSZ counts every mapping, including heap reserves and thread stacks; RSS is what is resident. Under strict overcommit (mode 2), though, committed reservations do count against `CommitLimit`.',
    },
    {
      question: 'A 4-CPU host has a load average of 12.06 while top shows `24.9 id` and `71.4 wa`. What is the most likely bottleneck?',
      options: [
        'Not enough CPUs: the load is almost three times the CPU count.',
        'Storage: Linux counts tasks waiting in uninterruptible I/O (state D) in the load, and the CPUs are mostly idle with I/O outstanding.',
        'The scheduler, because nice values are wrong.',
        'Memory: the page cache is full.',
      ],
      answer: 1,
      explanation: 'Load is runnable plus D-state tasks. With idle CPUs and high iowait, look at `vmstat`\'s `b` column, `iostat -x` and `/proc/pressure/io`, not at CPU count.',
    },
    {
      question: 'Which setting guarantees the OOM killer will never choose `redis-server`?',
      options: [
        '`nice -n -20` for redis-server',
        '`OOMScoreAdjust=-1000` in its unit file',
        '`vm.swappiness = 0`',
        '`vm.overcommit_memory = 1`',
      ],
      answer: 1,
      explanation: 'An `oom_score_adj` of -1000 exempts a process. Use it sparingly: if the exempt process is the one that is growing, the killer has to take everything else.',
    },
    {
      question: 'You ran `sudo sysctl -w vm.swappiness=10` on Monday. After Thursday\'s reboot, what is the value?',
      options: [
        '10, because sysctl writes to /etc/sysctl.conf.',
        'Whatever the files in /etc/sysctl.d and /usr/lib/sysctl.d set, or the kernel default of 60: `sysctl -w` changes only the running kernel.',
        '0, because the kernel resets tunables to zero.',
        'It depends on how much memory is free at boot.',
      ],
      answer: 1,
      explanation: '`sysctl -w` writes `/proc/sys/vm/swappiness`. To keep a value, put it in a file under /etc/sysctl.d; systemd-sysctl applies those files at boot in lexical order, so a later file overrides an earlier one.',
    },
  ],
};
