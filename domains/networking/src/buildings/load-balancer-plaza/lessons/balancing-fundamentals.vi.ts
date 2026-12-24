import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một địa chỉ phía trước, nhiều máy chủ phía sau' },
    {
      type: 'p',
      text: 'Bộ cân bằng tải sở hữu một **IP ảo** (VIP) để client kết nối tới, và một nhóm backend để chuyển client sang. Mọi câu hỏi thiết kế đều quy về hai điều: **nó phân tải theo đơn vị nào**, kết nối hay yêu cầu, và **nó nhìn thấy gì** khi quyết định. Bộ cân bằng tải tầng 4 thấy địa chỉ, cổng và byte; nó chọn backend khi một kết nối TCP (hoặc một luồng UDP) bắt đầu và giữ nguyên lựa chọn đó. Bộ cân bằng tải tầng 7 kết thúc giao thức, thường là TLS và HTTP, đọc từng yêu cầu và chọn backend cho từng yêu cầu. HAProxy làm được cả hai (`mode tcp` và `mode http`), nginx cũng vậy (module `stream` và `http`); IPVS của Linux và phần lớn các bộ cân bằng tải “network” trên cloud chỉ làm tầng 4.',
    },
    {
      type: 'table',
      head: ['', 'Tầng 4', 'Tầng 7'],
      rows: [
        ['Đơn vị phân tải', 'Một kết nối hoặc một luồng', 'Một yêu cầu (một stream HTTP/2 hay gRPC)'],
        ['Nhìn thấy gì', 'IP, cổng, cờ TCP, số byte', 'Method, path, header, cookie, mã trạng thái'],
        ['TLS', 'Cho đi qua nguyên vẹn (vẫn đọc được SNI)', 'Kết thúc tại đây: nó giữ chứng chỉ và khoá'],
        ['Định tuyến theo nội dung', 'Không', 'Có: `/api` tới một nhóm, `/static` tới nhóm khác'],
        ['Gửi lại', 'Chỉ khi kết nối thất bại', 'Yêu cầu idempotent sang máy chủ khác'],
        ['Log', 'Một dòng cho mỗi kết nối, khi đóng', 'Một dòng cho mỗi yêu cầu, kèm mã trạng thái và thời gian'],
        ['Chi phí', 'Rẻ: chép byte hoặc sửa gói tin', 'CPU cho TLS và phân tích, thêm bộ nhớ cho mỗi kết nối'],
      ],
    },
    { type: 'heading', text: 'Các thuật toán' },
    {
      type: 'terms',
      items: [
        { term: 'Round robin', definition: 'Mỗi kết nối hay yêu cầu mới tới máy chủ kế tiếp theo lượt. Là mặc định của cả HAProxy lẫn nginx. Ổn khi các yêu cầu tốn công như nhau.' },
        { term: 'Weighted round robin', definition: '`weight 3` được ba lượt cho mỗi lượt của `weight 1`. Dùng khi máy chủ có cấu hình khác nhau, hoặc để gửi 5% sang bản canary.' },
        { term: 'Least connections', definition: '`leastconn` / `least_conn`: máy chủ có ít kết nối đang hoạt động nhất (tính theo weight). Tốt hơn khi thời gian xử lý chênh lệch nhiều, như long poll, tải lên hay WebSocket.' },
        { term: 'Power of two choices', definition: 'Chọn ngẫu nhiên hai máy chủ rồi dùng máy ít tải hơn (HAProxy `balance random(2)`, nginx `random two least_conn`). Gần tốt bằng least connections, không cần cái nhìn toàn cục và không bị hiệu ứng bầy đàn khi nhiều bộ cân bằng tải dùng chung một nhóm.' },
        { term: 'Hash', definition: 'Một hàm của địa chỉ nguồn, URI hay một header chọn máy chủ (`balance source`, `hash $request_uri`). Cùng một key luôn tới cùng một máy chủ, đúng điều một tầng cache cần.' },
        { term: 'Consistent hash', definition: 'Máy chủ và key được băm lên cùng một vòng, và key thuộc về máy chủ kế tiếp theo chiều kim đồng hồ (`hash-type consistent`, `hash … consistent`). Thêm hay bớt một máy chủ chỉ di chuyển các key trên các cung của nó.' },
      ],
    },
    {
      type: 'p',
      text: 'Khác biệt giữa hai kiểu băm nằm ở số key phải di chuyển khi nhóm máy chủ thay đổi. Với `hash mod N`, đi từ 4 lên 5 máy chủ thì một key chỉ ở yên nếu `h mod 4 = h mod 5`, điều chỉ đúng với 4 trên 20 giá trị của `h mod 20`: **80% key đổi chỗ**, và tầng cache mất phần lớn hit đúng lúc tệ nhất. Trên một vòng băm chỉ những key mà máy chủ mới nhận về là di chuyển: khoảng **1/5 = 20%**. Tuy vậy, một vòng chỉ có một điểm cho mỗi máy chủ thì rất không đều, nên mỗi máy chủ được đặt lên vòng nhiều lần: `consistent` của nginx, tương thích ketama, dùng **160 điểm cho mỗi đơn vị weight**. Với N máy chủ và mỗi máy P điểm, phần của máy bận nhất xấp xỉ `1/N × (1 + c/√P)`, nên tăng từ 10 lên 160 điểm làm độ lệch giảm khoảng bốn lần.',
    },
    {
      type: 'code',
      title: 'Cùng một nhóm máy chủ trong nginx và HAProxy',
      code: [
        '# nginx',
        'upstream img_cache {',
        '    hash $request_uri consistent;',
        '    server 10.30.0.11:80 weight=1 max_fails=3 fail_timeout=10s;',
        '    server 10.30.0.12:80;',
        '    server 10.30.0.13:80;',
        '}',
        '',
        '# HAProxy',
        'backend be_img',
        '    balance uri',
        '    hash-type consistent',
        '    server cache1 10.30.0.11:80 check',
        '    server cache2 10.30.0.12:80 check',
        '    server cache3 10.30.0.13:80 check',
      ].join('\n'),
    },
    { type: 'heading', text: 'Kết nối sống lâu đánh bại việc phân tải theo kết nối' },
    {
      type: 'p',
      text: 'HTTP/1.1 keep-alive, HTTP/2 và gRPC đều dùng lại một kết nối cho nhiều yêu cầu. HTTP/2 đi xa nhất: trình duyệt mở **một** kết nối cho mỗi origin và ghép mọi yêu cầu lên đó dưới dạng stream, còn một gRPC channel giữ kết nối của nó hàng giờ. Đứng sau bộ cân bằng tải tầng 4, mọi yêu cầu trên kết nối ấy đều tới máy chủ được chọn lúc kết nối mở. Hai hệ quả kéo theo. Tải đi theo kết nối chứ không theo yêu cầu, nên vài client bận rộn tạo ra vài máy chủ quá nóng. Và máy chủ thêm vào sau **không nhận được gì** cho tới khi client kết nối lại, trong khi health check vẫn qua và dashboard vẫn báo UP. Cách sửa: phân tải ở tầng 7 (HAProxy `mode http` với `proto h2` tới máy chủ, Envoy, nginx `grpc_pass`), cho máy chủ định kỳ đóng kết nối (gRPC `MaxConnectionAge`, để bộ cân bằng tải có cơ hội chọn lại), hoặc phân tải ngay trong client dựa trên danh sách mọi địa chỉ máy chủ.',
    },
    {
      type: 'sequence',
      title: 'Một kết nối HTTP/2 qua bộ cân bằng tải L4',
      actors: ['Client', 'Bộ cân bằng L4', 'app1', 'app2'],
      messages: [
        { from: 0, to: 1, label: 'SYN', note: 'quyết định duy nhất: app1' },
        { from: 1, to: 2, label: 'SYN' },
        { from: 0, to: 1, label: 'stream 1, 3, 5 (đã mã hoá)' },
        { from: 1, to: 2, label: 'stream 1, 3, 5', note: 'cả ba đều trên app1' },
        { from: 2, to: 0, label: 'các phản hồi' },
      ],
    },
    { type: 'heading', text: 'Health check: chủ động và thụ động' },
    {
      type: 'p',
      text: 'Kiểm tra **chủ động** là gói dò mà bộ cân bằng tải tự gửi theo lịch riêng: một lần kết nối TCP, hoặc một yêu cầu như `GET /healthz` phải trả về 200. `inter 2s fall 3 rise 2` của HAProxy kiểm tra mỗi 2 s, đánh dấu máy chủ DOWN sau 3 lần lỗi liên tiếp và UP sau 2 lần thành công, nên một máy chủ chết sẽ bị loại sau **4 tới 6 s**, cộng thêm `timeout check` nếu nó treo thay vì trả lời. Trong lúc đó nó vẫn nhận phần lưu lượng của mình. Kiểm tra **thụ động** thì theo dõi chính lưu lượng thật: nginx bản mã nguồn mở chỉ có kiểu này (mặc định `max_fails=1 fail_timeout=10s`: một lần thử thất bại là máy chủ bị loại trong 10 s; `health_check` chủ động thuộc NGINX Plus), còn HAProxy bổ sung nó bằng `observe layer7`. **Outlier ejection** là ý tưởng thụ động có giới hạn: mặc định Envoy loại một host sau 5 lỗi 5xx liên tiếp, trong 30 s nhân với số lần đã bị loại, và không bao giờ loại quá 10% nhóm cùng lúc.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Health check quá sâu sẽ hỏng cùng lúc',
      text: 'Nếu `/healthz` kiểm tra cả cơ sở dữ liệu, một lần cơ sở dữ liệu chập chờn sẽ khiến **mọi** máy chủ cùng lúc trượt health check, bộ cân bằng tải không còn chỗ nào để gửi lưu lượng, và một sự cố cục bộ thành sự cố toàn phần. Hãy để health check của bộ cân bằng tải chỉ hỏi về chính tiến trình (nó có phục vụ được yêu cầu không?), báo cáo các phụ thuộc ở chỗ khác, và giới hạn việc loại bỏ: `max_ejection_percent` của Envoy, hoặc một ngưỡng panic mà dưới đó bộ cân bằng tải bỏ qua health và dùng mọi máy chủ.',
    },
    { type: 'heading', text: 'Session affinity và cái giá của nó' },
    {
      type: 'p',
      text: 'Affinity (“sticky session”) đưa một client quay lại cùng một máy chủ: bằng cookie do bộ cân bằng tải chèn vào (`cookie SERVERID insert indirect nocache` cùng `cookie app1` trên từng dòng server), bằng cookie của ứng dụng, hoặc bằng địa chỉ nguồn (`balance source`, `stick on src`). Nó che giấu được trạng thái phía máy chủ, một session trong bộ nhớ hay một cache cục bộ, nhưng bạn trả ba cái giá. **Tải không đều**: một khách hàng nặng, hoặc hàng nghìn người dùng sau cùng một NAT của doanh nghiệp hay nhà mạng chung một IP nguồn, sẽ đè lên một máy chủ. **Mất trạng thái** khi máy chủ ấy vẫn chết, vì session chỉ tồn tại ở đó. **Drain chậm**: máy chủ đang drain vẫn nhận các client gắn với nó, nên phải chờ bằng session dài nhất mới trống. Lời giải thường gặp là đưa trạng thái ra ngoài (một kho session dùng chung, token có chữ ký) và chỉ giữ affinity ở nơi nó thực sự đáng giá, như một tầng cache.',
    },
    { type: 'heading', text: 'Drain trước khi đưa máy chủ ra' },
    {
      type: 'p',
      text: 'Dừng máy chủ đột ngột sẽ reset mọi yêu cầu đang dở. **Drain** ngừng nhận việc mới và để việc cũ làm xong: `set server be_app/app1 state drain` qua admin socket của HAProxy, chờ tới khi `scur` về 0 hoặc quá một hạn chót, rồi `state maint` và triển khai. Các kết nối keep-alive đang rảnh không tự kết thúc, nên máy chủ phải bảo client rời đi: `Connection: close` ở phản hồi HTTP/1.1 kế tiếp, `GOAWAY` với HTTP/2. Trong các hệ thống điều phối, cùng trình tự ấy là một khoảng deregistration delay cộng một lần dừng ở `preStop` đủ lâu để mọi bộ cân bằng tải nhận ra máy chủ sắp rời đi.',
    },
    { type: 'heading', text: 'Gói tin quay về bằng cách nào: proxy, NAT và DSR' },
    {
      type: 'table',
      head: ['Chế độ', 'Bộ cân bằng tải làm gì', 'Đường về', 'Máy chủ thấy IP client', 'Đánh đổi'],
      rows: [
        ['Full proxy (HAProxy, nginx, Envoy)', 'Nhận kết nối rồi tự mở kết nối riêng tới máy chủ', 'Đi qua bộ cân bằng tải', 'Không: dùng `X-Forwarded-For` hoặc PROXY protocol', 'Chạy được ở L4 lẫn L7; mọi byte đều qua bộ cân bằng tải'],
        ['NAT (IPVS `-m`)', 'Đổi địa chỉ đích thành máy chủ, giữ nguyên nguồn là client', 'Phải định tuyến quay lại qua bộ cân bằng tải', 'Có', 'Bộ cân bằng tải phải là gateway của các máy chủ'],
        ['Direct server return (IPVS `-g`)', 'Chỉ đổi MAC đích; IP vẫn là VIP', 'Máy chủ trả lời thẳng cho client', 'Có', 'Năng lực chiều ra cực lớn, nhưng chỉ L4, cùng một phân đoạn L2, VIP đặt trên loopback của từng máy chủ với `arp_ignore=1` và `arp_announce=2`'],
        ['Tunnel (IPVS `-i`)', 'Bọc gói tin trong IP-in-IP tới máy chủ', 'Máy chủ trả lời thẳng', 'Có', 'Như DSR nhưng qua được nhiều subnet; chú ý MTU'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Phòng lab coi mọi URL phổ biến như nhau và băm bằng FNV-1a thay vì CRC32 của nginx; lưu lượng thật bị lệch, nên vài key nóng có thể làm quá tải một node bất kể vòng băm trông thế nào, và đó là vấn đề mà consistent hashing có giới hạn tải (bounded load) giải quyết. Thử thách lấy mẫu hệ thống ở ba thời điểm và coi quá tải là một lượng lời gọi thất bại cố định. Các kịch bản chỉ dùng HAProxy; nginx và Envoy đưa ra cùng những quyết định ấy bằng các directive khác. Bộ cân bằng tải trên cloud gói tất cả những điều này vào sản phẩm riêng; Load Balancer Spire trên đảo Cloud đi vào các chi tiết đó.',
    },
  ],
  check: [
    {
      question: 'Một `upstream` của nginx đứng trước 4 node cache dùng `hash $request_uri;` không có `consistent`. Bạn thêm node thứ năm. Khoảng bao nhiêu phần URL giờ ánh xạ sang node khác?',
      options: ['Khoảng 20%', 'Khoảng 25%', 'Khoảng 80%', 'Không có: nginx chỉ băm lại các key của node mới'],
      answer: 2,
      explanation: 'Với băm theo modulo, một key chỉ ở yên nếu `h mod 4 = h mod 5`, đúng với 4 trên 20 số dư, nên khoảng 80% đổi chỗ và tầng cache mất phần lớn hit cùng một lúc. Với `consistent` chỉ những key mà node mới nhận về là di chuyển, khoảng 1/5 = 20%.',
    },
    {
      question: 'Các client gRPC gọi một dịch vụ qua bộ cân bằng tải L4. Sau khi scale-out từ 3 lên 6 máy chủ, các máy chủ mới vẫn qua health check nhưng gần như không nhận lời gọi nào. Vì sao?',
      options: [
        'Health check của máy chủ mới quá dễ dãi',
        'Mỗi client gửi mọi lời gọi trên một kết nối HTTP/2 sống lâu, và bộ cân bằng tải L4 chỉ chọn máy chủ khi kết nối được mở',
        'Round robin không xử lý được quá ba máy chủ',
        'gRPC không chạy được qua bộ cân bằng tải',
      ],
      answer: 1,
      explanation: 'Các kết nối hiện có được mở khi mới chỉ có ba máy chủ và chúng không bao giờ đóng, nên mọi lời gọi tiếp tục đi về đó. Hãy phân tải theo yêu cầu ở tầng 7, cho máy chủ định kỳ đóng kết nối (`MaxConnectionAge`), hoặc phân tải trong client dựa trên mọi địa chỉ máy chủ.',
    },
    {
      question: 'HAProxy kiểm tra một máy chủ với `inter 2s fall 3 rise 2`. Máy chủ bắt đầu trả 503 cho mọi thứ. Nó còn nhận lưu lượng người dùng trong bao lâu?',
      options: ['Không chút nào: lần 503 đầu tiên đã loại nó', 'Khoảng 2 s', 'Khoảng 4 tới 6 s, cho tới khi ba lần kiểm tra liên tiếp thất bại', 'Cho tới khi có người gỡ nó bằng tay'],
      answer: 2,
      explanation: 'Kiểm tra chủ động cần `fall` lần lỗi liên tiếp cách nhau `inter`, và sự cố có thể bắt đầu ở bất kỳ đâu giữa hai lần kiểm tra: ở đây là 4 tới 6 s. Trong lúc đó máy chủ vẫn nhận phần yêu cầu như thường. Kiểm tra thụ động (`observe layer7`, `max_fails` của nginx) phản ứng với lỗi thật sớm hơn.',
    },
    {
      question: 'Nhận định nào về direct server return (DSR) là đúng?',
      options: [
        'Bộ cân bằng tải kết thúc TLS và tự trả lời client',
        'Phản hồi đi thẳng từ máy chủ tới client, nên bộ cân bằng tải không bao giờ thấy chúng và không thể làm việc ở tầng 7',
        'Máy chủ thấy nguồn là địa chỉ của bộ cân bằng tải',
        'Nó chạy qua mọi mạng định tuyến mà không cần thay đổi gì trên máy chủ',
      ],
      answer: 1,
      explanation: 'Với DSR, bộ cân bằng tải chỉ đổi MAC đích; mỗi máy chủ giữ VIP trên loopback (đã chặn ARP) và trả lời trực tiếp từ đó. Bộ cân bằng tải được miễn toàn bộ lưu lượng chiều về, thường là phần lớn số byte, nhưng nó không bao giờ thấy phản hồi, nên chỉ phân tải được theo kết nối, và các máy chủ phải nằm cùng phân đoạn L2 (hoặc được tiếp cận qua tunnel).',
    },
  ],
};
