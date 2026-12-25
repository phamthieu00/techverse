import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Token từ đâu mà có?' },
    {
      type: 'p',
      text: 'Bài học đầu tiên trong toà nhà này bắt đầu khi JWT đã nằm sẵn trong request. Bài này nói về cách token tới được đó. Bài toán mà **OAuth 2.0** giải là uỷ quyền: một ứng dụng cần gọi API thay mặt bạn mà không bao giờ được thấy mật khẩu của bạn. **OpenID Connect** (OIDC) là một lớp mỏng đặt bên trên, bổ sung nửa còn thiếu: một lời xác nhận có chữ ký về việc ai vừa đăng nhập. Riêng OAuth trả lời câu "ứng dụng này được làm gì?"; OIDC trả lời câu "đây là ai?".',
    },
    {
      type: 'terms',
      items: [
        { term: 'Resource owner', definition: 'Người sở hữu dữ liệu. Ở đây là Linh.' },
        { term: 'Client', definition: 'Ứng dụng muốn truy cập: `shop-web` trong trình duyệt, một ứng dụng di động, một backend. Trong OAuth, "client" không bao giờ chỉ con người hay trình duyệt.' },
        { term: 'Authorization server', definition: 'Hiển thị trang đăng nhập và cấp token. Trong OIDC nó được gọi là **OpenID provider**. Keycloak, Microsoft Entra ID, Okta và Auth0 đều là ví dụ.' },
        { term: 'Resource server', definition: 'API chấp nhận access token.' },
        { term: 'Confidential client', definition: 'Client giữ được bí mật vì chạy trên server. Nó tự xác thực ở token endpoint bằng secret, hoặc tốt hơn là bằng một assertion có chữ ký (`private_key_jwt`) hay chứng chỉ client.' },
        { term: 'Public client', definition: 'Client mà mã nằm trong tay người dùng: ứng dụng một trang (SPA), ứng dụng di động, CLI. "Secret" đóng gói trong đó thì ai cũng đọc được, nên nó không có secret.' },
      ],
    },
    { type: 'heading', text: 'Luồng authorization code với PKCE' },
    {
      type: 'sequence',
      title: 'Một lần đăng nhập, hai kênh',
      actors: ['trình duyệt', 'client', 'authorization server', 'API'],
      messages: [
        { from: 0, to: 1, label: 'GET /login' },
        { from: 1, to: 0, label: '302 /authorize?…&code_challenge=…&state=…&nonce=…', note: 'code_verifier ở lại client' },
        { from: 0, to: 2, label: 'GET /authorize, rồi đăng nhập' },
        { from: 2, to: 0, label: '302 /callback?code=…&state=…' },
        { from: 0, to: 1, label: 'GET /callback?code=…&state=…', note: 'client so sánh state' },
        { from: 1, to: 2, label: 'POST /token: code + code_verifier', note: 'kênh sau, trình duyệt không thấy' },
        { from: 2, to: 1, label: 'id_token, access_token, refresh_token' },
        { from: 1, to: 3, label: 'Authorization: Bearer access_token' },
      ],
    },
    {
      type: 'p',
      text: 'Sao phải đi vòng qua một cái code? Vì URL hay bị lộ. Chúng nằm lại trong lịch sử trình duyệt, access log, hệ thống theo dõi lỗi, extension. Vì vậy phần đi qua trình duyệt (**kênh trước**, front channel) chỉ mang một tấm phiếu tự nó không có giá trị, còn token đi trên một kết nối trực tiếp (**kênh sau**, back channel). **PKCE** (Proof Key for Code Exchange, RFC 7636, đọc là "pixy") chính là thứ khiến tấm phiếu vô giá trị: client tự sinh một `code_verifier` ngẫu nhiên, chỉ gửi mã băm SHA-256 của nó cùng yêu cầu đăng nhập, và phải đưa ra bản gốc khi đổi code. Ai đọc được cả hai URL thì có code và mã băm, nhưng cả hai đều không cho ra verifier.',
    },
    {
      type: 'code',
      title: 'Đổi code lấy token (cặp PKCE là ví dụ trong RFC 7636)',
      code: [
        '$ curl -s https://login.shop.example/token \\',
        '    -d grant_type=authorization_code \\',
        '    -d code=SplxlOBeZQQYbYS6WxSbIA \\',
        '    -d redirect_uri=https://shop.example/callback \\',
        '    -d client_id=shop-web \\',
        '    -d code_verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
        '{"access_token":"eyJhbGciOiJSUzI1NiIs…","token_type":"Bearer","expires_in":600,',
        ' "scope":"openid orders:read","id_token":"eyJhbGciOiJSUzI1NiIs…","refresh_token":"8xLOxBtZp8"}',
        '',
        '# dùng lại code đó lần nữa, hoặc sai verifier',
        '{"error":"invalid_grant"}',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Giá trị', 'Ai tạo', 'Ai kiểm tra', 'Chặn được gì'],
      rows: [
        ['`state`', 'client, mỗi lần đăng nhập', 'client, tại callback', 'Login CSRF: hoàn tất lần đăng nhập của kẻ tấn công trong trình duyệt của bạn'],
        ['`code_challenge`', 'client, mỗi lần đăng nhập', 'authorization server, tại `/token`', 'Đổi một code bị đánh cắp hoặc bị chèn vào'],
        ['`nonce`', 'client, mỗi lần đăng nhập', 'client, bên trong ID token', 'Dùng lại ID token của một lần đăng nhập khác'],
        ['`iss` trong callback (RFC 9207)', 'authorization server', 'client, tại callback', 'Nhầm lẫn (mix-up) giữa hai provider mà một client cùng hỗ trợ'],
      ],
    },
    { type: 'heading', text: 'ID token và access token không thay thế được cho nhau' },
    {
      type: 'p',
      text: 'Cả hai thường là JWT của cùng một issuer, nên hay bị nhầm. **ID token** là lời nhắn gửi cho client: `aud` là client id, và nó cho biết ai đã đăng nhập, lúc nào (`auth_time`) và bằng cách nào (`amr`, `acr`). **Access token** là lời nhắn gửi cho API: `aud` nêu tên API, `scope` cho biết client được làm gì. Client nên coi access token là một chuỗi không cần hiểu. API nào nhận ID token tức là nhận một thứ được cấp cho frontend với mục đích khác; nếu nó cũng không kiểm tra `aud` thì nó nhận luôn lần đăng nhập của bất kỳ ứng dụng nào khác dùng chung provider.',
    },
    { type: 'heading', text: 'Redirect URI phải khớp chính xác' },
    {
      type: 'p',
      text: 'Redirect URI quyết định ai nhận được code, nên nó là tham số bị tấn công nhiều nhất trong OAuth. RFC 9700, bản thực hành bảo mật tốt nhất hiện hành từ tháng 1/2025, bắt buộc **so khớp đúng nguyên chuỗi**, với một ngoại lệ: cổng của URI localhost, vì ứng dụng native không biết trước mình sẽ nhận cổng nào. Luật theo tiền tố sẽ chấp nhận `https://shop.example.evil.example`. Wildcard như `https://*.shop.example/*` tin mọi subdomain bạn từng tạo, kể cả trang marketing mà bản ghi DNS vẫn trỏ tới một dịch vụ bạn đã huỷ.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'PKCE không thay thế được bước kiểm tra này',
      text: 'PKCE gắn code với **bên đã bắt đầu lần đăng nhập**. Trong đòn tấn công bằng link dựng sẵn, kẻ tấn công là bên bắt đầu, tự chọn challenge và biết verifier. Phần trực quan hoá trong toà nhà này diễn lại đúng đòn đó khi PKCE đang bật, và nó thành công. Hai biện pháp chặn hai đòn khác nhau và bạn cần cả hai. Với các bản deploy xem trước (preview), hãy đăng ký từng URL qua API của provider thay vì thêm wildcard.',
    },
    { type: 'heading', text: 'Refresh token: hãy rotation, và lường trước hai tab' },
    {
      type: 'p',
      text: 'Access token ngắn hạn giới hạn thiệt hại khi bị lộ, vì một API tự kiểm tra token thì không có cách nào được bảo ngừng nhận một token cụ thể. **Refresh token** giúp client lấy access token mới mà không cần đăng nhập lại. Điều đó biến nó thành thứ quý nhất mà client đang giữ. Với public client, RFC 9700 yêu cầu nó phải được gắn với một khoá mà client giữ (DPoP hoặc mTLS), hoặc phải **rotation**: mỗi lần dùng trả về một refresh token mới và cho cái cũ nghỉ hưu. Nếu một token đã nghỉ hưu xuất hiện lại, tức là có người giữ bản sao. Server không biết ai trong hai bên là kẻ trộm, nên nó thu hồi cả **họ token** (family) và người dùng thật phải đăng nhập lại một lần.',
    },
    {
      type: 'p',
      text: 'Cái bẫy là client trung thực cũng có lúc xuất trình một token hai lần. Hai tab thức dậy cùng lúc; điện thoại mất mạng ngay sau khi server đã trả lời. Nếu không có dung sai, cơ chế phát hiện dùng lại sẽ đăng xuất những người này một cách ngẫu nhiên, và cách "sửa" thường thấy là tắt luôn rotation. Phần lớn provider có một **khoảng ân hạn** (Auth0 gọi là rotation overlap period, Okta gọi là grace period). Hãy giữ nó ở mức vài giây, đủ cho một lần thử lại, và cho ứng dụng dùng khoá (`navigator.locks` trong trình duyệt) để mỗi lúc chỉ một tab refresh.',
    },
    {
      type: 'table',
      head: ['Thói quen cũ', 'RFC 9700 nói gì', 'Nên dùng'],
      rows: [
        ['Luồng implicit (`response_type=token`)', 'SHOULD NOT: chính token nằm trong URL', 'Authorization code với PKCE'],
        ['Resource owner password grant', 'MUST NOT: ứng dụng thấy mật khẩu và MFA không có chỗ đứng', 'Authorization code; device flow (RFC 8628) cho TV hoặc CLI'],
        ['Chỉ dùng PKCE cho ứng dụng di động', 'MUST với public client, RECOMMENDED với confidential client', 'PKCE với `S256` ở mọi nơi'],
        ['So khớp redirect URI theo mẫu', 'MUST so khớp đúng nguyên chuỗi, trừ cổng của localhost', 'Mỗi môi trường đăng ký một URI'],
        ['Refresh token sống lâu, dùng lại được', 'MUST gắn với bên gửi hoặc rotation với public client', 'Rotation, và hết hạn sau một thời gian không hoạt động'],
        ['Trả lời form đăng nhập bằng mã 307', 'MUST NOT: trình duyệt sẽ POST lại mật khẩu sang site kế tiếp', '303 See Other'],
      ],
    },
    { type: 'heading', text: 'Ứng dụng trên trình duyệt nên cất token ở đâu' },
    {
      type: 'p',
      text: 'JavaScript đọc được token thì cũng gửi nó đi được, nên chỉ một lỗi XSS hay một thư viện độc hại là đủ để mất mọi thứ trong `localStorage`. Cách bố trí chắc chắn nhất là **backend for frontend** (BFF): một server nhỏ đóng vai OAuth client, giữ token và chỉ đưa cho trình duyệt một cookie phiên có `HttpOnly`, `Secure` và `SameSite=Lax`. Khi đó XSS vẫn hành động được lúc trang đang mở, nhưng không mang refresh token về nhà được. Cách này cũng biến public client của bạn thành confidential client.',
    },
    { type: 'heading', text: 'Xác thực đa yếu tố: không phải yếu tố nào cũng như nhau' },
    {
      type: 'table',
      head: ['Yếu tố', 'Chặn được mật khẩu bị lộ', 'Chặn được trang phishing chuyển tiếp mọi thứ', 'Ghi chú'],
      rows: [
        ['Mã SMS', 'có', 'không', 'Còn thua cả SIM swap; có còn hơn không, nhưng đừng dùng cho quản trị viên'],
        ['Mã từ ứng dụng (TOTP)', 'có', 'không', 'Mã được gõ vào bất cứ trang nào hỏi. Cách tính mã được dạy ở đảo Hacking'],
        ['Push: "Chấp nhận?"', 'có', 'không', 'Người ta bấm chấp nhận cho xong. **Khớp số** (number matching) và giới hạn số lần hỏi sẽ giúp ích'],
        ['Passkey hoặc khoá bảo mật (WebAuthn)', 'có', '**có**', 'Trình duyệt ký origin mà nó thật sự đang ở, nên chữ ký tạo cho tên miền khác là vô dụng'],
      ],
    },
    {
      type: 'p',
      text: 'Đây là khác biệt quan trọng nhất hiện nay: một trang **chuyển tiếp** (relay) cho nạn nhân xem trang đăng nhập thật, chuyển mật khẩu và mã đi trong vài giây, rồi giữ lại cookie phiên. Yếu tố nào người dùng gõ hay bấm chấp nhận được thì đều chuyển tiếp được. **Passkey** thì không, vì private key không bao giờ lộ ra cho người dùng hay trang web, và nội dung được ký có chứa tên miền, do trình duyệt điền nên người dùng không thể nhầm. Hãy để ý phần còn lại: nếu tài khoản vẫn khôi phục được bằng SMS thì SMS mới là độ mạnh thật của lần đăng nhập. Khôi phục tài khoản và đăng ký yếu tố mới cần được canh gác kỹ như chính việc đăng nhập.',
    },
    { type: 'heading', text: 'Step-up: đòi hỏi nhiều hơn khi rủi ro lớn hơn' },
    {
      type: 'code',
      title: 'RFC 9470: API cho biết còn thiếu gì',
      code: [
        'POST /orders/1042/refund HTTP/1.1',
        'Authorization: Bearer eyJhbGciOiJSUzI1NiIs…',
        '',
        'HTTP/1.1 401 Unauthorized',
        'WWW-Authenticate: Bearer error="insufficient_user_authentication",',
        '  error_description="A different authentication level is required",',
        '  acr_values="phr", max_age="300"',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Đòi MFA ở mọi cú bấm chỉ dạy người ta chấp nhận mà không nhìn. **Step-up authentication** giữ cho việc đọc dễ dàng và bảo vệ những hành động gây đau: hoàn tiền, đổi địa chỉ email, thêm yếu tố mới, xuất dữ liệu. Client gửi lại authorization request kèm `acr_values` và `max_age` mà API đưa cho. `acr` nêu độ mạnh của lần đăng nhập (`phr` là giá trị OIDC cho loại chống phishing), còn `auth_time` là thời điểm. Hai chi tiết hay bị bỏ sót. `acr_values` chỉ là mong muốn, nên **API phải kiểm tra các claim** trong token nhận về. Và một lần đăng nhập một lần diễn ra âm thầm sẽ tạo token mới với `auth_time` cũ: hãy kiểm tra `auth_time`, không phải `iat`.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Danh sách kiểm tra ngắn cho một luồng đăng nhập không do bạn viết',
      text: 'Dùng thư viện OIDC đã được chứng nhận, đừng tự viết các bước redirect. Nạp endpoint và khoá từ `/.well-known/openid-configuration` rồi so `issuer` trong đó với giá trị bạn đã cấu hình. Thử callback với `state` bị sửa, code dùng lại và redirect URI thừa một ký tự: cả ba phải thất bại. Cảnh báo khi refresh token bị dùng lại, và khi có yếu tố MFA mới rồi ngay sau đó là một hành động nhạy cảm.',
    },
  ],
  check: [
    {
      question: 'Kẻ tấn công gửi Linh một link tới trang đăng nhập thật, kèm code_challenge của hắn và redirect_uri=https://shop.example.evil.example/callback. Cái gì chặn được đòn này?',
      options: ['PKCE với S256, vì kẻ tấn công không biết verifier', 'Tham số state, vì ứng dụng có so sánh nó', 'So khớp chính xác redirect URI tại authorization server', 'Thời hạn access token ngắn hơn'],
      answer: 2,
      explanation: 'Kẻ tấn công là bên bắt đầu lần đăng nhập này nên tự tạo ra verifier, còn callback không hề tới ứng dụng vốn sẽ so sánh state. Chỉ authorization server mới từ chối được việc gửi code tới một địa chỉ chưa đăng ký.',
    },
    {
      question: 'Sau khi bật rotation, người dùng mở nhiều tab bị đăng xuất ngẫu nhiên. Cách sửa tốt nhất là gì?',
      options: ['Một khoảng ân hạn vài giây, và mỗi lúc chỉ một tab refresh', 'Quay lại dùng refresh token dùng lại được', 'Access token sống 24 giờ để hiếm khi phải refresh', 'Khoảng ân hạn một giờ cho chắc'],
      answer: 0,
      explanation: 'Tab thứ hai xuất trình một token vừa bị thay, trông giống hệt trộm cắp. Vài giây dung sai là đủ cho cuộc đua đó. Một giờ dung sai thì che chở luôn cả kẻ trộm, còn hai lựa chọn kia là từ bỏ lớp bảo vệ.',
    },
    {
      question: 'Một API chấp nhận mọi JWT do identity provider của bạn ký, kể cả ID token. Sai ở đâu?',
      options: ['Không sao, miễn là có kiểm tra exp', 'ID token được mã hoá nên API không đọc được', 'ID token không thể mang user id', 'ID token được gửi cho một client; không kiểm tra aud thì lần đăng nhập vào bất kỳ ứng dụng nào khác cùng provider cũng mở được API này'],
      answer: 3,
      explanation: 'Audience cho biết token dành cho ai. ID token dành cho client đã yêu cầu nó. API chỉ nên nhận access token có aud là chính nó.',
    },
    {
      question: 'Một trang phishing chuyển tiếp mọi thứ giữa nạn nhân và trang đăng nhập thật theo thời gian thực. Yếu tố thứ hai nào vẫn bảo vệ được tài khoản?',
      options: ['Mã sáu chữ số từ ứng dụng', 'Passkey', 'Thông báo push có khớp số', 'Mã SMS'],
      answer: 1,
      explanation: 'Mã và lượt chấp nhận đều chuyển tiếp được, còn khớp số chỉ cho nạn nhân thấy đúng con số mà trang chuyển tiếp hiển thị. Passkey ký origin mà trình duyệt đang ở, nên chữ ký tạo trên tên miền phishing vô giá trị trên tên miền thật.',
    },
  ],
};
