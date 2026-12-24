import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Mạng riêng của bạn bên trong AWS' },
    {
      type: 'p',
      text: '**VPC** (Virtual Private Cloud) là một mạng được cô lập về mặt logic trong một region của AWS, xác định bằng một dải CIDR như `10.0.0.0/16`. Bạn chia nó thành các **subnet**, mỗi subnet nằm trong đúng một Availability Zone, và không gì đi vào hay đi ra được cho đến khi chính bạn dựng đường đi. Phần lớn VPC chạy production có chung một hình dạng: một tầng public cho số ít thứ buộc phải hướng ra Internet, và các tầng private cho mọi thứ còn lại.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Subnet', definition: 'Một phần dải địa chỉ của VPC nằm trong một Availability Zone duy nhất, ví dụ `10.0.1.0/24`.' },
        { term: 'Route table (bảng định tuyến)', definition: 'Tập luật mà subnet dùng để quyết định lưu lượng đi đâu tiếp. Bảng định tuyến nào cũng có một tuyến `local` bao trùm toàn bộ VPC.' },
        { term: 'Internet gateway', definition: 'Cánh cửa giữa VPC và Internet. Nó cũng chuyển đổi qua lại giữa địa chỉ public và địa chỉ private mà tài nguyên thực sự nắm giữ.' },
        { term: 'NAT gateway', definition: 'Cho phép tài nguyên trong private subnet mở kết nối ra Internet mà không bị truy cập ngược từ ngoài vào.' },
        { term: 'Security group', definition: 'Một firewall stateful gắn vào network interface. Nó chỉ chứa luật cho phép; thứ gì không được cho phép thì bị drop.' },
      ],
    },
    { type: 'heading', text: 'Public hay private là chuyện định tuyến' },
    {
      type: 'table',
      head: ['Tầng', 'CIDR ví dụ', 'Tuyến cho 0.0.0.0/0', 'Thứ nằm ở đó'],
      rows: [
        ['Public', '10.0.1.0/24', 'Internet gateway', 'Load balancer, NAT gateway'],
        ['Private (ứng dụng)', '10.0.11.0/24', 'NAT gateway', 'EC2 instance, container'],
        ['Private (dữ liệu)', '10.0.21.0/24', 'Không có', 'Cơ sở dữ liệu RDS, cache'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Không có công tắc "public" nào cả',
      text: 'Một subnet là public chỉ vì bảng định tuyến của nó gửi `0.0.0.0/0` tới một internet gateway, và tài nguyên trong đó chỉ truy cập được từ ngoài nếu có thêm địa chỉ IP public. Bỏ tuyến ấy đi thì chính subnet đó trở thành private.',
    },
    {
      type: 'stack',
      title: 'Ba tầng, ba security group, mỗi tầng chỉ tin tầng đứng ngay trước nó',
      layers: [
        { label: 'alb-sg', detail: 'Inbound: TCP 443 từ 0.0.0.0/0', tone: 'accent' },
        { label: 'app-sg', detail: 'Inbound: TCP 8080 từ alb-sg', tone: 'primary' },
        { label: 'db-sg', detail: 'Inbound: TCP 5432 từ app-sg', tone: 'good' },
      ],
    },
    {
      type: 'table',
      head: ['Đặc điểm', 'Security group', 'Network ACL'],
      rows: [
        ['Gắn vào', 'Một network interface: instance, load balancer, cơ sở dữ liệu', 'Một subnet'],
        ['Trạng thái', 'Stateful: gói trả lời của lưu lượng đã được phép tự động đi qua', 'Stateless: mỗi chiều cần một luật riêng'],
        ['Luật', 'Chỉ có luật cho phép; mọi luật được xét cùng lúc', 'Có cả cho phép lẫn từ chối, xét theo thứ tự số'],
        ['Cách dùng thường gặp', 'Firewall chính của mọi tài nguyên', 'Một lớp phụ ở mức thô, thường để mở toàn bộ'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Gói tin bị chặn không phát ra tiếng động nào',
      text: 'Security group không từ chối lưu lượng, nó âm thầm drop. Client không nhận được reset hay lỗi nào, chỉ có **timeout**. "Connection refused" nghĩa là bạn đã tới được máy đích nhưng không có gì lắng nghe; còn timeout nghĩa là thứ gì đó trên đường đã vứt gói tin của bạn đi. Khi gặp timeout, hãy kiểm tra security group, network ACL rồi bảng định tuyến, theo đúng thứ tự đó.',
    },
    {
      type: 'code',
      title: 'Cho phép tầng ứng dụng kết nối tới PostgreSQL',
      code: [
        '# db-sg chỉ nhận PostgreSQL từ các interface đang gắn app-sg',
        'aws ec2 authorize-security-group-ingress \\',
        '  --group-id sg-09c8e7a6b5d4f3021 \\',
        '  --protocol tcp --port 5432 \\',
        '  --source-group sg-04b2d6f8a1c3e5072',
      ].join('\n'),
    },
  ],
  check: [
    {
      question: 'Điều gì khiến một subnet là public?',
      options: [
        'Tên của nó có chữ "public".',
        'Các instance trong đó có security group cho phép 0.0.0.0/0.',
        'Bảng định tuyến của nó có tuyến 0.0.0.0/0 trỏ tới một internet gateway.',
        'Nó dùng dải CIDR thuộc không gian địa chỉ public.',
      ],
      answer: 2,
      explanation: 'Public hay private là thuộc tính về định tuyến. Tuyến tới internet gateway làm cho subnet thành public; tài nguyên trong đó vẫn cần địa chỉ IP public và một security group cho lưu lượng đi vào.',
    },
    {
      question: 'Một ứng dụng trong private subnet kết nối tới cơ sở dữ liệu RDS và kết nối bị timeout, không hề có "refused". Nguyên nhân nào có khả năng nhất?',
      options: [
        'Sai mật khẩu cơ sở dữ liệu.',
        'Security group của cơ sở dữ liệu không có luật inbound cho phép cổng 5432 từ tầng ứng dụng.',
        'Câu truy vấn quá chậm.',
        'Instance chạy ứng dụng không có địa chỉ IP public.',
      ],
      answer: 1,
      explanation: 'Timeout ngay lúc kết nối nghĩa là gói tin đang bị drop trong im lặng, đúng với cách security group từ chối lưu lượng. Sai mật khẩu hay truy vấn chậm chỉ có thể lộ ra sau khi kết nối đã thiết lập, còn IP public thì không liên quan tới lưu lượng nằm trọn trong VPC.',
    },
    {
      question: 'Một security group cho phép inbound TCP 443. Phản hồi cần gì để đi ra?',
      options: [
        'Không cần gì: security group là stateful, nên gói trả lời trên kết nối đã được phép sẽ tự động đi qua.',
        'Một luật outbound cho TCP 443.',
        'Một luật outbound cho dải ephemeral port từ 1024 đến 65535.',
        'Một mục tương ứng trong bảng định tuyến.',
      ],
      answer: 0,
      explanation: 'Security group theo dõi kết nối. Một khi kết nối inbound đã được phép, lưu lượng trả về của nó đi qua bất kể luật outbound thế nào. Network ACL mới là loại stateless, cần luật tường minh cho cả hai chiều.',
    },
  ],
};
