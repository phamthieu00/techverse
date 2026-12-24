import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Lời gọi qua mạng không phải lời gọi hàm' },
    {
      type: 'p',
      text: 'Trong một tiến trình, lời gọi hoặc trả về hoặc ném exception, chỉ trong vài nano giây. Qua mạng, nó còn có thể **treo**, thành công ở server trong khi phản hồi bị mất, hoặc tới nơi hai lần. Mỗi lời gọi đồng bộ giữa các dịch vụ thêm một chặng độ trễ, một kiểu thất bại mới, và một tài nguyên bị giữ trong lúc chờ: một thread, một goroutine, một connection trong pool. Các mẫu resilience trong toà nhà này tồn tại để chặn trên ba cái giá đó. Không mẫu nào cần thiết cho một lời gọi không bao giờ rời khỏi tiến trình, và đó là lý lẽ mạnh nhất để đừng tách hệ thống trước khi thật sự phải tách.',
    },
    {
      type: 'table',
      head: ['', 'Modular monolith', 'Microservice'],
      rows: [
        ['Deploy', 'Một artifact; các module phát hành cùng nhau', 'Mỗi dịch vụ theo lịch riêng, do nhóm riêng phụ trách'],
        ['Lời gọi giữa các phần', 'Trong tiến trình: nano giây, không có thất bại cục bộ', 'Qua mạng: mili giây, timeout, retry, API có phiên bản'],
        ['Transaction', 'Một transaction cơ sở dữ liệu trải qua nhiều module', 'Mỗi dịch vụ một transaction; saga và outbox nối chúng lại'],
        ['Thất bại', 'Tiến trình hoặc sống hoặc chết', 'Một dependency chậm có thể vắt kiệt mọi bên gọi nó'],
        ['Mở rộng', 'Mở rộng cả khối', 'Chỉ mở rộng phần đang nóng'],
        ['Phù hợp khi', 'Một hoặc vài nhóm, domain vẫn đang được khám phá', 'Các nhóm chặn chân nhau, hoặc các phần cần cách mở rộng, runtime hay nhịp phát hành khác nhau'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Tách theo quyền sở hữu, đừng tách theo danh từ',
      text: 'Một modular monolith có ranh giới được thực thi (mỗi module sở hữu bảng của mình, module khác phải đi qua interface của nó) mang lại gần hết lợi ích thiết kế mà không tốn chút chi phí mạng nào, và cho phép tách một module ra sau này khi có lý do: một nhóm cần phát hành độc lập, hoặc một thành phần có đặc tính tải khác hẳn. Tách “users”, “orders” và “products” thành dịch vụ ngay từ ngày đầu thường đẻ ra một distributed monolith: request nào cũng đi qua ba dịch vụ mà vẫn phải deploy cùng nhau.',
    },
    { type: 'heading', text: 'Timeout ở mọi chặng' },
    {
      type: 'p',
      text: 'Một dependency **sập** thì thất bại nhanh: connection refused trong một mili giây. Một dependency **chậm** thì giữ tài nguyên của mọi bên gọi trong suốt thời gian nó cần, vì thế chậm mới là kiểu thất bại nguy hiểm hơn. Định luật Little cho biết là bao nhiêu tài nguyên: số việc đồng thời = tốc độ đến × thời gian bị giữ. Với 40 request mỗi giây, một lời gọi mất 250 ms chiếm 10 thread; cũng lời gọi ấy mất 25 giây thì chiếm 1.000 thread. Phần lớn client sẽ chờ mãi mãi nếu bạn không nói gì, nên timeout phải được đặt có chủ đích cho mọi lời gọi ra ngoài, cả connect lẫn read, dựa trên độ trễ thật của dependency (vài lần p99 của nó) chứ không phải một con số tròn trĩnh.',
    },
    {
      type: 'table',
      head: ['Client hoặc proxy', 'Mặc định', 'Điều xảy ra nếu không cấu hình'],
      rows: [
        ['Go `http.Client{}` / `http.DefaultClient`', '`Timeout: 0`', 'Không có timeout tổng: một body phản hồi bị treo sẽ chặn mãi mãi'],
        ['Go gRPC (`grpc-go`)', 'Không có deadline', 'Lời gọi chờ tới khi server trả lời hoặc kết nối chết'],
        ['Java `HttpURLConnection` (và Spring `RestTemplate` dựng trên nó)', 'connect 0, read 0', '0 nghĩa là vô hạn: thread nằm chờ trong một lần đọc socket'],
        ['Python `requests`', '`timeout=None`', 'Chờ mãi mãi; tài liệu dặn bạn luôn phải truyền timeout'],
        ['Node.js `fetch` (undici)', '`headersTimeout` và `bodyTimeout` 300 giây', 'Năm phút cho mỗi lời gọi rồi mới báo lỗi'],
        ['Pool HikariCP', '`connectionTimeout` 30000 ms', 'Bên gọi chờ tới 30 giây để có connection trống'],
        ['PostgreSQL', '`statement_timeout = 0`', 'Một truy vấn có thể chạy mãi mãi'],
        ['Route của Envoy', '`timeout: 15s`', 'Envoy trả `504` với cờ `UT` sau 15 giây'],
        ['NGINX', '`proxy_read_timeout 60s`', '`504 Gateway Time-out` nếu 60 giây không đọc được gì'],
      ],
    },
    { type: 'heading', text: 'Deadline co lại khi request đi xuống' },
    {
      type: 'p',
      text: 'Timeout độc lập ở từng chặng là chưa đủ. Nếu biên mạng bỏ cuộc sau 3 giây mà dịch vụ bên dưới lại chờ dependency của nó 10 giây, người dùng đã đi từ lâu trong khi công việc vẫn chạy, vẫn giữ tài nguyên và vẫn cộng thêm tải. Hãy coi timeout ở biên mạng là một **ngân sách**: chốt một deadline tuyệt đối ngay khi request tới và để mọi lời gọi bên dưới tiêu từ đó. Go làm việc này bằng `context.WithTimeout(r.Context(), …)`; grpc-go khi đó gửi phần thời gian còn lại trong header `grpc-timeout` và context phía server hết hạn đúng cùng thời điểm. Envoy thông báo route timeout của nó cho upstream qua `x-envoy-expected-rq-timeout-ms`. Hãy cấp cho lời gọi không bắt buộc một phần nhỏ hơn phần còn lại, và giữ một khoản dự phòng để trả lời bằng fallback. Timeout bên trong luôn phải ngắn hơn timeout bên ngoài.',
    },
    {
      type: 'sequence',
      title: 'Một ngân sách 3 giây qua ba chặng',
      actors: ['edge-envoy', 'product-api', 'pricing', 'recommendations'],
      messages: [
        { from: 0, to: 1, label: 'GET /products/sku-4411', note: 'x-envoy-expected-rq-timeout-ms: 3000' },
        { from: 1, to: 2, label: 'GetPrice', note: 'grpc-timeout: 2963000u (phần còn lại)' },
        { from: 2, to: 1, label: 'OK sau 34 ms' },
        { from: 1, to: 3, label: 'Related', note: 'grpc-timeout: 250000u (không bắt buộc: một phần nhỏ riêng)' },
        { from: 3, to: 1, label: 'DEADLINE_EXCEEDED ở 250 ms', note: 'context phía server cũng bị huỷ' },
        { from: 1, to: 0, label: '200 với gợi ý đã cache', note: 'tổng cộng khoảng 310 ms' },
      ],
    },
    {
      type: 'code',
      title: 'Tạo mọi lời gọi từ deadline của request (Go)',
      code: `func (h *Handler) Product(w http.ResponseWriter, r *http.Request) {
	ms, err := strconv.Atoi(r.Header.Get("x-envoy-expected-rq-timeout-ms"))
	if err != nil || ms <= 0 {
		ms = 3000
	}
	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(ms)*time.Millisecond)
	defer cancel()

	price, err := h.pricing.GetPrice(ctx, &pricingpb.GetPriceRequest{Sku: sku}) // bắt buộc
	if err != nil {
		http.Error(w, "pricing unavailable", http.StatusServiceUnavailable)
		return
	}

	dl, _ := ctx.Deadline()
	budget := min(time.Until(dl)-200*time.Millisecond, 250*time.Millisecond)
	rctx, rcancel := context.WithTimeout(ctx, budget) // không bắt buộc: phần riêng, nhỏ hơn
	defer rcancel()
	related, err := h.recs.Related(rctx, &recspb.RelatedRequest{Sku: sku})
	if err != nil {
		related = h.popular.Get(category) // fallback: suy giảm chứ không thất bại
	}
	render(w, price, related)
}`,
    },
    { type: 'heading', text: 'Retry nhân lên' },
    {
      type: 'p',
      text: 'Một lần retry biến thất bại thoáng qua (một kết nối bị reset, một lần failover, một replica quá tải) thành thành công, và chỉ tốn thêm một lời gọi. Rắc rối bắt đầu khi tầng nào cũng tự retry: nếu gateway, API và dịch vụ bên dưới đều thử 3 lần, một request của người dùng biến thành tối đa 3 × 3 × 3 = **27** lời gọi tới dependency dưới cùng, đúng vào lúc nó đang chật vật. Tải dôi ra giữ nó trong trạng thái quá tải kể cả khi tác nhân ban đầu đã qua, và hệ thống tự sập mãi: một **metastable failure** (sự cố siêu ổn định). Cách sửa là quyết định retry diễn ra ở đâu và giới hạn lượng việc dôi ra mà retry được phép tạo.',
    },
    {
      type: 'list',
      items: [
        'Chỉ retry ở **một** tầng, thường là tầng gần chỗ lỗi nhất, còn các tầng khác chuyển lỗi lên trên. Một dịch vụ đã retry rồi có thể báo điều đó (status gRPC `UNAVAILABLE` so với `RESOURCE_EXHAUSTED`, header `x-envoy-overloaded`, hoặc một tín hiệu “đừng retry” tự định nghĩa).',
        'Chỉ retry thứ có thể thành công về sau: lỗi connect, `503`, gRPC `UNAVAILABLE`. Đừng retry `400`, `401`, `404` hay lỗi validation. Chỉ retry timeout khi thao tác là idempotent.',
        'Dùng exponential backoff với **full jitter**: chờ một khoảng ngẫu nhiên từ 0 tới `min(cap, base × 2^attempt)`. Không có jitter, các client lỗi cùng lúc sẽ retry cùng lúc. Backoff rải retry theo thời gian; nó không làm giảm số lần retry.',
        'Giới hạn retry bằng **retry budget**: retry chỉ được cộng thêm một tỉ lệ cố định vào số lời gọi, ví dụ `retry_budget` của Envoy (`budget_percent`, mặc định 20 %) hay `RetryBudget` của Finagle; `retryThrottling` của gRPC dùng token bucket cho cùng mục đích. Khi mọi thứ đều lỗi, budget biến 27 lần thành 1,2 lần mỗi tầng.',
        'Retry phải nằm gọn trong deadline của bên gọi. Một lần retry bắt đầu sau khi người dùng đã đi chỉ thuần tuý là tải dôi ra.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Metastable failure',
      text: 'Dấu hiệu nhận biết: cơ sở dữ liệu đã hồi phục từ vài phút trước, CPU của nó vẫn kịch trần, và gần như toàn bộ việc nó làm là cho những request mà bên gọi đã timeout từ lâu. Khởi động lại cơ sở dữ liệu không giúp được gì, vì tải retry sẽ ập lại ngay. Thứ giúp được là cắt tải ở tầng trên cùng (rate limit, tắt retry), huỷ công việc đã bị bỏ rơi (truyền deadline), rồi sửa chính sách retry để chuyện này không lặp lại.',
    },
    { type: 'heading', text: 'Idempotency key giúp retry POST an toàn' },
    {
      type: 'p',
      text: 'Timeout không cho bạn biết server đã làm việc hay chưa. Với `GET`, `PUT` và `DELETE` thì không sao, vì lặp lại chúng cho cùng một tác động. Một `POST /checkout` đã trừ tiền thẻ rồi bị timeout trên đường trả về sẽ trừ tiền lần nữa khi được retry. Client giải quyết chuyện này bằng cách gửi một header **`Idempotency-Key`** duy nhất (một UUID sinh một lần cho mỗi thao tác của người dùng và dùng lại cho mọi lần retry của thao tác đó), còn server lưu key cùng dấu vân tay của request và phản hồi của nó. Lần lặp với key đã xong nhận lại phản hồi đã lưu; lần lặp khi lần đầu còn đang chạy nhận `409 Conflict`; cùng key mà khác body thì nhận `422`. Đó là cách API của Stripe hoạt động và cũng là điều bản nháp IETF về header `Idempotency-Key` mô tả.',
    },
    {
      type: 'code',
      title: 'Bảng idempotency và câu lệnh đầu tiên của mỗi lượt checkout',
      code: `CREATE TABLE idempotency_keys (
  key          text PRIMARY KEY,
  request_hash bytea       NOT NULL,
  status       text        NOT NULL DEFAULT 'in_progress',  -- hoặc 'done'
  response     jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()            -- xoá sau 24 giờ
);

INSERT INTO idempotency_keys (key, request_hash)
VALUES ($1, $2)
ON CONFLICT (key) DO NOTHING
RETURNING key;
-- 1 dòng:  lần đầu, làm việc, rồi UPDATE … SET status='done', response=…
-- 0 dòng:  một lần lặp; SELECT ra và trả 200 (done), 409 (in_progress)
--          hoặc 422 (request_hash khác)`,
    },
    { type: 'heading', text: 'Circuit breaker' },
    {
      type: 'p',
      text: 'Circuit breaker bọc quanh các lời gọi tới một dependency và đếm kết quả. **Closed**: lời gọi đi qua và lỗi được đếm. Khi tỉ lệ lỗi vượt ngưỡng, nó chuyển sang **open**: lời gọi thất bại ngay lập tức mà không chạm tới mạng, giúp bên gọi tiết kiệm thời gian và cho dependency khoảng trống để hồi phục. Sau một khoảng chờ, nó sang **half-open** và cho vài lời gọi thăm dò đi qua: thành công thì đóng lại, thất bại thì mở tiếp. Breaker chỉ tốt bằng timeout bên dưới nó, vì một lời gọi bị treo không bao giờ được tính là lỗi, và fallback bên trên nó, vì breaker mở mà không có fallback chỉ giúp thất bại nhanh hơn.',
    },
    {
      type: 'table',
      head: ['Thiết lập', 'Mặc định của Resilience4j', 'Mặc định của gobreaker'],
      rows: [
        ['Ngắt khi', '`failureRateThreshold` 50 % hoặc `slowCallRateThreshold` 100 %', '`ReadyToTrip`: hơn 5 lỗi liên tiếp'],
        ['Đo trên', '`slidingWindowSize` 100 lời gọi, tối thiểu `minimumNumberOfCalls` 100', 'Bộ đếm reset sau mỗi `Interval` (0: không bao giờ khi đang closed)'],
        ['Lời gọi chậm là', 'Từ `slowCallDurationThreshold` 60 giây trở lên', 'Không theo dõi: chỉ đếm lỗi'],
        ['Mở trong', '`waitDurationInOpenState` 60 giây', '`Timeout` 60 giây'],
        ['Thăm dò khi half-open', '`permittedNumberOfCallsInHalfOpenState` 10', '`MaxRequests` 1'],
        ['Lỗi khi đang mở', '`CallNotPermittedException`', '`circuit breaker is open` (`ErrOpenState`)'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Breaker không bao giờ thấy vấn đề',
      text: 'Với cấu hình mặc định của Resilience4j, một dependency trả lời thành công mọi lời gọi sau 25 giây thì vừa không lỗi vừa không “chậm” (ngưỡng chậm bắt đầu từ 60 giây), nên breaker vẫn closed trong khi các bên gọi cạn sạch thread. Hãy đặt `slowCallDurationThreshold` sát với timeout của lời gọi, đặt chính timeout đó bên dưới breaker, và cảnh báo theo trạng thái của breaker.',
    },
    { type: 'heading', text: 'Bulkhead và fallback' },
    {
      type: 'p',
      text: '**Bulkhead**, đặt theo tên các khoang kín của con tàu, giới hạn phần tài nguyên của bên gọi mà một dependency được chiếm: một connection pool hoặc một semaphore riêng cho mỗi dependency, kích thước tính từ số việc đồng thời dự kiến (lại là định luật Little). Khi một dependency không quan trọng bị chậm, chỉ khoang của nó bị đầy; các request cần những dependency khác vẫn giữ được thread. `Bulkhead` của Resilience4j mặc định `maxConcurrentCalls` là 25; circuit breaker theo từng cluster của Envoy (`max_connections`, `max_pending_requests`, `max_requests`, mặc định 1024 mỗi loại, và `max_retries`, mặc định 3) làm cùng việc đó ở tầng proxy. Bulkhead đầy nên trả lời ngay lập tức để bên gọi dùng **fallback** của mình.',
    },
    {
      type: 'list',
      items: [
        'Phục vụ thứ gì đó đã cache hoặc chung chung: gợi ý gần nhất còn biết, danh sách sản phẩm phổ biến, cấu hình mặc định.',
        'Bỏ phần đó đi: render trang không có hàng “sản phẩm liên quan” và đánh dấu suy giảm trong metric và trace.',
        'Làm sau: ghi công việc vào outbox trong cùng transaction (điểm loyalty, email, analytics) và để một worker phát lại khi dependency quay về.',
        'Thất bại rõ ràng khi không có fallback trung thực. Đừng bao giờ bịa ra giá, số dư hay kết quả thanh toán; thay vào đó hãy trả `503` kèm `Retry-After`.',
        'Phân loại dependency thành bắt buộc và không bắt buộc trước khi sự cố xảy ra, và kiểm thử các fallback: một fallback chưa từng chạy chỉ là một phỏng đoán.',
      ],
    },
    { type: 'heading', text: 'Correlation ID và distributed tracing' },
    {
      type: 'p',
      text: 'Khi một request đi qua năm dịch vụ, log của nó nằm rải rác trên năm deployment. Một **correlation id** đi theo mọi chặng và được ghi vào mọi dòng log giúp ghép chúng lại. Vật mang chuẩn là header **`traceparent`** của W3C Trace Context: một version, một trace id 16 byte dùng chung cho cả request, một parent id 8 byte chỉ span đang gọi, và các cờ (`01` = được lấy mẫu). Các thư viện tracing như OpenTelemetry đọc nó ở chiều vào, tạo một span con, và ghi một `traceparent` mới với cùng trace id lên mọi lời gọi ra ngoài; `tracestate` mang dữ liệu riêng của từng nhà cung cấp đi kèm. Trace khi đó cho thấy thời gian đã đi đâu: một span gateway 15 giây với một span con 25 giây bên dưới nói ngay chặng nào thiếu timeout.',
    },
    {
      type: 'code',
      title: 'traceparent, và cùng các id ấy trong một dòng log',
      code: `traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
             │  │                                │                └ flags: 01 = được lấy mẫu
             │  │                                └ parent id: span của bên gọi (8 byte)
             │  └ trace id: cả request (16 byte)
             └ version

2026-12-23T14:03:03.231Z  WARN 1 --- [http-nio-8080-exec-88] [4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7] c.s.checkout.CheckoutController : loyalty call took 25004 ms`,
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá ở đâu',
      text: 'Phần trực quan hoá dùng độ trễ cố định cho mỗi chặng và để client lẫn server gRPC thấy deadline cùng một thời điểm. Bài lab là một mô hình dòng chảy bước từng giây: bên gọi phản ứng theo tỉ lệ lỗi của giây trước, retry diễn ra ngay trong giây đó, truy vấn chỉ thành công nếu được phục vụ trong đúng giây nó tới, và backoff không được mô hình hoá. Thử thách bước từng giây với cả nhóm request một lúc, thời gian xử lý cố định, và mỗi request giữ thread trong suốt thời gian xử lý. Hệ thống thật có thêm dao động, tái sử dụng kết nối và autoscaling; nhưng các kiểu thất bại vẫn y như vậy.',
    },
  ],
  check: [
    {
      question: 'Một dịch vụ nhận 40 request mỗi giây. Mỗi request thực hiện một lời gọi bình thường mất 200 ms nhưng giờ mất 20 giây, và không có timeout. Dịch vụ cần khoảng bao nhiêu thread chỉ để giữ các lời gọi đó?',
      options: ['40', '8', '800', 'Chỉ phụ thuộc vào số CPU'],
      answer: 2,
      explanation: 'Định luật Little: số việc đồng thời = tốc độ đến × thời gian trong hệ thống = 40/giây × 20 giây = 800. Ở 200 ms thì chỉ là 8. Một dependency chậm nhân số tài nguyên mà mọi bên gọi phải giữ, vì vậy nó cần timeout và bulkhead.',
    },
    {
      question: 'Gateway, API và dịch vụ inventory đều retry lời gọi lỗi tối đa 3 lần thử. Cơ sở dữ liệu inventory làm hỏng mọi truy vấn trong vài giây. Một request của người dùng có thể gây ra bao nhiêu truy vấn?',
      options: ['3', '9', '27', '81'],
      answer: 2,
      explanation: 'Mỗi tầng nhân số lời gọi ở tầng dưới: 3 × 3 × 3 = 27. Hãy retry ở một tầng và giới hạn retry bằng budget để một sự cố không nhân tải lên chính thứ đang hỏng.',
    },
    {
      question: 'Biên mạng cho một request 3 giây. Product-api gọi recommendations bằng `context.Background()`, và recommendations mất 9 giây. Chuyện gì xảy ra?',
      options: ['Người dùng nhận trang sau 9 giây', 'Người dùng nhận 504 ở giây thứ 3, còn product-api và recommendations tiếp tục làm việc thêm khoảng 6 giây cho chẳng ai cả', 'grpc-go tự áp deadline mặc định 3 giây', 'Envoy huỷ truy vấn của recommendations'],
      answer: 1,
      explanation: '`context.Background()` không có deadline và không bao giờ bị huỷ, nên không gì báo cho lời gọi bên trong biết lời gọi bên ngoài đã kết thúc. Hãy tạo mọi lời gọi từ context của request để deadline được truyền xuống.',
    },
    {
      question: 'Một breaker Resilience4j với cấu hình mặc định bọc một lời gọi lần nào cũng thành công nhưng mất 25 giây. Sau 1.000 lời gọi nó ở trạng thái nào?',
      options: ['Open, vì các lời gọi chậm', 'Half-open', 'Closed: không có gì lỗi và 25 giây vẫn dưới ngưỡng lời gọi chậm 60 giây', 'Bị vô hiệu hoá'],
      answer: 2,
      explanation: 'Mặc định chỉ lỗi và những lời gọi từ 60 giây trở lên mới được tính. Breaker cần một timeout bên dưới, và `slowCallDurationThreshold` sát với timeout đó, thì mới nhận ra sự chậm chạp.',
    },
    {
      question: 'Một ứng dụng di động retry `POST /checkout` sau khi nhận 504. Thay đổi nào ngăn việc trừ tiền lần hai?',
      options: ['Retry bằng GET', 'Gửi cùng `Idempotency-Key` trong lần retry và để server trả kết quả đã lưu, hoặc 409 khi lần đầu còn đang chạy', 'Tăng timeout của gateway', 'Thêm circuit breaker vào ứng dụng'],
      answer: 1,
      explanation: '504 nghĩa là biên mạng đã thôi chờ, không có nghĩa là server chưa làm gì. Idempotency key cho server nhận ra lần retry là cùng một thao tác và tránh làm nó hai lần.',
    },
  ],
};
