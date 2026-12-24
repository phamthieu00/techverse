import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một route nói lên điều gì' },
    {
      type: 'p',
      text: 'Mọi thiết bị nói chuyện bằng IP, từ laptop đến router đường trục, đều có một **bảng định tuyến** (routing table). Mỗi dòng trong bảng là một chỉ dẫn nhỏ: "muốn tới các địa chỉ thuộc prefix này, hãy giao gói tin cho láng giềng kia qua interface này". Chuyển tiếp một gói tin nghĩa là tra địa chỉ đích của nó, chọn ra một route rồi gửi gói tin đi tiếp.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Prefix đích', definition: 'Khối địa chỉ mà route bao phủ, ví dụ `10.20.0.0/16`.' },
        { term: 'Next hop', definition: 'Router láng giềng sẽ nhận gói tin kế tiếp. Nó phải nằm ngay trên một trong các mạng nối trực tiếp.' },
        { term: 'Interface', definition: 'Cổng mà gói tin đi ra, ví dụ `lan0` hoặc `wan0`.' },
        { term: 'Metric', definition: 'Chi phí chỉ dùng để chọn giữa nhiều route tới **cùng một** prefix. Giá trị thấp nhất thắng.' },
      ],
    },
    {
      type: 'list',
      items: [
        '**Connected route** tự xuất hiện khi một interface được gán địa chỉ: với `192.168.10.1/24` trên `lan0`, router biết `192.168.10.0/24` nối trực tiếp với nó và không cần next hop.',
        '**Static route** do quản trị viên nhập vào: "`10.20.0.0/16` nằm sau `192.168.10.2`". Các giao thức định tuyến như OSPF và BGP tự động cài những dòng cùng loại.',
        '**Default route** `0.0.0.0/0` khớp với mọi địa chỉ: nó là câu trả lời cho "tất cả những gì còn lại". Trên laptop nó trỏ tới default gateway `192.168.10.1`; trên router biên nó trỏ tới nhà mạng.',
      ],
    },
    {
      type: 'code',
      title: 'Bảng định tuyến của router biên',
      code: [
        '$ ip route',
        'default via 203.0.113.1 dev wan0',
        '10.20.0.0/16 via 192.168.10.2 dev lan0',
        '10.20.30.0/24 via 192.168.10.3 dev lan0',
        '192.168.10.0/24 dev lan0 proto kernel scope link src 192.168.10.1',
        '203.0.113.0/24 dev wan0 proto kernel scope link src 203.0.113.10',
        '',
        '$ ip route get 10.20.30.40',
        '10.20.30.40 via 192.168.10.3 dev lan0 src 192.168.10.1 uid 0',
        '    cache',
      ].join('\n'),
    },
    { type: 'heading', text: 'Khớp tiền tố dài nhất (longest-prefix match)' },
    {
      type: 'p',
      text: 'Nhiều route có thể cùng khớp với một địa chỉ đích. Router không lấy route đứng đầu danh sách, cũng không lấy route có metric thấp nhất: nó lấy route **cụ thể nhất**, tức route khớp có **prefix dài nhất**. Thứ tự các dòng trong bảng không quan trọng. Một /24 thắng một /16, một /16 thắng default route, còn default route, với độ dài prefix bằng 0, chỉ thắng khi không còn gì khác khớp.',
    },
    {
      type: 'table',
      head: ['Địa chỉ đích', 'Các route khớp', 'Route được dùng'],
      rows: [
        ['`10.20.30.40`', '`0.0.0.0/0`, `10.20.0.0/16`, `10.20.30.0/24`', '`10.20.30.0/24` qua `192.168.10.3`: khớp 24 bit là dài nhất'],
        ['`10.20.99.7`', '`0.0.0.0/0`, `10.20.0.0/16`', '`10.20.0.0/16` qua `192.168.10.2`'],
        ['`192.168.10.20`', '`0.0.0.0/0`, `192.168.10.0/24`', 'Connected route `192.168.10.0/24`: tìm host bằng ARP và chuyển trực tiếp'],
        ['`198.51.100.80`', 'chỉ `0.0.0.0/0`', 'Default route qua `203.0.113.1`'],
      ],
    },
    { type: 'heading', text: 'Điều gì thay đổi ở mỗi chặng' },
    {
      type: 'p',
      text: 'Next hop **không** được ghi vào gói tin. Router chỉ dùng nó để chọn nơi gửi frame Ethernet: nó tìm địa chỉ MAC của next hop bằng ARP rồi bọc gói IP còn nguyên vẹn vào một **frame mới**, từ địa chỉ MAC của chính nó tới địa chỉ MAC của next hop. Vì vậy địa chỉ Layer 2 đổi ở mỗi chặng, còn **địa chỉ IP** nguồn và đích **giữ nguyên** từ đầu đến cuối (trừ khi có thiết bị thực hiện NAT).',
    },
    {
      type: 'list',
      items: [
        'Trường **TTL** trong header IP (đừng nhầm với TTL của record DNS) bị giảm đi một tại mỗi router. Linux và macOS bắt đầu từ 64, Windows từ 128.',
        'Khi TTL về 0, router huỷ gói tin và gửi **ICMP Time Exceeded** về cho nguồn. Nhờ vậy gói tin không chạy vòng mãi trong một routing loop. `traceroute` cố tình tận dụng điều này: nó gửi các gói thăm dò với TTL 1, 2, 3..., và mỗi router nơi một gói thăm dò "chết" sẽ để lộ địa chỉ của mình.',
        'Khi không có route nào khớp, kể cả default route, router huỷ gói tin và gửi **ICMP Destination Unreachable**. Bên gửi nhận ngay lỗi "network is unreachable" thay vì phải chờ timeout.',
      ],
    },
    { type: 'heading', text: 'Theo từng chặng, và theo từng chiều' },
    {
      type: 'p',
      text: 'Không router nào biết toàn bộ đường đi. Mỗi router tự quyết định dựa trên bảng của riêng nó, và gói tin chỉ đến nơi khi **mọi** chặng đều có route phù hợp. Gói trả lời là một gói tin riêng với nguồn và đích đổi chỗ cho nhau, và nó cũng được định tuyến độc lập y như vậy: không có gì buộc nó phải quay về theo đường cũ. Chỉ cần một router trên đường về không có route tới mạng của bên gửi, request vẫn đến nơi còn gói trả lời thì biến mất.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Thiếu route chiều về trông giống hệt server chết',
      text: 'Từ phía client, đó chỉ là một lần timeout: `SYN` đi ra và không có `SYN-ACK` nào quay lại. Bắt gói tin trên server mới thấy sự thật: `SYN` có đến và `SYN-ACK` đã được gửi đi. Mỗi khi kết nối bị timeout, hãy kiểm tra route **chiều về** kỹ như route chiều đi.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Hỏi thay vì đoán',
      text: '`ip route get` kèm một địa chỉ sẽ in ra route mà kernel thực sự chọn cho địa chỉ đó, như trong ví dụ ở trên. `traceroute` cho thấy gói tin đi được đến đâu, nhưng chỉ theo một chiều.',
    },
  ],
  check: [
    {
      question: 'Một router có ba route: 0.0.0.0/0 qua A, 10.20.0.0/16 qua B với metric 10, và 10.20.30.0/24 qua C với metric 500. Gói tin tới 10.20.30.40 sẽ đi đâu?',
      options: [
        'Tới A, vì default route đứng đầu danh sách',
        'Tới B, vì nó có metric thấp nhất',
        'Tới C, vì /24 là prefix khớp dài nhất',
        'Được chia đều giữa B và C',
      ],
      answer: 2,
      explanation: 'Cả ba route đều khớp, và route cụ thể nhất thắng bất kể vị trí hay metric của nó. Metric chỉ dùng để phân định giữa các route tới đúng cùng một prefix.',
    },
    {
      question: 'Một gói tin đi qua ba router để tới server, và không router nào thực hiện NAT. Phát biểu nào đúng về gói tin khi đến nơi?',
      options: [
        'Địa chỉ IP không đổi, TTL giảm đi 3, còn địa chỉ MAC là của chặng cuối cùng',
        'Địa chỉ IP nguồn giờ là địa chỉ của router cuối cùng',
        'Địa chỉ MAC vẫn là của bên gửi ban đầu và của server',
        'TTL không đổi, vì TTL chỉ đếm theo giây',
      ],
      answer: 0,
      explanation: 'Router chuyển tiếp vẫn gói IP ấy và chỉ giảm TTL của nó. Frame Ethernet được dựng lại trên mỗi liên kết, nên frame tới server xuất phát từ địa chỉ MAC của router cuối cùng.',
    },
    {
      question: 'Bắt gói tin trên server cho thấy các ping request từ laptop có đến và reply đã được gửi đi, nhưng laptop không nhận được gì. Nguyên nhân có khả năng nhất là gì?',
      options: [
        'Laptop không có default route',
        'TTL của các request quá thấp',
        'DNS trả về sai địa chỉ của server',
        'Một router trên đường về không có route tới mạng của laptop',
      ],
      answer: 3,
      explanation: 'Request đến nơi, nên chiều đi, địa chỉ và TTL đều ổn. Reply rời server rồi biến mất, mà mỗi chiều được định tuyến độc lập, nên một router trên đường về đang thiếu route (hoặc đang lọc gói tin).',
    },
    {
      question: 'Vì sao dòng đầu tiên trong kết quả traceroute lại là default gateway của bạn?',
      options: [
        'Vì traceroute đọc bảng định tuyến của máy cục bộ',
        'Vì gói thăm dò đầu tiên có TTL 1: gateway giảm nó về 0, huỷ gói và báo lại bằng ICMP Time Exceeded',
        'Vì gateway trả lời mọi gói tin thay cho máy đích',
        'Vì server đích liệt kê mọi router trong gói trả lời của nó',
      ],
      answer: 1,
      explanation: 'traceroute gửi các gói thăm dò với TTL 1, 2, 3... Mỗi gói "chết" xa hơn một router trên đường đi, và router đó để lộ địa chỉ của chính nó trong thông điệp ICMP Time Exceeded. Gateway là router đầu tiên, nên nó trả lời gói thăm dò đầu tiên.',
    },
  ],
};
