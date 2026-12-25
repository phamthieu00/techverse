import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một cái bảng không bao giờ kết thúc' },
    {
      type: 'p',
      text: 'Job chạy đêm hỏi: hôm qua đã xảy ra chuyện gì? Ngày đã hết, mọi dòng đã có mặt, và câu trả lời là cuối cùng. Job streaming hỏi đúng câu đó trong khi ngày còn đang trôi. Đầu vào của nó không có điểm kết, nên nó không bao giờ chắc được rằng mọi thứ đã tới đủ. Phần lớn những gì đặc biệt ở xử lý luồng đều bắt nguồn từ một vấn đề này: **khi nào thì một kết quả là xong, và nếu nó chưa xong thì sao?** Thuật ngữ ở đây là của Apache Flink (phiên bản 2.4); Spark Structured Streaming và Apache Beam dùng chung phần lớn. Kafka Streams có cùng ý tưởng dưới tên khác: stream time và grace period thay cho watermark, và hopping window cho thứ Flink gọi là sliding.',
    },
    { type: 'heading', text: 'Hai chiếc đồng hồ, ba kiểu cửa sổ' },
    {
      type: 'p',
      text: '**Event time** là lúc sự việc xảy ra: mốc thời gian nằm trong bản ghi. **Processing time** là lúc máy xử lý nó: chiếc đồng hồ trên tường. Một đơn đặt trong thang máy lúc 12:00:40 và gửi đi lúc 12:01:18 thuộc về 12:00 theo đồng hồ thứ nhất, và 12:01 theo đồng hồ thứ hai. Processing time đơn giản, không bao giờ phải chờ, và hợp khi sau này không ai so lại các con số, chẳng hạn một cảnh báo tải. Với bất cứ thứ gì dùng để đếm, tính tiền hay so sánh, hãy dùng event time. Lý lẽ quyết định là **đọc lại (replay)**: sau một lỗi, bạn đọc lại ba ngày sự kiện trong một giờ. Theo event time, bạn nhận được đúng các cửa sổ như trước. Theo processing time, ba ngày dồn hết vào một giờ.',
    },
    {
      type: 'table',
      head: ['Cửa sổ', 'Hình dạng', 'Câu hỏi', 'Cẩn thận với'],
      rows: [
        ['**Tumbling**', 'kích thước cố định, nằm sát nhau', 'số đơn mỗi phút, doanh thu mỗi ngày', 'Cửa sổ một ngày tính theo UTC trừ khi bạn đặt offset'],
        ['**Sliding**', 'kích thước cố định, cứ mỗi *bước trượt* lại mở một cái', 'trung bình một giờ qua, mỗi phút một lần', 'Mỗi sự kiện nằm trong kích thước / bước trượt cửa sổ: ở đây là 60 bản'],
        ['**Session**', 'kết thúc sau một khoảng không có sự kiện', 'lượt ghé kéo dài bao lâu?', 'Một sự kiện muộn có thể nhập hai session làm một'],
      ],
    },
    { type: 'heading', text: 'Watermark: cách một luồng xem giờ' },
    {
      type: 'p',
      text: '**Watermark** 12:01:00 là một lời tuyên bố nằm trong luồng: "Tôi không chờ sự kiện nào cũ hơn 12:01:00 nữa." Khi nó vượt qua điểm cuối của một cửa sổ, cửa sổ đó **ra kết quả** (fire). Chiến lược thường dùng là lấy mốc thời gian mới nhất từng thấy trừ đi một khoảng chờ (bound) dành cho sự lộn xộn. Khoảng chờ này là một sự đánh đổi: nhỏ thì kết quả nhanh mà nhiều sự kiện muộn hơn, lớn thì cửa sổ nào cũng phải đợi. Watermark là một ước lượng, không phải lời bảo đảm.',
    },
    {
      type: 'sequence',
      title: 'Khoảng chờ 5 giây, cửa sổ một phút, allowed lateness một phút',
      actors: ['Điện thoại', 'Flink', 'Bảng'],
      messages: [
        { from: 0, to: 1, label: 'đơn của 12:00:52', note: 'watermark 12:00:47' },
        { from: 0, to: 1, label: 'đơn của 12:01:06', note: 'watermark 12:01:01' },
        { from: 1, to: 2, label: 'cửa sổ 12:00 = 3', note: 'ra kết quả lần đầu' },
        { from: 0, to: 1, label: 'đơn của 12:00:40', note: 'muộn, cửa sổ vẫn còn giữ' },
        { from: 1, to: 2, label: 'cửa sổ 12:00 = 4', note: 'ra kết quả muộn, thay số 3' },
        { from: 0, to: 1, label: 'đơn của 12:00:30, lúc 12:02:30', note: 'quá muộn: side output' },
      ],
    },
    {
      type: 'p',
      text: 'Ba thiết lập quyết định số phận của một sự kiện tới sau watermark. **Allowed lateness** giữ cửa sổ thêm một thời gian, và mỗi sự kiện muộn sẽ công bố một kết quả đã sửa. Mặc định là 0. Sau đó sự kiện bị **bỏ đi mà không có lỗi nào**; chỉ metric `numLateRecordsDropped` tăng lên. Với **side output**, nó đi sang một luồng thứ hai, nơi bạn lưu lại và sửa tổng sau. Nhờ vậy kết quả đầu có thể nhanh và kết quả cuối vẫn đúng, miễn là bảng đích thay được một dòng.',
    },
    {
      type: 'code',
      title: 'LiveCounter.java (Flink 2.4, DataStream API)',
      code: `WatermarkStrategy<Order> strategy = WatermarkStrategy
    .<Order>forBoundedOutOfOrderness(Duration.ofSeconds(10))
    .withTimestampAssigner((order, ts) -> order.orderedAt())
    .withIdleness(Duration.ofSeconds(60));

OutputTag<Order> tooLate = new OutputTag<>("too-late") {};

SingleOutputStreamOperator<StoreMinute> perMinute = env
    .fromSource(kafkaSource, strategy, "orders")
    .keyBy(Order::store)
    .window(TumblingEventTimeWindows.of(Duration.ofMinutes(1)))
    .allowedLateness(Duration.ofMinutes(3))
    .sideOutputLateData(tooLate)
    .aggregate(new CountOrders(), new WithWindowStart());

perMinute.sinkTo(upsertByStoreAndMinute);
perMinute.getSideOutput(tooLate).sinkTo(lateOrdersTable);`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Một partition im lặng làm đồng hồ dừng lại',
      text: 'Khi có nhiều đầu vào, operator đi theo watermark **nhỏ nhất**. Nếu một partition Kafka không có sự kiện, watermark của nó đứng yên và không cửa sổ nào ra kết quả, dù các partition khác vẫn bận rộn. Không có lỗi, không có lag; chỉ có state phình lên. `withIdleness` loại partition im lặng khỏi phép tính nhỏ nhất. Trong Flink SQL, thiết lập đó là `table.exec.source.idle-timeout`, mặc định tắt. Nếu *mọi* partition đều có thể im lặng, ví dụ vào ban đêm, hãy để phía gửi phát những sự kiện heartbeat nhỏ.',
    },
    { type: 'heading', text: 'State, checkpoint và "exactly-once"' },
    {
      type: 'p',
      text: 'Cửa sổ đang mở, bộ đếm và bộ đệm của phép join đều là **state**. Flink giữ nó ngay cạnh phép tính, trên heap, hoặc trong RocksDB trên đĩa cục bộ nếu lớn. Để sống sót qua sự cố, job chụp **checkpoint**: các source chèn barrier vào luồng, mỗi operator lưu state của mình khi barrier đi qua, và vị trí đọc được lưu cùng. Kết quả là một bức ảnh nhất quán gồm cả state *lẫn* offset. Sau sự cố, cả hai quay về bức ảnh đó, rồi các bản ghi sau nó được đọc lại. Checkpoint **tắt** cho tới khi bạn bật. **Savepoint** là bức ảnh do chính bạn chụp, để nâng cấp hoặc đổi parallelism.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'State không có hồi kết',
      text: 'State theo khoá nằm lại cho tới khi có thứ gì đó xoá nó. Cửa sổ thì tự dọn. Còn `GROUP BY user_id` hay một phép join thường trong Flink SQL giữ mọi khoá mãi mãi, vì `table.exec.state.ttl` mặc định bằng 0. Job chạy ngon lành ba tháng, rồi checkpoint không còn xong kịp giờ. Với mỗi operator hãy hỏi: khi nào thì mục này biến mất?',
    },
    {
      type: 'p',
      text: '"Exactly-once" không có nghĩa là mỗi sự kiện được *xử lý* một lần. Sau sự cố, một số sự kiện được xử lý lại. Nó có nghĩa là mỗi sự kiện tác động lên **state của job** đúng một lần. Những gì job đã gửi ra ngoài thì không rút lại được: một email, một lời gọi HTTP, một dòng đã insert. Muốn đúng trên cả chặng đường từ đầu tới cuối, bạn cần một source đọc lại được **và** một trong hai kiểu sink sau:',
    },
    {
      type: 'table',
      head: ['Sink', 'Cách làm', 'Cái giá'],
      rows: [
        ['**Idempotent**', 'Upsert theo một khoá không đổi khi đọc lại, chẳng hạn cửa hàng + thời điểm mở cửa sổ', 'Từ lúc sự cố tới khi bắt kịp, người đọc có thể thoáng thấy lại giá trị cũ hơn'],
        ['**Transactional**', 'Ghi vào một transaction, commit khi checkpoint hoàn tất', 'Kết quả chỉ hiện ra theo từng checkpoint. Bên đọc Kafka phải dùng `isolation.level=read_committed`'],
      ],
    },
    {
      type: 'p',
      text: '`KafkaSink` của Flink mặc định không bảo đảm gì cả (`DeliveryGuarantee.NONE`). Với `EXACTLY_ONCE`, nó cần `transactionalIdPrefix` riêng, và transaction timeout dài hơn hẳn checkpoint lâu nhất cộng thời gian khởi động lại, nếu không Kafka sẽ huỷ dữ liệu chưa kịp commit. Với một bảng dashboard, upsert gần như luôn là lựa chọn tốt hơn, và các bản sửa do sự kiện muộn đằng nào cũng cần khoá. Bản thân Kafka xử lý transaction và offset ra sao là chủ đề của Ga Kafka trên Đảo Backend.',
    },
    { type: 'heading', text: 'Join và backpressure' },
    {
      type: 'p',
      text: '**Join.** Trong database, cả hai bảng đều có sẵn. Trong luồng, thanh toán có thể tới trước đơn hàng, nên mỗi bên phải **chờ trong state** đợi bên kia, và câu hỏi là chờ bao lâu. **Window join** ghép các sự kiện trong cùng cửa sổ và đánh mất những cặp nằm vắt qua ranh giới: đơn lúc 11:59:58, thanh toán lúc 12:00:03. **Interval join** nói thẳng điều bạn muốn: thanh toán trong khoảng 0 tới 15 phút sau đơn hàng. Trong DataStream API, cả hai đều là inner join, nên một đơn không có thanh toán đơn giản là không ra kết quả; muốn báo cáo những đơn đó, bạn phải tự đặt timer. Để thêm *giá tại thời điểm đó* từ một bảng hay thay đổi, hãy dùng temporal join trong Flink SQL, `FOR SYSTEM_TIME AS OF o.ordered_at`. Một phép tra cứu thông thường sẽ lấy giá hôm nay khi bạn đọc lại tuần trước.',
    },
    {
      type: 'p',
      text: '**Backpressure.** Nếu một operator không theo kịp, bộ đệm đầu vào của nó đầy lên, và operator phía trước phải chờ, cứ thế lên tới source, khiến source đọc Kafka chậm lại. Đây là một cơ chế bảo vệ: không mất gì cả, chỉ có lag tăng. Trên giao diện web, hãy tìm operator đầu tiên **bận** (busy) trong khi mọi thứ trước nó đều bị backpressure; đó chính là nút cổ chai. Thường đó là một lời gọi database chậm, hoặc một khoá nóng: tăng parallelism không chia nhỏ được một khoá. Barrier cũng phải đi qua chính những bộ đệm đầy đó, nên checkpoint cũng chậm theo. **Unaligned checkpoint** cho phép chúng vượt lên trước các bản ghi. Cách này cứu được checkpoint chứ không cứu được thông lượng.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Bạn có thật sự cần luồng không?',
      text: 'Một job streaming chạy cả ngày lẫn đêm, có state phải trông nom, và đánh thức ai đó khi nó dừng. Một batch nhỏ mỗi năm phút dễ kiểm thử, dễ chạy lại và dễ sửa hơn, và với các model incremental thì thường là đủ. Hãy hỏi xem trong vài giây sau khi có con số mới, sẽ có ai **làm** gì. Chống gian lận, cảnh báo và tồn kho trực tiếp có câu trả lời. Một báo cáo đọc vào thứ Hai thì không.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Phần mô phỏng đã đơn giản hoá những gì',
      text: 'Thời gian nhảy theo từng giây tròn, một operator đọc mọi partition, và job xử lý mỗi bản ghi ngay lập tức, trừ lúc sau sự cố. Khối lượng, kích thước và thời gian khởi động lại là số tự đặt. Flink chỉ kiểm tra idle khi phát watermark, mặc định mỗi 200 ms, nên thời gian chờ thực tế dài hơn con số bạn đặt một chút.',
    },
  ],
  check: [
    {
      question: 'Một job Flink đếm số đơn mỗi phút theo event time. Mọi partition được đọc không có lag, không có lỗi, và đã một giờ không có cửa sổ mới nào ra kết quả. Bạn kiểm tra gì trước?',
      options: ['Watermark có đang đứng yên vì một partition không có sự kiện không', 'Sink có dòng trùng không', 'Parallelism có quá thấp không', 'Khoảng cách giữa các checkpoint có quá dài không'],
      answer: 0,
      explanation: 'Cửa sổ theo event time chỉ ra kết quả khi watermark vượt qua điểm cuối của nó, và watermark là giá trị nhỏ nhất trên mọi đầu vào. Nếu thiếu năng lực thì phải thấy lag hoặc backpressure.',
    },
    {
      question: 'Cửa sổ 12:00 tới 12:01 đã ra kết quả. Allowed lateness là 3 phút. Một đơn của 12:00:50 tới khi watermark đang là 12:02:30. Chuyện gì xảy ra?',
      options: ['Nó được đếm vào cửa sổ 12:02', 'Nó bị bỏ đi', 'Job quay về checkpoint cuối', 'Cửa sổ ra kết quả lần nữa với số đếm đã sửa'],
      answer: 3,
      explanation: 'Cửa sổ được giữ tới khi watermark chạm 12:04. Đơn muộn được cộng vào và kết quả được công bố thêm lần nữa, nên sink phải thay được kết quả đầu.',
    },
    {
      question: 'Checkpoint đang bật, ở chế độ exactly-once. Job ghi từng kết quả vào một bảng PostgreSQL bằng INSERT thường. Sau sự cố có thể xảy ra chuyện gì?',
      options: ['Không có gì, exactly-once bao gồm cả cái bảng', 'Bảng bị thiếu kết quả', 'Các kết quả ghi từ sau checkpoint cuối nằm trong bảng hai lần', 'Bảng được rollback về checkpoint'],
      answer: 2,
      explanation: 'State quay về checkpoint và các bản ghi sau đó được xử lý lại. Những dòng đã insert thì vẫn còn. Upsert theo một khoá ổn định, hoặc transaction gắn với checkpoint, sẽ giải quyết được.',
    },
    {
      question: 'Bạn cho job đọc lại sự kiện của tuần trước trong một giờ. Trường hợp nào bạn nhận được đúng các cửa sổ như tuần trước?',
      options: ['Với cửa sổ theo processing time và một cluster nhanh', 'Với cửa sổ theo event time', 'Cả hai trường hợp', 'Không trường hợp nào, luồng thì không lặp lại được'],
      answer: 1,
      explanation: 'Event time lấy từ bản ghi, và bản ghi không hề thay đổi. Processing time là đồng hồ trong lúc đọc lại, nên cả tuần sự kiện sẽ rơi vào các cửa sổ của một giờ.',
    },
  ],
};
