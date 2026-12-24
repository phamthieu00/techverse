import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Là địa chỉ, không phải bảng tên' },
    {
      type: 'p',
      text: '**Địa chỉ IP** cho biết một máy đang ở đâu trong mạng, để gói tin tìm được tới nơi. Nó giống địa chỉ nhà: chuyển nhà thì có địa chỉ mới. Mỗi card mạng còn có một **địa chỉ MAC** được đặt từ nhà máy. Địa chỉ này giống dấu vân tay: đi đâu cũng vậy, và nó không nói gì về chỗ bạn đang ở. Mạng cần cả hai. Địa chỉ IP đưa gói tin tới đúng mạng, địa chỉ MAC đưa nó tới đúng máy trong mạng đó.',
    },
    {
      type: 'table',
      head: ['', 'Địa chỉ IP', 'Địa chỉ MAC'],
      rows: [
        ['Ví dụ', '`192.168.10.21`', '`02:00:0a:00:0a:01`'],
        ['Ai đặt', 'mạng, qua DHCP hoặc gõ tay', 'nhà sản xuất'],
        ['Khi bạn đổi mạng', 'thay đổi', 'giữ nguyên'],
        ['Ai đọc nó', 'router', 'switch'],
        ['Được biết tới đâu', 'tới bất cứ đâu gói tin đi được', 'chỉ trong mạng của chính nó'],
      ],
    },
    { type: 'heading', text: 'Đọc 192.168.10.21 như thế nào' },
    {
      type: 'p',
      text: 'Địa chỉ IPv4 là một con số dài 32 bit. Không ai đọc nổi con số như thế, nên người ta viết nó thành bốn số từ 0 đến 255. Phần đầu là tên của **mạng**, phần còn lại là tên của **máy** trong mạng đó. Cắt ở đâu thì **subnet mask** cho biết: `255.255.255.0`, viết gọn là `/24`, nghĩa là 24 bit đầu thuộc về mạng.',
    },
    {
      type: 'bitfield',
      title: '192.168.10.21 với mask 255.255.255.0 (/24)',
      width: 32,
      fields: [
        { label: 'Mạng: 192.168.10', bits: 24, tone: 'primary' },
        { label: 'Máy: 21', bits: 8, tone: 'accent' },
      ],
    },
    {
      type: 'list',
      items: [
        '`192.168.10.0` là tên của chính mạng đó.',
        '`192.168.10.1` đến `192.168.10.254` dành cho các máy. Theo thói quen, router lấy số đầu tiên.',
        '`192.168.10.255` tới được tất cả mọi máy trong mạng này.',
      ],
    },
    { type: 'heading', text: 'Câu hỏi trước mỗi gói tin' },
    {
      type: 'p',
      text: 'Trước khi gửi bất cứ thứ gì, máy tính so phần mạng của đích với phần mạng của chính nó. Giống nhau thì bên kia là hàng xóm: máy hỏi quanh để biết địa chỉ MAC (**ARP**) rồi gửi thẳng. Khác nhau thì gói tin được đưa cho **gateway**, tức là router, và router lo tiếp. Chỉ một phép so sánh này đã giải thích phần lớn những gì bạn sẽ thấy trong toà nhà này.',
    },
    {
      type: 'table',
      head: ['Từ 192.168.10.21 tới', 'Cùng mạng?', 'Khung tin đi tới'],
      rows: [
        ['`192.168.10.50`, máy in', 'có', 'thẳng tới máy in, qua switch'],
        ['`192.168.20.10`, máy chủ ngay trong tủ', 'không', 'router, `192.168.10.1`'],
        ['`198.51.100.80`, một trang web', 'không', 'router, `192.168.10.1`'],
      ],
    },
    { type: 'heading', text: 'Địa chỉ không bao giờ đi một mình' },
    {
      type: 'terms',
      items: [
        { term: 'Địa chỉ IP', definition: 'Trong mạng này tôi là ai?' },
        { term: 'Subnet mask', definition: 'Ai là hàng xóm của tôi?' },
        { term: 'Gateway', definition: 'Ai đưa gói tin của tôi ra khỏi đây?' },
        { term: 'Máy chủ DNS', definition: 'Khi chỉ biết tên, tôi hỏi ai?' },
      ],
    },
    {
      type: 'p',
      text: 'Thiếu bất kỳ thứ nào cũng sinh chuyện lạ. Không có gateway thì chỉ hàng xóm trả lời. Không có DNS thì `ping 198.51.100.80` vẫn chạy mà `www.techverse.example` không mở được. Gõ cả bốn thứ vào từng máy thì quá mất công, nên các máy tự đi xin: đó là **DHCP**. Máy in và máy chủ thường được đặt địa chỉ cố định bằng tay, vì mọi người phải tìm thấy chúng ở đúng một chỗ.',
    },
    {
      type: 'sequence',
      title: 'DHCP: bốn thông điệp cho một địa chỉ',
      actors: ['Laptop mới', 'Router (máy chủ DHCP)'],
      messages: [
        { from: 0, to: 1, label: 'Discover: có máy chủ DHCP nào không?', note: 'gửi cho tất cả, vì nó chưa biết ai' },
        { from: 1, to: 0, label: 'Offer: 192.168.10.24, gateway, DNS' },
        { from: 0, to: 1, label: 'Request: tôi lấy địa chỉ đó' },
        { from: 1, to: 0, label: 'Ack: cho bạn dùng một thời gian', note: 'gọi là lease, gắn với địa chỉ MAC' },
      ],
    },
    { type: 'heading', text: 'Bên trong là riêng, bên ngoài là chung' },
    {
      type: 'p',
      text: 'Chỉ có khoảng bốn tỷ địa chỉ IPv4, quá ít so với nhu cầu. Vì thế công ty và gia đình dùng **địa chỉ riêng** ở bên trong, và ai cũng dùng chung những dải đó: trên đời có hàng triệu máy mang địa chỉ `192.168.1.10`. Ra Internet thì những địa chỉ này vô nghĩa. Khi một gói tin rời toà nhà, router thay địa chỉ riêng bằng **địa chỉ công khai** của mình và nhớ câu trả lời sẽ thuộc về ai. Đó là **NAT**. Nhìn từ ngoài, cả văn phòng trông như một máy duy nhất: `203.0.113.10`.',
    },
    {
      type: 'table',
      head: ['Dải', 'Dùng để làm gì'],
      rows: [
        ['`10.0.0.0` đến `10.255.255.255`', 'địa chỉ riêng, thường ở công ty lớn và cloud'],
        ['`172.16.0.0` đến `172.31.255.255`', 'địa chỉ riêng'],
        ['`192.168.0.0` đến `192.168.255.255`', 'địa chỉ riêng, ở nhà và văn phòng nhỏ'],
        ['`169.254.x.x`', 'máy tự đặt khi không có máy chủ DHCP nào trả lời'],
        ['`127.0.0.1`', 'luôn là chính máy này'],
      ],
    },
    { type: 'heading', text: 'Khi có trục trặc, địa chỉ nói lên điều gì' },
    {
      type: 'table',
      head: ['Bạn thấy', 'Nghĩa là', 'Hãy xem'],
      rows: [
        ['không có địa chỉ, không có đèn', 'không có tín hiệu', 'dây, patch panel, điện'],
        ['`169.254.x.x`', 'có tín hiệu, nhưng ở đây không ai phát địa chỉ', 'VLAN của cổng, máy chủ DHCP'],
        ['địa chỉ của một mạng lạ', 'sai VLAN', 'dây đang cắm vào cổng nào'],
        ['“trùng địa chỉ IP”', 'hai máy, một địa chỉ', 'ai đó đã gõ tay một địa chỉ'],
        ['địa chỉ đúng mà chỉ hàng xóm trả lời', 'gateway sai hoặc đã chết', 'thiết lập gateway, router'],
        ['vào trang web bằng tên thì hỏng, bằng địa chỉ thì được', 'DNS', 'thiết lập DNS, máy chủ DNS'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Xem địa chỉ của chính bạn',
      text: 'Trên Windows, gõ `ipconfig` trong cửa sổ lệnh; trên Linux gõ `ip addr`; trên Mac gõ `ifconfig` hoặc xem mục Mạng trong phần cài đặt. Giờ bạn đọc được rồi: phần nào là mạng, phần nào là máy của bạn, và ai là gateway?',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Những gì bài này chưa nói tới',
      text: 'Mask có thể cắt ở những chỗ khác ngoài 8, 16 hay 24 bit: bài Chia mạng con ở Núi Định tuyến nói kỹ về chuyện đó. **IPv6** có địa chỉ dài 128 bit, đủ cho tất cả mà không cần NAT, và đang chạy song song với IPv4 ở phần lớn các mạng ngày nay. Văn phòng trong toà nhà này chỉ dùng IPv4.',
    },
  ],
  check: [
    {
      question: 'Bạn mang laptop từ văn phòng ra quán cà phê. Địa chỉ nào thay đổi?',
      options: ['Địa chỉ IP, vì nó thuộc về mạng bạn đang ở', 'Địa chỉ MAC, vì card mạng là card mới', 'Cả hai', 'Không cái nào'],
      answer: 0,
      explanation: 'Quán cà phê là một mạng khác, nên ở đó bạn nhận một địa chỉ IP khác. Địa chỉ MAC đi theo card mạng và giữ nguyên. (Điện thoại và laptop có thể dùng địa chỉ MAC ngẫu nhiên khi vào Wi-Fi để bảo vệ riêng tư, nhưng đó là lựa chọn của thiết bị, không phải của mạng.)',
    },
    {
      question: 'Một máy tính có địa chỉ `192.168.10.21` với mask `255.255.255.0`. Nó muốn tới `192.168.20.10`. Nó làm gì?',
      options: ['Gửi thẳng khung tin tới máy chủ, vì cả hai địa chỉ đều bắt đầu bằng 192.168', 'Không làm gì, địa chỉ riêng không nói chuyện với nhau được', 'Hỏi đường switch', 'Đưa gói tin cho gateway, vì 192.168.20 là một mạng khác'],
      answer: 3,
      explanation: 'Mask cho biết ba số đầu là phần mạng. `192.168.10` và `192.168.20` khác nhau, nên đó là một mạng khác, và muốn tới mạng khác thì phải qua gateway. Việc máy chủ đứng ngay trong cùng chiếc tủ không thay đổi điều gì.',
    },
    {
      question: 'Một máy tính hiện địa chỉ `169.254.17.203`. Chuyện gì đã xảy ra?',
      options: ['Nó có địa chỉ công khai', 'Nó có kết nối, nhưng không máy chủ DHCP nào trả lời nên nó tự đặt một địa chỉ', 'Dây bị đứt', 'Có máy khác đang dùng cùng địa chỉ'],
      answer: 1,
      explanation: 'Địa chỉ bắt đầu bằng 169.254 là thứ máy tự đặt cho mình khi không ai trả lời lời gọi DHCP. Nếu dây đứt thì đã không có tín hiệu và cũng không có địa chỉ nào. Thường là do cổng ở sai VLAN hoặc là cổng trunk.',
    },
    {
      question: 'Năm mươi người trong một văn phòng cùng vào một trang web. Trang web nhìn thấy địa chỉ nào?',
      options: ['Năm mươi địa chỉ riêng khác nhau', 'Địa chỉ MAC của router', 'Một địa chỉ: địa chỉ công khai của router văn phòng', 'Không địa chỉ nào, vì có NAT'],
      answer: 2,
      explanation: 'Router thay mọi địa chỉ riêng bằng địa chỉ công khai của mình. Để phân biệt các câu trả lời, nó dùng một số cổng khác nhau cho mỗi kết nối.',
    },
  ],
};
