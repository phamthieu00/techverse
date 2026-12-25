import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Yêu cầu nhanh nhất là yêu cầu không ai phải gửi' },
    {
      type: 'p',
      text: 'Một phản hồi nằm sẵn trong cache không tốn thời gian của máy chủ, và gần như không tốn thời gian mạng. HTTP có sẵn các quy tắc cho việc này, định nghĩa trong RFC 9111, và mọi trình duyệt cũng như CDN đều theo. Chúng được điều khiển bằng vài header trong phản hồi. Điều đó vừa mạnh vừa nguy hiểm: chỉ với một dòng, bạn quyết định hàng nghìn máy không thuộc quyền mình sẽ làm gì trong một giờ hay một năm tới. Hai câu hỏi dẫn lối cho toàn bộ phần sau. **Một bản lưu được dùng bao lâu mà không cần hỏi?** Đó là độ tươi (freshness). **Làm sao cache biết một bản cũ vẫn còn đúng?** Đó là xác thực lại (validation).',
    },
    { type: 'heading', text: 'Cache riêng và cache dùng chung' },
    {
      type: 'stack',
      title: 'Trên đường từ một trang tới origin',
      layers: [
        { label: 'Cache trình duyệt', detail: 'riêng: một người, một thiết bị; bạn không xoá được từ bên ngoài' },
        { label: 'CDN hoặc reverse proxy', detail: 'dùng chung: một bản cho tất cả; bạn purge được' },
        { label: 'Origin', detail: 'ứng dụng của bạn, nơi duy nhất biết sự thật' },
      ],
    },
    {
      type: 'p',
      text: 'Khác biệt nằm ở chỗ ai nhận được bản lưu. **Cache riêng** (private) phục vụ một người dùng, nên được giữ dữ liệu cá nhân. **Cache dùng chung** (shared) đưa cùng một bản cho mọi người hỏi cùng một URL. Vì vậy nó tuyệt đối không được lưu phản hồi làm riêng cho một người. Cache không thể nhận ra phản hồi như thế qua nội dung. Header của bạn phải nói điều đó.',
    },
    { type: 'heading', text: 'Cache-Control, từng chỉ thị một' },
    {
      type: 'table',
      head: ['Chỉ thị', 'Ý nghĩa', 'Thường dùng cho'],
      rows: [
        ['`max-age=N`', 'Còn tươi trong N giây kể từ khi origin tạo ra nó', 'Những gì cũ một chút cũng không sao'],
        ['`s-maxage=N`', 'Tương tự nhưng chỉ cho cache dùng chung, và ở đó nó mạnh hơn `max-age`', 'Trang web: ngắn ở trình duyệt, dài hơn ở CDN'],
        ['`private`', 'Chỉ cache riêng được lưu', 'Trang tài khoản, giỏ hàng'],
        ['`public`', 'Cache dùng chung được lưu cả khi bình thường không được, ví dụ sau một yêu cầu có `Authorization`', 'Hiếm khi cần; không bao giờ cho dữ liệu cá nhân'],
        ['`no-cache`', 'Được lưu, nhưng phải xác thực lại trước mỗi lần dùng', 'HTML, file được hỏi định kỳ'],
        ['`no-store`', 'Hoàn toàn không được lưu', 'Sao kê ngân hàng, token dùng một lần'],
        ['`must-revalidate`', 'Khi đã cũ thì không bao giờ được dùng nếu chưa xác thực lại thành công, kể cả khi origin sập', 'Giá cả, tồn kho'],
        ['`immutable`', 'Sẽ không đổi chừng nào còn tươi, nên tải lại trang cũng không cần hỏi', 'File có hash trong tên'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: '`no-cache` không có nghĩa là “đừng cache”',
      text: 'Nó có nghĩa là “đừng dùng khi chưa hỏi”. Bản lưu vẫn được giữ, và khi có validator thì câu hỏi chỉ tốn vài trăm byte. **`no-store`** mới là chỉ thị cấm lưu. Viết `no-store` khắp nơi cho chắc nghĩa là từ bỏ mọi 304, và mỗi lần ghé lại tải mọi thứ từ đầu. Hãy để dành nó cho dữ liệu không được phép nằm lại trên ổ đĩa.',
    },
    { type: 'heading', text: 'Độ tươi: thời hạn và tuổi' },
    {
      type: 'p',
      text: 'Một bản lưu còn tươi khi **tuổi** (age) của nó nhỏ hơn **thời hạn** (lifetime). Cache dùng chung lấy thời hạn từ `s-maxage`, rồi tới `max-age`, rồi tới header `Expires` kiểu cũ. Tuổi được tính từ lúc origin tạo ra phản hồi, không phải từ lúc bạn nhận được nó. Vì vậy CDN gửi kèm header `Age`: một phản hồi có `max-age=600` và `Age: 540` chỉ còn tươi trong trình duyệt của bạn thêm một phút.',
    },
    {
      type: 'p',
      text: 'Nếu phản hồi không nói gì thì sao? Khi đó cache **được phép đoán**. RFC cho phép thời hạn phỏng đoán như vậy, và gợi ý giá trị thường gặp là 10% khoảng thời gian tính từ `Last-Modified`. Một file sửa lần cuối 100 ngày trước khi đó có thể được dùng lại trong mười ngày, dù chẳng ai quyết định điều ấy. Vì thế “chúng tôi chưa cấu hình cache gì cả” không phải là trạng thái an toàn. Hãy gửi `Cache-Control` rõ ràng với mọi phản hồi, dù chỉ là `no-cache`.',
    },
    { type: 'heading', text: 'Xác thực lại: ETag, Last-Modified và 304' },
    {
      type: 'sequence',
      title: 'Một bản đã cũ được xác nhận mà không phải gửi lại phần thân',
      actors: ['Trình duyệt', 'Origin'],
      messages: [
        { from: 0, to: 1, label: 'GET /products/42' },
        { from: 1, to: 0, label: '200 OK, 18 KB', note: 'ETag: "p42-r1", max-age=60' },
        { from: 0, to: 1, label: 'GET /products/42', note: '100 s sau: If-None-Match: "p42-r1"' },
        { from: 1, to: 0, label: '304 Not Modified', note: 'không có phần thân; bản lưu lại tươi' },
      ],
    },
    {
      type: 'p',
      text: 'Khi một bản lưu đã cũ, nó không bị vứt đi. Cache gửi một **yêu cầu có điều kiện** kèm validator nó đã nhận. **`ETag`** là một nhãn cho một phiên bản của nội dung, không ai cần hiểu bên trong; cache gửi lại nó trong `If-None-Match`. **`Last-Modified`** là một mốc thời gian, gửi lại trong `If-Modified-Since`. Nếu phiên bản đó vẫn là hiện hành, máy chủ trả lời **304 Not Modified** không kèm phần thân, và header của 304 làm mới lại độ tươi. Mốc thời gian chỉ chính xác tới giây và cho biết file được ghi lúc nào, chứ không cho biết nội dung có khác hay không. ETag chính xác hơn, và theo RFC thì nó được ưu tiên khi cả hai cùng được gửi. Với những file tự phục vụ, nginx chặt hơn: nó chỉ trả 304 khi cả hai điều kiện cùng đồng ý.',
    },
    {
      type: 'terms',
      items: [
        { term: 'ETag mạnh', definition: '`"5f3c"`: nhãn giống nhau nghĩa là cam kết giống nhau từng byte. Cần có để tải tiếp một file dở dang bằng range request.' },
        { term: 'ETag yếu', definition: '`W/"5f3c"`: cùng ý nghĩa, nhưng có thể không giống từng byte. nginx chuyển ETag thành yếu khi nén phản hồi ngay lúc gửi. Để có 304 thì ETag yếu là đủ.' },
        { term: '304 Not Modified', definition: 'Tiết kiệm phần truyền dữ liệu, không tiết kiệm vòng khứ hồi. Nếu máy chủ phải dựng cả trang mới tính được ETag thì công sức đó cũng không được tiết kiệm.' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Validator phải giống nhau trên mọi máy chủ',
      text: 'nginx tạo ETag của một file từ thời điểm sửa đổi và kích thước. Nếu mỗi máy chủ hay container ghi file vào một lúc khác nhau, những file giống hệt nhau sẽ có ETag khác nhau, và client gặp một máy khác lần trước sẽ tải lại tất cả. Hãy đặt thời điểm của file theo commit, hoặc tạo ETag từ hash của nội dung. Thử thách của toà nhà này nói về đúng lỗi đó.',
    },
    { type: 'heading', text: 'Vary: một URL, nhiều câu trả lời' },
    {
      type: 'p',
      text: 'Khoá của một mục trong cache là phương thức và URL. Nếu phản hồi còn phụ thuộc vào một header của yêu cầu, bạn phải nói ra bằng **`Vary`**. Máy chủ nén cho một số client thì gửi `Vary: Accept-Encoding`, và cache giữ một biến thể cho mỗi giá trị. Thiếu nó, CDN có thể đưa Brotli cho client không giải mã được, hoặc đưa tiếng Pháp cho người đã hỏi tiếng Việt. Nhưng mỗi giá trị của header là thêm một bản lưu. `Vary: User-Agent` xé cache thành hàng nghìn biến thể hầu như không bao giờ được hỏi lần thứ hai, còn `Vary: Cookie` thường thành mỗi khách một bản. Nhiều CDN xử lý riêng `Accept-Encoding` và bỏ qua hoặc giới hạn các giá trị khác, nên hãy đọc tài liệu của CDN bạn dùng.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Dòng đắt giá nhất: `public` trên một trang cá nhân',
      text: 'Cookie không nằm trong khoá. Nếu `/account` mang `Cache-Control: public, max-age=300`, CDN sẽ đưa trang của người khách đầu tiên cho tất cả mọi người trong năm phút. `Set-Cookie` trong phản hồi cũng không ngăn việc lưu: RFC nói rõ như vậy, và một `Set-Cookie` đã lưu có thể phát đi cả một **phiên đăng nhập**. Nhiều CDN mặc định từ chối những phản hồi như thế, nhưng đừng trông vào đó. Hãy đánh dấu mọi thứ phụ thuộc vào đăng nhập là `private` hoặc `no-store`, và biến nó thành mặc định của ứng dụng, để trang công khai mới là ngoại lệ phải có người viết ra.',
    },
    { type: 'heading', text: 'Cũ, nhưng có ngay' },
    {
      type: 'p',
      text: 'Bình thường, người khách đầu tiên sau khi hết hạn phải chờ origin. **`stale-while-revalidate=N`** (RFC 5861) xoá bỏ lần chờ đó. Trong N giây sau khi hết hạn, cache được trả lời ngay bằng bản cũ và lấy bản mới ở chế độ nền. Một người thấy nội dung cũ hơn dự định một chút, và người tiếp theo thấy bản mới. Chỉ thị anh em **`stale-if-error=N`** cho phép dùng bản cũ khi origin trả lời mã 5xx hoặc không liên lạc được; nó dành cho CDN, các trình duyệt không hỗ trợ. Lưu ý rằng trình duyệt có tuân theo `stale-while-revalidate`: một trang với `max-age=0, stale-while-revalidate=86400` có thể hiện cho khách quay lại một bản đã cũ tới một ngày, và họ chỉ thấy bản mới ở lần ghé sau nữa.',
    },
    { type: 'heading', text: 'Asset có hash trong tên' },
    {
      type: 'p',
      text: 'Làm sao một script vừa được cache cả năm vừa thay được trong một phút? Bằng cách không bao giờ sửa nó. Công cụ build đưa hash của nội dung vào tên file, chẳng hạn `app.3f9c1a.js`. Nội dung mới có tên mới, tức là một URL mới mà chưa cache nào từng thấy. URL cũ thì đúng mãi mãi, nên được mang `max-age=31536000, immutable`. Thứ cần tươi mới chỉ còn là trang HTML nhỏ ghi tên các file đó. Firefox và Safari tuân theo `immutable`; Chrome bỏ qua từ này nhưng vẫn dùng thời hạn một năm.',
    },
    {
      type: 'code',
      title: 'nginx: ba loại nội dung, ba chính sách',
      code: [
        'location /assets/ {                       # app.3f9c1a.js, style.77ab02.css',
        '    add_header Cache-Control "public, max-age=31536000, immutable";',
        '}',
        '',
        'location / {                              # HTML: trình duyệt phải hỏi, CDN giữ một phút',
        '    add_header Cache-Control "public, max-age=0, s-maxage=60";',
        '    gzip on; gzip_vary on;                # gửi Vary: Accept-Encoding',
        '}',
        '',
        'location /account {                       # phụ thuộc vào đăng nhập',
        '    add_header Cache-Control "private, no-cache";',
        '    proxy_pass http://orders-app;',
        '}',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Một năm cho một cái tên không có hash là cái bẫy.** Nếu `/app.js` đã được gửi với `max-age=31536000`, bạn không gọi nó về từ các trình duyệt được nữa. Purge chỉ làm sạch CDN. Lối ra là một URL mới.',
        '**Giữ lại file của các bản phát hành cũ.** Người đã mở trang trước lúc triển khai có thể một giờ sau mới hỏi `app.3f9c1a.js`. Nếu nó đã biến mất, trang sẽ hỏng. Hãy tải asset mới lên trước, rồi mới tới HTML, và vài ngày sau mới xoá asset cũ.',
        '**Nói riêng với CDN khi cần.** `s-maxage` nói với mọi cache dùng chung. `CDN-Cache-Control` (RFC 9213) chỉ nói với CDN, và CDN nào hỗ trợ sẽ dùng nó thay cho `Cache-Control`.',
        '**Ghi thì làm mất hiệu lực.** Sau một `POST`, `PUT` hay `DELETE` thành công, cache phải bỏ bản lưu của URL đó. Nó không biết gì về những trang khác hiện cùng dữ liệu, và các cache khác cũng không hay biết.',
      ],
    },
    { type: 'heading', text: 'Nhìn trước khi đoán' },
    {
      type: 'code',
      title: 'Có được cache không, trong bao lâu, và xác thực lại có chạy không?',
      code: [
        '$ curl -s -o /dev/null -D - https://shop.example/products/42 | grep -iE "^(HTTP|cache-control|age|etag|vary)"',
        'HTTP/2 200',
        'cache-control: public, max-age=0, s-maxage=60',
        'age: 37',
        'etag: "p42-r1"',
        'vary: Accept-Encoding',
        '',
        '$ curl -s -o /dev/null -w "%{http_code} %{size_download}\\n" -H \'If-None-Match: "p42-r1"\' https://shop.example/products/42',
        '304 0',
      ].join('\n'),
    },
    {
      type: 'p',
      text: '`Age` tăng dần qua từng lần gọi chứng tỏ một cache dùng chung đã trả lời. Nếu nó luôn vắng mặt hoặc bằng 0, hãy tìm `private`, `no-store` hoặc một `Vary` quá rộng. Lặp lại lệnh đầu vài lần: ETag phải giữ nguyên. Trong trình duyệt, tab Network cho biết từng yêu cầu là “memory cache”, “disk cache” hay 304, nhưng nhớ kiểm tra ô “Disable cache” không được đánh dấu, vì khi đó bạn đang thử một thứ mà khách của bạn không bao giờ gặp.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Mô hình chỉ biết yêu cầu GET với mã 200, một điểm CDN và dung lượng lưu không giới hạn. Cache thật loại bỏ các bản ít dùng, và CDN lớn có nhiều điểm, mỗi điểm tự làm đầy riêng, nên origin nhận nhiều yêu cầu hơn trong phòng lab. CDN ở đây chỉ làm theo header, còn sản phẩm thật có thêm luật riêng. Tên file, định dạng log và các phiên bản của shop đều là hư cấu.',
    },
  ],
  check: [
    {
      question: 'Một bảng giá được phép lưu, nhưng không ai được thấy bản lỗi thời. Nó lớn và hiếm khi đổi. Header nào hợp nhất?',
      options: ['`Cache-Control: no-store`', '`Cache-Control: no-cache`, kèm một ETag', '`Cache-Control: public, max-age=3600`', 'Không gửi header nào, để không gì bị cache'],
      answer: 1,
      explanation: '`no-cache` vẫn lưu bản sao và xác thực lại trước mỗi lần dùng, nên bảng giá không đổi chỉ tốn một 304 nhỏ. `no-store` thì lần nào cũng tải lại. Không có header, cache có thể tự chọn một thời hạn phỏng đoán.',
    },
    {
      question: 'Bạn đã phát hành một `/app.js` bị lỗi với `max-age=31536000`. Bạn tải lên file đã sửa và purge CDN. Người đã ghé hôm qua sẽ thấy gì?',
      options: [
        'File đã sửa, vì purge cũng tới được trình duyệt',
        'File đã sửa, vì ETag đã thay đổi',
        'Một lỗi, vì file trong cache không còn khớp',
        'Có thể là file lỗi trong tối đa một năm, vì trình duyệt của họ có bản còn tươi và không hỏi',
      ],
      answer: 3,
      explanation: 'Bản còn tươi được dùng mà không gửi yêu cầu nào, nên không ai để ý tới lần purge hay ETag mới. Chỉ URL mới giúp được, chẳng hạn một tên có hash ghi trong HTML, mà bản thân HTML phải có thời hạn ngắn.',
    },
    {
      question: 'Sau khi đưa CDN vào dùng, một khách thấy tên và địa chỉ của người khác trên `/account`. Nguyên nhân dễ xảy ra nhất là gì?',
      options: [
        'Trang được gửi với header cho phép cache dùng chung lưu, và cookie không nằm trong khoá của cache',
        'Trình duyệt của khách lẫn lộn hai tab',
        'ETag của cả hai trang đều là ETag yếu',
        'CDN đã giải mã sai cookie phiên',
      ],
      answer: 0,
      explanation: 'Với CDN, hai yêu cầu có cùng một khoá: GET và URL. Chỉ `private` hoặc `no-store` mới cho nó biết phản hồi thuộc về một người. Hãy purge trang đó ngay, rồi sửa header.',
    },
    {
      question: 'Một trang có `max-age=60, stale-while-revalidate=300`. Bản lưu trong CDN đã được 100 giây khi có một yêu cầu tới. Điều gì xảy ra?',
      options: [
        'Khách chờ tới khi origin gửi bản mới',
        'CDN trả về lỗi, vì bản lưu đã hết hạn',
        'Khách nhận ngay bản cũ, và CDN lấy bản mới ở chế độ nền',
        'CDN cứ đưa bản cũ mà không hỏi origin cho tới khi đủ 360 giây',
      ],
      answer: 2,
      explanation: 'Bản lưu đã cũ được 40 giây, nằm trong 300 giây cho phép. Chính yêu cầu này khởi động việc làm mới, nên khách tiếp theo nhận bản mới. Sau 360 giây thì CDN sẽ phải chờ origin.',
    },
  ],
};
