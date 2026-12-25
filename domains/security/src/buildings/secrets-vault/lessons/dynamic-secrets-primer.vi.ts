import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một mật khẩu biết trước ngày kết thúc của mình' },
    {
      type: 'p',
      text: 'Bài học đầu tiên trong toà nhà này đã giới thiệu thông tin xác thực động: pod hỏi Vault, Vault chạy `CREATE ROLE`, và user biến mất khi lease kết thúc. Bài này nói về việc sống chung với điều đó. Mật khẩu cố định hiếm khi hỏng, nhưng đã hỏng thì rất nặng. Mật khẩu theo lease kết thúc **mỗi ngày, đúng như thiết kế**, nên câu hỏi đáng quan tâm nằm ở chỗ khác: ai gia hạn nó, còn thứ gì khác có thể kết thúc nó, chuyện gì xảy ra khi Vault không trả lời được, và lần đăng nhập đầu tiên diễn ra thế nào khi chưa có secret.',
    },
    {
      type: 'code',
      title: 'Database engine, từ đăng nhập quản trị tới user theo lease',
      code: [
        '$ vault write database/config/orders plugin_name=postgresql-database-plugin allowed_roles=orders \\',
        '    connection_url="postgresql://{{username}}:{{password}}@orders-db:5432/orders" \\',
        '    username=vault_admin password=…',
        '$ vault write -f database/rotate-root/orders      # từ giờ chỉ Vault biết mật khẩu này',
        '',
        '$ vault read database/creds/orders',
        'lease_id           database/creds/orders/EXAMPLExxxxxxxxxxxxxxxxx',
        'lease_duration     1h',
        'lease_renewable    true',
        'username           v-kubernet-orders-EXAMPLExxxxxxxxxxxxx-1798106400',
        '',
        '$ vault lease renew database/creds/orders/EXAMPLExxxxxxxxxxxxxxxxx',
        '$ vault lease revoke -prefix database/creds/orders   # sự cố: xoá tất cả ngay',
      ].join('\n'),
    },
    { type: 'heading', text: 'Hai chiếc đồng hồ, cái ngắn hơn quyết định' },
    {
      type: 'p',
      text: '**Lease** là bản ghi Vault giữ về một thứ nó đã giao ra. `default_ttl` cho biết một chu kỳ dài bao lâu, và mỗi lần gia hạn bắt đầu một chu kỳ mới **tính từ bây giờ**, không phải từ lúc chu kỳ cũ hết. `max_ttl` giới hạn tuổi của thông tin xác thực: gia hạn khi đã gần mốc này thì chỉ được cấp phần còn lại. Yêu cầu vẫn thành công, nên một client chỉ ghi "đã gia hạn" mà không đọc thời lượng trả về sẽ chẳng biết gì cả.',
    },
    {
      type: 'table',
      head: ['Thứ kết thúc', 'Đặt ở đâu', 'Kéo theo cái gì'],
      rows: [
        ['Lease của thông tin xác thực', '`default_ttl` và `max_ttl` của database role, bị chặn trên bởi mount', 'Đúng một user database này'],
        ['Vault token đã xin nó', '`token_ttl` và `token_max_ttl` của auth role, bị chặn trên bởi mount', '**Mọi** lease được tạo bằng token này'],
        ['Không cấu hình gì', 'Mức tối đa của hệ thống Vault: 32 ngày nếu chưa đổi', 'Cả token lẫn lease'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Gia hạn lease không phải là gia hạn token',
      text: 'Dòng thứ hai làm hầu hết mọi người bất ngờ. Một service token là cha của các lease nó tạo ra, và khi nó hết hạn hay bị thu hồi thì chúng cũng bị thu hồi, kể cả khi lease vừa được gia hạn một phút trước. Ứng dụng phải gia hạn cả hai, so mức đã xin với mức được cấp, và hành động khi câu trả lời ngắn hơn. Với dịch vụ chạy hàng tháng, **periodic token** (`token_period` trên auth role) không có mức tối đa, nhưng vẫn chết nếu suốt một chu kỳ không được gia hạn.',
    },
    {
      type: 'p',
      text: 'Vậy điểm kết thúc là chuyện bình thường, và ứng dụng cần có kế hoạch cho nó. Vault Agent gia hạn khi đã qua khoảng hai phần ba lease, và khi không kéo dài thêm được thì đăng nhập lại, đọc thông tin xác thực mới rồi ghi ra tệp. Nửa còn lại là việc của bạn: **đọc lại tệp và chuyển connection pool sang**. Kết nối mới dùng user mới, kết nối cũ làm nốt việc rồi được đóng, sớm hơn nhiều so với lúc user cũ bị xoá. Phần lớn pool làm được điều này nhờ thời gian sống tối đa của kết nối và một callback lấy mật khẩu. Tắt tiến trình đi cũng được, nhưng nó cắt ngang mọi thứ đang dở dang.',
    },
    { type: 'heading', text: 'Secret đầu tiên' },
    {
      type: 'p',
      text: 'Nếu workload cần một secret để lấy các secret của mình thì bạn mới dời bài toán đi chứ chưa giải. Lối ra là để một **nền tảng đứng ra làm chứng cho workload**. Trên Kubernetes, pod đưa token service account, và Vault hỏi API server xem nó có thật không. Trên AWS, instance ký một request bằng role của nó, và Vault gửi request đó tới AWS để biết ai đã ký. Trong CI, job đưa OIDC token của lần chạy. Hãy ràng buộc Vault role thật chặt: service account **và** namespace, một role ARN, một repository **và** một nhánh. Role gắn với `*` là trao secret của bạn cho mọi pod trong cluster.',
    },
    {
      type: 'p',
      text: 'Server trong tủ rack của chính bạn thì không có nền tảng như vậy. Khi đó AppRole tách việc đăng nhập thành RoleID và SecretID, còn **response wrapping** bảo vệ khâu bàn giao. Vault giữ lại câu trả lời và trả về một token chỉ mở được đúng một lần. Kẻ trộm vẫn có thể nhanh hơn, nhưng khi đó server thật nhận `wrapping token is not valid or does not exist`, và điều này phải kích hoạt báo động chứ không phải thử lại. Trước khi mở, server cũng nên tra cứu token và kiểm tra creation path đúng như mong đợi, nếu không thì có thể ai đó đã đọc nội dung rồi bọc lại.',
    },
    { type: 'heading', text: 'Policy và audit: một pod bị chiếm xin được những gì, và ai sẽ biết' },
    {
      type: 'p',
      text: 'Policy liệt kê path và capability, mọi thứ khác bị từ chối, và một `deny` tường minh thắng mọi capability khác trên cùng path. Nhưng path cụ thể nhất được chọn trước, nên `deny` trên `secret/*` không chặn được quyền cấp trên `secret/app`. `*` khớp theo tiền tố và chỉ đứng được ở cuối path; `+` thay cho một đoạn path. `database/creds/*` trông gọn gàng cho tới khi có người thêm role tên `admin`, và từ hôm đó pod nào cũng xin được nó. Hãy kiểm tra bằng `vault token capabilities <token> <path>`, với một token chỉ có đúng policy này, đừng bao giờ với root token: root qua được tất cả. Root token sinh ra lúc khởi tạo nên bị huỷ ngay khi lần đăng nhập quản trị đầu tiên chạy được; `vault operator generate-root` sẽ tạo cái mới khi đủ người giữ khoá đồng ý; từ Vault 2.0 nó còn cần một token hợp lệ, nên hãy giữ sẵn một cách đăng nhập thứ hai.',
    },
    {
      type: 'p',
      text: '**Audit device** ghi lại mọi request và response, phần lớn giá trị được thay bằng mã băm có khoá, nên bạn kiểm tra được một secret đã biết có xuất hiện hay không mà log không hề chứa nó. Vault rất nghiêm khắc ở điểm này, và từ đó sinh ra một sự cố không ngờ tới: nếu có bật audit device mà không cái nào ghi được, nó từ chối trả lời. Vì vậy một đĩa log đầy sẽ làm Vault ngừng phục vụ tất cả mọi người. HashiCorp khuyến nghị ít nhất hai device; hãy đặt chúng trên hai đường khác nhau, chẳng hạn một tệp và một socket, xoay vòng tệp log, và cảnh báo theo dung lượng trống.',
    },
    { type: 'heading', text: 'Niêm phong: khi Vault không đọc được chính đĩa của mình' },
    {
      type: 'stack',
      title: 'Khoá sau khoá',
      layers: [
        { label: 'Unseal key', detail: 'Mặc định được chia theo thuật toán Shamir thành 5 phần, đủ 3 phần bất kỳ là dùng được; hoặc được thay bằng một khoá trong KMS trên cloud hay HSM (auto-unseal)', tone: 'warn' },
        { label: 'Root key', detail: 'Được giải mã bằng unseal key và chỉ nằm trong bộ nhớ', tone: 'primary' },
        { label: 'Khoá mã hoá (keyring)', detail: 'Được giải mã bằng root key', tone: 'accent' },
        { label: 'Storage', detail: 'Mọi thứ Vault ghi xuống: secret, lease, policy. Không đọc được nếu thiếu các lớp trên', tone: 'muted' },
      ],
    },
    {
      type: 'p',
      text: 'Sau mỗi lần khởi động lại, Vault ở trạng thái **sealed** (niêm phong): tiến trình vẫn chạy, nhưng root key chỉ từng tồn tại trong bộ nhớ. Với các phần khoá Shamir, con người phải unseal từng node bằng tay. Với **auto-unseal**, node hỏi một khoá KMS lúc khởi động. Cách này tiện hơn nhiều, và cũng là một phụ thuộc mới: nếu khoá KMS bị xoá vĩnh viễn thì dữ liệu trong Vault mất luôn, kể cả bản sao lưu. Recovery key bạn nhận được khi dùng auto-unseal chỉ để cho phép các thao tác như tạo root token; chúng không unseal được gì. Hãy bảo vệ khoá KMS khỏi bị xoá, và diễn tập việc khởi động lại.',
    },
    {
      type: 'table',
      head: ['Khi Vault ngừng hoặc bị niêm phong', 'Chuyện gì xảy ra'],
      rows: [
        ['Ứng dụng đang chạy với thông tin xác thực còn hạn', 'Vẫn chạy tiếp. Vault không nằm trên đường tới database'],
        ['Lần gia hạn kế tiếp của nó', 'Thất bại với mã 503. Thông tin xác thực kết thúc khi hết TTL, vì Postgres biết ngày đó nhờ `VALID UNTIL`'],
        ['Pod mới, một lần deploy, autoscaling', 'Không đăng nhập được nên không khởi động được. Thường là điều đầu tiên người ta nhận ra'],
        ['Các lease đã hết hạn', 'Được dọn sau khi Vault trở lại, và có thể dọn hỏng nếu lúc đó không kết nối được database'],
        ['Dịch vụ dùng transit', 'Dừng ngay lập tức: mỗi lần mã hoá là một request tới Vault'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Chọn TTL từ hai câu hỏi',
      text: 'Vault được vắng mặt bao lâu mà không ai nhận ra? Trường hợp xấu nhất là nó biến mất ngay trước một lần gia hạn, nên client gia hạn sau hai phần ba TTL chỉ còn lại một phần ba: TTL 8 giờ chịu được khoảng 2 giờ 40 phút ngừng hoạt động. Một bản sao bị đánh cắp được dùng bao lâu? Đó là `max_ttl`, không phải TTL, vì chủ nhân hợp lệ vẫn đang gia hạn nó. TTL ngắn đi với mức tối đa dài thì được cái dở của cả hai.',
    },
    { type: 'heading', text: 'Transit: mã hoá mà không cầm khoá' },
    {
      type: 'p',
      text: 'Có những dữ liệu phải do chính ứng dụng mã hoá, ví dụ mã số thuế trong một bảng mà nhiều người được truy vấn. **Transit** engine giữ khoá và làm phép tính: ứng dụng gửi plaintext và nhận về `vault:v1:…`. Con số là phiên bản khoá. Sau khi xoay vòng, giá trị cũ vẫn đọc được, `rewrap` chuyển chúng sang phiên bản mới mà không để lộ cho job thực hiện việc đó, và cuối cùng `min_decryption_version` khép phiên bản cũ lại. Với object lớn, hãy xin một data key rồi mã hoá tại chỗ, đúng kiểu envelope encryption trong bài đầu tiên. OpenBao, bản fork mã nguồn mở của Vault, có cùng engine và cùng các ý tưởng này.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Các mô phỏng đã đơn giản hoá điều gì',
      text: 'Token và thông tin xác thực được lấy cùng một lúc và gia hạn theo cùng một lịch, và client thay thông tin xác thực ngay ở lần gia hạn đầu tiên bị cấp thiếu. Việc thu hồi không mất thời gian; trên thực tế, database không kết nối được sẽ để lại những lease mà Vault thử lại nhiều lần rồi cuối cùng đánh dấu là irrevocable. Giá trị mặc định và thông báo lỗi là của Vault 1.x và 2.x tại thời điểm viết bài.',
    },
  ],
  check: [
    {
      question: 'Database role có max_ttl=24h. Auth role có token_max_ttl=4h. Ứng dụng gia hạn cả hai đúng giờ. Khi nào user database của nó biến mất?',
      options: ['Sau 24 giờ, mức tối đa của lease', 'Không bao giờ, vì cả hai đều được gia hạn đúng giờ', 'Sau 28 giờ, tổng của hai mốc', 'Sau 4 giờ, khi token kết thúc và Vault thu hồi các lease nó đã tạo'],
      answer: 3,
      explanation: 'Lease thuộc về token. Khi token chạm mức tối đa của riêng nó, mọi thứ nó tạo ra đều bị thu hồi, dù lease còn bao nhiêu thời gian.',
    },
    {
      question: 'Vault bị niêm phong sau một lần khởi động lại lúc nửa đêm. Thứ nào sau đây hỏng trước tiên?',
      options: ['Một pod đang được khởi động trên node mới', 'Một pod đang chạy mà thông tin xác thực còn sáu giờ', 'Truy vấn trên các kết nối đã mở sẵn', 'Đọc các dòng cũ từ Postgres'],
      answer: 0,
      explanation: 'Pod mới chưa có gì và phải đăng nhập vào Vault. Pod đang chạy sống bằng thứ nó đang giữ cho tới khi hết TTL.',
    },
    {
      question: 'Một server mới thử unwrap wrapping token của mình và nhận "wrapping token is not valid or does not exist". Nên làm gì?',
      options: ['Thử lại mỗi vài giây cho tới khi được', 'Xin công cụ triển khai SecretID ở dạng rõ', 'Dừng lại, báo động và tra audit log xem ai đã mở nó', 'Nâng wrap TTL lên một ngày để nó không thể hết hạn'],
      answer: 2,
      explanation: 'Có thể token chỉ đơn giản là hết hạn, nhưng cũng có thể kẻ khác đã mở nó, và cho thấy đúng điều này chính là mục đích của nó. Hãy coi đó là sự cố cho tới khi audit log nói khác.',
    },
    {
      question: 'Mọi request tới Vault đột nhiên thất bại, dù nó đang unsealed và storage vẫn khoẻ. Audit device duy nhất ghi ra tệp. Nguyên nhân dễ xảy ra là gì?',
      options: ['Root token đã hết hạn', 'Đĩa chứa audit log bị đầy, và Vault từ chối làm việc khi không ghi được audit', 'Mọi lease kết thúc cùng một lúc', 'Policy tên default đã bị xoá'],
      answer: 1,
      explanation: 'Nếu không audit device nào đang bật ghi được request thì Vault không phục vụ request đó. Một device thứ hai trên đường khác giúp một đĩa đầy không trở thành sự cố.',
    },
  ],
};
