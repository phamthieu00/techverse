import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Hai câu hỏi ở mỗi cánh cổng' },
    {
      type: 'p',
      text: '**Xác thực** (authentication) trả lời câu "bạn là ai?": người gọi chứng minh danh tính bằng thứ mà chỉ họ mới có, như mật khẩu, khoá hay token đã ký. **Phân quyền** (authorization) trả lời câu "bạn được làm gì?": với danh tính đó, hệ thống quyết định hành động này trên tài nguyên này có được phép hay không. Đây là hai bước riêng biệt, thực hiện theo đúng thứ tự ấy, và qua được bước đầu không nói lên điều gì về bước sau.',
    },
    {
      type: 'stack',
      title: 'Một yêu cầu HTTPS, được kiểm tra qua từng lớp',
      layers: [
        { label: 'Kết thúc TLS', detail: 'Gateway giải mã yêu cầu và xoá các header danh tính do client gửi lên', tone: 'muted' },
        { label: 'Xác thực', detail: 'Kiểm tra token: chữ ký, thời hạn, issuer, audience', tone: 'accent' },
        { label: 'Phân quyền', detail: 'Vai trò có cấp quyền mà route này yêu cầu không?', tone: 'primary' },
        { label: 'Kiểm tra đối tượng trong service', detail: 'Bản ghi cụ thể này có thuộc về người gọi không?', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Session', definition: 'Server ghi nhớ một lần đăng nhập và đưa cho trình duyệt một **session ID** ngẫu nhiên trong cookie. Bản thân ID không mang ý nghĩa gì; server tra cứu nó ở mỗi yêu cầu và có thể thu hồi ngay lập tức.' },
        { term: 'Bearer token', definition: 'Token được gửi trong header `Authorization: Bearer …`. Ai cầm nó thì người đó dùng được, giống như tiền mặt, nên nó chỉ được đi bên trong TLS và nên hết hạn nhanh.' },
        { term: 'JWT', definition: 'JSON Web Token: header, payload và chữ ký dạng base64url nối với nhau bằng dấu chấm. Payload mang các **claim** như `sub`, `exp` và `roles`, và API có thể tự kiểm tra nó mà không cần gọi tới ai.' },
        { term: 'Issuer và audience', definition: '`iss` cho biết identity provider nào đã ký token; `aud` cho biết token được phát hành cho API nào. Token dành cho API khác phải bị từ chối, kể cả khi chữ ký hợp lệ.' },
        { term: 'Đặc quyền tối thiểu (least privilege)', definition: 'Mỗi người dùng, service và khoá chỉ nhận đúng những quyền mà công việc của nó cần, và mặc định không có gì. Quyền truy cập chỉ tồn tại ở nơi có luật cấp cho.' },
      ],
    },
    { type: 'heading', text: 'Chữ ký chứng minh được gì, và không chứng minh được gì' },
    {
      type: 'code',
      title: 'Payload của token trong kịch bản request-gate, sau khi giải mã',
      code: [
        '{',
        '  "iss": "https://auth.example.com/",',
        '  "sub": "user_8f3a21",',
        '  "aud": "https://api.example.com",',
        '  "iat": 1798012800,',
        '  "exp": 1798013700,',
        '  "roles": ["support"],',
        '  "tenant": "acme"',
        '}',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Đã ký không có nghĩa là bí mật, và hợp lệ thôi chưa đủ',
      text: 'Chữ ký RS256 hợp lệ chứng minh rằng issuer đã tạo ra đúng các claim này và chưa ai sửa chúng. Nó **không** che giấu chúng: ai cũng có thể giải mã base64url phần payload, nên đừng bao giờ đặt bí mật vào đó. Nó cũng không chứng minh người gửi chính là người dùng, chỉ chứng minh họ đang cầm token. Và bộ kiểm tra vẫn phải từ chối token có `alg` không nằm trong allow-list của chính nó, có `exp` đã qua, hoặc có `iss` hay `aud` sai.',
    },
    {
      type: 'table',
      head: ['', '401 Unauthorized', '403 Forbidden'],
      rows: [
        ['Ý nghĩa', 'Chúng tôi không biết bạn là ai', 'Chúng tôi biết bạn là ai, và bạn không được làm việc này'],
        ['Bước bị trượt', 'Xác thực', 'Phân quyền'],
        ['Nguyên nhân thường gặp', 'Token bị thiếu, hết hạn, giả mạo hoặc dành cho audience khác', 'Vai trò thiếu quyền, ví dụ `support` đòi `orders:refund`'],
        ['Đăng nhập lại có giúp được không?', 'Có, một token mới hợp lệ sẽ khắc phục', 'Không, chỉ thay đổi quyền mới khắc phục được'],
      ],
    },
    { type: 'heading', text: 'Quyết định điều gì được phép' },
    {
      type: 'table',
      head: ['', 'RBAC (theo vai trò)', 'ABAC (theo thuộc tính)'],
      rows: [
        ['Luật trông như', '`support` được `orders:read`', 'Cho phép nếu `user.tenant == order.tenant` và `order.total < 5000000`'],
        ['Quyết định dựa trên', 'Các vai trò được gán cho người dùng', 'Thuộc tính của người dùng, tài nguyên, hành động và ngữ cảnh'],
        ['Điểm mạnh', 'Dễ đọc và dễ kiểm toán', 'Diễn đạt được quyền sở hữu, tenant, giới hạn thời gian và số tiền'],
        ['Điểm yếu', 'Số vai trò phình ra để phủ các trường hợp đặc biệt', 'Chính sách khó kiểm thử và khó giải thích hơn'],
      ],
    },
    {
      type: 'list',
      items: [
        '**Tin vào danh tính do client cung cấp.** Một header như `X-User-Role: admin` hay trường `role` trong body chỉ là văn bản do kẻ tấn công tự gõ. Chỉ lấy danh tính và vai trò từ token đã xác minh, và xoá các header như vậy ngay tại biên.',
        '**Kiểm tra xác thực nhưng bỏ qua quyền sở hữu.** `GET /orders/1043` từ một người dùng đã đăng nhập nhưng không sở hữu đơn hàng 1043 phải thất bại. Bỏ qua bước kiểm tra đó chính là lỗi **IDOR** (insecure direct object reference): hãy giới hạn mọi truy vấn theo người gọi, ví dụ `WHERE id = $1 AND tenant_id = $2`.',
        '**Che giấu thay vì thực thi.** Gỡ nút Hoàn tiền khỏi giao diện không bảo vệ được gì; chính API phải từ chối `POST /orders/{id}/refund`.',
        '**Token sống lâu và quyền rộng.** Một token kéo dài hàng tuần và mang mọi scope sẽ biến một lần rò rỉ thành mất kiểm soát hoàn toàn. Hãy giữ access token ngắn hạn (tính bằng phút) và chỉ mang những scope client thực sự cần.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Mặc định từ chối',
      text: 'Hãy viết chính sách sao cho mọi thứ không được cấp quyền rõ ràng đều bị từ chối. Khi một route mới ra mắt mà chưa có luật, cách thất bại an toàn là một lỗi **403** mà ai đó sẽ để ý, chứ không phải một lần cho phép âm thầm mà không ai hay biết.',
    },
  ],
  check: [
    {
      question: 'Một yêu cầu mang JWT có chữ ký hợp lệ, nhưng exp đã qua mười phút. API nên trả về gì?',
      options: [
        '200 OK, vì chữ ký hợp lệ.',
        '401 Unauthorized, vì xác thực thất bại với token đã hết hạn.',
        '403 Forbidden, vì người dùng thiếu quyền.',
        '404 Not Found, để kẻ tấn công không biết được gì.',
      ],
      answer: 1,
      explanation: 'Thời hạn là một phần của xác thực. Chữ ký hợp lệ chỉ chứng minh các claim là thật; mà một trong các claim đó nói rằng token đã hết hiệu lực, nên người gọi không được xác thực và nhận 401. Còn 403 dành cho người gọi đã xác thực nhưng thiếu quyền.',
    },
    {
      question: 'Chữ ký RS256 hợp lệ trên một JWT chứng minh điều gì?',
      options: [
        'Payload đã được mã hoá và chỉ API mới đọc được.',
        'Người gửi yêu cầu chính là người dùng có tên trong sub.',
        'Các claim do bên nắm khoá riêng của issuer tạo ra và chưa bị sửa đổi.',
        'Người dùng được phép thực hiện hành động đang yêu cầu.',
      ],
      answer: 2,
      explanation: 'Chữ ký chỉ đảm bảo tính toàn vẹn và nguồn gốc, không hơn. Payload chỉ được mã hoá base64url nên ai cũng đọc được; ai cầm token thì người đó gửi được; còn người dùng được làm gì thì do bước phân quyền quyết định sau đó.',
    },
    {
      question: 'Một người dùng đã đăng nhập gửi GET /orders/1043, một đơn hàng của khách hàng khác, và nhận được nó. Lỗ hổng nằm ở đâu?',
      options: [
        'TLS không được kết thúc tại gateway.',
        'Chữ ký token không được kiểm tra.',
        'Người dùng lẽ ra phải nhận 401 thay vì 403.',
        'API đã xác thực người dùng nhưng không hề kiểm tra đơn hàng này có thuộc về họ hay không (IDOR).',
      ],
      answer: 3,
      explanation: 'Người gọi đã được xác thực đúng, và chính vì vậy lỗi này rất dễ bị bỏ sót. Phân quyền phải bao gồm cả đối tượng chứ không chỉ hành động: truy vấn phải được giới hạn theo người gọi, hoặc yêu cầu phải bị từ chối bằng 403 hay 404.',
    },
  ],
};
