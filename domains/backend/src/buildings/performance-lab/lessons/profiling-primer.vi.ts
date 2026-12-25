import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Câu hỏi trước, công cụ sau' },
    {
      type: 'p',
      text: 'Bài đầu tiên của toà nhà này đã chỉ cách đo độ trễ và cách lấy một profile. Bài này nói về việc chọn đúng profile và không bị nó đánh lừa. Mỗi profile trả lời một câu hỏi và im lặng về những câu còn lại. "Ta tốn thời gian CPU ở đâu?" và "vì sao request này chậm?" nghe giống nhau, nhưng rất thường có câu trả lời khác nhau. Vì vậy hãy viết câu hỏi ra trước.',
    },
    {
      type: 'table',
      head: ['Câu hỏi', 'Go', 'JVM', 'Node.js'],
      rows: [
        ['Ta tính toán những gì?', '`/debug/pprof/profile`', '`asprof -e cpu`', '`node --cpu-prof`'],
        ['Request chờ cái gì?', 'Trace của request, `/debug/pprof/block`, goroutine dump', '`asprof -e wall`', 'Trace của request; nếu event loop bận thì CPU profile'],
        ['Ai đang chờ lock?', '`/debug/pprof/mutex`', '`asprof -e lock`', 'Hiếm khi phải hỏi: chỉ một luồng chạy JavaScript'],
        ['Ai tạo ra rác?', '`/debug/pprof/allocs`', '`asprof -e alloc`', '`HeapProfiler.startSampling` qua `node:inspector`, kèm `includeObjectsCollectedByMajorGC` và `includeObjectsCollectedByMinorGC` (`--heap-prof` chỉ cho thấy những gì còn sống)'],
        ['Cái gì ở lại trong bộ nhớ?', '`/debug/pprof/heap`', '`jcmd <pid> GC.heap_dump <file>`', '`node --heapsnapshot-signal=SIGUSR2`'],
      ],
    },
    { type: 'heading', text: 'Lấy mẫu hoạt động ra sao' },
    {
      type: 'p',
      text: 'Một profiler **lấy mẫu** (sampling) không bấm giờ từng hàm. Nó ngắt tiến trình theo những khoảng đều đặn và ghi lại call stack đang chạy. Go làm việc đó 100 lần cho mỗi giây thời gian CPU, nên một mẫu đại diện cho 10 ms. Sau 30 giây, các stack được đem ra đếm. Hàm nào có mặt trong 40 % số mẫu thì đã dùng khoảng 40 % CPU. Cách này đủ rẻ để chạy trên production, khác với instrumentation, vốn thêm việc vào mỗi lời gọi và khiến các hàm nhỏ trông tệ hơn thực tế.',
    },
    {
      type: 'list',
      items: [
        '**Ít mẫu nghĩa là nhiễu.** Với 60 mẫu, chênh lệch giữa 5 % và 8 % chỉ là ngẫu nhiên. Hãy nhìn `Total samples` trước mọi thứ khác, và lấy profile lâu hơn hoặc khi đang có tải.',
        '**Con số tổng rất quan trọng.** `Total samples = 5.5s (18%)` trong 30 giây nói rằng phần lớn thời gian tiến trình ngồi rảnh. Ở đó, CPU profile khó mà giải thích được các request chậm.',
        '**Nó là trung bình của mọi request.** Một request chậm giữa một trăm request sẽ chìm mất. Hãy gắn nhãn mẫu theo endpoint, hoặc trace chính request chậm đó.',
        '**Hãy profile tải thật.** Laptop với mười dòng trong cơ sở dữ liệu cho thấy một chương trình khác hẳn.',
      ],
    },
    { type: 'heading', text: 'Đọc flame graph' },
    {
      type: 'stack',
      title: 'Một stack, từ điểm vào (dưới cùng) tới hàm đang chạy (trên cùng)',
      layers: [
        { label: 'encoding/json.(*encodeState).string', detail: 'mép trên: hàm này đang ở trên CPU', tone: 'primary' },
        { label: 'encoding/json.Marshal', detail: 'rộng vì những gì nó gọi' },
        { label: 'main.(*API).ListOrders', detail: 'mã của bạn: chỗ bạn có thể thay đổi' },
        { label: 'net/http.(*conn).serve', detail: 'rộng bằng tất cả những gì nó phục vụ' },
      ],
    },
    {
      type: 'p',
      text: '**Bề rộng là con số duy nhất.** Đó là tỷ lệ số mẫu có mặt frame ấy. Thứ tự từ trái sang phải là theo bảng chữ cái hoặc theo kích thước, tuỳ công cụ, và không bao giờ là thứ tự diễn ra. Frame rộng mà các frame con lại hẹp thì chính nó làm việc (thời gian **flat**, hay self time). Frame rộng bằng các con của nó thì chỉ chuyển thời gian đi tiếp (thời gian **cumulative**). Vì vậy hãy tìm những đoạn phẳng và rộng ở mép trên, rồi lần xuống tới hàm đầu tiên thuộc về bạn. Đừng nhầm với **flame chart**, như trong bảng hiệu năng của trình duyệt. Ở đó trục ngang đúng là thời gian.',
    },
    { type: 'heading', text: 'Trên CPU và ngoài CPU' },
    {
      type: 'code',
      title: 'Cùng một trang, nhìn bằng hai chiếc đồng hồ',
      code: `                              mẫu CPU           mẫu thời gian thực
ListOrders                      61  100%             397  100%
  encoding/json.Marshal         28   46%              31    8%
  store.(*Customers).Get        14   23%             331   83%   <- 50 truy vấn, mỗi đơn một cái
  compress/gzip.Write           14   23%              11    3%
  store.(*Orders).List           2    3%              20    5%
  auth.Verify                    3    5%               4    1%

request: 99 ms, trong đó 15 ms trên CPU`,
    },
    {
      type: 'p',
      text: 'Một thread đang ngủ không dùng thời gian CPU, nên CPU profile không bao giờ chứa nó. Ở đây JSON là frame rộng nhất, và một encoder nhanh gấp bốn chỉ tiết kiệm chưa tới 6 trên 99 ms. Góc nhìn theo thời gian thực cho thấy một **N+1**: danh sách được lấy bằng một truy vấn, rồi mỗi dòng lại chạy thêm một truy vấn nữa. Trong CPU profile, dấu hiệu duy nhất là driver của cơ sở dữ liệu xuất hiện nhiều dù các truy vấn rất đơn giản. Trace thì cho thấy ngay lập tức, dưới dạng một cầu thang năm mươi span bằng nhau.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Định luật Amdahl, bản dùng để lập kế hoạch',
      text: 'Nếu một phần chiếm tỷ lệ `p` của tổng và được làm nhanh hơn `s` lần, tổng thể nhanh hơn `1 / ((1 - p) + p / s)` lần. Với JSON, `p` = 0,075: kể cả encoder nhanh vô hạn thì trang cũng chỉ nhanh hơn 1,08 lần. Tỷ lệ này phải lấy từ cái tổng mà bạn muốn cải thiện: thời gian thực nếu bạn muốn trả lời nhanh hơn, thời gian CPU nếu bạn muốn ít máy chủ hơn. Cùng công thức đó giới hạn việc thêm core: nếu 5 % công việc không chạy song song được, 16 core cho hệ số 9, và bao nhiêu core cũng không vượt quá 20.',
    },
    { type: 'heading', text: 'Bộ gom rác tốn những gì' },
    {
      type: 'p',
      text: 'Cấp phát thì rẻ, dọn dẹp thì không, và chi phí hiện ra ở một chỗ khác trong profile: với Go là `runtime.gcBgMarkWorker`, cách xa đoạn mã đã gây ra nó. Một bộ gom rác kiểu tracing đi qua mọi thứ còn **sống**, nên một chu kỳ tốn chi phí xấp xỉ tỷ lệ với live heap, không phải với lượng rác. Nó chạy thường xuyên tới đâu thì tuỳ bạn cấp phát nhanh tới đâu và heap được phép tăng tới đâu. Trong Go, `GOGC=100` cho heap tăng thêm 100 % lượng dữ liệu còn sống (cộng với stack và biến toàn cục) trước chu kỳ kế tiếp.',
    },
    {
      type: 'code',
      title: 'Nó chạy bao lâu một lần? (Go, live heap 100 MB, cấp phát 500 MB mỗi giây)',
      code: `GOGC=50     chu kỳ kế tiếp ở 150 MB    10   chu kỳ/s
GOGC=100    chu kỳ kế tiếp ở 200 MB     5   chu kỳ/s
GOGC=200    chu kỳ kế tiếp ở 300 MB     2.5 chu kỳ/s

# ít rác hơn thì mức nào cũng có lợi: 100 MB/s và GOGC=100 -> 1 chu kỳ/s

$ GODEBUG=gctrace=1 ./orders-api          # mỗi chu kỳ một dòng
$ go tool pprof -sample_index=alloc_space 'http://localhost:6060/debug/pprof/allocs'`,
    },
    {
      type: 'p',
      text: 'Vậy có hai đòn bẩy. Cấp phát ít hơn: stream thay vì dựng cả phần thân trong bộ nhớ, đặt trước capacity cho slice, dùng lại buffer. Hoặc cho bộ gom rác nhiều chỗ hơn, và trả giá bằng bộ nhớ. Nếu tăng `GOGC` trong container, hãy đặt `GOMEMLIMIT` (từ Go 1.19) thấp hơn giới hạn của container một chút. Đó là giới hạn mềm: bộ gom rác làm việc tích cực hơn khi heap tới gần nó, thay vì để kernel kill tiến trình. Nếu riêng dữ liệu còn sống đã sát giới hạn thì nó không giúp được, vì khi đó bộ gom rác phải chạy liên tục. Go chặn nó ở khoảng một nửa thời gian CPU, và sau đó bộ nhớ vẫn vượt qua giới hạn.',
    },
    { type: 'heading', text: 'Rò rỉ: hãy so sánh, đừng chỉ nhìn' },
    {
      type: 'p',
      text: 'Trong ngôn ngữ có bộ gom rác, **rò rỉ** là phần bộ nhớ vẫn còn với tới được mà không bao giờ cần nữa: một map không có hạn dùng, một listener không bao giờ được gỡ, một goroutine chờ mãi và giữ theo cả request của nó. Một heap snapshot cho thấy cái gì **lớn**, thường là một cache vốn được thiết kế để lớn. Hãy lấy vài snapshot, cách nhau một khoảng thời gian và dưới tải tương tự, rồi tìm thứ **tăng lên trong mọi khoảng**.',
    },
    {
      type: 'code',
      title: 'Ba snapshot, hai phép trừ (Go)',
      code: `$ curl -s -o 10h.pb.gz 'http://orders-api-0:6060/debug/pprof/heap?gc=1'   # gom rác trước rồi mới đo
$ curl -s -o 11h.pb.gz 'http://orders-api-0:6060/debug/pprof/heap?gc=1'
$ curl -s -o 12h.pb.gz 'http://orders-api-0:6060/debug/pprof/heap?gc=1'

$ go tool pprof -top -diff_base=11h.pb.gz 12h.pb.gz
Type: inuse_space
      flat  flat%   sum%        cum   cum%
      37MB 12.13% 12.13%       37MB 12.13%  visits.(*Tracker).Record    # giờ trước đó cũng +37 MB
     -26MB  8.52%  3.61%      -26MB  8.52%  bytes.growSlice             # chỉ bận vào lúc 11:00`,
    },
    {
      type: 'p',
      text: 'Heap profile của Go nêu tên đoạn mã đã **cấp phát** bộ nhớ, không phải đoạn đang giữ nó. Heap dump của JVM và của Node còn cho thấy chuỗi tham chiếu từ gốc tới object, gọi là **retaining path**, và đó là nơi tìm ra cái map bị bỏ quên. Nếu heap ổn định mà tiến trình vẫn phình ra, hãy tìm bên ngoài heap: goroutine (`/debug/pprof/goroutine`), thư viện native, file được map vào bộ nhớ. Và nhớ rằng một bản dump chứa dữ liệu khách hàng và có thể làm tiến trình đứng lại trong lúc ghi.',
    },
    { type: 'heading', text: 'Chờ lẫn nhau' },
    {
      type: 'p',
      text: 'Lock là một hàng đợi có đúng một worker, nên đường cong mức sử dụng ở bài đầu tiên cũng đúng với nó. 2.000 request mỗi giây, mỗi request giữ lock 0,4 ms, khiến lock bận 80 % thời gian, bất kể có bao nhiêu core. Dấu hiệu: thông lượng ngừng tăng, CPU rảnh, nhiều thread chờ ở cùng một chỗ. Mutex profile của Go bị tắt cho tới khi bạn gọi `runtime.SetMutexProfileFraction`. Nó ghi thời gian chờ vào stack đã **nhả** lock, và điều đó hữu ích, vì bên giữ lock mới là bên cần sửa.',
    },
    {
      type: 'list',
      items: [
        'Giữ lock ngắn hơn: tính trước, rồi khoá, thay đổi, mở khoá. **Đừng bao giờ làm I/O khi đang giữ lock.** Một câu trả lời chậm từ dịch vụ ở xa sẽ chặn tất cả.',
        'Mỗi lock giữ ít thứ hơn: một lock cho mỗi shard của map thay vì một lock cho tất cả.',
        'Đừng dùng chung: mỗi core một bộ đếm rồi cộng lại khi đọc, hoặc một snapshot bất biến được thay qua một atomic pointer.',
        'Read-write lock chỉ có ích khi có nhiều bên đọc và mỗi lượt đọc kéo dài. Một bên ghi vẫn chặn tất cả, và với lượt đọc rất ngắn, phần sổ sách của nó có thể tốn hơn phần tiết kiệm được.',
      ],
    },
    { type: 'heading', text: 'Những benchmark nói dối' },
    {
      type: 'table',
      head: ['Nói dối thế nào', 'Vì sao', 'Nên làm gì'],
      rows: [
        ['0,3 ns mỗi thao tác', 'Trình biên dịch đã bỏ đi một kết quả không ai dùng', '`for b.Loop()` từ Go 1.24, `Blackhole` trong JMH'],
        ['Rất nhanh ở lần chạy thứ ba', 'Mọi thứ đã nằm trong cache, branch predictor đã thuộc đầu vào', 'Đầu vào đa dạng, thực tế, với kích thước thực tế'],
        ['Chậm lúc đầu', 'JIT compiler chưa làm xong', 'Chạy khởi động, hoặc dùng JMH vì nó lo sẵn việc này'],
        ['Nhanh hơn 4 %', 'Một tiến trình khác, CPU đang nóng, một máy khác', 'Ít nhất mười lần chạy cho mỗi phiên bản, so bằng thống kê'],
        ['Nhanh gấp bốn mà không ai nhận ra', 'Phần đó chỉ là 7 % của request', 'Đo cả endpoint'],
      ],
    },
    {
      type: 'code',
      title: 'Mỗi bên mười lần chạy, và một kết luận kèm p-value',
      code: `$ go test -bench=Encode -benchmem -count=10 > old.txt     # rồi sửa mã
$ go test -bench=Encode -benchmem -count=10 > new.txt
$ benchstat old.txt new.txt
         │   old.txt   │              new.txt               │
         │   sec/op    │   sec/op     vs base               │
Encode-8   7.412m ± 2%   1.863m ± 1%  -74.87% (p=0.000 n=10)`,
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Thứ tự giúp tiết kiệm thời gian',
      text: 'Tiến trình đang bận hay rảnh? Nếu rảnh, hãy lần theo một request chậm qua những chỗ nó chờ: trace, goroutine dump, block profile và mutex profile. Nếu bận, hãy lấy CPU profile, và xem bao nhiêu phần trong đó là của bộ gom rác. Thay đổi một thứ, rồi đo con số mà người dùng nhìn thấy. Nếu profile thay đổi mà con số đó thì không, bạn đã sửa một thứ khác.',
    },
  ],
  check: [
    {
      question: 'Flame graph của một CPU profile có một frame rộng ở bên trái và một frame hẹp ở bên phải. Bạn biết được điều gì?',
      options: ['Frame bên trái chạy trước', 'Frame bên trái có mặt trong nhiều mẫu hơn, tức là nó dùng nhiều thời gian CPU hơn', 'Frame bên trái làm request chậm', 'Frame bên phải được gọi ít lần hơn'],
      answer: 1,
      explanation: 'Bề rộng là tỷ lệ số mẫu. Vị trí không nói gì về thời gian, và profile không đếm số lần gọi. Frame đó có quan trọng với độ trễ hay không còn tuỳ bao nhiêu phần của request thật sự là tính toán.',
    },
    {
      question: 'Request mất 400 ms. Một CPU profile 30 giây báo `Total samples = 0.9s (3%)`. Bước tiếp theo là gì?',
      options: ['Tối ưu frame rộng nhất', 'Lấy profile năm phút để có nhiều mẫu hơn', 'Thêm core', 'Xem việc chờ: trace của một request chậm, goroutine dump, block profile và mutex profile'],
      answer: 3,
      explanation: 'Tiến trình hầu như không tính toán. Nhiều mẫu hơn chỉ mô tả 3 % đó chính xác hơn, còn core thêm vào cũng sẽ ngồi rảnh.',
    },
    {
      question: 'Live heap 200 MB, `GOGC=100`, cấp phát 800 MB mỗi giây. Thay đổi nào giảm một nửa số lần gom rác mà không tốn thêm bộ nhớ?',
      options: ['Cấp phát 400 MB mỗi giây thay vì 800', 'Đặt `GOGC=200`', 'Đặt `GOGC=50`', 'Thêm một pod thứ hai với cùng lưu lượng'],
      answer: 0,
      explanation: 'Một chu kỳ bắt đầu sau khoảng 200 MB cấp phát mới, nên hiện là bốn lần mỗi giây, và hai lần nếu chỉ cấp phát một nửa. `GOGC=200` cũng giảm một nửa, nhưng heap khi đó tăng tới 600 MB thay vì 400.',
    },
    {
      question: 'Ba heap snapshot, cách nhau một giờ: cache 500, 500, 500 MB; buffer 20, 90, 30 MB; session 10, 40, 70 MB. Chỗ rò rỉ ở đâu?',
      options: ['Ở cache, vì nó lớn nhất', 'Ở buffer, vì nó tăng nhanh nhất', 'Ở session, vì nó tăng trong mọi khoảng', 'Không có, vì tổng cộng chưa tới 1 GB'],
      answer: 2,
      explanation: 'Rò rỉ tăng đều đặn. Cache thì lớn nhưng ổn định, còn buffer chỉ tình cờ được dùng vào lúc lấy snapshot thứ hai.',
    },
  ],
};
