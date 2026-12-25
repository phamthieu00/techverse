import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một VPC không bao giờ là đủ' },
    {
      type: 'p',
      text: 'Bài nhập môn ở lại trong một VPC. Chẳng bao lâu sẽ có VPC thứ hai: một đội khác, một tài khoản khác, một bản sao staging, một công ty mà công ty bạn vừa mua. Rồi có người ở văn phòng muốn tới một địa chỉ private, và một instance không có Internet cần đọc file từ S3. Tất cả đều là cùng một câu hỏi: **gói tin đi theo tuyến nào, và gói trả lời đi theo tuyến nào?** Các ví dụ dùng bốn VPC, `orders` 10.0.0.0/16, `search` 10.1.0.0/16, `staging` 10.2.0.0/16 và `shared` 10.100.0.0/16, cùng một văn phòng dùng 192.168.0.0/16.',
    },
    { type: 'heading', text: 'Địa chỉ trước đã, vì chúng khó đổi' },
    {
      type: 'p',
      text: 'Một tuyến trỏ tới một dải địa chỉ, nên hai mạng có ngày cần nối với nhau phải có các dải **không chồng lấn**. Bạn chọn dải khi tạo VPC và sau đó không đổi được; chỉ có thể thêm dải khác. Một VPC lớn nhất là /16 và nhỏ nhất là /28, và AWS giữ lại năm địa chỉ trong mỗi subnet. Vì vậy hãy viết quy hoạch trước khi VPC thứ ba ra đời: một dải lớn cho cả công ty, mỗi VPC một phần /16 hoặc /20 trong đó, chừa khoảng trống để phát triển, và tránh mọi dải mà văn phòng đang dùng. VPC IP Address Manager (IPAM) có thể cấp phát các dải, nhưng một bảng trong Git cũng làm được việc.',
    },
    { type: 'heading', text: 'Peering: đúng hai bên' },
    {
      type: 'p',
      text: 'Một **VPC peering connection** nối hai VPC, cùng hoặc khác tài khoản và Region. Một bên yêu cầu, bên kia chấp nhận, rồi **cả hai** bên thêm tuyến tới dải địa chỉ của nhau. Ở giữa không có gateway, không có nút cổ chai và không có phí theo giờ; bạn chỉ trả tiền cho lưu lượng đi qua zone hoặc Region khác. Security group vẫn áp dụng, và trong cùng một Region, một luật có thể gọi tên security group của VPC bên kia.',
    },
    {
      type: 'code',
      title: 'Peering có bốn bước, và bước thứ tư hay bị quên',
      code: [
        '$ aws ec2 create-vpc-peering-connection --vpc-id "$ORDERS_VPC" --peer-vpc-id "$SHARED_VPC" --peer-owner-id 777788889999',
        '# trong tài khoản của VPC shared:',
        '$ aws ec2 accept-vpc-peering-connection --vpc-peering-connection-id "$PCX"',
        '',
        '# mỗi bên một tuyến',
        '$ aws ec2 create-route --route-table-id "$ORDERS_RTB" --destination-cidr-block 10.100.0.0/16 --vpc-peering-connection-id "$PCX"',
        '$ aws ec2 create-route --route-table-id "$SHARED_RTB" --destination-cidr-block 10.0.0.0/16 --vpc-peering-connection-id "$PCX"',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Peering không có tính bắc cầu',
      text: 'Nếu orders peering với shared, và shared peering với search, thì orders vẫn không tới được search. Một peering connection chỉ giao gói tin tới địa chỉ **của VPC ở đầu bên kia**. Không bảng định tuyến nào thay đổi được điều đó. Quy tắc này cũng đúng với mọi thứ gắn vào VPC bên kia: bạn không dùng được internet gateway, NAT gateway, kết nối VPN hay gateway endpoint của nó. Gói tin bị drop trong im lặng, nên triệu chứng là hết thời gian chờ. Nối đầy đủ 5 VPC cần 10 peering, 10 VPC cần 45.',
    },
    { type: 'heading', text: 'Transit Gateway: một router có nhiều bảng' },
    {
      type: 'p',
      text: '**Transit gateway** là một router theo Region. VPC, kết nối VPN và Direct Connect được cắm vào dưới dạng **attachment**. Giờ một gói tin được định tuyến hai lần: bảng định tuyến của VPC gửi nó tới transit gateway, rồi một **bảng định tuyến của transit gateway** gửi nó đi tiếp. Hai từ quyết định mọi thứ. Một attachment được **associate** với đúng một bảng, là bảng được đọc cho các gói tin đi **từ** nó. Một attachment có thể **propagate** địa chỉ của mình vào nhiều bảng, nghĩa là ai dùng các bảng đó thì tới được **nó**.',
    },
    {
      type: 'table',
      head: ['Bảng', 'Được đọc cho gói tin từ', 'Biết đường tới', 'Tác dụng'],
      rows: [
        ['prod', 'orders, search', 'orders, search, shared, office', 'Production nối với chính nó'],
        ['staging', 'staging', 'shared', 'Staging thấy Git, không thấy production'],
        ['shared', 'shared, office', 'cả năm', 'Gói trả lời tìm được đường về'],
      ],
    },
    {
      type: 'sequence',
      title: 'Staging pull từ Git: gói trả lời dùng một bảng khác',
      actors: ['staging 10.2.11.20', 'Transit gateway', 'shared 10.100.11.20'],
      messages: [
        { from: 0, to: 1, label: 'SYN tới 10.100.11.20', note: 'tuyến của VPC: 10.0.0.0/8 tới transit gateway' },
        { from: 1, to: 2, label: 'SYN', note: 'bảng staging: 10.100.0.0/16 là shared' },
        { from: 2, to: 1, label: 'SYN, ACK tới 10.2.11.20', note: 'tuyến của VPC: 10.0.0.0/8 tới transit gateway' },
        { from: 1, to: 0, label: 'SYN, ACK', note: 'bảng shared: 10.2.0.0/16 là staging. Thiếu tuyến này, gói trả lời chết ở đây.' },
      ],
    },
    {
      type: 'p',
      text: 'Mặc định, một transit gateway mới có một bảng; mọi attachment được associate với nó và propagate vào nó, nên ai cũng tới được ai. Như vậy thì dễ, và thường là quá mở. Việc phân vùng đến từ chỗ **bỏ bớt một tuyến**: staging bị giữ xa production vì bảng của nó không biết production. Bạn có thể thêm một tuyến tĩnh **blackhole** để nói rõ điều đó. Ở eu-west-1, một attachment tốn $0.05 mỗi giờ và lưu lượng tốn $0.02 mỗi GB, theo giá niêm yết lúc viết bài. Vì vậy lưu lượng lớn giữa hai VPC cụ thể có thể đáng có một peering trực tiếp bên cạnh transit gateway; tuyến cụ thể hơn sẽ thắng.',
    },
    { type: 'heading', text: 'Khi hai mạng có cùng địa chỉ' },
    {
      type: 'p',
      text: 'Công ty bạn vừa mua cũng dùng 10.0.0.0/16. Peering thì không tạo được. Transit gateway chấp nhận attachment nhưng không propagate dải đó lần thứ hai. Có ba lối ra đàng hoàng. **Đánh lại địa chỉ** một bên: chậm, và là cách chữa tận gốc duy nhất. **Dịch địa chỉ**: một private NAT gateway hoặc 1:1 NAT của transit gateway cho một bên những địa chỉ khác. Hoặc nhận ra rằng bạn không cần nối hai mạng, mà chỉ cần cung cấp **một dịch vụ**: đó là PrivateLink ở phần dưới, thứ không bận tâm tới chồng lấn vì không có tuyến nào được trao đổi.',
    },
    { type: 'heading', text: 'Đường riêng tới dịch vụ AWS' },
    {
      type: 'p',
      text: 'S3, Secrets Manager và ECR nằm ngoài VPC của bạn, ở các địa chỉ công cộng. Một instance private tới chúng qua NAT gateway; cách này chạy được và tốn $0.048 mỗi GB ở eu-west-1. **VPC endpoint** là con đường ngắn hơn, và có hai loại gần như chỉ giống nhau ở cái tên.',
    },
    {
      type: 'table',
      head: ['', 'Gateway endpoint', 'Interface endpoint'],
      rows: [
        ['Dịch vụ', 'Chỉ S3 và DynamoDB', 'Hầu hết dịch vụ AWS, và dịch vụ của công ty khác'],
        ['Nó là gì', 'Một tuyến tới một prefix list', 'Một network interface có địa chỉ private trong subnet của bạn'],
        ['Điều gì thay đổi', 'Con đường. Tên và địa chỉ công cộng giữ nguyên', 'Có private DNS thì câu trả lời cho cái tên thay đổi'],
        ['Security group', 'Không có cái riêng; client cần egress tới prefix list', 'Có: phải cho phép cổng 443 từ client'],
        ['Từ peering, transit gateway, VPN', 'Không', 'Được, qua địa chỉ hoặc tên DNS riêng của nó'],
        ['Giá ở eu-west-1', 'Miễn phí', '$0.011 mỗi giờ mỗi zone, cộng $0.01 mỗi GB'],
      ],
    },
    {
      type: 'code',
      title: 'Mỗi loại một cái',
      code: [
        '$ aws ec2 create-vpc-endpoint --vpc-id "$ORDERS_VPC" --vpc-endpoint-type Gateway \\',
        '    --service-name com.amazonaws.eu-west-1.s3 --route-table-ids "$APP_RTB" "$WORKERS_RTB"',
        '',
        '$ aws ec2 create-vpc-endpoint --vpc-id "$ORDERS_VPC" --vpc-endpoint-type Interface \\',
        '    --service-name com.amazonaws.eu-west-1.secretsmanager --private-dns-enabled \\',
        '    --subnet-ids "$SUBNET_A" "$SUBNET_B" --security-group-ids "$ENDPOINT_SG"',
        '',
        '# trước và sau, từ một instance trong VPC',
        '$ dig +short secretsmanager.eu-west-1.amazonaws.com',
        '203.0.113.90',
        '$ dig +short secretsmanager.eu-west-1.amazonaws.com',
        '10.0.21.55',
        '10.0.22.55',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Private DNS chuyển tất cả cùng một lúc',
      text: 'Khi bật private DNS, tên bình thường của dịch vụ phân giải ra endpoint với **mọi** client trong VPC, ngay khi endpoint sẵn sàng. Một subnet không được security group của endpoint cho phép sẽ hết thời gian chờ, dù nó chưa bao giờ yêu cầu endpoint nào. Hãy liệt kê mọi bên đang dùng dịch vụ trước. Private DNS còn cần hai thiết lập của VPC là `enableDnsSupport` và `enableDnsHostnames`. Câu trả lời chỉ có hiệu lực trong VPC đó: một VPC peering vẫn nhận câu trả lời công cộng, trừ khi bạn chia sẻ một private hosted zone với nó.',
    },
    { type: 'heading', text: 'Endpoint policy' },
    {
      type: 'p',
      text: 'Một endpoint có thể mang một policy, và mặc định policy đó cho phép mọi thứ. Policy này **không cấp quyền gì cả**: yêu cầu vẫn cần quyền IAM của nó, còn endpoint policy chỉ có thể thu hẹp lại. Chỗ hữu ích nhất của nó là chống đánh cắp. Với credential của **tài khoản riêng của mình**, kẻ tấn công ngồi trên instance của bạn có thể chép dữ liệu của bạn sang bucket của hắn; không policy nào của bạn phủ bucket đó. Một endpoint policy chỉ cho phép tài nguyên thuộc tổ chức của bạn (`aws:ResourceOrgID`) sẽ chặn việc này. Có hai cái bẫy. Một số dịch vụ AWS để file trong bucket của chính chúng: ECR lưu các layer của image trong `prod-eu-west-1-starport-layer-bucket`, nên một policy chặt làm hỏng việc kéo image cho tới khi bạn cho phép đọc bucket đó. Và các bucket policy kiểm tra `aws:SourceIp` không còn khớp nữa, vì lưu lượng qua endpoint không còn đến từ địa chỉ công cộng của bạn; hãy kiểm tra `aws:SourceVpce` hoặc `aws:VpcSourceIp`.',
    },
    { type: 'heading', text: 'PrivateLink: cung cấp một dịch vụ, không phải một mạng' },
    {
      type: 'p',
      text: 'Interface endpoint được xây trên **PrivateLink**, và bạn cũng có thể là bên cung cấp. Đặt một Network Load Balancer trước dịch vụ của bạn, công bố nó thành một endpoint service, và cho phép tài khoản của bên dùng. Bên dùng tạo một interface endpoint và thấy một địa chỉ trong chính subnet của họ. Kết nối chỉ bắt đầu từ phía bên dùng, không gì khác trong VPC của bạn lộ ra, và các dải chồng lấn không thành vấn đề. Hãy dùng transit gateway khi các mạng thuộc về nhau, và PrivateLink khi hai bên chỉ dùng chung một dịch vụ.',
    },
    { type: 'heading', text: 'Vào tới văn phòng' },
    {
      type: 'p',
      text: '**Site-to-Site VPN** chạy qua Internet và được mã hoá bằng IPsec. Mỗi kết nối có hai tunnel kết thúc ở hai Availability Zone khác nhau; hãy cấu hình cả hai, vì thỉnh thoảng AWS dừng một cái để bảo trì. Một tunnel tải được tới 1,25 Gbps, hoặc 5 Gbps với tuỳ chọn lớn trên transit gateway. Nó thường sẵn sàng ngay trong ngày và ổn định tới mức Internet cho phép. **Direct Connect** là một đường truyền vật lý từ trung tâm dữ liệu của bạn tới AWS: độ trễ đều, tới 400 Gbps, lưu lượng ra rẻ hơn, và mất hàng tuần tới hàng tháng để lắp đặt. Nó riêng tư nhưng mặc định **không được mã hoá**, và một đường truyền là một điểm hỏng duy nhất. Cặp thường gặp là Direct Connect cùng một VPN dự phòng.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Gỡ lỗi một đường đi giữa các mạng',
      text: 'Hãy hỏi theo thứ tự này. Cái tên phân giải ra địa chỉ nào, **trên chính máy đang gặp lỗi**? Tuyến nào trong VPC của nó phủ địa chỉ đó? Transit gateway đọc bảng nào cho attachment này? Rồi hỏi lại tất cả từ phía bên kia, cho gói trả lời. Sau đó mới xem tới security group. Reachability Analyzer đi theo chính đường đó dựa trên cấu hình và gọi tên thành phần chặn gói tin.',
    },
  ],
  check: [
    {
      question: 'Orders peering với shared, và shared peering với search. Bạn thêm vào bảng định tuyến của orders một tuyến đưa dải của search tới peering connection. Điều gì xảy ra?',
      options: ['Chạy được nếu shared có tuyến tới search.', 'Chạy được, nhưng chỉ theo chiều từ search tới orders.', 'Chạy được sau khi bạn cho phép lưu lượng trong security group.', 'Gói tin bị drop: peering connection chỉ giao tới địa chỉ của VPC bên kia.'],
      answer: 3,
      explanation: 'Peering không bao giờ bắc cầu, dù bảng định tuyến và security group ghi gì. Hãy peering orders trực tiếp với search, hoặc gắn tất cả vào một transit gateway.',
    },
    {
      question: 'Staging tới được transit gateway, và bảng của nó có tuyến tới shared. Kết nối vẫn hết thời gian chờ. Nguyên nhân nhiều khả năng là gì?',
      options: ['Bảng của attachment shared không có tuyến tới staging, nên gói trả lời bị drop.', 'Transit gateway cần một security group.', 'Staging phải propagate vào bảng của chính nó.', 'Một attachment phải được associate với hai bảng, mỗi chiều một bảng.'],
      answer: 0,
      explanation: 'Gói trả lời được tra trong bảng mà attachment **shared** được associate. Staging phải propagate vào bảng đó. Một attachment luôn chỉ được associate với đúng một bảng.',
    },
    {
      question: 'Bạn tạo interface endpoint cho Secrets Manager và bật private DNS. Security group của nó cho phép subnet của ứng dụng. Instance ở các subnet khác trong VPC gặp điều gì?',
      options: ['Không có gì, chúng vẫn dùng NAT gateway.', 'Chúng hết thời gian chờ, vì cái tên giờ cũng dẫn chúng tới endpoint.', 'Chúng nhận AccessDenied từ endpoint policy.', 'Chúng không phân giải được cái tên.'],
      answer: 1,
      explanation: 'Private DNS đổi câu trả lời cho cả VPC. Các subnet khác bị đưa tới một interface mà security group của nó drop gói tin của chúng. Policy thì sẽ trả lời bằng một lỗi, không phải bằng im lặng.',
    },
    {
      question: 'Câu nào đúng về gateway endpoint cho S3?',
      options: ['Nó cho S3 một địa chỉ private trong subnet của bạn.', 'Có thể dùng nó từ một VPC peering.', 'Nó là một tuyến tới prefix list, miễn phí, và chỉ dùng được cho chính VPC của nó.', 'Policy của nó có thể cấp quyền mà IAM không cho.'],
      answer: 2,
      explanation: 'Cái tên vẫn phân giải ra địa chỉ công cộng; chỉ tuyến đường thay đổi. Không dùng được nó từ ngoài VPC, và endpoint policy chỉ thu hẹp những gì IAM cho phép.',
    },
  ],
};
