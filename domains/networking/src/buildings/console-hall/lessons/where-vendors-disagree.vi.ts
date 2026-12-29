import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Chuẩn quy định cách nói chuyện, không quy định điểm xuất phát' },
    {
      type: 'p',
      text: 'Hai thiết bị khác hãng theo cùng một chuẩn, cấu hình hai bên nhìn đều đúng, vậy mà vẫn không chạy. Gần như lần nào lỗi cũng nằm ở thứ **không ai viết ra**: giá trị mặc định. Mỗi hãng chọn mặc định riêng, và cấu hình chỉ hiện những gì khác với mặc định của chính thiết bị đó. Vậy nên dòng có thể giải thích mọi chuyện lại không xuất hiện trên màn hình nào.',
    },
    { type: 'heading', text: 'Trunk: tất cả hoặc không gì cả' },
    {
      type: 'table',
      head: ['Trunk mới, chưa có danh sách VLAN', 'chở'],
      rows: [
        ['Cisco IOS XE', 'mọi VLAN có trên switch'],
        ['Huawei VRP', 'chỉ VLAN 1, cho tới khi có `port trunk allow-pass vlan`'],
        ['Juniper Junos', 'không gì cả, cho tới khi có `vlan members`'],
        ['MikroTik RouterOS', 'khi bật VLAN filtering, chỉ những gì bảng VLAN của bridge ghi là tagged'],
      ],
    },
    {
      type: 'p',
      text: 'Cảnh thường gặp: đường uplink sáng xanh, địa chỉ quản trị ở VLAN 1 vẫn trả lời, còn mọi phòng ban đều mất mạng. Bên cho qua tất cả cũng không giúp được gì. Một VLAN phải được cho phép ở **cả hai** đầu.',
    },
    { type: 'heading', text: 'Nhiều sợi cáp dùng như một' },
    {
      type: 'p',
      text: 'Với **LACP**, hai đầu thoả thuận với nhau về bó cáp trước. Không có LACP thì mỗi bên cứ tự tin là có. Cisco nói LACP khi dùng `mode active`, còn `mode on` nghĩa là không dùng giao thức nào. Huawei mặc định không dùng giao thức, cho tới khi bạn gõ `mode lacp`. Nếu một bên hỏi mà bên kia không bao giờ trả lời, bên hỏi sẽ ngừng dùng các cổng của mình, còn bên kia vẫn cứ gửi vào khoảng không.',
    },
    {
      type: 'table',
      head: ['Cisco', 'Huawei', 'Kết quả'],
      rows: [
        ['`mode active`', '`mode lacp`', 'thành bó, và cắm nhầm cáp là phát hiện được'],
        ['`mode on`', '`mode manual load-balance`', 'thành bó, nhưng có nhầm cũng không ai biết'],
        ['`mode active`', '`mode manual load-balance`', 'bên Cisco treo cổng (suspended), không có kết nối'],
      ],
    },
    { type: 'heading', text: 'Spanning Tree: một cây hay nhiều cây' },
    {
      type: 'p',
      text: 'Mặc định Cisco dựng **mỗi VLAN một cây**, và cộng số VLAN vào priority: 4096 ở VLAN 10 được gửi đi thành 4106. Huawei và Juniper dùng giao thức chuẩn với một cây cho tất cả. Hai kiểu chỉ gặp nhau ở một chỗ: cây của VLAN 1. Muốn con Cisco làm root cho các thiết bị khác thì priority của nó ở VLAN 1 mới là thứ quyết định. Một switch cũ có priority thấp, cắm vào bất cứ đâu, cũng chiếm quyền cả toà nhà theo đúng cách đó.',
    },
    { type: 'heading', text: 'OSPF: trạng thái cho biết cần so cái gì' },
    {
      type: 'sequence',
      title: 'Hai hàng xóm kết thân như thế nào',
      actors: ['Router A', 'Router B'],
      messages: [
        { from: 0, to: 1, label: 'Hello: area, mask, timer', note: 'không thấy hàng xóm? một trong số này khác nhau' },
        { from: 1, to: 0, label: 'Hello, tôi thấy bạn rồi', note: '2-Way' },
        { from: 0, to: 1, label: 'mục lục của tôi, MTU của tôi', note: 'ExStart: MTU khác nhau' },
        { from: 1, to: 0, label: 'những phần tôi còn thiếu', note: 'Loading' },
        { from: 0, to: 1, label: 'của bạn đây', note: 'Full' },
      ],
    },
    {
      type: 'p',
      text: 'MTU là một cái bẫy riêng. Cisco và Huawei tính theo gói IP: 1500. Junos tính cả header Ethernet: ở đó 1514 mới là cùng một thứ. Ai chép `mtu 1500` từ bên này sang bên kia là đã làm con Juniper nhỏ đi. Và Full chưa phải là xong: nếu một bên gọi sợi cáp là **broadcast** còn bên kia gọi là **point-to-point**, cả hai đều báo Full mà không bao giờ có route nào.',
    },
    { type: 'heading', text: 'Route nào được tin hơn' },
    {
      type: 'table',
      head: ['Số nhỏ thắng', 'Static', 'OSPF', 'BGP từ bên ngoài'],
      rows: [
        ['Cisco IOS XE', '1', '110', '20'],
        ['Huawei VRP', '60', '10', '255'],
        ['Juniper Junos', '5', '10', '170'],
        ['MikroTik RouterOS', '1', '110', '20'],
        ['FortiOS', '10', '110', '20'],
      ],
    },
    {
      type: 'p',
      text: 'Thay một con Cisco bằng một con Huawei, dịch từng dòng thật trung thành, mà lưu lượng vẫn có thể rẽ sang đường khác. Trên Cisco, static route thắng OSPF. Trên Huawei, OSPF thắng static route. Con số này không bao giờ rời khỏi thiết bị, nên không hàng xóm nào cảnh báo được cho bạn.',
    },
    { type: 'heading', text: 'Phần còn lại thì sao' },
    {
      type: 'table',
      head: ['Tới cuối danh sách', 'Gói tin không khớp dòng nào sẽ'],
      rows: [
        ['Access list của Cisco', 'bị chặn'],
        ['ACL của Huawei trong `traffic-filter`', 'được cho qua'],
        ['Firewall filter của Juniper', 'bị chặn'],
        ['Chain filter của MikroTik', 'được cho qua'],
        ['Policy của FortiGate', 'bị chặn'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Dịch từng dòng, và để ngỏ cửa',
      text: 'Một danh sách Cisco cho phép ba thứ thì cũng cấm mọi thứ còn lại mà không nói ra. Cũng ba dòng đó trên Huawei hay MikroTik thì chẳng cấm gì cả. Hãy tự viết dòng cuối cùng, trên mọi thiết bị, kể cả ở nơi không bắt buộc.',
    },
    { type: 'heading', text: 'Gateway dùng chung và tunnel' },
    {
      type: 'p',
      text: 'Hai router có thể dùng chung một địa chỉ gateway, để một con chết thì vẫn còn con kia. **HSRP** là giao thức riêng của Cisco, **VRRP** là chuẩn chung. Nếu một bên nói HSRP còn bên kia nói VRRP thì không ai nghe thấy ai, và cả hai cùng trả lời cho một địa chỉ. Tunnel IPsec có danh sách dài nhất: phiên bản, mã hoá, hash, nhóm, khoá, rồi tới các mạng hai bên phải là ảnh soi gương của nhau. FortiGate gọi là nhóm 14, MikroTik gọi là `modp2048`, và cả hai là một.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Đừng cãi, hãy so',
      text: 'Khi cả hai bên đều nói “bên tôi đúng”, thường thì cả hai đều nói thật. Hãy đặt kết quả hiển thị của hai thiết bị cạnh nhau, chứ không phải cấu hình. Cấu hình cho thấy ai đó đã gõ gì. Kết quả hiển thị cho thấy thiết bị đang tin điều gì, kể cả các giá trị mặc định.',
    },
  ],
  check: [
    {
      question: 'Một switch Huawei mới được nối vào Cisco. Đường nối sáng, VLAN 1 chạy, VLAN 10 và 20 thì không. Trên Huawei, cổng đó chỉ có `port link-type trunk`. Còn thiếu gì?',
      options: ['Native VLAN trên Cisco', '`port trunk allow-pass vlan 10 20` trên Huawei', 'Khởi động lại cả hai switch', 'LACP'],
      answer: 1,
      explanation: 'Trunk của Huawei chỉ chở VLAN 1 cho tới khi được bảo khác đi. Cisco cho mọi VLAN qua, nhưng một đầu mở thì chưa đủ.',
    },
    {
      question: 'OSPF giữa Juniper và Cisco kẹt ở ExStart. Ping với gói nhỏ vẫn chạy. Bạn so cái gì trước tiên?',
      options: ['Mật khẩu của quản trị viên', 'Router ID của mọi router khác', 'Số lượng VLAN', 'MTU, và cách mỗi bên tính MTU'],
      answer: 3,
      explanation: 'Ở ExStart, các router nói cho nhau MTU của mình. Junos tính cả header Ethernet còn Cisco thì không, nên 1514 trên Juniper bằng 1500 trên Cisco. Area, mask và timer đều đã đúng, nếu không hai bên còn chưa thành hàng xóm.',
    },
    {
      question: 'Một con Cisco có cả static route và route OSPF tới cùng một mạng, nay được thay bằng Huawei. Mọi dòng đều đã được dịch. Sau đó lưu lượng đi đường nào?',
      options: ['Route OSPF, vì 10 thắng 60', 'Static route, như trước', 'Cả hai, mỗi bên một nửa', 'Không đường nào, hai route triệt tiêu nhau'],
      answer: 0,
      explanation: 'Trên Cisco, static (1) thắng OSPF (110). Trên Huawei, OSPF (10) thắng static (60). Muốn giữ cách chạy cũ, hãy đặt preference của static route nhỏ hơn 10.',
    },
    {
      question: 'Một access list có ba dòng `permit` được chuyển từ Cisco sang `traffic-filter` của Huawei. Điều gì thay đổi?',
      options: ['Không có gì', 'Giờ mọi thứ đều bị chặn', 'Những gì không khớp dòng nào trong ba dòng giờ lại được cho qua', 'Danh sách tác dụng theo chiều ngược lại'],
      answer: 2,
      explanation: 'Cisco chặn những gì không khớp dòng nào. Huawei thì cho qua khi dùng trong `traffic-filter`. Thêm một dòng cuối cấm tất cả thì hai bên sẽ chạy giống nhau.',
    },
  ],
};
