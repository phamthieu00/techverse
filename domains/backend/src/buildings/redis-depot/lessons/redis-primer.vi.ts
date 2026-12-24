import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Chọn cấu trúc, không chỉ chọn key' },
    {
      type: 'p',
      text: 'Redis giữ mọi key trong bộ nhớ và trả lời phần lớn lệnh trong vài micro giây. Nó không phải một kho key-value chứa chuỗi vô danh: mỗi key giữ một **cấu trúc có kiểu**, và các lệnh đi kèm kiểu đó làm việc ngay trên máy chủ. Chọn kiểu là quyết định thiết kế chính. Chọn đúng, một vòng đọc-sửa-ghi trong code của bạn trở thành một lệnh nguyên tử duy nhất; chọn sai, một lượt tra cứu trở thành cuộc duyệt qua cả triệu phần tử.',
    },
    {
      type: 'table',
      head: ['Kiểu', 'Hợp với', 'Lệnh chính', 'Cần để ý'],
      rows: [
        ['String', 'Blob cache, counter, cờ, lock', '`GET` `SET … EX` `INCR` `SET … NX`', 'Giá trị tới 512 MB vẫn được phép, nhưng không có nghĩa là nên làm'],
        ['Hash', 'Các trường của một đối tượng, sửa từng trường', '`HSET` `HGET` `HINCRBY`', '`HGETALL` trên một hash có hàng triệu trường'],
        ['List', 'Hàng đợi đơn giản, feed các mục gần đây', '`LPUSH` `BRPOP` `LMOVE` `LTRIM`', '`LINDEX` và `LRANGE` vào sâu trong một list dài là O(N)'],
        ['Set', 'Kiểm tra thành viên, khách truy cập duy nhất, tag', '`SADD` `SISMEMBER` `SINTER`', '`SMEMBERS` trên một set khổng lồ, `SINTER` hai set khổng lồ'],
        ['Sorted set', 'Bảng xếp hạng, cửa sổ trượt, job hẹn giờ', '`ZADD` `ZRANGE … BYSCORE` `ZREMRANGEBYSCORE`', 'Phình mãi khi không có gì cắt bớt'],
        ['Stream', 'Log sự kiện chỉ-ghi-thêm, có consumer group', '`XADD` `XREADGROUP` `XACK`', 'Danh sách pending phình ra khi consumer không bao giờ `XACK`'],
      ],
    },
    { type: 'heading', text: 'Một luồng thực thi mọi lệnh' },
    {
      type: 'p',
      text: 'Redis chạy lệnh trên **một luồng chính duy nhất**, lần lượt từng lệnh, theo thứ tự nó đọc được từ các socket. Đó là lý do mọi lệnh đều nguyên tử mà không cần lock, và một lệnh trên một key chỉ tốn vài micro giây. Đó cũng là rủi ro vận hành lớn nhất: trong lúc một lệnh chạy, mọi client khác phải chờ. Từ Redis 6, `io-threads` có thể chia việc đọc ghi socket cho nhiều luồng, nhưng lệnh vẫn được thực thi trên luồng chính, từng lệnh một.',
    },
    {
      type: 'list',
      items: [
        '`KEYS pattern` duyệt toàn bộ keyspace rồi mới trả lời. Tài liệu Redis ước chừng 40 ms cho mỗi triệu key trên một laptop phổ thông: nửa giây với một instance 12 triệu key.',
        'Big key: `HGETALL`, `SMEMBERS`, `LRANGE 0 -1` hay `ZRANGE 0 -1` trên một key có hàng triệu phần tử là O(N), và phản hồi còn phải được dựng lên rồi gửi đi nữa.',
        '`DEL` một big key giải phóng từng phần tử ngay trên luồng chính. `UNLINK` (hoặc `lazyfree-lazy-user-del yes`) thì giải phóng nó ở một luồng nền.',
        '`FLUSHALL` và `FLUSHDB` không kèm `ASYNC`, cùng các script Lua lặp qua nhiều key, giữ luồng suốt thời gian chúng chạy.',
        'Một quy tắc kinh nghiệm nhiều đội dùng: coi string lớn hơn khoảng 1 MB, hoặc collection hơn khoảng 10.000 phần tử, là big key và xem lại cách nó được đọc.',
      ],
    },
    {
      type: 'code',
      title: 'Tìm thứ đang chặn luồng',
      code: `127.0.0.1:6379> SLOWLOG GET 5          # các lệnh chậm hơn slowlog-log-slower-than (mặc định 10000 µs)
127.0.0.1:6379> CONFIG SET latency-monitor-threshold 100
127.0.0.1:6379> LATENCY LATEST         # sự kiện tệ nhất của mỗi loại kể từ khi bật monitor
$ redis-cli --bigkeys                  # key lớn nhất của từng kiểu, tìm bằng SCAN
$ redis-cli --memkeys                  # tương tự, xếp hạng theo MEMORY USAGE
127.0.0.1:6379> SCAN 0 MATCH sess:* COUNT 1000   # thay cho KEYS: trả về một cursor, lặp lại tới khi nó bằng 0`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Giữ các lệnh O(N) tránh xa production',
      text: '`SCAN` làm cùng lượt duyệt ấy theo từng lát nhỏ và để các lệnh khác chạy xen vào giữa. Nó có thể trả về một key nhiều hơn một lần và không hứa sẽ thấy key được thêm vào trong lúc duyệt, nên hãy coi kết quả là gần đúng. Trên instance dùng chung, hãy tước `KEYS`, `FLUSHALL` và `DEBUG` khỏi user của ứng dụng bằng ACL, ví dụ `-@dangerous`.',
    },
    { type: 'heading', text: 'Hết hạn, maxmemory và eviction' },
    {
      type: 'p',
      text: 'Một key có TTL (`SET … EX 600`, `EXPIRE`) bị xoá ở lần truy cập kế tiếp sau thời hạn, đồng thời một chu trình nền cũng lấy mẫu các key có TTL và xoá những key đã hết hạn; cả hai được đếm vào `expired_keys`. **Eviction** là chuyện khác: khi `used_memory` vượt `maxmemory`, Redis xoá các key do `maxmemory-policy` chọn trước khi chạy một lệnh có thể dùng thêm bộ nhớ, và đếm chúng vào `evicted_keys`. Mặc định là `maxmemory 0` (không giới hạn trên hệ 64-bit, nên OOM killer của kernel là bên nói lời cuối) và `noeviction`.',
    },
    {
      type: 'table',
      head: ['Chính sách', 'Ứng viên', 'Chuyện gì xảy ra khi bộ nhớ đầy'],
      rows: [
        ['`noeviction` (mặc định)', 'Không có', 'Lượt ghi cần thêm bộ nhớ thất bại: `OOM command not allowed when used memory > \'maxmemory\'.`'],
        ['`allkeys-lru`', 'Mọi key', 'Key ít được dùng gần đây nhất bị bỏ. Lựa chọn thường gặp cho một cache thuần tuý'],
        ['`allkeys-lfu`', 'Mọi key', 'Key ít được dùng thường xuyên nhất bị bỏ; tốt hơn khi vài key nóng trong thời gian dài'],
        ['`volatile-lru`, `volatile-lfu`', 'Key có TTL', 'Như trên, nhưng key không có TTL không bao giờ bị evict; hết ứng viên thì lượt ghi thất bại như `noeviction`'],
        ['`volatile-ttl`', 'Key có TTL', 'Key gần hết hạn nhất bị bỏ trước'],
        ['`allkeys-random`, `volatile-random`', 'Mọi key, hoặc key có TTL', 'Một ứng viên ngẫu nhiên bị bỏ'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Mỗi loại dữ liệu một chính sách eviction',
      text: 'LRU và LFU không biết gì về ý nghĩa của một key. Trên một instance mà cache bận rộn dùng chung bộ nhớ với session hay hàng đợi job, tốc độ thay vòng của cache quyết định mọi thứ khác sống được bao lâu. Hãy tách dữ liệu được phép mất (cache) và dữ liệu không được mất (session, hàng đợi, lock) ra các instance riêng, mỗi instance với chính sách và cách lưu bền phù hợp. Lưu ý LRU chỉ là gần đúng: Redis lấy mẫu `maxmemory-samples` key (mặc định 5) và evict ứng viên tốt nhất trong số đó.',
    },
    { type: 'heading', text: 'Lưu bền: RDB và AOF' },
    {
      type: 'table',
      head: ['', 'Snapshot RDB', 'Append-only file (AOF)'],
      rows: [
        ['Cách hoạt động', '`BGSAVE` fork một tiến trình con ghi toàn bộ dữ liệu ra `dump.rdb`; mặc định `save 3600 1 300 100 60 10000` tự kích hoạt nó', 'Mọi lệnh ghi được nối vào log; `BGREWRITEAOF` thu gọn nó trong một tiến trình fork (từ Redis 7 là một file base cộng các file incr)'],
        ['Mất gì khi sập', 'Mọi thứ kể từ snapshot gần nhất: vài phút', 'Với `appendfsync everysec` (mặc định) khoảng một giây; `always` fsync từng lượt ghi, rất chậm; `no` phó mặc cho hệ điều hành'],
        ['Khởi động lại', 'Nhanh: nạp một file gọn', 'Phát lại log; với `aof-use-rdb-preamble yes` phần base là một ảnh RDB, nên cũng nhanh'],
        ['Chi phí', 'Lần fork, cộng bộ nhớ copy-on-write cho mọi trang bị ghi trong lúc tiến trình con chạy', 'Ghi đĩa ở mọi lệnh, cùng lần fork ấy cho mỗi lần rewrite'],
      ],
    },
    {
      type: 'p',
      text: 'Bạn có thể bật cả hai; khi AOF bật, Redis nạp AOF lúc khởi động vì nó đầy đủ hơn. Phần hay gây đau là lần fork: trên một instance ghi nhiều, tiến trình con có thể cần lại một phần lớn dữ liệu dưới dạng trang copy-on-write, nên hãy chừa bộ nhớ và đặt `vm.overcommit_memory = 1` như tài liệu Redis khuyên. Replication cũng là bất đồng bộ: một replica được đôn lên sau sự cố có thể thiếu vài lượt ghi cuối, và `WAIT` chỉ cho biết bao nhiêu replica đã xác nhận, nó không biến Redis thành một kho đồng thuận. Lưu bền bảo vệ bạn trước việc khởi động lại, không bao giờ trước eviction: một key bị evict được ghi vào AOF và gửi sang replica dưới dạng `DEL`.',
    },
    { type: 'heading', text: 'Thao tác nhiều bước nguyên tử: MULTI và Lua' },
    {
      type: 'p',
      text: 'Mỗi lệnh là nguyên tử, nhưng giữa hai lệnh của cùng một client vẫn có thể chen vào lệnh của client khác. `MULTI` … `EXEC` xếp hàng các lệnh và chạy chúng liền một mạch, không gì chen vào giữa. Nó không phải transaction kiểu SQL: bạn không thể đọc một giá trị rồi rẽ nhánh theo nó bên trong khối, và không có rollback. Một lệnh lỗi lúc chạy (`WRONGTYPE`) không hoàn tác các lệnh khác; chỉ lỗi phát hiện lúc xếp hàng mới huỷ cả khối với `EXECABORT`. Muốn ra quyết định dựa trên một lượt đọc, hoặc `WATCH` key đó (`EXEC` khi ấy trả về nil nếu ai đó đã sửa nó, và bạn thử lại), hoặc chuyển logic vào một script Lua, thứ chạy nguyên tử trên máy chủ và rẽ nhánh được.',
    },
    {
      type: 'code',
      title: 'Bộ giới hạn cửa sổ trượt trong một script nguyên tử',
      code: `-- KEYS[1] = rl:login:alice   ARGV = now_ms, window_ms, limit, request_id
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
  return 0                                   -- vượt giới hạn: không ghi nhận gì
end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])      -- TTL được đặt trong cùng bước nguyên tử
return 1

-- Nạp một lần bằng SCRIPT LOAD, rồi gọi: EVALSHA <sha1> 1 rl:login:alice 1766491200000 60000 5 req-8812`,
    },
    {
      type: 'p',
      text: 'Một script chặn máy chủ y như một lệnh chậm, nên hãy giữ nó ngắn và có giới hạn. Sau `busy-reply-threshold` (mặc định 5 giây, trước đây là `lua-time-limit`), các client khác nhận lỗi `BUSY`, và một script đã lỡ ghi thì chỉ dừng được bằng `SHUTDOWN NOSAVE`. Hãy truyền mọi key mà script đụng tới qua `KEYS` để nó chạy được cả trên Redis Cluster. Redis 7 có thêm `FUNCTION LOAD` cho các script được quản lý như stored procedure.',
    },
    { type: 'heading', text: 'Các mẫu dựa trên những quy tắc này' },
    {
      type: 'terms',
      items: [
        { term: 'Rate limiter', definition: 'Cửa sổ cố định: `INCR` một counter cho mỗi người dùng và đặt TTL cho nó trong cùng `MULTI` hoặc script (`EXPIRE … NX` ở Redis 7). Rẻ, nhưng cho lọt tới gấp đôi giới hạn quanh ranh giới cửa sổ. Nhật ký trượt: mỗi lần thử một member trong sorted set, cắt bớt theo score; chính xác, nhưng mỗi request một member.' },
        { term: 'Hàng đợi', definition: '`LPUSH` + `BRPOP` làm mất job nếu worker chết ngay sau khi lấy nó ra. `LMOVE` sang một list đang-xử-lý riêng cho từng worker, hoặc một Stream với consumer group (`XREADGROUP`, `XACK`, `XAUTOCLAIM` cho các job mà worker đã biến mất), cho bạn giao nhận at-least-once.' },
        { term: 'Lock', definition: '`SET lock:job <token> NX PX 30000`, nhả bằng một script chỉ xoá key nếu nó vẫn giữ token của bạn. Đủ tốt để tránh làm trùng việc; không phải cam kết về tính đúng đắn khi failover, nên hãy bảo vệ tài nguyên thật bằng fencing token.' },
        { term: 'Pub/Sub và Stream', definition: 'Pub/Sub giao tin cho ai đang kết nối ngay lúc đó và không giữ lại gì: subscriber đang offline hoặc chậm (vượt `client-output-buffer-limit pubsub`) sẽ mất tin. Stream lưu các entry cho tới khi bị cắt bớt và cho consumer đọc tiếp từ một id.' },
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này giản lược ở đâu',
      text: 'Các mô phỏng dùng số tròn: vài micro giây cho mỗi lệnh, mỗi chặng mạng 1 ms, 40 ns cho mỗi key khi duyệt keyspace. Mô hình eviction dùng LRU chính xác và mỗi người dùng quay lại theo một chu kỳ cố định; Redis thật lấy mẫu năm key cho mỗi lần evict, nên ranh giới bị nhoè chứ không sắc nét. Lab bộ giới hạn truyền đồng hồ của client vào script cho dễ theo dõi; ở Redis 7 script có thể gọi `TIME` để mọi instance API dùng chung một đồng hồ.',
    },
  ],
  check: [
    {
      question: 'Một job báo cáo chạy `KEYS sess:*` trên một instance có 12 triệu key. Các client API thấy gì trong lúc nó chạy?',
      options: ['Không gì cả: KEYS chạy ở một luồng nền', 'Mọi lệnh từ mọi client đều chờ tới khi KEYS xong, khoảng nửa giây', 'Chỉ các lệnh trên key sess:* phải chờ', 'Lượt đọc vẫn chạy, lượt ghi phải chờ'],
      answer: 1,
      explanation: 'Lệnh được thực thi lần lượt trên luồng chính. KEYS duyệt cả 12 triệu key rồi mới trả lời, nên mọi lệnh khác xếp hàng sau nó. `io-threads` chỉ song song hoá I/O socket, không song song hoá việc thực thi. Hãy dùng `SCAN` với cursor.',
    },
    {
      question: 'Ba instance API giới hạn đăng nhập bằng `GET` (kiểm tra < 5 trong code) rồi `INCR`. Một loạt sáu lần thử đồng thời lọt qua cả sáu. Thay đổi nào sửa được cuộc đua này?',
      options: ['Pipeline GET và INCR đi cùng nhau', 'Quyết định dựa trên giá trị `INCR` trả về, hoặc kiểm tra và ghi nhận trong một script Lua', 'Dùng TTL dài hơn cho counter', 'Chuyển counter vào một hash'],
      answer: 1,
      explanation: 'Cả sáu lệnh GET đều chạy trước mọi INCR, nên cả sáu đều thấy số đếm cũ. INCR là nguyên tử và trả về giá trị mới, nên quyết định dựa trên kết quả của nó (hoặc kiểm tra và ghi nhận trong script) không để lại khe hở nào giữa đọc và ghi. Pipeline thường chỉ tiết kiệm lượt khứ hồi: code vẫn quyết định sau khi cả hai phản hồi đã về.',
    },
    {
      question: 'Session (TTL 30 phút) và một cache trang bận rộn (TTL 10 phút) dùng chung một Redis với `allkeys-lru`. Người dùng bị đăng xuất sau vài phút không thao tác. `evicted_keys` tăng nhanh, `expired_keys` gần như đứng yên. Cách sửa vững chắc nhất là gì?',
      options: ['Đổi sang `volatile-lru`', 'Đổi sang `noeviction`', 'Đưa session sang instance riêng với `noeviction`, giữ cache trên `allkeys-lru`', 'Bật AOF'],
      answer: 2,
      explanation: 'Cả hai nhóm key đều có TTL, nên `volatile-lru` thấy đúng những ứng viên ấy. `noeviction` biến session bị mất thành lượt ghi thất bại khi đăng nhập. AOF ghi eviction thành DEL. Dữ liệu có quy tắc mất mát khác nhau cần các vùng eviction riêng.',
    },
    {
      question: 'Với `appendonly yes` và mặc định `appendfsync everysec`, một lần mất điện có thể làm bạn mất bao nhiêu dữ liệu đã được xác nhận?',
      options: ['Không mất gì', 'Khoảng một giây ghi', 'Mọi thứ kể từ snapshot RDB gần nhất', 'Mọi thứ kể từ lần BGREWRITEAOF gần nhất'],
      answer: 1,
      explanation: 'Với everysec, Redis fsync AOF khoảng mỗi giây một lần, nên chừng một giây ghi cuối có thể bị mất. `always` lấp khoảng trống ấy với cái giá rất lớn về thông lượng; chỉ dùng RDB thì mất mọi thứ kể từ snapshot gần nhất.',
    },
    {
      question: 'Trong `MULTI` … `EXEC`, lệnh đầu thành công còn lệnh thứ hai lỗi lúc chạy với `WRONGTYPE`. Trạng thái sau đó ra sao?',
      options: ['Cả hai đều bị rollback', 'Tác động của lệnh đầu vẫn giữ nguyên; Redis không có rollback', 'EXEC trả về nil và không có gì được áp dụng', 'Cả máy chủ từ chối mọi lượt ghi sau đó'],
      answer: 1,
      explanation: 'Transaction của Redis cam kết các lệnh đã xếp hàng chạy liền nhau không bị chen ngang, chứ không cam kết tất-cả-hoặc-không-gì khi có lỗi lúc chạy. Chỉ lỗi phát hiện lúc xếp hàng mới huỷ cả khối (EXECABORT). Hãy kiểm tra kiểu trước, hoặc dùng script kiểm tra hợp lệ rồi mới ghi.',
    },
  ],
};
