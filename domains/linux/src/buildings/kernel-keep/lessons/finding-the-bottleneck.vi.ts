import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Chậm nghĩa là đang chờ' },
    {
      type: 'p',
      text: 'Một yêu cầu cần 20 ms CPU mà mất 400 ms thì có 380 ms là chờ một thứ gì đó. Tìm nút thắt cổ chai (bottleneck) nghĩa là tìm xem nó **chờ cái gì**. Bài đầu tiên trong toà nhà này đã giải thích load average, `free` và bộ lập lịch. Bài này nói về thứ tự đặt câu hỏi, và về những con số trông như câu trả lời nhưng không phải. **Phương pháp USE** cho ta thứ tự đó: với mỗi tài nguyên (CPU, bộ nhớ, đĩa, mạng), hãy xem **utilization**, tức nó bận đến mức nào; **saturation** (bão hoà), tức có bao nhiêu việc đang xếp hàng chờ nó; và **errors** (lỗi). Xem lỗi trước, vì đọc nhanh. Saturation quan trọng hơn utilization: một tài nguyên bận 95% mà không có hàng đợi thì chẳng hại ai, còn đã có hàng đợi thì có người chịu thiệt, dù con số trung bình trông thấp.',
    },
    {
      type: 'table',
      head: ['Tài nguyên', 'Utilization', 'Saturation', 'Errors'],
      rows: [
        ['CPU', '`mpstat -P ALL 5`: 100 trừ `%idle` và `%iowait`', '`vmstat 5`: `r` lớn hơn số CPU; `/proc/pressure/cpu`; `runqlat`', 'Hiếm; `dmesg`'],
        ['Bộ nhớ', '`free -m`: `available`', '`vmstat 5`: `si` và `so`; major fault trong `sar -B`; `/proc/pressure/memory`', 'OOM kill trong `dmesg`'],
        ['Đĩa', '`iostat -dx 5`: số thao tác và số byte so với giới hạn của thiết bị', '`iostat -dx 5`: `aqu-sz` và các cột `await`; `/proc/pressure/io`', '`dmesg`, `smartctl -a`'],
        ['Mạng', '`sar -n DEV 5`: tốc độ so với băng thông của đường truyền', '`nstat`: gói truyền lại; `ss -ltn`: accept queue bị đầy', '`ip -s link`'],
        ['Một cgroup', '`systemd-cgtop`', '`cpu.stat`, `memory.stat`, cùng `cpu.pressure`, `memory.pressure`, `io.pressure` của nhóm', '`memory.events`: `oom_kill`'],
      ],
    },
    { type: 'heading', text: 'Load cho biết bao nhiêu, không cho biết chờ gì' },
    {
      type: 'p',
      text: 'Trên Linux, load đếm các task ở trạng thái R (đang chạy hoặc chờ CPU) và trạng thái D (ngủ không thể ngắt, gần như luôn là I/O). Load 40 trên 8 CPU có thể là 32 task trong run queue, cũng có thể là 38 task đứng trước một ổ đĩa. Hai lệnh sẽ phân định: `vmstat 5` cho thấy số task sẵn sàng chạy ở cột `r` và số task bị chặn vì I/O ở cột `b`, còn `ps -eLo stat,wchan:24,comm | grep "^D"` nêu tên từng thread và hàm kernel mà nó đang ngủ trong đó. Có hai kiểu chờ không bao giờ xuất hiện trong load: thread bị **CPU quota** giữ lại, và thread chờ câu trả lời từ một service khác (trạng thái S). Một service có thể chậm đến tuyệt vọng với load 0,5.',
    },
    { type: 'heading', text: 'Pressure: tỉ lệ thời gian có ai đó phải chờ' },
    {
      type: 'code',
      title: '/proc/pressure trên một máy đang chờ đĩa',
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
      text: '**Pressure stall information** (PSI, từ Linux 4.20) đo trực tiếp việc chờ đợi. `some` là tỉ lệ thời gian có ít nhất một task bị kẹt vì tài nguyên đó. `full` là tỉ lệ thời gian mà **mọi** task có việc để làm đều bị kẹt cùng lúc, nên thời gian CPU bị bỏ phí. Ba giá trị trung bình ứng với 10, 60 và 300 giây, còn `total` là bộ đếm tính bằng micro giây. Đọc các con số này không cần biết phần cứng ra sao: 71 trên 2 CPU hay trên 200 CPU đều có cùng ý nghĩa. Vì thế PSI làm cảnh báo tốt hơn load. Với CPU, `full` của toàn máy luôn bằng 0. Mỗi cgroup có các file riêng, và ở đó `full` cao trong `cpu.pressure` thường là do quota. Nếu không có `/proc/pressure`, kernel đã được build hoặc khởi động mà không có PSI; nơi nào nó chỉ bị tắt, tham số khởi động `psi=1` sẽ bật lại.',
    },
    { type: 'heading', text: 'Ba cách chờ CPU' },
    {
      type: 'table',
      head: ['Nguyên nhân', 'Trông như thế nào', 'Điều gì giúp được'],
      rows: [
        ['Run queue: số thread sẵn sàng chạy nhiều hơn số CPU', '`%idle` gần 0, `r` lớn hơn số CPU, `some` cao trong `/proc/pressure/cpu`', 'Thêm CPU, bớt thread, bớt việc cho mỗi yêu cầu'],
        ['Steal: hypervisor chạy một máy ảo khác trên CPU của bạn', '`%steal` trong `mpstat`, `st` trong `vmstat` và `top`. PSI vẫn thấp, vì với máy ảo thì thread đang chạy', 'Đổi sang máy khác, dùng CPU riêng; với instance loại burstable, hãy xem credit'],
        ['Throttling: cgroup đã dùng hết `cpu.max`', '`nr_throttled` tăng trong `cpu.stat`, `cpu.pressure` của nhóm cao, còn máy trông như đang rảnh', 'Tăng quota, thay bằng trọng số, hoặc bớt thread'],
      ],
    },
    {
      type: 'code',
      title: 'Thread phải chờ CPU bao lâu? (đã rút gọn)',
      code: [
        '$ sudo runqlat-bpfcc 10 1        # bcc trên Debian và Ubuntu; nơi khác là runqlat',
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
      text: 'Một con số trung bình sẽ che mất điều này. Khoảng một nửa số thread ở đây có CPU trong vài micro giây, nửa kia phải chờ 16 đến 32 ms cho mỗi lượt chạy. Các công cụ **eBPF** gắn những chương trình nhỏ, đã được kernel kiểm chứng, vào các sự kiện bên trong kernel và đếm ngay tại đó, nên chỉ histogram đã xong mới được chép ra user space, với cái giá nhỏ hơn `strace` rất nhiều. Bộ bcc và bpftrace có hàng chục công cụ. Hãy học trước `runqlat` (chờ CPU), `biolatency` (block I/O; thêm `-Q` để tính cả thời gian xếp hàng trong kernel), `execsnoop` (những tiến trình ngắn mà `top` không bao giờ thấy) và `cachestat` (số lần có sẵn và không có sẵn trong page cache).',
    },
    { type: 'heading', text: 'Đĩa: %util không phải phần trăm của mức tối đa' },
    {
      type: 'p',
      text: '`%util` trong `iostat` là tỉ lệ thời gian có **ít nhất một** yêu cầu đang được xử lý. Với một ổ đĩa quay, vốn phục vụ lần lượt từng yêu cầu, 100% nghĩa là đầy tải. Ổ NVMe, dàn RAID và volume qua mạng thì phục vụ nhiều yêu cầu cùng lúc. Một chương trình đọc đồng bộ trong vòng lặp sẽ đẩy ổ NVMe lên 100% trong khi mới dùng vài phần trăm khả năng của ổ. Hãy xem `r_await` và `w_await`, tức thời gian cho mỗi yêu cầu, kể cả lúc xếp hàng: nếu chúng vẫn gần với giá trị khi thiết bị rảnh thì chưa bão hoà, bất kể `%util` nói gì. `aqu-sz` là số yêu cầu trung bình đang được xử lý hoặc chờ. Hãy so `r/s`, `w/s` và thông lượng với giới hạn ghi trong tài liệu của volume. Volume trên cloud có cả giới hạn về số thao tác lẫn số byte, và instance thường còn có giới hạn riêng.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'iowait là thời gian rảnh',
      text: '`%iowait` là thời gian một CPU không có gì để làm **và** có một task từng chạy trên đó đang chờ I/O. Cho CPU đó một việc để tính toán thì iowait biến mất, dù đĩa vẫn chậm như cũ. Vì vậy iowait thấp không chứng minh được gì. iowait cao thì có nghĩa: vấn đề của bạn không nằm ở CPU. Khi cần một con số đáng tin, hãy dùng pressure của `io`.',
    },
    { type: 'heading', text: 'Khi đĩa bận vì thiếu bộ nhớ' },
    {
      type: 'p',
      text: 'Đây là lần chẩn đoán sai đắt giá nhất. Nếu phần dữ liệu mà service dùng liên tục (**working set**) không nằm vừa trong bộ nhớ, kernel đẩy các trang ra rồi ngay sau đó lại phải đọc vào. Đó là một **refault**. Mọi thứ bạn thấy đầu tiên đều chỉ vào đĩa: load cao, trạng thái D, `await` tăng vọt. Đĩa nhanh hơn thậm chí còn giúp được đôi chút. Nguyên nhân lại lộ ra ở chỗ khác: pressure cao ở **cả** `memory` lẫn `io`, `workingset_refault_file` tăng nhanh trong `/proc/vmstat` hoặc trong `memory.stat` của nhóm, hoặc `si` và `so` trong `vmstat` nếu có dùng swap. Nơi thiếu bộ nhớ thường không phải là cả máy: một unit với `MemoryMax=3G` vẫn quay cuồng đọc đi đọc lại (thrashing) trên máy còn trống 20 GiB. **Major fault** cũng là chuyện đó, nhưng với file được ánh xạ vào bộ nhớ, kể cả mã chương trình: thread dừng lại cho tới khi trang được đọc từ đĩa.',
    },
    { type: 'heading', text: 'Khi thật sự là CPU: perf' },
    {
      type: 'code',
      title: 'Đoạn mã nào đang dùng thời gian?',
      code: [
        '$ sudo perf top                                      # trực tiếp, toàn máy',
        '$ sudo perf record -F 99 -a -g -- sleep 30           # 99 mẫu mỗi giây trên mỗi CPU, kèm call stack',
        '$ sudo perf report --stdio --no-children | head      # các mẫu rơi vào đâu',
        '    41.87%  orders-app  libz.so.1.3       [.] deflate_slow',
        '    12.03%  orders-app  [kernel.kallsyms] [k] rep_movs_alternative',
        '     6.55%  orders-app  orders-app        [.] json_escape',
      ].join('\n'),
    },
    {
      type: 'p',
      text: '`perf` ngắt mỗi CPU theo nhịp đều và ghi lại thứ đang chạy ở đó. Sau 30 giây ở 99 Hz, bạn có tối đa 2.970 mẫu cho mỗi CPU, và một hàm xuất hiện trong 40% số mẫu thì dùng khoảng 40% thời gian CPU. Con số lẻ 99 để tránh trùng nhịp với các timer chạy 100 lần mỗi giây. `[.]` là user space, `[k]` là kernel. Có hai cái bẫy: call stack bị đứt đoạn nếu chương trình được biên dịch không có frame pointer (`--call-graph dwarf` giúp được, với cái giá cao hơn), và mã thông dịch hay biên dịch JIT chỉ hiện thành địa chỉ trần nếu runtime không cung cấp bảng ký hiệu. Ngoài ra `perf` chỉ thấy các thread đang ở **trên** CPU. Chương trình đang chờ thì vô hình với nó, nên hãy hỏi các file pressure trước. Cách profile chính chương trình là chủ đề của Phòng lab Hiệu năng ở Thành phố Backend.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '`dmesg -T | tail`: OOM kill, lỗi đĩa, card mạng cứ reset liên tục. Mất mười giây, và đôi khi việc tìm kiếm kết thúc ngay ở đây.',
        '`uptime` và `cat /proc/pressure/*`: có gì đang chờ không, chờ cái gì, và tình hình đang tốt lên hay xấu đi?',
        '`vmstat 5` và `mpstat -P ALL 5`: `r` hay `b`? Có một CPU ở 100% trong khi các CPU khác ngủ không? Có steal không? Bỏ qua dòng đầu tiên của `vmstat`: đó là trung bình từ lúc khởi động máy.',
        '`iostat -dx 5` và `free -m`: thiết bị nào, mỗi yêu cầu mất bao lâu, còn bao nhiêu bộ nhớ khả dụng?',
        'cgroup của service đang chậm: `cpu.stat`, `memory.events`, và các file pressure của riêng nó.',
        'Đến lúc này mới dùng các công cụ tốn kém, nhắm vào đúng một tài nguyên: `runqlat`, `biolatency`, `perf`.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Đổi một thứ, rồi đo lại',
      text: 'Lúc nào cũng có nút thắt kế tiếp. Gỡ một nút thì hàng đợi chuyển sang tài nguyên tiếp theo, có thể trước đó chưa hề lộ ra. Hãy ghi lại thông lượng và độ trễ trước khi đổi, đổi đúng một thứ, rồi so sánh dưới cùng mức tải. Load average giảm không phải là thành công nếu số câu trả lời không tăng.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đã đơn giản hoá những gì',
      text: 'Các kịch bản, lab và thử thách tính ở trạng thái ổn định: tài nguyên khan hiếm nhất quyết định thông lượng, và ai chưa được phục vụ thì đứng chờ trước nó. Hệ thống thật chậm dần khi tới gần giới hạn, yêu cầu đến theo từng đợt, và các lần đọc không trải đều trên working set. PSI được tính theo công thức trong mã nguồn kernel, áp dụng cho số task trung bình. `mpstat` in nhiều cột hơn ở đây. Định dạng output theo sysstat 12 và kernel 6.x.',
    },
  ],
  check: [
    {
      question: 'Một máy chủ database báo load 30 trên 8 CPU. `vmstat 5` cho thấy `r` là 1 và `b` là 29, còn `id` cộng `wa` là 90. Bạn xem gì tiếp theo?',
      options: [
        'Giá trị nice của các tiến trình.',
        '`perf top`, để tìm hàm đang dùng CPU.',
        'Đĩa và các file pressure: các task bị chặn vì I/O, không phải chờ CPU.',
        'Không cần xem gì. Load dưới bốn lần số CPU là bình thường.',
      ],
      answer: 2,
      explanation: '`b` đếm các task bị chặn vì I/O, và chúng được tính vào load. CPU gần như rảnh, nên profile CPU sẽ hầu như không cho thấy gì. Sau đĩa, hãy xem pressure của memory: refault trông y hệt như thế này.',
    },
    {
      question: '`iostat -dx` cho thấy `%util 100`, `r/s 9000` và `r_await 0.11` với một ổ NVMe có độ trễ lúc rảnh khoảng 0,1 ms. Kết luận là gì?',
      options: [
        'Ổ đĩa lúc nào cũng có ít nhất một yêu cầu, và nó chưa bão hoà.',
        'Ổ đĩa đã chạm giới hạn và phải thay.',
        'Kernel gửi từng yêu cầu một vì hàng đợi đã đầy.',
        'iostat bị hỏng: 100% với độ trễ thấp như vậy là không thể.',
      ],
      answer: 0,
      explanation: '%util chỉ nói rằng lúc nào cũng có yêu cầu đang được xử lý. Các yêu cầu được trả lời nhanh như trên ổ đang rảnh, nên không yêu cầu nào phải xếp hàng. Bão hoà sẽ lộ ra khi await tăng còn r/s đứng yên.',
    },
    {
      question: 'Một service thỉnh thoảng có yêu cầu rất chậm. Máy rảnh 70%, `%steal` bằng 0 và `/proc/pressure/io` yên ắng. File nào có khả năng chứa lời giải thích nhất?',
      options: [
        '`/proc/loadavg`, vì nó gồm mọi thread đang chờ.',
        '`/proc/meminfo`, vì CPU rảnh nghĩa là thiếu bộ nhớ.',
        '`/sys/block/nvme0n1/stat`.',
        '`cpu.stat` trong cgroup của service: `nr_throttled` đếm số chu kỳ mà quota bị dùng hết.',
      ],
      answer: 3,
      explanation: 'Máy rảnh mà thread vẫn chờ là chuyện có thể xảy ra khi quota giữ các thread lại. Chúng rời khỏi run queue, nên ngay cả load cũng không cho thấy. File `cpu.pressure` của cùng nhóm sẽ xác nhận điều này.',
    },
    {
      question: 'Pressure của `io` và của `memory` đều khoảng 80. `free -m` cho thấy 18 GiB available. Cả nhóm muốn tăng gấp đôi IOPS của volume. Bạn nói gì?',
      options: [
        'Đồng ý: pressure của io chứng minh volume quá chậm.',
        'Trước hết hãy kiểm tra giới hạn bộ nhớ và số refault trong cgroup của service. Nếu nó đẩy ra những trang mà nó lại cần, thì chính các lần đọc đó là tránh được.',
        'Thêm swap, vì pressure của memory cao.',
        'Xoá page cache để có thêm bộ nhớ trống.',
      ],
      answer: 1,
      explanation: 'Pressure về bộ nhớ trong khi máy còn nhiều bộ nhớ khả dụng cho thấy có một giới hạn ở cấp thấp hơn. Thêm IOPS chỉ làm nhanh hơn những lần đọc vốn không cần có. Swap chỉ chứa trang anonymous, còn xoá cache thì càng làm phát sinh thêm lần đọc.',
    },
  ],
};
