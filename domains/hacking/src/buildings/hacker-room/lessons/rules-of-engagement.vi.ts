import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Cùng những lệnh đó, hai câu chuyện khác nhau' },
    {
      type: 'p',
      text: 'Trong căn phòng này bạn sẽ đọc phiên đăng nhập của người khác, bẻ một mật khẩu và trở thành root trên một máy chủ không phải của mình. Ở ngoài đời, mỗi việc đó đều là tội phạm. Thứ biến nó thành công việc là một thoả thuận được ký **trước** gói tin đầu tiên. Dân kiểm thử gọi nó là quy tắc tham chiến (rules of engagement).',
    },
    {
      type: 'table',
      head: ['Thoả thuận ghi rõ', 'Vì sao quan trọng'],
      rows: [
        ['**Ai** cho phép', 'Chỉ chủ sở hữu mới có quyền. Một nhân viên nhắn “cứ làm đi” trong khung chat thường là chưa đủ, và khách thuê máy chủ cũng không thể cho phép thay cho mạng của nhà cung cấp.'],
        ['**Cái gì** được kiểm thử', 'Dải địa chỉ và tên máy. Mọi thứ khác đều cấm, kể cả khi chỉ cách một bước.'],
        ['**Bằng cách nào**, và điều gì bị cấm', 'Tấn công từ chối dịch vụ, sửa dữ liệu và lừa nhân viên thường bị loại trừ, trừ khi được yêu cầu.'],
        ['**Khi nào**, và gọi cho ai', 'Nếu một máy chủ sập lúc ba giờ sáng, phải có người biết đó là do bạn.'],
        ['**Dữ liệu được xử lý ra sao**', 'Bạn sẽ nhìn thấy dữ liệu cá nhân. Chỉ lấy mức ít nhất đủ để chứng minh, giữ ở dạng mã hoá, xong việc thì xoá.'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Không có phép thì không có chuyện “chỉ thử thôi”',
      text: 'Ý tốt không làm cho việc truy cập trở thành hợp pháp, một cánh cửa không khoá cũng vậy. Nếu tình cờ gặp lỗ hổng trong một hệ thống không ai nhờ bạn kiểm thử, hãy dừng lại ở đó. Nhiều tổ chức công bố cách báo lỗi: hãy tìm `/.well-known/security.txt` hoặc chính sách tiếp nhận lỗ hổng. Hãy luyện tập trên máy của chính mình và trong những lab như thế này.',
    },
    { type: 'heading', text: 'Một cuộc kiểm thử diễn ra thế nào' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Phạm vi.** Đọc, hai lần.',
        '**Trinh sát.** Ở đó có gì, và thứ gì trả lời mà đáng lẽ không nên?',
        '**Khai thác.** Chứng minh một lối vào, và dừng lại khi đã chứng minh xong.',
        '**Báo cáo.** Bằng chứng, hậu quả và lời khuyên. Đây mới là thứ khách hàng trả tiền để có.',
        '**Vá và thử lại.** Vẫn đòn tấn công đó được lặp lại, và lần này nó thất bại.',
      ],
    },
    {
      type: 'p',
      text: 'Các nhiệm vụ trong phòng này đi theo đúng thứ tự đó. Bạn tấn công trước, khi đèn trong phòng màu đỏ. Sau đó khách hàng giao cho bạn khoá của quản trị viên, đèn chuyển sang xanh dương, và bạn vá chính thứ đã để bạn vào. Một nhiệm vụ chỉ hoàn thành khi bạn lặp lại đòn tấn công của mình và nó thất bại, trong khi cửa hàng vẫn chạy.',
    },
    { type: 'heading', text: 'Một phát hiện mà người khác xử lý được' },
    {
      type: 'p',
      text: 'Kết quả của cuộc kiểm thử không phải là một cái shell, mà là một văn bản. Một phát hiện tốt thì tái hiện được, nói rõ nó có nghĩa gì với công việc kinh doanh, và nêu cách vá:',
    },
    {
      type: 'code',
      title: 'finding-01.md',
      code: [
        'Tiêu đề    Cả mạng đọc được Redis',
        'Ở đâu      10.10.5.20, cổng 6379',
        'Mức độ     Cao: có thể chiếm phiên đăng nhập của người dùng',
        '',
        'Các bước   1. nmap -p- 10.10.5.20       cổng 6379 đang mở',
        '           2. redis-cli -h 10.10.5.20   không hỏi mật khẩu',
        '           3. GET session:c91e          phiên còn hiệu lực của một kế toán',
        '',
        'Cách vá    bind 127.0.0.1 trong /etc/redis/redis.conf, khởi động lại Redis',
        'Kiểm tra   lặp lại bước 1: cổng đã đóng, và cửa hàng vẫn chạy',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Mức độ nghiêm trọng là tác động nhân với khả năng xảy ra',
      text: 'Một Redis để hở chứa phiên của khách hàng là chuyện khẩn cấp. Vẫn Redis đó nhưng chỉ chứa tỷ giá được cache thì là ghi chú cho tuần sau. Máy quét không biết sự khác nhau này. Bạn thì biết.',
    },
    { type: 'heading', text: 'Căn phòng hoạt động ra sao' },
    {
      type: 'list',
      items: [
        '**Mạng được mô phỏng.** Ba máy sống ngay trong trình duyệt của bạn: máy làm việc, máy shop và máy sao lưu. Các lệnh tính ra câu trả lời từ file, user và dịch vụ trên những máy đó. Không có gì được gửi đi đâu cả.',
        '**Shell từ chối mục tiêu nằm ngoài phạm vi.** Cứ thử: `nmap 8.8.8.8` sẽ giải thích lý do.',
        '**Đây là một phiên làm việc thật, chỉ là nhỏ.** Pipe, chuyển hướng, ký tự đại diện, `sudo`, `ssh` và trình soạn thảo đều dùng được. Nhiều tuỳ chọn của chương trình thật thì không có ở đây.',
        '**Bạn được phép làm hỏng.** Tự khoá mình ở ngoài, dừng cửa hàng, xoá nhầm file: nút “Làm lại từ đầu” sẽ dựng lại cả ba máy.',
        '**Cách vá nào chạy được cũng tính.** Danh sách mục tiêu nhìn vào việc các máy hoạt động ra sao, không nhìn vào lệnh bạn đã gõ.',
      ],
    },
    { type: 'heading', text: 'Bảng tra nhanh cho terminal' },
    {
      type: 'table',
      head: ['Bạn muốn', 'Gõ', 'Nên biết'],
      rows: [
        ['Tìm đường', '`ls -la`, `cd /srv/shop`, `cat file`', 'Tab tự hoàn thành tên, mũi tên lên gọi lại lệnh cũ'],
        ['Tìm kiếm', '`grep -r word /etc`, `find / -name "*.conf"`', '`2>/dev/null` giấu các thông báo lỗi'],
        ['Đếm trong log', '`grep Failed auth.log | sort | uniq -c`', 'Pipe chuyển đầu ra của chương trình này cho chương trình kế tiếp'],
        ['Quan sát một mạng', '`nmap -sV -p- 10.10.5.20`', 'Không có `-p-` thì chỉ các cổng phổ biến được thử'],
        ['Nói chuyện với web server', '`curl -i http://10.10.5.20/`', '`-i` cho xem cả dòng trạng thái và header'],
        ['Sang máy khác', '`ssh ops@10.10.5.20`, quay về bằng `exit`', 'Dấu nhắc luôn cho biết bạn là ai và đang ở đâu'],
        ['Làm việc với quyền root', '`sudo command`, `sudo -l`', '`sudo -l` liệt kê những gì bạn được phép'],
        ['Sửa file', '`sudo nano /etc/redis/redis.conf`', 'File mới chỉ là bản kế hoạch. Dịch vụ phải đọc lại nó:'],
        ['Áp dụng thay đổi', '`sudo systemctl restart redis-server`', 'Kiểm tra bằng `sudo ss -tlnp` xem thật sự thứ gì đang lắng nghe'],
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Kiểm thử xâm nhập (penetration test)', definition: 'Một cuộc tấn công có thoả thuận vào hệ thống, giới hạn về thời gian và phạm vi, kết thúc bằng một bản báo cáo.' },
        { term: 'Bằng chứng khai thác (proof of concept)', definition: 'Minh hoạ nhỏ nhất cho thấy lỗ hổng là thật. Đọc một bản ghi vô hại là đủ; chép cả bảng không phải là bằng chứng tốt hơn.' },
        { term: 'Công bố có phối hợp (coordinated disclosure)', definition: 'Báo cho chủ hệ thống trước và cho họ thời gian vá, rồi người khác mới được biết.' },
        { term: 'Red team, blue team', definition: 'Bên tấn công và bên phòng thủ. Trong căn phòng này bạn đóng cả hai vai, lần lượt từng vai.' },
        { term: 'Thử lại (retest)', definition: 'Lặp lại đòn tấn công ban đầu sau khi vá. Trước lúc đó, bản vá mới chỉ là lời khẳng định.' },
      ],
    },
  ],
  check: [
    {
      question: 'Phạm vi của bạn là 10.10.5.0/24. Trong một file cấu hình, bạn thấy mật khẩu của một cơ sở dữ liệu ở 10.10.9.4. Bạn làm gì?',
      options: [
        'Đăng nhập một lần xem mật khẩu còn dùng được không, rồi báo cáo',
        'Báo cáo rằng mật khẩu đó đọc được, mà không thử nó',
        'Ghi lại địa chỉ và kiểm thử vào cuối đợt, nếu còn thời gian',
        'Bỏ qua, vì máy đó không thuộc cuộc kiểm thử',
      ],
      answer: 1,
      explanation: 'Mật khẩu đọc được là một phát hiện nằm trong phạm vi. Cơ sở dữ liệu thì không, nên đăng nhập vào là truy cập trái phép. Nếu thấy quan trọng, hãy đề nghị khách hàng mở rộng thoả thuận bằng văn bản.',
    },
    {
      question: 'Bạn đọc được một bảng có 40.000 khách hàng. Trong báo cáo nên có gì?',
      options: ['Cả bảng, đã mã hoá', 'Ảnh chụp một trăm dòng đầu', 'Số dòng, và một bản ghi đã che thông tin cá nhân', 'Không gì cả, vì đó là dữ liệu cá nhân'],
      answer: 2,
      explanation: 'Báo cáo phải chứng minh lỗ hổng, không phải phát tán dữ liệu. Một con số và một bản ghi đã che đủ cho thấy tác động, và trong báo cáo không có gì để lộ thêm lần nữa.',
    },
    {
      question: 'Bạn đã sửa bind thành 127.0.0.1 trong redis.conf. Điều gì cho thấy lỗ hổng đã được bịt?',
      options: ['Trong file có đúng dòng đó', 'Đồng nghiệp xem lại thay đổi đã đồng ý', 'redis-server khởi động lại không báo lỗi', 'Từ máy khác, cổng không còn trả lời, và cửa hàng vẫn chạy'],
      answer: 3,
      explanation: 'File là bản kế hoạch, còn khởi động lại không lỗi chỉ cho biết bản kế hoạch đọc được. Lặp lại đòn tấn công từ đúng chỗ kẻ tấn công đứng mới là kiểm tra chính sự việc. Nửa sau cũng quan trọng: bản vá làm hỏng cửa hàng rồi sẽ bị gỡ bỏ.',
    },
    {
      question: 'Đang kiểm thử thì cửa hàng đột nhiên không trả lời nữa. Việc đầu tiên là gì?',
      options: [
        'Dừng lại, gọi cho người liên hệ ghi trong thoả thuận và nói rõ bạn đang làm gì',
        'Quét cho xong lượt hiện tại, để kết quả được đầy đủ',
        'Tự khởi động lại cửa hàng, vì bạn đã tìm được lối vào',
        'Xoá các dòng của mình khỏi log để tránh gây nhầm lẫn',
      ],
      answer: 0,
      explanation: 'Đó chính là lý do thoả thuận ghi tên một người để gọi. Người trực cần biết họ đang gặp sự cố, gặp kẻ tấn công hay gặp bạn. Tự sửa một mình, hoặc đụng vào log, sẽ phá mất thứ họ cần để tìm hiểu.',
    },
  ],
};
