import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một bridge chỉ tới được mép của host' },
    {
      type: 'p',
      text: 'Bài học đầu tiên trong toà nhà này nối các container trên **một** máy: namespace, cặp veth, một bridge, và masquerade khi đi ra ngoài. Giờ `web` chạy trên node-a còn `orders` chạy trên node-b. Các pod có địa chỉ như 10.244.1.10 và 10.244.2.20, những địa chỉ chỉ tồn tại trong các bảng của hai host. Mạng nằm giữa chúng, gọi là **underlay** (mạng nền), chỉ biết 192.168.10.21 và 192.168.10.22, ngoài ra không biết gì khác. Gửi cho nó một gói tới 10.244.2.20 thì router của nó vứt đi. Có hai cách giải quyết đàng hoàng: dạy cho underlay biết pod ở đâu, hoặc giấu gói của pod khỏi nó.',
    },
    {
      type: 'table',
      head: ['', 'Mạng pod định tuyến', 'Overlay (VXLAN, Geneve)'],
      rows: [
        ['Ý tưởng', 'Mỗi host là next hop cho mạng pod của chính nó', 'Gói của pod đi bên trong gói UDP giữa các host'],
        ['Underlay có phải biết về pod không', 'Có, trừ khi mọi host chung một subnet', 'Không'],
        ['Chi phí mỗi gói', 'Không có', '50 byte trên IPv4, 70 byte trên IPv6, cộng thời gian CPU để đóng gói'],
        ['Dựng bằng gì', 'Static route trong một subnet (flannel `host-gw`), BGP với switch (Calico, Cilium), bảng định tuyến của cloud', 'Một thiết bị tunnel trên mỗi host và một bảng cho biết ai ở đâu'],
        ['Thấy gì trên đường truyền', 'Địa chỉ của pod', 'Địa chỉ của host, UDP 4789 hoặc 8472'],
        ['Hợp với', 'Mạng do bạn kiểm soát; cần thông lượng cao nhất', 'Mạng bạn không kiểm soát, hoặc không thể thay đổi trong tuần này'],
      ],
    },
    {
      type: 'p',
      text: 'Dạng kết hợp rất phổ biến. Calico gọi nó là `CrossSubnet`, flannel gọi là `DirectRouting`: các host cùng subnet nói chuyện trực tiếp, chỉ lưu lượng phải qua router mới được đóng gói. Đừng dùng NAT để né việc lựa chọn. Nếu host masquerade cả lưu lượng pod tới pod, mọi thứ vẫn chạy, nhưng bên nhận chỉ thấy địa chỉ của host. Log mất ý nghĩa, và một network policy chỉ cho phép `web` không còn gì để so khớp.',
    },
    { type: 'heading', text: 'VXLAN: một frame Ethernet nằm trong một gói UDP' },
    {
      type: 'stack',
      title: 'Một gói của pod trên đường truyền giữa hai host, qua IPv4',
      layers: [
        { label: 'Ethernet ngoài, 14 byte', detail: 'Từ host tới host hoặc tới router. Không tính vào MTU', tone: 'muted' },
        { label: 'IPv4 ngoài, 20 byte', detail: '192.168.10.21 → 192.168.10.22', tone: 'accent' },
        { label: 'UDP, 8 byte', detail: 'Cổng đích 4789, cổng nguồn = giá trị băm của luồng bên trong', tone: 'accent' },
        { label: 'VXLAN, 8 byte', detail: 'VNI 42', tone: 'warn' },
        { label: 'Ethernet trong, 14 byte', detail: 'Địa chỉ MAC của hai thiết bị VXLAN, hoặc của các pod', tone: 'primary' },
        { label: 'Gói IPv4 bên trong', detail: '10.244.1.10 → 10.244.2.20, tối đa 1450 byte nếu underlay chở 1500', tone: 'good' },
      ],
    },
    {
      type: 'bitfield',
      title: 'Header VXLAN (RFC 7348)',
      width: 32,
      fields: [
        { label: 'Cờ (I = VNI hợp lệ)', bits: 8, tone: 'warn' },
        { label: 'Dự trữ', bits: 24, tone: 'muted' },
        { label: 'VNI: VXLAN network identifier', bits: 24, tone: 'primary' },
        { label: 'Dự trữ', bits: 8, tone: 'muted' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'VNI', definition: 'Số hiệu của mạng ảo. Nó dài 24 bit, nên có khoảng 16 triệu mạng, so với 4.094 VLAN dùng được. Frame thuộc các VNI khác nhau không bao giờ lẫn vào nhau.' },
        { term: 'VTEP', definition: 'VXLAN tunnel endpoint: nơi đóng gói và mở gói. Trên Linux, đó là một thiết bị loại `vxlan` mang địa chỉ của host.' },
        { term: 'Cổng đích UDP', definition: '**4789** là số do IANA cấp. Linux có trước lần cấp số này và dùng **8472** nếu bạn không đặt `dstport`. Calico dùng 4789; flannel và Cilium dùng 8472. Firewall của bạn phải cho phép đúng cổng, theo cả hai chiều.' },
        { term: 'Cổng nguồn UDP', definition: 'Giá trị băm từ các địa chỉ và cổng bên trong. Địa chỉ bên ngoài giống hệt nhau cho mọi pod trên hai host, nên nếu không có mẹo này, switch có nhiều đường ngang nhau sẽ gửi tất cả vào một đường.' },
      ],
    },
    { type: 'heading', text: 'Host nào? Các mục chuyển tiếp' },
    {
      type: 'p',
      text: 'Thiết bị VXLAN không phải sợi cáp có một đầu xa duy nhất. Nó giống một switch có hàng nghìn cổng, mỗi cổng là một host ở xa. Vì vậy nó cần một bảng chuyển tiếp (FDB), giống hệt bridge trong bài đầu tiên, nhưng mỗi mục nói “địa chỉ MAC này nằm sau **host** 192.168.10.22” thay vì “sau cổng số 3”. Có ba cách để điền bảng này:',
    },
    {
      type: 'list',
      items: [
        '**Phát tràn rồi học, qua multicast.** Mọi VTEP gia nhập một multicast group. Frame có đích chưa biết và ARP request được gửi vào group, và câu trả lời dạy cho bên gửi. Đây là cách trong RFC gốc. Nó cần một mạng có định tuyến multicast, mà phần lớn trung tâm dữ liệu và cloud không có.',
        '**Phát tràn rồi học, qua một danh sách.** Mục cho địa chỉ MAC `00:00:00:00:00:00` là mặc định, và có thể có nhiều mục như vậy. Kernel gửi một bản sao của mỗi frame chưa biết đích tới từng host trong danh sách. Không cần multicast, nhưng mỗi câu hỏi tốn số gói bằng đúng số host bạn có.',
        '**Ghi sẵn.** Một agent trên mỗi host hỏi control plane (Kubernetes API, etcd, hoặc BGP với EVPN) xem pod nào ở đâu, rồi tự ghi các mục đó. Việc tự học bị tắt. Không có gì bị phát tràn. Các mạng container làm theo cách này.',
      ],
    },
    {
      type: 'code',
      title: 'Những gì agent làm trên node-a cho một host khác, viết bằng tay',
      code: [
        'ip link add vxlan1 type vxlan id 42 dev eth0 local 192.168.10.21 dstport 4789 nolearning',
        'ip addr add 10.244.1.0/32 dev vxlan1',
        'ip link set vxlan1 up',
        '',
        '# 1. route: các pod của node-b nằm sau thiết bị VXLAN của node-b',
        'ip route add 10.244.2.0/24 via 10.244.2.0 dev vxlan1 onlink',
        '# 2. neighbour: địa chỉ MAC của thiết bị đó, để không ai phải hỏi bằng ARP',
        'ip neigh add 10.244.2.0 lladdr 02:42:0a:f4:02:00 dev vxlan1 nud permanent',
        '# 3. FDB: host vật lý nơi địa chỉ MAC này đang ở',
        'bridge fdb append 02:42:0a:f4:02:00 dev vxlan1 dst 192.168.10.22',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Ba mục cho mỗi **host**, thay vì một mục cho mỗi pod, giữ cho các bảng luôn nhỏ: một pod mới trên node-b không làm node-a thay đổi gì. Điểm yếu đã dời chỗ. Một mục tự học mà sai thì sẽ tự biến mất, vì Linux quên nó sau 300 giây không có lưu lượng. Một mục ghi sẵn mà sai thì cứ sai cho tới khi có ai sửa. Nếu agent bị treo đúng lúc một host được thay, gói tin đi tới một địa chỉ không còn tồn tại, trong khi bảng nào trông cũng đầy đủ.',
    },
    { type: 'heading', text: 'MTU: 50 byte đó lấy từ chính gói của bạn' },
    {
      type: 'p',
      text: 'MTU của underlay áp dụng cho gói bên ngoài, nên pod nhận **1500 − 50 = 1450**. Với jumbo frame thì là 8.950, còn trên cloud thì giá trị ban đầu thường không phải 1500 cũng không phải 9000, nên hãy nhìn `eth0`. RFC nói VTEP không được phân mảnh, và nó được phép lặng lẽ bỏ các fragment nhận được. Trong thực tế có ba trường hợp. Nếu host định tuyến gói của pod vào tunnel, nó trả lời gói quá lớn bằng ICMP “fragmentation needed”, và Path MTU Discovery (xem Cổng thành OSI) sẽ chữa được, miễn là không ai lọc mất thông điệp đó. Nếu một bridge thuần nối pod với tunnel, bridge bỏ frame mà không nói một lời. Còn nếu một **switch** trên đường có giới hạn nhỏ hơn mức các host vẫn tưởng, thì cũng không ai lên tiếng được. Triệu chứng luôn giống nhau: câu trả lời nhỏ tới nơi, câu trả lời lớn bị treo.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'MTU được đặt lúc pod khởi động',
      text: 'Phần lớn plugin tính MTU của pod từ interface của host khi agent khởi động. Nếu bạn thêm một tunnel thứ hai, như WireGuard giữa các node, hoặc chuyển sang host có MTU khác, hãy kiểm tra giá trị đã tính. Sau khi đổi, phải khởi động lại các pod: interface của pod đang chạy giữ nguyên con số cũ. Mọi host và mọi cổng switch giữa chúng cần cùng một MTU cho underlay, và chỉ một cổng bị quên là đủ làm hỏng các gói lớn của cả một rack.',
    },
    { type: 'heading', text: 'Checksum và offload: đừng tin lần bắt gói đầu tiên' },
    {
      type: 'p',
      text: 'Tính checksum cho từng gói rất tốn kém, nên kernel để trường này dang dở cho card mạng làm nốt, kể cả với gói bên trong nếu card hiểu VXLAN. Điều đó dẫn tới hai hệ quả. Thứ nhất, bắt gói trên host **gửi** bằng `tcpdump -vv` sẽ hiện `cksum … (incorrect)`, vì gói được chụp trước khi card làm xong việc. Chuyện này bình thường. Thứ hai, khi driver, card mạng ảo hoặc phần mã NAT làm sai, gói thật sự rời đi với checksum hỏng. Host nhận sẽ bỏ nó mà ứng dụng không để lại dấu vết gì: `UdpInCsumErrors` trong `nstat` tăng lên, và lần bắt gói **ở bên nhận** ghi `bad udp cksum`. Cách thử thường dùng là `ethtool -K vxlan1 tx-checksum-ip-generic off`. Nếu nhờ vậy mà hết lỗi, hãy giữ nó làm giải pháp tạm và cập nhật kernel hoặc driver.',
    },
    { type: 'heading', text: 'Datapath eBPF thay thế những gì' },
    {
      type: 'p',
      text: '**eBPF** cho phép một chương trình chạy bên trong kernel tại những điểm đã định, sau khi được kiểm tra an toàn lúc nạp. Cilium và chế độ eBPF của Calico gắn các chương trình như vậy vào interface của host và pod. Chúng tra pod và service trong các eBPF map, còn policy thì kiểm tra trong map hoặc bằng mã đã biên dịch, thay vì đi dọc các chain iptables, và có thể giao gói thẳng tới đúng interface. Cách này thay cho kube-proxy, phần lớn netfilter, và thường cả bridge. Nó **không** thay underlay: giữa các host vẫn là một tunnel (VXLAN hoặc Geneve) hoặc một route, với đúng phép tính MTU đó. Thứ thay đổi với bạn là hộp đồ nghề. Gói được một chương trình chuyển hướng sẽ không đi qua những chain và thiết bị mà nó bỏ qua, nên một bộ đếm iptables bằng 0 hay một lần bắt gói trống trên một interface không còn chứng minh được gì. Hãy hỏi thẳng datapath: `bpftool net show` liệt kê các chương trình, `hubble observe --verdict DROPPED` cho xem các gói Cilium đã bỏ kèm lý do.',
    },
    { type: 'heading', text: 'Gỡ lỗi: hai host, bốn lần bắt gói' },
    {
      type: 'code',
      title: 'Cùng một kết nối nhìn từ bên ngoài và bên trong (tcpdump hiểu cổng 4789)',
      code: [
        'node-a# tcpdump -ni eth0 udp port 4789 and host 192.168.10.22',
        'IP 192.168.10.21.53219 > 192.168.10.22.4789: VXLAN, flags [I] (0x08), vni 42',
        'IP 10.244.1.10.40112 > 10.244.2.20.8080: Flags [S], seq 1093021, win 64860, length 0',
        '',
        'node-a# tcpdump -ni vxlan1 host 10.244.2.20',
        'IP 10.244.1.10.40112 > 10.244.2.20.8080: Flags [S], seq 1093021, win 64860, length 0',
        '',
        '# cổng 8472: phải nói cho tcpdump biết nó đang nhìn gì',
        'node-a# tcpdump -ni eth0 -T vxlan udp port 8472',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Thấy lần cuối ở', 'Cần xem gì', 'Lệnh'],
      rows: [
        ['`vxlan1` trên node-a, nhưng không ở `eth0`', 'Thiếu mục FDB, hoặc không có route tới host kia', '`bridge fdb show dev vxlan1`, `ip route get 192.168.10.22`'],
        ['`eth0` trên node-a, không bao giờ ở node-b', '`dst` trong FDB sai, firewall, hoặc gói quá lớn', 'So gói nhỏ với gói lớn; so `dst` với `ip addr` trên node-b'],
        ['`eth0` trên node-b, nhưng không ở `vxlan1`', 'Khác VNI hoặc khác cổng, hoặc checksum hỏng', '`ip -d link show vxlan1` trên **cả hai** host, `nstat -az UdpInCsumErrors`'],
        ['`vxlan1` trên node-b, nhưng không vào tới pod', 'Lỗi cục bộ: route, forwarding, policy', 'Bảng trong bài học đầu tiên'],
        ['Request tới nơi, câu trả lời thì không', 'Vẫn các câu hỏi đó, bắt đầu từ node-b', 'Tất cả những lệnh trên, theo chiều ngược lại'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Overlay phân tách chứ không bảo vệ',
      text: 'VXLAN không có xác thực, cũng không có mã hoá. Bất kỳ ai gửi được UDP tới cổng 4789 của một node đều có thể chèn frame vào mạng pod với địa chỉ nguồn tuỳ ý. Chỉ cho phép cổng này giữa các node, không bao giờ mở ra bên ngoài, và hãy mã hoá giữa các node (WireGuard hoặc IPsec, phần lớn plugin đều có) khi underlay không chỉ của riêng bạn. Các mô hình trong toà nhà này bỏ qua Geneve, underlay IPv6 và phần cứng của offload.',
    },
  ],
  check: [
    {
      question: 'Underlay chở 1500 byte. Bạn đặt MTU của pod là 1500, bằng đúng các host. Chuyện gì xảy ra với lưu lượng VXLAN giữa hai host?',
      options: [
        'Không có gì: card mạng tự chia nhỏ các gói lớn',
        'Gói nhỏ đi lọt; gói cỡ đầy đủ thành 1550 byte ở bên ngoài và không vừa',
        'Mất mọi gói, vì các giá trị MTU bắt buộc phải khác nhau',
        'Tunnel chuyển sang dùng TCP',
      ],
      answer: 1,
      explanation: 'VXLAN trên IPv4 thêm 50 byte vào mỗi gói bên trong. Underlay đo gói bên ngoài, nên gói bên trong chỉ được dài tối đa 1450 byte.',
    },
    {
      question: 'Pod trên một host nhất định không tới được từ node-a, nhưng từ mọi host khác thì được. Trên node-a, route, neighbour và mục FDB cho host đó đều có đủ. Bạn kiểm tra gì tiếp theo?',
      options: [
        'Địa chỉ `dst` trong mục FDB có còn là địa chỉ của host đó không',
        'Định tuyến multicast đã bật trên các switch chưa',
        'Pod trên host đó có đủ bộ nhớ không',
        'VNI có lớn hơn 4.094 không',
      ],
      answer: 0,
      explanation: 'Một mục có thể tồn tại mà vẫn sai, chẳng hạn sau khi host bị thay. Các mục ghi sẵn không hết hạn. Multicast không liên quan khi các mục được ghi sẵn, và VNI được phép dài tới 24 bit.',
    },
    {
      question: 'Vì sao kernel dùng giá trị băm của luồng bên trong làm cổng nguồn UDP bên ngoài?',
      options: ['Để tunnel khó bị tấn công hơn', 'Để bên nhận biết gói dành cho pod nào', 'Vì cổng 4789 chỉ được dùng cho một kết nối', 'Để switch có nhiều đường ngang nhau rải được các luồng giữa cùng hai host'],
      answer: 3,
      explanation: 'Địa chỉ bên ngoài và cổng đích giống hệt nhau cho mọi pod trên hai host. Chỉ cổng nguồn khác nhau giữa các luồng, và equal-cost multipath băm theo nó. VNI cùng các header bên trong mới cho bên nhận biết gói thuộc về đâu.',
    },
    {
      question: '`tcpdump -vv` trên host gửi báo checksum sai ở nhiều gói, trong khi ứng dụng vẫn chạy. Điều đó có nghĩa gì?',
      options: ['Cáp mạng bị hỏng', 'Bên nhận bỏ qua checksum', 'Bình thường: card điền checksum sau điểm bắt gói', 'VXLAN đã làm hỏng header bên trong'],
      answer: 2,
      explanation: 'Với checksum offload, lần bắt gói thấy gói tin trước khi card hoàn tất nó. Chỉ khi checksum sai xuất hiện trong lần bắt gói ở bên nhận thì mới là dấu hiệu của lỗi thật.',
    },
  ],
};
