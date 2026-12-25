import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Bốn thứ khiến một gói tin phải chờ' },
    {
      type: 'p',
      text: 'Câu "mạng chậm" có thể mang hai nghĩa khác nhau. **Băng thông** là mỗi giây chở được bao nhiêu bit; **độ trễ** là một gói mất bao lâu để tới nơi. Một xe tải chở đầy ổ cứng có băng thông khổng lồ và độ trễ kinh khủng. Độ trễ của một gói là tổng của bốn phần, lặp lại ở từng chặng, và mỗi phần có cách chữa riêng. Vì vậy câu hỏi đầu tiên luôn là: phần nào đang lớn?',
    },
    {
      type: 'table',
      head: ['Phần', 'Chuyện gì xảy ra', 'Độ lớn', 'Thứ có ích'],
      rows: [
        ['Truyền dẫn (propagation)', 'Tín hiệu đi trên đường', '1 ms cho mỗi 200 km cáp quang, mỗi chiều', 'Chỉ có rút ngắn khoảng cách'],
        ['Đẩy bit (serialization)', 'Các bit lần lượt được đưa lên đường truyền', '1500 byte: 12 ms ở 1 Mbps, 0,12 ms ở 100 Mbps, 0,012 ms ở 1 Gbps', 'Đường truyền nhanh hơn'],
        ['Hàng đợi (queueing)', 'Gói chờ sau những gói khác cho cùng một đường truyền', 'Từ không có gì tới vài giây; thay đổi liên tục', 'Hàng đợi nhỏ hơn hoặc thông minh hơn, bớt tải'],
        ['Xử lý (processing)', 'Tra bảng, checksum, mã hoá, kernel, lập lịch sóng vô tuyến', 'Micro giây trong router, thường là mili giây trong Wi-Fi và mạng di động', 'Phần cứng hoặc công nghệ truy cập khác'],
      ],
    },
    {
      type: 'p',
      text: 'Ánh sáng trong sợi quang đi khoảng 200 km mỗi mili giây, bằng hai phần ba tốc độ của nó trong chân không. Vậy một tuyến cáp 14.000 km tốn 140 ms cho mỗi vòng khứ hồi trước khi thiết bị nào kịp làm gì. Đó là vật lý, và là giới hạn dưới bạn nên tính trước khi phàn nàn với nhà mạng: lấy `số km cáp / 100` là ra vòng khứ hồi ngắn nhất có thể, tính bằng mili giây. Cáp hay đi vòng, nên hãy chờ đợi con số lớn hơn hẳn so với khoảng cách trên bản đồ.',
    },
    { type: 'heading', text: 'Tải một trang là đếm số vòng khứ hồi' },
    {
      type: 'sequence',
      title: 'Lần truy cập đầu qua TLS 1.3: ba vòng khứ hồi mới có byte đầu tiên của trang, chưa kể DNS',
      actors: ['Trình duyệt', 'Resolver', 'Máy chủ'],
      messages: [
        { from: 0, to: 1, label: 'shop.example A?', note: 'DNS, đường ngắn nếu có cache' },
        { from: 1, to: 0, label: '198.51.100.80' },
        { from: 0, to: 2, label: 'SYN', note: 'TCP: vòng khứ hồi 1' },
        { from: 2, to: 0, label: 'SYN-ACK' },
        { from: 0, to: 2, label: 'ClientHello', note: 'TLS 1.3: vòng khứ hồi 2' },
        { from: 2, to: 0, label: 'ServerHello, chứng chỉ, Finished' },
        { from: 0, to: 2, label: 'GET /', note: 'HTTP: vòng khứ hồi 3' },
        { from: 2, to: 0, label: '14 KB đầu tiên', note: 'sau khi máy chủ làm xong việc' },
      ],
    },
    {
      type: 'p',
      text: 'TLS 1.2 cần thêm một vòng nữa. Sau đó tới slow start, đã giải thích ở Lâu đài TCP: kết nối mới được gửi khoảng 14 KB rồi phải chờ ACK, sau đó 29, rồi 58. Một trang 180 KB tốn thêm ba vòng khứ hồi. Trong phần trực quan hoá, tổng cộng là sáu vòng 150 ms, tức 900 ms, trong khi đẩy 180 KB qua đường 50 Mbps chỉ mất 29 ms. Băng thông gấp mười chỉ tiết kiệm được khoảng một phần trăm. Vì thế những biện pháp đáng làm là những biện pháp bỏ bớt vòng khứ hồi: giữ kết nối mở, dùng TLS 1.3 và nối lại phiên, dùng QUIC (một vòng cho cả transport lẫn TLS, xem Tiền đồn UDP), tránh redirect và tránh những chuỗi yêu cầu phụ thuộc nhau.',
    },
    {
      type: 'code',
      title: 'Thời gian đi đâu, nhìn bằng curl. Mọi giá trị đều tính từ lúc bắt đầu',
      code: [
        "$ curl -so /dev/null -w 'dns      %{time_namelookup}\\ntcp      %{time_connect}\\ntls      %{time_appconnect}\\nttfb     %{time_starttransfer}\\ntotal    %{time_total}\\n' https://shop.example/",
        'dns      0.012',
        'tcp      0.162      # trừ dns = 0.150: một vòng khứ hồi. Ước lượng RTT tốt nhất bạn có',
        'tls      0.312      # trừ tcp = 0.150: thêm một vòng',
        'ttfb     0.522      # trừ tls = 0.210: một vòng + 0.060 máy chủ làm việc',
        'total    0.985      # trừ ttfb: phần thân, ở đây chủ yếu là slow start',
      ].join('\n'),
    },
    { type: 'heading', text: 'Máy chủ ở gần hơn chữa được gì, và không chữa được gì' },
    {
      type: 'list',
      items: [
        '**Chữa được:** các lần bắt tay. TCP và TLS kết thúc ở edge gần đó, nên mỗi vòng khứ hồi này trở nên ngắn. Slow start cũng chạy trên quãng ngắn.',
        '**Chữa được:** mọi thứ mà edge có bản lưu. Một vòng khứ hồi ngắn là có ảnh.',
        '**Không chữa được:** trang tạo riêng cho từng khách. Edge phải hỏi máy chủ gốc, nên khoảng cách chỉ bị dời sang đoạn khác. Kết nối đã ấm tới máy chủ gốc ít ra cũng tiết kiệm phần bắt tay ở đó.',
        '**Không chữa được:** phần việc của máy chủ. 60 ms ở cơ sở dữ liệu vẫn là 60 ms.',
        '**Làm tệ hơn:** đặt máy chủ ứng dụng gần người dùng mà để cơ sở dữ liệu ở nhà. Một trang có 20 truy vấn nối tiếp nhau sẽ trả giá 20 vòng khứ hồi dài thay vì một.',
      ],
    },
    { type: 'heading', text: 'Hàng đợi: phần thay đổi từng giây' },
    {
      type: 'p',
      text: 'Hàng đợi hình thành ở nơi gói tới nhanh hơn gói đi, và thường chỉ ở một chỗ: **chặng hẹp nhất** của đường đi. Hàng đợi ngắn có ích vì nó hấp thụ các đợt dồn dập. Rắc rối bắt đầu với TCP. Những thuật toán dựa trên mất gói như CUBIC cứ tăng tốc cho tới khi có gì đó bị mất. Nếu thiết bị đứng trước chặng hẹp có bộ đệm lớn thì rất lâu mới mất gói, và bên gửi giữ cho bộ đệm luôn đầy. Một megabyte trước đường lên 20 Mbps là **400 ms** chờ đợi, cho tất cả: cuộc gọi, truy vấn DNS, gói SYN đầu tiên của một trang. Đó là **bufferbloat**. Đường truyền không hỏng, băng thông được giao đủ, và trang đo tốc độ cho ra con số tuyệt vời.',
    },
    {
      type: 'p',
      text: '**Jitter** là sự biến động của độ trễ. Một cuộc gọi video gửi gói đều đặn vài mili giây một lần và phải phát lại đúng nhịp đó, nên bên nhận giữ mỗi gói lại một chút trong **jitter buffer**. Gói nào tới muộn hơn mức bộ đệm cho phép thì coi như mất. Bộ đệm lớn hơn che được nhiều biến động hơn, đồng thời cộng độ trễ vào từng lời nói. Tới khoảng 150 ms từ miệng tới tai, người ta gần như không nhận ra; lên vài trăm thì họ nói đè lên nhau. Việc tải file thì chẳng bận tâm tới jitter, nên cùng một đường truyền có thể hoàn hảo với người này và không dùng nổi với người khác.',
    },
    { type: 'heading', text: 'Quản lý hàng đợi chủ động (AQM)' },
    {
      type: 'terms',
      items: [
        { term: 'CoDel', definition: 'Theo dõi gói chờ bao lâu, chứ không phải có bao nhiêu gói. Nếu thời gian chờ ở trên 5 ms (`target`) suốt 100 ms (`interval`), nó bỏ một gói, rồi bỏ tiếp với nhịp dày dần, cho tới khi bên gửi giảm tốc. Các đợt dồn dập ngắn không bị động tới. (RFC 8289)' },
        { term: 'fq_codel', definition: 'Chia lưu lượng thành các luồng (1024 hàng) và phục vụ luân phiên, mỗi hàng có CoDel riêng. Luồng nào gửi ít sẽ thấy hàng của mình trống và được đi trước, nên thoại, DNS và SYN vượt qua lần tải lên lớn mà không cần đánh dấu gì. Nhiều bản phân phối Linux dùng nó mặc định. (RFC 8290)' },
        { term: 'CAKE', definition: 'Chia hàng theo luồng, có CoDel và có sẵn shaper: `bandwidth` giới hạn tốc độ, `overhead` tính phần đóng khung của đường truyền, và chia đều giữa các máy chứ không chỉ giữa các luồng. Với `nat`, nó thấy được từng máy thật phía sau phép chuyển đổi địa chỉ.' },
        { term: 'ECN', definition: 'Đánh dấu gói thay vì bỏ gói, nếu hai đầu đã đồng ý. Bên gửi giảm tốc mà không phải gửi lại gì.' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Cơ chế hàng đợi chỉ có tác dụng ở nơi có hàng đợi',
      text: 'Router nói chuyện với modem ở 1 Gbps, modem nói chuyện với đường truyền ở 20 Mbps. Vậy hàng đợi hình thành trong modem, còn fq_codel trên router canh một hàng trống. Trước hết bạn phải **giành lấy hàng đợi**: cho router gửi chậm hơn đường truyền một chút, khoảng 95%. Khi đó hàng đợi nằm ở router. Với đường truyền có tốc độ thật hay thay đổi, như mạng di động hoặc mạng cáp đông người, hãy giới hạn theo tốc độ bạn thật sự nhận được chứ không theo con số trong hợp đồng. Với chiều tải xuống, mẹo này kém chính xác hơn, vì lúc bạn thấy gói thì nó đã đi qua chặng hẹp rồi; hãy đặt thấp hơn, 85 tới 90%.',
    },
    {
      type: 'code',
      title: 'Trên router: 20 Mbps lên, 100 Mbps xuống. Chiều vào được chuyển hướng sang một interface ảo',
      code: [
        'tc qdisc replace dev eth0 root cake bandwidth 19mbit overhead 22 nat',
        '',
        'ip link add ifb-wan type ifb && ip link set ifb-wan up',
        'tc qdisc add dev eth0 handle ffff: ingress',
        'tc filter add dev eth0 parent ffff: matchall action mirred egress redirect dev ifb-wan',
        'tc qdisc replace dev ifb-wan root cake bandwidth 88mbit overhead 22 nat ingress',
        '',
        'tc -s qdisc show dev eth0      # khi đang tải lên, "backlog" lớn hơn 0: hàng đợi giờ ở đây',
      ].join('\n'),
    },
    { type: 'heading', text: 'Đo mà không tự lừa mình' },
    {
      type: 'table',
      head: ['Công cụ', 'Cho thấy', 'Cẩn thận'],
      rows: [
        ['`ping`, lúc rảnh và lúc có tải', 'Vòng khứ hồi và độ biến động. Chênh lệch giữa hai lần là hàng đợi', 'Đo trên đường truyền rảnh không bao giờ tìm ra bufferbloat. Phải tạo tải cùng lúc'],
        ['`mtr -rwn -c 100`', 'Độ trễ và mất gói tính tới từng chặng', 'Các chặng trung gian trả lời khi rảnh tay, hoặc không trả lời'],
        ['`curl -w`', 'DNS, TCP, TLS, byte đầu tiên, tổng', 'Một lần chạy chỉ là chuyện kể; hãy lặp lại, và xem những lần chậm'],
        ['`ss -ti`', '`rtt` so với `minrtt` của một kết nối thật', 'Thấy cả hàng đợi do chính bạn tạo ra: Lâu đài TCP đọc kỹ phần này'],
      ],
    },
    {
      type: 'code',
      title: 'Một báo cáo mtr trông kinh khủng mà không sao cả',
      code: [
        '$ mtr -rwn -c 100 198.51.100.40',
        'HOST: office-pc                Loss%   Snt   Last    Avg   Best   Wrst  StDev',
        '  1.|-- 192.168.10.1            0.0%   100    0.4    0.5    0.4    0.9    0.1',
        '  2.|-- 203.0.113.1            80.0%   100    8.1    8.3    7.4   11.0    0.7   # cứ 5 lần trả lời 1',
        '  3.|-- 203.0.113.77            0.0%   100   61.0   58.2   12.1   96.4   21.7   # trả lời chậm',
        '  4.|-- 198.51.100.40           0.0%   100   24.1   24.3   23.8   26.0    0.4   # dòng đáng tin',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Router chuyển tiếp gói bằng phần cứng, còn những phản hồi "time exceeded" mà `mtr` dựa vào thì được viết bằng một bộ xử lý chậm, ưu tiên thấp và thường có **giới hạn tần suất**. Mặc định, một router Linux gửi tối đa một lỗi loại này mỗi giây tới cùng một đích (`net.ipv4.icmp_ratelimit = 1000`), còn echo reply thì không bị giới hạn. Vậy hãy theo hai quy tắc. **Mất gói chỉ là thật nếu nó kéo dài** tới chặng cuối: ở đây mọi gói qua được chặng 2 vẫn còn đủ ở chặng 4. **Độ trễ chỉ là thật nếu nó ở lại**: chặng 3 trả lời chậm chứ không chuyển tiếp chậm, vì chặng 4 phía sau còn nhanh hơn. Sau cùng, đường về có thể là một đường khác, và không dòng nào cho thấy nó. Nếu độ trễ thật sự tăng ở một chặng, hãy chạy `mtr` cả từ đầu bên kia trước khi trách nhà mạng. Với `-T -P 443`, nó gửi TCP SYN thay cho ICMP, thường qua được bộ lọc.',
    },
  ],
  check: [
    {
      question: 'Người dùng ở Sydney tải một trang từ máy chủ ở Frankfurt. TTFB là 700 ms, trong đó 60 ms là máy chủ làm việc. Nhóm muốn nâng máy chủ từ 1 Gbps lên 10 Gbps. Người dùng sẽ nhận ra điều gì?',
      options: [
        'TTFB giảm còn khoảng 70 ms, vì gói rời đi nhanh gấp mười',
        'Gần như không gì cả: thời gian nằm ở các vòng khứ hồi qua khoảng cách, và băng thông không rút ngắn chúng',
        'TTFB giảm một nửa, vì việc đẩy bit diễn ra ở cả hai chiều',
        'Chậm hơn, vì cửa sổ lớn cần nhiều vòng khứ hồi hơn',
      ],
      answer: 1,
      explanation: 'Ở 1 Gbps, đẩy một gói đầy mất 0,012 ms. 640 ms kia là các vòng khứ hồi của DNS, TCP, TLS và HTTP qua hàng chục nghìn km. Bớt số vòng hoặc rút ngắn khoảng cách mới có ích.',
    },
    {
      question: 'Một router Linux chạy fq_codel đứng trước modem có tốc độ lên 20 Mbps. Khi có người tải lên, cuộc gọi bị đứt quãng. `tc -s qdisc` cho thấy `backlog 0b` và không bỏ gói nào. Điều đó nói lên gì?',
      options: [
        'fq_codel hoạt động hoàn hảo, vậy lỗi nằm ở phần mềm gọi',
        'Lần tải lên không đi qua router này',
        'Đường truyền đang mất gói, vì router thì không',
        'Hàng đợi không ở router mà ở phía sau nó, nên fq_codel không có gì để quản lý cho tới khi router gửi chậm hơn modem',
      ],
      answer: 3,
      explanation: 'Cổng nối tới modem chạy 1 Gbps nên không có gì xếp hàng ở đó. Các gói chờ trong bộ đệm của chính modem. Một shaper đặt thấp hơn tốc độ đường truyền một chút sẽ dời hàng đợi vào router.',
    },
    {
      question: 'Một báo cáo `mtr` cho thấy mất 70% ở chặng 5 và 0% ở các chặng 6 tới 9, trong đó chặng 9 là đích. Chuyện gì đang diễn ra?',
      options: [
        'Chặng 5 giới hạn số phản hồi ICMP mà nó gửi; bản thân lưu lượng đi qua không mất gì',
        'Chặng 5 làm mất 70% gói của bạn, và các chặng sau sửa lại',
        'Route thay đổi và chặng 5 chỉ thỉnh thoảng được dùng, nên không tin được chặng 9',
        'Gói quá lớn đối với chặng 5',
      ],
      answer: 0,
      explanation: 'Thứ gì tới được chặng 9 thì đã đi qua chặng 5. Nếu chặng 9 nhận đủ, chặng 5 đã chuyển tiếp đủ. Chỉ là tự nó trả lời ít gói dò.',
    },
    {
      question: 'Bạn dời các máy chủ ứng dụng tới sát người dùng ở châu lục khác và để cơ sở dữ liệu ở chỗ cũ. Mỗi trang chạy 15 truy vấn nối tiếp nhau. Chuyện gì xảy ra?',
      options: [
        'Trang nhanh hơn, vì người dùng ở gần ứng dụng hơn',
        'Không đổi, vì tổng khoảng cách vẫn thế',
        'Trang chậm hơn, vì giờ mỗi truy vấn đều trả giá một vòng khứ hồi dài mà trước đây người dùng chỉ trả vài lần',
        'Chỉ trang đầu tiên chậm, vì các truy vấn được cache',
      ],
      answer: 2,
      explanation: 'Trước đây quãng đường dài được đi vài lần cho mỗi trang: các lần bắt tay và yêu cầu. Giờ nó được đi 15 lần liên tiếp. Hãy đặt những thứ hay nói chuyện với nhau ở gần nhau, và để khoảng cách vào chỗ có ít vòng khứ hồi nhất.',
    },
  ],
};
