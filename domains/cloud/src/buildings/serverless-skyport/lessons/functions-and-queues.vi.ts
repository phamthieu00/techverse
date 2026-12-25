import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Máy chủ chỉ tồn tại cho một request' },
    {
      type: 'p',
      text: 'Với **AWS Lambda**, bạn tải lên một function và AWS chạy nó khi có chuyện xảy ra: một request HTTP, một message trong hàng đợi, một object mới trong bucket, một lịch hẹn giờ. Không có instance nào phải vá, và không phải trả tiền khi không có gì xảy ra. Máy chủ thì vẫn còn đó, và thói quen của chúng thành chuyện của bạn: chúng phải khởi động, số lượng có hạn, và chúng làm lại việc cũ. Bài này nói về những thói quen ấy.',
    },
    {
      type: 'sequence',
      title: 'Khởi động lạnh và khởi động ấm',
      actors: ['bên gọi', 'Lambda', 'execution environment'],
      messages: [
        { from: 0, to: 1, label: 'gọi function' },
        { from: 1, to: 2, label: 'tạo mới: nạp mã, khởi động runtime', note: 'cold start' },
        { from: 2, to: 2, label: 'chạy phần mã ngoài handler', note: 'import, client, kết nối' },
        { from: 2, to: 0, label: 'handler chạy, trả lời' },
        { from: 0, to: 1, label: 'gọi lần nữa' },
        { from: 1, to: 2, label: 'rã đông chính environment đó', note: 'ấm: chỉ chạy handler' },
      ],
    },
    {
      type: 'p',
      text: '**Execution environment** (môi trường thực thi) là một cỗ máy nhỏ, cách ly, dành cho một phiên bản của một function. Nó xử lý **mỗi lần một request**. Trả lời xong, nó bị đóng băng và được giữ lại một thời gian; request sau có thể gặp lại nó, còn nguyên biến toàn cục và kết nối đang mở, mà cũng có thể không. Vì vậy hãy tạo client và kết nối bên ngoài handler, và đừng bao giờ trông chờ còn thứ gì trong bộ nhớ hay `/tmp`. Lần chạy đầu trong environment mới phải trả giá cho việc chuẩn bị. Đó là **cold start**, có tính tiền như mọi khoảng thời gian khác, và nó xảy ra mỗi khi số request song song tăng lên, không chỉ sau một đêm vắng. Gói mã nhỏ hơn và ít import hơn là cách giúp được nhiều nhất.',
    },
    { type: 'heading', text: 'Bộ nhớ chính là nút chỉnh CPU' },
    {
      type: 'table',
      head: ['Bộ nhớ', 'Phần của một vCPU', 'Một đơn: chờ 0,4 giây, tính toán 0,25 giây', 'Tiền tính toán cho một triệu đơn'],
      rows: [
        ['128 MB', '7 %', '3,86 giây', '$6.43'],
        ['512 MB', '29 %', '1,26 giây', '$8.43'],
        ['1.024 MB', '58 %', '0,83 giây', '$11.09'],
        ['1.769 MB', '100 %', '0,65 giây', '$14.97'],
        ['3.008 MB', '170 %', '0,65 giây', '$25.46'],
      ],
    },
    {
      type: 'p',
      text: 'Bạn chọn bộ nhớ từ 128 tới 10.240 MB, và CPU đi theo đúng tỷ lệ: 1.769 MB là trọn một vCPU. Giá bằng bộ nhớ × thời gian, nên một function chỉ tính toán thì tốn gần như nhau ở mọi mức dưới ngưỡng đó, chỉ là nhanh hơn. Thời gian chờ thì khác, vì bạn trả tiền cho bộ nhớ trong lúc chẳng có gì xảy ra. Trên một vCPU, mã đơn luồng không được lợi gì thêm. Bảng này dùng giá niêm yết của arm64 ở eu-west-1 tại thời điểm viết, cho handler xử lý đơn trong bài lab của toà nhà này. Hãy đo function của chính bạn ở ba bốn mức thay vì đoán.',
    },
    { type: 'heading', text: 'Concurrency: bao nhiêu cái cùng lúc' },
    {
      type: 'p',
      text: '**Concurrency** (độ song song) là số environment đang làm việc tại một thời điểm: số request mỗi giây × số giây mỗi request. 200 request mỗi giây, mỗi cái 0,5 giây, thì cần 100. Một tài khoản khởi đầu với 1.000 mỗi Region, mọi function dùng chung, và tài khoản mới có thể được ít hơn. Vượt giới hạn, bên gọi nhận lỗi 429. Mỗi function cũng chỉ tăng được thêm 1.000 environment sau mỗi 10 giây.',
    },
    {
      type: 'table',
      head: ['Thiết lập', 'Làm gì', 'Giá', 'Dùng để'],
      rows: [
        ['Reserved concurrency', 'Dành riêng một phần giới hạn của tài khoản cho một function. Vừa là bảo đảm, vừa là trần', 'Miễn phí', 'Bảo vệ một function quan trọng, hoặc bảo vệ cơ sở dữ liệu khỏi chính nó'],
        ['Provisioned concurrency', 'Giữ sẵn các environment đã khởi tạo cho một phiên bản hoặc alias', 'Theo GB-giây, dùng hay không cũng tính', 'Tránh cold start trên một luồng đều đặn và nhạy với độ trễ'],
        ['SnapStart', 'Khởi động từ snapshot của một environment đã khởi tạo, với một số runtime', 'Tuỳ runtime', 'Rút ngắn lần khởi động chậm mà không trả tiền cho environment ngồi chơi'],
        ['Maximum concurrency của nguồn SQS', 'Giới hạn số lô của hàng đợi này chạy cùng lúc, từ 2 tới 1.000', 'Miễn phí', 'Rút hàng đợi theo tốc độ mà hệ thống phía sau chịu được'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Mỗi environment mang theo một kết nối riêng',
      text: 'Connection pool trong function chỉ phục vụ mỗi lần một request, nên 500 environment nghĩa là 500 kết nối. Cơ sở dữ liệu quan hệ sẽ đầu hàng từ lâu trước Lambda. Hãy giới hạn concurrency, mở mỗi environment một kết nối bên ngoài handler, và đặt **RDS Proxy** ở giữa. Nó cho nhiều client dùng chung một số ít kết nối tới cơ sở dữ liệu.',
    },
    { type: 'heading', text: 'Timeout ngắn nhất là cái thắng' },
    {
      type: 'list',
      items: [
        '**Timeout của function**: 3 giây nếu bạn không đổi, tối đa 30 phút. Hãy đặt cao hơn lần chạy bình thường chậm nhất một chút. Khi chạm mốc đó, environment bị dừng ngay giữa một dòng mã.',
        '**API Gateway** không chờ lâu như vậy. REST API mặc định cho integration 29 giây, và chỉ API loại Regional và private mới xin tăng được. HTTP API cho tối đa 30 giây. Client nhận lỗi trong khi function vẫn chạy tiếp, và thường thì họ thử lại.',
        '**Việc gì dài hơn thế là một job.** Hãy nhận việc, đưa vào hàng đợi, trả lời `202` kèm một ID, rồi để client quay lại hỏi kết quả hoặc chờ thông báo.',
        '**Các lời gọi bên trong function** cần timeout ngắn hơn timeout của chính nó. Nếu không, một đối tác chậm sẽ ngốn hết thời gian và bạn không kịp ghi log lý do.',
      ],
    },
    { type: 'heading', text: 'Hàng đợi đứng trước function' },
    {
      type: 'p',
      text: '*Event source mapping* đọc hàng đợi giúp bạn và gọi function với một lô, mặc định tối đa 10 message. Message đang được xử lý không biến mất, chỉ bị **giấu đi** trong khoảng **visibility timeout** (mặc định 30 giây). Nếu function thành công, Lambda xoá cả lô. Nếu không, các message hiện ra lại khi hết giờ. Đó là lý do SQS chỉ hứa *ít nhất một lần*, và là lý do bạn cần bốn thiết lập dưới đây.',
    },
    {
      type: 'code',
      title: 'Hàng đợi, dead-letter queue và mapping ăn khớp với nhau',
      code: [
        '# timeout của function là 30 s, nên hàng đợi chờ 6 × 30 s',
        '$ aws sqs set-queue-attributes --queue-url "$QUEUE_URL" --attributes \'{',
        '    "VisibilityTimeout": "180",',
        '    "RedrivePolicy": "{\\"deadLetterTargetArn\\":\\"arn:aws:sqs:eu-west-1:123456789012:orders-dlq\\",\\"maxReceiveCount\\":\\"5\\"}" }\'',
        '',
        '$ aws lambda create-event-source-mapping --function-name charge-orders \\',
        '    --event-source-arn arn:aws:sqs:eu-west-1:123456789012:orders-to-charge \\',
        '    --batch-size 10 --scaling-config \'{"MaximumConcurrency": 20}\' \\',
        '    --function-response-types ReportBatchItemFailures',
        '',
        '# handler trả về gì khi chỉ message 7 bị lỗi',
        '{ "batchItemFailures": [ { "itemIdentifier": "059f36b4-87a3-44ab-83d2-661975830a7d" } ] }',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Visibility timeout ≥ 6 × timeout của function**, cộng batch window nếu có dùng. Nếu nó ngắn hơn một lần chạy, hàng đợi đưa đúng các message đó cho environment thứ hai trong khi cái đầu vẫn đang làm. Lambda kiểm tra cặp số này khi bạn tạo hoặc sửa mapping, nhưng không kiểm tra khi bạn đổi timeout của function.',
        '**Partial batch response.** Không có nó, một message lỗi kéo cả lô quay lại, kể cả chín cái đã xong. Có nó, chỉ những cái được báo mới quay lại. Handler phải bắt lỗi theo từng message; một exception lọt ra ngoài vẫn làm hỏng tất cả.',
        '**Dead-letter queue** nhận các message đã được nhận `maxReceiveCount` lần, nên đặt từ 5 trở lên để qua được các trục trặc ngắn. Không có nó, một message độc (poison message) quay vòng cho tới khi hết thời gian lưu giữ, mặc định 4 ngày. Hãy đặt cảnh báo ngay từ message đầu tiên rơi vào đó, và cho nó thời gian lưu giữ dài hơn hàng đợi nguồn.',
        '**Muốn rút hàng đợi chậm lại thì dùng maximum concurrency**, đừng dùng reserved concurrency thấp. Nếu chính function bị throttle, message có thể dùng hết số lần nhận mà chưa một lần được thử.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Hãy làm cho lần giao thứ hai thành vô hại',
      text: 'Không thiết lập nào biến *ít nhất một lần* thành *đúng một lần*. Handler **idempotent** cho cùng một kết quả dù message tới bao nhiêu lần. Hãy gửi mã đơn hàng làm idempotency key của lần thanh toán. Nếu công việc là ghi vào cơ sở dữ liệu của chính bạn, hãy chèn mã đó vào một bảng có ràng buộc unique **trong cùng transaction** với lần ghi. Các mẫu outbox và consumer ở Nút giao Kafka trên Thành phố Backend nói kỹ hơn về chuyện này.',
    },
    { type: 'heading', text: 'Rẻ khi vắng, chưa chắc rẻ khi đông' },
    {
      type: 'table',
      head: ['Request mỗi tháng', 'HTTP API', 'Request của Lambda', 'Tính toán của Lambda', 'Tổng', 'Hai m7g.large, luôn bật'],
      rows: [
        ['1 triệu', '$1.11', '$0.20', '$0.67', '$1.98', '$132.86'],
        ['500 triệu', '$533.00', '$100.00', '$333.34', '$966.34', '$132.86'],
      ],
    },
    {
      type: 'p',
      text: 'Bảng này giả định 100 ms ở 512 MB trên arm64, giá niêm yết ở eu-west-1 tại thời điểm viết, không tính free tier. Hai máy chủ chưa kèm load balancer, và phải có người vá chúng, nên phép so sánh chỉ là ước chừng. Điều đáng nhớ là hình dạng: function tính tiền theo request, máy chủ tính tiền theo giờ. 500 triệu mỗi tháng là khoảng 190 request mỗi giây, mức mà hai máy chủ bận rộn hoàn toàn có thể gánh. Hãy chọn function cho công việc hiếm, thất thường hoặc gắn với một sự kiện. Với dòng tải đều đặn, hãy tính lại, và để ý rằng lớp API đứng trước có thể đắt hơn cả đoạn mã đứng sau.',
    },
  ],
  check: [
    {
      question: 'Một function đơn luồng tính toán 0,5 giây ở 1.769 MB và hầu như không chờ gì. Bạn cho nó 3.538 MB. Chuyện gì xảy ra?',
      options: ['Nó mất một nửa thời gian với cùng chi phí', 'Nó mất gần như ngần ấy thời gian và tốn khoảng gấp đôi', 'Nó không còn cold start nữa', 'Nó xử lý được hai request cùng lúc trong một environment'],
      answer: 1,
      explanation: 'Ở 1.769 MB, function đã có trọn một vCPU. Một luồng không dùng được vCPU thứ hai, nên bạn trả tiền cho gấp đôi bộ nhớ trong cùng khoảng thời gian.',
    },
    {
      question: 'Timeout của function được tăng từ 30 lên 180 giây. Visibility timeout của hàng đợi SQS vẫn là 60. Chuyện gì có thể xảy ra với một lô mất 120 giây?',
      options: ['Lambda từ chối thay đổi timeout', 'Lô bị dừng sau 60 giây', 'Hàng đợi giao các message lần thứ hai trong khi lần chạy đầu vẫn đang làm', 'Các message đi thẳng vào dead-letter queue'],
      answer: 2,
      explanation: 'Sau 60 giây, các message hiện ra lại và một environment khác nhận chúng. Lambda chỉ so hai giá trị này khi event source mapping được tạo hoặc sửa.',
    },
    {
      question: 'Một message trong lô mười cái lần nào cũng ném exception. Chín cái kia bị trừ tiền nhiều lần. Thay đổi nào dành cho tình huống này?',
      options: ['ReportBatchItemFailures với handler trả về các ID bị lỗi', 'Thêm bộ nhớ cho function', 'Provisioned concurrency', 'Kéo dài thời gian lưu giữ của hàng đợi'],
      answer: 0,
      explanation: 'Không có partial response, cả lô quay lại hàng đợi. Có nó, chỉ message lỗi quay lại, và sau đủ số lần nhận thì chuyển sang dead-letter queue.',
    },
    {
      question: 'Trong đợt giảm giá, một function mở rộng tới 600 environment và cơ sở dữ liệu PostgreSQL từ chối kết nối. Bước đầu tiên tốt nhất là gì?',
      options: ['Tăng bộ nhớ của function', 'Mở kết nối trong handler rồi đóng ở cuối', 'Xin tăng concurrency của tài khoản', 'Giới hạn concurrency và đặt RDS Proxy giữa function và cơ sở dữ liệu'],
      answer: 3,
      explanation: 'Mỗi environment giữ kết nối riêng. Một giới hạn giữ con số đó trong tầm kiểm soát, và proxy cho nhiều client dùng chung ít kết nối. Mở kết nối cho từng request chỉ thêm tải mà không hạ được đỉnh.',
    },
  ],
};
