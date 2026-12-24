import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Đo trước đã' },
    {
      type: 'p',
      text: 'Phần lớn công sức tối ưu thất bại là vì làm nhầm chỗ. Ai đó có một giả thuyết, nghe rất hợp lý, và một tuần sau mã nguồn phức tạp hơn mà vẫn chậm y như cũ. Lối ra là một vòng lặp: đặt mục tiêu, đo xem thời gian đi đâu, thay đổi **một** thứ, rồi đo lại. Một mục tiêu có ba phần: một thao tác, một phân vị và một mức tải. “Trang đơn hàng trả lời trong 200 ms với 99 % số request, ở mức 300 request mỗi giây” là thứ kiểm chứng được. “Trang phải nhanh” thì không.',
    },
    {
      type: 'p',
      text: 'Kết quả đo cho biết chỗ nào đáng đụng tới. Làm nhanh một phần không bao giờ tiết kiệm được nhiều hơn thời gian đã tiêu ở phần đó. Đây là **định luật Amdahl**, và chỉ cần một dòng tính để áp dụng:',
    },
    {
      type: 'code',
      title: 'Một request 200 ms, hai đề xuất',
      code: `cơ sở dữ liệu  160 ms   JSON  30 ms   phần còn lại  10 ms

bộ mã hoá JSON nhanh gấp 10       160 +  3 + 10  =  173 ms     -13,5 %
phần cơ sở dữ liệu nhanh gấp 2     80 + 30 + 10  =  120 ms     -40 %`,
    },
    { type: 'heading', text: 'Phân vị: vì sao giá trị trung bình đánh lừa ta' },
    {
      type: 'p',
      text: '**Phân vị thứ 99** (p99) là khoảng thời gian mà 99 % số request không vượt quá. **Trung vị** (p50) là thời gian của request đứng giữa. Độ trễ có sàn nhưng không có trần: một số ít request chậm hơn phần còn lại nhiều lần, và phép lấy trung bình trộn cả hai nhóm thành một con số không mô tả nhóm nào. Giả sử 98 request mất 20 ms và 2 request mất 2 giây. Trung bình là 60 ms, khoảng thời gian mà không ai trải qua. Trung vị là 20 ms, p99 là 2 giây, và hai con số ấy đi cùng nhau mới kể đúng câu chuyện.',
    },
    {
      type: 'list',
      items: [
        '**Phần đuôi không hề hiếm.** Nếu một trang gọi 100 lượt xuống backend và mỗi lượt có 1 % khả năng bị chậm, thì 63 % số trang có ít nhất một lượt gọi chậm. Với 10 lượt gọi, con số vẫn là gần 10 %.',
        '**Không thể lấy trung bình các phân vị.** Trung bình p99 của mười máy chủ không phải là p99 của cả service. Hãy gộp các giá trị gốc hoặc histogram của chúng, rồi mới tính phân vị.',
        '**Phân vị cần đủ mẫu.** Với 200 request, p99 chỉ dựa vào hai ba request chậm nhất. Hãy ghi rõ con số được tính từ bao nhiêu request.',
        '**Chia nhỏ rồi mới kết luận.** Theo endpoint, khách hàng, kích thước payload, máy chủ: một cái đuôi chậm thường là một nhóm nhanh và một nhóm chậm bị đếm chung với nhau.',
      ],
    },
    { type: 'heading', text: 'Thông lượng, mức sử dụng và hàng đợi' },
    {
      type: 'p',
      text: '**Thông lượng** là số request hoàn thành trong một giây, còn **độ trễ** là thời gian một request mất. **Định luật Little** nối hai thứ đó lại: số request trung bình bên trong một hệ thống bằng tốc độ đến nhân với thời gian trung bình mỗi request ở trong đó. Với 500 request mỗi giây và 40 ms mỗi request, 500 × 0,040 = 20 request đang được xử lý ở bất kỳ thời điểm nào. Định luật này đúng với mọi hệ thống ổn định, bất kể phân bố ra sao, nên hãy dùng nó để kiểm tra phép đo của mình: nếu hai trong ba con số là đúng mà con số thứ ba không khớp thì có chỗ nào đó đang đo sai.',
    },
    {
      type: 'p',
      text: '**Mức sử dụng** là tỉ lệ thời gian mà các worker bận. Request đến vào những thời điểm ngẫu nhiên nên đôi khi dồn lại, và một nhóm dồn như vậy phải xếp hàng dù tính trung bình thì năng lực vẫn đủ. Worker càng bận thì càng ít khoảng trống để hấp thụ nó. Bảng dưới cho biết thời gian phản hồi trung bình gấp mấy lần thời gian phục vụ thuần, khi request đến ngẫu nhiên và khối lượng công việc theo phân bố mũ:',
    },
    {
      type: 'table',
      head: ['Số worker dùng chung một hàng đợi', 'Bận 50 %', 'Bận 80 %', 'Bận 90 %', 'Bận 95 %'],
      rows: [
        ['1', '2,0 ×', '5,0 ×', '10,0 ×', '20,0 ×'],
        ['8', '1,0 ×', '1,3 ×', '1,9 ×', '3,1 ×'],
        ['32', '1,0 ×', '1,0 ×', '1,1 ×', '1,4 ×'],
      ],
    },
    {
      type: 'p',
      text: 'Bảng này có hai bài học. Đường cong nằm ngang rất lâu rồi dựng đứng lên, nên câu “80 % vẫn ổn mà” nói được rất ít về mức 95 %. Và một hàng đợi chung cho nhiều worker tốt hơn hẳn nhiều hàng đợi riêng, vì worker nào rảnh cũng lấy được request kế tiếp. Đây mới là giá trị trung bình; p99 tăng sớm hơn và nhanh hơn. Trên 100 % thì không còn trạng thái ổn định nào nữa: hàng đợi cứ dài ra cho tới khi có thứ gì đó sụp.',
    },
    { type: 'heading', text: 'Thời gian đi đâu?' },
    {
      type: 'p',
      text: 'Trong lúc một request được xử lý, thread của nó hoặc đang **ở trên CPU**, tức là tính toán, hoặc **ở ngoài CPU**, tức là chờ: chờ cơ sở dữ liệu, một lock, ổ đĩa, một kết nối rảnh. Trước hết hãy tìm xem phần nào chiếm nhiều hơn, vì CPU profile chỉ cho thấy phần thứ nhất. Nếu một request mất 2 giây mà process chỉ dùng 20 ms CPU cho nó, thì sửa đoạn mã tính toán kiểu gì cũng vô ích.',
    },
    {
      type: 'table',
      head: ['Câu hỏi', 'Profile', 'Go (`net/http/pprof`)', 'JVM (async-profiler)'],
      rows: [
        ['Đoạn mã nào đốt CPU?', 'CPU', '`/debug/pprof/profile?seconds=30`', '`-e cpu`'],
        ['Ai cấp phát bộ nhớ, khiến garbage collector luôn bận?', 'Cấp phát (allocation)', '`/debug/pprof/allocs`', '`-e alloc`'],
        ['Thread chờ lock và channel ở đâu?', 'Blocking, tranh chấp', '`/debug/pprof/block` sau khi gọi `runtime.SetBlockProfileRate`, `/debug/pprof/mutex` sau khi gọi `runtime.SetMutexProfileFraction`', '`-e lock`'],
        ['Thời gian trôi ở đâu, tính cả lúc chờ?', 'Wall clock', 'Trace của request, hoặc bộ đếm giờ quanh từng lượt gọi ra ngoài', '`-e wall`'],
      ],
    },
    {
      type: 'code',
      title: 'Lấy một profile',
      code: `# Go: lấy mẫu CPU trong 30 giây rồi mở bằng trình duyệt (có sẵn flame graph)
go tool pprof -http=:8081 'http://localhost:6060/debug/pprof/profile?seconds=30'

# JVM: cũng vậy, dưới dạng flame graph trong một file HTML
asprof -d 30 -f flamegraph.html <PID>

# JVM: mọi thread, dù đang chạy hay không
asprof -e wall -d 30 -f wall.html <PID>`,
    },
    {
      type: 'p',
      text: '**Flame graph** vẽ chồng hàng nghìn call stack lấy mẫu được lên nhau. Chiều cao là độ sâu của stack. **Chiều rộng là tỉ lệ số mẫu**, nên ô rộng là nơi thời gian nằm. Trục ngang **không phải** là thời gian: các stack cạnh nhau được xếp theo tên để những stack giống nhau gộp lại. Mép trên là các hàm đang chạy đúng lúc lấy mẫu. Hãy tìm những mặt phẳng rộng ở đó, rồi lần xuống để xem ai đã gọi chúng. Màu sắc thường không mang ý nghĩa gì.',
    },
    { type: 'heading', text: 'Truy vấn chậm' },
    {
      type: 'p',
      text: 'Ở nhiều backend, phần lớn thời gian chờ là chờ cơ sở dữ liệu. Hãy bắt đầu từ thứ tốn nhiều nhất **tính theo tổng**, chứ không phải truy vấn đơn lẻ chậm nhất: một câu lệnh 3 ms chạy 50.000 lần mỗi phút tốn hơn một báo cáo 20 giây chạy mỗi giờ một lần. Trong PostgreSQL, extension `pg_stat_statements` ghi lại các con số này. Nó phải có mặt trong `shared_preload_libraries`, nghĩa là cần khởi động lại, rồi được tạo trong cơ sở dữ liệu.',
    },
    {
      type: 'code',
      title: 'Năm câu lệnh tốn kém nhất kể từ lần đặt lại gần nhất',
      code: `SELECT calls,
       round(total_exec_time)                 AS total_ms,
       round(mean_exec_time::numeric, 2)      AS mean_ms,
       rows / calls                           AS rows_per_call,
       query
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 5;`,
    },
    {
      type: 'p',
      text: 'Số lượt gọi rất lớn với thời gian trung bình rất nhỏ thường là **N+1**: một truy vấn lấy danh sách, rồi mã nguồn chạy thêm một truy vấn cho từng phần tử. Trong slow-query log, từng truy vấn một trông đều vô tội, còn các vòng đi về thì cộng dồn lại. Hãy thay chúng bằng một phép join hoặc một truy vấn cho tất cả id, `WHERE id = ANY($1)`. Nếu bản thân câu lệnh chậm, hãy xem plan của nó **với tham số của một lượt gọi chậm**. `ANALYZE` chạy câu lệnh thật, nên hãy bọc `UPDATE` hay `DELETE` trong một transaction rồi rollback.',
    },
    {
      type: 'code',
      title: 'Đọc một plan: từ trong ra ngoài, so ước lượng với thực tế',
      code: `EXPLAIN (ANALYZE, BUFFERS)
SELECT o.id, o.total_cents FROM coupons c JOIN orders o ON o.coupon_id = c.id
WHERE c.campaign = 'tet-2027';

 Nested Loop  (cost=0.43..3412.82 rows=192 width=16) (actual time=0.061..1893.442 rows=31680 loops=1)
   Buffers: shared hit=98214 read=27106
   ->  Seq Scan on coupons c  (cost=0.00..18.50 rows=4 width=8) (actual time=0.011..0.402 rows=960 loops=1)
         Filter: (campaign = 'tet-2027'::text)
         Rows Removed by Filter: 40
         Buffers: shared hit=6
   ->  Index Scan using orders_coupon_id_idx on orders o  (cost=0.43..848.10 rows=48 width=16) (actual time=0.038..1.940 rows=33 loops=960)
         Index Cond: (coupon_id = c.id)
         Buffers: shared hit=98208 read=27106
 Planning Time: 0.214 ms
 Execution Time: 1896.530 ms`,
    },
    {
      type: 'list',
      items: [
        '**`loops`**: thời gian và số dòng là trung bình **mỗi vòng lặp**. Index scan bên trong trông vô hại với `1.940` ms (chưa tới 2 ms), nhưng nó chạy 960 lần: 1,86 giây, gần như toàn bộ truy vấn.',
        '**Số dòng ước lượng so với thực tế**: planner chờ đợi 4 coupon và nhận về 960. Ước lượng sai khiến nó chọn một plan hợp với trường hợp nhỏ. Hãy chạy `ANALYZE coupons` rồi xem ước lượng có khá hơn không.',
        '**`Rows Removed by Filter`**: những dòng đã đọc rồi bỏ đi. Con số lớn nghĩa là công sức bỏ ra không tương xứng với kết quả, dù có dùng index đi nữa.',
        '**`Buffers`**: số trang 8 kB tìm thấy trong cache của PostgreSQL (`hit`) hoặc phải xin từ hệ điều hành (`read`). Giữa các lần chạy, chúng dao động ít hơn mili giây. Từ PostgreSQL 18, `EXPLAIN ANALYZE` tự in chúng ra mà không cần yêu cầu.',
        '**Dưới một `LIMIT`**, chi phí của node bên dưới được ghi như thể nó chạy tới cùng, còn thời gian thực tế thì dừng sớm. Riêng khoảng chênh đó không phải là lỗi.',
      ],
    },
    {
      type: 'p',
      text: 'Index có thể bị thiếu, mà cũng có thể tồn tại nhưng chẳng giúp gì cho truy vấn. Những lý do thường gặp:',
    },
    {
      type: 'table',
      head: ['Trong truy vấn', 'Vì sao index không giúp được', 'Thay bằng'],
      rows: [
        ['`WHERE lower(email) = $1`', 'Index chứa `email`, không chứa `lower(email)`', 'Một index trên biểu thức: `CREATE INDEX ON users (lower(email))`'],
        ['`WHERE created_at::date = $1`', 'Phép ép kiểu cũng là một hàm', 'Một khoảng: `created_at >= $1 AND created_at < $1 + 1`'],
        ['`WHERE city = $1`, với index trên `(country, city)`', 'Các mục được xếp theo country trước (PostgreSQL 18 có thể nhảy qua từng country nếu chúng ít)', 'Một index bắt đầu bằng cột mà bạn lọc'],
        ['`WHERE name LIKE \'%son\'`', 'Danh sách đã xếp thứ tự không giúp được gì khi thiếu những chữ cái đầu', 'Index trigram (`pg_trgm`) hoặc full-text search'],
        ['Một phép join hoặc delete qua khoá ngoại', 'PostgreSQL không tự đánh index cho cột tham chiếu', 'Tự tạo index đó'],
        ['Một điều kiện khớp với phần lớn bảng', 'Không có gì sai cả: đọc cả bảng còn rẻ hơn', 'Lấy ít đi, hoặc chuẩn bị sẵn kết quả từ trước'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Index không miễn phí',
      text: 'Mỗi index chiếm dung lượng đĩa và cache, và phần lớn lượt ghi vào bảng đều phải cập nhật nó. Trên một bảng đang phục vụ, hãy dùng `CREATE INDEX CONCURRENTLY` để các lượt ghi vẫn tiếp tục trong lúc dựng. Về sau, hãy tìm trong `pg_stat_user_indexes` những index có `idx_scan = 0`, trên cả các replica, và xoá những index không ai dùng.',
    },
    { type: 'heading', text: 'Connection pool: nhỏ hơn bạn nghĩ' },
    {
      type: 'p',
      text: 'Pool giữ sẵn các kết nối đang mở, vì mở một kết nối tốn vài vòng đi về và, với PostgreSQL, thêm một process mới. Nhiệm vụ thứ hai của nó hay bị quên: **pool giới hạn lượng công việc mà cơ sở dữ liệu làm cùng một lúc**. Một cơ sở dữ liệu 4 core chỉ tính toán được cho 4 truy vấn cùng lúc. Nhiều truy vấn hơn thế chỉ có ích khi một số trong đó đang chờ ổ đĩa. Một ước lượng ban đầu tốt là `số core × (1 + thời gian chờ / thời gian CPU)`. Bảng dưới lấy từ một mô phỏng nhỏ: 4 core, mỗi truy vấn trung bình 2 ms CPU và 6 ms chờ ổ đĩa, và lúc nào cũng còn request đang đợi.',
    },
    {
      type: 'table',
      head: ['Tổng số kết nối', 'Truy vấn mỗi giây', 'Thời gian một truy vấn nằm trong cơ sở dữ liệu', 'Chuyện gì xảy ra'],
      rows: [
        ['4', '500', '8 ms', 'Ba phần tư CPU ngồi không trong khi cả bốn truy vấn chờ ổ đĩa'],
        ['8', '990', '8 ms', 'Nhiều gấp đôi, vẫn chưa phải xếp hàng chờ CPU'],
        ['16', '1.780', '9 ms', '4 × (1 + 6/2) = 16: gần tới giới hạn 2.000'],
        ['24', '1.920', '13 ms', 'Tốt nhất trong bảng, có thêm một chút dự phòng'],
        ['64', '1.560', '41 ms', 'Các truy vấn thay phiên nhau, và việc chuyển qua lại cũng tốn công'],
        ['200', '950', '211 ms', 'Một nửa thông lượng, mỗi truy vấn lâu gấp 26 lần'],
      ],
    },
    {
      type: 'p',
      text: 'Dự án PostgreSQL gợi ý một điểm khởi đầu tương tự, được HikariCP dẫn lại: `(core_count × 2) + effective_spindle_count`. Cả hai công thức đều cho ra con số của **toàn bộ cơ sở dữ liệu**, nên hãy chia nó cho số instance của ứng dụng, và nhớ rằng autoscaling nhân số pool lên. Sau đó hãy đo thử, vì tỉ lệ giữa chờ và CPU ở mỗi hệ thống một khác. Pool cạn chỉ là triệu chứng. Trước khi nới nó ra, hãy tìm xem thứ gì đang giữ các kết nối: một truy vấn chậm, một transaction mở suốt trong lúc gọi HTTP, một kết nối không bao giờ được trả lại.',
    },
    { type: 'heading', text: 'Backpressure: từ chối sớm' },
    {
      type: 'p',
      text: 'Khi lượng request đến nhiều hơn mức làm được, một phần phải chờ hoặc bị từ chối; không cấu hình nào thay đổi được điều đó. Hàng đợi có ích với những đợt dồn ngắn, vì nó biến một đỉnh tải thành một chút chậm trễ. Hàng đợi không giới hạn thì biến quá tải thành sự cố: ai cũng phải chờ lâu hơn mức họ chịu được, và máy chủ dành thời gian cho những câu trả lời không còn ai đợi. **Backpressure** nghĩa là một hệ thống đã đầy nói thẳng điều đó với bên gọi.',
    },
    {
      type: 'list',
      items: [
        '**Giới hạn hàng đợi.** Người cuối hàng chờ khoảng `độ dài hàng đợi ÷ thông lượng`. Với 100 request đang chờ và 500 request hoàn thành mỗi giây, đó là 200 ms. Hãy chọn độ dài từ độ trễ mà bạn chấp nhận được, đừng làm ngược lại.',
        '**Giới hạn thời gian chờ**, ngắn hơn timeout của chính bên gọi. Một request bị bỏ sau khi bên gọi đã rời đi là một lượt xếp hàng vô ích.',
        '**Từ chối nhanh và rõ ràng:** `503 Service Unavailable` hoặc `429 Too Many Requests`, kèm `Retry-After`. Bỏ bớt một phần tải giúp phần còn lại vẫn nhanh.',
        '**Bỏ thứ ít quan trọng trước**: làm mới dữ liệu chạy nền trước, thanh toán sau cùng.',
      ],
    },
    {
      type: 'table',
      head: ['Nơi hàng đợi hình thành', 'Giá trị mặc định cần biết'],
      rows: [
        ['HikariCP', '`maximumPoolSize` 10; một thread chờ tối đa `connectionTimeout` = 30 giây (thấp nhất 250 ms); không giới hạn số thread đang chờ'],
        ['pgxpool (Go)', '`pool_max_conns` là số lớn hơn giữa 4 và số CPU; chờ chừng nào `context` còn cho phép, nên hãy đặt deadline cho nó'],
        ['PgBouncer', '`default_pool_size` 20, `query_wait_timeout` 120 giây'],
        ['Envoy', '`max_pending_requests` 1.024 mỗi cluster, sau đó nó trả về `503`'],
      ],
    },
    { type: 'heading', text: 'Kiểm thử tải nói đúng sự thật' },
    {
      type: 'p',
      text: 'Trong bài test **đóng** (closed), một số cố định người dùng ảo gửi request, chờ câu trả lời rồi mới gửi tiếp. Máy chủ chậm lại thì bài test cũng chậm lại. Trong bài test **mở** (open), request bắt đầu theo một tốc độ cố định, bất kể các request trước ra sao. Khách của một website công khai giống kiểu mở, vì họ không biết gì về nhau. Một batch job 20 thread thì giống kiểu đóng. Hãy dùng mô hình khớp với lưu lượng thật của bạn.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Coordinated omission',
      text: 'Khi máy chủ treo, bài test đóng ngừng gửi. Những request đáng lẽ chịu khổ nhất không bao giờ được gửi đi, nên chúng vắng mặt trong thống kê, và p99 trong báo cáo đẹp hơn thực tế rất nhiều. Cách chữa là gửi theo lịch và tính giờ từ thời điểm request **đáng lẽ** phải được gửi.',
    },
    {
      type: 'table',
      head: ['Công cụ', 'Mô hình', 'Ghi chú'],
      rows: [
        ['wrk, hey', 'Đóng', 'Hợp để tìm thông lượng tối đa. Trong hey, `-q` giới hạn tốc độ của từng worker, và worker vẫn chờ câu trả lời'],
        ['wrk2', 'Tốc độ cố định (`-R`)', 'Tính độ trễ từ thời điểm dự định gửi'],
        ['vegeta', 'Mở (`-rate`)', 'Gửi đúng lịch, báo cáo phân vị và lỗi'],
        ['k6', 'Cả hai', '`constant-arrival-rate` là kiểu mở. Nếu `dropped_iterations` lớn hơn 0 thì số người dùng ảo không đủ để giữ tốc độ'],
      ],
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Dùng dữ liệu có kích thước và phân bố giống thật. Bảng 1.000 dòng làm plan nào cũng nhanh, còn bài test tải chỉ dùng một mã khách hàng thì chỉ đo được cache.',
        'Khởi động cho nóng máy trước (JIT, cache, pool) và bỏ phần đó khỏi kết quả. Sau đó giữ mỗi mức tải trong vài phút.',
        'Tăng tốc độ theo từng nấc cho tới khi hệ thống gãy. Nấc mà p99 bắt đầu cong lên quan trọng hơn nấc cuối cùng còn sống sót.',
        'Theo dõi cả bộ tạo tải. Nếu CPU của nó ở mức 100 % thì bạn đang đo chiếc laptop của mình.',
        'Báo cáo tốc độ, thời lượng, các phân vị **và** số lỗi. Một máy chủ từ chối một nửa số request có p99 tuyệt đẹp.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Phần trực quan hoá, lab và thử thách phát lại từng request trong một mô hình nhỏ, với thời điểm đến ngẫu nhiên từ một seed cố định. Trong mô hình đó, ổ đĩa phục vụ bao nhiêu lượt đọc cùng lúc cũng được, đọc một dòng mất một thời gian cố định, và cái giá của việc chạy quá nhiều truy vấn là một hằng số duy nhất. Planner trong thử thách dùng đúng các hằng số chi phí của PostgreSQL nhưng chỉ biết vài loại plan; planner thật còn có thể chọn bitmap scan chẳng hạn. Hình dạng các đường cong đúng với hệ thống thật. Các con số cụ thể thì không, nên hãy tự đo hệ thống của bạn.',
    },
  ],
  check: [
    {
      question: 'Một service xử lý 98 request, mỗi request 20 ms, và 2 request, mỗi request 2 giây. Câu nào đúng?',
      options: ['Trung bình 60 ms là điều một người dùng điển hình trải qua', 'Trung vị là 20 ms và p99 là 2 giây; giá trị trung bình không mô tả nhóm nào', 'p99 là 20 ms, vì 98 % số request nhanh như vậy', 'Không thể đánh giá các con số này nếu thiếu độ lệch chuẩn'],
      answer: 1,
      explanation: 'Trong 100 giá trị đã xếp thứ tự, giá trị thứ 50 là 20 ms và giá trị thứ 99 là 2 giây. Trung bình, (98 × 20 + 2 × 2.000) / 100 ≈ 60 ms, là khoảng thời gian mà không request nào thật sự mất.',
    },
    {
      question: 'Mỗi request mất 1,8 giây. Một CPU profile 30 giây của process chứa 0,9 giây mẫu, 60 % trong đó nằm ở bộ mã hoá JSON. Bạn làm gì tiếp theo?',
      options: ['Thay bộ mã hoá JSON, vì đó là hàm nóng nhất', 'Thêm core CPU, vì process đang quá tải', 'Tìm xem các request đang chờ thứ gì, vì process gần như không dùng CPU', 'Lấy CPU profile lâu hơn cho tới khi hàm chậm lộ ra'],
      answer: 2,
      explanation: '0,9 giây CPU trong 30 giây nghĩa là process ngồi không 97 % thời gian. Các request tiêu thời gian ở ngoài CPU: cơ sở dữ liệu, lock, pool, một service khác. CPU profile không thể cho thấy điều đó, dù chạy lâu tới đâu.',
    },
    {
      question: 'Trong một plan, một index scan ghi `actual time=0.020..0.500 rows=12 loops=4000`. Node đó mất tổng cộng bao lâu?',
      options: ['0,5 ms', '6 ms', 'Không thể biết nếu thiếu `BUFFERS`', 'Khoảng 2 giây'],
      answer: 3,
      explanation: 'Thời gian và số dòng là trung bình mỗi vòng lặp: 0,5 ms × 4.000 vòng = 2.000 ms. Nó cũng trả về khoảng 48.000 dòng chứ không phải 12.',
    },
    {
      question: 'Cả 64 kết nối tới một cơ sở dữ liệu 4 core đều đang được dùng, CPU của nó ở mức 100 %, và request phải chờ kết nối. Bước đầu tiên hợp lý nhất là gì?',
      options: ['Tăng gấp đôi pool để không ai phải chờ', 'Tăng thời gian mỗi request được phép chờ kết nối', 'Tìm những câu lệnh đang dùng CPU, và thử một pool nhỏ hơn với hàng đợi ngắn, có giới hạn', 'Bỏ giới hạn số request đang chờ để không phát sinh lỗi'],
      answer: 2,
      explanation: 'Nút thắt là các core, không phải số kết nối. Thêm kết nối chỉ dời hàng đợi vào trong cơ sở dữ liệu và cộng thêm chi phí chuyển qua lại. Hãy làm cho công việc rẻ hơn, giữ số truy vấn đang chạy gần với mức các core dùng được, và từ chối phần không kham nổi.',
    },
    {
      question: 'Một bài test tải với 20 kết nối báo p99 là 40 ms, dù service đã treo ba giây ở giữa chừng. Vì sao báo cáo không cho thấy điều đó?',
      options: ['Trong lúc treo, mỗi kết nối chờ đúng một câu trả lời và không gửi gì thêm, nên chỉ có khoảng 20 mẫu chậm', 'Ba giây là quá ngắn để có ý nghĩa trong một bài test tải', 'p99 cố tình bỏ 1 % chậm nhất, nên không bao giờ cho thấy một lần đứng hình', 'Công cụ chỉ đo thời gian CPU của máy chủ'],
      answer: 0,
      explanation: 'Đây là coordinated omission. Người dùng độc lập thì vẫn tiếp tục đến, và hơn một nghìn người trong số họ có thể đã phải chờ. Bài test đóng chỉ ghi nhận một request chậm trên mỗi kết nối, chưa tới 1 % tổng số mẫu, nên p99 không nhúc nhích.',
    },
  ],
};
