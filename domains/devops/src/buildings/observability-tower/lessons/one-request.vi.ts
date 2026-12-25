import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Log mà máy đọc được' },
    {
      type: 'p',
      text: 'Cảnh báo cho bạn biết **rằng** có gì đó hỏng. Bài này nói về câu hỏi kế tiếp: chuyện gì đã xảy ra với đúng đơn hàng này? Bắt đầu từ log. Một câu như `payment for order 4711 failed after 3 tries` dễ đọc mà khó tìm kiếm. **Log có cấu trúc** ghi cùng những dữ kiện đó thành các trường, thường là một object JSON trên mỗi dòng. Thông điệp giữ nguyên, phần thay đổi nằm trong các trường, nên bạn lọc, đếm và gom nhóm được.',
    },
    {
      type: 'code',
      title: 'Một sự kiện, một dòng, và một truy vấn trên nhiều dòng',
      code: [
        '{"time":"2026-12-21T20:35:30.412Z","level":"ERROR","service":"invoice-worker",',
        ' "msg":"invoice failed","order_id":"o-4711","attempt":3,"error":"pdf-service: 503",',
        ' "trace_id":"4bf92f3577b34da6a3ce929d0e0e4736","span_id":"00f067aa0ba902b7"}',
        '',
        '# Loki: hoá đơn lỗi trong một giờ qua, theo loại lỗi',
        'sum by (error) (count_over_time({service_name="invoice-worker"} | json | level="ERROR" [1h]))',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Mức', 'Ý nghĩa', 'Ví dụ'],
      rows: [
        ['`ERROR`', 'Một thao tác đã thất bại hẳn, và cần có người xem', 'Bỏ cuộc với hoá đơn sau 3 lần thử'],
        ['`WARN`', 'Lạ, nhưng đã xử lý được', 'Lần thử thứ hai thành công'],
        ['`INFO`', 'Một sự kiện nghiệp vụ đáng giữ lại', 'Đã nhận đơn hàng'],
        ['`DEBUG`', 'Chi tiết cho lập trình viên, tắt ở production', 'Câu lệnh SQL và tham số của nó'],
      ],
    },
    {
      type: 'p',
      text: 'Ghi một lỗi **một lần**, ở nơi nó được xử lý. Nếu tầng nào cũng ghi rồi ném tiếp, một lần thất bại trông như năm. Thẻ hết hạn cũng không phải `ERROR`: hệ thống chạy đúng, khách mới là người cần làm gì đó. Các mức log chỉ có ích khi `ERROR` đủ hiếm để có người đọc.',
    },
    { type: 'heading', text: 'Một id cho cả request' },
    {
      type: 'p',
      text: '**Trace** là cây gồm mọi thứ mà một request gây ra. Mỗi bước là một **span** có tên, thời điểm bắt đầu, thời lượng, trạng thái, span cha và các **attribute** như `http.route` hay `messaging.destination.name`. Thứ buộc các span lại với nhau là **trace context**. Giữa các service, nó đi trong header W3C `traceparent`. Microservice District trên đảo Backend đã giới thiệu header này. Ở đây ta xem nó bị mất ở đâu.',
    },
    {
      type: 'table',
      head: ['Phần của 00-4bf92f…4736-00f067…02b7-01', 'Độ dài', 'Ý nghĩa'],
      rows: [
        ['`00`', '1 byte', 'Phiên bản của định dạng'],
        ['`4bf92f3577b34da6a3ce929d0e0e4736`', '16 byte', 'Trace id, giống nhau cho cả request'],
        ['`00f067aa0ba902b7`', '8 byte', 'Id của span đang gọi, thứ sẽ thành span cha'],
        ['`01`', '1 byte cờ', 'Bit thấp nhất nghĩa là sampled: bên gọi có thể đã ghi lại trace này'],
      ],
    },
    {
      type: 'p',
      text: 'Hãy ghi `trace_id` vào mọi dòng log, và để thư viện log lấy nó từ context hiện tại chứ đừng ghi bằng tay. Khi đó một dòng log dẫn tới trace, và trace dẫn tới mọi dòng log của request. Mối nối thứ ba đi từ metric sang trace: **exemplar** là một trace id được lưu cùng một bucket của histogram, nên bấm vào bucket chậm trên biểu đồ là mở ra một request chậm có thật.',
    },
    { type: 'heading', text: 'Context bị mất ở đâu' },
    {
      type: 'p',
      text: 'Trong một tiến trình, span hiện tại nằm trong một biến thuộc về thread hoặc chuỗi lời gọi async. HTTP client đã được instrument sẽ đọc biến đó rồi ghi header. Ở mọi chỗ trao tay khác, phải có ai đó mang nó đi.',
    },
    {
      type: 'sequence',
      title: 'Một outbox nằm giữa request và hàng đợi',
      actors: ['checkout-api', 'bảng outbox', 'relay', 'Kafka', 'worker'],
      messages: [
        { from: 0, to: 1, label: 'INSERT đơn hàng, message, traceparent', note: 'context nằm chờ trong một cột' },
        { from: 0, to: 0, label: 'trả lời khách, request kết thúc' },
        { from: 2, to: 1, label: 'SELECT các message chưa gửi' },
        { from: 2, to: 3, label: 'publish, header traceparent', note: 'span "send orders", con của context đã lưu' },
        { from: 3, to: 4, label: 'giao message, vài giây sau' },
        { from: 4, to: 4, label: 'đọc header, span "process orders"' },
      ],
    },
    {
      type: 'list',
      items: [
        '**Một cái bảng hay file ở giữa** (outbox trong Kafka Junction, một tác vụ ban đêm): lưu `traceparent` cùng bản ghi. Nếu relay ghi context hiện tại của chính nó, mọi message của một lần đọc sẽ treo vào trace của vòng lặp đọc bảng.',
        '**Hàng đợi message**: bên gửi ghi vào header của message, bên nhận đọc ra. Nhiều thư viện client đã được instrument sẵn. Một proxy hay một định dạng cũ không có header sẽ làm đứt chuỗi.',
        '**Thread pool**: tác vụ chạy trên một thread khác, nơi không có span hiện tại. Trong Java, `Context.taskWrapping(executor)` trao nó sang, và OpenTelemetry Java agent làm điều tương tự cho các pool thông dụng.',
        '**Gateway** xoá các header lạ: hãy cho `traceparent` và `tracestate` đi qua.',
      ],
    },
    {
      type: 'p',
      text: 'Một consumer xử lý 100 message trong một span gặp vấn đề: một span chỉ có **một** cha. Vì thế mới có **span link**, thứ trỏ tới bao nhiêu span khác cũng được. Quy ước của OpenTelemetry cho messaging dùng link làm mối nối mặc định giữa consumer và producer, và cho phép quan hệ cha con với message đơn lẻ. Khác biệt này quan trọng khi lấy mẫu: với quan hệ cha con, producer và consumer là một trace và chung một quyết định. Với link, chúng là hai trace, và một nửa có thể vắng mặt.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Baggage đi xa hơn bạn nghĩ',
      text: 'Header `baggage` mang các cặp giá trị của riêng bạn, ví dụ `tenant=t-17`, tới mọi service phía sau. Nó không tự xuất hiện trên span: phải có mã nguồn hoặc processor chép vào. Nó cũng được gửi kèm lời gọi tới **công ty khác**, trừ khi bạn gỡ nó ở biên. Các service phải chuyển tiếp tới 64 mục và 8.192 byte, và mỗi byte đều cộng vào mỗi lời gọi. Không tên, không email, không token.',
    },
    { type: 'heading', text: 'Lấy mẫu: hãy làm phép tính' },
    {
      type: 'p',
      text: 'Bài đầu tiên đã so sánh head sampling và tail sampling. Giờ là với con số. Một cửa hàng có 600 request mỗi giây, mỗi request 6 span, tạo ra **311 triệu span mỗi ngày**. Giả sử mỗi span 1 KB thì đó là 311 GB. **Head sampling** ở mức 1% còn 3 GB, và cũng chỉ còn 1% số lỗi: nếu một lỗi hiếm xảy ra 100 lần mỗi ngày, xác suất có được dù chỉ một trace của nó là 1 - 0,99^100, khoảng 63%. **Tail sampling** giữ mọi lỗi (0,8%), mọi thứ chậm (0,8%) và 1% phần còn lại thì lưu khoảng 8 GB, và không thiếu lỗi nào.',
    },
    {
      type: 'code',
      title: 'Hai lớp Collector (collector-contrib v0.167.0)',
      code: [
        '# lớp 1, trên mọi node: cùng trace id, cùng một instance của lớp 2',
        'exporters:',
        '  load_balancing:',
        '    routing_key: traceID',
        '    protocol: { otlp: { tls: { insecure: true } } }',
        '    resolver: { dns: { hostname: sampler-headless.monitoring.svc.cluster.local } }',
        '',
        '# lớp 2, vài instance: chờ, rồi quyết định trên cả trace',
        'processors:',
        '  tail_sampling:',
        '    decision_wait: 60s       # dài hơn đường đi chậm nhất, tính cả hàng đợi',
        '    num_traces: 50000        # nhiều hơn số trace mới mỗi giây x decision_wait',
        '    policies:',
        '      - { name: errors, type: status_code, status_code: { status_codes: [ERROR] } }',
        '      - { name: slow, type: latency, latency: { threshold_ms: 2000 } }',
        '      - { name: rest, type: probabilistic, probabilistic: { sampling_percentage: 1 } }',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Con số nào cũng có lý do. **Một instance cho mỗi trace**: Collector chỉ giữ nửa checkout thì không thấy lỗi nào và bỏ nó đi. **`decision_wait`**: span tới sau quyết định sẽ thừa hưởng quyết định đó, nên một lỗi ở giây thứ 40 là quá muộn nếu chỉ chờ 10 giây. **`num_traces`**: 200 trace mới mỗi giây trên mỗi instance trong 60 giây là 12.000 trace. Với 300 giây sẽ là 60.000, vượt giới hạn, và những trace cũ nhất bị ném ra **trước khi** có ai quyết định. Metric `otelcol_processor_tail_sampling_sampling_trace_dropped_too_early` đếm chúng. Cũng lưu ý rằng `latency` đo từ lúc bắt đầu sớm nhất tới lúc kết thúc muộn nhất, nên thời gian nằm trong hàng đợi cũng bị tính là chậm. Và SDK phải gửi tất cả: nếu có head sampling ở phía trước thì lỗi đã bị vứt đi từ đó.',
    },
    { type: 'heading', text: 'Log tốn bao nhiêu, và thứ gì không được nằm trong đó' },
    {
      type: 'p',
      text: 'Log thường là phần lớn nhất của hoá đơn: 600 request mỗi giây, mỗi request 5 dòng 400 byte, là 104 GB mỗi ngày. Hãy bỏ health check, tắt `DEBUG`, lấy mẫu những lần thành công lặp đi lặp lại, và giữ lại lỗi. Kế đến là **cardinality**. Loki tạo một stream cho mỗi tổ hợp giá trị label, nên label dành cho những thứ có ít giá trị: service, namespace, level. Trace id làm label sẽ tạo một stream cho mỗi request, trong khi mặc định một tenant chỉ được có 5.000 stream đang hoạt động. Các id thuộc về nội dung dòng log hoặc structured metadata.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Dữ liệu cá nhân trong log',
      text: 'Một request body được ghi log chứa tên, địa chỉ, đôi khi cả mật khẩu. Log có nhiều người đọc, được chép sang nhiều hệ thống và lưu hàng tháng, và một yêu cầu xoá dữ liệu cá nhân cũng áp dụng ở đó. Hãy ghi id, đừng ghi con người. Chọn trường theo một **danh sách cho phép** ngay trong mã nguồn: danh sách các trường bị cấm luôn sót trường kế tiếp. Processor `redaction` của Collector là tấm lưới thứ hai, không phải thứ nhất. Và nếu một token đã bị ghi vào log, hãy coi như nó đã bị đánh cắp và xoay vòng nó.',
    },
  ],
  check: [
    {
      question: 'Producer và consumer đều đã được instrument. Trace của worker bắt đầu ở "process orders" và không có span cha. Ở giữa, một relay đọc bảng outbox rồi publish. Nguyên nhân dễ xảy ra nhất là gì?',
      options: ['decision_wait của Collector quá ngắn', 'Context không được lưu cùng dòng dữ liệu, nên relay không có gì để chuyển tiếp', 'Đồng hồ của worker bị lệch', 'Trace id quá dài cho một header của Kafka'],
      answer: 1,
      explanation: 'Context sống trong bộ nhớ của producer. Relay là một tiến trình khác và bắt đầu từ con số không. Nếu là vấn đề lấy mẫu, bạn sẽ thấy span bị thiếu cha chứ không phải một trace id mới.',
    },
    {
      question: 'Ba Collector chạy tail sampling sau một Kubernetes Service bình thường. Lỗi được giữ, nhưng trace của chúng bị thủng. Vì sao?',
      options: ['Mỗi Collector chỉ thấy vài span của một trace và tự quyết định một mình', 'Tỷ lệ lấy mẫu quá thấp', 'Tail sampling chỉ giữ những span có lỗi', 'num_traces quá lớn'],
      answer: 0,
      explanation: 'Instance thấy lỗi giữ lại mảnh của nó, các instance khác bỏ mảnh của mình. Một lớp đầu với exporter load_balancing sẽ gửi mọi span của một trace id tới cùng một instance.',
    },
    {
      question: '500 trace mới mỗi giây tới một Collector. num_traces là 50.000. Có người tăng decision_wait từ 60 lên 180 giây. Điều gì xảy ra?',
      options: ['Không có gì, trace chỉ xuất hiện chậm hơn', 'Collector lưu số trace gấp 3 lần vào Tempo', 'Từ giờ span tới muộn bị bỏ qua', '90.000 trace sẽ phải chờ, nên những trace cũ nhất bị bỏ mà không có quyết định'],
      answer: 3,
      explanation: '500 x 180 = 90.000. Chỉ có chỗ cho 50.000, nên trace bị đẩy ra sau khoảng 100 giây, trước khi được quyết định. Hãy tăng num_traces cùng với bộ nhớ, hoặc thêm instance.',
    },
    {
      question: 'Bạn muốn tìm mọi dòng log của một trace trong Loki. Trace id nên nằm ở đâu?',
      options: ['Trong một label, vì label được đánh chỉ mục', 'Trong câu thông điệp, để người đọc được', 'Trong một trường của dòng log hoặc trong structured metadata', 'Trong tên file log'],
      answer: 2,
      explanation: 'Nếu là label, mỗi request tạo ra một stream mới, và Loki không được xây cho việc đó. Nếu là một trường, bạn chọn service bằng label rồi lọc các dòng theo trace id.',
    },
  ],
};
