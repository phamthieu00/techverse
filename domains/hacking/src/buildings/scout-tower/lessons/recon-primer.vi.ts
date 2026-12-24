import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Giấy phép đi trước gói tin đầu tiên' },
    {
      type: 'p',
      text: 'Cuộc xâm nhập nào cũng bắt đầu bằng việc quan sát: có những máy nào, mỗi máy có những cánh cửa nào, sau mỗi cánh cửa là gì. Cuộc kiểm thử xâm nhập nào cũng bắt đầu sớm hơn một bước, bằng một tờ giấy. Trên đó ghi những hệ thống được phép kiểm thử (**phạm vi**, scope), thời gian, những phương pháp được dùng, và người cần gọi khi một máy chủ gục xuống. Kỹ thuật trong bài này giống hệt nhau ở cả hai trường hợp. Khác biệt nằm ở tờ giấy.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Chỉ quét những gì bạn sở hữu hoặc được phép kiểm thử bằng văn bản',
      text: 'Truy cập trái phép vào máy tính là tội phạm ở hầu hết mọi nơi: Computer Fraud and Abuse Act ở Mỹ, Computer Misuse Act ở Anh, Điều 289 Bộ luật Hình sự ở Việt Nam. Ở một số nước, riêng việc quét cổng nằm trong vùng xám, nhưng nó vẫn có thể vi phạm điều khoản của nhà mạng và sẽ bị xem là bước chuẩn bị tấn công. Hãy luyện tập trên máy của chính bạn và trong những phòng lab như ở đây, nơi lần quét không hề rời khỏi trình duyệt.',
    },
    { type: 'heading', text: 'Trinh sát thụ động: những gì vốn đã công khai' },
    {
      type: 'p',
      text: 'Có thể biết được rất nhiều mà chưa gửi gói tin nào tới mục tiêu. Các nguồn này được thiết kế để công khai, nên chủ hệ thống không thể đóng chúng lại. Nhưng chủ hệ thống có thể xem trước kẻ khác.',
    },
    {
      type: 'table',
      head: ['Nguồn', 'Để lộ điều gì', 'Chủ hệ thống làm được gì'],
      rows: [
        ['Log certificate transparency', 'Mọi tên máy từng được cấp chứng chỉ TLS công khai, kể cả `staging` và `vpn-old`', 'Đối chiếu với bảng kiểm kê; dùng chứng chỉ wildcard khi bản thân cái tên đã nhạy cảm'],
        ['DNS và dữ liệu DNS lưu trữ', 'Nhà cung cấp mail và cloud, những địa chỉ từng dùng trước đây', 'Xoá bản ghi của hệ thống đã ngừng, và ngừng hẳn cả hệ thống đó'],
        ['Kho mã nguồn và package registry', 'Tên máy nội bộ, những khoá từng bị commit rồi mới xoá', 'Quét repository để tìm secret và xoay vòng mọi thứ từng được push lên'],
        ['Công cụ tìm kiếm và các dịch vụ quét toàn internet', 'Trang quản trị, cơ sở dữ liệu để mở, banner thu thập từ nhiều tuần trước', 'Thường xuyên tự tra các địa chỉ của mình'],
        ['Tin tuyển dụng và hồ sơ nhân viên', 'Những sản phẩm đang dùng, và ai quản trị chúng', 'Hầu như không gì cả; hãy coi như người ngoài đã biết'],
      ],
    },
    { type: 'heading', text: 'Trinh sát chủ động: một cổng trả lời ra sao' },
    {
      type: 'p',
      text: 'Một kết nối TCP mở đầu bằng ba gói tin: SYN, SYN-ACK, ACK. **SYN scan** (`nmap -sS`) chỉ gửi gói đầu tiên tới từng cổng rồi đọc câu trả lời. Nếu nhận được SYN-ACK, máy quét đáp lại bằng RST thay vì hoàn tất kết nối.',
    },
    {
      type: 'sequence',
      title: 'Ba cổng, ba câu trả lời',
      actors: ['máy quét', 'tường lửa', 'máy chủ'],
      messages: [
        { from: 0, to: 2, label: 'SYN tới 443' },
        { from: 2, to: 0, label: 'SYN-ACK: open', note: 'có tiến trình lắng nghe' },
        { from: 0, to: 2, label: 'SYN tới 3000' },
        { from: 2, to: 0, label: 'RST-ACK: closed', note: 'không gì lắng nghe ở địa chỉ này' },
        { from: 0, to: 1, label: 'SYN tới 6379', note: 'bị bỏ, không trả lời: filtered' },
      ],
    },
    {
      type: 'table',
      head: ['Trạng thái', 'Thứ nhận lại được', 'Ý nghĩa'],
      rows: [
        ['`open`', 'SYN-ACK', 'Có tiến trình nhận kết nối ở địa chỉ và cổng này'],
        ['`closed`', 'RST', 'Gói tin đã tới máy, nhưng không tiến trình nào lắng nghe ở đó'],
        ['`filtered`', 'Không gì cả, kể cả khi thử lại, hoặc một ICMP “administratively prohibited”', 'Có thứ gì đó trên đường đi bỏ gói thăm dò; phía sau có dịch vụ hay không thì vẫn chưa biết'],
      ],
    },
    {
      type: 'p',
      text: 'Tường lửa **reject** sẽ trả lời bằng RST hoặc một lỗi ICMP, dễ chịu hơn cho người dùng của bạn: gọi nhầm cổng là báo lỗi ngay thay vì treo. Tường lửa **drop** thì im lặng, khiến việc quét chậm lại. Cả hai đều không thay thế được việc đóng hẳn dịch vụ.',
    },
    { type: 'heading', text: 'Số phiên bản, và những gì nó không nói' },
    {
      type: 'code',
      title: 'nmap -sV hỏi từng cổng đang mở xem nó là gì',
      code: [
        '$ nmap -sV -p 22,80,443,6379 192.0.2.20',
        'PORT     STATE    SERVICE     VERSION',
        '22/tcp   open     ssh         OpenSSH 9.6p1 Ubuntu 3ubuntu13.5 (Ubuntu Linux; protocol 2.0)',
        '80/tcp   open     http        nginx 1.24.0 (Ubuntu)',
        '443/tcp  open     ssl/http    nginx 1.24.0 (Ubuntu)',
        '6379/tcp open     redis       Redis key-value store 7.0.15',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Tên sản phẩm kèm số phiên bản thì tra được trong cơ sở dữ liệu lỗ hổng, vì vậy máy quét mới thu thập chúng. Hãy đọc kết quả cẩn thận theo cả hai chiều. Các bản phân phối như Ubuntu và Debian **backport** bản vá: gói phần mềm giữ nguyên số phiên bản gốc cũ trong khi lỗ hổng đã được vá, nên máy quét báo động nhầm. Ngược lại, giấu con số bằng `server_tokens off` chỉ xoá gợi ý chứ không xoá lỗ hổng. Kẻ tấn công cứ việc thử thẳng mã khai thác. Vá trước, dọn banner sau.',
    },
    { type: 'heading', text: 'Thu nhỏ bề mặt tấn công' },
    {
      type: 'p',
      text: '**Bề mặt tấn công** (attack surface) là tất cả những gì một người lạ có thể nói chuyện với. Thứ không trả lời thì không khai thác được, nên cách phòng thủ rẻ nhất là có ít thứ như vậy hơn. Hãy xử lý từng máy chủ theo thứ tự này:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Liệt kê những gì đang lắng nghe.** `ss -tlnp` cho thấy mọi socket TCP đang lắng nghe, kèm địa chỉ và tiến trình. Nếu không ai biết một tiến trình dùng để làm gì, đó đã là một phát hiện.',
        '**Gỡ những gì không ai cần.** `systemctl disable --now` mạnh hơn mọi quy tắc về việc ai được tới nó.',
        '**Gắn phần còn lại vào phạm vi hẹp nhất có thể.** Một cache chỉ phục vụ ứng dụng trên cùng máy thì nên ở `127.0.0.1`, không phải `0.0.0.0`.',
        '**Tường lửa mặc định bỏ gói,** rồi mới cho phép từng cổng từ những địa chỉ thật sự cần.',
        '**Tự quét mình từ bên ngoài.** Cấu hình cho thấy điều bạn định làm. Lần quét cho thấy điều đang thật sự diễn ra.',
      ],
    },
    {
      type: 'code',
      title: 'Hai lớp cho một dịch vụ',
      code: [
        '# /etc/redis/redis.conf: hoàn toàn không có mặt trên mạng',
        'bind 127.0.0.1',
        'protected-mode yes',
        '',
        '# ufw: không gì được vào nếu không có quy tắc cho phép',
        'ufw default deny incoming',
        'ufw allow 80,443/tcp',
        'ufw allow from 10.10.5.2 to any port 22 proto tcp',
        'ufw enable',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Vì sao cần cả hai lớp',
      text: 'Tường lửa có lúc bị tắt để bảo trì, và quy tắc có lúc bị chép nhầm sang máy khác. Dịch vụ có lúc được cài lại với cấu hình mặc định. Mỗi lớp che chắn cho ngày lớp kia hỏng, mà đặt cả hai chỉ tốn vài dòng.',
    },
    { type: 'heading', text: 'Không thể đóng cánh cửa mà bạn không biết là có' },
    {
      type: 'p',
      text: 'Nhiều vụ đột nhập không xảy ra trên máy chủ chính được chăm sóc kỹ, mà ở chiếc máy bên cạnh: hệ thống test từ năm ngoái, bản demo cho một khách hàng, máy của người đã nghỉ việc. Một **bảng kiểm kê** trả lời ba câu hỏi cho từng hệ thống: nó dùng để làm gì, ai chăm sóc nó, và khi nào thì bỏ. Vì con người hay quên cập nhật, hãy tự động đối chiếu nó với những nguồn không biết quên: API của nhà cung cấp cloud, vùng DNS, và log chứng chỉ.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Phạm vi (scope)', definition: 'Các hệ thống, thời gian và phương pháp mà một cuộc kiểm thử được phép bao gồm. Những gì nằm ngoài đều bị cấm, dù chỉ cách một câu lệnh.' },
        { term: 'Banner', definition: 'Dòng chữ một dịch vụ tự giới thiệu, chẳng hạn `SSH-2.0-OpenSSH_9.6p1` hay header `Server` của HTTP.' },
        { term: 'Certificate transparency', definition: 'Các log công khai, chỉ ghi thêm, chứa mọi chứng chỉ TLS đã cấp (RFC 9162). Chúng tồn tại để người ta phát hiện chứng chỉ bị cấp sai, và kéo theo đó là danh sách tên máy.' },
        { term: 'Bề mặt tấn công', definition: 'Mọi điểm mà một người không được tin cậy có thể đưa đầu vào vào hệ thống: cổng, trang web, form, API, và cả con người.' },
      ],
    },
  ],
  check: [
    {
      question: 'Kết quả quét báo cổng 6379 là filtered. Bạn biết được điều gì?',
      options: [
        'Redis không được cài trên máy chủ',
        'Redis đang chạy nhưng đòi mật khẩu',
        'Có thứ gì đó bỏ các gói thăm dò; phía sau có dịch vụ nào chạy hay không thì chưa biết',
        'Cổng đã đóng, và chính máy chủ trả lời như vậy',
      ],
      answer: 2,
      explanation: 'Filtered nghĩa là không có câu trả lời dùng được nào quay về. Cổng closed thì trả lời bằng RST. Sự im lặng cho biết có một bộ lọc chắn đường, và không nói gì về thứ phía sau.',
    },
    {
      question: 'Redis chỉ được ứng dụng cửa hàng trên cùng máy chủ sử dụng. Thiết lập đơn giản nào chặt nhất?',
      options: [
        'Gắn nó vào 127.0.0.1, đồng thời không mở cổng của nó trong quy tắc tường lửa',
        'Để nó ở 0.0.0.0 và chuyển sang một cổng lạ',
        'Để nó ở 0.0.0.0 và giấu số phiên bản',
        'Gắn nó vào địa chỉ công khai nhưng chỉ mở trong giờ hành chính',
      ],
      answer: 0,
      explanation: 'Ở loopback, socket hoàn toàn không tồn tại đối với mạng, bất kể tường lửa ra sao. Cổng lạ sẽ bị tìm ra khi quét đủ 65.535 cổng, việc chỉ mất vài phút, còn giấu số phiên bản thì chẳng đóng được gì.',
    },
    {
      question: 'Máy quét cảnh báo OpenSSH 9.6p1 trên một máy Ubuntu đã cập nhật đầy đủ, vì một lỗ hổng mà bản gốc vá ở 9.8. Bước đầu tiên hợp lý là gì?',
      options: [
        'Tự biên dịch bản OpenSSH mới nhất',
        'Đổi banner để máy quét thôi phàn nàn',
        'Ngắt máy chủ khỏi mạng ngay lập tức',
        'Tra thông báo bảo mật của bản phân phối xem bản vá đã được backport vào gói đang cài chưa',
      ],
      answer: 3,
      explanation: 'Bản phân phối vá lỗ hổng mà không đổi số phiên bản gốc, nên chỉ nhìn banner thì chưa chứng minh được gì. Changelog của gói hoặc thông báo bảo mật mới trả lời được. Sửa banner là giấu câu hỏi đi chứ không trả lời nó.',
    },
    {
      question: 'Nguồn nào vẫn để lộ một tên máy bị quên, dù bản ghi DNS của nó đã xoá từ tháng trước?',
      options: [
        'Log tường lửa của web server chính',
        'Log certificate transparency',
        'File robots.txt của trang chính',
        'Quét cổng web server chính',
      ],
      answer: 1,
      explanation: 'Các log này chỉ ghi thêm: tên nào từng được cấp chứng chỉ công khai thì còn mãi trong danh sách. Điều đó có ích cho kẻ tấn công, và cũng có ích y như vậy khi bạn kiểm tra bảng kiểm kê của mình.',
    },
    {
      question: 'Trong một cuộc kiểm thử được phép trên 192.0.2.0/28, bạn thấy một liên kết tới máy chủ của đối tác ở 203.0.113.9, trông có vẻ cấu hình rất tệ. Bạn làm gì?',
      options: [
        'Quét nhanh một lượt, vì khách hàng hẳn sẽ muốn biết',
        'Không đụng vào, và báo cho người liên hệ rằng đối tác có thể đang gặp vấn đề',
        'Chỉ kiểm thử nó vào ban đêm để không làm phiền ai',
        'Gửi cho đối tác một ảnh chụp từ bên trong máy chủ làm bằng chứng',
      ],
      answer: 1,
      explanation: 'Khách hàng chỉ cho phép kiểm thử được hệ thống của chính họ. Máy chủ của đối tác nằm ngoài phạm vi, dù trông nó thế nào. Hãy ghi lại điều bạn thấy mà không chạm vào, rồi để người liên hệ chuyển lời.',
    },
  ],
};
