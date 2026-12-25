import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một đợt lũ thắng bằng cách làm cạn một cái bể' },
    {
      type: 'p',
      text: 'Bài đầu tiên ở đây đã chia các đợt lũ thành loại băng thông, loại giao thức và loại ứng dụng. Bài này nói về cách sống sót. Câu hỏi hữu ích không phải là "nó lớn cỡ nào?" mà là "**nó làm cạn cái bể nào?**". Mỗi request tiêu một ít của nhiều thứ hữu hạn: bit trên đường truyền, mục trong bảng kết nối, chỗ kết nối của web server, CPU, kết nối database. Trang web sập khi cái bể đầu tiên cạn, mặc cho các biểu đồ khác nói gì. Một đòn 80 Gbit/s và một đòn 3 Mbit/s có thể cho cùng một kết quả, nhưng cần những câu trả lời khác hẳn nhau.',
    },
    {
      type: 'stack',
      title: 'Các bể, từ ngoài vào trong, và ai bảo vệ được chúng',
      layers: [
        { label: 'Đường truyền vào trung tâm dữ liệu', detail: 'Bit mỗi giây. Chỉ bảo vệ được từ phía trên: CDN, dịch vụ scrubbing, nhà cung cấp mạng', tone: 'warn' },
        { label: 'Bảng kết nối', detail: 'Hàng đợi SYN, conntrack, trạng thái của load balancer. SYN cookie, không theo dõi, đặt proxy phía trước', tone: 'accent' },
        { label: 'Chỗ kết nối', detail: 'worker_connections, thread. Thời gian chờ, giới hạn theo địa chỉ, proxy đệm trọn request', tone: 'accent' },
        { label: 'CPU của ứng dụng', detail: 'Số request mỗi giây nhân chi phí mỗi request. Cache, giới hạn tần suất, endpoint rẻ hơn', tone: 'primary' },
        { label: 'Database và các backend khác', detail: 'Cái bể không mở rộng theo chiều ngang được. Trần kết nối, hàng đợi, bỏ bớt tải', tone: 'good' },
      ],
    },
    { type: 'heading', text: 'Lũ băng thông: người khác trả tiền cho từng byte' },
    {
      type: 'p',
      text: 'UDP không có bước bắt tay, nên bên gửi packet có thể nói dối về địa chỉ của mình. Trong đòn **phản xạ** (reflection), các truy vấn giả mạo được gửi tới hàng nghìn server vô can, còn câu trả lời đổ về nạn nhân. Nếu câu trả lời lớn hơn câu hỏi thì đòn tấn công còn được **khuếch đại** (amplification). Các số liệu đã công bố cho hệ số 28 đến 54 với DNS resolver mở, khoảng 557 với lệnh `monlist` cũ của NTP, và 10.000 đến 51.000 với memcached phơi ra internet. Những đợt lũ lớn nhất được công bố trong năm 2025 vượt 20 Tbit/s, phần lớn đến từ thiết bị gia đình bị chiếm quyền, vốn chẳng cần khuếch đại nữa.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Đừng trở thành bên phản xạ',
      text: 'Bạn có thể đang đứng ở phía bên kia của đòn tấn công mà không biết. Hãy kiểm tra từ bên ngoài rằng DNS resolver của bạn chỉ trả lời mạng của chính bạn, rằng NTP, SNMP, SSDP, LDAP và memcached không truy cập được từ internet, và rằng router của bạn bỏ các packet đi ra có địa chỉ nguồn không phải của bạn (BCP 38). Hoá đơn cloud có lưu lượng UDP đi ra bất thường thường là dấu hiệu đầu tiên.',
    },
    {
      type: 'p',
      text: 'Không thiết lập nào trên server cứu được một đường truyền đã đầy, vì khi server thấy packet thì packet đã chiếm đường truyền rồi. Câu trả lời là năng lực đứng phía trước bạn. Một CDN **anycast** công bố cùng một địa chỉ từ hàng trăm nơi, nên đợt lũ bị trải ra, mỗi điểm gánh một phần, và một biên chỉ phục vụ HTTP sẽ bỏ ngay mọi thứ khác. (Anycast định tuyến ra sao được dạy ở Load Balancer Plaza trên đảo Networking.) Dịch vụ **scrubbing** làm việc tương tự cho cả một mạng: khi bị tấn công, nó công bố prefix của bạn qua BGP, lọc, rồi trả lưu lượng sạch về qua một tunnel. Nó có thể luôn bật, hoặc chỉ bật khi cần, và cách sau tốn vài phút vào đúng lúc tệ nhất.',
    },
    { type: 'heading', text: 'Lũ giao thức: những cái bảng của kernel' },
    {
      type: 'sequence',
      title: 'SYN cookie: ghi nhớ mà không cần bộ nhớ',
      actors: ['client', 'kernel', 'ứng dụng'],
      messages: [
        { from: 0, to: 1, label: 'SYN', note: 'hàng đợi đã đầy; không lưu gì cả' },
        { from: 1, to: 0, label: 'SYN-ACK, seq = cookie', note: 'mã băm của địa chỉ, cổng, thời gian và một bí mật' },
        { from: 0, to: 1, label: 'ACK, ack = cookie + 1', note: 'chỉ client thật sự nhận được SYN-ACK mới gửi được' },
        { from: 1, to: 2, label: 'accept()', note: 'từ đây kết nối mới tồn tại' },
      ],
    },
    {
      type: 'code',
      title: 'Có phải SYN flood không? Ba câu hỏi cho một máy Linux',
      code: [
        '$ ss -Htan state syn-recv | wc -l            # số kết nối dở dang lúc này',
        '1021',
        '$ nstat -az | grep -E "TCPReqQFullDoCookies|SyncookiesSent|ListenOverflows"',
        'TcpExtSyncookiesSent            4821930            0.0',
        'TcpExtTCPReqQFullDoCookies      4821931            0.0',
        'TcpExtListenOverflows           0                  0.0',
        '$ sysctl net.netfilter.nf_conntrack_count net.netfilter.nf_conntrack_max',
        'net.netfilter.nf_conntrack_count = 262144    # đầy: đây mới là vấn đề thật',
        'net.netfilter.nf_conntrack_max = 262144',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'SYN cookie bật sẵn trên Linux (`net.ipv4.tcp_syncookies = 1`) và vào cuộc khi hàng đợi của một socket bị tràn. Nó bảo vệ **listener**. Firewall có trạng thái trên cùng máy lại có bảng riêng, và ghi một kết nối cho mỗi SYN trước khi TCP kịp nhìn tới. Với 50.000 packet SYN mỗi giây và 60 giây cho mỗi mục, bảng đó sẽ cần ba triệu chỗ. Khi nó đầy, kernel ghi log `nf_conntrack: table full, dropping packet` và bỏ các kết nối **mới** của khách hàng trong khi kết nối cũ vẫn chạy. Hãy miễn theo dõi cho các cổng web công khai, hoặc nâng giới hạn và để mắt tới bộ nhớ, hoặc để một thứ phía trên hoàn tất bước bắt tay. Load balancer trên cloud và các thiết bị firewall nhỏ cũng có những bảng như vậy; hãy tra giới hạn của chúng trước khi cần tới.',
    },
    { type: 'heading', text: 'Request chậm: đòn nhỏ nhắm vào cái bể nhỏ' },
    {
      type: 'p',
      text: 'Một client gửi một dòng header rồi dừng lại thì kẻ tấn công chẳng tốn gì, còn server mất một chỗ kết nối. Phép tính luôn như nhau: **số chỗ bị giữ = số kết nối đến mỗi giây x số giây giữ**. Theo mặc định của nginx, `client_header_timeout` là 60 giây cho toàn bộ header, nên 200 kết nối như vậy mỗi giây chiếm 12.000 chỗ. Ở mức 10 giây chúng chiếm 2.000. Phần body là một cái bẫy khác: `client_body_timeout` chỉ giới hạn khoảng dừng **giữa hai lần đọc**, nên client gửi một byte mỗi 59 giây sẽ không bao giờ chạm tới nó. Một proxy đọc trọn request rồi mới mở kết nối tới ứng dụng sẽ đóng cánh cửa này; đó chính là việc `proxy_request_buffering on`, mặc định của nginx, làm cho các server phía sau.',
    },
    {
      type: 'code',
      title: 'nginx: khiến việc giữ kết nối trở nên đắt với bên giữ',
      code: [
        'client_header_timeout 10s;',
        'client_body_timeout   10s;          # giữa hai lần đọc, không phải tổng cộng',
        'keepalive_timeout     30s;',
        'reset_timedout_connection on;       # giải phóng socket ngay',
        '',
        'limit_conn_zone $binary_remote_addr zone=perip:10m;',
        'limit_conn perip 50;                # nhớ tới văn phòng và nhà mạng di động',
        '',
        '# HTTP/2: một kết nối, nhiều request. "Rapid Reset" (CVE-2023-44487)',
        '# mở rồi huỷ stream liên tục. Hãy luôn vá server.',
        'http2_max_concurrent_streams 128;',
      ].join('\n'),
    },
    { type: 'heading', text: 'Lũ ứng dụng: thế nào là một client?' },
    {
      type: 'p',
      text: 'Lũ HTTP gồm toàn request hợp lệ nhắm vào trang đắt nhất bạn có, thường là tìm kiếm, đăng nhập hay một bộ lọc mà chưa cache nào từng thấy. Chỉ có đếm mới phân biệt được nó với khách hàng, nên mọi thứ phụ thuộc vào việc bạn đếm theo cái gì. Khoá đếm nào cũng có điểm mù.',
    },
    {
      type: 'table',
      head: ['Khoá đếm', 'Hợp với', 'Điểm mù'],
      rows: [
        ['Địa chỉ client, mọi request', 'Đợt lũ thô từ ít máy', 'Phạt oan cả văn phòng hay nhà mạng di động sau một địa chỉ; botnet thì vẫn ở dưới mức'],
        ['Địa chỉ client và đường dẫn đắt', 'Lũ tìm kiếm và đăng nhập', 'Bạn phải biết đường dẫn nào đắt; với IPv6 hãy đếm theo /64, đừng theo từng địa chỉ'],
        ['Cookie phiên hoặc API key', 'Chia công bằng giữa các client đã biết', 'Bot không gửi cookie thì lần nào cũng là client mới, nên phải giới hạn riêng request không có cookie'],
        ['Tên tài khoản', 'Dò mật khẩu', 'Kẻ tấn công có thể khoá luôn khách hàng; hãy làm chậm thay vì khoá'],
        ['Dấu vân tay của TLS client (JA4)', 'Botnet dùng chung một công cụ', 'Mọi người dùng cùng trình duyệt đều giống nhau; là tín hiệu, không bao giờ là bản án'],
      ],
    },
    {
      type: 'p',
      text: 'Chuyện gì xảy ra khi **vượt** mức cũng quan trọng không kém. Nếu bạn chỉ từ chối phần vượt, mỗi con trong 4.000 bot vẫn đưa lọt trọn hạn mức của nó, phút nào cũng vậy: ở mức 100 request mỗi phút, đó là hơn 6.600 mỗi giây. Nếu client vượt mức bị **chặn** mười phút, cùng giới hạn ấy chỉ để lọt khoảng 650 mỗi giây. Còn câu trả lời từ cache thì gần như miễn phí: chỉ cần phục vụ trang tìm kiếm từ biên trong mười giây là các truy vấn lặp lại biến mất, dù truy vấn ngẫu nhiên thì không, vì vậy hãy từ chối cả những tham số mà ứng dụng không biết.',
    },
    { type: 'heading', text: 'Không được để origin bị chạm tới bằng đường vòng' },
    {
      type: 'p',
      text: 'CDN bảo vệ cái tên, không bảo vệ server. Nếu địa chỉ của origin bị biết, kẻ tấn công chỉ việc kết nối thẳng tới đó. Địa chỉ lộ qua bản ghi DNS cũ, qua một cái tên `direct.` hay `staging.` trong nhật ký chứng chỉ, qua header của email do server gửi, hay qua một trang lỗi. Đổi địa chỉ là việc đáng làm một lần, sau khi đã bịt các chỗ rò, nhưng đừng trông cậy vào bí mật đó. Theo thứ tự mạnh dần: chỉ cho phép dải địa chỉ CDN công bố, **trong mạng của nhà cung cấp** chứ không phải trên máy chủ; thêm bằng chứng rằng đó là cấu hình CDN **của bạn**, bằng chứng chỉ client (authenticated origin pulls) hoặc một header bí mật, vì mọi khách hàng của CDN đó dùng chung dải địa chỉ; hoặc không mở cổng nào cả và để một tunnel agent kết nối từ trong ra.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Autoscaling cũng là một bộ khuếch đại',
      text: 'Autoscaling đáp lại đợt lũ bằng cách mua thêm server. Kẻ tấn công trả vài xu còn bạn trả theo giờ: "denial of wallet". Nó còn có thể gây ra chính sự cố mà nó cần ngăn, vì mỗi instance mới lại mở thêm kết nối tới một database không lớn lên. Hãy đặt trần dựa trên backend yếu nhất (`max_connections` chia cho kích thước pool, trừ đi phần dự phòng), đặt cảnh báo chi phí, và ưu tiên bỏ bớt tải bằng các câu trả lời 503 hay 429 thật nhanh hơn là mở rộng vô hạn. Function và các dịch vụ tính tiền theo request khác cũng cần giới hạn số lượt chạy đồng thời vì cùng lý do.',
    },
    { type: 'heading', text: 'Một runbook, viết trước khi bị tấn công' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Gọi tên cái bể.** Đường truyền: so lưu lượng ở nhà cung cấp với lưu lượng ở máy chủ. Bảng: `nstat`, `nf_conntrack_count`. Chỗ kết nối: số kết nối đang hoạt động. CPU và database: số request mỗi giây theo đường dẫn. Ghi sẵn từng biểu đồ nằm ở đâu.',
        '**So biên với origin.** Nếu origin nhận nhiều hơn hẳn lượng mà biên chuyển tiếp thì có người đi đường vòng. Đó là việc của rule firewall, không phải của giới hạn tần suất.',
        '**Ghìm đường dẫn đắt trước.** Có sẵn các rule đã thử và đang tắt: giới hạn gắt hơn cho tìm kiếm, thử thách với client không có cookie, trang tĩnh cho đợt giảm giá.',
        '**Bảo vệ phần lõi.** Bỏ những thứ không bắt buộc (gợi ý sản phẩm, xuất dữ liệu) để phần thanh toán còn kết nối database.',
        '**Gọi điện.** Đầu mối và số hợp đồng của CDN, nhà cung cấp mạng và ngân hàng của shop, có cả bản in trên giấy. Trang trạng thái phải nằm ở nhà cung cấp khác.',
        '**Sau đó**, gỡ từng rule khẩn cấp một, xem chúng đã chặn nhầm bao nhiêu khách, và tìm xem còn chuyện gì khác xảy ra: đợt lũ đôi khi là màn che cho một cuộc xâm nhập lặng lẽ hơn.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Luyện tập mà không phạm luật hay làm sập trang',
      text: 'Hãy thử các giới hạn của chính bạn bằng một công cụ tạo tải bình thường, trên hệ thống staging của chính bạn. Lưu lượng tấn công thật phải đi qua mạng của người khác: các nhà cung cấp cloud có quy định riêng về mô phỏng DDoS, và đòi phải dùng đối tác được duyệt hoặc xin phép trước. Một bài tập rẻ mà tìm ra phần lớn vấn đề là diễn tập trên bàn: một người thông báo triệu chứng, những người khác nói mình sẽ mở biểu đồ nào.',
    },
  ],
  check: [
    {
      question: 'Một origin có cổng 1 Gbit/s nhận 6 Gbit/s. Một kỹ sư thêm rule nftables trên server, bỏ mọi thứ trừ CDN. Vì sao trang vẫn sập?',
      options: ['nftables không lọc được theo địa chỉ nguồn', 'Packet đã đi hết cái cổng đầy rồi rule mới nhìn thấy; bộ lọc phải nằm phía trên', 'Rule cần khởi động lại server', 'Phải tắt SYN cookie trước'],
      answer: 1,
      explanation: 'Thứ khan hiếm là cái cổng. Bộ lọc đứng sau nó tiết kiệm CPU chứ không tiết kiệm băng thông, nên packet của CDN vẫn lạc mất trong đám đông. Cùng rule đó đặt trong mạng của nhà cung cấp thì có tác dụng.',
    },
    {
      question: 'Trong một đợt SYN flood, SYN cookie đang hoạt động, vậy mà khách mới không kết nối được trong khi kết nối cũ vẫn chạy. Nguyên nhân dễ xảy ra nhất?',
      options: ['Chứng chỉ đã hết hạn', 'CDN đang chặn khách hàng', 'SYN cookie chỉ cho mỗi client một kết nối', 'Bảng theo dõi kết nối của firewall trên máy chủ đã đầy'],
      answer: 3,
      explanation: 'Cookie bảo vệ hàng đợi của socket đang lắng nghe. Connection tracking giữ một mục riêng cho mỗi SYN, và khi bảng đó đầy thì kernel bỏ packet của kết nối mới, để yên các kết nối đã được theo dõi.',
    },
    {
      question: '4.000 bot, mỗi con gửi 300 lượt tìm kiếm mỗi phút từ địa chỉ riêng. 300 khách của một nhà mạng di động dùng chung một địa chỉ và gửi 600 request mỗi phút, trong đó 90 là tìm kiếm. Giới hạn nào hợp?',
      options: ['100 request mỗi phút theo địa chỉ trên /search, vượt thì chặn 10 phút', '100 request mỗi phút theo địa chỉ trên mọi đường dẫn', '600 request mỗi phút theo địa chỉ trên mọi đường dẫn', '100 request mỗi phút theo cookie phiên'],
      answer: 0,
      explanation: 'Trên đường dẫn tìm kiếm, nhà mạng ở dưới mức 100 còn mỗi bot vượt xa. Đếm mọi đường dẫn thì hoặc bắt nhầm nhà mạng hoặc để lọt bot, còn bot không có cookie thì request nào cũng là client mới.',
    },
    {
      question: 'Vì sao nên tính trần autoscaling từ database?',
      options: ['Vì database tính tiền theo số instance của ứng dụng', 'Vì autoscaling không chạy được nếu không có database', 'Vì mỗi instance mở thêm kết nối, và khi vượt max_connections thì càng thêm instance càng biến trang chậm thành trang chết', 'Vì CDN cần biết số instance'],
      answer: 2,
      explanation: 'Ứng dụng mở rộng theo chiều ngang được, database thì không. Một mức trần nằm dưới điểm cạn kết nối giữ thiệt hại ở mức trả lời chậm, đồng thời giới hạn hoá đơn.',
    },
  ],
};
