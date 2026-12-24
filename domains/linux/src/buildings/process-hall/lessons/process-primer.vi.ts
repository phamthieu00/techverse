import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Tiến trình là gì' },
    {
      type: 'p',
      text: '**Tiến trình** (process) là một chương trình đang chạy: nó có không gian địa chỉ ảo riêng, một tập file descriptor đang mở, thông tin định danh, và một mục trong bảng tiến trình của kernel, được nhận diện bằng **PID**. Tiến trình nào cũng có tiến trình cha (**PPID**), nên các tiến trình trên một máy tạo thành một cây có gốc là PID 1. Linux tạo tiến trình mới theo một cách hơi bất ngờ: sao chép một tiến trình có sẵn, rồi thay chương trình bên trong bản sao.',
    },
    {
      type: 'terms',
      items: [
        { term: 'fork()', definition: 'Tạo một tiến trình con là bản sao của tiến trình gọi. Nó trả về hai lần: PID của tiến trình con ở phía cha, và 0 ở phía con.' },
        { term: 'execve()', definition: 'Thay chương trình đang chạy trong tiến trình hiện tại bằng một chương trình mới. PID, tiến trình cha và các file descriptor đang mở được giữ nguyên.' },
        { term: 'wait() / waitpid()', definition: 'Chặn tiến trình cha cho đến khi một tiến trình con đổi trạng thái, rồi trả về exit status của nó. Việc nhận status này gọi là reap (thu dọn).' },
        { term: 'Zombie', definition: 'Tiến trình đã thoát nhưng chưa được thu dọn. Nó không giữ bộ nhớ, chỉ còn một mục trong bảng tiến trình chứa exit status; `ps` hiển thị nó là `Z` hoặc `<defunct>`.' },
        { term: 'Orphan (tiến trình mồ côi)', definition: 'Tiến trình có cha thoát trước nó. Nó được PID 1 (hoặc một subreaper) nhận nuôi và thu dọn khi kết thúc.' },
      ],
    },
    {
      type: 'sequence',
      title: 'Chạy một lệnh từ shell',
      actors: ['Shell (tiến trình cha)', 'Kernel', 'Tiến trình con'],
      messages: [
        { from: 0, to: 1, label: 'fork()', note: 'Một bản sao của shell được tạo ra.' },
        { from: 1, to: 2, label: 'trả về 0', note: 'Tiến trình con khởi đầu vẫn là bash.' },
        { from: 2, to: 1, label: 'execve("/usr/local/bin/server")', note: 'Vẫn PID cũ, chương trình mới.' },
        { from: 0, to: 1, label: 'waitpid()', note: 'Shell đi ngủ.' },
        { from: 2, to: 1, label: 'exit(0)', note: 'Tiến trình con thành zombie.' },
        { from: 1, to: 0, label: 'SIGCHLD, exit status', note: 'waitpid() trả về; zombie được thu dọn.' },
      ],
    },
    { type: 'heading', text: 'Tín hiệu' },
    {
      type: 'p',
      text: '**Tín hiệu** (signal) là một thông báo nhỏ, bất đồng bộ mà kernel chuyển tới một tiến trình. Với phần lớn tín hiệu, tiến trình được chọn điều gì sẽ xảy ra: chạy một **handler**, bỏ qua tín hiệu, hoặc chấp nhận hành động mặc định, thường là kết thúc. Có hai ngoại lệ mà không tiến trình nào bắt, chặn hay bỏ qua được: `SIGKILL` và `SIGSTOP`.',
    },
    {
      type: 'table',
      head: ['Tín hiệu', 'Số (x86, ARM)', 'Hành động mặc định', 'Có bắt được không?'],
      rows: [
        ['SIGTERM', '15', 'Kết thúc', 'Có: lời đề nghị tắt một cách lịch sự'],
        ['SIGINT', '2', 'Kết thúc', 'Có: được gửi khi nhấn Ctrl+C'],
        ['SIGHUP', '1', 'Kết thúc', 'Có: thường được dùng lại để nạp lại cấu hình'],
        ['SIGKILL', '9', 'Kết thúc', 'Không: chính kernel kết thúc tiến trình'],
        ['SIGSTOP', '19', 'Tạm dừng', 'Không: tiến trình chạy tiếp khi nhận SIGCONT'],
        ['SIGCHLD', '17', 'Bỏ qua', 'Có: báo cho tiến trình cha biết một tiến trình con đổi trạng thái'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'SIGKILL là phương án cuối cùng',
      text: 'Tiến trình bị kill bằng `SIGKILL` không có cơ hội dọn dẹp: buffer không được flush, lock và file tạm nằm lại, còn các yêu cầu đang xử lý bị cắt ngang. Hãy gửi `SIGTERM` trước, chờ hết thời gian ân hạn, rồi mới leo thang. Đó chính xác là cách `docker stop`, Kubernetes và systemd làm.',
    },
    {
      type: 'code',
      title: 'Dừng một tiến trình: nhẹ nhàng và cưỡng bức',
      code: [
        '$ ./server --port 8080 &',
        '[1] 4127',
        '$ ps -o pid,ppid,stat,cmd -p 4127',
        '    PID    PPID STAT CMD',
        '   4127    4120 S    ./server --port 8080',
        '',
        '$ kill -TERM 4127; wait 4127; echo $?',
        '0          # handler đã chạy và chương trình gọi exit(0)',
        '',
        '# làm lại, với một bản build bỏ qua SIGTERM:',
        '$ kill -KILL 4127; wait 4127; echo $?',
        '137        # 128 + 9: bị kill bởi tín hiệu 9',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Đọc một exit status',
      text: 'Theo quy ước, `0` là thành công và mọi giá trị khác là thất bại. Các giá trị từ `1` đến `125` là mã lỗi riêng của chương trình, `126` và `127` do shell trả về (không thực thi được, không tìm thấy lệnh), còn `128 + N` nghĩa là tiến trình bị kill bởi tín hiệu N. Vậy `137` là `SIGKILL` (128 + 9) và `143` là một `SIGTERM` không được xử lý (128 + 15).',
    },
  ],
  check: [
    {
      question: 'Sau `fork()`, làm sao tiến trình cha và tiến trình con biết mình là bên nào?',
      options: [
        'Tiến trình con tự động được cấp một chương trình mới.',
        '`fork()` trả về PID của tiến trình con ở phía cha và trả về 0 ở phía con.',
        'Kernel tạm dừng tiến trình cha cho đến khi tiến trình con gọi `execve()`.',
        'Không thể biết: cả hai chạy cùng một đoạn mã mãi mãi.',
      ],
      answer: 1,
      explanation: 'Cả hai tiến trình chạy tiếp từ cùng một dòng mã. Giá trị trả về là khác biệt duy nhất: 0 ở tiến trình con, PID mới ở tiến trình cha.',
    },
    {
      question: '`ps` hiển thị một tiến trình ở trạng thái `Z` (`<defunct>`). Điều đó nghĩa là gì?',
      options: [
        'Nó đang ngủ để chờ I/O.',
        'Nó đã bỏ qua SIGTERM và giờ cần SIGKILL.',
        'Nó đang giữ phần bộ nhớ mà kernel không giải phóng được.',
        'Nó đã thoát, nhưng tiến trình cha chưa nhận exit status bằng `wait()`.',
      ],
      answer: 3,
      explanation: 'Zombie là tiến trình đã chết: nó chỉ giữ lại mục trong bảng tiến trình để tiến trình cha đọc được exit status. Gửi tín hiệu cho nó không có tác dụng gì. Nó biến mất khi tiến trình cha thu dọn, hoặc khi tiến trình cha thoát và PID 1 thu dọn thay.',
    },
    {
      question: 'Một container dừng với exit code 137. Nhiều khả năng điều gì đã xảy ra?',
      options: [
        'Tiến trình bị kill bằng SIGKILL (128 + 9), chẳng hạn vì bỏ qua SIGTERM hoặc hết bộ nhớ.',
        'Chương trình gọi `exit(137)` do lỗi cấu hình.',
        'Không tìm thấy lệnh.',
        'Tiến trình đã xử lý SIGTERM và tắt êm.',
      ],
      answer: 0,
      explanation: '137 là 128 + 9, quy ước cho trường hợp chết vì tín hiệu 9. Nguyên nhân thường gặp là lệnh dừng hết thời gian ân hạn, hoặc OOM killer của kernel ra tay.',
    },
  ],
};
