import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Ai được làm gì, trên tài nguyên nào' },
    {
      type: 'p',
      text: 'Một API gateway hỏi "người dùng này có được gọi route này không?". Một tài khoản cloud hỏi đúng câu đó hàng triệu lần mỗi giây, về con người, máy chủ, pipeline và function. **Quản lý danh tính và truy cập** (IAM) là hệ thống trả lời câu hỏi ấy: mỗi bên gọi là một **principal**, mỗi quyền được viết trong một **policy**, và mỗi lời gọi API đều được đối chiếu với các policy đó trước khi bất cứ điều gì xảy ra. Các ví dụ ở đây dùng cú pháp AWS IAM vì nó phổ biến nhất; Google Cloud, Azure và Kubernetes RBAC đi theo cùng những ý tưởng này với tên gọi khác.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Principal', definition: 'Bên thực hiện yêu cầu: một người dùng, hoặc một **role** mà một người hay một workload đã assume. Mỗi yêu cầu được ký bằng thông tin xác thực của principal, nên service biết ai đang hỏi trước khi quyết định bất cứ điều gì.' },
        { term: 'Role', definition: 'Một danh tính có quyền nhưng không có mật khẩu hay key cố định. Ai được **trust policy** của role cho phép thì assume nó và nhận thông tin xác thực tạm thời, thường có hiệu lực một giờ.' },
        { term: 'Policy', definition: 'Một tài liệu JSON gồm các **statement**. Mỗi statement có một `Effect` (`Allow` hoặc `Deny`), các `Action` mà nó bao trùm như `s3:GetObject`, và các `Resource`, gọi theo ARN, mà nó áp dụng.' },
        { term: 'Permissions boundary', definition: 'Một policy gắn vào role nhưng tự nó không cấp quyền gì. Nó đặt ra **mức tối đa**: role chỉ có thể làm những gì mà cả policy của chính nó lẫn boundary cùng cho phép.' },
        { term: 'Workload identity', definition: 'Cách để một chương trình có thông tin xác thực mà không phải lưu key: nền tảng cấp cho nó một token đã ký (trong Kubernetes là projected service-account token), và nó đổi token đó lấy thông tin xác thực ngắn hạn của một role.' },
      ],
    },
    {
      type: 'code',
      title: 'invoice-worker-access: policy của role dành cho worker xử lý hoá đơn',
      code: [
        '{',
        '  "Version": "2012-10-17",',
        '  "Statement": [',
        '    {',
        '      "Sid": "ReadIncoming",',
        '      "Effect": "Allow",',
        '      "Action": "s3:GetObject",',
        '      "Resource": "arn:aws:s3:::invoices-prod/incoming/*"',
        '    },',
        '    {',
        '      "Sid": "WriteProcessed",',
        '      "Effect": "Allow",',
        '      "Action": "s3:PutObject",',
        '      "Resource": "arn:aws:s3:::invoices-prod/processed/*"',
        '    }',
        '  ]',
        '}',
      ].join('\n'),
    },
    { type: 'heading', text: 'Một yêu cầu được đánh giá như thế nào' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Bắt đầu từ từ chối.** Mọi yêu cầu khởi đầu ở trạng thái bị từ chối. Không có gì được phép chỉ vì chưa ai cấm nó.',
        '**Tìm Deny tường minh.** Nếu bất kỳ statement nào trong bất kỳ policy nào đang áp dụng có `Effect: Deny` và khớp với action lẫn resource, câu trả lời là từ chối, bất kể những thứ khác nói cho phép.',
        '**Tìm Allow.** Nếu không, một identity policy phải có một `Allow` khớp. Nếu role có gắn permissions boundary, boundary cũng phải cho phép: quyền thực tế là phần giao của hai bên.',
        '**Không tìm thấy Allow: implicit deny.** Bên gọi nhận 403 `AccessDenied`. Tài khoản thật còn có thêm các lớp khác (SCP của organization, resource policy như bucket policy, session policy), nhưng mỗi lớp chỉ có thể thu hẹp kết quả hoặc, với resource policy, thêm một Allow; một Deny khớp ở bất cứ đâu vẫn thắng.',
      ],
    },
    {
      type: 'table',
      head: ['', 'Explicit deny', 'Implicit deny', 'Allow'],
      rows: [
        ['Chuyện gì đã xảy ra', 'Có một statement `Deny` khớp', 'Không có `Allow` nào khớp (trong policy, hoặc trong boundary)', 'Có `Allow` khớp, boundary đồng ý, không gì từ chối'],
        ['Câu trả lời', '403 AccessDenied', '403 AccessDenied', '200, 204, …'],
        ['Muốn thay đổi thì làm gì', 'Thu hẹp hoặc gỡ Deny; thêm Allow không bao giờ giúp được', 'Thêm Allow còn thiếu, vào đúng lớp đang thiếu nó', '—'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Ký tự đại diện là nơi đặc quyền bị leo thang',
      text: '`"Action": "*"` cùng `"Resource": "*"` là toàn quyền kiểm soát tài khoản. Ngay cả ký tự đại diện hẹp hơn cũng có thể nguy hiểm: `s3:*` bao gồm cả `s3:DeleteObject` và `s3:PutBucketPolicy`, còn một role được gọi `iam:CreateAccessKey`, `iam:AttachRolePolicy` hay `iam:PassRole` thường có thể tự biến mình, hoặc một danh tính mới, thành quản trị viên. Gần như không nên cấp action IAM cho ai cả.',
    },
    { type: 'heading', text: 'Máy móc cũng cần danh tính' },
    {
      type: 'sequence',
      title: 'Một pod có thông tin xác thực mà không cần lưu key',
      actors: ['kubelet', 'pod', 'STS', 'S3'],
      messages: [
        { from: 0, to: 1, label: 'projected service-account token (JWT)', note: 'sub = system:serviceaccount:billing:invoice-worker' },
        { from: 1, to: 2, label: 'AssumeRoleWithWebIdentity', note: 'trust policy kiểm tra iss, sub và aud' },
        { from: 2, to: 1, label: 'thông tin xác thực tạm thời, hiệu lực 1 giờ' },
        { from: 1, to: 3, label: 'GetObject, ký bằng SigV4' },
        { from: 3, to: 1, label: '200, hoặc 403 AccessDenied' },
      ],
    },
    { type: 'heading', text: 'Đặc quyền tối thiểu trong thực tế' },
    {
      type: 'list',
      items: [
        '**Bắt đầu từ con số không rồi thêm dần.** Chỉ cấp những action mà workload thực sự cần, không cấp những action mà một ngày nào đó nó có thể cần. Gỡ một quyền về sau khó hơn nhiều so với việc không bao giờ cấp nó.',
        '**Giới hạn resource, không chỉ action.** `s3:GetObject` trên `invoices-prod/incoming/*` là một lời hứa khác hẳn `s3:GetObject` trên `*`, thứ đọc được mọi bucket trong tài khoản.',
        '**Mỗi workload một role.** Khi hai service dùng chung một role, mỗi bên nhận luôn quyền của bên kia, và audit log không còn phân biệt được chúng.',
        '**Ưu tiên thông tin xác thực ngắn hạn.** Role và workload identity cấp key hết hạn sau một giờ. Một access key dài hạn nằm trong biến môi trường hay trong image thì còn hiệu lực cho đến khi có người phát hiện nó bị lộ.',
        '**Đặt hàng rào phía trên các policy.** Deny tường minh và permissions boundary, do nhóm bảo mật quản lý, giới hạn những gì bất kỳ role nào có thể trở thành, kể cả khi có người gắn nhầm một policy quá rộng.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Kiểm toán rồi cắt bớt',
      text: 'Mọi lời gọi API, dù được phép hay bị từ chối, đều được ghi vào audit log (AWS CloudTrail, GCP Cloud Audit Logs) kèm principal, action, resource và `errorCode`. So sánh những gì một role được phép làm với những gì nó thực sự đã làm trong 90 ngày qua là cách đáng tin cậy nhất để tìm ra các quyền cần gỡ bỏ.',
    },
  ],
  check: [
    {
      question: 'Một role có một policy cho phép s3:Get* trên arn:aws:s3:::invoices-prod/* và một policy khác từ chối s3:* trên arn:aws:s3:::invoices-prod/payroll/*. Nó yêu cầu GetObject trên invoices-prod/payroll/2026-12.csv. Chuyện gì xảy ra?',
      options: [
        'Được phép, vì action cụ thể hơn là s3:Get* thắng s3:*.',
        'Được phép, vì các policy được đánh giá theo thứ tự chúng được gắn vào.',
        'Bị từ chối, vì một Deny tường minh khớp sẽ thắng mọi Allow.',
        'Bị từ chối, nhưng chỉ khi không có policy nào khác cũng cho phép nó.',
      ],
      answer: 2,
      explanation: 'IAM không có khái niệm độ cụ thể hay thứ tự. Một khi statement Deny khớp với action và resource, yêu cầu bị từ chối, bất kể có bao nhiêu Allow cũng khớp.',
    },
    {
      question: 'Policy của một role cho phép s3:PutObject trên reports-prod/exports/*. Permissions boundary của nó chỉ cho phép s3:GetObject trên reports-prod/raw/*. Một lệnh PutObject lên reports-prod/exports/today.csv sẽ ra sao?',
      options: [
        'Implicit deny: boundary không cho phép nó, và quyền thực tế là phần giao của hai bên.',
        'Được phép: boundary chỉ giới hạn những action mà nó nhắc tới.',
        'Explicit deny: boundary chứa một Deny ẩn cho mọi thứ nó không liệt kê.',
        'Được phép, miễn là role được gắn thêm AdministratorAccess.',
      ],
      answer: 0,
      explanation: 'Một yêu cầu phải được cả identity policy lẫn boundary cho phép. Boundary không chứa Deny nào; nó chỉ đơn giản là không cho phép lệnh ghi, nên kết quả là implicit deny. Thêm quyền vào identity policy, kể cả AdministratorAccess, cũng không vượt qua được boundary.',
    },
    {
      question: 'Đâu là cách tốt nhất để cho một pod trong Kubernetes truy cập một bucket S3?',
      options: [
        'Tạo một IAM user và đặt access key của nó vào một Kubernetes Secret.',
        'Đóng gói sẵn access key vào container image để lúc nào cũng có.',
        'Cấp cho instance role của node quyền truy cập bucket, để mọi pod trên node đều dùng được.',
        'Để pod đổi projected service-account token của nó lấy thông tin xác thực của một role có trust policy chỉ đích danh service account đó.',
      ],
      answer: 3,
      explanation: 'Workload identity cấp cho pod thông tin xác thực hết hạn trong vòng một giờ, gắn với đúng một service account. Key được lưu sẵn thì sống cho đến khi có người xoay vòng nó, còn role của node thì được dùng chung bởi mọi pod chạy trên node đó.',
    },
    {
      question: 'Một role có Allow * trên *. Vì sao đó là vấn đề, khi mọi thứ vẫn chạy?',
      options: [
        'Nó chậm hơn, vì bộ đánh giá phải kiểm tra mọi service.',
        'Ai chiếm được quyền kiểm soát workload thì chiếm được cả tài khoản, kể cả chính IAM.',
        'Không phải vấn đề, miễn là role chỉ được assume bởi một pod.',
        'Ký tự đại diện không hợp lệ trong phần Action.',
      ],
      answer: 1,
      explanation: 'Quyền hạn chính là thứ kẻ tấn công thừa hưởng. Một lỗi trong worker xử lý hoá đơn, tệ nhất, chỉ nên làm lộ hoá đơn; với Allow * trên *, nó có thể xoá dữ liệu, tạo user và key, và khoá luôn chủ sở hữu ở bên ngoài.',
    },
  ],
};
