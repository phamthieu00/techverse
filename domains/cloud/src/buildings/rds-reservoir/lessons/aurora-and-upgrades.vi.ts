import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Hai cách đứng trên cùng một engine' },
    {
      type: 'p',
      text: 'Bài Nhập môn RDS mô tả một máy chủ PostgreSQL hoặc MySQL do AWS vận hành: một instance có EBS volume riêng, một standby có cái thứ hai, các replica có thêm nữa. **Aurora** nói cùng thứ SQL đó và dùng cùng driver, nhưng đã thay nửa bên dưới. Bài này giải thích điều đó làm thay đổi những gì, rồi nói tới cái ngày mà cơ sở dữ liệu được quản lý nào sớm muộn cũng gặp, dù là Aurora hay không: nâng cấp phiên bản major.',
    },
    { type: 'heading', text: 'Aurora: một volume dưới mọi instance' },
    {
      type: 'stack',
      title: 'Một cụm Aurora gồm những gì',
      layers: [
        { label: 'Cluster endpoint · reader endpoint', detail: 'hai tên DNS: một cho writer, một chia cho các reader', tone: 'primary' },
        { label: 'Một writer, tối đa 15 reader', detail: 'chỉ có tính toán và cache; reader nào cũng có thể lên làm writer', tone: 'accent' },
        { label: 'Cluster volume', detail: 'tự lớn lên, mọi instance dùng chung', tone: 'good' },
        { label: 'Sáu bản sao ở ba Availability Zone', detail: 'ghi cần 4, đọc cần 3', tone: 'muted' },
      ],
    },
    {
      type: 'p',
      text: 'Writer không gửi các page dữ liệu xuống tầng lưu trữ mà gửi các bản ghi log, và gửi tới cả sáu bản sao. Một commit hoàn tất khi **bốn trên sáu** đã xác nhận. Đó gọi là *quorum* (túc số): bất kỳ lần đọc ba bản nào sau đó cũng phải gặp ít nhất một bản đã thấy lần ghi ấy. Mất trọn một zone là mất hai bản và còn bốn, nên việc ghi tiếp tục. Mất một zone cộng thêm một bản thì còn ba: tạm thời không nhận lệnh ghi mới, nhưng vẫn biết dữ liệu mới nhất là gì và dựng lại được các bản đã mất. Các con số này lấy từ bài viết về thiết kế của đội Aurora.',
    },
    {
      type: 'table',
      head: ['', 'RDS Multi-AZ instance', 'Cụm Aurora'],
      rows: [
        ['Dữ liệu', 'Hai EBS volume, mỗi instance một cái', 'Một volume với sáu bản sao, dù có bao nhiêu instance'],
        ['Standby', 'Không đọc được', 'Reader nào cũng là đích failover'],
        ['Thêm một read replica', 'Phải chép dữ liệu trước', 'Gắn vào volume sẵn có, không chép gì'],
        ['Độ trễ thường gặp của reader', 'Tuỳ tải, có thể tăng không giới hạn', 'Thường dưới 100 ms khá xa'],
        ['Failover', 'Thường 60 tới 120 giây', 'Thường dưới 60 giây nếu có reader; tới khoảng 10 phút nếu không có'],
        ['Lưu trữ', 'Bạn cấp dung lượng và IOPS', 'Lớn lên và nhỏ lại theo dữ liệu; trả tiền theo I/O, hoặc chọn I/O-Optimized'],
      ],
    },
    {
      type: 'list',
      items: [
        '**Promotion tier.** Mỗi reader có một tier từ 0 tới 15. Khi failover, số thấp nhất thắng, còn kích cỡ chỉ quyết định trong cùng một tier. Hãy dành 0 và 1 cho các reader lớn bằng writer và 15 cho instance báo cáo nhỏ, nếu không nó có thể được promote rồi quá tải.',
        '**Reader endpoint chia kết nối, không chia truy vấn.** Một pool đã mở 50 kết nối từ trước khi có reader mới sẽ cứ dùng các kết nối cũ. Hãy giới hạn tuổi thọ của kết nối trong pool. Khi không có reader nào, endpoint này dẫn tới writer.',
        '**Cụm chỉ có một instance** thì dữ liệu bền vững nhưng không failover nhanh được. Aurora phải tạo instance mới trước đã.',
        '**I/O-Optimized** có giá tính toán và lưu trữ cao hơn, bù lại không tính tiền theo I/O. AWS gợi ý dùng khi I/O chiếm từ một phần tư hoá đơn Aurora của bạn trở lên.',
      ],
    },
    { type: 'heading', text: 'Dung lượng serverless' },
    {
      type: 'p',
      text: 'Một instance trong cụm Aurora có thể thuộc class `db.serverless`. Khi đó kích cỡ của nó không cố định mà di chuyển giữa mức tối thiểu và tối đa, tính bằng *Aurora capacity unit* (ACU), mỗi đơn vị khoảng 2 GiB bộ nhớ kèm CPU tương ứng, theo từng bước nửa đơn vị. Các phiên bản engine mới có thể xuống tới 0 và tạm dừng khi không ai kết nối; kết nối đầu tiên sau đó phải chờ nó thức dậy. Ba thiết lập quyết định bạn có hài lòng hay không. Mức **tối thiểu** phải chứa được tập dữ liệu hay dùng, vì trả lại bộ nhớ là mất cache. Mức **tối đa** là trần chi phí, và `max_connections` được suy ra từ đó. Và các reader ở tier 0 và 1 co giãn cùng writer để sẵn sàng thay thế nó, còn những cái khác tự co giãn riêng. Serverless hợp với tải lên xuống thất thường. Cơ sở dữ liệu bận cả ngày thường rẻ hơn khi dùng instance cố định.',
    },
    { type: 'heading', text: 'Nâng cấp minor và major' },
    {
      type: 'table',
      head: ['', 'Minor: 17.10 lên 17.12', 'Major: 14 lên 17'],
      rows: [
        ['Thay đổi', 'Bản vá, tương thích', 'Hành vi mới, họ parameter group mới, phiên bản extension mới'],
        ['Ai khởi động', 'Bạn, hoặc RDS trong maintenance window nếu bật tự động nâng cấp minor', 'Chỉ có bạn'],
        ['Cách làm', 'Bộ cài mới và khởi động lại', '`pg_upgrade` khi cơ sở dữ liệu đang dừng, mất vài phút; primary và standby cùng lúc'],
        ['Đường lui', 'Không hạ cấp tại chỗ', 'Không có. Chỉ có snapshot chụp trước đó, thiếu mọi thứ ghi sau này'],
      ],
    },
    {
      type: 'p',
      text: 'Mỗi phiên bản major của PostgreSQL được hỗ trợ khoảng năm năm. Sau khi hết hỗ trợ tiêu chuẩn, RDS vẫn cho phiên bản cũ chạy tiếp dưới tên **Extended Support**, tối đa thêm ba năm, và thu thêm tiền theo vCPU mỗi giờ, tính cả standby Multi-AZ. Bạn được ghi danh tự động, trừ khi đã chọn khác lúc tạo cơ sở dữ liệu. PostgreSQL 13 đã ở giai đoạn này trên RDS từ tháng 3/2026, và 14 sẽ theo sau ngày 28/2/2027. Hãy ghi ngày của phiên bản bạn đang dùng vào lịch.',
    },
    { type: 'heading', text: 'Blue/green: nâng cấp một bản sao rồi chuyển' },
    {
      type: 'sequence',
      title: 'Một lần nâng cấp major chỉ dừng khoảng một phút',
      actors: ['bạn', 'blue (14)', 'green (17)', 'ứng dụng'],
      messages: [
        { from: 0, to: 1, label: 'create-blue-green-deployment', note: 'RDS chép blue rồi nâng cấp bản sao' },
        { from: 1, to: 2, label: 'logical replication từng dòng thay đổi' },
        { from: 0, to: 2, label: 'ANALYZE, truy vấn thử', note: 'giữ green ở chế độ chỉ đọc' },
        { from: 0, to: 1, label: 'switchover-blue-green-deployment', note: 'blue ngừng nhận lệnh ghi' },
        { from: 1, to: 2, label: 'những thay đổi cuối cùng' },
        { from: 3, to: 2, label: 'vẫn tên endpoint đó, máy chủ mới' },
      ],
    },
    {
      type: 'code',
      title: 'Tạo, theo dõi, chuyển',
      code: [
        '$ aws rds create-blue-green-deployment \\',
        '    --blue-green-deployment-name orders-to-17 \\',
        '    --source arn:aws:rds:eu-west-1:123456789012:db:orders-db \\',
        '    --target-engine-version 17.12 \\',
        '    --target-db-parameter-group-name orders-pg17',
        '',
        '# trên green, nhiều ngày trước khi chuyển',
        '$ for db in orders billing; do psql --host "$GREEN" --dbname "$db" --command "ANALYZE"; done',
        '',
        '$ aws rds switchover-blue-green-deployment \\',
        '    --blue-green-deployment-identifier bgd-7h2k9q4m1x8c5v3b --switchover-timeout 300',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Lúc switchover, blue ngừng nhận lệnh ghi, green đuổi kịp, rồi hai bên đổi tên: green nhận tên và endpoint, blue bị đổi thành `orders-db-old1` và ở lại, chỉ đọc. Việc này thường mất chưa tới một phút. Nếu lâu hơn timeout, 300 giây nếu bạn không đặt khác, RDS huỷ và blue chạy tiếp. Hãy chọn giờ ít lệnh ghi và không có transaction kéo dài. Ứng dụng phải theo DNS và kết nối lại, y như trong một lần failover.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Logical replication chỉ chở các dòng, không gì khác',
      text: 'Với nâng cấp major của PostgreSQL, green bám theo bằng *logical* replication. Lệnh `CREATE TABLE`, `ALTER TABLE` hay `GRANT` trên blue không được chép sang. RDS đánh dấu deployment là **Replication degraded**, chặn switchover, và bạn phải làm lại với một green mới. Hãy tạm dừng migration schema, cả những job tự tạo partition, cho tới khi chuyển xong. Bảng cần có khoá chính thì `UPDATE` và `DELETE` mới đi theo được, còn large object thì không được theo dõi.',
    },
    {
      type: 'list',
      items: [
        '**Green khởi đầu lạnh.** Phần lưu trữ của nó tới từ snapshot và chỉ nạp block khi được đọc lần đầu. Hãy phát lại các truy vấn đọc thật trước khi chuyển.',
        '**Đừng ghi vào green** để thử. Các dòng thử của bạn va chạm với dòng được sao chép, hoặc cùng chúng lên production.',
        '**Đó là cơ sở dữ liệu mới mang tên cũ.** Nó có resource ID mới, nên policy cho IAM database authentication phải cập nhật, và lịch sử khôi phục theo thời điểm bắt đầu lại từ đầu.',
        '**Giữ blue cũ** cho tới khi yên tâm, nhưng hãy hiểu nó là gì: bản chụp tại thời điểm chuyển. Các đơn ghi từ đó trở đi chỉ có trên green.',
      ],
    },
    { type: 'heading', text: 'Sau khi nâng cấp: dạy lại cho planner' },
    {
      type: 'p',
      text: 'PostgreSQL chọn plan dựa vào **thống kê**: một cột có bao nhiêu giá trị khác nhau, giá trị nào hay gặp, chúng phân bố ra sao. Nâng cấp lên phiên bản 17 trở xuống không mang thống kê theo. Chừng nào `ANALYZE` chưa chạy, planner phải đoán, ví dụ đoán rằng cột nào cũng có 200 giá trị khác nhau, và câu truy vấn hôm qua dùng index thì hôm nay đọc cả bảng. Autovacuum sớm sửa các bảng bận rộn, nhưng nó phản ứng theo *số dòng thay đổi*: bảng không ai ghi vào thì không bao giờ được analyze, và bảng cha của bảng phân vùng cũng vậy. Nâng cấp lên 18 trở đi giữ được phần lớn thống kê, trừ những thứ tạo bằng `CREATE STATISTICS`. Dù thế nào, hãy đưa việc chạy `ANALYZE` ở **mọi** cơ sở dữ liệu thành một bước của kế hoạch.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'So tải trước và sau',
      text: 'Database Insights trong CloudWatch cho thấy *database load*: trung bình có bao nhiêu session đang hoạt động, chia theo thứ chúng đang chờ và theo câu SQL. Chế độ Standard được bật sẵn. Hãy lưu lại mười câu đứng đầu trước khi nâng cấp. Sau đó, câu nào bị đổi plan sẽ nằm trên cùng danh sách, và `EXPLAIN (ANALYZE)` cho bạn biết vì sao.',
    },
  ],
  check: [
    {
      question: 'Một cụm Aurora mất một Availability Zone cùng hai trong sáu bản sao lưu trữ. Chuyện gì xảy ra với việc ghi?',
      options: ['Dừng lại cho tới khi zone đó trở lại', 'Vẫn tiếp tục, vì bốn bản còn lại đủ để xác nhận', 'Vẫn tiếp tục, nhưng chỉ trên một reader', 'Phải khôi phục từ snapshot'],
      answer: 1,
      explanation: 'Một lần ghi cần bốn trên sáu bản. Mất một zone thì còn đúng bốn. Nếu mất thêm một bản nữa, việc ghi sẽ tạm dừng trong lúc tầng lưu trữ tự sửa.',
    },
    {
      question: 'Hai ngày trước khi switchover một blue/green deployment của PostgreSQL, một bản phát hành thêm một cột ở blue. Bạn làm gì?',
      options: ['Thêm cột y hệt ở green rồi chuyển như kế hoạch', 'Không làm gì, DDL được sao chép như mọi thay đổi khác', 'Tăng timeout của switchover', 'Xoá môi trường green, tạo lại, và tạm dừng migration cho tới khi chuyển'],
      answer: 3,
      explanation: 'DDL không được sao chép. Deployment rơi vào trạng thái Replication degraded và switchover bị chặn, kể cả khi bạn tự tay sửa lại.',
    },
    {
      question: 'Sau khi nâng cấp từ 14 lên 17, phần lớn các trang nhanh trở lại sau vài phút, nhưng báo cáo trên một bảng cũ không còn thay đổi thì vẫn chậm. Nguyên nhân khả dĩ là gì?',
      options: ['Bảng đó không có thống kê, và autovacuum không bao giờ ngó tới vì không dòng nào thay đổi', 'Nâng cấp major không mang theo index', 'Phiên bản mới cần instance class lớn hơn', 'Standby vẫn đang được nâng cấp'],
      answer: 0,
      explanation: 'Thống kê không được chuyển sang phiên bản 17 trở xuống. Autovacuum chạy analyze khi có đủ thay đổi, điều mà bảng lưu trữ không bao giờ có. ANALYZE giải quyết được.',
    },
    {
      question: 'Khi failover, một reader báo cáo nhỏ được promote làm writer dù có sẵn một reader lớn. Thiết lập nào đã có thể ngăn chuyện này?',
      options: ['Thời gian giữ bản sao lưu dài hơn', 'Một reader endpoint thứ hai', 'Đặt promotion tier của reader nhỏ cao hơn của reader lớn', 'Aurora I/O-Optimized'],
      answer: 2,
      explanation: 'Reader có số tier thấp nhất thắng. Kích cỡ chỉ quyết định giữa các reader cùng tier, nên instance không nên lên thay thì đặt ở tier 15.',
    },
  ],
};
