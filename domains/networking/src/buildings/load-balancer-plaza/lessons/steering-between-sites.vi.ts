import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Bộ cân bằng tải đứng trước các bộ cân bằng tải' },
    {
      type: 'p',
      text: 'Bài học đầu tiên trong toà nhà này chọn một máy chủ bên trong một site. Khi có site ở Singapore, Frankfurt và Virginia, trước đó còn một quyết định nữa: người dùng này sẽ tới **site nào**? Không máy nào có thể đứng trước cả ba rồi chuyển tiếp, vì chính máy đó sẽ là đường vòng cho mọi người và là điểm hỏng duy nhất. Quyết định phải do một thứ mà client đằng nào cũng dùng đưa ra. Có hai ứng viên: **DNS**, thứ có thể trả cho mỗi người dùng một địa chỉ khác nhau, và **định tuyến**, thứ có thể dẫn những người dùng cùng một địa chỉ tới những nơi khác nhau.',
    },
    {
      type: 'table',
      head: ['', 'Điều hướng bằng DNS', 'Anycast'],
      rows: [
        ['Ai quyết định', 'Máy chủ DNS có thẩm quyền của bạn, theo từng truy vấn', 'Router của các nhà mạng, theo từng gói tin'],
        ['Địa chỉ', 'Mỗi site một địa chỉ', 'Một địa chỉ cho mọi site'],
        ['Nó biết gì', 'Địa chỉ của resolver, đôi khi mạng của client, sức khoẻ và tải của các site', 'Thuộc tính BGP. Không biết độ trễ, tải hay sức khoẻ'],
        ['Thời gian chuyển người dùng', 'Phát hiện cộng TTL, cộng những client bỏ qua TTL', 'Phát hiện cộng thời gian BGP hội tụ, thường từ vài giây tới vài phút'],
        ['Kết nối đang mở', 'Ở nguyên chỗ cũ', 'Bị reset khi route thay đổi'],
        ['Độ tinh của điều khiển', 'Theo phần trăm, quốc gia, từng mạng', 'Thô: quảng bá, rút, prepend, community'],
        ['Bạn cần có', 'Nhà cung cấp DNS có các chính sách này', 'Prefix của riêng mình (ít nhất /24 với IPv4 hoặc /48 với IPv6), BGP ở mọi site'],
      ],
    },
    { type: 'heading', text: 'Anycast: cùng một địa chỉ ở nhiều nơi' },
    {
      type: 'p',
      text: 'Anycast không cần giao thức riêng nào. Mọi site quảng bá cùng một prefix bằng BGP, và mỗi router trên Internet chọn route tốt nhất mà nó thấy, đúng như bài OSPF và BGP ở Núi Định tuyến mô tả: local preference trước, rồi độ dài AS path, rồi các tiêu chí phân định phía sau. Tập hợp các mạng đổ về một site gọi là **catchment** (vùng hứng) của site đó. Bạn không vẽ ra catchment, bạn phát hiện ra nó, và nó không đi theo bản đồ. Một nhà mạng ở São Paulo có AS path ngắn tới Frankfurt sẽ gửi người dùng băng qua Đại Tây Dương dù Virginia gần hơn. BGP đếm số mạng, không đếm mili giây.',
    },
    {
      type: 'p',
      text: 'Các root name server, resolver công cộng và CDN lớn đều hoạt động như vậy. Với DNS trên UDP thì đây là cặp đôi hoàn hảo: một gói đi, một gói về, và không phải nhớ gì ở giữa. Bạn có thể chỉnh catchment đôi chút bằng prepend, bằng community, hoặc bằng cách mua transit của cùng một nhà mạng lớn ở mọi site, để việc chọn diễn ra trong một mạng vốn ưu tiên lối ra gần nhất. Sau đó hãy đo từ người dùng thật. Catchment có thể đổi vào bất cứ ngày nào, vì một hợp đồng giữa hai công ty mà bạn chưa từng nghe tên.',
    },
    { type: 'heading', text: 'Đổi route gây ra điều gì cho TCP' },
    {
      type: 'sequence',
      title: 'Một lần tải lên gặp lúc đổi route',
      actors: ['Client', 'Các router', 'Singapore', 'Frankfurt'],
      messages: [
        { from: 0, to: 1, label: 'SYN tới 203.0.113.10' },
        { from: 1, to: 2, label: 'SYN', note: 'trạng thái kết nối được tạo ở đây' },
        { from: 0, to: 1, label: 'data, seq 48,213,001', note: 'route tốt nhất giờ là Frankfurt' },
        { from: 1, to: 3, label: 'data, seq 48,213,001', note: 'không có kết nối nào như vậy' },
        { from: 3, to: 0, label: 'RST' },
      ],
    },
    {
      type: 'p',
      text: 'Một kết nối TCP là trạng thái nằm trong bộ nhớ của một máy chủ, còn router chọn đường theo từng gói và không biết gì về kết nối. Khi route tốt nhất dời đi, segment tiếp theo tới một site chưa từng thấy lần bắt tay, và site đó trả lời bằng `RST`. Với một trang web, điều này hầu như không đáng kể: request ngắn, route ít khi đổi, và trình duyệt tự thử lại. Với một lần tải lên 40 phút, một WebSocket hay một kết nối cơ sở dữ liệu thì có. Các cách sắp xếp thường gặp: chỉ dùng anycast cho DNS và request ngắn; dùng anycast làm cửa trước rồi giao các lần truyền dài cho địa chỉ của **một site**; và viết ứng dụng có khả năng truyền tiếp. QUIC có connection ID, nhưng nó chỉ giúp được khi site mới nhận ra ID đó và chuyển gói về site cũ.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Cùng vấn đề đó bên trong một site',
      text: 'Sau một địa chỉ anycast thường có nhiều load balancer, và router rải các luồng lên chúng bằng **ECMP** (equal-cost multipath), một phép băm trên địa chỉ và cổng. Khi thêm hoặc bớt một load balancer, phép băm thường sẽ dời nhiều luồng sang một máy không biết chúng. Vì vậy các load balancer kiểu này chọn máy chủ bằng consistent hash, như trong Phòng lab tầng cache: gói tin tới máy nào thì máy đó cũng tính ra cùng một máy chủ.',
    },
    { type: 'heading', text: 'Điều hướng bằng DNS: máy chủ thấy resolver, không thấy người dùng' },
    {
      type: 'p',
      text: '**GeoDNS** ánh xạ địa chỉ nguồn của truy vấn sang một quốc gia hoặc khu vực, rồi trả lời bằng site bạn đã khai cho nơi đó. DNS **theo độ trễ** thì dùng thời gian đi về đo được giữa các mạng và các site, nhờ vậy xử lý được nhiều trường hợp mà nơi gần nhất trên bản đồ không phải nơi nhanh nhất. Cả hai có chung một điểm yếu: truy vấn tới từ **recursive resolver**. Thường thì nó đứng gần người dùng, nên phỏng đoán là đúng. Với một resolver tập trung của công ty, hoặc một resolver công cộng trả lời từ châu lục khác, phỏng đoán sai cho toàn bộ người dùng của nó cùng lúc.',
    },
    {
      type: 'p',
      text: '**EDNS Client Subnet** (ECS, RFC 7871) là cách chữa. Resolver thêm vào truy vấn một địa chỉ client đã rút ngắn; RFC gợi ý tối đa 24 bit với IPv4 và 56 bit với IPv6. Máy chủ có thẩm quyền trả lời cho mạng đó và dùng **scope** để cho biết câu trả lời được dùng lại trong phạm vi nào. Khi đó resolver phải cache một câu trả lời cho mỗi mạng, nên tỷ lệ hit của nó giảm và máy chủ của bạn nhận nhiều truy vấn hơn. Nó cũng để lộ một phần địa chỉ người dùng cho mọi máy chủ có thẩm quyền dùng tính năng này. Vì thế không phải ai cũng gửi: Google Public DNS có gửi, cho những máy chủ hỗ trợ, còn 1.1.1.1 của Cloudflare thì không. Những người dùng đó được điều hướng theo vị trí node của resolver, dù bạn cấu hình gì đi nữa.',
    },
    {
      type: 'code',
      title: 'Thử chính sách mà không cần đi đâu: hỏi như thể đang ở mạng khác',
      code: [
        '$ dig +noall +answer +comments +subnet=198.51.100.0/24 shop.example A @ns1.shop.example',
        ';; OPT PSEUDOSECTION:',
        '; EDNS: version: 0, flags:; udp: 1232',
        '; CLIENT-SUBNET: 198.51.100.0/24/24        <- số cuối cùng là scope',
        ';; ANSWER SECTION:',
        'shop.example.   60   IN   A   192.0.2.10    <- Singapore',
        '',
        '$ dig +noall +answer +comments +subnet=203.0.113.0/24 shop.example A @ns1.shop.example',
        '; CLIENT-SUBNET: 203.0.113.0/24/24',
        'shop.example.   60   IN   A   192.0.2.20    <- Frankfurt',
      ].join('\n'),
    },
    { type: 'heading', text: 'Failover bằng DNS: hãy cộng các khoảng thời gian' },
    {
      type: 'p',
      text: 'Health check thăm dò từng site từ bên ngoài, và site nào hỏng thì bị bỏ khỏi câu trả lời. Thời gian gián đoạn là một tổng: **khoảng cách × số lần thất bại liên tiếp**, cộng với **TTL**. Với 10 s, 3 lần và TTL 60 s, phần lớn người dùng trở lại sau tối đa 90 s. Với TTL 3.600 s quen thuộc thì mất một giờ, dù phát hiện nhanh tới đâu. Cũng đừng đi tới cực kia. TTL 5 s nhân số truy vấn bạn phải trả tiền lên nhiều lần, bắt người dùng chờ tra cứu hết lần này tới lần khác, và biến một sự cố ngắn của nhà cung cấp DNS thành sự cố của bạn. 30 tới 120 s hợp với phần lớn các site. Hãy nhớ rằng TTL mới chỉ có tác dụng sau khi TTL **cũ** đã hết, nên hãy hạ nó từ một ngày trước khi di chuyển.',
    },
    {
      type: 'table',
      head: ['Ai không theo TTL của bạn', 'Chuyện gì xảy ra', 'Cách xử lý'],
      rows: [
        ['Resolver đặt TTL tối thiểu (`cache-min-ttl` trong Unbound)', 'TTL ngắn bị nâng lên, thường là vài phút', 'Phía bạn không làm được gì; hãy tính trước phần đuôi này'],
        ['Resolver dùng câu trả lời đã cũ (serve stale, RFC 8767)', 'Nếu máy chủ có thẩm quyền của bạn không trả lời, bản ghi hết hạn vẫn được dùng thêm một thời gian', 'Đừng để DNS phụ thuộc vào chính site có thể hỏng'],
        ['Kết nối đang mở và connection pool', 'Khi kết nối còn sống thì không có lần tra cứu nào', 'Đặt tuổi tối đa cho kết nối, timeout phía client'],
        ['Dịch vụ chỉ phân giải lúc khởi động; JVM với `networkaddress.cache.ttl=-1`', 'Địa chỉ cũ ở lại tới lần khởi động lại', 'Sửa client. Ngoài ra chỉ còn cách chờ site đã chết sống lại'],
        ['Địa chỉ nằm trong file cấu hình và luật tường lửa', 'DNS không bao giờ được hỏi', 'Đưa cho đối tác tên miền thay vì địa chỉ, và báo cho họ khi có thay đổi'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Health check có thể chính là thứ gây ra sự cố',
      text: 'Nếu chỉ cần một lần thất bại, vài gói tin bị mất cũng đủ loại một site khoẻ mạnh, người dùng của nó dồn sang các site khác, rồi các site này chậm đi và cũng trượt kiểm tra. Hãy đòi hỏi nhiều lần thất bại liên tiếp, thăm dò từ nhiều nơi, và quyết định trước sẽ làm gì khi **mọi** site đều trông như đã chết: trả lời bằng tất cả các site (**fail open**) gần như luôn tốt hơn là không trả lời site nào, vì lỗi nhiều khả năng nằm ở hệ thống giám sát. Hãy kiểm tra một trang đi đúng đường của request thật, nhưng bỏ ra ngoài những phụ thuộc mà mọi site dùng chung.',
    },
    { type: 'heading', text: 'Failover bằng anycast: rút route khi dịch vụ chết' },
    {
      type: 'p',
      text: 'Anycast failover khi một route biến mất. Nếu cả site mất điện, các phiên BGP của nó kết thúc và route đi theo. Sự cố hay gặp hơn thì nhỏ hơn: máy vẫn chạy, tiến trình định tuyến vẫn chạy, còn ứng dụng phía sau thì hỏng. Khi đó site vẫn hút catchment của mình tới và trả lời bằng lỗi. Vì vậy việc quảng bá phải phụ thuộc vào **dịch vụ**: một health check tại chỗ gửi request thật, và rút prefix sau vài lần thất bại. Chỉ quảng bá lại sau một khoảng ổn định. Route cứ bật tắt liên tục sẽ reset kết nối mỗi lần, và một số mạng phạt prefix chập chờn bằng cách phớt lờ nó một thời gian (route flap dampening).',
    },
    { type: 'heading', text: 'Chủ động làm trống một site' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Kiểm tra chỗ trống.** Các site khác có gánh nổi giờ cao điểm hôm nay không, kể cả khi hỏng thêm một site? Nếu không, hãy chờ hoặc thêm năng lực trước.',
        '**Đưa người dùng mới đi nơi khác.** Bỏ site khỏi câu trả lời DNS, hoặc hạ trọng số theo từng bước: 50%, 10%, 0. Bước đầu tiên cho thấy các site khác có chịu được không.',
        '**Vẫn tiếp tục phục vụ.** Trong khoảng TTL, và lâu hơn với phần đuôi, vẫn có kết nối mới tới. Hãy nhìn lượng request của site, đừng nhìn đồng hồ.',
        '**Mời các kết nối đang mở rời đi**: `Connection: close`, `GOAWAY`, một thông điệp yêu cầu kết nối lại trên WebSocket. Client kết nối lại sẽ tra tên lần nữa.',
        '**Tắt khi phần còn lại ở mức chấp nhận được.** Nó không bao giờ về 0. Hãy xem ai còn ở lại rồi quyết định.',
        '**Trở lại từ từ.** Cache đang nguội. Hãy tăng trọng số cũng theo từng bước.',
      ],
    },
    {
      type: 'p',
      text: 'Với anycast thuần, bước 2 và 3 rơi vào cùng một lúc. Khi bạn rút route, kết nối mới và kết nối đang mở đều dời đi cùng thời điểm, và những kết nối đang mở bị đứt. Một thiết kế êm hơn là kết hợp cả hai công cụ: DNS phát ra một địa chỉ **cho mỗi site**, và mọi site quảng bá tất cả các prefix này, prefix của chính mình với route tốt nhất, các prefix còn lại với đường đã prepend để dự phòng. Prepend chỉ là lời gợi ý, nên hãy kiểm tra xem mỗi site có thật sự nhận được prefix của mình không. Khi đó DNS làm trống site một cách nhẹ nhàng, còn định tuyến vẫn đỡ được trường hợp một site biến mất không báo trước.',
    },
    { type: 'heading', text: 'Active-active hay active-passive, và năng lực cần có' },
    {
      type: 'p',
      text: 'Với **active-passive**, một site làm việc và một site chờ. Cách này đơn giản, nhất là về dữ liệu: chỉ có một nơi để ghi. Nhưng ai ở xa cũng bị chậm, và site chờ là một lời hứa không ai kiểm chứng. Chứng chỉ của nó hết hạn, schema cơ sở dữ liệu tụt lại phía sau, quota chưa bao giờ được nâng. Nếu bạn vận hành kiểu này, hãy gửi cho nó một phần nhỏ lưu lượng thật và chủ động chuyển sang nó vài lần mỗi năm. Với **active-active**, mọi site đều làm việc mọi lúc, nên bạn biết chắc chúng chạy được, và người dùng có site ở gần. Cái giá là dữ liệu được ghi ở nhiều nơi; phần đó có trong các bài về replication trên đảo Backend và đảo Dữ liệu.',
    },
    {
      type: 'code',
      title: 'Ngày thường một site được phép dùng tới đâu? (tải chia đều, trần 85% sau khi có sự cố)',
      code: [
        'N site, một site hỏng: mỗi site còn lại nhận N / (N - 1) lần tải của mình',
        'mức dùng cao nhất ngày thường = 85% x (N - 1) / N',
        '',
        'N = 2   ->  42%     bạn trả tiền cho hơn gấp đôi phần mình dùng',
        'N = 3   ->  57%',
        'N = 4   ->  64%',
        '',
        '# Lưu lượng thật không chia đều. Toàn bộ người dùng của site bị mất đi tới site TỐT THỨ NHÌ,',
        '# chứ không phải mỗi nơi một phần ba. Hãy tính cho từng site, như trong phòng lab.',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Toà nhà này đã đơn giản hoá những gì',
      text: 'Năm khu vực đại diện cho hàng nghìn mạng, và thời gian đi về là những số tròn hợp lý, không phải số đo. BGP được rút xuống còn ba bước trong danh sách của nó. Phòng lab tính trường hợp xấu nhất cho một client; trung bình thì TTL đã trôi qua một nửa khi site hỏng. Các sản phẩm có sẵn cho việc này (Route 53, Global Accelerator, CloudFront) là chủ đề của Load Balancer Spire trên đảo Cloud.',
    },
  ],
  check: [
    {
      question: 'Một site sau địa chỉ anycast mất toàn bộ máy chủ ứng dụng. Load balancer và tiến trình định tuyến của nó vẫn chạy. Người dùng trong catchment của site này thấy gì?',
      options: [
        'Không thấy gì: anycast tự chuyển họ sang site tiếp theo',
        'Lỗi từ chính site đó, vì route của nó vẫn được quảng bá và vẫn là route tốt nhất',
        'Lỗi cho tới khi TTL của bản ghi DNS hết hạn',
        'Timeout, vì router ngừng chuyển gói tới một site không còn máy chủ',
      ],
      answer: 1,
      explanation: 'Định tuyến phản ứng với route, mà route thì vẫn còn. Việc quảng bá phải phụ thuộc vào một kiểm tra chính dịch vụ. DNS không liên quan: mọi site có cùng một địa chỉ.',
    },
    {
      question: 'DNS theo độ trễ của bạn luôn gửi người dùng của một công ty ở Sydney tới Virginia. Công ty này dùng một resolver tập trung đặt ở New York. Lý do là gì?',
      options: ['BGP ưu tiên AS path ngắn hơn tới Virginia', 'TTL quá dài đối với Úc', 'Công ty chặn địa chỉ của site Singapore', 'Máy chủ có thẩm quyền thấy địa chỉ của resolver và tối ưu cho New York'],
      answer: 3,
      explanation: 'Điều hướng bằng DNS chỉ biết người dùng qua resolver. ECS sẽ giúp được nếu resolver đó có gửi. Nếu không, công ty cần một resolver ngay trong khu vực.',
    },
    {
      question: 'Health check chạy mỗi 30 s và cần 3 lần thất bại. TTL là 3.600 s, và một lần failover mất khoảng một giờ. Điều gì rút ngắn nó nhiều nhất?',
      options: ['TTL 60 s, đặt từ sớm trước lần sự cố tới', 'Kiểm tra mỗi 10 s', 'Một lần thất bại thay vì ba', 'Thêm một site thứ ba'],
      answer: 0,
      explanation: 'Trong một giờ đó, phát hiện chỉ mất 90 s, phần còn lại là TTL. Hạ TTL ngay giữa sự cố không giúp được những ai đã cache bản ghi cũ. Giới hạn một lần thất bại chủ yếu chỉ tạo ra báo động giả.',
    },
    {
      question: 'Hai site chia đều tải, ngày thường mỗi site chạy ở mức 60%. Chuyện gì xảy ra khi một site hỏng?',
      options: ['Site kia lên 80%, vẫn ổn', 'Không có gì, vì active-active không có failover', 'Site kia sẽ cần tới 120% năng lực của mình, nên nó cũng gục', 'DNS chia tải cho tới khi cả hai trở lại mức 60%'],
      answer: 2,
      explanation: 'Với hai site, site còn lại nhận tất cả: gấp đôi tải của nó. Để ở dưới 85% sau sự cố, ngày thường mỗi site chỉ được dùng tối đa khoảng 42%.',
    },
  ],
};
