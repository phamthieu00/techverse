import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Hai thế giới: user space và kernel space' },
    {
      type: 'p',
      text: 'CPU chạy mã ở hai mức đặc quyền. Chương trình của bạn chạy ở **user mode**: nó tính toán được, nhưng không được chạm vào thiết bị, bộ nhớ của tiến trình khác hay page table. **Kernel** chạy ở **kernel mode** và nắm giữ tất cả những thứ đó. Cách duy nhất để đi qua ranh giới là một **system call**: chương trình đặt số hiệu lời gọi và các đối số vào thanh ghi rồi thực thi lệnh `syscall` (trên x86-64), CPU nhảy tới điểm vào duy nhất của kernel, và kernel làm việc, kiểm tra quyền, rồi trả về kết quả hoặc một lỗi âm như `-ENOENT`, thứ glibc biến thành `-1` cùng `errno`. Mỗi lần đi qua tốn từ khoảng một trăm nano giây tới một micro giây, nên chương trình thường đọc theo khúc lớn, và vài lời gọi như `clock_gettime()` được **vDSO** phục vụ ngay trong user space mà không cần vào kernel.',
    },
    {
      type: 'sequence',
      title: 'cat đọc một file',
      actors: ['cat (user mode)', 'kernel', 'đĩa'],
      messages: [
        { from: 0, to: 1, label: 'openat("access.log", O_RDONLY)' },
        { from: 1, to: 0, label: '= 3', note: 'một file descriptor' },
        { from: 0, to: 1, label: 'read(3, buf, 131072)' },
        { from: 1, to: 2, label: 'page cache miss: đọc đĩa', note: 'cat ngủ ở trạng thái D' },
        { from: 2, to: 1, label: 'dữ liệu' },
        { from: 1, to: 0, label: '= 131072', note: 'đã chép vào buf' },
      ],
    },
    {
      type: 'code',
      title: 'Đếm system call bằng strace -c (đã lược bớt dòng)',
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
      text: '`strace` dùng `ptrace()` để dừng chương trình ở mỗi system call, nên nó cho thấy chính xác chương trình xin kernel những gì: `-f` theo cả tiến trình con, `-e trace=openat,connect` để lọc, `-p PID` để gắn vào một tiến trình đang chạy, và `-c` in bảng tổng hợp như trên thay vì từng lời gọi. Một lời gọi `openat()` thất bại với `ENOENT` hay `EACCES` thường đã là toàn bộ câu trả lời cho câu hỏi "sao nó không chịu khởi động". Cái giá là tốc độ: mỗi lời gọi giờ kéo theo hai lần chuyển ngữ cảnh, nên một chương trình bận có thể chậm đi cả chục lần. Đừng để nó gắn vào traffic production; `perf trace` rẻ hơn nhiều.',
    },
    { type: 'heading', text: 'Bộ nhớ ảo: VSZ và RSS' },
    {
      type: 'p',
      text: 'Mỗi tiến trình thấy một **không gian địa chỉ ảo** riêng, chia thành các **trang** 4 KiB. Kernel chỉ ánh xạ một trang ảo vào một **page frame** vật lý khi trang đó được chạm tới lần đầu: `malloc()` 1 GiB chỉ đặt trước địa chỉ, và lần ghi đầu tiên vào mỗi trang gây ra một **page fault** mà kernel đáp lại bằng một frame đã xoá về 0. Vì thế hai con số `ps` in ra khác nhau rất xa, và cộng chúng lại sẽ gây hiểu lầm.',
    },
    {
      type: 'terms',
      items: [
        { term: 'VSZ', definition: 'Kích thước ảo: mọi mapping trong không gian địa chỉ, dù đã dùng hay chỉ đặt trước, kể cả thư viện và stack của các thread. Một JVM hay chương trình Go có VSZ hàng chục GiB là bình thường; tự nó không tốn chút RAM nào.' },
        { term: 'RSS', definition: 'Resident set size: các trang của tiến trình đang nằm trong RAM lúc này. Thư viện dùng chung được tính trọn trong mọi tiến trình map nó, nên cộng RSS của mọi tiến trình sẽ ra nhiều hơn lượng thực dùng. `smem` hoặc `/proc/PID/smaps_rollup` (Pss) chia các trang dùng chung một cách công bằng.' },
        { term: 'Minor và major page fault', definition: 'Minor fault được giải quyết ngay trong bộ nhớ: một trang mới xoá về 0, hoặc một trang đã có sẵn trong page cache. Major fault phải đọc từ đĩa, từ file hoặc từ swap, và tốn từ micro giây tới mili giây. `ps -o min_flt,maj_flt` và `sar -B` cho thấy chúng.' },
        { term: 'Bộ nhớ anonymous và bộ nhớ gắn với file', definition: 'Trang anonymous (heap, stack) không có file nào đứng sau; nơi duy nhất để đẩy chúng ra là swap. Trang gắn với file (mã chương trình, page cache, file được mmap) có thể bỏ đi khi còn sạch và đọc lại về sau.' },
      ],
    },
    { type: 'heading', text: 'Page cache, và vì sao bộ nhớ trống lại ít' },
    {
      type: 'p',
      text: 'Kernel giữ dữ liệu file trong RAM sau khi đọc hoặc ghi, trong **page cache**, vì RAM không dùng là RAM lãng phí. Một máy đã chạy một tuần gần như sẽ không còn bộ nhớ trống, và đó là dấu hiệu khoẻ mạnh. Khi một chương trình cần bộ nhớ, thread `kswapd` của kernel thu hồi các trang cache sạch ít được dùng gần đây nhất; dữ liệu của chúng đã nằm trên đĩa, nên bỏ chúng đi chỉ tốn một lần đọc lại về sau.',
    },
    {
      type: 'code',
      title: 'free -m trên một máy 8 GiB khoẻ mạnh và đang bận',
      code: [
        '$ free -m',
        '               total        used        free      shared  buff/cache   available',
        'Mem:            7851        4680         131          14        3040        2979',
        'Swap:              0           0           0',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Cột', 'Ý nghĩa'],
      rows: [
        ['used', 'Bộ nhớ các tiến trình và kernel đang dùng. procps-ng 3.3 tính nó bằng total − free − buff/cache.'],
        ['free', 'Các trang không ai dùng, kể cả cache. Thấp là bình thường.'],
        ['shared', 'tmpfs và shared memory. Nó nằm trong buff/cache nhưng không bỏ đi được, chỉ có thể bị swap.'],
        ['buff/cache', 'Page cache, buffer của block device và slab của kernel có thể thu hồi.'],
        ['available', 'Ước tính của kernel (`MemAvailable`) về lượng bộ nhớ một chương trình mới có thể nhận mà không phải swap: bộ nhớ trống cộng phần cache thu hồi được. Đây là con số nên dùng để cảnh báo.'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Cảnh báo theo available, đừng bao giờ bỏ cache',
      text: '`echo 3 > /proc/sys/vm/drop_caches` làm `free` nhảy vọt còn `available` gần như không đổi, vì kernel vốn sẽ nhả chỗ cache đó khi có ai cần. Thứ duy nhất bạn đạt được là một cache nguội. Lệnh này tồn tại để đo benchmark.',
    },
    {
      type: 'p',
      text: 'Dữ liệu ghi cũng rơi vào page cache, dưới dạng các trang **dirty**, và `write()` trả về trước khi có gì chạm tới đĩa. Các thread flusher của kernel ghi chúng xuống ở chế độ nền khi chúng cũ hơn `vm.dirty_expire_centisecs` (30 giây) hoặc vượt `vm.dirty_background_ratio` (10% bộ nhớ có thể thu hồi); tiến trình nào làm dirty vượt `vm.dirty_ratio` (20%) sẽ bị kìm lại cho tới khi writeback theo kịp. Dữ liệu chỉ thực sự bền vững sau `fsync()`, nên database gọi nó ở mỗi lần commit.',
    },
    { type: 'heading', text: 'Overcommit và OOM killer' },
    {
      type: 'p',
      text: 'Vì bộ nhớ chỉ được gán khi được chạm tới, Linux cho phép các tiến trình đặt trước nhiều hơn lượng đang có. Đó là **overcommit**, và `vm.overcommit_memory` quyết định nó đi xa tới đâu. Mỗi mapping private ghi được đều được tính vào `Committed_AS` trong `/proc/meminfo`; ở chế độ chặt, tổng đó không được vượt `CommitLimit`.',
    },
    {
      type: 'table',
      head: ['vm.overcommit_memory', 'Hành vi'],
      rows: [
        ['0 (mặc định)', 'Heuristic: chỉ từ chối một yêu cầu đơn lẻ không bao giờ vừa được (lớn hơn RAM + swap). Mọi thứ khác đều thành công, và việc thanh toán dồn tới lúc page fault.'],
        ['1', 'Luôn thành công. Dùng cho các workload map những vùng thưa rất lớn, và được Redis khuyến nghị để `fork()` chụp snapshot không bao giờ thất bại.'],
        ['2', 'Kế toán chặt: từ chối với `ENOMEM` khi `Committed_AS` sắp vượt `CommitLimit` = swap + RAM × `vm.overcommit_ratio` / 100 (mặc định 50). Cấp phát thất bại sớm và rõ ràng, nhưng một máy không có swap khi đó chỉ commit được một nửa RAM.'],
      ],
    },
    {
      type: 'p',
      text: 'Khi thực sự cần trang mà không còn gì thu hồi được, kernel chạy **OOM killer**. Nó không đi tìm tiến trình làm bậy; nó chấm điểm mọi task theo bộ nhớ thường trú cộng swap cộng page table, tính theo tỉ lệ trên RAM + swap, cộng thêm `oom_score_adj` (từ -1000 tới 1000, quy đổi cùng cách) rồi gửi SIGKILL cho điểm cao nhất. `/proc/PID/oom_score` cho thấy điểm hiện tại. `-1000` miễn trừ hoàn toàn một tiến trình; tiến trình nào cũng tự nâng được giá trị của mình, nhưng hạ xuống thì cần `CAP_SYS_RESOURCE`, vì thế bạn đặt nó trong file unit bằng `OOMScoreAdjust=`. Giới hạn cho một nhóm tiến trình, và các lần OOM kill do chúng gây ra, thuộc về cgroup, được bàn trong Hầm Namespace.',
    },
    {
      type: 'code',
      title: 'Một lần OOM kill toàn cục trong dmesg (kernel 5.15, đã lược phần Mem-Info)',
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
      title: 'Đọc một báo cáo OOM',
      text: 'Dòng đầu tiên ghi tên tiến trình đã **xin** bộ nhớ, thường không phải tiến trình bị giết. Bảng task tính theo **trang** 4 KiB: nhân `rss` với 4 để ra KiB. `constraint=CONSTRAINT_NONE` và `global_oom` nghĩa là cả máy đã cạn bộ nhớ; `CONSTRAINT_MEMCG` mới là do giới hạn của cgroup. Dòng cuối ghi tên nạn nhân và lượng bộ nhớ nó giữ. Hãy tìm các dòng này bằng `journalctl -k | grep -i "killed process"`.',
    },
    { type: 'heading', text: 'Swap và swappiness' },
    {
      type: 'p',
      text: 'Swap cho các trang anonymous một chỗ để đi, để bộ nhớ mà một tiến trình đã cấp phát rồi quên đi có thể rời RAM, nhường chỗ cho cache. Nó không phải RAM bổ sung: trang nào cần lại thì phải đọc vào, và một máy có working set không còn vừa RAM sẽ **thrash**, dành hết thời gian đẩy trang ra vào trong khi mọi thứ đứng hình, điều `vmstat` thể hiện bằng `si` và `so` cao. `vm.swappiness` (0 tới 200, mặc định 60) đặt chi phí tương đối của việc thu hồi trang anonymous so với file cache. Nó không phải phần trăm bộ nhớ trống, và `0` không tắt swap; nó chỉ bảo kernel tránh swap cho tới khi hết cách. Trên các máy coi trọng độ trễ, một ít swap cho các trang nguội, hoặc swap nén trong RAM bằng zram, thường tốt hơn là không có hoặc có quá nhiều.',
    },
    { type: 'heading', text: 'Bộ lập lịch, nice và load average' },
    {
      type: 'p',
      text: 'Trên mỗi CPU, bộ lập lịch chọn task sẵn sàng chạy nào được chạy tiếp. Từ Linux 6.6 đó là EEVDF, trước đó là CFS; cả hai đều chia thời gian CPU cho mỗi task theo tỉ lệ **trọng số** của nó. `nice` (từ -20 tới 19, mặc định 0) đặt trọng số: 1024 ở nice 0, và mỗi bậc thay đổi khoảng 25%, nên hai task nặng CPU ở nice 0 và nice 10 trên cùng một CPU nhận khoảng 90% và 10%. Ai cũng nâng được nice của một task; hạ xuống thì cần `CAP_SYS_NICE`. Nice chỉ chia thời gian CPU giữa các task đang muốn CPU; nó không giúp gì cho task đang chờ đĩa (đó là việc của `ionice`, và chỉ một số I/O scheduler tôn trọng nó).',
    },
    {
      type: 'list',
      items: [
        '**Load average** trong `uptime`, `top` và `/proc/loadavg` là số task đang sẵn sàng chạy (trạng thái R) **hoặc đang ngủ không thể ngắt** (trạng thái D), lấy trung bình trên 1, 5 và 15 phút theo kiểu giảm dần hàm mũ, lấy mẫu mỗi 5 giây.',
        'Hãy so nó với số CPU (`nproc`): load 4 trên 4 CPU là dùng hết mà không có hàng đợi, load 8 nghĩa là có task đang phải chờ.',
        'Task ở trạng thái D thường đang chờ đĩa hoặc storage qua mạng. Chúng không dùng CPU, nên load cao mà CPU rảnh và `wa` (iowait) cao là dấu hiệu chỉ về storage, không phải thiếu CPU.',
        'Pressure stall information trong `/proc/pressure/cpu`, `memory` và `io` (từ 4.20) cho biết trực tiếp tỉ lệ thời gian các task bị kẹt vì từng tài nguyên, thường rõ ràng hơn load.',
      ],
    },
    {
      type: 'code',
      title: 'Load cao, CPU rảnh: top và vmstat',
      code: [
        '$ top -bn1 | head -3',
        'top - 10:08:00 up 41 days,  3:16,  2 users,  load average: 12.06, 5.73, 2.27',
        'Tasks: 187 total,   1 running, 186 sleeping,   0 stopped,   0 zombie',
        '%Cpu(s):  1.8 us,  1.6 sy,  0.0 ni, 24.9 id, 71.4 wa,  0.0 hi,  0.3 si,  0.0 st',
        '$ vmstat 5 2 | tail -1',
        ' 1 12      0 646144  88312 4622088    0    0 47800   140 9020 6100  2  2 25 71  0',
      ].join('\n'),
    },
    { type: 'heading', text: 'Trò chuyện với kernel: /proc, /sys, sysctl, module và dmesg' },
    {
      type: 'table',
      head: ['Giao diện', 'Nó là gì', 'Ví dụ'],
      rows: [
        ['/proc', 'Một filesystem ảo: mỗi tiến trình một thư mục, cộng các file cho toàn hệ thống', '`/proc/meminfo`, `/proc/loadavg`, `/proc/1234/status`'],
        ['/proc/sys', 'Các tham số kernel chỉnh được; `sysctl` là giao diện phía trước của nó', '`vm.swappiness` chính là `/proc/sys/vm/swappiness`'],
        ['/sys', 'sysfs: thiết bị, driver và các đối tượng kernel, mỗi file một giá trị', '`/sys/block/nvme0n1/queue/scheduler`'],
        ['Module', 'Mã được nạp vào kernel đang chạy: driver, filesystem, netfilter', '`lsmod`, `modinfo ext4`, `modprobe br_netfilter`'],
        ['dmesg', 'Ring buffer chứa thông điệp của kernel từ lúc khởi động', '`dmesg -T --level=err,warn`, `journalctl -k -b -1`'],
      ],
    },
    {
      type: 'code',
      title: 'Đổi một tham số kernel, ngay bây giờ và ở mọi lần khởi động',
      code: [
        '$ sysctl vm.swappiness',
        'vm.swappiness = 60',
        '$ sudo sysctl -w vm.swappiness=10          # chỉ kernel đang chạy',
        '$ echo "vm.swappiness = 10" | sudo tee /etc/sysctl.d/99-swappiness.conf',
        '$ sudo sysctl --system                     # áp dụng mọi file theo thứ tự từ điển: file sau thắng',
        '$ lsmod | head -3',
        'Module                  Size  Used by',
        'tls                   114688  0',
        'nvme                   49152  2',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Những gì toà nhà này giản lược',
      text: 'Phần trực quan hoá và lab dùng số tròn cho một VM 8 GiB. `MemAvailable` được tính theo công thức của kernel nhưng gộp slab vào cache. Lab coi tốc độ swap out chỉ bị giới hạn bởi 125 MiB/s của volume và giả định các trang nguội bị swap là của chính job; reclaim thật trộn trang của mọi tiến trình và khó đoán hơn, nhưng hình dạng (một lần treo dài trước khi OOM kill) đúng là thứ người ta gặp. Bộ lập lịch được mô tả như việc chia phần theo trọng số, bỏ qua CPU affinity, các lớp real-time và giới hạn CPU của cgroup. Định dạng đầu ra là của Ubuntu 22.04: kernel 5.15 và procps-ng 3.3.17; kernel mới hơn thêm các cột `rss_anon`, `rss_file` và `rss_shmem` vào bảng task của OOM, và procps mới hơn có thể tính `used` theo cách khác.',
    },
  ],
  check: [
    {
      question: '`free -m` trên một máy database cho thấy `free 180`, `buff/cache 5900`, `available 5600`. Một service mới cần 2 GiB. Bạn kết luận gì?',
      options: [
        'Máy đã hết bộ nhớ; phải thêm RAM trước.',
        'Vừa đủ: gần như toàn bộ buff/cache là page cache thu hồi được, và `available` đã tính tới điều đó.',
        'Phải bỏ cache trước để `free` đủ cao.',
        'Thêm swap, vì `free` dưới 200 MiB.',
      ],
      answer: 1,
      explanation: '`available` ước tính lượng một chương trình mới nhận được mà không phải swap: bộ nhớ trống cộng phần cache kernel có thể bỏ. `free` thấp trên một máy đã chạy một thời gian là bình thường.',
    },
    {
      question: 'Một service Java có `VSZ 12.1 GB` và `RSS 1.4 GB` trên một máy 8 GiB. Điều đó nói lên gì?',
      options: [
        'Nó đang dùng 12 GB và sắp bị OOM kill.',
        'Nó đã đặt trước 12 GB không gian địa chỉ nhưng chỉ 1.4 GB trong đó nằm trong RAM; tự VSZ không tốn gì.',
        'RSS tính cả swap, nên thực ra nó đang dùng 13.5 GB.',
        'Kernel bị rò rỉ bộ nhớ.',
      ],
      answer: 1,
      explanation: 'Trang chỉ được cấp RAM khi được chạm tới lần đầu. VSZ đếm mọi mapping, kể cả phần heap đặt trước và stack của thread; RSS là phần thường trú. Tuy vậy, dưới overcommit chặt (mode 2), các phần đặt trước đã commit vẫn bị tính vào `CommitLimit`.',
    },
    {
      question: 'Một máy 4 CPU có load average 12.06 trong khi top báo `24.9 id` và `71.4 wa`. Nút thắt nhiều khả năng nhất là gì?',
      options: [
        'Thiếu CPU: load gần gấp ba số CPU.',
        'Storage: Linux tính các task đang chờ I/O không thể ngắt (trạng thái D) vào load, còn CPU chủ yếu đang rảnh trong khi I/O chưa xong.',
        'Bộ lập lịch, vì giá trị nice sai.',
        'Bộ nhớ: page cache đã đầy.',
      ],
      answer: 1,
      explanation: 'Load là số task sẵn sàng chạy cộng task ở trạng thái D. Khi CPU rảnh mà iowait cao, hãy nhìn cột `b` của `vmstat`, `iostat -x` và `/proc/pressure/io`, đừng nhìn số CPU.',
    },
    {
      question: 'Cấu hình nào bảo đảm OOM killer không bao giờ chọn `redis-server`?',
      options: [
        '`nice -n -20` cho redis-server',
        '`OOMScoreAdjust=-1000` trong file unit của nó',
        '`vm.swappiness = 0`',
        '`vm.overcommit_memory = 1`',
      ],
      answer: 1,
      explanation: '`oom_score_adj` bằng -1000 miễn trừ một tiến trình. Hãy dùng dè dặt: nếu chính tiến trình được miễn trừ là thứ đang phình to, OOM killer sẽ phải hạ mọi thứ khác.',
    },
    {
      question: 'Bạn đã chạy `sudo sysctl -w vm.swappiness=10` hôm thứ Hai. Sau lần reboot thứ Năm, giá trị là bao nhiêu?',
      options: [
        '10, vì sysctl ghi vào /etc/sysctl.conf.',
        'Giá trị do các file trong /etc/sysctl.d và /usr/lib/sysctl.d đặt, hoặc mặc định 60 của kernel: `sysctl -w` chỉ thay đổi kernel đang chạy.',
        '0, vì kernel đặt lại mọi tham số về 0.',
        'Tuỳ vào lượng bộ nhớ trống lúc khởi động.',
      ],
      answer: 1,
      explanation: '`sysctl -w` ghi vào `/proc/sys/vm/swappiness`. Muốn giữ giá trị, hãy đặt nó trong một file dưới /etc/sysctl.d; systemd-sysctl áp dụng các file đó lúc khởi động theo thứ tự từ điển, nên file đứng sau ghi đè file đứng trước.',
    },
  ],
};
