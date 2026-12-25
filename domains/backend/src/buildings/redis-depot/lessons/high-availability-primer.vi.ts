import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'OK nghĩa là: có một máy đã nhận' },
    {
      type: 'p',
      text: 'Bài đầu tiên của kho này nói về một server Redis. Một server có thể hỏng, và cũng có thể quá nhỏ. Replication cùng **Sentinel** trả lời cho vấn đề thứ nhất, **Redis Cluster** cho vấn đề thứ hai (và nó có sẵn failover của riêng mình). Cả hai dựa trên một quyết định giải thích được phần lớn những điều bất ngờ: replication là **bất đồng bộ**. Primary áp dụng lượt ghi, trả lời `OK`, và một nhịp sau mới gửi lệnh tới các replica. Nhờ vậy Redis vẫn nhanh dù có replica. Nó cũng có nghĩa là lượt ghi mà bạn đã nhận `OK` có thể chỉ tồn tại trên một máy duy nhất. (Lệnh và log của Redis đôi chỗ vẫn dùng *master* và *slave*; bài này gọi là primary và replica.)',
    },
    {
      type: 'sequence',
      title: 'Một lượt ghi đã xác nhận biến mất ra sao',
      actors: ['Client', 'redis-a (primary)', 'redis-b (replica)', 'Các Sentinel'],
      messages: [
        { from: 0, to: 1, label: 'INCR orders:count' },
        { from: 1, to: 0, label: '(integer) 1042' },
        { from: 1, to: 2, label: 'luồng replication', note: 'chưa kịp gửi: mất điện' },
        { from: 3, to: 1, label: 'PING', note: 'không trả lời: +sdown, +odown' },
        { from: 3, to: 2, label: 'REPLICAOF NO ONE' },
        { from: 0, to: 2, label: 'INCR orders:count' },
        { from: 2, to: 0, label: '(integer) 1042', note: 'lại đúng con số đó' },
      ],
    },
    {
      type: 'p',
      text: 'Một replica vắng mặt trong chốc lát sẽ hỏi phần mình bỏ lỡ, và primary gửi bù từ **replication backlog** (`repl-backlog-size`, mặc định 1 MB). Nếu khoảng trống lớn hơn backlog thì phải **full resync**: tạo một ảnh RDB mới và chép toàn bộ dữ liệu qua mạng. Trên một instance bận rộn, 1 MB chưa đủ cho một giây. Hãy tăng nó lên, để một trục trặc mạng ngắn không biến thành một lần chép 20 GB.',
    },
    { type: 'heading', text: 'Hai công cụ chống mất ghi, và giới hạn của chúng' },
    {
      type: 'code',
      title: 'WAIT cho một lượt ghi, min-replicas cho mọi lượt ghi',
      code: `192.0.2.11:6379> SET order:8812 paid
OK
192.0.2.11:6379> WAIT 1 100          # ít nhất 1 replica, tối đa 100 ms
(integer) 0                          # chưa ai kịp xác nhận: lượt ghi vẫn còn, nhưng chỉ có ở đây

# redis.conf: từ chối ghi khi không replica nào xác nhận suốt hơn 5 giây
min-replicas-to-write 1
min-replicas-max-lag 5

192.0.2.11:6379> SET order:8813 paid
(error) NOREPLICAS Not enough good replicas to write.`,
    },
    {
      type: 'list',
      items: [
        '**`WAIT`** chặn một client cho tới khi đủ số replica xác nhận, hoặc hết giờ. Nó trả về con số, và việc nhìn vào con số đó là của bạn. Nó không hoàn tác gì, và không làm Redis trở nên nhất quán mạnh: failover vẫn có thể đưa lên một replica thiếu lượt ghi ấy. Nó giảm rủi ro cho số ít lượt ghi thật sự quan trọng.',
        '**`min-replicas-to-write`** là hàng rào cho chính primary. Replica báo cáo mỗi giây một lần. Nếu có quá ít replica báo cáo trong vòng `min-replicas-max-lag` giây, primary từ chối mọi lượt ghi. Nó không ngăn được mất mát. Nó **giới hạn** mất mát, khi một primary bị cắt khỏi phần còn lại mà không biết mình đã bị thay thế.',
        'Đặt nó bằng 2 khi chỉ có hai replica sẽ biến mỗi lần khởi động lại một replica thành một sự cố cho bên ghi. Mặc định là 0, tức là tắt.',
        'Thứ không bao giờ được mất thì thuộc về một cơ sở dữ liệu commit theo đa số. Ai cần mã đơn hàng duy nhất thì không nên đếm nó trong Redis.',
      ],
    },
    { type: 'heading', text: 'Sentinel: ai quyết định rằng primary đã chết?' },
    {
      type: 'p',
      text: 'Sentinel là những tiến trình nhỏ, chạy riêng, theo dõi primary, cùng thống nhất rằng nó đã hỏng, đưa một replica lên thay và báo địa chỉ mới cho client. Sentinel nào không nhận được câu trả lời hợp lệ trong `down-after-milliseconds` (mặc định 30.000) thì coi primary là **ngừng theo ý kiến riêng** (subjectively down, `+sdown`). Khi số Sentinel đồng ý đạt tới **quorum**, nó được coi là **ngừng một cách khách quan** (objectively down, `+odown`). Lúc đó một Sentinel đi xin phiếu và cần **đa số của toàn bộ Sentinel** để thực hiện failover. Đây là hai con số khác nhau. Với năm Sentinel và quorum bằng 2, hai cái đủ để báo động, nhưng phải liên lạc được ba cái mới được hành động. Quy tắc đa số bảo đảm chỉ một phía của mạng bị chia cắt có thể đưa primary mới lên.',
    },
    {
      type: 'table',
      head: ['Số Sentinel', 'Đa số', 'Chuyện gì xảy ra khi vùng có primary bị cô lập'],
      rows: [
        ['2 (một cái nằm cạnh primary)', '2', 'Phía bên kia còn một: **không failover**. Hai Sentinel tệ hơn vẻ ngoài của nó'],
        ['3 ở ba vùng, quorum 2', '2', 'Còn hai: có failover. Mức tối thiểu thường dùng'],
        ['3 ở ba vùng, quorum 3', '2', 'Hai cái còn lại không bao giờ đạt quorum: không failover'],
        ['5 ở ba vùng, quorum 2 hoặc 3', '3', 'Chạy được, và còn chịu được mất thêm một Sentinel, nếu có tối đa hai cái nằm cạnh primary'],
      ],
    },
    {
      type: 'code',
      title: 'sentinel.conf, và những câu nên hỏi nó',
      code: `sentinel monitor orders 192.0.2.11 6379 2          # tên, địa chỉ, quorum
sentinel down-after-milliseconds orders 5000
sentinel failover-timeout orders 60000
sentinel parallel-syncs orders 1                   # số replica resync cùng lúc

$ redis-cli -p 26379 SENTINEL CKQUORUM orders
OK 3 usable Sentinels. Quorum and failover authorization can be reached
$ redis-cli -p 26379 SENTINEL GET-MASTER-ADDR-BY-NAME orders
1) "192.0.2.12"
2) "6379"`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Có lúc tồn tại hai primary',
      text: 'Khi vùng có primary bị cô lập, phần còn lại bầu ra primary mới, trong khi primary cũ vẫn chạy và vẫn trả lời `OK` cho các client trong vùng của nó. Khi có lại đường nối, nó trở thành replica, **vứt bỏ dữ liệu của mình** và chép từ primary mới. Mọi thứ ghi vào nó trong quãng đó đều mất. `min-replicas-max-lag` quyết định đó có thể là bao nhiêu giây ghi.',
    },
    {
      type: 'p',
      text: '`down-after-milliseconds` là một sự thoả hiệp. Giá trị thấp rút ngắn sự cố, nhưng cũng biến một lần fork chậm, một script Lua dài hay một cú khựng của mạng thành một lần failover chẳng ai cần, kèm các lượt ghi bị mất và kết nối bị đứt. Hãy đo xem quãng khựng vô hại dài nhất của bạn là bao lâu và đặt cao hơn hẳn. Trong các replica, Sentinel ưu tiên `replica-priority` thấp nhất (0 nghĩa là không bao giờ), rồi tới máy đã nhận nhiều dữ liệu nhất.',
    },
    { type: 'heading', text: 'Redis Cluster: 16.384 slot' },
    {
      type: 'p',
      text: 'Cluster chia nhỏ dữ liệu. Mỗi key thuộc về một trong **16.384 hash slot**: `CRC16(key) mod 16384`. Mỗi primary phục vụ một phần số slot và có replica của riêng mình. Mở rộng nghĩa là chuyển slot, không phải băm lại tất cả. Các node theo dõi lẫn nhau qua một cổng thứ hai (cổng của client cộng 10.000) và không cần Sentinel: khi đa số primary thấy một primary không trả lời trong `cluster-node-timeout` (mặc định 15.000 ms), replica của nó xin phiếu của các primary khác. Vì thế bạn cần ít nhất ba primary. Primary nào không còn thấy phía đa số sẽ ngừng nhận ghi sau khoảng thời gian tương đương, nhờ vậy ở đây mất mát cũng có giới hạn.',
    },
    {
      type: 'p',
      text: 'Không có proxy ở giữa. Client có thể hỏi node bất kỳ, và node không phụ trách sẽ trả lời bằng một chỉ dẫn chuyển hướng. Client hỗ trợ cluster tải bản đồ slot một lần, tự tính slot rồi đi thẳng tới đúng node. Đó cũng là lý do client không hỗ trợ cluster thì không dùng được ở đây: nó coi chỉ dẫn chuyển hướng là lỗi.',
    },
    {
      type: 'table',
      head: ['Câu trả lời', 'Ý nghĩa', 'Client phải làm gì'],
      rows: [
        ['`MOVED 3534 192.0.2.21:6379`', 'Slot này thuộc về node kia, lâu dài', 'Tới đó **và** tải lại bản đồ slot'],
        ['`ASK 3534 192.0.2.24:6379`', 'Slot đang được chuyển, và key này không còn ở đây', 'Gửi `ASKING` rồi đúng một lệnh này tới node kia; **không** sửa bản đồ'],
        ['`TRYAGAIN`', 'Một lệnh trên nhiều key, mà lúc này chúng đang nằm rải ở hai node', 'Chờ một chút rồi thử lại'],
        ['`CROSSSLOT`', 'Các key của một lệnh nằm ở những slot khác nhau', 'Lúc chạy thì không làm được gì: tên key đặt sai'],
        ['`CLUSTERDOWN`', 'Có slot không có node phục vụ, hoặc node này đã mất liên lạc với đa số', 'Thử lại có backoff; xem lại cluster'],
      ],
    },
    { type: 'heading', text: 'Hash tag quyết định thứ gì được dùng cùng nhau' },
    {
      type: 'p',
      text: 'Một lệnh, một transaction hay một script Lua chỉ được đụng tới nhiều key khi tất cả nằm trong **cùng một slot**. Cùng node là chưa đủ. Nếu key có chứa `{…}`, chỉ phần chữ giữa dấu `{` đầu tiên và dấu `}` kế tiếp được đem băm. Vì thế `cart:{48213}` và `hold:{48213}` luôn ở cùng nhau, còn các giỏ khác nhau vẫn được trải ra. Hãy gắn tag bằng thứ nhỏ nhất cần thay đổi một cách nguyên tử. Một tag bao trùm cả tenant hay cả cửa hàng sẽ dồn hết tải và bộ nhớ vào một shard, và không node nào thêm vào giúp được. Một key quá nóng cũng gây tác động y như vậy, có tag hay không.',
    },
    {
      type: 'code',
      title: 'Slot, tag và một lời từ chối',
      code: `$ redis-cli -c -h 192.0.2.21
192.0.2.21:6379> CLUSTER KEYSLOT cart:48213
(integer) 3534
192.0.2.21:6379> CLUSTER KEYSLOT hold:48213
(integer) 4579
192.0.2.21:6379> DEL cart:48213 hold:48213
(error) CROSSSLOT Keys in request don't hash to the same slot
192.0.2.21:6379> CLUSTER KEYSLOT cart:{48213}
(integer) 14227
192.0.2.21:6379> CLUSTER KEYSLOT hold:{48213}
(integer) 14227`,
    },
    {
      type: 'p',
      text: '**Resharding** chuyển slot trong khi client vẫn làm việc, ví dụ bằng `redis-cli --cluster reshard` hoặc `--cluster rebalance`. Bên nguồn đánh dấu slot là `MIGRATING`, bên đích là `IMPORTING`, và các key được chuyển theo từng lô nhỏ. Trong lúc đó, bên nguồn trả lời `ASK` cho những key đã rời đi. Một key lớn làm nghẽn cả hai node trong lúc chuyển, thêm một lý do để tránh chúng. Redis 8.4 bổ sung việc chuyển slot nguyên tử (`CLUSTER MIGRATION IMPORT`): chép slot ở nền rồi chuyển giao trong một bước.',
    },
    { type: 'heading', text: 'Phần việc của client' },
    {
      type: 'list',
      items: [
        '**Hãy tìm, đừng ghi cứng.** Đưa cho client địa chỉ các Sentinel cùng tên của primary, hoặc vài node của cluster. Sau failover, một địa chỉ cố định trỏ tới server đã bị hạ xuống, và mọi lượt ghi nhận `READONLY You can\'t write against a read only replica.`',
        '**Hãy tính tới mười giây không có câu trả lời.** Kết nối đứt, lệnh lỗi. Dùng timeout ngắn cho kết nối và lệnh, cùng retry có backoff và jitter.',
        '**Chỉ gửi lại thứ được phép chạy hai lần.** Sau một timeout, bạn không biết `INCR` đã được thực hiện hay chưa. `SET` với giá trị cố định thì lặp lại được.',
        '**Đọc từ replica có thể thấy dữ liệu cũ**, và trong cluster còn cần `READONLY` trên kết nối. Đừng đọc lại lượt ghi của chính mình ở đó.',
        '**Hãy tập dượt**: `SENTINEL FAILOVER orders`, hoặc `CLUSTER FAILOVER` trên một replica, vào một ngày thứ Ba bình thường. Với failover có kế hoạch, cluster chờ tới khi replica đuổi kịp, nên không mất gì.',
      ],
    },
    { type: 'heading', text: 'Pub/Sub và Streams khi các node đến rồi đi' },
    {
      type: 'table',
      head: ['', 'Pub/Sub', 'Streams'],
      rows: [
        ['Bên nghe vắng mặt năm giây', 'Mất tin nhắn', 'Đọc tiếp từ id cuối của mình'],
        ['Nhiều worker chia nhau việc', 'Không, ai cũng nhận tất cả', '`XREADGROUP`: mỗi mục tới một thành viên của group'],
        ['Worker chết khi đang giữ tin nhắn', 'Không ai hay', 'Mục đó vẫn ở trạng thái pending; `XAUTOCLAIM` giao nó cho worker khác'],
        ['Bộ nhớ', 'Không tốn', 'Tăng cho tới khi được cắt: `XADD events MAXLEN ~ 100000 * …`'],
        ['Sau một lần failover', 'Subscribe lại; khoảng trống bị mất', 'Như mọi dữ liệu: có thể thiếu những khoảnh khắc cuối, nên một mục có thể mất hoặc được xử lý hai lần'],
        ['Trong cluster', '`PUBLISH` tới mọi node; `SPUBLISH` (7.0) ở lại trong một shard', 'Một stream là một key, nên nằm trên một shard'],
      ],
    },
    {
      type: 'p',
      text: 'Hãy dùng Pub/Sub cho những tín hiệu mà mất cũng không sao, như "bỏ entry này khỏi cache cục bộ", với TTL làm lưới an toàn. Dùng Stream khi mỗi tin nhắn đều phải được xử lý, và làm cho việc xử lý trở thành idempotent. Nếu lịch sử dài, hoặc nhiều đội đọc độc lập với nhau, bạn cần một log thật sự: đó là chủ đề của Nút giao Kafka.',
    },
    {
      type: 'code',
      title: 'Một consumer group vượt qua được cái chết của worker',
      code: `> XGROUP CREATE mail:queue senders $ MKSTREAM
> XADD mail:queue MAXLEN ~ 100000 * order ord-7301 kind receipt
"1766307600000-0"
> XREADGROUP GROUP senders worker-1 COUNT 10 BLOCK 5000 STREAMS mail:queue >
> XACK mail:queue senders 1766307600000-0

# worker-1 chết trước khi XACK: worker-2 nhận lại những gì đã pending một phút
> XAUTOCLAIM mail:queue senders worker-2 60000 0-0 COUNT 10`,
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này giản lược chỗ nào',
      text: 'Phần mô phỏng Sentinel đếm độ trễ theo giây tròn, cho một cuộc bầu kéo dài đúng một giây và không mô hình hoá `failover-timeout` hay một lần bầu thất bại. Thử thách về cluster tính slot bằng CRC16 thật nhưng coi mọi giỏ hàng lớn như nhau. Failover thật mỗi lần một khác, nên hãy tự thử trên hệ thống của bạn.',
    },
  ],
  check: [
    {
      question: 'Có hai Sentinel, một trên máy của primary và một trên máy của replica, với quorum bằng 1. Máy của primary mất điện. Chuyện gì xảy ra?',
      options: ['Sentinel còn lại đưa replica lên, vì quorum là 1', 'Cả hai Sentinel chờ hết `failover-timeout` rồi mới đưa replica lên', 'Không failover: Sentinel còn lại thấy sự cố nhưng không lấy được phiếu của đa số trên hai', 'Replica tự lên làm primary sau `cluster-node-timeout`'],
      answer: 2,
      explanation: 'Quorum chỉ quyết định khi nào primary được coi là đã ngừng. Failover cần đa số của mọi Sentinel đã biết, tức 2 trên 2, và một cái đã chết cùng primary. Ba Sentinel trên ba máy độc lập là mức tối thiểu.',
    },
    {
      question: '`min-replicas-to-write 1` cùng `min-replicas-max-lag 5` đạt được điều gì?',
      options: ['Mọi lượt ghi đều có trên hai máy trước khi client nhận `OK`', 'Primary bị cắt khỏi các replica sẽ ngừng nhận ghi sau khoảng năm giây, nhờ đó giới hạn được phần có thể mất', 'Sentinel failover sau năm giây', 'Replica từ chối các lượt đọc cũ hơn năm giây'],
      answer: 1,
      explanation: 'Phép kiểm tra nhìn vào lần báo cáo gần nhất của các replica, không nhìn từng lượt ghi. Những lượt ghi được nhận trong mấy giây đầu vẫn có thể biến mất. Với một lượt ghi quan trọng, `WAIT` sẽ hỏi xác nhận.',
    },
    {
      question: 'Trong lúc resharding, một client của cluster nhận `ASK 3534 192.0.2.24:6379`. Làm gì là đúng?',
      options: ['Gửi `ASKING` và lệnh này tới node đó, giữ nguyên bản đồ slot', 'Cập nhật bản đồ slot: slot 3534 giờ thuộc về node đó', 'Báo lỗi cho người dùng, vì slot đang bị khoá', 'Chờ tới khi resharding xong'],
      answer: 0,
      explanation: '`ASK` chỉ có hiệu lực cho đúng request này. Slot vẫn thuộc về node cũ, nơi phục vụ mọi key chưa được chuyển. Chỉ `MOVED` mới là thay đổi lâu dài. Client nhầm lẫn hai thứ này sẽ bị đẩy qua đẩy lại giữa hai node.',
    },
    {
      question: 'Tên key nào cho phép một script Lua sửa cả hồ sơ lẫn session của một người dùng trên Redis Cluster mà tải vẫn được trải đều?',
      options: ['`{app}:profile:42` và `{app}:session:42`', '`profile:42` và `session:42`, vì cả hai kết thúc bằng 42', '`profile:42:{}` và `session:42:{}`', '`profile:{42}` và `session:{42}`'],
      answer: 3,
      explanation: 'Chỉ phần chữ trong cặp ngoặc nhọn đầu tiên được băm: 42 với cả hai key, và giá trị khác với người dùng kế tiếp. `{app}` dồn mọi người dùng vào một slot, còn ngoặc rỗng thì bị bỏ qua nên cả key được đem băm.',
    },
  ],
};
