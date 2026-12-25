import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một đơn hàng, nhiều cơ sở dữ liệu' },
    {
      type: 'p',
      text: 'Trong một khối monolith, đặt hàng là một transaction: thêm đơn hàng, trừ tồn kho, ghi nhận thanh toán, `COMMIT`. Hoặc mọi thứ đã xảy ra, hoặc không có gì. Khi đơn hàng, kho và thanh toán mỗi bên sở hữu một cơ sở dữ liệu, không `COMMIT` nào bao trùm được cả ba, còn đơn vị vận chuyển nhận kiện hàng thì thậm chí không phải hệ thống của bạn. Tiến trình có thể dừng giữa hai bước bất kỳ, và phải có ai đó quyết định chuyện gì xảy ra khi ấy.',
    },
    {
      type: 'p',
      text: 'Câu trả lời kinh điển là **two-phase commit** (2PC, commit hai pha). Một coordinator yêu cầu mọi cơ sở dữ liệu chuẩn bị; mỗi bên ghi thay đổi xuống đĩa, giữ nguyên lock và hứa rằng mình commit được; rồi coordinator bảo tất cả commit. PostgreSQL hỗ trợ việc này bằng `PREPARE TRANSACTION`, nhưng tính năng này mặc định tắt (`max_prepared_transactions = 0`), và tài liệu nói rằng có lẽ bạn không nên dùng lệnh này trừ khi đang viết một transaction manager. Điểm yếu nằm ở khoảng thời gian giữa hai pha. Nếu coordinator biến mất đúng lúc đó, bên tham gia không được commit cũng không được rollback. Nó phải giữ lock và chờ.',
    },
    {
      type: 'code',
      title: 'Một transaction không ai quay lại đón (PostgreSQL)',
      code: `BEGIN;
UPDATE stock SET available = available - 1 WHERE sku = 'lamp-4411';
PREPARE TRANSACTION 'order-7301';      -- lời hứa; ngay sau đó coordinator sập

-- hai giờ sau, từ một session bất kỳ
SELECT gid, prepared, database FROM pg_prepared_xacts;
    gid     |           prepared            | database
------------+-------------------------------+-----------
 order-7301 | 2026-12-21 09:12:44.318207+00 | inventory
(1 row)
-- lock trên dòng lamp-4411 vẫn bị giữ, và VACUUM không dọn được phía sau nó

ROLLBACK PREPARED 'order-7301';        -- con người phải đoán: các bên kia đã commit chưa?`,
    },
    {
      type: 'p',
      text: '2PC có chỗ đứng bên trong một sản phẩm, nơi một đội vận hành cả coordinator lẫn mọi bên tham gia: các cơ sở dữ liệu SQL phân tán dùng nó giữa các shard của chính mình, với một coordinator bản thân cũng được nhân bản. Giữa các dịch vụ thì hiếm khi dùng được. Mọi bên phải cùng sống vào đúng một thời điểm, một bên chậm sẽ giữ lock ở tất cả các bên còn lại, còn API HTTP, phần lớn message broker và các công ty khác thì hoàn toàn không tham gia được.',
    },
    { type: 'heading', text: 'Saga: nhiều transaction và một kế hoạch' },
    {
      type: 'p',
      text: '**Saga** từ bỏ transaction lớn duy nhất. Nó là một chuỗi transaction cục bộ, mỗi dịch vụ một cái, và cái nào cũng commit ngay. Nếu một bước sau thất bại, các bước đã xong được hoàn tác bằng những transaction tiếp theo, gọi là **bước bù trừ** (compensation). Đổi lại việc không bao giờ giữ lock xuyên qua các dịch vụ, bạn mất tính cô lập: trong lúc saga chạy, ai cũng nhìn thấy các trạng thái trung gian của nó.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Bước bù trừ được (compensable)', definition: 'Bước mà một bước sau có thể hoàn tác: giữ hàng (nhả ra), giữ tiền trên thẻ (huỷ lệnh giữ).' },
        { term: 'Bước pivot', definition: 'Điểm không thể quay lại. Nếu nó thành công, saga sẽ được hoàn tất; nếu bị từ chối, saga được bù trừ. Ở đây: giao kiện hàng cho đơn vị vận chuyển.' },
        { term: 'Bước lặp lại được (retryable)', definition: 'Bước đứng sau pivot. Nó không có bước bù trừ và rốt cuộc phải thành công, nên được lặp lại cho tới khi xong: thu khoản tiền đã giữ, gửi thư xác nhận.' },
        { term: 'Orchestrator', definition: 'Thành phần biết toàn bộ kế hoạch, gửi lệnh đi và lưu lại mỗi saga đã đi tới đâu.' },
      ],
    },
    {
      type: 'table',
      head: ['Bước', 'Loại', 'Bước bù trừ', 'Điều mà bước bù trừ không hoàn tác được'],
      rows: [
        ['Giữ hàng', 'bù trừ được', 'Nhả hàng', 'Trong lúc đó một khách khác đọc thấy "hết hàng" và bỏ đi'],
        ['Giữ tiền trên thẻ', 'bù trừ được', 'Huỷ lệnh giữ', 'Khoản giữ có thể còn hiện trong ứng dụng ngân hàng nhiều ngày'],
        ['Thu tiền', 'bù trừ được, nhưng tốn kém', 'Hoàn tiền', 'Hai lần chuyển trên sao kê, và khoản phí thường không được trả lại'],
        ['Giao kiện hàng', '**pivot**', 'không có', 'Tất cả: hàng đã đi rồi'],
        ['Gửi thư xác nhận', 'lặp lại được', 'không có', 'Thư không thu hồi được, chỉ có thể gửi thêm một thư nữa'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Bù trừ không phải rollback',
      text: 'Rollback làm như thể chưa có gì xảy ra. Bù trừ là một sự kiện nghiệp vụ mới, xảy ra **sau** sự kiện đầu, ai cũng thấy, và có thể thất bại như mọi bước khác. Vì vậy hãy xếp các bước theo mức đau đớn khi phải hoàn tác. Kiểm tra và giữ chỗ đứng trước, rồi tới pivot, rồi tới những việc chắc chắn thành công nếu cứ lặp lại. Đó là lý do các cửa hàng giữ tiền trên thẻ khi đặt hàng và chỉ thu tiền khi kiện hàng rời kho.',
    },
    { type: 'heading', text: 'Ai cầm nhịp?' },
    {
      type: 'table',
      head: ['', 'Choreography', 'Orchestration'],
      rows: [
        ['Cách chạy', 'Mỗi dịch vụ lắng nghe sự kiện và phát sự kiện của mình: `OrderPlaced`, `StockReserved`, `PaymentDeclined`', 'Một thành phần gửi lệnh và nhận câu trả lời'],
        ['Kế hoạch nằm ở đâu', 'Rải khắp các subscription của mọi dịch vụ', 'Ở một nơi, đọc được và test được'],
        ['"Đơn 7301 đang ở đâu?"', 'Phải gom sự kiện của mọi dịch vụ', 'Một dòng trong bảng của orchestrator'],
        ['Thêm một bước', 'Nhiều dịch vụ phải sửa, và rất dễ vô tình tạo thành vòng lặp', 'Sửa orchestrator'],
        ['Rủi ro', 'Không ai nhận ra rằng một sự kiện chẳng có ai nghe', 'Quy tắc nghiệp vụ của mọi dịch vụ dồn về orchestrator'],
        ['Hợp với', 'Hai hay ba bước, ít nhánh lỗi', 'Nhiều bước hơn, có bù trừ, có hạn chót, có người hỏi về trạng thái'],
      ],
    },
    {
      type: 'p',
      text: 'Dù chọn cách nào, có hai quy tắc luôn đúng. Thứ nhất, một dịch vụ phải sửa bảng của mình và báo cho bên kế tiếp trong **một** transaction cục bộ, nếu không một cú sập ở giữa sẽ làm đứt chuỗi. Đó chính là mẫu outbox ở Nút giao Kafka. Thứ hai, trạng thái của saga phải nằm trong cơ sở dữ liệu và được ghi **trước** mỗi bước: "sắp đặt gửi kiện hàng cho đơn 7301, mã yêu cầu 7301-ship". Sau khi khởi động lại, orchestrator đọc dòng đó và chạy tiếp. Các workflow engine như Temporal, Camunda hay AWS Step Functions lo phần sổ sách này cho bạn.',
    },
    { type: 'heading', text: 'Timeout không phải lời từ chối' },
    {
      type: 'p',
      text: 'Khoảnh khắc nguy hiểm trong một saga không phải là lỗi. `402` hay `422` là câu trả lời rõ ràng, và bạn bù trừ. Timeout thì để ngỏ ba khả năng: yêu cầu chưa từng tới nơi, nó còn đang chạy, hoặc nó đã được thực hiện mà câu trả lời bị mất. Saga nào coi đó là thất bại sẽ hoàn tiền cho một đơn đang trên đường tới tay khách. Huỷ cho chắc cũng không giúp được, vì lệnh huỷ có thể tới **trước** khi yêu cầu mà nó định huỷ kịp hoàn tất.',
    },
    {
      type: 'sequence',
      title: 'Hỏi lại, với cùng một mã',
      actors: ['dịch vụ đơn hàng', 'đơn vị vận chuyển'],
      messages: [
        { from: 0, to: 1, label: 'POST /shipments', note: 'Idempotency-Key: 7301-ship' },
        { from: 0, to: 0, label: 'timeout sau 5 giây', note: 'trạng thái vẫn là "đã yêu cầu đặt gửi"' },
        { from: 0, to: 1, label: 'POST /shipments', note: 'cùng key' },
        { from: 1, to: 0, label: '409 Conflict', note: 'yêu cầu đầu tiên vẫn đang chạy' },
        { from: 0, to: 1, label: 'POST /shipments', note: 'cùng key, muộn hơn một chút' },
        { from: 1, to: 0, label: '200, đã đặt gửi', note: 'kết quả của yêu cầu đầu tiên' },
      ],
    },
    {
      type: 'list',
      items: [
        '**Mọi bước và mọi bước bù trừ đều idempotent.** Hãy tạo key từ saga và tên bước (`7301-ship`), đừng tạo từ lần thử, nếu không lần lặp lại sẽ là đơn đặt cho kiện hàng thứ hai. Sàn giao dịch API cho thấy server lưu các key này ra sao.',
        '**Bước bù trừ chịu được thứ tự đảo lộn.** Một lệnh `release` cho khoản giữ chưa tồn tại cần được ghi lại, để lệnh `reserve` tới muộn với cùng mã bị từ chối.',
        '**Hạn chót kết thúc ở pivot.** Trước nó, hãy bỏ cuộc sau một thời gian rồi bù trừ. Sau nó, chỉ còn cách lặp lại và cuối cùng là con người, nên hãy đưa saga vào một danh sách có người theo dõi.',
        '**Đối soát.** Mỗi giờ hay mỗi ngày, hãy so sổ của mình với sổ của nhà cung cấp thanh toán và đơn vị vận chuyển. Việc này tìm ra những gì mà mô hình lỗi của bạn đã bỏ sót.',
      ],
    },
    { type: 'heading', text: 'Sống thiếu tính cô lập' },
    {
      type: 'table',
      head: ['Điều gì sai', 'Ví dụ', 'Cách đối phó'],
      rows: [
        ['Dirty read', 'Cửa hàng gỡ chiếc đèn vì hết hàng; một lát sau đơn hàng bị bù trừ', '**Semantic lock**: dòng dữ liệu ghi "đang được đơn 7301 giữ", không ghi "đã hết", và bên đọc xử lý đúng như vậy'],
        ['Lost update', 'Khách đổi địa chỉ trong lúc kiện hàng đang được đặt gửi', 'Trạng thái đơn hàng quyết định: không cho sửa khi còn `PENDING`, hoặc đặt điều kiện trên phiên bản đã đọc'],
        ['Quyết định trên dữ liệu cũ', 'Giá hay hạn mức tín dụng đã đổi kể từ bước đầu', 'Đọc lại giá trị ở đúng bước phụ thuộc vào nó, và cập nhật có điều kiện'],
        ['Các bước đến sai thứ tự', '`released` được xử lý trước `reserved`', 'Dùng phép cập nhật giao hoán được (cộng và trừ thay vì gán), hoặc phiên bản cho từng bản ghi'],
      ],
    },
    {
      type: 'code',
      title: 'Semantic lock trong dịch vụ kho (SQL)',
      code: `-- giữ hàng: mỗi đơn một dòng, kèm điều kiện là còn đủ hàng
UPDATE stock
SET    held = held + 1
WHERE  sku = 'lamp-4411' AND on_hand - held >= 1;      -- UPDATE 0: trả lời "đang giữ hoặc đã hết"

INSERT INTO reservations (order_id, sku, state, expires_at)
VALUES (7301, 'lamp-4411', 'HELD', now() + interval '30 minutes');

-- cả hai trong một transaction. Sau đó, đúng một trong hai:
--   xác nhận:  on_hand - 1, held - 1, state = 'SHIPPED'
--   nhả ra:    held - 1, state = 'RELEASED'
-- expires_at dùng để báo động: hãy hỏi saga trước khi nhả thứ trông như bị bỏ quên`,
    },
    { type: 'heading', text: 'Các dịch vụ tìm thấy nhau ra sao' },
    {
      type: 'p',
      text: 'Tất cả những điều trên giả định dịch vụ đơn hàng biết thanh toán đang chạy ở đâu, trong khi các instance đến rồi đi theo mỗi lần deploy. **Service discovery** là một danh sách các instance khoẻ mạnh cùng cách để hỏi danh sách đó. Trong Kubernetes, danh sách được giữ sẵn cho bạn: một pod gia nhập endpoint của Service khi readiness probe của nó thành công. **API gateway** dùng chính danh sách này cho các lời gọi từ bên ngoài và thêm những gì thuộc về cửa ngõ: TLS, xác thực, giới hạn tần suất, định tuyến theo đường dẫn. Nó không nên chứa saga.',
    },
    {
      type: 'table',
      head: ['Cách', 'Ai chọn instance', 'Điều cần biết'],
      rows: [
        ['Tên DNS với một IP ảo cố định (ClusterIP của Kubernetes)', 'Node, một lần cho mỗi **kết nối**', 'Client giữ mãi một kết nối HTTP/2 hay gRPC sẽ gửi mọi thứ vào một pod'],
        ['DNS với một bản ghi cho mỗi instance (headless Service, DNS của Consul)', 'Client', 'Client giữ câu trả lời lâu hơn bạn tưởng; địa chỉ đã chết vẫn được dùng cho tới khi chúng hỏi lại'],
        ['Registry có API (Consul, Eureka)', 'Thư viện phía client, theo từng request', 'Consul báo thay đổi qua long polling; client Eureka tải lại danh sách mỗi 30 giây nên có thể bị cũ. Ngôn ngữ nào cũng cần có thư viện'],
        ['Service mesh (Envoy cạnh pod hoặc trên node)', 'Proxy, theo từng request', 'Ứng dụng chỉ gọi một cái tên; retry giờ có ở hai tầng, nên hãy đếm chúng'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Trước khi dựng một saga',
      text: 'Hãy hỏi xem hai thứ phải thay đổi cùng nhau có thật sự cần nằm ở hai dịch vụ không. Nếu đơn hàng và tồn kho luôn được cùng một đội sửa trong cùng một bước, một cơ sở dữ liệu và một `COMMIT` là thiết kế tốt hơn. Nếu chúng vẫn tách rời, hãy viết ra cho từng bước: bước bù trừ, key và hạn chót của nó, rồi viết test giết orchestrator ở giữa mọi cặp bước. Bài lab bên cạnh phát lại đúng một buổi tối như thế.',
    },
  ],
  check: [
    {
      question: 'Việc đặt gửi kiện hàng bị timeout sau 5 giây. Dịch vụ đơn hàng biết được gì?',
      options: ['Việc đặt gửi đã thất bại, nên có thể hoàn tiền', 'Việc đặt gửi đã thành công, vì yêu cầu đã được gửi đi', 'Không biết gì về kết quả, nên nó hỏi lại với cùng key', 'Đơn vị vận chuyển đang sập, nên thử một đơn vị khác'],
      answer: 2,
      explanation: 'Yêu cầu có thể đã mất, còn đang chạy hoặc đã xong. Lặp lại nó với cùng idempotency key là nước đi duy nhất an toàn trong cả ba trường hợp. Chuyển sang đơn vị khác có thể thành kiện hàng thứ hai.',
    },
    {
      question: 'Thứ tự nào không bao giờ chuyển tiền cho một đơn không giao được, và không bao giờ gửi đi kiện hàng chưa trả tiền?',
      options: ['Giữ tiền trên thẻ, đặt gửi, thu tiền', 'Thu tiền, đặt gửi, hoàn tiền nếu thất bại', 'Đặt gửi, giữ tiền trên thẻ, thu tiền', 'Đặt gửi và thu tiền song song'],
      answer: 0,
      explanation: 'Lệnh giữ tiền vẫn có thể bị từ chối và bỏ đi không mất gì. Sau pivot chỉ còn việc thu tiền, vốn được trông đợi là sẽ thành công nếu lặp lại. Thu tiền trước thì mỗi địa chỉ bị từ chối là một lần hoàn tiền.',
    },
    {
      question: 'Điểm yếu chính của two-phase commit giữa các dịch vụ là gì?',
      options: ['Nó cần ba vòng đi về thay vì hai', 'Nó chỉ chạy với cơ sở dữ liệu NoSQL', 'Nó làm mất dữ liệu khi một bên tham gia khởi động lại', 'Bên đã prepare phải giữ lock và chờ nếu coordinator biến mất'],
      answer: 3,
      explanation: 'Sau lời hứa, bên tham gia không được tự quyết định. Cho tới khi coordinator trở lại, các dòng của nó vẫn bị khoá. Transaction đã prepare sống sót qua khởi động lại, và chính vì thế chúng có thể chặn hàng giờ.',
    },
    {
      question: 'Tồn kho được trừ ngay và cộng lại nếu đơn thất bại. Khách thứ hai được báo "hết hàng" hai giây trước khi đơn đầu bị từ chối. Cách đối phó nào phù hợp?',
      options: ['Timeout dài hơn cho khách thứ hai', 'Semantic lock: hiện món hàng là đang được giữ cho tới khi saga đầu kết thúc', 'Choreography thay cho orchestration', 'Chạy bước bù trừ hai lần'],
      answer: 1,
      explanation: 'Khách thứ hai đã đọc một trạng thái không tồn tại lâu, tức là dirty read. Nếu khoản giữ được đánh dấu là tạm thời, bên đọc có thể chờ hoặc đề nghị vào danh sách chờ thay vì kết luận hẳn.',
    },
  ],
};
