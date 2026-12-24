import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Nửa sau của một vụ xâm nhập' },
    {
      type: 'p',
      text: 'Kẻ xâm nhập hiếm khi vào được ngay bằng root. Chúng vào bằng `www-data` qua một form web, hoặc bằng tài khoản nhân viên nhờ đoán trúng mật khẩu. Việc tiếp theo chúng muốn là **leo thang đặc quyền** (privilege escalation): biến một tài khoản nhỏ thành một tài khoản có nhiều quyền. Trên Linux, việc này ít khi cần tới exploit cao siêu. Chỉ cần nhìn quanh xem quản trị viên từng dựng thứ gì để đỡ mất thời gian.',
    },
    {
      type: 'p',
      text: 'Mọi phát hiện kiểu này đều có chung một hình dạng: **có thứ gì đó chạy với quyền root mà người không phải root lại tác động được vào.** Nhớ câu này thì bạn sẽ tìm ra cả những đường chưa ai liệt kê, và biết một bản vá có thật sự gỡ bỏ được đường đó hay không.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Luyện tập ở đâu',
      text: 'Hãy dùng máy của chính bạn, Phòng Hacker trên đảo này, hoặc một máy chủ mà chủ của nó đã đồng ý bằng văn bản. Trong một đợt kiểm thử thật, hãy dừng ở bằng chứng: chạy `id`, ghi lại giờ, rồi báo cáo. Đừng đọc dữ liệu của người khác chỉ để chứng minh.',
    },
    { type: 'heading', text: 'Năm bậc thang' },
    {
      type: 'stack',
      title: 'Theo thứ tự kẻ xâm nhập thường thử',
      layers: [
        { label: '1. Quy tắc sudo', detail: 'Tài khoản này được chạy gì với quyền root? Một lệnh là biết.', tone: 'primary' },
        { label: '2. Chương trình SUID và capability', detail: 'File nào chạy với nhiều quyền hơn người gọi nó?', tone: 'primary' },
        { label: '3. Tác vụ định kỳ', detail: 'Root tự chạy những gì, và ai sửa được chúng?', tone: 'primary' },
        { label: '4. Nhóm', detail: 'docker, lxd và disk là root dưới một cái tên khác.', tone: 'primary' },
        { label: '5. Bí mật bỏ quên trong file', detail: 'Mật khẩu trong script, bản sao lưu, lịch sử shell và file cấu hình.', tone: 'primary' },
      ],
    },
    {
      type: 'code',
      title: 'Hai phút đầu tiên trên một máy lạ',
      code: [
        'id                                          # mình thuộc những nhóm nào?',
        'sudo -l                                     # mình được chạy gì với quyền root?',
        'find / -perm -4000 -type f 2>/dev/null      # các chương trình SUID',
        'getcap -r / 2>/dev/null                     # các chương trình có capability',
        'cat /etc/crontab /etc/cron.d/*              # root chạy gì, vào lúc nào?',
        'systemctl list-timers                       # tương tự, với systemd',
        'grep -rn "password" /srv /opt 2>/dev/null   # bí mật bị bỏ quên',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Hãy chạy chính những lệnh này trên máy chủ của bạn trước khi có người khác chạy. Mỗi lệnh chỉ mất vài giây, và không lệnh nào cần root.',
    },
    { type: 'heading', text: 'sudo: quy tắc cho phép chương trình, không phải mục đích' },
    {
      type: 'p',
      text: 'Quy tắc `NOPASSWD: /usr/bin/vim /etc/nginx/nginx.conf` được viết ra để ai đó sửa một file. Nhưng vim chạy được `:!sh`, và shell đó thuộc về root. sudo kiểm tra dòng lệnh rồi đứng sang một bên. Sau đó chương trình làm gì thì nó không còn can thiệp nữa. Danh sách công khai **GTFOBins** ghi lại những chương trình thông thường nào có lối thoát như vậy.',
    },
    {
      type: 'table',
      head: ['Loại chương trình', 'Lối thoát', 'Nên cấp gì thay thế'],
      rows: [
        ['Trình soạn thảo: `vim`, `nano`', 'Mở shell, hoặc ghi vào file bất kỳ', '`sudoedit` cho đúng file đó: trình soạn thảo chạy bằng quyền người dùng'],
        ['Pager: `less`, `more`, `man`', '`!sh`', 'Quyền đọc thông qua một nhóm'],
        ['Công cụ có mở pager: `journalctl`, `systemctl status`, `git`', 'Chính cái pager mà chúng mở', 'Ghi `--no-pager` ngay trong quy tắc, hoặc dùng nhóm `systemd-journal`'],
        ['Công cụ chạy được chương trình khác: `find -exec`, `awk`, `tar`, `env`', 'Một tuỳ chọn sinh ra để làm đúng việc đó', 'Một script nhỏ thuộc về root, chỉ làm một việc'],
        ['Công cụ sao chép hoặc ghi: `cp`, `tee`, `chown`', 'Thay `/etc/sudoers` hoặc một file hệ thống', 'Một script với đường dẫn cố định'],
      ],
    },
    {
      type: 'p',
      text: 'Cái bẫy thứ hai là **ký tự đại diện**. sudo nối mọi tham số bằng dấu cách rồi so cả chuỗi một lần, nên `*` khớp luôn cả dấu cách và dấu gạch chéo. `/usr/bin/cat /var/log/app/*` cũng cho phép `cat /var/log/app/x /etc/shadow`. Hãy viết đầy đủ các tham số. Nếu có tham số buộc phải thay đổi, sudo từ 1.9.10 nhận biểu thức chính quy nằm giữa `^` và `$`. Muốn không cho tham số nào, hãy viết `""`.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Môi trường cũng đáng kể',
      text: 'sudo xoá sạch môi trường (`env_reset`) và tự đặt PATH (`secure_path`). Hãy để nguyên cả hai. Chỉ một dòng `env_keep += "LD_PRELOAD"` là đủ biến mọi quy tắc trong file thành shell root, vì trình nạp đưa thư viện của người gọi vào tiến trình trước khi chương trình bắt đầu.',
    },
    { type: 'heading', text: 'SUID, lịch chạy và nhóm' },
    {
      type: 'terms',
      items: [
        { term: 'Chương trình SUID', definition: 'Chạy với danh tính của chủ file, bất kể ai khởi động, trong một môi trường do người gọi điều khiển. Một chương trình tự viết gọi `tar` mà không ghi đường dẫn sẽ chạy bất cứ `tar` nào người gọi đặt lên đầu PATH.' },
        { term: 'Capability', definition: 'Một phần quyền lực của root gắn vào file, chẳng hạn `cap_net_bind_service`. Tốt hơn SUID khi phần đó đủ hẹp. Còn `cap_setuid`, `cap_dac_override` và `cap_sys_admin` thì ngang với root.' },
        { term: 'Tác vụ định kỳ', definition: 'Một dòng cron hoặc timer chạy với quyền root. Câu hỏi là ai ghi được vào script, vào thư mục chứa nó, và vào mọi file mà script đọc hay gọi tới. Script có mode 777 là trường hợp kinh điển; script mà cả nhóm ghi được mới là trường hợp hay gặp.' },
        { term: 'Nhóm ngang với root', definition: 'Thành viên của `docker` hay `lxd` có thể nhờ một daemon chạy root gắn cả ổ đĩa. Thành viên của `disk` đọc được thiết bị thô. sudo không hề dính vào, nên rà soát sudoers sẽ không thấy gì.' },
      ],
    },
    { type: 'heading', text: 'Gỡ từng bậc' },
    {
      type: 'table',
      head: ['Bậc', 'Cách sửa', 'Cách kiểm tra'],
      rows: [
        ['Quy tắc sudo', 'Đúng lệnh, đúng tham số, không trình soạn thảo hay pager', '`sudo -l -U <tài khoản>`, rồi tra từng chương trình trên GTFOBins'],
        ['File SUID', 'Bỏ bit SUID, dùng đường dẫn đầy đủ, đi qua sudo', 'So danh sách của `find` với một máy vừa cài xong'],
        ['Tác vụ định kỳ', 'Script và thư mục thuộc về root, không ai khác ghi được', '`ls -ld` trên từng phần của đường dẫn'],
        ['Nhóm', 'Đưa người ra, kết thúc phiên của họ, cấp đúng thao tác họ cần', '`getent group docker lxd disk`'],
        ['Bí mật', 'Chuyển vào kho secret hoặc file chỉ root đọc được, và đổi mới', 'Quét secret trên `/srv`, `/opt` và các thư mục home'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Đừng làm chết công việc',
      text: 'Mỗi con đường này từng là lời giải cho một vấn đề có thật. Nếu bạn chỉ gỡ nó đi, tuần sau nó sẽ quay lại, thường còn rộng hơn trước. Hãy hỏi tài khoản đó phải làm gì, cấp đúng chừng đó, và ghi lại lý do. Và nhớ cài bản cập nhật: kernel hay sudo có lỗ hổng đã biết thì chẳng cần tới năm bậc này.',
    },
  ],
  check: [
    {
      question: 'Một quy tắc ghi "support ALL=(root) NOPASSWD: /usr/bin/less /var/log/app.log". Tài khoản đó làm được gì?',
      options: [
        'Chỉ đọc được đúng file log đó',
        'Đọc được mọi file trong /var/log',
        'Mở được shell root ngay từ trong less',
        'Không làm được gì nếu thiếu mật khẩu root',
      ],
      answer: 2,
      explanation: 'sudo kiểm tra dòng lệnh, và dòng này khớp. Sau đó less chạy với quyền root, và `!sh` mở một shell mang cùng danh tính. Cho bộ phận hỗ trợ một nhóm được đọc file thì không cần tới root.',
    },
    {
      question: 'Vì sao quy tắc "/usr/bin/cat /var/log/app/*" lại cho đọc được /etc/shadow?',
      options: [
        'Vì * khớp cả dấu cách theo sau là tên file thứ hai',
        'Vì cat bỏ qua quyền truy cập',
        'Vì ai cũng đọc được /var/log',
        'Vì NOPASSWD tắt luôn việc kiểm tra',
      ],
      answer: 0,
      explanation: 'Mọi tham số được nối thành một chuỗi trước khi so khớp, và trong chuỗi đó `*` thay cho bất cứ thứ gì, kể cả dấu cách và dấu gạch chéo. `cat /var/log/app/x /etc/shadow` vừa khít khuôn mẫu.',
    },
    {
      question: 'Một script do root chạy mỗi đêm có mode 755 và thuộc về root. Thư mục chứa nó có mode 775 và thuộc nhóm staff. Như vậy an toàn chưa?',
      options: [
        'Rồi, chỉ mode của script mới quan trọng',
        'Rồi, miễn là staff không đọc được script',
        'Chưa, vì cron bỏ qua mode của file',
        'Chưa, một thành viên của staff có thể đặt file khác vào chỗ đó',
      ],
      answer: 3,
      explanation: 'Thay thế hay đổi tên một file cần quyền ghi trên thư mục, không phải trên file. Script và mọi thư mục phía trên nó chỉ được để root ghi.',
    },
    {
      question: 'Tài khoản nào dưới đây thực chất là root?',
      options: [
        'Thành viên của adm, nhóm đọc được nhiều log',
        'Thành viên của docker, không có quy tắc sudo nào',
        'Tài khoản chỉ được chạy "sudo systemctl restart shop.service" và không gì khác',
        'Tài khoản có shell là /usr/sbin/nologin',
      ],
      answer: 1,
      explanation: 'Docker daemon chạy với quyền root và gắn bất cứ thứ gì được yêu cầu, kể cả toàn bộ ổ đĩa. `adm` cho kẻ xâm nhập thông tin hữu ích nhưng không cho quyền kiểm soát, còn một lệnh restart cố định thì không có lối thoát.',
    },
    {
      question: 'Bạn phát hiện một quy tắc sudo quá rộng mà máy chủ build dùng hằng ngày. Cách sửa nào tốt nhất?',
      options: [
        'Xoá ngay quy tắc rồi chờ người ta phàn nàn',
        'Giữ quy tắc và bắt nhập mật khẩu',
        'Tìm xem thật sự cần những lệnh nào rồi cho phép đúng những lệnh đó, với tham số cố định',
        'Thêm NOEXEC, cách này xử lý được mọi trường hợp',
      ],
      answer: 2,
      explanation: 'Mật khẩu không giúp được gì khi chính tài khoản đã bị chiếm, còn `NOEXEC` không chặn được những chương trình ghi file hay nhờ dịch vụ khác làm thay, như `systemctl enable`. Quy tắc vừa đúng công việc thật, không hơn, mới là thứ tồn tại lâu dài.',
    },
  ],
};
