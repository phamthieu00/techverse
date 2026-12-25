import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Slow is a question about waiting' },
    {
      type: 'p',
      text: 'A request that needs 20 ms of CPU time and takes 400 ms spends 380 ms waiting for something. Finding the bottleneck means finding out **what for**. The first lesson in this building explained the load average, `free` and the scheduler. This one is about the order in which to ask, and about the numbers that look like an answer and are not. The **USE method** gives the order: for every resource (CPU, memory, disks, network) check **utilization**, how busy it is; **saturation**, how much work is queueing for it; and **errors**. Errors first, because they are quick to read. Saturation matters more than utilization: a resource that is 95% busy with no queue harms nobody, and a queue harms somebody even when the average looks low.',
    },
    {
      type: 'table',
      head: ['Resource', 'Utilization', 'Saturation', 'Errors'],
      rows: [
        ['CPU', '`mpstat -P ALL 5`: 100 minus `%idle` and `%iowait`', '`vmstat 5`: `r` above the number of CPUs; `/proc/pressure/cpu`; `runqlat`', 'Rare; `dmesg`'],
        ['Memory', '`free -m`: `available`', '`vmstat 5`: `si` and `so`; major faults in `sar -B`; `/proc/pressure/memory`', 'OOM kills in `dmesg`'],
        ['Disk', '`iostat -dx 5`: operations and bytes against the limit of the device', '`iostat -dx 5`: `aqu-sz` and the `await` columns; `/proc/pressure/io`', '`dmesg`, `smartctl -a`'],
        ['Network', '`sar -n DEV 5`: rate against the speed of the link', '`nstat`: retransmits; `ss -ltn`: full accept queues', '`ip -s link`'],
        ['A cgroup', '`systemd-cgtop`', '`cpu.stat`, `memory.stat`, and `cpu.pressure`, `memory.pressure`, `io.pressure` of the group', '`memory.events`: `oom_kill`'],
      ],
    },
    { type: 'heading', text: 'Load says how many, not what for' },
    {
      type: 'p',
      text: 'On Linux the load counts tasks in state R (running or waiting for a CPU) and in state D (uninterruptible sleep, nearly always I/O). A load of 40 on 8 CPUs can mean 32 tasks in the run queue or 38 tasks in front of a disk. Two commands decide it: `vmstat 5` shows runnable tasks as `r` and tasks blocked on I/O as `b`, and `ps -eLo stat,wchan:24,comm | grep "^D"` names the threads and the kernel function they sleep in. Two kinds of waiting never appear in the load: threads that a **CPU quota** holds back, and threads that wait for an answer from another service (state S). A service can be hopelessly slow at a load of 0.5.',
    },
    { type: 'heading', text: 'Pressure: the share of time somebody waited' },
    {
      type: 'code',
      title: '/proc/pressure on a host that waits for its disk',
      code: [
        '$ grep -H . /proc/pressure/*',
        '/proc/pressure/cpu:some avg10=1.80 avg60=1.52 avg300=1.10 total=92614233',
        '/proc/pressure/cpu:full avg10=0.00 avg60=0.00 avg300=0.00 total=0',
        '/proc/pressure/io:some avg10=71.03 avg60=64.40 avg300=31.77 total=6204418310',
        '/proc/pressure/io:full avg10=58.20 avg60=51.96 avg300=25.02 total=5110230077',
        '/proc/pressure/memory:some avg10=0.00 avg60=0.00 avg300=0.00 total=180224',
        '/proc/pressure/memory:full avg10=0.00 avg60=0.00 avg300=0.00 total=151552',
      ].join('\n'),
    },
    {
      type: 'p',
      text: '**Pressure stall information** (PSI, since Linux 4.20) measures waiting directly. `some` is the share of time in which at least one task was stalled on the resource. `full` is the share in which **all** tasks that had something to do were stalled at once, so CPU time went to waste. The three averages cover 10, 60 and 300 seconds, and `total` is a counter in microseconds. The numbers need no knowledge of the hardware: 71 means the same on 2 CPUs and on 200. That makes PSI a better alarm than load. For the CPU, `full` is always 0 for the whole host. Each cgroup has its own files, and there a high `full` in `cpu.pressure` usually means a quota. If `/proc/pressure` is missing, the kernel was built or booted without PSI; where it is only switched off, the boot parameter `psi=1` turns it on.',
    },
    { type: 'heading', text: 'Three ways to wait for a CPU' },
    {
      type: 'table',
      head: ['Cause', 'How it looks', 'What helps'],
      rows: [
        ['Run queue: more runnable threads than CPUs', '`%idle` near 0, `r` above the CPU count, `some` high in `/proc/pressure/cpu`', 'More CPUs, fewer threads, less work per request'],
        ['Steal: the hypervisor runs another guest on your CPU', '`%steal` in `mpstat`, `st` in `vmstat` and `top`. PSI stays low, because to the guest the thread is running', 'Another host, dedicated CPUs; on burstable instances, look at the credits'],
        ['Throttling: the cgroup has used up `cpu.max`', '`nr_throttled` rises in `cpu.stat`, `cpu.pressure` of the group is high, and the host looks idle', 'A higher quota, a weight instead, or fewer threads'],
      ],
    },
    {
      type: 'code',
      title: 'How long do threads wait for a CPU? (output shortened)',
      code: [
        '$ sudo runqlat-bpfcc 10 1        # bcc on Debian and Ubuntu; runqlat elsewhere',
        'Tracing run queue latency... Hit Ctrl-C to end.',
        '     usecs               : count     distribution',
        '         2 -> 3          : 742      |************************************    |',
        '         4 -> 7          : 203      |**********                              |',
        '      8192 -> 16383      : 29       |*                                       |',
        '     16384 -> 32767      : 809      |****************************************|',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'An average would hide this. About half of these threads got a CPU within microseconds, the other half waited 16 to 32 ms, for every turn. **eBPF** tools attach small, verified programs to events inside the kernel and count there, so only the finished histogram is copied to user space, at a fraction of the cost of `strace`. The bcc and bpftrace collections contain dozens. Learn `runqlat` (waiting for a CPU), `biolatency` (block I/O; add `-Q` to include the time queued in the kernel), `execsnoop` (short processes that `top` never shows) and `cachestat` (hits and misses in the page cache) first.',
    },
    { type: 'heading', text: 'Disks: %util is not a percentage of what is possible' },
    {
      type: 'p',
      text: '`%util` in `iostat` is the share of time in which **at least one** request was in flight. For a single spinning disk, which serves one request after the other, 100% means full. NVMe drives, RAID arrays and network volumes serve many at once. One program that reads synchronously in a loop drives an NVMe drive to 100% while it uses a few percent of what the drive can do. Look at `r_await` and `w_await` instead, the time per request including the queue: if they stay near the value of the idle device, there is no saturation, whatever `%util` says. `aqu-sz` is the mean number of requests in flight. Compare `r/s`, `w/s` and the throughput with the documented limits of the volume. Cloud volumes have both a limit on operations and one on bytes, and often the instance has its own.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'iowait is idle time',
      text: '`%iowait` is time in which a CPU had nothing to do **and** a task that last ran there was waiting for I/O. Give that CPU something to compute and iowait vanishes, although the disk is as slow as before. A low iowait therefore proves nothing. A high one means: the CPUs are not your problem. Use the pressure on `io` when you need a number to rely on.',
    },
    { type: 'heading', text: 'When the disk is busy because memory is short' },
    {
      type: 'p',
      text: 'This is the most expensive wrong diagnosis. If the data a service uses constantly (its **working set**) does not fit into memory, the kernel evicts pages and has to read them again moments later. That is a **refault**. Everything you see first points at the disk: high load, state D, `await` through the roof. A faster disk even helps a little. The cause shows up elsewhere: high pressure on `memory` **and** `io`, a fast-growing `workingset_refault_file` in `/proc/vmstat` or in the `memory.stat` of the group, or `si` and `so` in `vmstat` if swap is involved. The shortage is often not the host\'s: a unit with `MemoryMax=3G` thrashes on a machine with 20 GiB free. A **major fault** is the same event for mapped files, program code included: the thread stops until a page has come from the disk.',
    },
    { type: 'heading', text: 'When it really is the CPU: perf' },
    {
      type: 'code',
      title: 'Which code uses the time?',
      code: [
        '$ sudo perf top                                      # live, whole host',
        '$ sudo perf record -F 99 -a -g -- sleep 30           # 99 samples a second on every CPU, with call stacks',
        '$ sudo perf report --stdio --no-children | head      # what the samples hit',
        '    41.87%  orders-app  libz.so.1.3       [.] deflate_slow',
        '    12.03%  orders-app  [kernel.kallsyms] [k] rep_movs_alternative',
        '     6.55%  orders-app  orders-app        [.] json_escape',
      ].join('\n'),
    },
    {
      type: 'p',
      text: '`perf` interrupts every CPU at a steady rate and notes what is running there. After 30 seconds at 99 Hz you have up to 2,970 samples per CPU, and a function that appears in 40% of them uses about 40% of the CPU time. The odd number avoids running in step with timers that fire 100 times a second. `[.]` is user space, `[k]` the kernel. Two traps: call stacks come out broken if the program was compiled without frame pointers (`--call-graph dwarf` helps, at a higher price), and interpreted or JIT-compiled code shows up as bare addresses unless the runtime provides a symbol map. And `perf` sees threads **on** a CPU. A program that waits is invisible to it, so ask the pressure files first. How to profile the program itself is the subject of the Performance Lab in Backend City.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '`dmesg -T | tail`: OOM kills, disk errors, a network card that keeps resetting. Done in ten seconds, and sometimes this is the end of the search.',
        '`uptime` and `cat /proc/pressure/*`: is anything waiting, for what, and is it getting better or worse?',
        '`vmstat 5` and `mpstat -P ALL 5`: `r` or `b`? Is one CPU at 100% while the others sleep? Steal? Ignore the first line of `vmstat`: it is the average since boot.',
        '`iostat -dx 5` and `free -m`: which device, how long per request, how much memory is available?',
        'The cgroup of the slow service: `cpu.stat`, `memory.events`, and its own pressure files.',
        'Only now the expensive tools, aimed at one resource: `runqlat`, `biolatency`, `perf`.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'One change, then measure again',
      text: 'There is always a next bottleneck. Removing one moves the queue to the next resource, which may not have been visible before. Note the throughput and the latency before the change, change one thing, and compare under the same load. A lower load average is no success if the number of answers has not gone up.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The scenarios, the lab and the challenge calculate a steady state: the scarcest resource sets the throughput, and everybody who is not being served waits in front of it. Real systems get slower gradually as they approach the limit, arrivals come in bursts, and reads are not spread evenly over the working set. PSI follows the formula in the kernel source, applied to mean numbers of tasks. `mpstat` prints more columns than shown here. Output formats are those of sysstat 12 and kernel 6.x.',
    },
  ],
  check: [
    {
      question: 'A database server reports a load of 30 on 8 CPUs. `vmstat 5` shows `r` at 1 and `b` at 29, and `id` plus `wa` at 90. What do you look at next?',
      options: [
        'The nice values of the processes.',
        '`perf top`, to find the function that uses the CPU.',
        'The disks and the pressure files: the tasks are blocked on I/O, not waiting for a CPU.',
        'Nothing. A load below four times the CPU count is normal.',
      ],
      answer: 2,
      explanation: '`b` counts tasks blocked on I/O, and they are part of the load. The CPUs are nearly idle, so a CPU profile would show almost nothing. After the disk, check the pressure on memory: refaults look just like this.',
    },
    {
      question: '`iostat -dx` shows `%util 100`, `r/s 9000` and `r_await 0.11` for an NVMe drive whose idle latency is about 0.1 ms. What follows?',
      options: [
        'The drive has at least one request at all times, and it is not saturated.',
        'The drive is at its limit and has to be replaced.',
        'The kernel sends requests one at a time because the queue is full.',
        'iostat is broken: 100% with such a low latency is impossible.',
      ],
      answer: 0,
      explanation: '%util only says that something was always in flight. Requests are answered as fast as on an idle drive, so none of them queue. Saturation would show as a growing await while r/s stands still.',
    },
    {
      question: 'A service has slow outliers. The host is 70% idle, `%steal` is 0 and `/proc/pressure/io` is quiet. Which file most likely contains the explanation?',
      options: [
        '`/proc/loadavg`, because it includes all waiting threads.',
        '`/proc/meminfo`, because idle CPUs mean a lack of memory.',
        '`/sys/block/nvme0n1/stat`.',
        '`cpu.stat` in the cgroup of the service: `nr_throttled` counts the periods in which the quota ran out.',
      ],
      answer: 3,
      explanation: 'An idle host and waiting threads fit together when a quota holds the threads back. They leave the run queue, so not even the load shows them. The `cpu.pressure` file of the same group confirms it.',
    },
    {
      question: 'Pressure on `io` and on `memory` are both around 80. `free -m` shows 18 GiB available. The team wants to double the IOPS of the volume. What do you say?',
      options: [
        'Agreed: the pressure on io proves that the volume is too slow.',
        'First check the memory limit and the refaults of the service\'s cgroup. If it evicts pages that it needs again, the reads themselves are avoidable.',
        'Add swap, because the pressure on memory is high.',
        'Drop the page cache so that more memory becomes free.',
      ],
      answer: 1,
      explanation: 'Memory pressure with plenty of memory available on the host points at a limit below it. More IOPS would speed up reads that need not happen. Swap holds anonymous pages only, and dropping caches adds even more reads.',
    },
  ],
};
