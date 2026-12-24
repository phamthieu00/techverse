import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Bước nào cũng để lại một dòng ở đâu đó' },
    {
      type: 'p',
      text: 'Không lớp phòng thủ nào đứng vững mãi. Sớm muộn cũng có một mật khẩu bị đoán ra hay một bản vá đến quá muộn, và khi đó câu hỏi quan trọng lại là: **bao lâu thì có người nhận ra?** Kẻ xâm nhập cần thời gian để nhìn quanh, gom dữ liệu rồi mang đi. Mỗi bước như vậy đều ghi lại gì đó vào log. Phát hiện tấn công là nghề đọc những dòng ấy khi vẫn còn thứ để cứu.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Sự kiện (event)', definition: 'Một việc đã xảy ra và được ghi lại: một lần đăng nhập, một kết nối bị từ chối, một lệnh chạy bằng `sudo`.' },
        { term: 'Cảnh báo (alert)', definition: 'Một quy tắc đã quyết định rằng cần có người xem một hay nhiều sự kiện. Cảnh báo nào cũng tốn sự chú ý của ai đó.' },
        { term: 'Báo động giả (false positive)', definition: 'Cảnh báo về một chuyện vô hại. Sai lầm ngược lại, bị tấn công mà không có cảnh báo, gọi là **false negative**.' },
        { term: 'SIEM', definition: 'Security information and event management: nơi tập trung log của mọi máy, để tìm kiếm và chạy các quy tắc trên đó.' },
        { term: 'Cơ chế bám trụ (persistence)', definition: 'Bất cứ thứ gì kẻ xâm nhập để lại nhằm quay vào mà không phải đột nhập lần nữa.' },
        { term: 'Khoanh vùng (containment)', definition: 'Chặn không cho cuộc xâm nhập lan rộng, khi nguyên nhân còn chưa được sửa.' },
      ],
    },
    { type: 'heading', text: 'Log nào cho thấy điều gì' },
    {
      type: 'table',
      head: ['Bước của kẻ tấn công', 'Lộ ra ở đâu', 'Trông như thế nào'],
      rows: [
        ['Quét cổng', 'Log tường lửa', 'Một địa chỉ, nhiều cổng, trong vài giây'],
        ['Dò mật khẩu', '`/var/log/auth.log` hoặc log của dịch vụ đăng nhập', 'Một chuỗi dài thất bại, đôi khi có một lần thành công ở cuối'],
        ['Tấn công ứng dụng web', 'Access log của web server', 'Dấu nháy và `../` trong tham số, một loạt phản hồi 4xx và 500, một client lần lượt đi qua từng id'],
        ['Chiếm quyền root', 'Các dòng `sudo` trong `auth.log`, audit log', 'Một tài khoản chưa từng dùng `sudo` lại mở shell root'],
        ['Chuẩn bị đường quay lại', 'Audit log của trang quản trị', 'Một token, một quy tắc hay một tài khoản được tạo vào giờ bất thường'],
        ['Mang dữ liệu đi', 'Bản ghi luồng (flow) của tường lửa hoặc proxy', 'Một lượt tải lên lớn tới địa chỉ mà trước giờ chưa ai liên lạc'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Ba thói quen làm cho log có ích',
      text: '**Gửi một bản sao sang máy khác** ngay khi từng dòng được ghi, vì kẻ xâm nhập có quyền root xoá được file trên máy. **Giữ đồng hồ các máy khớp nhau** và ghi log theo cùng một múi giờ, nếu không thì thứ tự sự kiện chỉ là phỏng đoán. **Không bao giờ ghi bí mật vào log**: mật khẩu, token hay session cookie nằm trong log là món quà cho người đọc kế tiếp.',
    },
    { type: 'heading', text: 'Quy tắc là một phép đếm có giới hạn' },
    {
      type: 'code',
      title: 'Bốn quyết định trong một quy tắc phát hiện đơn giản',
      code: [
        'đếm         số lần đăng nhập sai   (cái gì)',
        'gom theo    địa chỉ nguồn          (cộng vào số đếm của ai)',
        'trong       10 phút                (cửa sổ)',
        'ít nhất     20                     (ngưỡng)',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Cách gom nhóm quan trọng hơn các con số. Khi **dò mật khẩu** (brute force), kẻ tấn công thử nhiều mật khẩu trên một tài khoản, nên số lần sai của tài khoản đó tăng rất nhanh. Khi **rải mật khẩu** (password spray), chúng thử một mật khẩu phổ biến trên nhiều tài khoản. Mỗi tài khoản chỉ thấy đúng một lần sai, nên quy tắc đếm theo tài khoản không thấy gì cả, dù bạn hạ ngưỡng xuống bao nhiêu. Hãy đếm xem có bao nhiêu **tài khoản khác nhau** đăng nhập sai từ cùng một địa chỉ, và đợt rải mật khẩu sẽ hiện ra ngay. Có điều cả văn phòng sau NAT cũng dùng chung một địa chỉ, nên mọi lần gõ nhầm sáng thứ Hai đều dồn vào cùng một số đếm.',
    },
    { type: 'heading', text: 'Vì sao quy tắc chính xác vẫn báo nhầm' },
    {
      type: 'p',
      text: 'Giả sử một cửa hàng có 10.000 lần đăng nhập mỗi ngày, trong đó hai lần là của kẻ xấu. Một quy tắc nhận ra 99% số lần đăng nhập của kẻ xấu và chỉ nhầm 1% số lần đăng nhập thật. Nghe rất tốt. Giờ hãy đếm số cảnh báo trong một ngày.',
    },
    {
      type: 'table',
      head: ['Đăng nhập trong một ngày', 'Quy tắc reo', 'Quy tắc im lặng'],
      rows: [
        ['2 lần của kẻ xấu', 'khoảng 2', 'khoảng 0'],
        ['9.998 lần thật', 'khoảng 100', 'khoảng 9.898'],
      ],
    },
    {
      type: 'p',
      text: 'Trong khoảng 102 cảnh báo, chỉ có hai là thật. **Precision**, tỷ lệ cảnh báo đúng là tấn công, chỉ khoảng 2%. **Recall**, tỷ lệ đòn tấn công được phát hiện, là 99%. Quy tắc này không tệ; chỉ là tấn công vốn hiếm, và 1% của một con số rất lớn vẫn là một con số lớn. Đó là vấn đề **tỷ lệ nền** (base rate). Một đội mỗi ngày phải mở cả trăm cảnh báo vô hại sẽ sớm thôi không mở nữa, và người ta gọi đó là alert fatigue.',
    },
    {
      type: 'list',
      items: [
        '**Kết hợp nhiều dấu hiệu.** Thất bại nhiều lần là chuyện thường. Thất bại nhiều lần rồi thành công từ cùng một địa chỉ thì hiếm, và đáng để thức dậy.',
        '**Sửa nguồn gây nhiễu.** Một job sao lưu dùng mật khẩu cũ cứ năm phút lại thất bại một lần. Hãy sửa job đó thay vì dạy quy tắc làm ngơ.',
        '**Tách việc khẩn cấp khỏi việc đáng chú ý.** Chỉ gọi người dậy khi có việc phải làm ngay. Mọi thứ còn lại thành ticket để sáng mai xem.',
        '**Viết sẵn việc cần làm.** Một cảnh báo có ích nêu rõ tài khoản, địa chỉ, máy nào, và cần kiểm tra gì trước.',
      ],
    },
    { type: 'heading', text: 'ATT&CK: tấm bản đồ hành vi của kẻ xâm nhập' },
    {
      type: 'p',
      text: 'MITRE ATT&CK là danh mục công khai về những hành vi đã thấy trong các vụ xâm nhập thật. **Tactic** là mục tiêu, chẳng hạn Initial Access, Persistence hay Exfiltration. **Technique** là cách đạt được mục tiêu đó, mỗi cách có một mã số: `T1110` là Brute Force, còn `T1110.003` là Password Spraying. Hãy dùng nó như một tấm bản đồ và đánh dấu những technique mà log và quy tắc của bạn nhận ra được. Những vùng còn trắng cho biết nên làm gì tiếp theo. Đây không phải danh sách phải tích cho đủ, vì không ai phủ kín được mọi thứ.',
    },
    { type: 'heading', text: 'Khi báo động là thật' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Chuẩn bị**, từ rất lâu trước khi có chuyện: gọi cho ai, ai được quyền tắt cửa hàng, bản sao lưu và log nằm ở đâu.',
        '**Phát hiện và phân tích.** Có phải thật không, những máy và tài khoản nào liên quan, chuyện bắt đầu từ lúc nào? Ghi lại từng bước kèm thời gian.',
        '**Khoanh vùng.** Khoá tài khoản, kết thúc các phiên, cô lập máy khỏi mạng. Việc này chặn thiệt hại chứ chưa sửa được gì.',
        '**Loại bỏ và khôi phục.** Gỡ mọi thứ kẻ xâm nhập để lại, bịt lỗ hổng chúng đã đi vào, khôi phục từ bản sao lưu có trước khi bị xâm nhập, rồi theo dõi sát một thời gian.',
        '**Rút kinh nghiệm.** Cùng xem lại chuyện đã xảy ra mà không tìm người để đổ lỗi, và thay đổi một hai điều đáng lẽ đã giúp được.',
      ],
    },
    {
      type: 'p',
      text: 'Thứ tự này theo chu trình ứng phó sự cố trong NIST SP 800-61 Revision 2. Revision 3, ra năm 2025, mô tả cùng những công việc đó theo các chức năng của NIST Cybersecurity Framework 2.0. Trên thực tế bạn sẽ đi hết vòng này hơn một lần: đang dọn dẹp thì phát hiện thêm một máy nữa, và thế là quay lại bước phân tích.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Đừng vội rút điện',
      text: 'Tiến trình đang chạy, kết nối đang mở và nội dung bộ nhớ sẽ biến mất khi tắt máy. Hãy ngắt máy khỏi mạng, để nó chạy tiếp, và thu thập những dữ liệu chóng mất nhất trước: bộ nhớ và các kết nối, rồi mới tới ổ đĩa. RFC 3227 gọi đó là thứ tự theo độ dễ mất (order of volatility). Hãy làm việc trên bản sao, và ghi lại ai đã lấy gì, vào lúc nào.',
    },
    { type: 'heading', text: 'Bị đuổi đi chưa có nghĩa là đã đi hẳn' },
    {
      type: 'p',
      text: 'Đổi mật khẩu bị đánh cắp là đóng một cánh cửa. Kẻ đã ở bên trong một thời gian thường chuẩn bị sẵn những cửa khác, và phần lớn trông như cài đặt bình thường. Vì vậy hãy xác định **khoảng thời gian bị xâm nhập**, từ lần truy cập lạ đầu tiên tới lúc bị cắt, rồi rà lại mọi thứ được tạo ra hay thay đổi trong khoảng đó.',
    },
    {
      type: 'table',
      head: ['Thứ để lại', 'Vì sao mật khẩu mới không giúp được', 'Tìm ở đâu'],
      rows: [
        ['API token hoặc ứng dụng đã kết nối (OAuth)', 'Được chấp nhận mà không cần đăng nhập', 'Danh sách token và ứng dụng đã kết nối, kèm ngày tạo'],
        ['Webhook hoặc quy tắc chuyển tiếp thư', 'Chính hệ thống tự gửi dữ liệu ra ngoài', 'Phần cài đặt tích hợp và quy tắc thư'],
        ['Tài khoản hoặc SSH key được thêm vào', 'Có thông tin đăng nhập riêng', 'Danh sách người dùng, `authorized_keys`'],
        ['Tác vụ định kỳ', 'Chạy ngay trên máy mà không cần ai đăng nhập', 'Bảng cron, systemd timer'],
      ],
    },
  ],
  check: [
    {
      question: 'Trong 10.000 lần đăng nhập mỗi ngày có 2 lần của kẻ xấu. Một quy tắc nhận ra 99% số lần của kẻ xấu và báo nhầm 1% số lần thật. Chuông reo. Khả năng đó là tấn công thật là bao nhiêu?',
      options: ['Khoảng 99%', 'Khoảng 50%', 'Khoảng 2%', 'Không thể ước lượng'],
      answer: 2,
      explanation: 'Khoảng 2 cảnh báo thật nằm cạnh khoảng 100 cảnh báo giả, tức chừng 2 trên 102 là thật. Tấn công càng hiếm thì báo động giả càng lấn át, kể cả khi quy tắc chính xác.',
    },
    {
      question: 'Ai đó thử một mật khẩu phổ biến trên 200 tài khoản từ cùng một địa chỉ, mỗi tài khoản một lần. Quy tắc nào nhận ra?',
      options: [
        'Số lần đăng nhập sai theo tài khoản, ngưỡng 5',
        'Số tài khoản khác nhau đăng nhập sai, theo địa chỉ nguồn',
        'Số lần đăng nhập sai theo tài khoản, với cửa sổ dài hơn',
        'Số lần đăng nhập thành công theo tài khoản',
      ],
      answer: 1,
      explanation: 'Mỗi tài khoản chỉ thấy một lần sai, nên quy tắc nào đếm theo tài khoản cũng không chạm ngưỡng, dù cửa sổ dài bao nhiêu. Gom theo địa chỉ thì 200 tài khoản khác nhau không thể lọt qua mắt.',
    },
    {
      question: 'Kẻ xâm nhập có quyền root xoá các file log trên máy chủ. Điều gì giữ lại được bằng chứng?',
      options: [
        'Từng dòng đã được chép sang máy khác ngay khi ghi',
        'File log chỉ cho root đọc',
        'Log được nén lại mỗi đêm',
        'Mức log được đặt là debug',
      ],
      answer: 0,
      explanation: 'Root sửa hay xoá được mọi thứ trên máy đó, bất kể quyền của file. Chỉ bản sao nằm ngoài tầm với của kẻ xâm nhập mới còn lại.',
    },
    {
      question: 'Một kẻ xâm nhập đang hoạt động trên máy chủ ngay lúc này. Bước đầu tiên nào là hợp lý?',
      options: [
        'Tắt máy rồi cài lại',
        'Xoá các file mà kẻ xâm nhập đã tạo',
        'Đợi tới khi rõ chúng đang tìm gì',
        'Cô lập máy khỏi mạng và để máy chạy tiếp, nhằm lưu lại bộ nhớ và các kết nối',
      ],
      answer: 3,
      explanation: 'Cô lập giúp chặn thiệt hại mà vẫn giữ được những bằng chứng chóng mất. Tắt máy làm mất nội dung bộ nhớ, còn xoá file là xoá dấu vết khi bạn chưa biết chúng vào bằng đường nào.',
    },
    {
      question: 'Một mật khẩu bị đánh cắp đã bị dùng suốt ba ngày và nay đã được đặt lại. Còn phải rà soát những gì?',
      options: [
        'Không gì cả, vì mật khẩu cũ không còn dùng được',
        'Mọi thứ tài khoản đó đã tạo hoặc thay đổi trong ba ngày ấy',
        'Chỉ địa chỉ mà kẻ xâm nhập đã dùng',
        'Chỉ xem mật khẩu mới có đủ dài không',
      ],
      answer: 1,
      explanation: 'Token, webhook, quy tắc chuyển tiếp, khoá và tác vụ định kỳ vẫn chạy sau khi đổi mật khẩu. Khoảng thời gian bị xâm nhập cho biết cần đặt nghi vấn với những thứ nào.',
    },
  ],
};
