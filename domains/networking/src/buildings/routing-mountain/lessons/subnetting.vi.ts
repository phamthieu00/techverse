import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: '32 bit, chia làm hai phần' },
    {
      type: 'p',
      text: 'Địa chỉ IPv4 là một số 32 bit, viết thành bốn byte ở dạng thập phân. **Độ dài prefix** (tiền tố) đứng sau dấu gạch chéo cho biết bao nhiêu bit đầu dùng để gọi tên **mạng**; các bit còn lại gọi tên một **host** trong mạng đó. Trong `192.168.10.20/24`, 24 bit đầu (`192.168.10`) là phần mạng và 8 bit cuối (`20`) là phần host. **Netmask** là cùng thông tin ấy viết dưới dạng địa chỉ: 24 bit 1 nối với 8 bit 0 cho ra `255.255.255.0`.',
    },
    {
      type: 'bitfield',
      title: '192.168.10.20/24: 24 bit mạng, 8 bit host',
      width: 32,
      fields: [
        { label: '192 = 11000000', bits: 8, tone: 'primary' },
        { label: '168 = 10101000', bits: 8, tone: 'primary' },
        { label: '10 = 00001010', bits: 8, tone: 'primary' },
        { label: '20 = 00010100', bits: 8, tone: 'accent' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Địa chỉ mạng (network address)', definition: 'Mọi bit host bằng 0: `192.168.10.0`. Nó gọi tên chính subnet và không được gán cho host nào.' },
        { term: 'Địa chỉ broadcast', definition: 'Mọi bit host bằng 1: `192.168.10.255`. Gói tin gửi tới đây sẽ đến mọi host trong subnet.' },
        { term: 'Số host dùng được', definition: '2^(32 − prefix) − 2. Một /24 có 2^8 = 256 địa chỉ, trong đó 254 địa chỉ dùng được: từ `.1` đến `.254`.' },
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Hai ngoại lệ',
      text: 'Một **/31** chỉ có hai địa chỉ và cả hai đều dùng được: nó dành cho liên kết điểm-điểm giữa hai router, nơi mà địa chỉ mạng và địa chỉ broadcast chỉ gây lãng phí. Một **/32** là đúng một địa chỉ: một host duy nhất, thường gặp trong host route và luật firewall.',
    },
    { type: 'heading', text: 'Ví dụ: chia thành bốn subnet /26' },
    {
      type: 'p',
      text: 'Giả sử cần chia `192.168.10.0/24` thành bốn mạng riêng biệt. Bốn subnet cần thêm 2 bit cho phần mạng (2² = 4), nên prefix tăng từ /24 lên **/26** và mask trở thành `255.255.255.192`. Còn lại sáu bit host: 2⁶ = 64 địa chỉ mỗi subnet, trong đó 62 địa chỉ dùng được. Vì vậy các subnet bắt đầu ở những bội số của 64.',
    },
    {
      type: 'bitfield',
      title: 'Byte cuối của 192.168.10.70/26: 2 bit subnet chọn khối, còn lại 6 bit host',
      width: 8,
      fields: [
        { label: 'subnet: 01', bits: 2, tone: 'warn' },
        { label: 'host: 000110', bits: 6, tone: 'accent' },
      ],
    },
    {
      type: 'table',
      head: ['Mạng', 'Host đầu tiên', 'Host cuối cùng', 'Broadcast'],
      rows: [
        ['`192.168.10.0/26`', '`192.168.10.1`', '`192.168.10.62`', '`192.168.10.63`'],
        ['`192.168.10.64/26`', '`192.168.10.65`', '`192.168.10.126`', '`192.168.10.127`'],
        ['`192.168.10.128/26`', '`192.168.10.129`', '`192.168.10.190`', '`192.168.10.191`'],
        ['`192.168.10.192/26`', '`192.168.10.193`', '`192.168.10.254`', '`192.168.10.255`'],
      ],
    },
    { type: 'heading', text: 'Cùng mạng hay khác mạng? Quyết định đứng sau mọi gói tin' },
    {
      type: 'p',
      text: 'Trước khi gửi bất cứ thứ gì, host áp mask của chính nó lên địa chỉ đích rồi so kết quả với mạng của mình. Nếu **trùng nhau**, đích nằm trong cùng subnet: host dùng **ARP** để tìm địa chỉ MAC của đích và chuyển frame trực tiếp. Nếu **khác nhau**, host không tự tìm cách tới đích. Nó dùng ARP để tìm địa chỉ MAC của **default gateway** và giao frame cho gateway. Địa chỉ IP đích trong gói tin thì giống nhau ở cả hai trường hợp.',
    },
    {
      type: 'list',
      items: [
        'Laptop `192.168.10.20/24` gửi tới `192.168.10.77`: cả hai cùng thuộc `192.168.10.0/24`, nên laptop hỏi `192.168.10.77` bằng ARP và chuyển trực tiếp.',
        'Laptop gửi tới `198.51.100.80`: khác mạng, nên frame đi tới gateway `192.168.10.1`.',
        'Vẫn laptop ấy nhưng cấu hình nhầm thành /26: mạng của nó giờ là `192.168.10.0/26`, nên `192.168.10.77` trông như ở xa và bị gửi sang gateway. Mask sai chỉ làm hỏng một số đích, và chính điều đó khiến lỗi này khó phát hiện.',
      ],
    },
    { type: 'heading', text: 'Dải địa chỉ riêng, NAT và CIDR' },
    {
      type: 'list',
      items: [
        '`10.0.0.0/8`: từ `10.0.0.0` đến `10.255.255.255`, khoảng 16,7 triệu địa chỉ.',
        '`172.16.0.0/12`: từ `172.16.0.0` đến `172.31.255.255`, khoảng 1 triệu địa chỉ.',
        '`192.168.0.0/16`: từ `192.168.0.0` đến `192.168.255.255`, 65.536 địa chỉ.',
      ],
    },
    {
      type: 'p',
      text: 'Ba dải này (RFC 1918) là địa chỉ **riêng** (private): ai cũng được dùng, và các router trên Internet không định tuyến chúng. Điều đó cũng có nghĩa là một gói trả lời từ Internet sẽ không bao giờ tìm được đường về `192.168.10.20`. IPv4 chỉ có khoảng 4,3 tỷ địa chỉ, ít hơn nhiều so với số thiết bị, nên cả một mạng dùng chung một địa chỉ công cộng nhờ **NAT**: router biên đổi địa chỉ nguồn của gói tin đi ra thành địa chỉ công cộng của nó là `203.0.113.10`, ghi nhớ ánh xạ đó và đổi ngược lại cho các gói trả lời.',
    },
    {
      type: 'p',
      text: '**CIDR** chính là cách viết dùng suốt bài này: một địa chỉ, một dấu gạch chéo và một độ dài prefix bất kỳ, thay cho các lớp A, B, C cố định của Internet thời kỳ đầu. Nó còn cho phép **gộp** (aggregate) các khối liền kề: những router khác không cần bốn route cho bốn mạng /26 ở trên, chỉ một route tới `192.168.10.0/24` là bao trọn tất cả.',
    },
  ],
  check: [
    {
      question: 'Một host được cấu hình 192.168.10.70/26 muốn gửi gói tin tới 192.168.10.130. Nó sẽ làm gì?',
      options: [
        'Hỏi địa chỉ MAC của 192.168.10.130 bằng ARP rồi chuyển trực tiếp',
        'Gửi gói tin tới địa chỉ broadcast 192.168.10.255',
        'Giao gói tin cho default gateway, vì đích nằm ở subnet khác',
        'Huỷ gói tin, vì địa chỉ nằm ngoài subnet của nó',
      ],
      answer: 2,
      explanation: 'Với /26, host này thuộc 192.168.10.64/26 (host từ .65 đến .126). Địa chỉ 192.168.10.130 thuộc 192.168.10.128/26, nên không nằm cùng mạng. Host phân giải địa chỉ MAC của gateway và để router chuyển tiếp gói tin.',
    },
    {
      question: 'Bạn cần một subnet cho 50 server. Prefix dài nhất (subnet nhỏ nhất) chứa đủ là gì?',
      options: ['/27', '/26', '/25', '/24'],
      answer: 1,
      explanation: 'Một /27 còn 5 bit host: 32 địa chỉ, 30 dùng được, không đủ. Một /26 còn 6 bit host: 64 địa chỉ trừ đi địa chỉ mạng và địa chỉ broadcast còn 62 host dùng được. /25 và /24 cũng chứa đủ nhưng lãng phí địa chỉ.',
    },
    {
      question: 'Địa chỉ broadcast của subnet chứa 192.168.10.100/26 là gì?',
      options: ['192.168.10.127', '192.168.10.255', '192.168.10.128', '192.168.10.63'],
      answer: 0,
      explanation: 'Các khối /26 bắt đầu ở 0, 64, 128 và 192. Địa chỉ .100 rơi vào khối bắt đầu từ .64, kéo dài đến .127. Địa chỉ cuối cùng của một khối có mọi bit host bằng 1 và chính là địa chỉ broadcast.',
    },
    {
      question: 'Laptop 192.168.10.20 mở kết nối tới 198.51.100.80, và server thấy địa chỉ nguồn là 203.0.113.10. Vì sao?',
      options: [
        'Server đoán địa chỉ đó từ truy vấn DNS',
        'Laptop có hai địa chỉ và đã chọn địa chỉ công cộng',
        'TCP thay địa chỉ riêng trong quá trình bắt tay ba bước',
        'Router biên đã thực hiện NAT: địa chỉ riêng không định tuyến được trên Internet, nên nó thay bằng địa chỉ công cộng của chính nó',
      ],
      answer: 3,
      explanation: 'Một gói trả lời gửi về 192.168.10.20 sẽ không bao giờ được định tuyến ngược qua Internet. Router biên đổi địa chỉ nguồn thành địa chỉ công cộng của nó, ghi lại ánh xạ, rồi dịch các gói trả lời về lại cho laptop.',
    },
  ],
};
