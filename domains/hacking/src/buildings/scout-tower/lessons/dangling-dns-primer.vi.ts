import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Tấm biển vẫn treo sau khi cửa hàng đã dọn đi' },
    {
      type: 'p',
      text: 'Bài đầu tiên trong tháp này kết thúc với một máy chủ không ai còn nhớ. Bài này nói về trường hợp ngược lại: máy chủ đã mất, chỉ còn lại **cái tên**. Bản ghi DNS là một tấm biển ghi “ở đằng kia”. Nó không biết hôm nay ai đang ở đó. Khi một tài nguyên cloud bị xoá mà bản ghi trỏ tới nó vẫn còn, tấm biển dẫn tới một lô đất trống, và trên cloud công cộng, người khác có thể thuê lô đất ấy chỉ trong vài phút. Bản ghi như vậy gọi là **bản ghi treo** (dangling record), và việc lợi dụng nó gọi là **chiếm subdomain** (subdomain takeover). Không mật khẩu nào bị đánh cắp, không lỗ hổng nào bị khai thác. Người thuê mới chỉ đơn giản là đón khách của bạn.',
    },
    {
      type: 'sequence',
      title: 'Một cái tên đổi chủ mà không ai phải đột nhập',
      actors: ['nhóm web', 'DNS zone', 'nhà cung cấp', 'người lạ'],
      messages: [
        { from: 0, to: 2, label: 'tạo site paperboat-promo', note: 'tháng Sáu' },
        { from: 0, to: 1, label: 'promo CNAME paperboat-promo.pagehost.example' },
        { from: 0, to: 2, label: 'xoá site', note: 'tháng Chín; bản ghi bị bỏ quên' },
        { from: 3, to: 2, label: 'tạo site paperboat-promo', note: 'tên này lại trống' },
        { from: 1, to: 3, label: 'khách của promo.paperboat.example', note: 'bản ghi vẫn nói vậy' },
      ],
    },
    { type: 'heading', text: 'Những bản ghi nào có thể bị treo' },
    {
      type: 'p',
      text: 'Câu hỏi cần đặt ra cho mỗi bản ghi là: **khi ta buông cái đích, thứ gì sẽ được dùng lại?** Một cái tên ở nhà cung cấp hosting, một địa chỉ trong kho dùng chung, một hosted zone. Câu trả lời quyết định ai có thể đứng sau tên của bạn, và họ phải tốn bao nhiêu công sức.',
    },
    {
      type: 'table',
      head: ['Bản ghi', 'Thứ đã bị xoá', 'Người khác tới đó bằng cách nào', 'Họ kiểm soát được gì'],
      rows: [
        ['`CNAME`', 'Site, bucket hay ứng dụng mang một cái tên ai cũng đăng ký được', 'Tạo một tài nguyên trùng tên; thường chỉ mất vài phút', 'Nội dung web dưới tên của bạn, và chứng chỉ cho tên đó'],
        ['`A` / `AAAA`', 'Máy ảo hoặc một địa chỉ công khai đã giữ trước', 'Địa chỉ quay về kho rồi được cấp cho khách hàng khác; phần lớn là ngẫu nhiên, đôi khi là kiên nhẫn', 'Mọi dịch vụ trên địa chỉ đó'],
        ['`NS`', 'Hosted zone mà một subdomain được uỷ quyền tới', 'Tạo một zone trùng tên ở cùng nhà cung cấp DNS và được cấp đúng một trong các name server bạn còn liệt kê', 'Mọi tên bên dưới, kể cả `MX` và `TXT`'],
        ['`MX`', 'Một dịch vụ mail đã huỷ', 'Đăng ký tên miền của bạn ở đó như khách hàng mới, nếu dịch vụ không đòi bằng chứng', 'Thư gửi tới tên đó, gồm cả thư đặt lại mật khẩu'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Wildcard nhân vấn đề lên nhiều lần',
      text: 'Với `*.paperboat.example CNAME sites.pagehost.example`, mọi cái tên bạn nghĩ ra được đều dẫn tới nhà cung cấp, kể cả những tên chưa ai từng dùng. Nếu nhà cung cấp cấp tên mà không đòi bằng chứng, người lạ có thể chọn bất kỳ tên nào. Hãy tránh wildcard trỏ tới dịch vụ dùng chung với khách hàng khác.',
    },
    { type: 'heading', text: 'Vì sao nó tệ hơn một trang sai nội dung' },
    {
      type: 'list',
      items: [
        '**Chứng chỉ.** Tổ chức cấp chứng chỉ tự động cấp cho bất kỳ ai kiểm soát thứ mà cái tên đang phục vụ. Người lạ kiểm soát nó, nên ổ khoá trên trình duyệt là thật. TLS chứng minh bạn đang nói chuyện với người giữ cái tên, chứ không chứng minh người đó là công ty bạn đang nghĩ tới.',
        '**Cookie.** Cookie đặt với `Domain=paperboat.example` được gửi tới mọi subdomain. Máy chủ lạ nhận nó qua một kết nối mã hoá đàng hoàng. `Secure` và `HttpOnly` không ngăn được, vì kẻ đọc cookie là máy chủ chứ không phải script. `SameSite` cũng vậy: các subdomain của cùng một tên miền đăng ký được tính là cùng site.',
        '**Sự tin cậy giữa các hệ thống của chính bạn.** Quy tắc CORS, content security policy và danh sách redirect của OAuth hay cho phép `*.paperboat.example`. Giờ mỗi danh sách đó đều bao gồm người lạ.',
        '**Con người.** Nhân viên và khách hàng được dạy phải nhìn tên miền. Ở đây tên miền hoàn toàn đúng.',
      ],
    },
    {
      type: 'code',
      title: 'Cùng một cookie, bản rộng và bản hẹp',
      code: [
        '# tới shop, promo, status và mọi cái tên bạn đã quên',
        'Set-Cookie: session=…; Domain=paperboat.example; Path=/; Secure; HttpOnly',
        '',
        '# chỉ quay lại đúng host đã đặt nó',
        'Set-Cookie: __Host-session=…; Path=/; Secure; HttpOnly; SameSite=Lax',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Tiền tố `__Host-` là một chỉ dẫn cho trình duyệt: chỉ nhận cookie này nếu nó có `Secure`, có `Path=/` và không có thuộc tính `Domain`. Nó cũng ngăn một subdomain đã bị chiếm cài cookie cùng tên cho cửa hàng. Nếu hai ứng dụng thật sự phải dùng chung một lần đăng nhập, hãy để chúng dùng một nhà cung cấp danh tính thay vì chung cookie.',
    },
    { type: 'heading', text: 'Chủ sở hữu nhìn thấy được gì' },
    {
      type: 'p',
      text: 'Dấu hiệu rất dễ đọc với người chịu so hai danh sách. Một bên là mọi bản ghi trong các zone của bạn, bên kia là mọi tài nguyên trong các tài khoản cloud. Bản ghi có đích không nằm trong danh sách thứ hai thì hoặc là dịch vụ bên ngoài mà bạn chủ ý dùng, hoặc là một phát hiện.',
    },
    {
      type: 'code',
      title: 'Bản so sánh mỗi đêm (trích)',
      code: [
        'NAME                      TYPE   TARGET                              OWNED  ANSWERS',
        'shop.paperboat.example    A      192.0.2.20                          yes    200',
        'status.paperboat.example  CNAME  paperboat-status.pagehost.example   yes    200',
        'promo.paperboat.example   CNAME  paperboat-promo.pagehost.example    NO     404 no such site',
        'demo.paperboat.example    A      198.51.100.80                       NO     200',
        'events.paperboat.example  NS     ns-12.dnshost.example               NO     REFUSED',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Hãy nhìn `demo`: nó trả về 200 nên công cụ kiểm tra uptime hài lòng. Nhưng địa chỉ không còn là của bạn, và bạn đang theo dõi máy chủ của một người lạ. **Truy cập được không có nghĩa là thuộc về mình.** Vì thế phép kiểm tra phải hỏi API của nhà cung cấp cloud xem bạn có những tài nguyên nào, chứ không chỉ xem có gì trả lời hay không.',
    },
    { type: 'heading', text: 'Certificate transparency: bảng kiểm kê không phải do bạn viết' },
    {
      type: 'p',
      text: 'Các chứng chỉ được tin cậy công khai đều được ghi vào những log công khai, và các trình duyệt lớn bắt buộc điều đó. Với người phòng thủ, đây là một danh sách tên không cần ai phải có kỷ luật. Nó tìm ra những tên nằm trong zone bạn đã uỷ quyền cho agency, những tên trên tài khoản mà một phòng ban tự mở bằng thẻ riêng, và cả chứng chỉ bạn không hề xin cho một cái tên bạn đã quên. Các dịch vụ như crt.sh cho phép tìm trong log theo tên miền, và có nhiều công cụ giám sát gửi thông báo mỗi khi có mục mới.',
    },
    {
      type: 'table',
      head: ['Nguồn', 'Tìm ra', 'Bỏ sót'],
      rows: [
        ['Bảng tính cập nhật bằng tay', 'Những gì có người nhớ ghi lại', 'Mọi thứ trục trặc, vì chính người đó quên cả hai việc'],
        ['Bản ghi trong DNS zone của bạn', 'Mọi tên trong zone, kể cả tên cũ', 'Tên nằm trong zone đã uỷ quyền; bạn chỉ thấy bản ghi `NS`'],
        ['Log chứng chỉ', 'Mọi tên có chứng chỉ công khai, đặt ở đâu cũng vậy', 'Tên không có chứng chỉ, và tên nấp sau chứng chỉ wildcard'],
        ['API của các tài khoản cloud', 'Những gì bạn sở hữu ngay lúc này', 'Những tài khoản bạn không biết là có'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Bản ghi CAA làm được gì và không làm được gì ở đây',
      text: 'Bản ghi `CAA` nêu tên những tổ chức được cấp chứng chỉ cho tên miền của bạn. Nó không chặn được người lạ dùng cùng tổ chức cấp với bạn. Một số tổ chức, trong đó có Let\'s Encrypt, hỗ trợ tham số `accounturi` (RFC 8657), giới hạn việc cấp cho đúng tài khoản của bạn. Cách này lấy đi chứng chỉ của người lạ. Nó không lấy lại cái tên.',
    },
    { type: 'heading', text: 'Dỡ xuống theo đúng thứ tự' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Tìm người còn dùng trước.** Xem access log, rồi tìm cái tên trong mã nguồn, mẫu e-mail và các danh sách redirect.',
        '**Xoá bản ghi,** hoặc trỏ nó về một trang của chính bạn để nói lời chào tạm biệt.',
        '**Chờ ít nhất bằng TTL.** Resolver có thể trả lời từ cache cho tới khi hết hạn. Bản ghi `A` thường có TTL vài phút hay vài giờ; một uỷ quyền (delegation) hay được giữ một tới hai ngày.',
        '**Rồi mới nhả tài nguyên,** cùng với tên bucket, tên site hay địa chỉ của nó.',
        '**Dọn những gì từng tin cái tên đó:** origin được phép, địa chỉ redirect, include trong SPF, chứng chỉ tự gia hạn.',
      ],
    },
    {
      type: 'p',
      text: 'Thứ tự này ngược với lúc xây, khi tài nguyên có trước và cái tên đến sau. Nếu cả hai cùng được mô tả trong một dự án infrastructure as code, công cụ biết bản ghi phụ thuộc vào tài nguyên và tự huỷ theo đúng thứ tự này. Tuy vậy nó không chờ hết TTL. Một số dịch vụ DNS gắn bản ghi với tài nguyên: alias record trong Azure DNS sẽ trở thành rỗng khi địa chỉ công khai hay Traffic Manager profile đứng sau nó bị xoá.',
    },
    { type: 'heading', text: 'Hãy để nhà cung cấp đòi bằng chứng' },
    {
      type: 'p',
      text: 'Thứ tự phụ thuộc vào con người, mà con người thì hay quên. Biện pháp mạnh hơn nằm ở nhà cung cấp: họ chỉ phục vụ một tên miền riêng cho tài khoản đã chứng minh quyền sở hữu bằng bản ghi `TXT`. GitHub Pages gọi đó là verified domain, và việc xác minh `paperboat.example` cũng bảo vệ các tên nằm ngay dưới nó, nhưng không bảo vệ các tên sâu hai cấp. Azure App Service dùng bản ghi `TXT` có tên `asuid.<subdomain>`. Hãy để nguyên những bản ghi này. Chúng bảo vệ bạn đúng vào khoảng thời gian sau khi site đã mất.',
    },
    {
      type: 'code',
      title: 'Những bản ghi chứng minh quyền sở hữu, được để lại có chủ ý',
      code: [
        '_github-pages-challenge-paperboat.paperboat.example.  TXT  "…mã lấy từ phần cài đặt của GitHub…"',
        'asuid.status.paperboat.example.                       TXT  "…verification ID của Azure subscription…"',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Nếu một cái tên đã rơi vào tay người khác',
      text: 'Xoá bản ghi trước tiên. Nó là của bạn, và làm vậy nhanh hơn mọi mẫu báo cáo lạm dụng. Lưu lại mục chứng chỉ, các câu trả lời DNS và một bản sao của trang làm bằng chứng. Kết thúc những phiên có thể đã chạm tới trang đó, tìm xem có ai đã gõ mật khẩu vào đấy không, và báo cho người bị ảnh hưởng. Sau đó hãy viết cho nhà cung cấp.',
    },
  ],
  check: [
    {
      question: 'Một nhóm xoá site ở nhà cung cấp rồi mười phút sau gỡ bản ghi CNAME (TTL 4 giờ). Rủi ro còn lại là gì?',
      options: [
        'Không còn gì: sau mười phút cả hai đều đã biến mất',
        'Trong tối đa bốn giờ, một số resolver vẫn dẫn khách tới một cái tên mà ai cũng đăng ký được',
        'Rủi ro kéo dài tới khi chứng chỉ của site cũ hết hạn',
        'Chỉ những khách còn lưu cookie mới bị ảnh hưởng',
      ],
      answer: 1,
      explanation: 'Resolver vừa lấy bản ghi ngay trước khi nó bị xoá có thể giữ nó trọn cả TTL. Với thứ tự ngược lại và bốn giờ chờ, tài nguyên biến mất khi không còn ai bị dẫn tới đó nữa.',
    },
    {
      question: 'Công cụ giám sát uptime báo demo.paperboat.example vẫn khoẻ. Vì sao nó vẫn có thể là bản ghi treo?',
      options: [
        'Công cụ giám sát uptime bỏ qua bản ghi loại A',
        'Bản ghi treo luôn trả về 200',
        'Công cụ đang dùng câu trả lời trong cache từ nhiều ngày trước',
        'Địa chỉ có thể đã thuộc về khách hàng khác, và máy chủ của họ đang trả lời',
      ],
      answer: 3,
      explanation: 'Công cụ chỉ hỏi có gì trả lời hay không. Câu hỏi đúng là đích có nằm trong danh sách tài nguyên bạn sở hữu hay không, và chỉ các tài khoản cloud của bạn mới trả lời được.',
    },
    {
      question: 'Thay đổi nào giữ phiên của cửa hàng không lọt tới một subdomain đã bị chiếm?',
      options: [
        'Đặt cookie không có thuộc tính Domain, với tiền tố __Host-',
        'Thêm Secure và HttpOnly vào cookie',
        'Đặt SameSite=Strict cho cookie',
        'Dùng HTTPS kèm HSTS trên mọi subdomain',
      ],
      answer: 0,
      explanation: 'Không có Domain, cookie thuộc về đúng một host. Người lạ có thể có chứng chỉ hợp lệ nên Secure và HSTS đều được thoả mãn; HttpOnly chỉ liên quan tới script; còn subdomain được tính là cùng site nên SameSite không giữ cookie lại.',
    },
    {
      question: 'Một agency vận hành events.paperboat.example trong zone bạn đã uỷ quyền cho họ. Nguồn nào cho bạn thấy một tên host họ đã tạo rồi quên?',
      options: [
        'Bản xuất từ zone paperboat.example của chính bạn',
        'Danh sách site trong tài khoản cloud của chính bạn',
        'Log certificate transparency, nếu host đó từng có chứng chỉ công khai',
        'Access log của web server chính',
      ],
      answer: 2,
      explanation: 'Zone của bạn chỉ chứa bản ghi NS của phần uỷ quyền. Log cho phép tìm theo tên miền và không quan tâm ai vận hành zone. Host chưa từng có chứng chỉ công khai thì ở đó cũng vô hình, nên hãy hỏi thêm agency danh sách bản ghi của họ.',
    },
  ],
};
