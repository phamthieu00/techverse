import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Bắt đầu từ con số, đừng bắt đầu từ các ô vuông' },
    {
      type: 'p',
      text: 'Một bản thiết kế khởi đầu từ việc hệ thống phải làm gì và làm bao nhiêu. Trước khi vẽ bất cứ thứ gì, hãy đổi yêu cầu thành bốn con số: **số request mỗi giây**, **lượng dữ liệu lưu trữ**, **băng thông**, và tỉ lệ giữa **lúc đỉnh và trung bình**. Bạn cần bậc độ lớn chứ không cần chính xác: cần một node, mười node hay một nghìn node. Một ngày có 86.400 giây, làm tròn thành 10⁵, nên một triệu request mỗi ngày chỉ vào khoảng 12 request mỗi giây. Nhưng người dùng không trải đều trong ngày, và chính lúc đỉnh mới làm hệ thống gãy.',
    },
    {
      type: 'code',
      title: 'Ước lượng một kho trạng thái đơn hàng trong bảy dòng',
      code: `đơn hàng            12.000.000 mỗi ngày
ghi     trung bình  12M × 6 sự kiện / 86.400 s        =    833 /s
ghi     lúc đỉnh    × 5 (flash sale)                  =  4.167 /s
đọc     trung bình  12M × 20 lượt tra cứu / 86.400 s  =  2.778 /s
đọc     lúc đỉnh    × 5                               = 13.889 /s
lưu trữ             72M sự kiện/ngày × 1 KB × 90 ngày =   6,48 TB mỗi bản sao, × 3 bản = 19,4 TB
băng thông ra       13.889 lượt đọc/s × 1 KB × 8      =    111 Mbit/s`,
    },
    {
      type: 'list',
      items: [
        'Hãy hỏi thao tác nào quan trọng, mỗi bản ghi lớn bao nhiêu, phải giữ trong bao lâu, và tải thay đổi thế nào trong một ngày và trong một năm.',
        'Chia cho mức mà **một node** thật sự chịu được, đo trên phần cứng của bạn với schema của bạn. Nếu mỗi node chịu 1.000 lượt ghi bền mỗi giây thì 4.167 lượt ghi cần ít nhất năm shard.',
        'Bản sao nhân dung lượng lưu trữ và công việc ghi lên. Chúng không tăng khả năng ghi, vì bản sao nào cũng phải thực hiện mọi lượt ghi.',
        'Chừa khoảng trống: cho ổ đĩa (compaction, dựng lại dữ liệu), cho tăng trưởng, và cho phần tải dồn sang các node khác khi một node chết.',
        'Rồi hỏi câu mà không phép tính nào trả lời được: khi có sự cố, hệ thống này được phép sai điều gì, và tuyệt đối không được sai điều gì?',
      ],
    },
    { type: 'heading', text: 'Replication: một leader, vài follower' },
    {
      type: 'p',
      text: 'Giữ bản sao trên nhiều máy giúp dữ liệu sống sót qua sự cố và chia bớt lượt đọc. Trong cách bố trí phổ biến nhất, một node là **leader** (primary) nhận mọi lượt ghi và truyền log của nó tới các **follower** (standby, replica), nơi áp dụng log theo đúng thứ tự đó. Lựa chọn quan trọng là `COMMIT` chờ điều gì.',
    },
    {
      type: 'table',
      head: ['Cấu hình PostgreSQL', 'COMMIT trả về sau khi', 'Nếu primary chết hẳn', 'Cái giá'],
      rows: [
        ['Không có standby đồng bộ (mặc định)', 'WAL đã nằm trên ổ đĩa của chính primary', 'Có thể mất những lượt ghi đã xác nhận trong khoảnh khắc cuối', 'Không ảnh hưởng lượt ghi; đọc từ standby có thể ra dữ liệu cũ'],
        ['`synchronous_commit = on` cùng `synchronous_standby_names`', 'Một standby đồng bộ cũng đã flush WAL', 'Lượt ghi đã nằm trên một ổ đĩa khác', 'Một vòng đi về cho mỗi lượt commit; commit phải chờ nếu không standby nào trong số đó trả lời'],
        ['`synchronous_commit = remote_apply`', 'Một standby đồng bộ đã replay xong', 'Như trên, và standby đó đã cho người đọc thấy lượt ghi', 'Chờ thêm cả bước replay'],
      ],
    },
    {
      type: 'p',
      text: 'Với asynchronous replication, follower lúc nào cũng ở quá khứ một chút. **Độ trễ replication** (replication lag) đó thường là vài mili giây, thỉnh thoảng là vài giây hay vài phút: sau một lần nạp dữ liệu lớn, trong lúc standby chạy một truy vấn dài, hay trên đường truyền chậm. Người dùng nhận ra khi họ vừa lưu một thay đổi, trang kế tiếp đọc từ follower, và thay đổi ấy biến mất. Họ cần **read-your-writes**: một session ít nhất phải thấy những gì chính nó vừa ghi. Có ba cách phổ biến:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Đọc từ leader trong một khoảng ngắn sau khi ghi, hoặc luôn đọc từ leader với dữ liệu chỉ chủ nhân mới sửa (hồ sơ, giỏ hàng của họ).',
        'Nhớ vị trí log của lượt ghi gần nhất trong session và chỉ dùng một follower khi nó đã replay tới đó. Đó là đoạn mã bên dưới.',
        'Giữ mỗi session trên một follower cố định. Cách này cho **monotonic reads**, tức là thời gian không bao giờ chạy ngược, nhưng tự nó chưa cho read-your-writes.',
      ],
    },
    {
      type: 'code',
      title: 'Read-your-writes bằng vị trí WAL (PostgreSQL)',
      code: `-- trên primary, ngay sau COMMIT; giữ kết quả trong session của người dùng
SELECT pg_current_wal_lsn();                              -- 0/3A39DA8

-- trên standby, trước khi đọc cho người dùng đó
SELECT pg_last_wal_replay_lsn() >= '0/3A39DA8'::pg_lsn;   -- t: đọc ở đây
                                                          -- f: thử standby khác hoặc primary

-- mỗi standby đang tụt lại bao xa? (chạy trên primary)
SELECT application_name, sync_state, replay_lag,
       pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) AS bytes_behind
FROM pg_stat_replication;`,
    },
    { type: 'heading', text: 'Quorum: N, W và R' },
    {
      type: 'p',
      text: 'Các kho dữ liệu kiểu Dynamo như Cassandra và ScyllaDB không có leader. Mỗi bản ghi có **N** bản sao, bản nào cũng nhận được lượt ghi, một lượt ghi coi là xong khi **W** bản xác nhận, và một lượt đọc hỏi **R** bản rồi giữ câu trả lời mới nhất. Nếu `R + W > N`, nhóm bản sao bạn đọc và nhóm bản sao đã xác nhận chắc chắn có ít nhất một bản chung, nên lượt đọc bắt đầu sau khi lượt ghi được xác nhận sẽ gặp lượt ghi đó. Trong Cassandra, N là replication factor, còn W và R là consistency level: `QUORUM` bằng ⌊N/2⌋ + 1.',
    },
    {
      type: 'table',
      head: ['N / W / R', 'R + W > N', 'Số bản sao được phép chết', 'Hợp với'],
      rows: [
        ['3 / 1 / 1', 'Không', '2 khi ghi, 2 khi đọc', 'Metric, lượt thích, cache: nhanh, có thể cũ, một lượt ghi đã xác nhận có thể mất cùng một node'],
        ['3 / 2 / 2', 'Có', '1 và 1', 'Lựa chọn thường gặp khi có ba zone'],
        ['3 / 3 / 1', 'Có', '0 khi ghi', 'Đọc nhanh, nhưng mất một node là dừng mọi lượt ghi'],
        ['3 / 1 / 3', 'Có', '0 khi đọc', 'Ghi nhanh, nhưng mất một node là dừng mọi lượt đọc'],
        ['5 / 3 / 3', 'Có', '2 và 2', 'Chịu được mất hai bản sao bất kỳ, với 5/3 lượng phần cứng'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Những điều phần giao nhau không hứa',
      text: 'Đây không phải transaction, cũng không phải linearizability. Hai lượt ghi đồng thời vào cùng một key vẫn xung đột, và quy tắc last-write-wins theo timestamp lặng lẽ bỏ đi một lượt, có khi bỏ nhầm nếu đồng hồ các máy lệch nhau. Một lượt ghi tới được ít hơn W bản sao sẽ báo lỗi nhưng không được rollback, nên một lượt đọc sau đó vẫn có thể thấy nó. Trong lúc lượt ghi đang diễn ra, người đọc này có thể thấy giá trị mới còn người đọc kế tiếp lại thấy giá trị cũ. Và với **sloppy quorum**, khi các node đứng thay giữ hộ lượt ghi cho những node không liên lạc được, hai nhóm W và R có thể không giao nhau chút nào. Muốn “chỉ ghi nếu chưa ai thay đổi” thì cần compare-and-set, và đó là một thao tác đồng thuận: mệnh đề `IF` của Cassandra chạy Paxos.',
    },
    { type: 'heading', text: 'CAP, phát biểu cho đúng' },
    {
      type: 'p',
      text: 'Câu “chọn hai trong ba” dễ gây hiểu lầm, vì phân vùng mạng không phải thứ để bạn chọn: đường truyền sẽ đứt. CAP nói một điều hẹp hơn. **Trong lúc phân vùng kéo dài**, một node không liên lạc được với các node khác phải hoặc trả lời bằng những gì mình có và chấp nhận có thể sai (**A**, sẵn sàng), hoặc từ chối trả lời (**C**, nhất quán). Ở đây C nghĩa là linearizable, còn A nghĩa là mọi node còn hoạt động đều trả lời mọi request, chặt hơn nhiều so với “uptime 99,99 %”. Khi mạng khoẻ mạnh, CAP không đòi hỏi gì ở bạn. Lựa chọn cũng có thể khác nhau theo từng thao tác: xem giỏ hàng có thể là A, còn thanh toán thì là C.',
    },
    {
      type: 'p',
      text: '**PACELC** bổ sung phần bạn phải trả mỗi ngày: nếu có **P**hân vùng (partition), chọn **A** hoặc **C**; ngược lại (**E**lse), chọn **L**atency hoặc **C**onsistency. Một lượt đọc hay ghi có phối hợp cần ít nhất một vòng đi về tới các bản sao khác: khoảng một mili giây giữa các zone, thường từ 100 ms trở lên giữa các châu lục. DynamoDB phơi bày đánh đổi này ngay trong API: lượt đọc mặc định là eventually consistent, còn `ConsistentRead: true` tốn gấp đôi read capacity.',
    },
    {
      type: 'table',
      head: ['Mô hình, mạnh nhất trước', 'Người đọc được phép tin điều gì', 'Bạn gặp nó ở đâu'],
      rows: [
        ['Linearizable', 'Như thể chỉ có một bản: khi một lượt ghi đã được xác nhận, mọi lượt đọc sau đó của bất kỳ ai cũng thấy nó', 'etcd theo mặc định, Spanner, một leader duy nhất biết kiểm tra mình vẫn còn là leader'],
        ['Causal', 'Nếu B do một người đã thấy A ghi ra thì không ai thấy B mà không thấy A', 'Causally consistent session của MongoDB'],
        ['Read-your-writes, monotonic reads', 'Những gì tôi vừa ghi vẫn ở đó, và với tôi thời gian không chạy ngược', 'Định tuyến theo LSN, sticky session'],
        ['Eventual', 'Nếu ngừng ghi, một ngày nào đó các bản sao sẽ giống nhau', 'Follower bất đồng bộ, DNS, Cassandra ở mức `ONE`'],
      ],
    },
    { type: 'heading', text: 'Phân mảnh: chia nhỏ dữ liệu' },
    {
      type: 'p',
      text: 'Replication sao chép toàn bộ dữ liệu; **partitioning** (sharding, phân mảnh) thì chia nhỏ nó, và là cách duy nhất để tăng khả năng ghi và dung lượng. Mọi thứ phụ thuộc vào **partition key**: nó quyết định shard nào giữ một dòng và truy vấn nào chỉ cần hỏi một shard là đủ. Phần lớn hệ thống kết hợp cả hai, mỗi shard được replicate riêng.',
    },
    {
      type: 'table',
      head: ['', 'Theo khoảng của key (range)', 'Theo hash của key'],
      rows: [
        ['Giỏi về', 'Quét một khoảng theo thứ tự key', 'Trải đều các key'],
        ['Kém về', 'Key tăng dần như timestamp và sequence: dòng mới nào cũng rơi vào shard cuối', 'Quét một khoảng: phải hỏi mọi shard'],
        ['Điểm nóng', 'Một khoảng bận rộn; hệ thống tách nó tự động hoặc bằng tay', 'Một key quá bận: hash trải đều các key, không trải lưu lượng của một key'],
        ['Ví dụ', 'HBase, CockroachDB, Spanner, ranged sharding của MongoDB', 'Cassandra, DynamoDB, Redis Cluster, hashed sharding của MongoDB'],
      ],
    },
    {
      type: 'p',
      text: '**Hot partition** là shard nhận nhiều hơn hẳn phần của mình: một người nổi tiếng, một merchant đang flash sale, ngày hôm nay. Thêm shard không giúp gì khi một key bị nóng, vì một key không bao giờ bị tách. DynamoDB chẳng hạn giới hạn mỗi partition ở 1.000 write unit và 3.000 read unit mỗi giây. Cách chữa là chọn key tốt hơn (`order_id` thay cho `merchant_id`), hoặc salt key nóng thành một số bucket cố định (`merchant_id#07`), đổi lại phải đọc mọi bucket khi cần toàn bộ. Cache phía trước giúp được với lượt đọc nóng, không giúp được với lượt ghi nóng.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Reshard là di chuyển dữ liệu khi hệ thống đang gánh tải',
      text: 'Với `hash(key) % shards`, đi từ 5 lên 6 shard khiến 5 trong mỗi 6 key phải đổi nhà: 5,4 TB trong tập dữ liệu 6,5 TB chạy qua mạng đúng lúc hệ thống phục vụ giờ cao điểm. Vì vậy các hệ thống chốt trước số partition logic, nhiều hơn hẳn số node, rồi di chuyển nguyên từng partition: Redis Cluster luôn có 16.384 slot, còn Cassandra trao cho mỗi node nhiều khoảng trên một vòng băm (consistent hashing, nội dung mà toà Load Balancer Plaza đã trình bày). Hãy chọn partition key như thể bạn sẽ không bao giờ đổi được nó, vì đổi key nghĩa là ghi lại tất cả.',
    },
    { type: 'heading', text: 'Đồng thuận, bầu leader và split brain' },
    {
      type: 'p',
      text: 'Phải có ai đó quyết định ai là leader, kể cả khi thông điệp bị mất và các node bị khựng lại. Các giao thức đồng thuận như **Raft** và Paxos làm việc đó bằng **đa số**. Thời gian được chia thành các **term** có đánh số. Một follower không nghe thấy heartbeat suốt một election timeout sẽ mở term mới và xin phiếu; mỗi node bỏ tối đa một phiếu trong mỗi term, và chỉ bầu cho ứng viên có log ít nhất cũng mới bằng log của mình. Hai đa số của cùng một nhóm luôn giao nhau, nên mỗi term có nhiều nhất một leader, và mọi entry đã commit đều được ít nhất một cử tri của mọi cuộc bầu về sau biết tới. Một entry được commit khi đa số đã lưu nó.',
    },
    {
      type: 'table',
      head: ['Số thành viên', 'Đa số', 'Được phép hỏng', 'Ghi chú'],
      rows: [
        ['1', '1', '0', 'Không có dự phòng'],
        ['2', '2', '0', 'Tệ hơn một: máy nào hỏng cũng dừng cả cụm'],
        ['3', '2', '1', 'Lựa chọn thường gặp: mỗi zone một thành viên'],
        ['4', '3', '1', 'Tốn hơn 3 mà không chịu lỗi tốt hơn'],
        ['5', '3', '2', 'Chịu được một sự cố ngay trong lúc bảo trì'],
      ],
    },
    {
      type: 'p',
      text: 'Điều ngược lại là **split brain**: hai node cùng tin mình là leader. Nó xảy ra khi việc failover được quyết định bằng một timeout nhìn từ một chỗ duy nhất, vì “tôi không liên lạc được với nó” và “nó đã chết” trông y hệt nhau. Đa số ngăn leader thứ hai được **bầu ra**. Nó không ngăn leader cũ tiếp tục **hành động**: một tiến trình có thể khựng 40 giây vì garbage collection hay vì VM bị di chuyển, rồi tỉnh dậy và ghi như thể không có gì xảy ra. Cách chữa là **fencing token**: mỗi lease mang một con số chỉ tăng, mỗi lượt ghi mang theo con số đó, và storage từ chối số nào nhỏ hơn số lớn nhất nó từng thấy.',
    },
    {
      type: 'sequence',
      title: 'Một leader bị khựng và một fencing token',
      actors: ['worker 1', 'dịch vụ lease', 'worker 2', 'storage'],
      messages: [
        { from: 0, to: 1, label: 'xin lease', note: 'được cấp: token 33, 30 giây' },
        { from: 0, to: 0, label: 'khựng 40 giây', note: 'trong lúc đó lease hết hạn' },
        { from: 2, to: 1, label: 'xin lease', note: 'được cấp: token 34' },
        { from: 2, to: 3, label: 'ghi, token 34', note: 'chấp nhận: lớn nhất giờ là 34' },
        { from: 0, to: 3, label: 'ghi, token 33', note: 'từ chối: 33 < 34' },
      ],
    },
    {
      type: 'code',
      title: 'Phía storage của một fencing token (SQL)',
      code: `UPDATE ledger_state
SET    balance = $1, fencing_token = $2
WHERE  account_id = $3
  AND  fencing_token <= $2;
-- UPDATE 1: chấp nhận
-- UPDATE 0: một leader mới hơn đã ghi ở đây; dừng lại, bạn không còn là leader nữa`,
    },
    { type: 'heading', text: 'Chọn nghĩa là gọi tên sự đánh đổi' },
    {
      type: 'p',
      text: 'Không có kiến trúc tốt nhất, chỉ có kiến trúc mà bạn chấp nhận được cái giá của nó. Một tài liệu thiết kế tốt nói rõ, với từng quyết định, bạn được gì, **bạn từ bỏ gì**, và điều gì sẽ khiến bạn đổi ý. Nếu chưa gọi tên được cái giá của một lựa chọn thì bạn chưa đánh giá xong nó.',
    },
    {
      type: 'table',
      head: ['Yêu cầu', 'Lựa chọn', 'Cái giá'],
      rows: [
        ['Tiền không bao giờ được tính hai lần', 'Mỗi tài khoản một leader, bản sao đồng bộ, failover bằng đồng thuận', 'Hàng chục giây không ghi được khi failover; một vòng đi về cho mỗi lượt commit'],
        ['Người dùng phải thấy thay đổi của chính mình', 'Follower bất đồng bộ kèm định tuyến theo LSN', 'Thêm chút mã trên đường đọc; người khác thấy thay đổi muộn hơn'],
        ['Tra cứu đơn hàng sống sót khi mất một zone', 'N = 3, W = 2, R = 2, băm theo mã đơn', 'Gấp ba dung lượng; truy vấn theo merchant phải hỏi mọi shard'],
        ['Lượt xem sản phẩm lệch vài đơn vị cũng được', 'N = 3, W = 1, R = 1', 'Đọc ra dữ liệu cũ, và mất một ít khi một node chết'],
        ['Một primary là đủ dùng trong hai năm', 'Một PostgreSQL duy nhất kèm một standby', 'Phải chuyển đổi về sau, nếu tăng trưởng cho thấy ước lượng sai'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá ở đâu',
      text: 'Phần trực quan hoá dùng độ trễ replication và thời gian mỗi chặng cố định, cùng một nhóm Raft không có pre-vote và bầu thành công ngay lần đầu. Phòng lab phát lại 4.000 cặp ghi rồi đọc, trong đó mỗi thao tác tự bốc độ trễ của từng bản sao; nó bỏ qua read repair, hinted handoff và các lượt ghi đồng thời, và giới hạn của mỗi node là những con số tròn mà bạn nên thay bằng số đo của chính mình. Phần thử thách chạy theo từng giây, với độ trễ replication cố định 400 ms, một lần promote mất một giây, và các bộ hẹn giờ mặc định của Patroni ở một pha cố định. Hệ thống thật có thêm nhiều dao động; các kiểu hỏng thì vẫn vậy.',
    },
  ],
  check: [
    {
      question: 'Một dịch vụ xử lý 50 triệu request mỗi ngày và lúc đỉnh gấp bốn lần trung bình. Nó phải chịu được khoảng bao nhiêu request mỗi giây?',
      options: ['Khoảng 580', 'Khoảng 2.300', 'Khoảng 14.000', 'Khoảng 35.000'],
      answer: 1,
      explanation: '50 triệu / 86.400 ≈ 580 request mỗi giây tính trung bình, và gấp bốn lần là khoảng 2.300. Hãy tính cỡ theo lúc đỉnh, cộng thêm khoảng trống cần có khi một node chết.',
    },
    {
      question: 'Với N = 3, W = 1 và R = 1, một lượt đọc ngay sau khi lượt ghi được xác nhận lại trả về giá trị cũ. Thay đổi nào bảo đảm lượt đọc như vậy gặp được lượt ghi, mà cả đọc lẫn ghi vẫn chạy được khi một bản sao chết?',
      options: ['N = 5, W = 1, R = 1', 'N = 3, W = 3, R = 1', 'N = 3, W = 2, R = 2', 'N = 3, W = 1, R = 2'],
      answer: 2,
      explanation: '2 + 2 > 3 nên hai nhóm có một bản sao chung, và với hai bản sao còn lại vẫn đủ cho cả hai quorum. W = 3 cũng giao nhau, nhưng chỉ mất một bản sao là dừng mọi lượt ghi. 1 + 2 = 3 không lớn hơn 3.',
    },
    {
      question: 'Phát biểu nào về CAP là đúng?',
      options: [
        'Hệ thống phải vĩnh viễn từ bỏ một trong ba thứ: nhất quán, sẵn sàng và chịu được phân vùng',
        'Trong lúc mạng bị phân vùng, một node bị cắt khỏi các node khác phải từ chối request hoặc chấp nhận có thể trả lời không nhất quán',
        'Asynchronous replication khiến hệ thống vừa nhất quán vừa sẵn sàng',
        'CAP buộc mọi hệ thống luôn phải đổi độ trễ lấy tính nhất quán',
      ],
      answer: 1,
      explanation: 'Lựa chọn chỉ tồn tại trong lúc phân vùng kéo dài, và có thể khác nhau theo từng thao tác. Đánh đổi hằng ngày giữa độ trễ và tính nhất quán là phần “else” của PACELC, không phải của CAP.',
    },
    {
      question: 'Sự kiện được phân mảnh theo `merchant_id`. Trong đợt sale, một merchant tạo ra 30 % tổng số lượt ghi và shard của nó bị quá tải. Bạn tăng gấp đôi số shard. Điều gì xảy ra?',
      options: [
        'Tải của shard nóng giảm một nửa',
        'Mọi shard gánh tải bằng nhau',
        'Shard nóng vẫn nhận trọn 30 % của merchant đó, vì một key không bao giờ bị tách',
        'Dữ liệu của merchant bị mất trong lúc di chuyển',
      ],
      answer: 2,
      explanation: 'Hash trải đều các key, không trải lưu lượng của một key. Hãy dùng key mịn hơn như mã đơn, hoặc salt key nóng thành nhiều bucket và đọc tất cả khi cần toàn bộ.',
    },
    {
      question: 'Một monitor ở zone B promote standby vì không liên lạc được với primary ở zone A, trong khi primary đó vẫn sống. Thiết kế nào ngăn được cảnh hai primary cùng nhận ghi?',
      options: [
        'Tăng timeout trước khi promote',
        'Thêm monitor thứ hai, và promote khi một trong hai mất liên lạc',
        'Một lease do đa số trong ba zone nắm giữ, mà primary cũ phải gia hạn, nếu không thì ngừng ghi',
        'Đồng bộ đồng hồ của cả hai node',
      ],
      answer: 2,
      explanation: 'Không timeout nào phân biệt được “đã chết” với “không liên lạc được”. Đa số chỉ chọn được một leader, còn lease khiến leader cũ tự dừng. Fencing token bảo vệ storage khỏi một leader chưa kịp nhận ra mình đã bị thay thế.',
    },
  ],
};
