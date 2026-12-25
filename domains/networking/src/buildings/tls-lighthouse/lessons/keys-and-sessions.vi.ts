import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Hai câu hỏi, hai loại khoá' },
    {
      type: 'p',
      text: 'Bài học về chứng chỉ trả lời câu “ai ở đầu bên kia?”. Bài này trả lời câu “khoá nào mã hoá dữ liệu, và ai có thể lấy được nó?”. TLS 1.3 tách bạch hai việc ấy. Khoá dài hạn đứng sau chứng chỉ chỉ dùng để **ký**. Khoá mã hoá lưu lượng đến từ một lần **trao đổi khoá** (key exchange) riêng cho từng kết nối, rồi bị xoá đi. Sự tách bạch này quyết định kẻ tấn công được gì nếu hôm nay hắn ghi lại lưu lượng của bạn và sang năm đánh cắp được thứ gì đó.',
    },
    { type: 'heading', text: '(EC)DHE và forward secrecy' },
    {
      type: 'p',
      text: 'Trong một lần trao đổi **Diffie-Hellman**, mỗi bên tạo một cặp khoá, gửi đi nửa công khai và kết hợp nửa riêng của mình với nửa công khai của bên kia. Cả hai ra cùng một bí mật, còn người quan sát thấy cả hai nửa công khai vẫn không tính ra được. Chữ E trong ECDHE là **ephemeral** (tạm thời): mỗi kết nối dùng một cặp mới. Khi hai bên đã huỷ các nửa riêng, không có gì trên server dựng lại được bí mật đó. Tính chất này gọi là **forward secrecy**: ngày mai có đánh cắp được khoá riêng của chứng chỉ cũng không mở được bản ghi của hôm nay.',
    },
    {
      type: 'table',
      head: ['', 'TLS 1.2 với trao đổi khoá RSA', 'TLS 1.2 với ECDHE', 'TLS 1.3'],
      rows: [
        ['Bí mật của phiên', 'do client chọn, mã hoá bằng khoá của chứng chỉ', 'thoả thuận bằng khoá tạm thời', 'thoả thuận bằng khoá tạm thời'],
        ['Khoá của chứng chỉ', 'giải mã bí mật', 'ký', 'ký'],
        ['Mất khoá chứng chỉ thì bản ghi cũ bị mở', '**Có, tất cả**', 'Không', 'Không'],
        ['Số lượt đi về trước yêu cầu đầu tiên', '2', '2', '1'],
        ['Chứng chỉ lộ trên đường truyền', 'Có', 'Có', 'Không'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Kẻ trộm vẫn làm được gì',
      text: 'Forward secrecy bảo vệ quá khứ. Với khoá chứng chỉ đánh cắp được, kẻ tấn công có thể mạo danh server của bạn từ nay về sau, cho tới khi chứng chỉ bị thu hồi hoặc hết hạn. Hãy thay nó ngay, nhưng bạn không cần coi như lưu lượng năm ngoái đã bị lộ.',
    },
    { type: 'heading', text: 'Phác thảo lịch trình khoá' },
    {
      type: 'p',
      text: 'TLS 1.3 không dùng trực tiếp bí mật vừa trao đổi. Nó lần lượt đưa các bí mật qua **HKDF**, một hàm biến đầu vào không đều thành những khoá sạch và độc lập, đồng thời trộn vào giá trị băm của mọi thông điệp tính tới lúc đó (**transcript**). Nếu ai đó sửa một byte của handshake, hai bên sẽ sinh ra khoá khác nhau và `Finished` thất bại.',
    },
    {
      type: 'stack',
      title: 'Lịch trình khoá: mỗi tầng lấy tầng phía trên và thêm một đầu vào',
      layers: [
        { label: 'Early Secret = PSK, hoặc toàn số 0', detail: 'Khoá cho binder và dữ liệu 0-RTT. Không có PSK thì không có khoá sớm.', tone: 'warn' },
        { label: 'Handshake Secret = Early Secret + (EC)DHE', detail: 'Mã hoá chứng chỉ và Finished. Từ đây kết nối có forward secrecy.', tone: 'primary' },
        { label: 'Master Secret = Handshake Secret + số 0', detail: 'Mỗi chiều một khoá cho yêu cầu và phản hồi.', tone: 'primary' },
        { label: 'Resumption secret, sinh từ Master Secret', detail: 'Dẫn tới PSK của kết nối kế tiếp.', tone: 'accent' },
      ],
    },
    { type: 'heading', text: 'Cipher suite: ít lựa chọn hơn hẳn' },
    {
      type: 'p',
      text: 'Một suite của TLS 1.2 như `ECDHE-RSA-AES128-GCM-SHA256` gọi tên bốn thứ cùng lúc: trao đổi khoá, chữ ký, thuật toán mã hoá và hàm băm. Có hàng chục tổ hợp, trong đó có cái không có forward secrecy (`AES128-SHA`), có cái dùng thuật toán đã bị phá. Ở TLS 1.3, một suite chỉ gọi tên thuật toán mã hoá và hàm băm. **Group** trao đổi khoá và thuật toán chữ ký được thoả thuận trong các extension riêng. Suite nào cũng là AEAD, tức mã hoá và xác thực trong một thao tác. Các bản cài đặt phổ biến đưa ra ba suite sau:',
    },
    {
      type: 'code',
      title: 'Những gì còn lại trong TLS 1.3, và cách xem hai bên đã chọn gì',
      code: [
        'TLS_AES_128_GCM_SHA256         nhanh ở đâu CPU có lệnh AES',
        'TLS_AES_256_GCM_SHA384         tương tự, với khoá dài hơn',
        'TLS_CHACHA20_POLY1305_SHA256   nhanh khi không có lệnh AES (thiết bị nhỏ)',
        '',
        '$ openssl s_client -connect shop.example:443 -servername shop.example </dev/null 2>/dev/null \\',
        "    | grep -E 'Negotiated|^(New|Reused)'",
        'Negotiated TLS1.3 group: X25519MLKEM768',
        'New, TLSv1.3, Cipher is TLS_AES_256_GCM_SHA384',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Trong nginx, điều này ứng với hai thiết lập: `ssl_ciphers` tác động tới TLS 1.2 trở về trước, còn `ssl_ecdh_curve` chọn các group trao đổi khoá. Trong OpenSSL, các suite của TLS 1.3 có danh sách riêng, nên chuỗi `ssl_ciphers` dài mà bạn chép ở đâu đó về không hề thay đổi TLS 1.3.',
    },
    { type: 'heading', text: 'Ticket: nhớ mà không cần lưu' },
    {
      type: 'p',
      text: 'Client thường quay lại. Một handshake đầy đủ tốn của server một chữ ký và tốn của client việc kiểm tra chuỗi chứng chỉ, nên TLS cho phép hai bên dùng lại những gì đã thiết lập. Sau handshake, server gửi một **session ticket**: thường là resumption secret, mã hoá bằng một **ticket key** chỉ server biết. Client giữ nó và gửi lại trong ClientHello lần sau. Server giải mã và có đủ mọi thứ cần thiết mà không phải lưu gì. Bí mật ấy khi đó đóng vai trò **pre-shared key** (PSK, khoá chia sẻ trước).',
    },
    {
      type: 'list',
      items: [
        '**`psk_dhe_ke`**: PSK cộng với một lần trao đổi (EC)DHE mới. Không phải gửi chứng chỉ, và vẫn giữ forward secrecy. Đây là chế độ trình duyệt và OpenSSL dùng nếu không có chỉ định khác.',
        '**`psk_ke`**: chỉ dùng PSK. Nó tiết kiệm chút CPU, và ai có ticket key thì đọc được trọn phiên. Hãy tránh nó, trừ trên thiết bị rất nhỏ.',
        'Ở TLS 1.3, riêng việc nối lại phiên **không** tiết kiệm lượt đi về nào. Nó tiết kiệm thời gian CPU và vài kilobyte chứng chỉ.',
        'Một ticket có hiệu lực tối đa **7 ngày**. Server có thể từ chối bất kỳ ticket nào vào bất kỳ lúc nào; khi đó client chỉ đơn giản làm handshake đầy đủ.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Ticket key là một chiếc chìa khoá vạn năng',
      text: 'Mặc định nginx tạo một ticket key ngẫu nhiên khi khởi động, nên sau bộ cân bằng tải, ticket của server này vô giá trị trên server kia. Cách chữa là cho mọi server cùng một khoá bằng `ssl_session_ticket_key`. Mối nguy mới là một file khoá không ai thay bao giờ: nó mở được mọi ticket từng được niêm phong bằng nó. Hãy xoay vòng, ví dụ mỗi 12 giờ. Đặt khoá hiện tại lên trước rồi tới khoá trước đó, phân phối khoá mới tới mọi server trước khi có server nào bắt đầu mã hoá bằng nó, và đừng bao giờ để chúng lọt vào bản sao lưu hay repository.',
    },
    { type: 'heading', text: '0-RTT: nhanh, nhưng có điều kiện' },
    {
      type: 'sequence',
      title: 'Một kết nối được nối lại có early data',
      actors: ['Client', 'Server'],
      messages: [
        { from: 0, to: 1, label: 'ClientHello + ticket + early_data', note: 'đã biết PSK nên đã có khoá' },
        { from: 0, to: 1, label: 'GET /products (0-RTT)', note: 'chỉ mã hoá bằng khoá sớm' },
        { from: 1, to: 0, label: 'ServerHello … Finished', note: 'nhận hoặc bỏ qua early data' },
        { from: 1, to: 0, label: '200 OK', note: 'dùng khoá đã gồm lần trao đổi mới' },
        { from: 0, to: 1, label: 'EndOfEarlyData, Finished', note: 'từ đây dùng khoá 1-RTT bình thường' },
      ],
    },
    {
      type: 'p',
      text: 'Yêu cầu tới nơi cùng với thông điệp đầu tiên, trên mạng di động có thể tiết kiệm một phần mười giây hoặc hơn. Có hai cái giá, và RFC 8446 nêu rõ cả hai. Early data **không có forward secrecy**, vì khoá của nó chỉ sinh từ ticket. Và nó có thể bị **gửi lại** (replay): khoá lưu lượng bình thường phụ thuộc vào các giá trị mới từ server, còn khoá sớm thì không. Kẻ tấn công sao chép lượt gửi đầu rồi gửi lần nữa sẽ lại được chấp nhận, ví dụ bởi một server khác trong cùng cụm. Hắn không đọc được nội dung, nhưng nếu nội dung là “đặt đơn hàng” thì thế là đủ.',
    },
    {
      type: 'code',
      title: 'nginx: early data chỉ cho những yêu cầu chạy hai lần cũng không sao',
      code: [
        'map "$ssl_early_data:$request_method" $too_early {',
        '    default                0;',
        '    "~^1:(?!(GET|HEAD)$)"  1;    # đi sớm, và không phải GET hay HEAD',
        '}',
        'server {',
        '    listen 443 ssl;',
        '    ssl_early_data on;                       # mặc định là off',
        '    ssl_session_ticket_key /run/keys/ticket-current.key;',
        '    ssl_session_ticket_key /run/keys/ticket-previous.key;',
        '    if ($too_early) { return 425; }          # client gửi lại sau handshake',
        '    location / {',
        '        proxy_set_header Early-Data $ssl_early_data;   # để ứng dụng cũng tự quyết định',
        '        proxy_pass http://app;',
        '    }',
        '}',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Mã `425 Too Early` và header `Early-Data: 1` được định nghĩa trong RFC 8470. Quy tắc này chỉ đúng nếu các yêu cầu GET của bạn thật sự không thay đổi gì: một `GET /unsubscribe?id=…` cũng bị gửi lại dễ như POST. Nếu không đo được lợi ích, hãy để 0-RTT tắt.',
    },
    { type: 'heading', text: 'Hậu lượng tử: ghi bây giờ, giải mã sau' },
    {
      type: 'p',
      text: 'Một máy tính lượng tử đủ lớn có thể tính ra nửa riêng của một lần trao đổi X25519 từ nửa công khai. Chưa ai có cỗ máy như vậy. Nhưng người ghi lại lưu lượng hôm nay có thể chờ, nên dữ liệu cần giữ kín nhiều năm đang gặp rủi ro ngay từ bây giờ. Giải pháp đang được dùng là kiểu **lai** (hybrid): **X25519MLKEM768** chạy song song X25519 và ML-KEM-768, một phương pháp đóng gói khoá hậu lượng tử, rồi đưa cả hai kết quả vào lịch trình khoá. Kẻ tấn công phải phá được cả hai. Nó được đặc tả trong RFC 10024, Chrome dùng từ phiên bản 131, và OpenSSL 3.5 đề nghị nó theo mặc định. Chứng chỉ vẫn dùng chữ ký cổ điển, và việc đó ít gấp hơn: chữ ký giả phải được tạo ngay trong lúc handshake, không phải nhiều năm sau.',
    },
    {
      type: 'table',
      head: ['Group', 'Client gửi', 'Server gửi', 'ClientHello điển hình'],
      rows: [
        ['X25519', '32 byte', '32 byte', 'khoảng 500 byte, một segment'],
        ['secp256r1 (P-256)', '65 byte', '65 byte', 'khoảng 500 byte, một segment'],
        ['X25519MLKEM768', '1.216 byte', '1.120 byte', 'khoảng 1.700 byte, **hai segment**'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'ClientHello lớn hơn làm hỏng những gì',
      text: 'Với MTU 1500, một TCP segment chứa khoảng 1.448 byte. Chương trình gọi read một lần và trông đợi một ClientHello trọn vẹn giờ chỉ nhận được một phần. Điều này ảnh hưởng tới các bộ cân bằng tải cũ, bộ lọc SNI trong firewall, proxy tự viết và một số TLS server. Triệu chứng là bị reset hoặc treo trước khi có hồi âm đầu tiên, chỉ với những client dùng group mới. Đừng tắt group để chữa. Hãy sửa thành phần làm nhiệm vụ đọc, và so `openssl s_client -groups X25519` với `-groups X25519MLKEM768` (OpenSSL 3.5 trở lên) để tìm ra nó.',
    },
  ],
  check: [
    {
      question: 'Kẻ tấn công đã ghi lại toàn bộ lưu lượng TLS 1.3 của một cửa hàng trong một năm, và giờ đánh cắp được khoá riêng của chứng chỉ. Không dùng PSK hay 0-RTT. Đọc được gì từ bản ghi?',
      options: ['Mọi thứ, vì khoá chứng chỉ mã hoá các khoá phiên', 'Chỉ các phiên kể từ lần gia hạn chứng chỉ gần nhất', 'Không gì cả, vì khoá đó chỉ dùng để ký và các khoá tạm thời đã bị huỷ', 'Chỉ các yêu cầu, không có phản hồi'],
      answer: 2,
      explanation: 'Ở TLS 1.3, khoá chứng chỉ chứng minh danh tính và không tham gia vào bí mật chung. Các khoá riêng tạm thời đã bị xoá sau mỗi kết nối. Tuy vậy, từ nay kẻ trộm có thể mạo danh cửa hàng.',
    },
    {
      question: 'Hai web server sau một bộ cân bằng tải chỉ nối lại được khoảng một nửa số phiên quay lại. Nguyên nhân có khả năng nhất là gì?',
      options: ['Mỗi server dùng ticket key ngẫu nhiên của riêng mình, nên không mở được ticket của server kia', 'Chứng chỉ trên hai server khác nhau', 'TLS 1.3 chỉ cho dùng ticket trong một nửa số trường hợp', 'Trình duyệt xoá ticket khi đóng tab'],
      answer: 0,
      explanation: 'Mặc định nginx tự sinh ticket key ngẫu nhiên. Khách rơi vào server kia mang theo một ticket mà nó không giải mã được, nên phải làm handshake đầy đủ. Hãy dùng chung khoá giữa các server, và xoay vòng nó.',
    },
    {
      question: 'Yêu cầu nào nhận được an toàn dưới dạng early data 0-RTT?',
      options: ['POST /orders, vì dữ liệu đã được mã hoá', 'POST /payments kèm session cookie hợp lệ', 'Mọi yêu cầu, miễn là ticket chưa quá một giờ', 'GET /products, vì chạy hai lần cũng không thay đổi gì'],
      answer: 3,
      explanation: 'Kẻ tấn công có thể gửi lại early data dù không đọc được nó. Mã hoá, cookie hay thời hạn ngắn không ngăn được điều đó. Chỉ những yêu cầu chạy nhiều lần cũng không sao mới nên nằm trong early data.',
    },
    {
      question: 'Sau một bản cập nhật trình duyệt, một số người dùng bị reset kết nối ngay sau ClientHello. Client chỉ đề nghị X25519 vẫn chạy tốt. Nên xem xét điều gì trước tiên?',
      options: ['Chuỗi chứng chỉ có quá dài không', 'Có thành phần nào phía trước server trông đợi trọn ClientHello trong lần đọc đầu tiên không', 'Đồng hồ của server có sai không', 'Server có hỗ trợ TLS_CHACHA20_POLY1305_SHA256 không'],
      answer: 1,
      explanation: 'Key share lai khiến ClientHello lớn hơn một TCP segment. Thành phần chỉ đọc một lần sẽ thấy một thông điệp dở dang. Chứng chỉ và thuật toán mã hoá tới sau, mà kết nối thì chưa đi được tới đó.',
    },
  ],
};
