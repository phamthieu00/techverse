import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Lời gọi nào cũng được ký, lời gọi nào cũng bị xét' },
    {
      type: 'p',
      text: 'Mọi thứ trên cloud đều là một lời gọi API: khởi động máy chủ, đọc một file, xoá một cơ sở dữ liệu. Mỗi lời gọi được ký bằng một key thuộc về một **principal**, và trước khi dịch vụ làm bất cứ điều gì, IAM (Identity and Access Management) quyết định principal đó có được thực hiện **action** đó trên **resource** đó hay không. Không có "vùng bên trong" nào được tin cậy mặc định: yêu cầu từ chính máy chủ của bạn cũng bị xét y hệt yêu cầu từ laptop của bạn.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Account (tài khoản)', definition: 'Nơi chứa tài nguyên, đồng thời là ranh giới tính tiền và cô lập. Phần lớn tổ chức dùng nhiều tài khoản, chẳng hạn mỗi môi trường một tài khoản.' },
        { term: 'Principal', definition: 'Bên đang gọi: một IAM user, một role session, hoặc một dịch vụ AWS hành động thay bạn.' },
        { term: 'IAM role', definition: 'Một danh tính có quyền hạn nhưng không có mật khẩu hay key dài hạn. Người hoặc dịch vụ nào đó assume nó và nhận về thông tin xác thực tạm thời.' },
        { term: 'Policy', definition: 'Một tài liệu JSON gồm các statement, mỗi statement có Effect (Allow hoặc Deny), Action, Resource và Condition tuỳ chọn.' },
        { term: 'ARN', definition: 'Amazon Resource Name, tên duy nhất toàn cầu của một tài nguyên, ví dụ `arn:aws:s3:::techverse-reports/exports/2026-12.csv`.' },
        { term: 'STS', definition: 'Security Token Service: đổi việc assume một role lấy access key, secret và session token có hạn dùng, thường trong vòng một giờ.' },
      ],
    },
    { type: 'heading', text: 'Đọc một policy như thế nào' },
    {
      type: 'code',
      title: 'Identity policy cho một ứng dụng đọc và ghi hoá đơn',
      code: [
        '{',
        '  "Version": "2012-10-17",',
        '  "Statement": [',
        '    {',
        '      "Sid": "Invoices",',
        '      "Effect": "Allow",',
        '      "Action": ["s3:GetObject", "s3:PutObject"],',
        '      "Resource": "arn:aws:s3:::techverse-invoices/*"',
        '    }',
        '  ]',
        '}',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Action có dạng `service:Operation` và không phân biệt hoa thường; resource là ARN và có phân biệt hoa thường. Cả hai đều nhận wildcard `*` và `?`. Hãy để ý sự khác nhau giữa một bucket, `arn:aws:s3:::techverse-invoices`, và các object bên trong nó, `arn:aws:s3:::techverse-invoices/*`: một số action như `s3:ListBucket` hay `s3:PutBucketPolicy` tác động lên bucket, còn `s3:GetObject` tác động lên object. **Condition** thu hẹp statement thêm nữa, chẳng hạn chỉ áp dụng cho yêu cầu đi qua TLS hoặc cho principal mang một tag nhất định.',
    },
    { type: 'heading', text: 'Logic đánh giá' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Mọi yêu cầu khởi đầu ở trạng thái bị từ chối. Đây là **implicit deny** (từ chối ngầm định).',
        'Tất cả policy liên quan được gom lại: identity policy của bên gọi, policy của chính tài nguyên, và các hàng rào như service control policy và permissions boundary.',
        'Nếu bất kỳ statement nào áp dụng ghi **Deny**, câu trả lời là từ chối. Không gì vượt qua được một explicit deny.',
        'Các hàng rào cũng phải cho phép action đó: một service control policy hay permissions boundary không nhắc tới nó thì nó vẫn bị implicit deny.',
        'Ngoài các trường hợp trên, nếu một identity policy hoặc resource policy ghi **Allow**, yêu cầu được chấp nhận. Nếu không có gì cho phép, implicit deny giữ nguyên.',
      ],
    },
    {
      type: 'stack',
      title: 'Policy đến từ đâu, từ ngoài vào trong',
      layers: [
        { label: 'Service control policy (SCP)', detail: 'Do tổ chức đặt. Giới hạn những gì mọi principal trong một tài khoản được làm; không cấp quyền gì.', tone: 'muted' },
        { label: 'Permissions boundary', detail: 'Đặt trên một user hoặc role. Mức tối đa nó được phép làm; không cấp quyền gì.', tone: 'warn' },
        { label: 'Identity-based policy', detail: 'Gắn vào user, group hoặc role. Cấp những gì principal đó được làm.', tone: 'primary' },
        { label: 'Resource-based policy', detail: 'Gắn vào bucket, queue hoặc key. Cho phép hay chặn ai được đụng tới tài nguyên này.', tone: 'accent' },
      ],
    },
    {
      type: 'table',
      head: ['Loại policy', 'Gắn vào', 'Cấp quyền được', 'Chặn được'],
      rows: [
        ['Identity-based', 'User, group, role', 'Có', 'Có'],
        ['Resource-based', 'Bucket, queue, KMS key…', 'Có', 'Có'],
        ['Permissions boundary', 'User hoặc role', 'Không, chỉ giới hạn', 'Có'],
        ['Service control policy', 'Tổ chức, OU, tài khoản', 'Không, chỉ giới hạn', 'Có'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Không thể dùng allow để thắng deny',
      text: 'Khi một yêu cầu thất bại với AccessDenied, thêm statement Allow, hay thậm chí gắn `AdministratorAccess`, cũng vô ích nếu có một Deny áp dụng. Hãy đọc thông báo lỗi tới cuối: AWS cho biết deny đó là **explicit** và nằm trong loại policy nào, hay là **không** policy nào cho phép action đó.',
    },
    {
      type: 'sequence',
      title: 'Một ứng dụng chạy bằng role, từ lúc lấy thông tin xác thực tới lúc có quyết định',
      actors: ['Ứng dụng', 'STS', 'S3', 'IAM'],
      messages: [
        { from: 0, to: 1, label: 'AssumeRole orders-app' },
        { from: 1, to: 0, label: 'Key ASIA…, secret, session token', note: 'hết hạn sau 1 giờ' },
        { from: 0, to: 2, label: 'GetObject, ký bằng SigV4' },
        { from: 2, to: 3, label: 'principal, action, resource, ngữ cảnh' },
        { from: 3, to: 2, label: 'Allow hoặc Deny' },
        { from: 2, to: 0, label: '200 OK hoặc 403 AccessDenied' },
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Quyền tối thiểu, và ai chịu trách nhiệm về nó',
      text: 'Theo **mô hình trách nhiệm chung** (shared responsibility model), AWS bảo vệ phần cứng, hypervisor và bản thân dịch vụ IAM; còn policy của bạn cho phép những gì là trách nhiệm của bạn. Hãy ưu tiên role thay vì user có access key, chỉ cấp đúng những action trên đúng những ARN mà workload cần, và dùng statement Deny cho các hàng rào phải đứng vững bất kể sau này ai cấp thêm quyền gì.',
    },
  ],
  check: [
    {
      question: 'Identity policy của một role cho phép `s3:*` trên một bucket. Bucket policy có một statement chặn `s3:DeleteObject` khi không có MFA. Role đó, không dùng MFA, gọi DeleteObject. Điều gì xảy ra?',
      options: [
        'Được phép, vì identity policy cụ thể hơn về role.',
        'Bị từ chối, vì explicit deny thắng mọi allow.',
        'Được phép, vì `s3:*` bao gồm DeleteObject.',
        'Tuỳ policy nào được gắn sau cùng.',
      ],
      answer: 1,
      explanation: 'Mọi policy áp dụng được đánh giá cùng lúc và thứ tự không quan trọng. Chỉ cần một Deny khớp ở bất kỳ đâu là việc đánh giá kết thúc với kết quả từ chối.',
    },
    {
      question: 'Không policy nào nhắc tới bucket payroll. Một role gọi GetObject trên một object trong đó. Kết quả là gì?',
      options: [
        'Được phép, vì không có gì chặn.',
        'Được phép với các role trong cùng tài khoản.',
        'Bị từ chối: mọi yêu cầu khởi đầu là bị từ chối và không gì cho phép nó.',
        'Chỉ bị từ chối nếu bucket bật Block Public Access.',
      ],
      answer: 2,
      explanation: 'IAM mặc định là từ chối. Không có Allow nào từ một policy áp dụng thì implicit deny giữ nguyên; không ai cần viết Deny cho chuyện đó.',
    },
    {
      question: 'Permissions boundary của một role chỉ cho phép `s3:GetObject`. Identity policy của nó cho phép `s3:*`. Role làm được những action nào?',
      options: [
        'Toàn bộ S3, vì identity policy cấp quyền đó.',
        'Chỉ s3:GetObject: quyền thực tế là phần mà cả hai cùng cho phép.',
        'Không gì cả, vì hai policy mâu thuẫn nhau.',
        'Mọi thứ trừ s3:GetObject.',
      ],
      answer: 1,
      explanation: 'Boundary không bao giờ cấp quyền; nó đặt mức trần cho những gì identity policy có thể cấp. Role nhận được phần giao của hai policy.',
    },
    {
      question: 'Policy nào cho role đọc được object nhưng không liệt kê được chúng và không sửa được bucket policy?',
      options: [
        '`s3:*` trên `arn:aws:s3:::techverse-invoices/*`',
        '`s3:GetObject` trên `arn:aws:s3:::techverse-invoices`',
        '`s3:GetObject` trên `arn:aws:s3:::techverse-invoices/*`',
        '`s3:Get*` trên `*`',
      ],
      answer: 2,
      explanation: 'GetObject tác động lên ARN của object, vốn kết thúc bằng `/key`, nên resource cần có `/*`. Riêng ARN của bucket không khớp object nào, `s3:*` thì cho phép cả DeleteObject, còn `s3:Get*` trên `*` với tới mọi bucket trong tài khoản.',
    },
  ],
};
