import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một luật so khớp những gì' },
    {
      type: 'p',
      text: 'Firewall (tường lửa) xem xét từng gói tin và quyết định nó có được đi qua hay không. Nó làm việc đó bằng các **luật** (rule): mỗi luật là một tập điều kiện kèm một **hành động** (action). Điều kiện chính là các trường trong header của gói tin, nên mọi thứ ở những bài trước đều quay lại đây: địa chỉ, giao thức và port.',
    },
    {
      type: 'terms',
      items: [
        {
          term: '5-tuple',
          definition: 'Giao thức (TCP, UDP, ICMP), địa chỉ nguồn, port nguồn, địa chỉ đích và port đích. Địa chỉ thường được viết dưới dạng prefix: `203.0.113.10/32` là một host, `0.0.0.0/0` là bất kỳ ai.',
        },
        {
          term: 'Chiều và interface',
          definition: 'Gói tin đang đi vào hay đi ra, và qua interface nào (`wan0`, `lan0`). Cùng một gói tin có thể hợp lệ ở chiều này nhưng bị cấm ở chiều kia.',
        },
        {
          term: 'Hành động (action)',
          definition: '`ACCEPT` cho gói tin đi qua, `DROP` âm thầm loại bỏ nó, `REJECT` loại bỏ và báo cho bên gửi biết. `LOG` ghi lại gói tin rồi để việc xét luật tiếp tục.',
        },
        { term: 'Chính sách mặc định (default policy)', definition: 'Điều xảy ra với gói tin không khớp luật nào cả.' },
      ],
    },
    { type: 'heading', text: 'Luật khớp đầu tiên thắng' },
    {
      type: 'p',
      text: 'Các luật tạo thành một danh sách có thứ tự. Gói tin được so với luật 1, rồi luật 2, cứ thế tiếp tục; **luật đầu tiên khớp sẽ quyết định** và những luật còn lại không bao giờ được xét tới. Chỉ khi không luật nào khớp thì **chính sách mặc định** mới được áp dụng. (Hãy so với bảng định tuyến, nơi thứ tự không quan trọng và dòng cụ thể nhất thắng.) Nền tảng hợp lý là **mặc định từ chối** (default deny): đặt policy là `DROP` rồi chỉ cho phép đúng những gì cần. Với mặc định cho phép, bạn sẽ phải liệt kê mọi thứ có thể gây hại. Đây là bộ luật chiều vào của web server `198.51.100.80`:',
    },
    {
      type: 'table',
      head: ['#', 'Điều kiện', 'Hành động', 'Mục đích'],
      rows: [
        ['1', 'Trạng thái kết nối `ESTABLISHED,RELATED`', '`ACCEPT`', 'Gói tin của những kết nối đã được cho phép'],
        ['2', 'TCP, port đích `443`', '`ACCEPT`', 'HTTPS từ bất kỳ ai'],
        ['3', 'TCP, port đích `80`', '`ACCEPT`', 'HTTP từ bất kỳ ai (được chuyển hướng sang HTTPS)'],
        ['4', 'TCP, nguồn `203.0.113.10`, port đích `22`', '`ACCEPT`', 'SSH chỉ từ văn phòng'],
        ['policy', 'Mọi thứ còn lại', '`DROP`', 'Mặc định từ chối'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Luật bị che khuất',
      text: 'Một luật bị **che khuất** (shadowed) khi một luật rộng hơn đứng trước đã bắt hết những gói tin ấy. Thử chèn "TCP từ bất kỳ ai: `DROP`" làm luật 2 mới: các luật cho 443, 80 và 22 trên giấy vẫn đúng, nhưng không kết nối mới nào chạm tới chúng nữa. Trường hợp ngược lại cũng phổ biến không kém: một `ACCEPT` mới được thêm **bên dưới** một luật `DROP` bắt tất cả thì không bao giờ khớp. Hãy đặt luật cụ thể trước luật tổng quát, và nhớ rằng thêm luật thôi chưa đủ: vị trí của nó mới là thứ quyết định.',
    },
    { type: 'heading', text: 'DROP và REJECT' },
    {
      type: 'table',
      head: ['Hành động', 'Firewall gửi lại gì', 'Client thấy gì'],
      rows: [
        ['`DROP`', 'Không gì cả', '`SYN` được truyền lại hết lần này đến lần khác, rồi "connection timed out" sau nhiều giây'],
        ['`REJECT`', 'Một TCP `RST` hoặc thông điệp ICMP Destination Unreachable', 'Lỗi tức thì, thường là "connection refused"'],
      ],
    },
    {
      type: 'p',
      text: 'Đây chính là hai triệu chứng trong bài TCP. Bị từ chối ngay nghĩa là có thứ gì đó đã trả lời: một port đóng hoặc một luật `REJECT`. Timeout chậm nghĩa là im lặng: một luật `DROP` hoặc sự cố định tuyến. `DROP` phổ biến trên các interface hướng ra Internet vì nó không tiết lộ gì cho kẻ dò quét; `REJECT` dễ chịu hơn trong mạng nội bộ vì client thất bại nhanh thay vì treo.',
    },
    { type: 'heading', text: 'Stateless và stateful' },
    {
      type: 'p',
      text: 'Bộ lọc **stateless** (không trạng thái) xét từng gói tin một cách riêng lẻ. Điều đó khiến gói trả lời trở nên khó xử: khi laptop nói chuyện với `198.51.100.80:443` từ port `51514`, các gói trả lời quay về **đúng** port 51514, một ephemeral port không ai đoán trước được, nên bộ luật stateless buộc phải mở cả một dải port chiều vào rất rộng. Firewall **stateful** (lọc theo trạng thái) thì giữ một bảng **theo dõi kết nối** (connection tracking). Khi gói đầu tiên của một kết nối (trạng thái `NEW`) được cho phép, một mục ứng với 5-tuple của nó được tạo ra; các gói sau đó ở cả hai chiều khớp với mục này và mang trạng thái `ESTABLISHED`. `RELATED` dành cho những gói có liên quan đến một kết nối đang được theo dõi nhưng không nằm trong nó, ví dụ một thông báo lỗi ICMP về kết nối ấy. Chỉ một luật đặt trên cùng, "cho phép `ESTABLISHED,RELATED`", là đủ để mọi gói trả lời quay vào. Các luật còn lại chỉ mô tả ai được phép **khởi tạo** kết nối.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Ingress và egress',
      text: '**Ingress** là lưu lượng đi vào một mạng hoặc một host; **egress** là lưu lượng đi ra. Router biên của mạng ví dụ cho phép mọi egress từ LAN và không cho ingress mới nào từ Internet: chỉ các gói trả lời mới vào được. Luật egress cũng quan trọng: chúng ngăn một server đã bị chiếm quyền gọi ra ngoài, và một luật egress bị bỏ quên là lý do hay gặp khiến "server không kết nối được tới database". Một kết nối cần được phép egress ở đầu này và được phép ingress ở đầu kia.',
    },
    { type: 'heading', text: 'Gỡ lỗi một kết nối bị chặn' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Đọc triệu chứng.** Bị từ chối ngay, hay timeout sau nhiều giây?',
        '**SYN có rời đi không?** Bắt gói tin trên client bằng `tcpdump`. Các segment `SYN` được truyền lại mà không có hồi âm xác nhận sự im lặng trên đường đi.',
        '**SYN có đến nơi không?** Bắt gói tin trên server. Nếu nó không hề xuất hiện, chỗ chặn nằm đâu đó ở giữa. Nếu nó đến mà không có `SYN-ACK` nào đi ra, hãy xem firewall của chính server: bản capture thấy gói tin đi vào trước khi các luật được áp dụng.',
        '**Luật nào đã khớp?** Mỗi luật đều đếm số gói tin nó khớp. Hãy thử kết nối lại và xem bộ đếm nào nhảy, hoặc thêm một luật `LOG` ngay phía trên luật bị nghi ngờ.',
      ],
    },
    {
      type: 'code',
      title: 'Bộ đếm sau lỗi che khuất: luật 2 đếm, luật 3 đến 5 vẫn bằng 0',
      code: [
        '# iptables -L INPUT -n -v --line-numbers',
        'Chain INPUT (policy DROP 37 packets, 2146 bytes)',
        'num  pkts bytes target  prot opt in  out  source         destination',
        '1   48210   39M ACCEPT  all  --  *   *    0.0.0.0/0      0.0.0.0/0    ctstate RELATED,ESTABLISHED',
        '2     964 57840 DROP    tcp  --  *   *    0.0.0.0/0      0.0.0.0/0',
        '3       0     0 ACCEPT  tcp  --  *   *    0.0.0.0/0      0.0.0.0/0    tcp dpt:443',
        '4       0     0 ACCEPT  tcp  --  *   *    0.0.0.0/0      0.0.0.0/0    tcp dpt:80',
        '5       0     0 ACCEPT  tcp  --  *   *    203.0.113.10   0.0.0.0/0    tcp dpt:22',
      ].join('\n'),
    },
  ],
  check: [
    {
      question: 'Một bộ luật như sau: (1) ACCEPT các kết nối established, (2) DROP mọi gói TCP, (3) ACCEPT TCP tới port 443, chính sách mặc định DROP. Một client mới kết nối tới port 443. Điều gì xảy ra?',
      options: [
        'Luật 3 chấp nhận, vì nó là luật cụ thể nhất',
        'Luật 2 drop gói tin: luật khớp đầu tiên quyết định, nên luật 3 không bao giờ được xét và client bị timeout',
        'Chính sách mặc định drop gói tin sau khi mọi luật đã được xét',
        'Client lập tức nhận "connection refused"',
      ],
      answer: 1,
      explanation: 'Kết nối mới chưa phải ESTABLISHED nên luật 1 không khớp. Luật 2 khớp với mọi gói TCP và kết thúc việc xét luật. Luật 3 bị che khuất. Vì hành động là DROP, không có gì được gửi lại và client chỉ thấy timeout.',
    },
    {
      question: 'Một client treo rất lâu rồi báo "connection timed out", dù dịch vụ đang lắng nghe và trả lời bình thường khi thử ngay trên server. Cách giải thích nào phù hợp?',
      options: [
        'Một luật REJECT trên server',
        'Port đang đóng trên server',
        'Dịch vụ đang lắng nghe sai port',
        'Một luật hoặc policy DROP ở đâu đó trên đường đi đã âm thầm loại bỏ gói SYN',
      ],
      answer: 3,
      explanation: 'REJECT và port đóng đều gửi lại một câu trả lời (ICMP unreachable hoặc RST), khiến client thất bại ngay. Chỉ có sự im lặng mới làm client truyền lại SYN cho đến khi bỏ cuộc, và im lặng chính là thứ DROP tạo ra. Thiếu route cũng cho triệu chứng y hệt.',
    },
    {
      question: 'Router biên drop mọi kết nối mới chiều vào từ Internet nhưng cho phép ESTABLISHED,RELATED. Vì sao các gói trả lời từ 198.51.100.80 vẫn tới được laptop?',
      options: [
        'Gói SYN đi ra đã tạo một mục trong bảng theo dõi kết nối, và các gói trả lời khớp với mục đó ở trạng thái ESTABLISHED',
        'Port 443 luôn mở trên mọi firewall',
        'Gói trả lời dùng một giao thức khác không bị lọc',
        'Địa chỉ của server nằm trong một danh sách cho phép có sẵn',
      ],
      answer: 0,
      explanation: 'Firewall stateful ghi nhớ những kết nối nó đã cho phép. Các gói trả lời thuộc về một kết nối do laptop khởi tạo, nên chúng khớp với mục đang được theo dõi, và không cần mở port chiều vào nào cả.',
    },
    {
      question: 'Bạn thêm một luật ACCEPT cho port 8443 mà kết nối vẫn bị timeout. Bước tiếp theo nào cho bạn nhiều thông tin nhất?',
      options: [
        'Thêm chính luật đó thêm một lần nữa',
        'Khởi động lại server',
        'Đọc bộ đếm của các luật hoặc log trong lúc thử lại, để biết gói SYN thực sự khớp luật nào, hoặc nó có đến nơi hay không',
        'Đổi chính sách mặc định sang ACCEPT rồi để nguyên như vậy',
      ],
      answer: 2,
      explanation: 'Timeout nghĩa là gói SYN vẫn đang bị drop ở đâu đó. Bộ đếm và log cho biết nó có tới firewall không và luật nào khớp với nó: thường là một luật đứng trước đang che khuất luật mới. Thêm luật mà không biết điều đó thì chỉ là đoán mò.',
    },
  ],
};
