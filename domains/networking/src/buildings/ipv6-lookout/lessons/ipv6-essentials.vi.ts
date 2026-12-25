import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Địa chỉ dài hơn, và vài thói quen phải bỏ' },
    {
      type: 'p',
      text: 'IPv4 có khoảng 4,3 tỷ địa chỉ, và chúng đã cạn từ nhiều năm trước. Từ đó, nhiều thiết bị phải dùng chung một địa chỉ qua NAT. Địa chỉ IPv6 dài **128 bit**, đủ để mỗi thiết bị lại có địa chỉ của riêng mình. Định tuyến vẫn như bạn đã biết: prefix, khớp dài nhất, next hop, và hop limit thay cho TTL. Thứ thay đổi là mọi chuyện xung quanh: thiết bị lấy địa chỉ thế nào, tìm láng giềng ra sao, và firewall của bạn phải cho phép những gì. Cái khó của IPv6 không nằm ở độ dài địa chỉ, mà ở những thói quen IPv4 giờ đã thành sai.',
    },
    { type: 'heading', text: 'Đọc và viết một địa chỉ' },
    {
      type: 'code',
      title: 'Ba bước từ dạng đầy đủ tới dạng mọi người vẫn viết (RFC 5952)',
      code: [
        '2001:0DB8:4100:0010:0000:0000:0000:0053   8 nhóm, mỗi nhóm 16 bit',
        '2001:db8:4100:10:0:0:0:53                 chữ thường, bỏ số 0 ở đầu nhóm',
        '2001:db8:4100:10::53                      dãy nhóm 0 dài nhất viết thành ::, chỉ một lần',
        '',
        '2001:db8:4100:10::/64                     một prefix, viết như trong IPv4',
        'http://[2001:db8:4100:10::53]:8080/       có cổng thì thêm ngoặc vuông',
        'ping fe80::1%eth0                         địa chỉ link-local phải kèm interface',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Prefix', 'Tên', 'Dùng để làm gì'],
      rows: [
        ['`2000::/3`', 'Global unicast', 'Tới được từ khắp Internet, nếu firewall cho phép. `2001:db8::/32` nằm trong đó được dành riêng cho tài liệu'],
        ['`fe80::/10`', 'Link-local', 'Có trên mọi interface, chỉ có giá trị trên liên kết đó. Router dùng nó làm địa chỉ gateway'],
        ['`fc00::/7`', 'Unique local (ULA)', 'Địa chỉ riêng, thực tế là `fd` cộng 40 bit ngẫu nhiên. Không được định tuyến trên Internet'],
        ['`ff00::/8`', 'Multicast', 'Các nhóm: `ff02::1` là mọi node trên liên kết, `ff02::2` là mọi router'],
        ['`::1` và `::`', 'Loopback, chưa xác định', 'Giống 127.0.0.1 và 0.0.0.0'],
      ],
    },
    {
      type: 'p',
      text: 'Một interface thường có **nhiều** địa chỉ cùng lúc: một địa chỉ link-local và một hay nhiều địa chỉ toàn cục. Đó không phải là lỗi. Và IPv6 **không có broadcast**. Thông điệp cho tất cả đi tới `ff02::1`, còn phần lớn thông điệp chỉ đi tới một nhóm nhỏ hơn nhiều.',
    },
    { type: 'heading', text: '/64: đừng tiết kiệm địa chỉ' },
    {
      type: 'bitfield',
      title: 'Một địa chỉ toàn cục trong văn phòng được cấp /56',
      width: 32,
      fields: [
        { label: 'Prefix của nhà mạng, phần đầu', bits: 32, tone: 'primary' },
        { label: 'Phần còn lại của prefix (tới /56)', bits: 24, tone: 'primary' },
        { label: 'Subnet', bits: 8, tone: 'warn' },
        { label: 'Interface identifier, do thiết bị tự chọn', bits: 64, tone: 'accent' },
      ],
    },
    {
      type: 'p',
      text: 'Một mạng có máy thì dùng **/64**. Không phải /56 “vì mình có sẵn”, cũng không phải /120 “vì chỉ có 200 thiết bị”. Một nửa địa chỉ thuộc về thiết bị, và cấu hình tự động chạy với đúng 64 bit. Bạn tính theo **số mạng**, không theo số máy: một /56 chứa 256 mạng, một /48 chứa 65.536 mạng. Các nhà mạng châu Âu khuyến nghị /56 cho hộ gia đình và /48 cho doanh nghiệp (RIPE-690). Nếu nhà mạng chỉ cấp cho bạn đúng một /64, bạn không thể chia nhỏ nó một cách hợp lý. Hãy xin thêm.',
    },
    { type: 'heading', text: 'SLAAC: có địa chỉ mà không cần máy chủ' },
    {
      type: 'sequence',
      title: 'Một thiết bị vào mạng',
      actors: ['Thiết bị', 'Mọi máy trên liên kết', 'Router'],
      messages: [
        { from: 0, to: 1, label: 'Neighbour solicitation', note: 'Có ai đang dùng địa chỉ link-local của tôi không? (DAD)' },
        { from: 0, to: 2, label: 'Router solicitation', note: 'Gửi tới ff02::2' },
        { from: 2, to: 1, label: 'Router advertisement', note: 'Tôi là router; kèm prefix, các cờ, máy chủ DNS' },
        { from: 0, to: 1, label: 'Neighbour solicitation', note: 'Có ai đang dùng địa chỉ toàn cục mới của tôi không?' },
      ],
    },
    {
      type: 'p',
      text: 'Router thông báo prefix trong một **router advertisement** (RA), còn thiết bị tự thêm interface identifier của mình. Cách này gọi là **SLAAC**, tự cấu hình địa chỉ không cần lưu trạng thái. Những thiết bị đời đầu tạo identifier từ địa chỉ MAC (EUI-64), nên một chiếc laptop mang cùng 64 bit đó qua mọi mạng trên thế giới. Ngày nay phần lớn hệ thống dùng một giá trị trông ngẫu nhiên, ổn định trong một mạng và khác đi ở mạng khác (RFC 7217). Ngoài ra còn có **địa chỉ tạm thời** (RFC 8981), dùng cho kết nối đi ra và mặc định được thay mỗi ngày. Với bạn, điều đó nghĩa là: đừng nhận diện người dùng bằng địa chỉ đầy đủ, và khi chặn hay giới hạn lạm dụng thì tính theo /64. Máy chủ thì dùng địa chỉ cố định, và bạn khai báo địa chỉ đó trong DNS.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Cờ A trong RA', definition: 'Thiết bị được tự tạo địa chỉ từ prefix này: SLAAC.' },
        { term: 'Cờ M', definition: 'Có thể xin địa chỉ từ máy chủ **DHCPv6**. Nó hoạt động gần giống DHCP, và máy chủ biết ai đang giữ địa chỉ nào.' },
        { term: 'Cờ O', definition: 'Không cấp địa chỉ, nhưng các thiết lập khác như máy chủ DNS thì lấy từ DHCPv6.' },
        { term: 'Tuỳ chọn RDNSS', definition: 'Máy chủ DNS nằm ngay trong RA (RFC 8106). Không cần DHCPv6.' },
        { term: 'Prefix delegation', definition: 'DHCPv6 cấp cả một **prefix**, ví dụ một /56 từ nhà mạng cho router của bạn.' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Chỉ có DHCPv6 thì chưa đủ',
      text: 'Hai điều bất ngờ cho ai quen với IPv4. DHCPv6 không có tuỳ chọn nào cho **default gateway**; gateway luôn tới từ router advertisement. Và không phải thiết bị nào cũng nhận địa chỉ từ DHCPv6: suốt nhiều năm Android chỉ hỗ trợ SLAAC, từ năm 2025 nó còn xin được cả một prefix, nhưng vẫn không xin một địa chỉ đơn lẻ. Mạng nào có điện thoại thì hãy thông báo cờ A và RDNSS.',
    },
    { type: 'heading', text: 'Neighbour discovery thay cho ARP, và nó là ICMPv6' },
    {
      type: 'p',
      text: 'Ai đang giữ địa chỉ này? Trong IPv4, một ARP broadcast đánh thức mọi máy trong mạng. Trong IPv6, một **neighbour solicitation** đi tới nhóm **solicited-node** của địa chỉ đó: `ff02::1:ff` cộng 24 bit cuối. Gần như chỉ có chủ nhân của địa chỉ lắng nghe ở đó, và nó trả lời bằng một **neighbour advertisement**. Kết quả nằm trong `ip -6 neigh`, với các trạng thái bạn đã biết từ ARP: REACHABLE, STALE, FAILED. Khác biệt quan trọng nằm ở tầng. ARP là giao thức đứng cạnh IP, nên firewall IP không bao giờ thấy nó. Neighbour discovery là **ICMPv6**, nên firewall IP có thể làm hỏng nó.',
    },
    {
      type: 'table',
      head: ['Loại ICMPv6', 'Mục đích', 'Nếu bạn chặn'],
      rows: [
        ['135, 136: neighbour solicitation và advertisement', 'Tìm địa chỉ MAC, phát hiện địa chỉ trùng', 'Không gì chạy được, nhưng chỉ sau khi các mục cũ hết hạn'],
        ['133, 134: router solicitation và advertisement', 'Prefix, gateway, DNS', 'Thiết bị mất địa chỉ và gateway khi hết thời hạn'],
        ['2: Packet Too Big', 'Path MTU: **chỉ bên gửi** được phân mảnh, router thì không bao giờ', 'Bắt tay vẫn chạy, truyền lớn thì treo'],
        ['1, 3, 4: unreachable, time exceeded, parameter problem', 'Thông báo lỗi', 'Phải chờ timeout thay vì nhận lỗi ngay, không dùng được `traceroute`'],
        ['128, 129: echo', 'Ping', 'Bạn tự làm khó mình khi xử lý sự cố'],
      ],
    },
    {
      type: 'code',
      title: 'Mức tối thiểu cho một máy dùng nftables',
      code: [
        'ct state established,related accept',
        'icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert, nd-router-advert } ip6 hoplimit 255 accept',
        'icmpv6 type { destination-unreachable, packet-too-big, time-exceeded, parameter-problem, echo-request } accept',
        'icmpv6 type mld-listener-query ip6 hoplimit 1 accept     # switch hỏi ai đang nghe nhóm nào',
        '',
        '# ip protocol icmp accept     chỉ khớp với IPv4',
        '# ct state ...                không giúp được: Linux không theo dõi neighbour discovery',
      ].join('\n'),
    },
    { type: 'heading', text: 'Không còn NAT: giờ firewall mới thật sự là firewall' },
    {
      type: 'p',
      text: 'Với IPv4, bên ngoài không tới được chiếc máy in ở nhà, vì NAT không có mục nào cho nó. NAT không sinh ra để bảo vệ, nhưng nhiều người vẫn dựa vào điều đó. Với IPv6, máy in có một **địa chỉ toàn cục**. Không có luật nào thì ai cũng kết nối được tới nó. Lời giải không phải là NAT cho IPv6, mà là một luật trên router: cho gói trả lời vào (`established,related`), cho các lỗi ICMPv6 vào, bỏ kết nối mới từ bên ngoài. Như vậy an toàn ngang trước đây, và bạn mở được một cổng cho đúng một máy mà không cần port forwarding. Hãy kiểm tra cả máy chủ. Một dịch vụ lắng nghe ở `[::]:5432` vẫn mở qua IPv6, dù luật IPv4 có hoàn hảo tới đâu.',
    },
    { type: 'heading', text: 'Sống chung với cả hai: dual stack và Happy Eyeballs' },
    {
      type: 'p',
      text: 'Phần lớn mạng chạy **dual stack**: thiết bị nào cũng có cả IPv4 lẫn IPv6, và một tên miền có cả bản ghi A lẫn AAAA. Thông thường IPv6 được thử trước. Để một đường IPv6 hỏng không làm mất 30 giây, trình duyệt dùng **Happy Eyeballs** (RFC 8305): nếu sau khoảng 250 ms chưa kết nối được, nó bắt đầu lần thử thứ hai qua IPv4, và bên nào xong trước thì thắng. Người dùng thấy dễ chịu, còn bạn thì gặp nguy hiểm, vì sự cố bị che đi. Nhiều chương trình **không** làm vậy. Chúng thử lần lượt từng địa chỉ và chờ từng cái một. Hơn nữa Happy Eyeballs chỉ nhìn vào bước bắt tay: nếu IPv6 kết nối được rồi treo khi gói lớn, sẽ không ai quay lại IPv4. Vì vậy hãy giám sát riêng từng họ địa chỉ, bằng `curl -4` và `curl -6`.',
    },
    { type: 'heading', text: 'Không có IPv4: NAT64 và DNS64' },
    {
      type: 'p',
      text: 'Chạy hai giao thức là làm việc gấp đôi, nên các mạng di động và một số công ty chỉ cấp IPv6 cho thiết bị. Với phần còn lại của thế giới thì có bộ chuyển đổi. **DNS64** là một resolver tự tạo ra bản ghi AAAA khi tên miền chỉ có bản ghi A: nó viết địa chỉ IPv4 vào 32 bit cuối của `64:ff9b::/96`. **NAT64** nhận các gói gửi tới prefix này và chuyển tiếp dưới dạng IPv4. 198.51.100.7 trở thành `64:ff9b::c633:6407`. Chương trình nào chứa địa chỉ IPv4 thay vì tên miền thì không được lợi gì, vì nó không bao giờ hỏi DNS. Một số hệ điều hành chuyển đổi giúp chúng ngay trên thiết bị (464XLAT). Và một client có kiểm tra DNSSEC có thể từ chối bản ghi tự tạo này, vì nó không có chữ ký hợp lệ.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Bắt đầu từ đâu',
      text: 'Hãy xin một /48 hoặc /56 và viết một kế hoạch nhỏ: mỗi mạng một /64. Viết luật firewall cho cả hai họ địa chỉ trước khi thông báo prefix đầu tiên. Kiểm tra bằng `ip -6 addr`, `ip -6 route`, `ip -6 neigh` và `ping -6`. Công bố bản ghi AAAA sau cùng, khi hệ thống giám sát qua IPv6 đã chạy. Nếu log, giới hạn tần suất hay cột trong cơ sở dữ liệu của bạn chỉ chờ địa chỉ IPv4, hãy sửa chúng trước: một địa chỉ IPv6 viết dưới dạng văn bản cần tới 39 ký tự.',
    },
  ],
  check: [
    {
      question: 'Bạn được cấp một /56 và nối một LAN có 30 thiết bị. Bạn thông báo prefix nào ở đó?',
      options: ['Một /123, vì 32 địa chỉ là đủ', 'Cả /56, để không lãng phí gì', 'Một trong 256 mạng /64', 'Một /96, để chứa vừa địa chỉ IPv4'],
      answer: 2,
      explanation: 'SLAAC cần đúng 64 bit cho interface identifier. Số thiết bị không quan trọng; bạn tính theo số mạng, và một /56 có 256 mạng.',
    },
    {
      question: 'Một firewall mới trên máy chủ bỏ mọi ICMPv6. IPv6 còn chạy một lúc rồi ngừng hẳn. Vì sao?',
      options: [
        'Router không còn tìm được địa chỉ MAC của máy chủ sau khi mục láng giềng cũ hết hạn',
        'ICMPv6 mang các gói ACK của TCP',
        'Bản ghi DNS của máy chủ đã hết hạn',
        'Không có NAT thì kết nối IPv6 bị giới hạn trong một phút',
      ],
      answer: 0,
      explanation: 'Neighbour discovery thay cho ARP và là một phần của ICMPv6. Chừng nào router còn nhớ địa chỉ MAC thì không ai nhận ra, nên thử ngay sau khi thay đổi không chứng minh được gì.',
    },
    {
      question: 'Trình duyệt mở trang của bạn rất nhanh. Một chương trình chạy theo lô trên máy chủ dual stack lại mất vài giây cho mỗi kết nối tới đó. Cách giải thích nào hợp lý nhất?',
      options: [
        'Chương trình dùng phiên bản HTTP cũ',
        'Máy chủ ưu tiên trình duyệt',
        'Bản ghi AAAA quá dài với chương trình',
        'IPv6 tới trang của bạn bị hỏng; trình duyệt chuyển sang IPv4 sau giây lát, còn chương trình chờ lần thử đầu thất bại hẳn',
      ],
      answer: 3,
      explanation: 'Happy Eyeballs che đường IPv6 hỏng khỏi mắt người dùng trình duyệt. Hãy so `curl -4` với `curl -6` để thấy nó.',
    },
    {
      question: 'Thứ gì bảo vệ một máy in có địa chỉ IPv6 toàn cục khỏi các kết nối từ Internet?',
      options: [
        'NAT trên router, như với IPv4',
        'Một luật firewall có trạng thái, bỏ các kết nối mới từ bên ngoài',
        'Không ai tới được nó, vì /64 quá lớn để dò',
        'Địa chỉ tạm thời của nó, thay đổi mỗi ngày',
      ],
      answer: 1,
      explanation: 'Không còn NAT, việc bảo vệ phải là một luật rõ ràng. Không gian địa chỉ lớn khiến việc quét trở nên khó, nhưng địa chỉ vẫn lộ ra qua log, DNS và chính các kết nối của thiết bị.',
    },
  ],
};
