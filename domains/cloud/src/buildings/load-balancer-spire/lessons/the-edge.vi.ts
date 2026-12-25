import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Thứ đứng trước load balancer' },
    {
      type: 'p',
      text: 'Load balancer sống trong một Region. Trước khi một yêu cầu tới đó, hai dịch vụ toàn cầu đã quyết định thay cho nó. **Route 53** trả lời cái tên: khách này nên dùng địa chỉ nào? **CloudFront** nhận yêu cầu tại một **điểm biên** (edge location) gần khách, trả lời từ cache nếu có thể, còn không thì hỏi **origin** của bạn, ví dụ một load balancer hay một S3 bucket. Bài này nói về những quyết định đó, và về chuyện gì hỏng khi cache trả lời nhầm người hoặc khi failover chờ một tín hiệu không bao giờ tới. Còn các header cache của HTTP nói chung là chủ đề của HTTP Exchange trên đảo Networking.',
    },
    {
      type: 'sequence',
      title: 'Yêu cầu đầu tiên, và yêu cầu thứ hai',
      actors: ['Trình duyệt', 'Route 53', 'Điểm biên CloudFront', 'orders-alb'],
      messages: [
        { from: 0, to: 1, label: 'shop.example?', note: 'bản ghi alias tới distribution' },
        { from: 1, to: 0, label: 'địa chỉ của một điểm biên' },
        { from: 0, to: 2, label: 'GET /assets/app.9f3c.js' },
        { from: 2, to: 3, label: 'GET /assets/app.9f3c.js', note: 'miss: hỏi origin' },
        { from: 3, to: 2, label: '200, max-age=31536000' },
        { from: 2, to: 0, label: '200, x-cache: Miss from cloudfront' },
        { from: 0, to: 2, label: 'khách tiếp theo hỏi', note: 'cùng key' },
        { from: 2, to: 0, label: '200, x-cache: Hit from cloudfront', note: 'origin không hề biết' },
      ],
    },
    { type: 'heading', text: 'Behavior và hai loại policy' },
    {
      type: 'p',
      text: 'Một **distribution** có một hoặc nhiều origin và một danh sách **behavior**: các mẫu đường dẫn như `/assets/*` hay `/account/*`, được kiểm tra theo thứ tự, cuối cùng là một behavior mặc định. Mỗi behavior mang một **cache policy** và có thể thêm một **origin request policy**. Chúng trả lời hai câu hỏi khác nhau. Cache policy cho biết trong **cache key** có gì và một bản được giữ bao lâu. Origin request policy cho biết còn gì khác được chuyển tới origin. Thứ gì ở trong key thì cũng được chuyển đi; thứ gì chỉ được chuyển đi thì **không** ở trong key.',
    },
    {
      type: 'table',
      head: ['Managed cache policy', 'TTL tối thiểu / mặc định / tối đa', 'Trong key, ngoài đường dẫn', 'Dùng cho'],
      rows: [
        ['CachingOptimized', '1 giây / 24 giờ / 365 ngày', 'không gì ngoài định dạng nén', 'File giống nhau với mọi người'],
        ['UseOriginCacheControlHeaders', '0 / 0 / 365 ngày', 'các header host, origin và method, mọi cookie', 'Ứng dụng gửi đúng header Cache-Control'],
        ['CachingDisabled', '0 / 0 / 0', 'không gì cả', 'API, giỏ hàng, tài khoản'],
      ],
    },
    {
      type: 'p',
      text: 'Key quyết định **ai dùng chung một bản**. Cho quá nhiều vào key, mọi cookie hay một tham số theo dõi, thì mỗi khách có một bản riêng: tỷ lệ hit rơi về không. Cho quá ít thì khách dùng chung thứ không được phép dùng chung. Nếu câu trả lời phụ thuộc vào query string, header ngôn ngữ hay phiên đăng nhập, thì hoặc giá trị đó phải nằm trong key, hoặc câu trả lời đó không được nằm trong cache.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Minimum TTL mạnh hơn no-store',
      text: 'CloudFront lấy thời hạn từ `Cache-Control` của origin rồi ép nó vào giữa TTL tối thiểu và tối đa của policy. Nếu mức tối thiểu lớn hơn 0, một trang ghi `private, no-store` vẫn bị cache, trong đúng khoảng tối thiểu đó. Ghép điều đó với một cookie phiên được chuyển đi nhưng không nằm trong key, và khách này nhận trang của khách khác. Ngay cả CachingOptimized cũng có mức tối thiểu một giây. Với mọi thứ mang tính cá nhân, hãy dùng CachingDisabled, và thử mọi policy bằng hai phiên liên tiếp nhau.',
    },
    { type: 'heading', text: 'Nội dung mới dưới tên cũ' },
    {
      type: 'p',
      text: 'Bạn triển khai, và khách vẫn giữ `app.js` cũ cho tới khi bản cache hết hạn, mặc định là tới 24 giờ. Một lệnh **invalidation** xoá các bản ở biên: `aws cloudfront create-invalidation --distribution-id E2QWRUHAPOMQZL --paths "/assets/*"`. 1.000 đường dẫn đầu tiên mỗi tháng miễn phí, và một đường dẫn có ký tự đại diện tính là một. Nhưng invalidation không với tới các trình duyệt đã có file. **Tên có phiên bản** giải quyết cả hai. Bước build ghi hash của nội dung vào tên, file được phép cache cả năm, và chỉ trang nhỏ nhắc tới các tên đó mới cần luôn mới.',
    },
    {
      type: 'code',
      title: 'Hai loại file, hai thời hạn',
      code: [
        '$ aws s3 sync dist/assets s3://books-web/assets --cache-control "public, max-age=31536000, immutable"',
        '$ aws s3 cp dist/index.html s3://books-web/index.html --cache-control "public, max-age=0, s-maxage=60"',
        '',
        '$ curl -sI https://shop.example/ | grep -Ei "^(HTTP|cache-control|x-cache|age)"',
        'HTTP/2 200',
        'cache-control: public, max-age=0, s-maxage=60',
        'x-cache: Hit from cloudfront',
        'age: 41',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Hãy tải asset lên **trước** trang trỏ tới chúng, và giữ các file cũ thêm một thời gian, vì khách đang mở trang của hôm qua vẫn hỏi file của hôm qua. `s-maxage` nói với các cache dùng chung như CloudFront, `max-age` nói với tất cả. Với `s-maxage=60`, một trang chủ đông khách chỉ tốn của origin một yêu cầu mỗi phút cho mỗi cache, và một bản phát hành hiện ra sau một phút.',
    },
    { type: 'heading', text: 'Khi origin lỗi' },
    {
      type: 'table',
      head: ['Origin trả về', 'và ở biên có', 'Khách nhận được'],
      rows: [
        ['5xx', 'một bản đã hết hạn', 'bản đã hết hạn đó'],
        ['5xx', 'không có gì', 'lỗi, và lỗi bị cache'],
        ['404', 'một bản đã hết hạn', 'lỗi 404, và lỗi bị cache'],
      ],
    },
    {
      type: 'p',
      text: 'Lỗi được cache trong khoảng **error caching minimum TTL**, mặc định 10 giây, hoặc lâu hơn nếu chính lỗi đó mang `max-age`. Điều này bảo vệ một origin vốn đã gặp khó. Đặt nó thành năm phút thì một lỗi hai giây kéo dài năm phút; chuyện tương tự xảy ra với một file được hỏi ngay trước khi bạn tải nó lên, vì lỗi 404 của nó cũng bị cache. `stale-if-error` trong `Cache-Control` cho bạn nói một bản hết hạn được dùng thêm bao lâu. **Origin group** đi xa hơn: CloudFront lặp lại ngay một yêu cầu `GET`, `HEAD` hay `OPTIONS` bị lỗi ở origin thứ hai, không phải chờ DNS.',
    },
    { type: 'heading', text: 'Đóng các cửa hông' },
    {
      type: 'p',
      text: 'Cache đứng trước chẳng bảo vệ được gì nếu khách có thể đi vòng qua nó. Với S3, hãy dùng **origin access control** (OAC): bucket vẫn riêng tư, CloudFront ký các yêu cầu của nó, và bucket policy chỉ cho một distribution vào. Với load balancer, **VPC origin** cho CloudFront tới một load balancer nội bộ trong private subnet, nên không còn địa chỉ công cộng nào để tìm ra. Nếu load balancer là công cộng, chỉ cho phép managed prefix list của CloudFront trong security group, và kiểm tra một header bí mật do CloudFront thêm vào, vì distribution của người khác cũng dùng chính các địa chỉ đó.',
    },
    {
      type: 'code',
      title: 'Bucket policy cho origin access control',
      code: [
        '{',
        '  "Effect": "Allow",',
        '  "Principal": { "Service": "cloudfront.amazonaws.com" },',
        '  "Action": "s3:GetObject",',
        '  "Resource": "arn:aws:s3:::books-web/*",',
        '  "Condition": { "StringEquals": { "AWS:SourceArn": "arn:aws:cloudfront::123456789012:distribution/E2QWRUHAPOMQZL" } }',
        '}',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Những file chỉ một số khách được xem, ví dụ một cuốn sách điện tử trả phí, cần một **signed URL**: ứng dụng của bạn ký địa chỉ và thời điểm hết hạn bằng một private key, còn biên kiểm tra chữ ký bằng public key mà nó biết. Với nhiều file cùng lúc, ví dụ một video gồm hàng trăm mảnh, hãy đặt **signed cookie**. Đừng nhầm chúng với presigned URL của S3, thứ đi thẳng tới bucket và bỏ qua cache.',
    },
    { type: 'heading', text: 'Route 53: hơn cả một cuốn danh bạ' },
    {
      type: 'p',
      text: '**Bản ghi alias** là sáng chế riêng của Route 53. Nó trỏ một cái tên tới một tài nguyên AWS, một distribution hay một load balancer, và Route 53 trả lời bằng các địa chỉ hiện tại. Khác với CNAME, nó được phép đứng ở đỉnh của zone, tức chính `shop.example`, và truy vấn tới alias trỏ vào tài nguyên AWS thì miễn phí. Bạn không chọn được TTL của nó; với load balancer là 60 giây. Sau đó một **routing policy** quyết định giữa nhiều bản ghi cùng tên.',
    },
    {
      type: 'table',
      head: ['Policy', 'Chọn theo', 'Cách dùng thường gặp', 'Cần để ý'],
      rows: [
        ['Weighted', 'Tỷ lệ, ví dụ 95 và 5', 'Thử hệ thống mới với một ít lưu lượng', 'Tỷ lệ tính trên câu trả lời DNS, không phải trên yêu cầu'],
        ['Latency', 'Region có độ trễ đo được thấp nhất', 'Chạy đồng thời ở nhiều Region', 'Dữ liệu phải có mặt ở từng Region'],
        ['Failover', 'Primary, hoặc secondary nếu primary unhealthy', 'Một Region dự phòng hoặc một trang tĩnh', 'Không có health check thì không bao giờ chuyển'],
        ['Geolocation', 'Quốc gia hoặc châu lục của khách', 'Quy định về ngôn ngữ hay pháp luật', 'Cần một bản ghi mặc định'],
      ],
    },
    { type: 'heading', text: 'Một health check nhìn thấy sự cố' },
    {
      type: 'p',
      text: 'Các bộ kiểm tra ở nhiều Region gọi endpoint của bạn mỗi 30 hoặc mỗi 10 giây. Sau một số lần lỗi liên tiếp, mặc định là 3, một bộ kiểm tra coi nó là hỏng, và Route 53 xem endpoint là unhealthy khi chỉ còn 18 % số bộ kiểm tra trở xuống tới được nó. Health check HTTP hài lòng với mọi mã 2xx hoặc 3xx trong vòng hai giây; nó cũng có thể tìm một chuỗi trong 5.120 byte đầu tiên. Với bản ghi alias, **Evaluate target health** thì dùng lại ý kiến của load balancer. Một bản ghi không có cái nào trong hai thứ đó **luôn được coi là healthy**. Và nếu mọi bản ghi đều unhealthy, Route 53 coi tất cả là healthy, vì nó buộc phải trả lời gì đó.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Vì sao failover không xảy ra',
      text: 'Trường hợp kinh điển: cơ sở dữ liệu không còn, đơn hàng nào cũng lỗi, còn `/ping` vẫn trả về 200. Load balancer và Route 53 đều hỏi `/ping`, nên cả hai đều hài lòng. Hãy để health check của **Region** gọi một đường dẫn làm đúng việc khách hàng cần, gồm cả một lần đọc cơ sở dữ liệu. Giữ health check của **target group** thật nông, nếu không một cơ sở dữ liệu chậm sẽ loại toàn bộ instance của bạn cùng một lúc. Hai health check đó trả lời hai câu hỏi khác nhau.',
    },
    {
      type: 'p',
      text: 'Một lần failover mất bao lâu? Thời gian phát hiện, cộng thời hạn của các câu trả lời đã phát ra. Với 3 lần kiểm tra cách nhau 10 giây và TTL 60 giây thì khoảng **90 giây**; với khoảng cách mặc định 30 giây và TTL 300 thì là **390**. Chỉ cần một lần kiểm tra lỗi thì nhanh hơn, nhưng sẽ chuyển cửa hàng của bạn sang châu lục khác chỉ vì mất một gói tin. Một số client còn bỏ qua TTL và giữ một địa chỉ suốt thời gian chúng chạy, nên đừng bao giờ trông chờ vào khách cuối cùng. Và hãy thử bản dự phòng: một Region cả năm chưa nhận lưu lượng là một niềm hy vọng, không phải một kế hoạch.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Trước khi thay đổi bất cứ thứ gì ở biên',
      text: 'Hãy hỏi bốn câu. Trong key có gì, và câu trả lời có phụ thuộc vào thứ gì khác không? Với đường dẫn này TTL nào thắng, header hay policy? Khách nhận được gì khi origin ngừng chạy? Tín hiệu nào khởi động failover, và nó có nhìn thấy sự cố gần nhất của bạn không? Rồi thử bằng `curl -sI`, hai lần, với hai phiên, và đọc `x-cache` cùng `age`.',
    },
  ],
  check: [
    {
      question: 'Ứng dụng trả lời `/account` với `Cache-Control: private, no-store`. Cache policy của behavior đó có minimum TTL là 60. CloudFront làm gì?',
      options: ['Nó giữ trang trong 60 giây.', 'Nó không lưu trang, vì origin cấm.', 'Nó chỉ lưu trang trong trình duyệt.', 'Nó từ chối triển khai một cấu hình như vậy.'],
      answer: 0,
      explanation: 'Minimum TTL là mức sàn. Khi lớn hơn 0, nó áp dụng cả với `private`, `no-store` và `no-cache`. Hãy dùng CachingDisabled cho trang cá nhân.',
    },
    {
      question: 'Một origin request policy chuyển cookie `lang` đi, và ứng dụng trả lời theo ngôn ngữ đó. Cache policy không có cookie nào trong key. Điều gì xảy ra?',
      options: ['Mỗi ngôn ngữ được cache riêng.', 'Cookie bị bỏ đi trước khi tới ứng dụng.', 'Ai cũng nhận ngôn ngữ của vị khách đã gây ra lần miss.', 'Không có gì được cache, vì yêu cầu có cookie.'],
      answer: 2,
      explanation: 'Việc chuyển tiếp làm thay đổi câu trả lời, còn key quyết định ai dùng chung nó. Giá trị nào làm thay đổi câu trả lời thì phải nằm trong key.',
    },
    {
      question: 'Cơ sở dữ liệu của Region chính hỏng. Các máy chủ web vẫn trả lời `/ping`, thứ mà cả target group lẫn Route 53 đang dùng. Điều gì xảy ra?',
      options: ['Route 53 failover sau ba lần kiểm tra.', 'Load balancer gửi yêu cầu sang Region dự phòng.', 'Evaluate target health nhận ra lỗi của ứng dụng.', 'Không có gì: với Route 53, primary vẫn healthy.'],
      answer: 3,
      explanation: 'Health check chỉ biết những gì đường dẫn của nó kiểm tra. Health check canh giữ Region nên gọi một đường dẫn cần tới cơ sở dữ liệu. Evaluate target health lặp lại góc nhìn của target group, và đó lại là `/ping`.',
    },
    {
      question: 'Cách nào khiến một bản phát hành hiện ra trong vòng một phút mà vẫn giữ gần như toàn bộ lưu lượng ở biên?',
      options: ['`no-store` trên mọi file.', 'Tên asset có hash được cache cả năm, và `s-maxage=60` trên trang.', 'Tên asset cố định với TTL mặc định, và một invalidation cho mỗi khách.', 'Trang được cache cả năm, và `no-store` trên asset.'],
      answer: 1,
      explanation: 'Trang thì nhỏ và hết hạn nhanh; nó gọi tên những file không bao giờ đổi nội dung. `no-store` ở mọi nơi cũng mới, nhưng đẩy toàn bộ lưu lượng về origin.',
    },
  ],
};
