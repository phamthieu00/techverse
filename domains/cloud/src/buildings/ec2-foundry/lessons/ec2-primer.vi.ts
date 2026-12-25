import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một chiếc máy tính thuê theo giây' },
    {
      type: 'p',
      text: 'Một EC2 instance là một máy ảo chạy trên một host vật lý trong một Availability Zone. Bạn không bao giờ chọn host; bạn mô tả cỗ máy và EC2 tìm chỗ cho nó. Mỗi instance là tổng của vài lựa chọn: một **instance type** (bao nhiêu vCPU, bao nhiêu bộ nhớ, kiến trúc CPU nào), một **AMI** (image ổ đĩa mà nó khởi động từ đó), các **volume** của nó, một subnet và các security group, và tuỳ chọn một **IAM role** được trao qua instance profile. Instance Linux tính tiền theo giây khi đang chạy, tối thiểu một phút; instance đã stop không tốn tiền tính toán, nhưng các EBS volume của nó vẫn tiếp tục tốn tiền.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Instance type', definition: 'Một gói cố định gồm vCPU, bộ nhớ, băng thông mạng và đôi khi cả ổ đĩa cục bộ, ví dụ `m7i.large`: 2 vCPU, 8 GiB.' },
        { term: 'AMI', definition: 'Amazon Machine Image: snapshot của một root volume cùng metadata như kiến trúc CPU (`x86_64` hoặc `arm64`) và chế độ khởi động.' },
        { term: 'EBS volume', definition: 'Elastic Block Store: một ổ đĩa gắn qua mạng, sống độc lập với instance, nằm trong một AZ trừ khi bạn tạo nó dưới dạng volume Multi-AZ, loại giữ thêm một bản dự phòng đồng bộ ở AZ thứ hai. `gp3` là loại mặc định: kèm sẵn 3000 IOPS và 125 MiB/s.' },
        { term: 'Instance store', definition: 'Ổ NVMe nằm ngay trong host, có ở các loại instance mang chữ `d` trong tên. Nhanh và miễn phí, và biến mất khi instance stop hoặc bị kết thúc.' },
        { term: 'User data', definition: 'Tối đa 16 KB bạn truyền vào lúc khởi chạy. cloud-init trên instance đọc nó ở lần khởi động đầu và chạy nó nếu đó là một script hoặc một tài liệu cloud-config.' },
        { term: 'IMDS', definition: 'Dịch vụ metadata của instance tại `169.254.169.254`: instance ID, user data, và credential tạm thời của role gắn với instance.' },
        { term: 'Launch template', definition: 'Một công thức có phiên bản để tạo instance: AMI, loại instance, metadata options, instance profile, user data, volume.' },
        { term: 'Auto Scaling group', definition: 'Giữ số instance healthy bằng desired capacity, khởi chạy từ một launch template và thay thế các instance trượt health check.' },
      ],
    },
    { type: 'heading', text: 'Đọc tên một instance type' },
    {
      type: 'table',
      head: ['Họ', 'Tối ưu cho', 'Ví dụ', 'vCPU / bộ nhớ'],
      rows: [
        ['t3, t4g', 'Burstable: một phần CPU cơ sở cộng với credit', 't3.medium', '2 / 4 GiB'],
        ['m7i, m7g', 'Đa dụng, 1 vCPU : 4 GiB', 'm7i.large', '2 / 8 GiB'],
        ['c7i, c7g', 'Tính toán, 1 vCPU : 2 GiB', 'c7g.large', '2 / 4 GiB'],
        ['r7i, r7g', 'Bộ nhớ, 1 vCPU : 8 GiB', 'r7g.large', '2 / 16 GiB'],
        ['c7gd, i4i', 'Instance store NVMe cục bộ', 'c7gd.large', '2 / 4 GiB + 118 GB'],
      ],
    },
    {
      type: 'p',
      text: 'Đọc `c7gd.large` từ trái sang phải: họ **c** (compute), thế hệ **7**, **g** là AWS Graviton, tức CPU `arm64`, **d** là có ổ NVMe cục bộ, và kích cỡ **large**. Mỗi bậc kích cỡ gấp đôi vCPU và bộ nhớ: `large`, `xlarge`, `2xlarge`. Kiến trúc là thứ quan trọng trước tiên: một AMI `arm64` không khởi động được trên loại instance Intel, và RunInstances từ chối cặp đó với `InvalidParameterValue: The architecture ... does not match`. Tiếp theo là bộ nhớ: một JVM với heap 2 GiB chiếm khoảng 2,6 GiB thường trú và không vừa một `t3.micro` 1 GiB khi hệ điều hành đã lấy phần của nó; người quyết định chuyện đó là OOM killer của kernel, không phải EC2. Instance burstable `t3` mặc định ở chế độ credit **unlimited**, nên tải kéo dài không làm nó bị bóp CPU, mà tính tiền bạn cho phần credit vượt mức.',
    },
    { type: 'heading', text: 'Ổ đĩa: EBS và instance store' },
    {
      type: 'table',
      head: ['', 'EBS volume', 'Instance store'],
      rows: [
        ['Nằm ở đâu', 'Các máy chủ lưu trữ trong AZ, truy cập qua mạng', 'Ổ NVMe ngay trong host'],
        ['Sau khi reboot', 'Còn nguyên', 'Còn nguyên'],
        ['Sau khi stop rồi start', 'Còn nguyên, được gắn lại trên host mới', 'Mất: instance chuyển sang một host khác'],
        ['Sau khi kết thúc', 'Bị xoá nếu DeleteOnTermination=true, mặc định của root volume', 'Mất'],
        ['Sao lưu', 'Snapshot lên S3, dạng tăng dần', 'Không có; tự chép dữ liệu đi nơi khác'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Dùng xong là bỏ, ngay từ thiết kế',
      text: 'Hãy coi root volume là thứ dùng xong bỏ: nó được tạo từ snapshot của AMI lúc khởi chạy và bị xoá lúc kết thúc. Thứ gì cần sống lâu hơn instance thì đặt trên một EBS volume riêng với `DeleteOnTermination=false`, trong S3, hoặc trong một cơ sở dữ liệu. Instance store dành cho cache và vùng nháp mà bạn có thể mất bất cứ lúc nào.',
    },
    { type: 'heading', text: 'Lần khởi động đầu: user data và cloud-init' },
    {
      type: 'code',
      title: 'User data biến một instance Amazon Linux 2023 trống trơn thành máy chủ ứng dụng',
      code: [
        '#!/bin/bash',
        'set -euo pipefail',
        'dnf install -y docker',
        'systemctl enable --now docker',
        'aws ecr get-login-password --region eu-west-1 \\',
        '  | docker login --username AWS --password-stdin 123456789012.dkr.ecr.eu-west-1.amazonaws.com',
        'docker run -d --name orders-app --restart unless-stopped -p 8080:8080 \\',
        '  123456789012.dkr.ecr.eu-west-1.amazonaws.com/orders-app:2026.12.22',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        'cloud-init quyết định user data là gì dựa vào những byte đầu tiên: `#!` biến nó thành script, `#cloud-config` biến nó thành cấu hình YAML. Mọi thứ khác, kể cả một dòng comment nằm trên shebang, bị ghi log là "Unhandled non-multipart (text/x-not-multipart) userdata" rồi bỏ qua, và `cloud-init status` vẫn báo `done`.',
        'Script user data chạy một lần cho mỗi instance, dưới quyền root, ở cuối lần khởi động đầu tiên. Stop rồi start instance không chạy lại nó.',
        'Output của nó nằm ở `/var/log/cloud-init-output.log`; các quyết định của chính cloud-init nằm ở `/var/log/cloud-init.log`.',
        'API truyền user data ở dạng base64. Muốn đọc đúng thứ instance nhận được, hãy giải mã nó: `base64 -d | cat -A` còn cho thấy cả ký tự lạ và ký tự xuống dòng.',
        'Bất cứ việc gì chậm ở đây, như cài gói phần mềm, đều đẩy lùi thời điểm ứng dụng sẵn sàng. Đóng gói sẵn vào AMI của riêng bạn giúp khởi động ngắn hơn và dễ đoán hơn.',
      ],
    },
    { type: 'heading', text: 'Dịch vụ metadata và IMDSv2' },
    {
      type: 'sequence',
      title: 'Một AWS SDK trong container lấy credential của role',
      actors: ['SDK trong container', 'Host (docker0)', 'IMDS 169.254.169.254'],
      messages: [
        { from: 0, to: 2, label: 'PUT /latest/api/token', note: 'X-aws-ec2-metadata-token-ttl-seconds: 21600' },
        { from: 2, to: 1, label: 'token, IP TTL = hop limit' },
        { from: 1, to: 0, label: 'chỉ được chuyển tiếp nếu TTL vẫn lớn hơn 1', note: 'hop limit 1 chết ở đây' },
        { from: 0, to: 2, label: 'GET /latest/meta-data/iam/security-credentials/orders-app', note: 'X-aws-ec2-metadata-token' },
        { from: 2, to: 0, label: 'AccessKeyId ASIA…, SecretAccessKey, Token, Expiration' },
      ],
    },
    {
      type: 'p',
      text: 'IMDSv1 trả lời mọi GET từ instance, nghĩa là một lỗi server-side request forgery trong ứng dụng có thể đọc credential của role giúp kẻ tấn công. IMDSv2 đòi một session token lấy bằng PUT trước, thứ mà một lỗi SSRF điển hình không gửi được. Đặt `HttpTokens=required` để tắt IMDSv1. Phản hồi token rời IMDS với IP TTL bằng `HttpPutResponseHopLimit`; mặc định của API là 1, đủ cho một tiến trình trên host nhưng không đủ cho container nằm sau bridge docker0, xa thêm một chặng. Với giới hạn 1, SDK chờ một token không bao giờ tới, quay về IMDSv1, và nhận `401 Unauthorized`. Không có instance profile thì hoàn toàn không có credential: cùng đường dẫn đó trả về `404 Not Found`.',
    },
    {
      type: 'code',
      title: 'Chỉ IMDSv2, và container vẫn với tới được',
      code: [
        'aws ec2 modify-instance-metadata-options --instance-id i-0d4f6a8c1e3b57902 \\',
        '  --http-tokens required --http-put-response-hop-limit 2 --http-endpoint enabled',
        '',
        '# Trong launch template:',
        '"MetadataOptions": { "HttpTokens": "required", "HttpPutResponseHopLimit": 2 }',
      ].join('\n'),
    },
    { type: 'heading', text: 'Đội máy: launch template và Auto Scaling group' },
    {
      type: 'stack',
      title: 'Từ image tới một đội máy tự chữa lành',
      layers: [
        { label: 'AMI', detail: 'Hình hài ban đầu của root volume. Mỗi kiến trúc một AMI.', tone: 'muted' },
        { label: 'Phiên bản launch template', detail: 'AMI, loại instance, metadata options, instance profile, user data. Bất biến; muốn đổi thì tạo phiên bản mới.', tone: 'primary' },
        { label: 'Auto Scaling group', detail: 'Min, max và desired capacity trải trên các subnet ở nhiều AZ. Khởi chạy từ phiên bản default hoặc latest của template.', tone: 'accent' },
        { label: 'Health check', detail: 'Luôn có EC2 status check; có thêm ELB health check nếu bạn bật. Một grace period sau khi khởi chạy, trong đó lỗi bị bỏ qua.', tone: 'warn' },
        { label: 'Instance refresh', detail: 'Thay các instance đang chạy theo từng đợt sau khi bạn đổi template, vì instance cũ không bao giờ tự nhận phiên bản mới.', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'Với loại health check mặc định là **EC2**, group chỉ thay những instance có máy ảo trượt status check: một instance có ứng dụng đã sập vẫn InService mãi mãi. Với **ELB** health check, group còn tin vào phán quyết của target group, nhưng chỉ sau `HealthCheckGracePeriod`. Hãy đặt grace period dài hơn khoảng thời gian từ lúc khởi chạy tới lúc target được phán healthy lần đầu, nếu không group sẽ kết thúc mọi instance ngay trước khi nó kịp healthy. Mặc định của API là 0 giây; console gợi ý 300. Để nhìn vào bên trong instance, hãy dùng **Session Manager** thay cho SSH: `aws ssm start-session --target i-…` cần SSM agent (cài sẵn trên Amazon Linux 2023), policy `AmazonSSMManagedInstanceCore` trên role và một đường mạng tới các endpoint SSM, nhưng không cần mở cổng 22 hay key pair nào. Key pair, nếu bạn dùng, chỉ là một public key mà cloud-init ghi vào `~/.ssh/authorized_keys` ở lần khởi động đầu.',
    },
    { type: 'heading', text: 'Spot instance' },
    {
      type: 'p',
      text: 'Spot instance chạy trên phần dung lượng EC2 còn thừa với mức giảm giá thường từ 60 tới 90 phần trăm. Giờ không còn đấu giá nữa: bạn trả giá Spot hiện hành, và EC2 có thể lấy lại instance bất cứ khi nào nó cần dung lượng. Bạn nhận cảnh báo trước hai phút, được công bố tại `/latest/meta-data/spot/instance-action` trong IMDS và dưới dạng một sự kiện EventBridge; trước đó, một rebalance recommendation tuỳ chọn có thể báo rằng rủi ro đã tăng. Hãy dùng Spot cho việc không giữ trạng thái hoặc lưu checkpoint thường xuyên, khai báo cho group nhiều loại instance trên nhiều AZ, và dùng allocation strategy `price-capacity-optimized` để nó chọn những pool ít có khả năng bị thu hồi.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá ở đâu',
      text: 'Các bài thực hành dùng thời gian cố định (khởi động 25 giây, user data 110 giây, JVM 45 giây) và một mô hình health check trong đó group chỉ phán xét instance đúng một lần, khi grace period kết thúc. cloud-init còn hiểu user data dạng MIME multipart, gzip và `#include`, những thứ này được lược bỏ. Đường lùi về IMDSv1 và thời gian chờ của nó khác nhau giữa các SDK và các phiên bản; ở đây mọi SDK chờ một giây rồi quay về. Giá tiền không được mô hình hoá.',
    },
  ],
  check: [
    {
      question: 'Một launch template ghép AMI Amazon Linux `arm64` với `m7i.large`. Điều gì xảy ra khi group khởi chạy?',
      options: [
        'Instance khởi động ở chế độ giả lập, chậm hơn.',
        'RunInstances thất bại với InvalidParameterValue: kiến trúc không khớp.',
        'EC2 lặng lẽ chọn phiên bản x86_64 của AMI.',
        'Instance khởi chạy nhưng trượt status check.',
      ],
      answer: 1,
      explanation: 'Mỗi AMI được xây cho một kiến trúc CPU. m7i là Intel (x86_64), nên EC2 từ chối yêu cầu trước khi đặt bất cứ thứ gì; hãy dùng m7g hoặc một AMI x86_64.',
    },
    {
      question: 'Một ứng dụng trong container Docker trên bridge mặc định không lấy được credential sau khi bạn đặt `HttpTokens=required`. Instance profile đã được gắn. Thay đổi nào sửa được?',
      options: [
        'Đặt HttpTokens trở lại optional.',
        'Gắn AdministratorAccess cho role.',
        'Đặt HttpPutResponseHopLimit thành 2.',
        'Mở cổng 80 tới 169.254.169.254 trong security group.',
      ],
      answer: 2,
      explanation: 'Phản hồi token rời IMDS với TTL bằng hop limit và chết tại bridge khi giới hạn là 1. Đường lùi về IMDSv1 sau đó nhận 401. Giới hạn 2 cho token tới được container. Security group không lọc lưu lượng IMDS.',
    },
    {
      question: 'Dữ liệu nào còn sau khi stop rồi start một `c7gd.large`?',
      options: [
        'Tất cả: stop rồi start cũng như reboot.',
        'Chỉ instance store, vì nó là ổ cục bộ.',
        'Không gì cả, vì root volume được tạo lại từ AMI.',
        'Các EBS volume, nhưng không phải instance store.',
      ],
      answer: 3,
      explanation: 'Instance đã stop thường được start trên một host khác. EBS volume được gắn lại ở đó; instance store NVMe thuộc về host cũ và bị mất.',
    },
    {
      question: 'User data bắt đầu bằng dòng `# bootstrap, managed by terraform` rồi mới tới `#!/bin/bash`. cloud-init làm gì?',
      options: [
        'Ghi log "Unhandled non-multipart userdata", không chạy gì và báo status done.',
        'Chạy script, vì bash bỏ qua comment.',
        'Làm hỏng lần khởi động và đánh dấu instance là impaired.',
        'Chạy script bằng /bin/sh thay vì bash.',
      ],
      answer: 0,
      explanation: 'cloud-init quyết định user data là gì dựa vào những byte đầu tiên. Không có `#!` hay `#cloud-config` ngay ở đầu, nội dung không được nhận diện và bị lặng lẽ bỏ qua.',
    },
    {
      question: 'Với ELB health check, một instance trở nên healthy 210 giây sau khi khởi chạy. Grace period là 60 giây. Bạn thấy gì?',
      options: [
        'Instance healthy ở giây 210 và ở lại.',
        'Group thay mọi instance trước khi nó kịp healthy, lặp đi lặp lại.',
        'Load balancer chờ hết grace period rồi mới gửi health check.',
        'Không có gì; grace period chỉ áp dụng cho EC2 health check.',
      ],
      answer: 1,
      explanation: 'Khi grace period kết thúc, group hành động theo phán quyết của ELB. Ở giây 60 target vẫn unhealthy, nên instance bị kết thúc, và instance thay thế lại đi qua đúng 210 giây đó.',
    },
  ],
};
