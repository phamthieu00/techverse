import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Server của bạn, do người khác lái' },
    {
      type: 'p',
      text: 'Bài học đầu tiên trong toà nhà này đã nhắc tới SSRF (server-side request forgery, giả mạo request từ phía server) và cho xem một dialer từ chối các địa chỉ bên trong. Bài này giải thích vì sao dialer đó có hình dạng như vậy, cần đặt gì quanh nó, và làm sao tìm ra lỗ hổng kiểu này **trước khi** có mã. Tính năng lúc nào cũng trông vô hại: xem trước link, webhook, "nhập ảnh từ URL", một bộ tạo PDF tải ảnh về. Người dùng đưa URL, server của bạn đi tải. Request đó mang theo thứ mà không người dùng nào có: **vị trí của server**. Trong mạng nội bộ, vị trí thường là thứ giấy tờ duy nhất mà người ta hỏi.',
    },
    {
      type: 'table',
      head: ['Thứ trả lời từ bên trong', 'Vì sao nó tin server', 'Kẻ tấn công được gì'],
      rows: [
        ['Dịch vụ metadata, `169.254.169.254`', 'Nó chỉ trả lời cho chính cái máy đó', 'Thông tin xác thực tạm thời của instance role'],
        ['Trang quản trị, build agent, dashboard', '"Chỉ vào được từ bên trong"', 'Cấu hình, đôi khi cả hành động'],
        ['Dịch vụ trên `127.0.0.1`', 'Cổng debug và sidecar hiếm khi đòi đăng nhập', 'Trạng thái nội bộ, các endpoint điều khiển'],
        ['Thông báo lỗi và thời gian phản hồi', 'Không ai nghĩ chúng cũng là đầu ra', 'Tấm bản đồ cho biết host và cổng nào tồn tại, dù không có nội dung nào trả về'],
      ],
    },
    { type: 'heading', text: 'Dịch vụ metadata và IMDSv2' },
    {
      type: 'code',
      title: 'Phiên bản 1 cần một GET. Phiên bản 2 cần cả một cuộc trao đổi',
      code: [
        '# IMDSv1: một GET, và phần lớn lỗ hổng SSRF gửi được GET',
        'curl http://169.254.169.254/latest/meta-data/iam/security-credentials/',
        '',
        '# IMDSv2: trước tiên là PUT kèm header, rồi token trong mọi request',
        'TOKEN=$(curl -X PUT http://169.254.169.254/latest/api/token \\',
        '    -H "X-aws-ec2-metadata-token-ttl-seconds: 21600")',
        'curl -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/iam/security-credentials/',
        '',
        '# từ chối phiên bản 1',
        'aws ec2 modify-instance-metadata-options --instance-id i-0123456789abcdef0 --http-tokens required --http-endpoint enabled',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'IMDSv2 dựa vào những việc một request giả mạo thường **không** làm được: chọn method, đặt header, rồi dùng câu trả lời trong request thứ hai. Nó còn từ chối `PUT` có mang `X-Forwarded-For`, nhờ đó chặn được nhiều open proxy, và gói tin chứa token chỉ được đi một số chặng mạng giới hạn. Với giới hạn 1, container sau mạng bridge nằm xa quá một chặng, nên SDK trong đó không lấy được thông tin xác thực. Nhưng nhiều instance khởi động với giá trị 2, ví dụ từ AMI có `ImdsSupport: v2.0`, và khi đó container nào cũng với tới được role. Hãy kiểm tra giá trị này, đặt về 1, và cấp danh tính riêng cho container. Một điều nữa làm nhiều người bất ngờ: **security group không lọc lưu lượng tới dịch vụ metadata**, nên luật egress không giúp gì ở đây.',
    },
    { type: 'heading', text: 'Vì sao danh sách cấm luôn thua' },
    {
      type: 'table',
      head: ['Danh sách cấm', 'Thứ vẫn tới nơi', 'Điều danh sách không biết'],
      rows: [
        ['Chuỗi `169.254.169.254`', '`2852039166`, `0xa9fea9fe`, `[::ffff:169.254.169.254]`', 'Địa chỉ là một con số, và nó có nhiều cách viết'],
        ['Host phân giải ra IPv4 private', 'Một tên có địa chỉ nội bộ trong bản ghi AAAA', 'Client hỏi cả IPv6, và thường ưu tiên nó'],
        ['Mọi địa chỉ bên trong, kiểm tra trước request', 'Một host công khai trả về `302` tới địa chỉ bên trong', 'Client đi theo redirect mà không hỏi lại bạn'],
        ['Như trên, và đã tắt redirect', 'Một tên có TTL bằng 0 trả lời khác đi ở lần thứ hai (**DNS rebinding**)', 'Lần phân giải của bạn và của client là hai lần khác nhau'],
      ],
    },
    {
      type: 'p',
      text: 'Các dòng trên có chung một nguyên nhân: bước kiểm tra nhìn vào **thứ khác** với thứ được dùng. Văn bản thay vì con số, một loại bản ghi thay vì cả hai, chặng đầu tiên thay vì mọi chặng, câu trả lời cũ thay vì câu hiện tại. Thêm mục vào danh sách thì không bao giờ xong. Dời bước kiểm tra thì xong: đặt nó ở nơi mọi con đường này gặp nhau, tức là khoảnh khắc mở socket tới một địa chỉ cụ thể.',
    },
    { type: 'heading', text: 'Kiểm tra đúng địa chỉ mà bạn kết nối tới' },
    {
      type: 'code',
      title: 'Node.js: một agent từ chối địa chỉ nội bộ (đã thử với Node 24)',
      code: [
        "import https from 'node:https'; import net from 'node:net'; import tls from 'node:tls';",
        '',
        'const inside = new net.BlockList();',
        "for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],",
        "  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]]) inside.addSubnet(ip, bits, 'ipv4');",
        "for (const [ip, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10]]) inside.addSubnet(ip, bits, 'ipv6');",
        '',
        'const agent = new https.Agent();',
        '// socket do ta tự mở, kèm danh sách; TLS chạy bên trên nó',
        'agent.createConnection = (o) =>',
        '  tls.connect({ ...o, socket: net.connect({ host: o.host, port: o.port, blockList: inside }) });',
        '',
        'https.get(url, { agent, timeout: 5000 }, onPhoto).on(\'error\', onRefused);   // ERR_IP_BLOCKED',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Hãy thử chính đòn tấn công, đừng tin vào tuỳ chọn',
      text: 'Khi chuẩn bị bài này, truyền thẳng `blockList` vào `https.get` không có tác dụng gì trên Node 24: tuỳ chọn bị bỏ qua mà không có cảnh báo, chỉ `http.get` thường mới tuân theo. Dù bạn dùng thư viện nào, hãy viết một test xin `127.0.0.1`, xin một redirect tới đó và xin một tên phân giải ra đó, qua **cả hai** scheme, và mong đợi bị từ chối. Ngoài ra chỉ chấp nhận scheme `http:` và `https:`, giới hạn dung lượng và thời gian, và giữ nguyên hostname cho `Host` và TLS để chứng chỉ vẫn được kiểm tra.',
    },
    {
      type: 'p',
      text: 'Nếu biết trước các đích đến, hãy đảo ngược câu hỏi. Một **allow-list** các đối tác, so khớp nguyên hostname sau khi phân tích URL (đừng bao giờ dùng `startsWith` hay `includes`), vừa ngắn, vừa rõ, vừa mạnh hơn mọi cách mô tả những gì bị cấm. Tốt hơn nữa là đừng nhận URL ở chỗ chỉ cần một lựa chọn: `{"partner": "acme", "photo": 42}` không chừa lại gì để giả mạo. Vẫn giữ bước kiểm tra địa chỉ, vì một tên trong danh sách rồi có ngày phân giải ra thứ gì đó bên trong.',
    },
    { type: 'heading', text: 'Hãy giả định rằng bước kiểm tra bị thiếu' },
    {
      type: 'stack',
      title: 'Ba lớp không cần biết đến nhau',
      layers: [
        { label: 'Mã nguồn', detail: 'Luật đặt tại socket. Che cho dịch vụ tải mà bạn biết', tone: 'primary' },
        { label: 'Mạng', detail: 'Egress chỉ cho phép database và internet, hoặc chỉ một forward proxy áp dụng cùng luật đó. Che cho dịch vụ tải mà năm sau ai đó viết', tone: 'accent' },
        { label: 'Đích', detail: 'Bắt buộc IMDSv2, trang nội bộ có đăng nhập, instance role ít quyền. Che cho ngày hai lớp trên thất bại', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'Cách bố trí chắc chắn nhất là giao việc này cho một dịch vụ riêng: một trình tải nhỏ trong subnet tách biệt, không có database, không có role hữu ích, với proxy là lối ra duy nhất. Nó trả về ảnh đã được giải mã rồi mã hoá lại thay vì các byte thô, để một trang nội bộ không thể cải trang thành tấm ảnh mà đi ra. Khi đó dù kẻ tấn công thành công trọn vẹn, thứ hắn chiếm được cũng chỉ là một cái máy chẳng có gì.',
    },
    { type: 'heading', text: 'STRIDE: tìm ra nó ngay trên giấy' },
    {
      type: 'p',
      text: 'Không máy quét nào nói rằng "tính năng này cho người dùng chọn nơi bạn kết nối tới". Một cuộc trò chuyện thì có. Mô hình hoá mối đe doạ (threat modelling) đi theo bốn câu hỏi: ta đang làm gì, điều gì có thể sai, ta sẽ làm gì với nó, và ta đã làm đủ tốt chưa? Với câu thứ nhất, hãy vẽ một **sơ đồ luồng dữ liệu** (data-flow diagram): thực thể bên ngoài, tiến trình, kho dữ liệu, và mũi tên cho các luồng. Kẻ một đường ở bất cứ đâu dữ liệu đi qua giữa hai vùng có mức tin cậy khác nhau. Ghi lên mỗi mũi tên ai là người chọn đầu bên kia. Với câu thứ hai, xét từng phần tử và dùng các chữ cái của **STRIDE** làm gợi ý.',
    },
    {
      type: 'table',
      head: ['Phần tử của importer ảnh', 'Chữ cái áp dụng', 'Đội đã ghi lại gì'],
      rows: [
        ['Người bán (thực thể bên ngoài)', 'S, R', 'Họ có hành động thay gian hàng khác được không? Ta có ghi log ai gửi URL nào không?'],
        ['Người bán → importer (luồng)', 'T, I, D', 'Mã tin đăng lấy từ phiên, không lấy từ form. 60 lần nhập mỗi giờ'],
        ['Importer (tiến trình)', 'S, T, R, I, D, E', 'Bộ giải mã ảnh đọc các byte thù địch: chạy nó với ít quyền, cập nhật nó'],
        ['Importer → **host do người bán chọn** (luồng)', 'T, I, D', '**Mũi tên có chỉ vào trong được không?** SSRF. Và chỉ ra ngoài vào một nạn nhân? Đặt giới hạn'],
        ['orders-db (kho dữ liệu)', 'T, R, I, D', 'Importer cần INSERT trên một bảng, không cần role quản trị'],
      ],
    },
    {
      type: 'p',
      text: 'Dòng thứ tư chính là phát hiện, và không ai cần biết từ SSRF mới tìm ra nó. Giờ hãy quyết định cho từng mối đe doạ: **bỏ** tính năng, **giảm** rủi ro, **chuyển** nó đi (dùng một dịch vụ ảnh có sẵn), hoặc **chấp nhận** nó, kèm tên người và ngày. Xếp hạng sơ bộ theo khả năng xảy ra và mức độ nặng; ba mức là đủ. Mỗi biện pháp giảm rủi ro thành một ticket và một test. Giữ buổi họp trong một giờ, cho một tính năng, với chính những người xây nó, và làm lại khi có thêm một mũi tên, chứ không phải mỗi năm một lần.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Các mô phỏng đã đơn giản hoá điều gì',
      text: 'DNS là một bảng với một câu trả lời cho mỗi lần hỏi, client thấy cả hai họ địa chỉ thì chọn IPv6 và không bao giờ quay về IPv4, và chỉ đi theo tối đa năm chặng. Bộ phân tích URL là bộ thật của trình duyệt bạn đang dùng. Các dải trong mô hình là những dải phổ biến; danh mục địa chỉ dành cho mục đích đặc biệt của IANA còn dài hơn, và mạng của bạn có thể thêm vài dải nữa.',
    },
  ],
  check: [
    {
      question: 'Một dịch vụ phân giải host, từ chối địa chỉ private, tắt redirect rồi gọi HTTP client với URL gốc. Còn sót điều gì?',
      options: ['Không gì cả, mọi đường vòng đã biết đều bị đóng', 'Client phân giải lại tên và có thể nhận câu trả lời khác', 'Chỉ còn các cách viết như 0xa9fea9fe', 'Chỉ còn các host có chứng chỉ không hợp lệ'],
      answer: 1,
      explanation: 'Hai lần phân giải có thể cho hai câu trả lời. Cách viết không phải vấn đề ở đây vì bước kiểm tra nhìn vào địa chỉ đã phân giải. Hãy áp luật lên đúng địa chỉ mà socket sắp dùng.',
    },
    {
      question: 'Một EC2 instance có security group với luật chiều ra chỉ cho phép proxy ra internet. IMDSv1 vẫn bật. Một lỗ hổng SSRF có đọc được thông tin xác thực của role không?',
      options: ['Không, lưu lượng ra 169.254.169.254 không có trong luật', 'Không, địa chỉ link-local cần có route', 'Chỉ khi instance có địa chỉ công khai', 'Có, security group không lọc lưu lượng tới dịch vụ metadata'],
      answer: 3,
      explanation: 'AWS liệt kê dịch vụ metadata của instance trong số những đích mà security group không lọc. Hãy bắt buộc IMDSv2 và cho role ít quyền.',
    },
    {
      question: 'Người bán được dẫn link ảnh từ bất kỳ host nào trên internet. Luật nào phù hợp?',
      options: ['Chỉ địa chỉ công khai, kiểm tra lúc mở socket, cộng thêm giới hạn egress', 'Một allow-list các hostname', 'Một danh sách cấm các hostname nội bộ', 'Chỉ nhận URL bắt đầu bằng https://'],
      answer: 0,
      explanation: 'Allow-list mạnh hơn, nhưng ở đây không biết trước các đích. HTTPS không nói gì về việc host nằm ở đâu, và danh sách tên sẽ bỏ sót mọi tên khác của cùng địa chỉ đó.',
    },
    {
      question: 'Trong sơ đồ luồng dữ liệu, mũi tên nào đáng xem trước tiên?',
      options: ['Mũi tên có nhiều lưu lượng nhất', 'Mũi tên giữa hai dịch vụ của cùng một đội', 'Mũi tên vượt ranh giới tin cậy tới nơi do người dùng chọn', 'Mũi tên tới database, vì ở đó có dữ liệu'],
      answer: 2,
      explanation: 'Câu hỏi "ai chọn đầu bên kia?" tách mũi tên này khỏi mọi mũi tên khác. Lượng lưu lượng nói về năng lực xử lý, không nói về sự tin cậy.',
    },
  ],
};
