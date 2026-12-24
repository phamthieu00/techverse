import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'TCP cam kết điều gì, và không cam kết điều gì' },
    {
      type: 'p',
      text: 'IP chỉ chuyển gói tin theo kiểu "cố gắng hết sức" (best effort): gói có thể mất, bị lặp hoặc đến sai thứ tự. **TCP** dựng lên trên đó một thứ dễ chịu hơn nhiều: một **luồng byte tin cậy, đúng thứ tự** giữa hai chương trình. Mỗi byte bạn ghi vào sẽ đi ra ở đầu bên kia đúng một lần và đúng thứ tự, nếu không thì kết nối báo lỗi. Những điều TCP **không** cam kết cũng quan trọng không kém:',
    },
    {
      type: 'list',
      items: [
        '**Không có ranh giới thông điệp.** TCP chở byte chứ không chở thông điệp. Hai lần gọi `send()` 50 byte có thể đến nơi thành một lần đọc 100 byte, hoặc thành ba lần đọc. Giao thức tầng ứng dụng phải tự đánh dấu chỗ một thông điệp kết thúc.',
        '**Không bảo đảm về thời gian.** Một segment bị mất sẽ giữ chân mọi dữ liệu phía sau cho đến khi nó được truyền lại (head-of-line blocking). Tin cậy không có nghĩa là nhanh.',
        '**Không chứng minh dữ liệu đã được xử lý.** ACK chỉ cho biết kernel phía bên kia đã nhận được byte, chứ không nói rằng ứng dụng đã đọc hay đã xử lý chúng.',
        '**Không có bảo mật.** Không có gì được mã hoá hay xác thực. Đó là việc của TLS, vốn chạy bên trên TCP.',
      ],
    },
    {
      type: 'p',
      text: 'Một **port** (cổng) là một số 16 bit định danh một socket trên máy. Server lắng nghe ở một port quen thuộc (`443` cho HTTPS); client tự chọn một **ephemeral port** tạm thời cho phía mình. Một kết nối được nhận diện bằng **4-tuple** gồm địa chỉ nguồn, port nguồn, địa chỉ đích và port đích, ví dụ `192.168.10.20:51514 → 198.51.100.80:443`. Vì cả bộ bốn mới là khoá, một port đang lắng nghe có thể phục vụ hàng nghìn kết nối cùng lúc: mỗi kết nối khác nhau ở địa chỉ hoặc port của client.',
    },
    {
      type: 'bitfield',
      title: 'Header TCP: 20 byte khi không có option. Offset (data offset) là độ dài header tính theo đơn vị word 32 bit.',
      width: 32,
      fields: [
        { label: 'Source port', bits: 16, tone: 'primary' },
        { label: 'Destination port', bits: 16, tone: 'primary' },
        { label: 'Sequence number', bits: 32, tone: 'accent' },
        { label: 'Acknowledgement number', bits: 32, tone: 'accent' },
        { label: 'Offset', bits: 4, tone: 'muted' },
        { label: 'Reserved', bits: 4, tone: 'muted' },
        { label: 'Flags', bits: 8, tone: 'warn' },
        { label: 'Window', bits: 16, tone: 'good' },
        { label: 'Checksum', bits: 16, tone: 'muted' },
        { label: 'Urgent pointer', bits: 16, tone: 'muted' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'SYN', definition: 'Synchronise. Mở kết nối và thông báo số thứ tự khởi đầu của bên gửi.' },
        { term: 'ACK', definition: 'Trường acknowledgement number có hiệu lực. Được bật trên mọi segment, trừ SYN đầu tiên.' },
        { term: 'FIN', definition: 'Bên gửi đã gửi xong. Chiều ngược lại vẫn có thể còn mở.' },
        { term: 'RST', definition: 'Reset. Huỷ ngay lập tức: không có kết nối nào như vậy, hoặc kết nối phải bị cắt ngay.' },
        { term: 'PSH', definition: 'Push. Chuyển dữ liệu lên ứng dụng ngay, không chờ thêm.' },
        { term: 'CWR, ECE, URG', definition: 'Báo hiệu tắc nghẽn (ECN) và con trỏ urgent vốn hiếm khi dùng. Ít khi cần để ý khi xử lý sự cố.' },
      ],
    },
    { type: 'heading', text: 'Số thứ tự đếm theo byte' },
    {
      type: 'p',
      text: 'Mỗi bên chọn ngẫu nhiên một **số thứ tự khởi đầu** (ISN) dài 32 bit. Từ đó trở đi, **sequence number** (số thứ tự) của một segment là số của byte dữ liệu đầu tiên trong nó, còn **acknowledgement number** (số xác nhận) là byte tiếp theo mà bên nhận đang chờ: "tôi đã có mọi thứ trước con số này". ACK mang tính cộng dồn. `SYN` và `FIN` không mang dữ liệu nhưng mỗi cờ vẫn **tiêu tốn một số thứ tự**, nhờ vậy chúng được xác nhận và truyền lại y như dữ liệu. Đó là lý do `SYN seq=1000` được đáp lại bằng `ack=1001`.',
    },
    {
      type: 'sequence',
      title: 'Bắt tay ba bước, rồi gửi 100 byte dữ liệu: 192.168.10.20:51514 → 198.51.100.80:443',
      actors: ['Client :51514', 'Server :443'],
      messages: [
        { from: 0, to: 1, label: 'SYN seq=1000', note: 'client: SYN_SENT' },
        { from: 1, to: 0, label: 'SYN, ACK seq=5000 ack=1001', note: 'server: SYN_RECEIVED' },
        { from: 0, to: 1, label: 'ACK seq=1001 ack=5001', note: 'cả hai bên: ESTABLISHED' },
        { from: 0, to: 1, label: 'PSH, ACK seq=1001 ack=5001 (100 byte)', note: 'byte 1001 đến 1100' },
        { from: 1, to: 0, label: 'ACK seq=5001 ack=1101', note: 'byte đang chờ tiếp theo: 1101' },
      ],
    },
    {
      type: 'p',
      text: 'Bên gửi giữ lại mọi byte cho đến khi chúng được xác nhận và chạy một **bộ đếm truyền lại** (retransmission timer) dựa trên thời gian khứ hồi đo được. Nếu ACK không về kịp, nó gửi lại segment và nhân đôi thời gian chờ (exponential backoff). Bên nhận dùng số thứ tự để bỏ các bản trùng và xếp lại những segment đến muộn. Một `SYN` không được trả lời cũng được xử lý y như vậy: Linux thử lại sau 1 giây, 2 giây, 4 giây... rồi bỏ cuộc sau khoảng hai phút. Lỗi "connection timed out" sinh ra từ đó. Trường **window** là nửa còn lại của vòng điều khiển: nó báo cho bên gửi biết bên nhận còn chứa thêm được bao nhiêu byte (flow control).',
    },
    { type: 'heading', text: 'Đóng kết nối' },
    {
      type: 'sequence',
      title: 'Đóng kết nối bằng bốn segment (client đóng trước)',
      actors: ['Client', 'Server'],
      messages: [
        { from: 0, to: 1, label: 'FIN, ACK seq=1101 ack=5001', note: 'client: FIN_WAIT_1' },
        { from: 1, to: 0, label: 'ACK seq=5001 ack=1102', note: 'server: CLOSE_WAIT, client: FIN_WAIT_2' },
        { from: 1, to: 0, label: 'FIN, ACK seq=5001 ack=1102', note: 'server: LAST_ACK' },
        { from: 0, to: 1, label: 'ACK seq=1102 ack=5002', note: 'client: TIME_WAIT, server: CLOSED' },
      ],
    },
    {
      type: 'p',
      text: 'Mỗi chiều được đóng riêng: `FIN` nghĩa là "tôi không còn gì để gửi", và bên kia vẫn có thể gửi tiếp cho đến khi tự gửi `FIN` của mình. Bên đóng trước sau đó nằm chờ ở trạng thái `TIME_WAIT` trong hai lần thời gian sống tối đa của một segment (**2×MSL**; Linux dùng cố định 60 giây). Khoảng chờ này có hai mục đích. Nếu `ACK` cuối cùng bị mất, bên kia sẽ gửi lại `FIN` và vẫn phải có ai đó ở lại để trả lời. Đồng thời, các segment đến trễ của kết nối cũ kịp biến mất trước khi cùng 4-tuple ấy được dùng lại.',
    },
    { type: 'heading', text: 'Bị từ chối hay hết thời gian chờ' },
    {
      type: 'table',
      head: ['Triệu chứng', 'Thứ nhận lại', 'Điều nó cho bạn biết'],
      rows: [
        [
          '"Connection refused", gần như tức thì',
          'Một `RST`',
          'Máy đích tới được và đã trả lời, nhưng không có gì lắng nghe ở port đó: dịch vụ chưa chạy, sai port, hoặc dịch vụ chỉ bind vào một địa chỉ khác.',
        ],
        [
          '"Connection timed out", sau nhiều giây',
          'Không có gì cả',
          '`SYN` hoặc gói trả lời đang bị mất: firewall âm thầm loại bỏ gói tin, thiếu route, hoặc sai địa chỉ.',
        ],
        [
          '"Connection reset by peer", giữa chừng kết nối',
          'Một `RST`',
          'Một kết nối đã thiết lập bị huỷ ngang: tiến trình crash hoặc đóng đột ngột, hoặc một thiết bị trên đường đi cắt kết nối.',
        ],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Nhìn đồng hồ trước',
      text: 'Lỗi trả về sau vài mili giây nghĩa là đã có thứ gì đó **trả lời**. Lỗi sau nhiều giây nghĩa là **im lặng**. Bị từ chối gần như là tin tốt: nó chứng tỏ gói tin đi được cả hai chiều, vậy hãy kiểm tra dịch vụ. Còn timeout thì đưa bạn đến firewall và bảng định tuyến.',
    },
  ],
  check: [
    {
      question: 'Client gửi SYN với seq=1000, server trả lời bằng SYN-ACK, rồi client gửi 300 byte dữ liệu. Server sẽ gửi lại acknowledgement number nào?',
      options: ['1300', '1301', '1000', '301'],
      answer: 1,
      explanation: 'SYN đã tiêu tốn số thứ tự 1000, nên byte dữ liệu đầu tiên mang số 1001 và byte cuối cùng là 1300. Acknowledgement number luôn là byte tiếp theo mà bên nhận đang chờ: 1301.',
    },
    {
      question: 'Một ứng dụng gọi send() hai lần, mỗi lần 50 byte. Bên nhận gọi read() một lần và nhận được 100 byte. Vì sao?',
      options: [
        'Một router trên đường đi đã gộp hai gói tin lại',
        'Bên nhận có lỗi: mỗi lần send() phải ứng với đúng một lần read()',
        'TCP là một luồng byte, không giữ ranh giới giữa các lần ghi; ứng dụng phải tự phân tách thông điệp',
        'Lỗi checksum khiến hai segment được truyền lại cùng lúc',
      ],
      answer: 2,
      explanation: 'TCP chỉ cam kết các byte đến đầy đủ và đúng thứ tự, không hơn. Cách chúng được chia thành segment và thành các lần đọc không được giữ lại, nên giao thức chạy trên TCP cần cơ chế đóng khung riêng, chẳng hạn tiền tố độ dài hoặc ký tự phân cách.',
    },
    {
      question: 'Kết nối tới 198.51.100.80:8443 thất bại ngay lập tức với lỗi "connection refused". Kết luận nào hợp lý nhất?',
      options: [
        'Gói tin đã tới máy đích và có RST quay về: đường mạng thông cả hai chiều, nhưng không có gì lắng nghe ở port 8443',
        'Một firewall đang âm thầm drop gói SYN',
        'Không có route tới 198.51.100.80',
        'DNS không phân giải được tên server',
      ],
      answer: 0,
      explanation: 'Bị từ chối ngay lập tức thì phải có gói trả lời, và gói đó là RST. Drop âm thầm hay thiếu route thì không có gói trả lời nào, nên client cứ gửi lại SYN và chỉ thất bại sau một khoảng timeout dài. (Firewall reject bằng RST trông cũng y hệt, nhưng đó vẫn là có thứ gì đó trả lời.)',
    },
    {
      question: 'Vì sao bên đóng kết nối trước phải nằm ở TIME_WAIT trong 2×MSL?',
      options: [
        'Để ứng dụng có thời gian đọc nốt dữ liệu còn trong buffer',
        'Vì bên kia chưa gửi FIN nên kết nối chưa thể đóng',
        'Để giữ chỗ port cho kết nối kế tiếp của cùng ứng dụng',
        'Để trả lời lại nếu FIN của bên kia được truyền lại, và để các segment cũ đến trễ kịp hết hạn trước khi 4-tuple được dùng lại',
      ],
      answer: 3,
      explanation: 'Khi vào TIME_WAIT, cả hai FIN đã được trao đổi xong. Khoảng chờ tồn tại vì ACK cuối cùng có thể bị mất, khi đó bên kia sẽ gửi lại FIN, và vì các segment lạc của kết nối cũ không được phép bị nhận nhầm thành dữ liệu của một kết nối mới có cùng 4-tuple.',
    },
  ],
};
