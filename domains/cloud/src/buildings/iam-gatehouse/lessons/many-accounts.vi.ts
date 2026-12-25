import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Mọi thứ nằm ở đâu, và ai trông coi' },
    {
      type: 'p',
      text: 'Bài nhập môn xét một yêu cầu bên trong một tài khoản. Các công ty ngoài đời dùng hàng chục tài khoản, và phần lớn vấn đề quyền hạn khó nhằn xảy ra ở biên giới giữa hai tài khoản. Trước khi nói tới policy, hãy xem bản đồ. AWS được chia thành các **Region**, chẳng hạn `eu-west-1` ở Ireland: những nơi tách biệt, mỗi nơi có bản riêng của gần như mọi dịch vụ. Một Region gồm nhiều **Availability Zone** (AZ), mỗi AZ là một hoặc vài trung tâm dữ liệu có nguồn điện, làm mát và mạng riêng, đủ gần nhau để sao chép dữ liệu trong vài mili giây và đủ xa để một vụ cháy hay trận lụt khó hạ gục hai nơi cùng lúc. Bạn sống sót khi mất một trung tâm dữ liệu nhờ dùng nhiều AZ, còn muốn sống sót khi mất cả Region thì phải có kế hoạch cho Region thứ hai.',
    },
    {
      type: 'code',
      title: 'Cùng một chữ cái có thể là một toà nhà khác',
      code: [
        '$ aws ec2 describe-availability-zones --region eu-west-1 \\',
        '    --query "AvailabilityZones[].[ZoneName,ZoneId]" --output text',
        'eu-west-1a   euw1-az3',
        'eu-west-1b   euw1-az1',
        'eu-west-1c   euw1-az2',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Ở các Region lâu đời như `eu-west-1` và `us-east-1`, mỗi tài khoản tạo trước tháng 11/2025 có một cách ánh xạ chữ cái sang zone riêng, để những khách hàng cùng chọn "a" không dồn hết vào một toà nhà. Khi hai tài khoản cần thống nhất về một zone, để chia sẻ subnet hay tránh lưu lượng xuyên zone, hãy so **zone ID** (`euw1-az1`), đừng bao giờ so chữ cái. Một số ít dịch vụ không thuộc Region nào: IAM, Organizations, Route 53 và CloudFront có một control plane cho cả thế giới, điều sẽ trở nên quan trọng ngay khi bạn viết hàng rào theo Region.',
    },
    {
      type: 'table',
      head: ['Theo mô hình trách nhiệm chung', 'AWS lo', 'Bạn lo'],
      rows: [
        ['EC2', 'Toà nhà, phần cứng, hypervisor', 'Hệ điều hành khách và bản vá của nó, luật tường lửa, dữ liệu, IAM'],
        ['RDS', 'Những thứ trên, cùng hệ điều hành và bản vá cơ sở dữ liệu mà bạn lên lịch', 'Schema, người dùng, tham số, ai kết nối tới được, dữ liệu'],
        ['S3', 'Những thứ trên, cùng độ bền và toàn bộ dịch vụ lưu trữ', 'Bucket policy, lựa chọn mã hoá, thứ bạn đặt vào đó'],
        ['Dịch vụ bất kỳ', 'IAM đánh giá policy cho đúng', 'Policy của bạn viết gì'],
      ],
    },
    { type: 'heading', text: 'Vì sao một tài khoản là không đủ' },
    {
      type: 'p',
      text: 'Tài khoản là bức tường vững nhất mà AWS có. Mặc định, không gì trong tài khoản này đụng được tới tài khoản khác, quota được tính theo từng tài khoản, và hoá đơn tách theo tài khoản mà không cần tới một tag nào. Quản trị viên của tài khoản thử nghiệm không xoá nổi production, vì production nằm ở chỗ khác. **AWS Organizations** gắn các tài khoản lại với nhau: một **tài khoản management** tạo ra những tài khoản khác và trả hoá đơn gộp, còn các tài khoản thành viên nằm trong một cây **organizational unit** (OU, đơn vị tổ chức). Policy gắn vào một OU có tác dụng với mọi tài khoản bên dưới nó.',
    },
    {
      type: 'stack',
      title: 'Một organization nhỏ',
      layers: [
        { label: 'Tài khoản management', detail: 'Hoá đơn và chính organization. Không đặt workload: hàng rào không có tác dụng ở đây.', tone: 'warn' },
        { label: 'Security OU', detail: 'Một tài khoản audit đọc được mọi thứ, và một kho log mà không ai sửa được.', tone: 'muted' },
        { label: 'Infrastructure OU', detail: 'Những thứ dùng chung: pipeline CI (tooling), mạng.', tone: 'accent' },
        { label: 'Workloads OU', detail: 'Mỗi ứng dụng và môi trường một tài khoản, như orders-prod và orders-staging.', tone: 'primary' },
      ],
    },
    { type: 'heading', text: 'Hàng rào: SCP và RCP' },
    {
      type: 'p',
      text: '**Service control policy** (SCP) giới hạn những gì principal của các tài khoản bên dưới được làm, kể cả root user của tài khoản thành viên. Nó không cấp quyền gì. Để một yêu cầu đi qua, phải có một Allow trong SCP ở **mọi** cấp (root, từng OU, tài khoản) và không cấp nào có Deny. Đó là lý do AWS gắn `FullAWSAccess` khắp nơi khi bạn bật SCP: thay nó ở một cấp bằng thứ hẹp hơn thì mọi thứ bên dưới co lại theo. SCP không bao giờ áp dụng cho tài khoản management hay cho service-linked role.',
    },
    {
      type: 'code',
      title: 'Một SCP giữ workload trong một Region',
      code: [
        '{',
        '  "Version": "2012-10-17",',
        '  "Statement": [{',
        '    "Sid": "HomeRegionOnly",',
        '    "Effect": "Deny",',
        '    "NotAction": ["iam:*", "sts:*", "organizations:*", "route53:*", "cloudfront:*", "support:*"],',
        '    "Resource": "*",',
        '    "Condition": { "StringNotEquals": { "aws:RequestedRegion": "eu-west-1" } }',
        '  }]',
        '}',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'NotAction không phải chuyện vặt',
      text: 'Lời gọi tới dịch vụ toàn cục đến nơi với `aws:RequestedRegion` là `us-east-1`. Viết cùng Deny đó với `"Action": "*"` thì không ai dưới OU ấy tạo được role hay sửa được bản ghi DNS nữa. Danh sách trên chỉ là điểm khởi đầu; hãy kiểm tra xem bạn còn dùng dịch vụ toàn cục nào khác. Thử mọi SCP mới trên một OU chỉ có một tài khoản thử nghiệm trước khi đưa nó lên cao hơn.',
    },
    {
      type: 'p',
      text: 'SCP không nói gì về người lạ, vì người lạ không phải principal của các tài khoản bạn sở hữu. Nếu ai đó viết bucket policy với `"Principal": "*"`, không SCP nào của bạn chặn được người đọc bên ngoài. **Resource control policy** (RCP) lo nửa còn lại: nó gắn vào cùng cây đó, nhưng giới hạn những gì bất kỳ ai được làm với **tài nguyên** trong các tài khoản ấy. Nó có tác dụng với một danh sách dịch vụ, ban đầu là S3, STS, KMS, SQS và Secrets Manager, sau đó dài thêm. Một RCP điển hình chặn `s3:*` khi `aws:PrincipalOrgID` không phải organization của bạn, với ngoại lệ cho `aws:PrincipalIsAWSService`: khi CloudTrail ghi file log, bên gọi là chính AWS và không thuộc organization nào.',
    },
    { type: 'heading', text: 'Permissions boundary: cho người khác tạo role' },
    {
      type: 'p',
      text: 'Lập trình viên cần tạo role cho function của mình. Nhưng ai được tạo role và gắn policy thì cũng tạo được một quản trị viên rồi hoá thân thành nó. **Permissions boundary** giải quyết chuyện này, nếu bạn dùng đúng chiều. Đặt boundary lên lập trình viên thì giới hạn lập trình viên, không giới hạn những role họ tạo ra. Thay vào đó, chỉ cho phép `iam:CreateRole` với **điều kiện** role mới mang boundary của bạn, và chặn việc gỡ boundary hay sửa policy định nghĩa nó.',
    },
    {
      type: 'code',
      title: 'Trong identity policy của lập trình viên',
      code: [
        '{ "Effect": "Allow",',
        '  "Action": ["iam:CreateRole", "iam:AttachRolePolicy", "iam:PutRolePolicy"],',
        '  "Resource": "arn:aws:iam::123456789012:role/app-*",',
        '  "Condition": { "StringEquals": {',
        '    "iam:PermissionsBoundary": "arn:aws:iam::123456789012:policy/workload-boundary" } } },',
        '{ "Effect": "Deny",',
        '  "Action": ["iam:DeleteRolePermissionsBoundary"],',
        '  "Resource": "*" },',
        '{ "Effect": "Deny",',
        '  "Action": ["iam:CreatePolicyVersion", "iam:SetDefaultPolicyVersion", "iam:DeletePolicyVersion"],',
        '  "Resource": "arn:aws:iam::123456789012:policy/workload-boundary" }',
      ].join('\n'),
    },
    { type: 'heading', text: 'Qua biên giới: hai lần đánh giá' },
    {
      type: 'p',
      text: 'Khi bên gọi và tài nguyên ở hai tài khoản khác nhau, AWS đánh giá yêu cầu hai lần, mỗi bên một lần, và **cả hai phải cho phép**. Quy tắc này khiến nhiều người bất ngờ, vì trong cùng một tài khoản thì một bucket policy có nêu tên role là đủ. Lý do nằm ở quyền sở hữu: chủ tài nguyên quyết định ai được chạm vào nó, còn chủ của bên gọi quyết định người của mình được làm gì ở nơi khác. Không bên nào nói thay được cho bên kia.',
    },
    {
      type: 'table',
      head: ['Câu hỏi', 'Cùng tài khoản', 'Khác tài khoản'],
      rows: [
        ['Identity policy cho phép, resource policy im lặng', 'Được phép (trừ trust policy của role và key policy của KMS)', 'Bị từ chối'],
        ['Resource policy nêu tên role, identity policy im lặng', 'Được phép', 'Bị từ chối'],
        ['Cả hai cho phép', 'Được phép', 'Được phép'],
        ['SCP của ai được xét', 'Của chính tài khoản đó', 'Chỉ của tài khoản bên gọi'],
        ['RCP của ai được xét', 'Của chính tài khoản đó', 'Chỉ của tài khoản chứa tài nguyên'],
      ],
    },
    {
      type: 'sequence',
      title: 'Cách đi qua thông dụng: assume một role ở phía bên kia',
      actors: ['ci-deploy (tooling)', 'STS', 'S3 (orders-prod)'],
      messages: [
        { from: 0, to: 1, label: 'AssumeRole orders-deployer', note: 'tooling: identity policy cho phép. orders-prod: trust policy nêu tên ci-deploy.' },
        { from: 1, to: 0, label: 'Credential ASIA…, 1 giờ' },
        { from: 0, to: 2, label: 'PutObject với danh nghĩa assumed-role/orders-deployer', note: 'giờ là một yêu cầu bên trong orders-prod' },
        { from: 2, to: 0, label: '200 OK' },
      ],
    },
    {
      type: 'p',
      text: '**Trust policy** của role chính là resource policy của nó. Principal ở đó có thể là một role, hoặc một tài khoản viết dưới dạng `arn:aws:iam::444455556666:root`. Chữ `:root` này không có nghĩa là root user: nó trao quyền quyết định cho tài khoản kia, và mọi principal ở đó có quyền `sts:AssumeRole` phù hợp đều vào được. Khi bạn nêu tên một role, IAM lưu unique ID của nó phía sau ARN. Xoá role đó rồi tạo một role cùng tên thì niềm tin mất đi; policy giờ hiện một `AROA…` trần. Một giới hạn cần biết: session lấy được từ một role khác (**role chaining**) kéo dài tối đa một giờ, dù `MaxSessionDuration` ghi bao nhiêu.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Confused deputy và external ID',
      text: 'Một nhà cung cấp giám sát cả nghìn khách hàng gọi vào role của tất cả từ một tài khoản. Nếu trust policy của bạn chỉ nêu tài khoản đó, một khách hàng khác có thể gõ ARN role **của bạn** vào biểu mẫu của nhà cung cấp rồi xem dữ liệu của bạn: nhà cung cấp là kẻ được uỷ quyền (deputy) có quyền thật, nhưng nhầm lẫn xem mình đang chạy việc cho ai. Vì thế nhà cung cấp cấp cho mỗi khách hàng một **external ID** riêng và luôn gửi ID của khách hàng mình đang phục vụ, còn bạn đòi hỏi nó: `"Condition": { "StringEquals": { "sts:ExternalId": "cw-7f3a91c2e4" } }`. Nhà cung cấp phải là bên sinh ra ID, để không hai khách hàng nào trùng nhau. Nó không phải mật khẩu: hãy giữ tài khoản của nhà cung cấp trong `Principal`.',
    },
    { type: 'heading', text: 'Con người: IAM Identity Center trên nét lớn' },
    {
      type: 'p',
      text: 'Không ai nên có một IAM user trong từng tài khoản của ba mươi tài khoản. **IAM Identity Center** giữ danh sách con người, hoặc nối tới danh bạ bạn đã có, và bạn gán nhóm vào tài khoản bằng một **permission set**. Với mỗi lần gán, nó tạo một role tên `AWSReservedSSO_…` trong tài khoản đích và luôn cập nhật role đó. Kỹ sư chạy `aws sso login` và nhận credential tạm thời cho một tài khoản và một permission set, mặc định một giờ và tối đa mười hai giờ. Danh bạ, SAML hay SCIM phía sau hoạt động ra sao là chuyện của IAM Armory trên đảo Security.',
    },
    { type: 'heading', text: 'Đọc một lời từ chối xuyên tài khoản' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Chạy `aws sts get-caller-identity` trước tiên. Một nửa số ticket kiểu này là nhầm profile hoặc nhầm tài khoản.',
        'Đọc thông báo tới tận cuối. "with an explicit deny in a service control policy" đưa bạn tới người quản trị organization; "because no identity-based policy allows" là việc của bạn. Lời từ chối xuyên tài khoản thường không kèm lý do, chỉ có "is not authorized to perform".',
        'Kiểm tra phía bên gọi: SCP từ root xuống tới tài khoản, identity policy, boundary, session policy.',
        'Kiểm tra phía tài nguyên: RCP, rồi resource policy hoặc trust policy. So principal từng ký tự một, và để ý một `AROA…` trần.',
        'So các điều kiện với thứ thật sự được gửi đi: external ID, organization ID, Region.',
        'Nếu object được mã hoá bằng customer managed KMS key, key policy của nó là thêm một resource policy phải cho tài khoản kia vào.',
      ],
    },
  ],
  check: [
    {
      question: 'Một quản trị viên có `AdministratorAccess` trong tài khoản orders-prod bị từ chối `ec2:RunInstances`: "because no service control policy allows the ec2:RunInstances action". Nguyên nhân dễ xảy ra nhất là gì?',
      options: [
        'Một SCP nào đó phía trên có Deny cho EC2.',
        'Quản trị viên cần một Allow cho EC2 trong resource policy.',
        'FullAWSAccess đã bị thay hoặc gỡ ở một cấp nào đó giữa root và tài khoản, và ở đó không còn gì cho phép EC2.',
        'SCP không áp dụng cho quản trị viên, nên thông báo hẳn nói về tài khoản khác.',
      ],
      answer: 2,
      explanation: '"No service control policy allows" là implicit deny: thiếu một Allow ở một cấp. Nếu là Deny, thông báo sẽ ghi "with an explicit deny in a service control policy". SCP áp dụng cho mọi principal của tài khoản thành viên, kể cả quản trị viên và root user.',
    },
    {
      question: 'Bucket policy ở tài khoản B cho phép role R của tài khoản A gọi `s3:GetObject`. Identity policy của R không nhắc tới bucket đó. Chuyện gì xảy ra?',
      options: [
        'Bị từ chối: khi xuyên tài khoản, cả identity policy lẫn resource policy đều phải cho phép.',
        'Được phép: một resource policy có nêu tên role là đủ.',
        'Được phép, nhưng chỉ khi hai tài khoản cùng một organization.',
        'Bị từ chối, vì bucket policy không nêu tên được principal của tài khoản khác.',
      ],
      answer: 0,
      explanation: 'Tài khoản của bên gọi và tài khoản chứa tài nguyên được đánh giá riêng. Trong cùng một tài khoản thì chỉ bucket policy là đủ; việc cùng organization không làm thay đổi quy tắc này.',
    },
    {
      question: 'Một bucket trong tài khoản thành viên bị mở public do nhầm lẫn. Policy nào của organization giữ được người ngoài không đọc nó?',
      options: [
        'Một SCP trên OU chặn `s3:GetObject` với mọi người ngoài organization.',
        'Một permissions boundary trên role sở hữu bucket.',
        'Một SCP trên tài khoản management.',
        'Một RCP trên OU chặn `s3:*` khi `aws:PrincipalOrgID` không phải của bạn, với ngoại lệ cho dịch vụ AWS.',
      ],
      answer: 3,
      explanation: 'SCP và boundary giới hạn principal của chính bạn, mà người ngoài không nằm trong số đó. RCP đi theo tài nguyên và áp dụng bất kể ai hỏi. Ngoại lệ giữ cho những việc như CloudTrail giao log vẫn chạy.',
    },
    {
      question: 'Vì sao nhà cung cấp đưa cho mỗi khách hàng một external ID khác nhau?',
      options: [
        'Nó là mật khẩu chung chứng minh yêu cầu đến từ nhà cung cấp.',
        'Nó cho phép trust policy của bạn kiểm tra nhà cung cấp đang gọi thay cho ai, để khách hàng khác không trỏ được nhà cung cấp vào role của bạn.',
        'Nó mã hoá credential mà STS trả về.',
        'Nó thay thế số tài khoản của nhà cung cấp trong trust policy.',
      ],
      answer: 1,
      explanation: 'Danh tính của nhà cung cấp vốn đã được chứng minh bằng tài khoản của nó. Thứ trust policy không thấy được nếu thiếu external ID là nhà cung cấp đang phục vụ khách hàng nào. AWS không coi ID này là bí mật, nên principal vẫn phải là tài khoản của nhà cung cấp.',
    },
  ],
};
