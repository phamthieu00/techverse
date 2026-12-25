import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một danh tính, nhiều hệ thống' },
    {
      type: 'p',
      text: 'Một công ty có sáu mươi ứng dụng, mỗi ứng dụng một mật khẩu, thì có sáu mươi chỗ để quên khi có người nghỉ việc. **Liên kết danh tính** (federation) dồn việc đăng nhập về một **identity provider** (IdP). Mọi hệ thống khác, gọi là **service provider** (SP) hay relying party, thôi kiểm tra mật khẩu và thay vào đó tin các bản khai có chữ ký của IdP. **Đăng nhập một lần** (SSO) là phần mọi người nhìn thấy: đăng nhập một lần, mở được tất cả. Cái công ty được là một nơi để bắt buộc MFA, một nơi để tắt tài khoản, và một nhật ký. Công ty cũng nhận thêm một hệ thống mà khi nó sập hay bị chiếm thì mọi nơi đều chịu ảnh hưởng, và nửa sau bài học nói về chuyện đó.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Assertion', definition: 'Bản khai có chữ ký của IdP về một người dùng. Trong SAML là một tài liệu XML, trong OIDC là ID token (một JWT).' },
        { term: 'Trust', definition: 'Cấu hình ở bên nhận: chấp nhận chữ ký của ai, cho audience nào, và các claim được phép trở thành gì ở đây.' },
        { term: 'JIT provisioning', definition: 'Just-in-time: ứng dụng tạo tài khoản khi ai đó đăng nhập lần đầu. Đừng nhầm với JIT **access**, tức là quyền tạm thời.' },
        { term: 'SCIM', definition: 'System for Cross-domain Identity Management (RFC 7643 và 7644): một REST API để IdP tạo, sửa và ngừng kích hoạt người dùng cùng nhóm trong các ứng dụng.' },
        { term: 'Tài khoản break-glass', definition: 'Tài khoản khẩn cấp vẫn dùng được khi liên kết danh tính hỏng. Được niêm phong, được diễn tập, và báo động ầm ĩ khi có người dùng.' },
      ],
    },
    { type: 'heading', text: 'SAML ở mức phác thảo' },
    {
      type: 'p',
      text: 'SAML 2.0 ra đời năm 2005 và vẫn đang kết nối phần lớn phần mềm doanh nghiệp. Trình duyệt mang mọi thông điệp: ứng dụng gửi `AuthnRequest`, IdP xác thực người dùng rồi trả về một trang tự POST `SAMLResponse` có chữ ký tới URL **Assertion Consumer Service** (ACS) của ứng dụng. Bạn hiếm khi viết mã SAML, và cũng không nên, vì kiểm tra chữ ký XML cho đúng khó có tiếng. Nhưng bạn sẽ thường xuyên phải gỡ lỗi một cấu hình trust, nên cần đọc được một assertion.',
    },
    {
      type: 'code',
      title: 'Những phần có tính quyết định trong một assertion',
      code: [
        '<saml:Assertion ID="_a91c" IssueInstant="2026-12-21T09:00:00Z">',
        '  <saml:Issuer>https://idp.shop.example</saml:Issuer>',
        '  <ds:Signature>…</ds:Signature>',
        '  <saml:Subject>',
        '    <saml:NameID>linh@shop.example</saml:NameID>',
        '    <saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">',
        '      <saml:SubjectConfirmationData InResponseTo="_r7f3"',
        '          Recipient="https://reports.example/saml/acs" NotOnOrAfter="2026-12-21T09:05:00Z"/>',
        '    </saml:SubjectConfirmation>',
        '  </saml:Subject>',
        '  <saml:Conditions NotBefore="2026-12-21T09:00:00Z" NotOnOrAfter="2026-12-21T09:05:00Z">',
        '    <saml:AudienceRestriction><saml:Audience>https://reports.example/saml</saml:Audience></saml:AudienceRestriction>',
        '  </saml:Conditions>',
        '  <saml:AttributeStatement>',
        '    <saml:Attribute Name="groups"><saml:AttributeValue>finance-readers</saml:AttributeValue></saml:Attribute>',
        '  </saml:AttributeStatement>',
        '</saml:Assertion>',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Kiểm tra', 'Nếu bỏ qua', 'Thường hỏng vì sao'],
      rows: [
        ['Chữ ký bao trùm đúng assertion **này**', 'Signature wrapping: một assertion đã ký và một cái giả nằm chung tài liệu, còn mã lại đọc cái giả', 'IdP đổi chứng chỉ ký mà không ai nhập chứng chỉ mới'],
        ['Audience là ứng dụng này', 'Assertion cấp cho ứng dụng khác trong công ty mở được ứng dụng của bạn', 'Entity ID có hay không có dấu gạch chéo cuối'],
        ['`NotBefore` và `NotOnOrAfter`', 'Một response bị chép lại dùng được mãi mãi', '**Lệch đồng hồ** (clock skew): server chậm một phút, nên assertion "chưa có hiệu lực"'],
        ['`InResponseTo`, và mỗi ID chỉ dùng một lần', 'Replay, và login CSRF', 'Đăng nhập do IdP khởi xướng, vốn không có yêu cầu nào để đối chiếu'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Lỗi đồng hồ đến theo từng đợt',
      text: 'Khi một số người gặp "assertion is not yet valid" và thử lại thì được, hãy xem đồng hồ trước khi xem chứng chỉ: chạy `chronyc tracking` trên server của ứng dụng. Cho phép lệch một hai phút, không hơn, vì dung sai cũng kéo dài tuổi thọ của một assertion bị chép lại. Hãy sửa việc đồng bộ thời gian thay vì tăng dung sai.',
    },
    { type: 'heading', text: 'Cùng ý tưởng đó với OIDC' },
    {
      type: 'p',
      text: 'Liên kết danh tính bằng OIDC thay XML bằng JWT, và thay phần metadata chép tay bằng một tài liệu khám phá: ứng dụng đọc `/.well-known/openid-configuration` rồi lấy khoá hiện hành từ `jwks_uri`, nên đổi khoá không cần mở ticket. Bản thân việc đăng nhập là luồng code đã học ở Cổng gác Danh tính. Với ứng dụng mới, hãy ưu tiên OIDC. Ở cả hai giao thức, hãy nhận diện con người bằng một id ổn định chứ không phải địa chỉ email: địa chỉ có thể đổi, và có thể được cấp lại cho người kế tiếp trùng tên.',
    },
    { type: 'heading', text: 'Nhóm trở thành role, và cũng phải thôi là role' },
    {
      type: 'p',
      text: 'IdP biết Minh thuộc `platform-team`; chỉ ứng dụng mới biết `platform-admin` nghĩa là gì. Phần **ánh xạ** giữa hai bên nên nằm trong version control và nên thật nhàm chán: một nhóm, một role, không lồng nhau bất ngờ. Có hai lỗi hay gặp. Nếu ánh xạ chỉ biết **thêm** role lúc đăng nhập, người chuyển đội hai lần sẽ có quyền của ba đội. Các nhóm trong token phải thay thế những gì đang lưu, không phải nối thêm vào. Và nếu một nhóm thiếu hoặc lạ được đưa về role mặc định, thì mặc định đó phải là "không có gì".',
    },
    { type: 'heading', text: 'Rời đi khó hơn gia nhập' },
    {
      type: 'p',
      text: 'Một đồng nghiệp mới không đăng nhập được sẽ báo bạn trong năm phút. Một đồng nghiệp cũ vẫn đăng nhập được thì không. Khi tài khoản bị khoá ở IdP, không lần đăng nhập **mới** nào thành công. Nhưng mỗi ứng dụng đã cấp cho trình duyệt một phiên của riêng nó, và nhiều ứng dụng còn phát API token cá nhân, SSH key và refresh token, những thứ không bao giờ đi qua IdP nữa. Nếu tài khoản chỉ được tạo lúc đăng nhập, ứng dụng sẽ không bao giờ hay biết: không có lần đăng nhập nào dùng để nói lời tạm biệt.',
    },
    {
      type: 'code',
      title: 'SCIM: IdP gửi gì khi có người nghỉ việc',
      code: [
        'PATCH /scim/v2/Users/8f3a21 HTTP/1.1',
        'Authorization: Bearer …',
        'Content-Type: application/scim+json',
        '',
        '{ "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],',
        '  "Operations": [{ "op": "replace", "path": "active", "value": false }] }',
        '',
        '# Việc handler của bạn phải làm, và nhiều handler không làm:',
        '#   1. từ chối đăng nhập mới       2. xoá các phiên đang mở',
        '#   3. thu hồi API token, refresh token, SSH key, webhook của người đó',
        '#   4. giữ lại bản ghi: nhật ký kiểm toán và job định kỳ còn trỏ tới nó',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Nó không tức thì.** IdP đẩy thay đổi theo chu kỳ; Microsoft Entra ID ghi trong tài liệu là khoảng 40 phút với ứng dụng tuỳ chỉnh. Với trường hợp sa thải, hãy có sẵn một nút đóng phiên ngay lập tức, hoặc nhận các sự kiện **Shared Signals** của OpenID (CAEP), loại báo ngay khi một phiên bị thu hồi.',
        '**Ngừng kích hoạt, đừng xoá.** Xoá bản ghi sẽ làm mất cái tên đứng sau nhật ký kiểm toán cũ và kéo theo cả báo cáo lẫn pipeline. Hãy chuyển quyền sở hữu trước, và chỉ xoá sau thời hạn lưu giữ.',
        '**Tìm những tài khoản mà SCIM không thấy.** Tài khoản dùng chung, quản trị viên cục bộ, một tài khoản cloud cá nhân trả bằng thẻ, một deploy key trên laptop của ai đó. Mỗi quý, so danh sách người dùng của từng ứng dụng với IdP.',
        '**Hãy thử nó.** Mỗi tháng khoá một người dùng thử nghiệm rồi dùng lại cookie phiên cũ và API token cũ. Đó là bằng chứng duy nhất rằng bước 2 và bước 3 có tồn tại.',
      ],
    },
    { type: 'heading', text: 'Quyền đến đúng lúc, và một cánh cửa không cần IdP' },
    {
      type: 'p',
      text: 'Một quản trị viên chỉ cần quyền quản trị vài giờ mỗi tuần. Với **just-in-time access**, role thường trực chỉ là role bình thường, còn việc nâng quyền phải có lý do, được phê duyệt (hoặc tự động duyệt cho người trực), được ghi log và bị gỡ sau vài giờ. Một phiên bị đánh cắp vào bất kỳ lúc nào khác sẽ kém giá trị hơn nhiều. Thời lượng phải đủ cho công việc thật dài nhất: nếu nó hết giữa lúc migration, mọi người sẽ lại đòi quyền vĩnh viễn, và họ sẽ được cấp.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Break-glass: hai tài khoản, cục bộ, ầm ĩ',
      text: 'Nếu bảng điều khiển chỉ tin IdP, thì khi IdP sập bạn bị khoá ngoài đúng công cụ cần để sửa nó. Hãy giữ hai tài khoản **cục bộ** không đi qua liên kết danh tính hay conditional access, mỗi tài khoản một khoá phần cứng riêng, cất ở hai nơi khác nhau. Mọi lần đăng nhập đều báo động. Diễn tập hai lần mỗi năm, vì chiếc phong bì niêm phong không ai mở từ 2023 thường chứa một chiếc khoá đã hết hạn.',
    },
    { type: 'heading', text: 'Liên kết danh tính cho workload: CI không cần khoá lưu sẵn' },
    {
      type: 'p',
      text: 'Một access key của cloud nằm trong cấu hình CI là thông tin xác thực vĩnh viễn mà mọi workflow, và mọi action bị cài mã độc trong workflow, đều đọc được. **Workload identity federation** loại bỏ nó. Nền tảng CI ký một OIDC token mô tả job đang chạy, và cloud đổi token đó lấy thông tin xác thực sống một giờ. Bài học đầu tiên đã cho xem cùng cách trao đổi này với một pod trong Kubernetes. Có một khác biệt quan trọng: cluster là bên cấp token của riêng bạn, còn một nền tảng CI công cộng thì ký cho **mọi** khách hàng của nó. Chữ ký chỉ chứng minh "một job trên nền tảng này". Nó có phải job **của bạn** hay không là do điều kiện trên `sub` quyết định, và không gì khác.',
    },
    {
      type: 'table',
      head: ['Điều kiện trên `sub` (GitHub Actions)', 'Ai assume được role'],
      rows: [
        ['không có, hoặc `repo:*`', 'Mọi repository trên nền tảng. Lỗi này vẫn liên tục được tìm thấy trong các tài khoản thật'],
        ['`StringLike` `repo:shop-example*`', 'Cả `shop-example-labs`, một tổ chức mà người lạ vừa đăng ký sáng nay'],
        ['`StringLike` `repo:shop-example/*`', 'Mọi repository, branch và pull request nội bộ repository trong tổ chức của bạn'],
        ['`StringEquals` `repo:shop-example/orders-app:ref:refs/heads/main`', 'Các job trên `main`, trừ khi job có khai báo environment'],
        ['`StringEquals` `repo:shop-example/orders-app:environment:production`', 'Các job dùng environment đó, theo đúng quy tắc của environment'],
      ],
    },
    {
      type: 'p',
      text: 'Hình dạng của subject rất đáng nắm. Nếu job khai báo **environment** thì environment thay chỗ branch trong `sub`, vì vậy phải bảo vệ chính environment: bắt buộc người duyệt, chỉ cho branch được bảo vệ. Và tên có thể bị dùng lại. Khi một tổ chức đổi tên hoặc bị xoá, người khác đăng ký được tên cũ và tạo ra đúng subject cũ. Vì lý do đó GitHub đưa ra **subject bất biến** (immutable subject) cho repository tạo sau ngày 15/7/2026, ví dụ `repo:shop-example@8812034/payments-app@991204417:ref:refs/heads/main`; repository cũ hơn có thể chủ động bật, và việc đổi tên hay chuyển quyền sở hữu sau ngày đó cũng chuyển nó sang định dạng mới, nên phải cập nhật trust policy cùng lúc. Nếu bạn có cả hai loại, policy cần cả hai định dạng, mỗi cái viết ra đầy đủ.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Cần theo dõi gì khi hệ thống đã chạy',
      text: 'Hãy cảnh báo khi có `AssumeRoleWithWebIdentity` với một subject chưa từng thấy, khi tài khoản break-glass đăng nhập, khi phần cấu hình liên kết danh tính có thêm chứng chỉ hay identity provider mới được tin cậy (kẻ tấn công có quyền quản trị sẽ thêm cái của mình để quay lại sau), và theo ngày hết hạn của mọi chứng chỉ ký SAML.',
    },
  ],
  check: [
    {
      question: 'Tài khoản của Linh bị khoá ở identity provider lúc 17:00. Lúc 18:00, API token cá nhân của cô cho ứng dụng báo cáo vẫn dùng được. Vì sao?',
      options: ['Identity provider cần một ngày để khoá tài khoản', 'API token do identity provider ký và có hiệu lực tới khi nó đổi khoá', 'Ứng dụng tự cấp token và không bao giờ hỏi lại identity provider về nó; phải có thứ gì đó báo cho ứng dụng, và ứng dụng phải thu hồi', 'Assertion SAML có hiệu lực 24 giờ'],
      answer: 2,
      explanation: 'Khoá tài khoản chỉ chặn đăng nhập mới. Phiên và token do ứng dụng cấp sống theo luật của ứng dụng, cho tới khi nó được báo qua SCIM hay một sự kiện, và thật sự hành động.',
    },
    {
      question: 'Một role deploy tin token có StringLike sub = "repo:shop-example*". Ai assume được nó?',
      options: ['Chỉ các repository của tổ chức shop-example', 'Cả mọi tổ chức có tên bắt đầu bằng shop-example, kể cả cái mà người lạ đăng ký hôm nay', 'Không ai, vì trust policy không cho dùng wildcard', 'Chỉ branch main của từng repository trong shop-example'],
      answer: 1,
      explanation: 'Wildcard bắt đầu ngay sau tên, nên shop-example-labs cũng khớp. Token của người lạ là thật: nền tảng ký cho mọi khách hàng.',
    },
    {
      question: 'Một số người thấy "assertion is not yet valid" trong khoảng một phút, rồi lại vào được. Bạn kiểm tra gì trước?',
      options: ['Đồng hồ của server ứng dụng', 'Chứng chỉ ký của identity provider', 'Phần ánh xạ nhóm sang role', 'Audience của assertion'],
      answer: 0,
      explanation: 'Sai chứng chỉ hay sai audience thì lần nào cũng hỏng. Một lỗi tự khỏi sau chốc lát nghĩa là server bên nhận tưởng rằng bây giờ sớm hơn thực tế.',
    },
    {
      question: 'Thế nào là một tài khoản break-glass tốt cho bảng điều khiển cloud?',
      options: ['Một mật khẩu dùng chung trong nhóm chat để ai cũng tìm thấy', 'Một nhóm có quyền quản trị trong identity provider', 'Tài khoản quản trị cá nhân của kỹ sư thâm niên nhất', 'Một tài khoản cục bộ nằm ngoài liên kết danh tính, có khoá phần cứng, báo động mỗi lần dùng và được diễn tập đều đặn'],
      answer: 3,
      explanation: 'Tài khoản này dành cho ngày liên kết danh tính hỏng, nên không được phụ thuộc vào nó. Báo động giữ cho nó không biến thành cửa sau tiện lợi, còn diễn tập cho thấy nó vẫn dùng được.',
    },
  ],
};
