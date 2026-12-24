import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Biên là lớp đầu tiên, không phải lớp duy nhất' },
    {
      type: 'p',
      text: 'Mọi thứ một yêu cầu đi qua trước khi tới mã của bạn tạo thành **vành đai** (perimeter): CDN, load balancer, luật tường lửa ở origin, tường lửa ứng dụng web, API gateway. Mỗi lớp có thể loại bỏ lưu lượng xấu rõ ràng, với chi phí thấp và từ sớm. Nhưng không lớp nào biết được một yêu cầu hợp lệ từ người dùng đã đăng nhập có nên được phép hay không; chỉ ứng dụng mới biết điều đó. **Phòng thủ nhiều lớp** (defence in depth) nghĩa là xếp chồng các lớp để mỗi lớp bắt được một phần những gì các lớp khác bỏ sót, và luôn giả định bất kỳ lớp nào cũng có thể thất bại. Lọc gói tin và tường lửa stateful đã có ở Firewall Bastion trên đảo Networking; toà nhà này nói về biên HTTP.',
    },
    {
      type: 'stack',
      title: 'Các lớp một yêu cầu đi qua, từ ngoài vào trong',
      layers: [
        { label: 'CDN hoặc dịch vụ lọc DDoS', detail: 'Dung lượng anycast khổng lồ hấp thụ các đợt flood; chỉ TLS và HTTP hoàn chỉnh mới đi qua', tone: 'muted' },
        { label: 'Tường lửa của origin', detail: 'Cổng 443 chỉ nhận các dải địa chỉ CDN công bố, nên không ai đi vòng qua được', tone: 'muted' },
        { label: 'WAF', detail: 'Chấm điểm từng yêu cầu theo các mẫu tấn công đã biết và chặn khi vượt ngưỡng', tone: 'accent' },
        { label: 'Bộ giới hạn tần suất', detail: 'Một hạn mức yêu cầu cho mỗi client, trên mỗi route; phần vượt nhận 429', tone: 'accent' },
        { label: 'Ứng dụng', detail: 'Xác thực, phân quyền, kiểm tra đầu vào, truy vấn tham số hoá, mã hoá đầu ra', tone: 'primary' },
        { label: 'Dữ liệu', detail: 'Một database user chỉ chạm được vào đúng các bảng của nó', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'DDoS', definition: 'Tấn công từ chối dịch vụ phân tán: rất nhiều máy, thường là botnet hoặc các máy khuếch đại bị lạm dụng, gửi nhiều hơn mức mục tiêu chịu được, dù đó là băng thông, số gói tin, số kết nối hay các yêu cầu tốn kém.' },
        { term: 'WAF', definition: 'Tường lửa ứng dụng web kiểm tra yêu cầu HTTP (đường dẫn, header, tham số, body) để tìm mẫu của các kiểu tấn công đã biết như SQL injection và XSS. OWASP **Core Rule Set** (CRS), chạy trên ModSecurity hoặc Coraza, là bộ rule mã nguồn mở được dùng rộng rãi nhất.' },
        { term: 'Chấm điểm bất thường (anomaly scoring)', definition: 'Các rule của CRS không tự chặn. Mỗi lần khớp cộng thêm vào một điểm số (5 cho rule CRITICAL), và rule `949110` chặn yêu cầu khi tổng điểm chạm `tx.inbound_anomaly_score_threshold`, mặc định là `5`.' },
        { term: 'Token bucket', definition: 'Một kiểu giới hạn tần suất có burst. Mỗi client có một bucket chứa tối đa **burst** token, được nạp lại đều đặn với tốc độ **rate**; mỗi yêu cầu lấy một token, và yêu cầu nào không còn token sẽ nhận `429 Too Many Requests`.' },
        { term: 'X-Forwarded-For', definition: 'Một header mà mỗi proxy nối thêm địa chỉ nó đã nhận kết nối từ đó. Các entry bên trái là do những ai đi trước ghi vào, kể cả chính client.' },
        { term: 'Zero trust', definition: 'Một kiến trúc không cấp gì chỉ vì yêu cầu ở "bên trong" mạng: mọi yêu cầu đều được xác thực, phân quyền và mã hoá dựa trên chính nó, bất kể nó đến từ đâu.' },
      ],
    },
    { type: 'heading', text: 'Ba kiểu flood' },
    {
      type: 'table',
      head: ['', 'Volumetric (theo băng thông)', 'Protocol (theo giao thức)', 'Application (tầng 7)'],
      rows: [
        ['Ví dụ', 'Phản xạ UDP từ các server DNS, NTP hay memcached để mở', 'SYN flood, gói tin phân mảnh', 'HTTP flood vào trang tìm kiếm hay đăng nhập, slowloris'],
        ['Đo bằng', 'Bit mỗi giây', 'Gói tin mỗi giây', 'Yêu cầu mỗi giây'],
        ['Làm cạn', 'Đường truyền vào data centre', 'Bảng kết nối trong tường lửa, load balancer và kernel', 'CPU, database và thời gian bcrypt của ứng dụng'],
        ['Bị chặn bởi', 'Dung lượng phía trên: một CDN hoặc dịch vụ lọc, không bao giờ là origin', 'SYN cookies (`net.ipv4.tcp_syncookies = 1`), một proxy hoàn tất handshake trước', 'Cache, giới hạn tần suất theo client, rule tần suất của WAF, thử thách các client đáng ngờ'],
      ],
    },
    {
      type: 'p',
      text: 'Thứ tự rất quan trọng. Một đòn phản xạ 400 Gbit/s làm đầy đường truyền 10 Gbit/s từ lâu trước khi gói tin nào tới được nginx, nên không cấu hình nào trên origin giúp được: lưu lượng phải được hấp thụ ở phía trên, và đó là lý do origin chỉ nên nhận kết nối từ CDN. Ngược lại, một đợt flood đăng nhập chỉ là vài trăm yêu cầu hợp lệ mỗi giây, rẻ để gửi nhưng đắt để trả lời, và chỉ thứ gì hiểu HTTP mới phân biệt được nó với người dùng thật.',
    },
    { type: 'heading', text: 'WAF so khớp mẫu, và mẫu thì có false positive' },
    {
      type: 'p',
      text: 'CRS chấm điểm mọi tham số của mọi yêu cầu. Một lần khớp CRITICAL cộng 5, ERROR cộng 4, WARNING cộng 3 và NOTICE cộng 2. Ở paranoia level mặc định là 1, chỉ một lần khớp CRITICAL đã đủ để chặn, kèm một dòng log như `Inbound Anomaly Score Exceeded (Total Score: 10)`. Các paranoia level cao hơn (2 đến 4) bật thêm những rule chặt hơn, bắt được nhiều hơn và cũng bắt nhầm nhiều hơn. Điểm yếu nằm sẵn trong thiết kế: WAF nhìn thấy byte chứ không thấy ý định. Một ticket hỗ trợ trích dẫn `<button onclick="...">` trông y hệt một payload XSS, và một cái họ như O\'Brien đứng cạnh chữ "or" có thể trông như SQL injection.',
    },
    {
      type: 'code',
      title: 'REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf: một exclusion hẹp',
      code: [
        '# Body của ticket vốn để chứa HTML được dán vào. Bỏ qua hai rule XSS',
        '# cho đúng tham số đó trên đúng đường dẫn đó, và không gì khác.',
        'SecRule REQUEST_URI "@beginsWith /api/tickets" \\',
        '    "id:1000,phase:1,pass,nolog,\\',
        '    ctl:ruleRemoveTargetById=941100;ARGS:body,\\',
        '    ctl:ruleRemoveTargetById=941160;ARGS:body"',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Tinh chỉnh bằng exclusion, đừng bao giờ bằng ngưỡng',
      text: 'Hãy triển khai WAF ở `SecRuleEngine DetectionOnly` trước, đọc xem nó lẽ ra đã chặn những gì, và viết cho mỗi false positive một exclusion chỉ rõ rule, đường dẫn và tham số. Tăng ngưỡng hay gỡ một rule ở mọi nơi là tắt bảo vệ cho mọi route chỉ để sửa một route. Và WAF không bao giờ là cách sửa chính lỗ hổng: nó bắt được những hình dạng đã biết của một đòn tấn công, kẻ tấn công sẽ viết lại payload cho tới khi có cái lọt qua, nên truy vấn vẫn phải được tham số hoá và đầu ra vẫn phải được mã hoá. (Các mô phỏng trong toà nhà này dùng biểu thức chính quy ngắn thay cho rule CRS thật, vốn dùng libinjection và những mẫu lớn hơn nhiều; còn ID rule, thông điệp, điểm số và ngưỡng là thật.)',
    },
    { type: 'heading', text: 'Giới hạn tần suất bằng token bucket' },
    {
      type: 'p',
      text: 'Một bucket với burst 10 và rate 6 mỗi phút cho phép client gửi mười yêu cầu cùng lúc, sau đó cứ mười giây một yêu cầu. Burst hấp thụ những dao động bình thường, như người dùng gõ sai mật khẩu hai lần; rate là thứ kẻ lạm dụng nhận được về lâu dài. Yêu cầu bị từ chối nên nhận `429 Too Many Requests` (RFC 6585) kèm header `Retry-After`, để client tử tế biết khi nào quay lại. Hãy giới hạn các route tốn kém và nhạy cảm (đăng nhập, đặt lại mật khẩu, tìm kiếm, đăng ký) chặt hơn nhiều so với các thao tác đọc rẻ tiền.',
    },
    {
      type: 'code',
      title: 'nginx: giới hạn đăng nhập theo địa chỉ thật của client',
      code: [
        'set_real_ip_from 10.0.0.0/16;        # các load balancer của ta, và không gì khác',
        'real_ip_header   X-Forwarded-For;',
        'real_ip_recursive on;                # bỏ qua các hop tin cậy, tính từ bên phải',
        '',
        'limit_req_zone $binary_remote_addr zone=login:10m rate=6r/m;',
        'limit_req_status 429;                # mặc định là 503',
        '',
        'location = /api/login {',
        '    limit_req zone=login burst=10 nodelay;',
        '    proxy_pass http://auth_api;',
        '}',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Nói cho chính xác, `limit_req` của nginx là leaky bucket: `burst=10 nodelay` cho khoảng mười yêu cầu vượt mức đi qua ngay, rồi giữ client ở đúng rate, nên nó hoạt động giống một token bucket cỡ mười, xê xích một yêu cầu. Bài lab dùng token bucket chính xác để phép tính dễ theo dõi.',
    },
    { type: 'heading', text: 'Client là ai?' },
    {
      type: 'p',
      text: 'Sau một load balancer hay CDN, peer TCP của mọi yêu cầu đều là proxy, nên giới hạn theo nó sẽ dồn mọi người dùng vào một bucket. Địa chỉ của client nằm trong `X-Forwarded-For`, nhưng chỉ một phần của header đó là tin được. Mỗi proxy nối thêm thứ nó nhìn thấy, nên hãy đọc danh sách **từ bên phải**, bỏ qua địa chỉ của các proxy do bạn vận hành, và dừng ở địa chỉ đầu tiên không phải của bạn: đó là hop cuối cùng mà một proxy tin cậy thực sự quan sát được. Mọi thứ bên trái hơn là do client ghi và có thể là bất cứ gì. Header chuẩn `Forwarded` (RFC 7239) cũng gặp đúng vấn đề này.',
    },
    {
      type: 'sequence',
      title: 'Đây là địa chỉ của ai?',
      actors: ['bot 192.0.2.66', 'load balancer 10.0.0.5', 'nginx'],
      messages: [
        { from: 0, to: 1, label: 'X-Forwarded-For: 100.64.7.1', note: 'do client tự giả mạo' },
        { from: 1, to: 2, label: 'X-Forwarded-For: 100.64.7.1, 192.0.2.66', note: 'peer TCP là 10.0.0.5' },
        { from: 2, to: 1, label: '429, tính cho 192.0.2.66', note: 'địa chỉ ngoài cùng bên phải không phải của ta' },
      ],
    },
    {
      type: 'list',
      items: [
        '**Chỉ định rõ các proxy của bạn.** `set_real_ip_from` trong nginx, `app.set(\'trust proxy\', \'10.0.0.0/16\')` trong Express, `trusted_ips` trong Kong. Tin mọi hop, hay đặt `trust proxy` là `true`, là để client tự chọn địa chỉ của mình.',
        '**Chỉ lấy entry đầu tiên nếu bạn kiểm soát nó.** Giá trị ngoài cùng bên trái là bất cứ thứ gì client gửi. Dùng nó cho giới hạn tần suất, audit log hay allow-list IP là trao quyền quyết định cho kẻ tấn công.',
        '**Lường trước địa chỉ dùng chung.** Một văn phòng, một trường đại học hay CGNAT của nhà mạng di động có thể đặt hàng nghìn người sau một địa chỉ IPv4. Hãy định cỡ burst cho họ, hoặc dùng khoá tốt hơn địa chỉ.',
        '**Giới hạn theo nhiều thứ hơn địa chỉ.** Credential stuffing trải ra trên hàng nghìn residential proxy. Hãy thêm giới hạn theo tài khoản và theo username được thử, và theo dõi tỷ lệ đăng nhập thất bại so với thành công.',
      ],
    },
    { type: 'heading', text: 'Vì sao zero trust không dựa vào vành đai' },
    {
      type: 'p',
      text: 'Mô hình cổ điển là vỏ cứng ruột mềm: VPN hay mạng văn phòng được coi là "tin cậy", và thứ gì ở bên trong cũng chạm được tới mọi thứ khác. Mô hình đó sụp đổ ngay khi một thứ bên trong bị chiếm quyền: một laptop bị phishing đang nối VPN, một server bị với tới qua SSRF, một thư viện phụ thuộc độc hại. Zero trust, được Google phổ biến qua BeyondCorp, bỏ hẳn khái niệm mạng tin cậy: mỗi yêu cầu mang một danh tính đã xác minh (người dùng cộng thiết bị, hoặc chứng chỉ của workload qua mTLS), và mỗi service phân quyền cho nó như thể nó đến từ internet. Vành đai vẫn đáng có, vì nó loại bỏ flood và nhiễu với chi phí thấp, nhưng không gì phía sau được phép coi một yêu cầu là an toàn chỉ vì nơi nó xuất phát.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'VPN và bastion host trong thế giới zero trust',
      text: 'VPN vẫn mã hoá lưu lượng qua các mạng không tin cậy, nhưng nó nên cấp quyền vào những ứng dụng cụ thể chứ không phải cả một subnet. Bastion host, server được gia cố duy nhất mà quản trị viên SSH qua, hữu ích vì nó là một cánh cửa duy nhất được kiểm toán; các công cụ như identity-aware proxy, AWS Systems Manager Session Manager hay chứng chỉ SSH ngắn hạn mang lại đúng cánh cửa ấy mà không cần một khoá dài hạn nằm trên laptop của ai.',
    },
  ],
  check: [
    {
      question: 'nginx chỉ tin 10.0.0.0/16. Một yêu cầu đến từ 10.0.0.5 với X-Forwarded-For: 1.2.3.4, 198.51.100.4. Bộ giới hạn tần suất nên dùng địa chỉ nào?',
      options: ['1.2.3.4, entry đầu tiên', '198.51.100.4, địa chỉ ngoài cùng bên phải không phải proxy tin cậy', '10.0.0.5, peer TCP', 'Cả hai entry, làm hai khoá riêng'],
      answer: 1,
      explanation: 'Load balancer tại 10.0.0.5 được tin cậy và đã nối thêm 198.51.100.4, peer mà nó thực sự thấy. 1.2.3.4 là do chính peer đó ghi và có thể là bất cứ gì; dùng nó làm khoá là để client tự chọn một bucket mới cho mỗi yêu cầu.',
    },
    {
      question: 'WAF chặn các ticket hỗ trợ vì body chứa HTML được dán vào với thuộc tính onclick, khớp rule 941100 và 941160. Các probe tấn công vào route khác cũng được đúng chừng ấy điểm. Cách sửa đúng là gì?',
      options: [
        'Tăng ngưỡng điểm bất thường inbound cho tới khi ticket đi qua',
        'Chuyển WAF sang DetectionOnly',
        'Loại trừ hai rule đó chỉ cho ARGS:body trên /api/tickets',
        'Gỡ rule 941100 và 941160 trên toàn cục',
      ],
      answer: 2,
      explanation: 'False positive được xác định bởi một đường dẫn và một tham số, nên exclusion cũng phải hẹp đúng chừng đó. Ngưỡng, chế độ engine và việc gỡ toàn cục đều áp cho mọi yêu cầu, nên chúng cho các đòn tấn công thật đi qua theo.',
    },
    {
      question: 'Một token bucket có burst 10 và nạp lại 6 token mỗi phút. Một client gửi 10 yêu cầu cùng lúc, rồi yêu cầu thứ 11 sau đó năm giây. Yêu cầu thứ 11 ra sao?',
      options: [
        'Được cho qua, vì burst đã được nạp lại',
        '429, với Retry-After khoảng 5 giây',
        '429, và client bị chặn trọn một phút',
        'Được cho qua, vì trong giây đầu chỉ có 10 yêu cầu',
      ],
      answer: 1,
      explanation: 'Mười yêu cầu đầu làm cạn bucket. Sáu mỗi phút là mười giây một token, nên sau năm giây bucket mới có nửa token: yêu cầu bị từ chối, và token nguyên kế tiếp sẽ có sau khoảng năm giây nữa.',
    },
    {
      question: 'Một đòn phản xạ UDP 300 Gbit/s nhắm vào một site có đường truyền origin 10 Gbit/s. Biện pháp nào giúp được?',
      options: [
        'Một limit_req zone chặt hơn trong nginx',
        'Thêm rule WAF ở paranoia level cao hơn',
        'Hấp thụ lưu lượng ở phía trên, bằng CDN hoặc dịch vụ lọc, và chỉ nhận lưu lượng vào origin từ đó',
        'Bật SYN cookies trên các server origin',
      ],
      answer: 2,
      explanation: 'Đường truyền đã đầy trước khi gói tin nào tới được origin, nên không thứ gì chạy ở đó giúp được. Flood theo băng thông được hấp thụ bởi những mạng có dung lượng lớn hơn rất nhiều, và origin không được để lộ đường đi vòng qua chúng.',
    },
    {
      question: 'Kẻ tấn công phishing được thông tin VPN của một nhân viên. Trong thiết kế zero trust, còn gì đứng giữa họ và service bảng lương?',
      options: [
        'Không gì cả: đã vào VPN là ở trong mạng tin cậy',
        'CDN, thứ lọc các địa chỉ IP độc hại',
        'WAF, thứ chặn các yêu cầu đến từ địa chỉ VPN',
        'Chính service bảng lương, nơi xác thực người dùng và thiết bị ở mọi yêu cầu và phân quyền cho hành động',
      ],
      answer: 3,
      explanation: 'Zero trust không cho điểm vì vị trí mạng. Vào được mạng không có nghĩa là có quyền truy cập: mỗi service vẫn đòi một danh tính đã xác minh, một thiết bị đạt yêu cầu và một quyền cho đúng hành động này.',
    },
  ],
};
