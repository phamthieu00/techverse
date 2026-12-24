import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Vận hành PKI là việc của vận hành' },
    {
      type: 'p',
      text: 'TLS Lighthouse trên đảo Networking đã trình bày bắt tay và cách client kiểm tra chứng chỉ của server: chuỗi, tên, thời hạn. Toà nhà này nói về những gì đến sau khi bạn quyết định dùng TLS **giữa chính các dịch vụ của mình**: cấp chứng chỉ cho hàng trăm workload, buộc các dịch vụ chứng minh mình là ai với nhau bằng **mutual TLS**, xoay vòng mọi chứng chỉ và mọi CA trước khi chúng hết hạn, và xử lý khi một khoá bị lộ. Gần như mọi sự cố TLS trong một hệ thống trưởng thành đều thuộc một trong những việc này, chứ không phải do một cipher bị phá.',
    },
    {
      type: 'stack',
      title: 'Một hệ thống phân cấp CA nội bộ',
      layers: [
        { label: 'Root CA', detail: 'Tự ký, 10 tới 20 năm, `pathlen:1`. Khoá nằm trong một HSM offline và chỉ ký chứng chỉ trung gian cùng CRL, vài lần mỗi năm', tone: 'primary' },
        { label: 'Chứng chỉ trung gian cấp phát', detail: 'Do root ký, 1 tới 3 năm, `pathlen:0`. Online trong Vault, step-ca hoặc một private CA trên cloud; được xoay vòng từ rất lâu trước khi hết hạn', tone: 'accent' },
        { label: 'Chứng chỉ của workload', detail: 'Vài giờ tới vài ngày. Danh tính nằm trong một URI SAN như `spiffe://prod.example.internal/ns/orders/sa/orders`; EKU `clientAuth` và `serverAuth`', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Mutual TLS (mTLS)', definition: 'TLS trong đó server cũng yêu cầu chứng chỉ (`CertificateRequest`) và client chứng minh nó giữ khoá tương ứng (`CertificateVerify`). Cả hai đầu được xác thực trong cùng một lần bắt tay.' },
        { term: 'Trust anchor', definition: 'Một chứng chỉ mà bên kiểm tra chấp nhận không cần chứng minh thêm, nơi việc dựng chuỗi dừng lại. Thường là root. File hay pool chứa chúng gọi là **trust bundle**.' },
        { term: 'SPIFFE ID', definition: 'Một URI đặt tên cho workload, `spiffe://<trust domain>/<path>`, nằm trong SAN của chứng chỉ. Istio, Linkerd và SPIRE đều dùng nó làm danh tính của workload.' },
        { term: 'ACME', definition: 'Giao thức Automatic Certificate Management Environment (RFC 8555): client chứng minh quyền kiểm soát một tên bằng challenge `http-01`, `dns-01` hoặc `tls-alpn-01`, gửi CSR rồi tải chứng chỉ về. Let\'s Encrypt dùng nó, step-ca và Vault cũng hỗ trợ.' },
        { term: 'CRL', definition: 'Danh sách thu hồi chứng chỉ: các serial mà CA đã thu hồi, do CA ký, kèm một mốc `nextUpdate` mà sau đó danh sách bị coi là cũ.' },
        { term: 'OCSP', definition: 'Online Certificate Status Protocol: bên kiểm tra hỏi responder của CA về một serial và nhận lại kết quả đã ký `good`, `revoked` hoặc `unknown`, có hiệu lực tới `nextUpdate` của chính nó.' },
        { term: 'Pinning', definition: 'Chỉ chấp nhận những chứng chỉ hay khoá cụ thể thay vì bất cứ thứ gì một CA tin cậy đã ký. Nó thu hẹp phạm vi tin cậy, và nếu pin sai tầng thì sẽ hỏng ở lần xoay vòng kế tiếp.' },
      ],
    },
    { type: 'heading', text: 'Server kiểm tra gì trong chứng chỉ client' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Chuỗi phải tới được một client CA do bạn chọn.** Không phải các root công khai của hệ điều hành: khi đó bất kỳ CA công khai nào cũng xác thực được bên gọi. Hãy cấu hình một pool riêng (`ClientCAs` trong Go, `ssl_client_certificate` trong nginx, `trusted_ca` trong Envoy) và để client gửi chứng chỉ trung gian kèm theo chứng chỉ lá.',
        '**Thời hạn và mục đích sử dụng khoá.** Chứng chỉ lá và mọi CA phía trên phải còn hiệu lực, và chứng chỉ lá phải có extended key usage `clientAuth`. Go mặc định kiểm tra cả hai.',
        '**Thu hồi, nếu bạn dựa vào nó.** Một bước kiểm tra CRL hoặc OCSP, đặt trong hook như `VerifyConnection` của Go hoặc do proxy đảm nhận. Không nơi nào bật sẵn việc này.',
        '**Phân quyền cho danh tính.** Chuỗi chỉ chứng minh CA của bạn đã cấp chứng chỉ, mà CA của bạn cấp chứng chỉ cho mọi dịch vụ. Hãy đọc SPIFFE ID hoặc SAN và đối chiếu với những gì route này cho phép. Thiếu bước này, bất kỳ pod nào bị chiếm quyền cũng gọi được mọi thứ.',
      ],
    },
    {
      type: 'code',
      title: 'Go: một server mTLS kiểm tra rồi mới phân quyền',
      code: [
        'roots := x509.NewCertPool()',
        'roots.AppendCertsFromPEM(mustRead("/etc/ssl/internal/root.pem")) // root, không phải ca.crt',
        '',
        'srv := &http.Server{Addr: ":8443", Handler: allow(handler,',
        '    "spiffe://prod.example.internal/ns/orders/sa/orders")}',
        'srv.TLSConfig = &tls.Config{',
        '    ClientAuth: tls.RequireAndVerifyClientCert, // không phải RequireAnyClientCert',
        '    ClientCAs:  roots,',
        '    VerifyConnection: checkCRL,                // thu hồi là việc của bạn',
        '    MinVersion: tls.VersionTLS13,',
        '}',
        'srv.ListenAndServeTLS("/etc/tls/tls.crt", "/etc/tls/tls.key")',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Những tuỳ chọn đòi chứng chỉ rồi bỏ qua nó',
      text: '`tls.RequireAnyClientCert` của Go, `ssl_verify_client optional_no_ca` của nginx và `trust_chain_verification: ACCEPT_UNTRUSTED` của Envoy đều chấp nhận chứng chỉ mà không kiểm tra ai đã ký nó. Kẻ tấn công tạo được một chứng chỉ như vậy bằng `openssl req -x509 -subj "/CN=orders"` trong một giây và ghi SAN tuỳ ý vào đó, nên mọi bước kiểm tra danh tính phía sau chỉ là kiểm tra đoạn chữ do kẻ tấn công viết.',
    },
    { type: 'heading', text: 'Vì sao root nằm offline, và nên tin cái gì' },
    {
      type: 'p',
      text: 'Mọi bên kiểm tra trong công ty đều giữ root, nên thay root nghĩa là phải động tới mọi trust store: image, ConfigMap, laptop, hệ thống của đối tác. So với đó, thay một chứng chỉ trung gian rẻ hơn nhiều: thu hồi nó, ký một cái mới, và lần gia hạn kế tiếp sẽ chuyển mọi người sang. Đó là lý do khoá root được tạo trong HSM, chỉ được dùng trong một **key ceremony** có ghi hình và nhiều người cùng có mặt, rồi cất offline; và vì sao nó ký chứng chỉ trung gian với `pathlen:0`, để chúng không tạo thêm được CA nào. **Name constraints** (`permitted;DNS:.internal.example`) còn có thể giới hạn thêm những gì một chứng chỉ trung gian được phép cấp.',
    },
    {
      type: 'p',
      text: 'Nửa còn lại là bên kiểm tra nên tin **root** và để client gửi chứng chỉ trung gian. Một cái bẫy với cert-manager: khoá `ca.crt` của một Secret do CA issuer cấp chứa CA đã ký **chính** chứng chỉ đó, tức là chứng chỉ trung gian hiện hành. Dùng nó làm trust bundle là bạn đã pin một chứng chỉ trung gian mà không hề quyết định như vậy; lần xoay vòng kế tiếp sẽ làm hỏng mọi bên gọi gia hạn trước bạn. Hãy phân phối root riêng, đúng việc mà resource `Bundle` của trust-manager làm.',
    },
    { type: 'heading', text: 'Cấp phát và xoay vòng tự động' },
    {
      type: 'code',
      title: 'cert-manager: một chứng chỉ workload ngắn hạn',
      code: [
        'apiVersion: cert-manager.io/v1',
        'kind: Certificate',
        'metadata: { name: orders-tls, namespace: orders }',
        'spec:',
        '  secretName: orders-tls',
        '  duration: 24h               # mặc định là 2160h (90 ngày)',
        '  renewBeforePercentage: 70   # gia hạn khi còn 70%; mặc định là một phần ba',
        '  uris: [spiffe://prod.example.internal/ns/orders/sa/orders]',
        '  usages: [client auth, server auth]',
        '  privateKey: { algorithm: ECDSA, size: 256, rotationPolicy: Always }',
        '  issuerRef: { kind: ClusterIssuer, name: internal-ca }',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Tự động hoá làm thay đổi ý nghĩa của thời hạn chứng chỉ. Chứng chỉ công khai cũng đang đi theo hướng đó: CA/Browser Forum đã bỏ phiếu giảm dần thời hạn tối đa của chứng chỉ TLS công khai từ 398 ngày xuống 47 ngày vào năm 2029, mức mà không ai quản lý bằng tay được. Khi việc cấp phát là tự động, thời hạn ngắn tốn thêm tải ký và khiến bạn phụ thuộc vào việc CA còn chạy; đổi lại, khoá bị đánh cắp tự mất giá trị. **Cửa sổ gia hạn**, khoảng thời gian từ lúc bắt đầu gia hạn tới lúc chứng chỉ hết hạn, quyết định một sự cố của CA có biến thành sự cố của bạn hay không. cert-manager thử lại một lần cấp thất bại với exponential backoff, 1h, 2h, 4h và cứ thế tới tối đa 32h, nên sau 10 giờ CA ngừng hoạt động, lần thử tiếp theo có thể tới tận 15 giờ sau lần đầu.',
    },
    {
      type: 'table',
      head: ['Thời hạn', 'Gia hạn khi còn một phần ba', 'Số lần gia hạn mỗi workload mỗi ngày', 'Khoá bị đánh cắp dùng được'],
      rows: [
        ['90 ngày', '30 ngày trước khi hết hạn', '1/60', 'tới 90 ngày, trừ khi việc thu hồi tới được mọi bên kiểm tra'],
        ['7 ngày', '56 giờ trước', '1/4,7', 'tới 7 ngày'],
        ['24 giờ', '8 giờ trước', '1,5', 'tới 24 giờ'],
        ['1 giờ', '20 phút trước', '36', 'tới 1 giờ, nhưng CA trục trặc một chút là thành sự cố'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Kinh nghiệm chọn cửa sổ',
      text: 'Hãy để cửa sổ gia hạn dài hơn sự cố CA tệ nhất cộng với backoff khi thử lại, và cảnh báo theo thời gian sống còn lại của chứng chỉ, không phải theo job gia hạn. Một metric như `certmanager_certificate_expiration_timestamp_seconds` trừ thời điểm hiện tại vượt ngưỡng là lời cảnh báo bạn cần, từ rất lâu trước khi client thấy `certificate has expired`.',
    },
    { type: 'heading', text: 'Thu hồi, và vì sao thời hạn ngắn né được nó' },
    {
      type: 'table',
      head: ['Cơ chế', 'Bên kiểm tra biết bằng cách nào', 'Nếu không liên lạc được CA', 'Điểm yếu'],
      rows: [
        ['CRL', 'Tải cả danh sách, làm mới trước `nextUpdate`', 'Giữ danh sách đã cache tới khi hết hạn, rồi phải chọn fail open hay fail closed', 'Việc thu hồi chỉ có hiệu lực ở lần làm mới kế tiếp; danh sách phình to'],
        ['OCSP', 'Hỏi responder về từng chứng chỉ', 'Soft-fail chấp nhận; hard-fail từ chối mọi chứng chỉ', 'Ai chặn được yêu cầu là vượt qua được soft-fail; nó còn cho CA biết ai kết nối tới ai'],
        ['OCSP stapling', 'Chủ chứng chỉ lấy một response đã ký và gửi kèm trong bắt tay', 'Response đã staple vẫn hiệu lực tới `nextUpdate` của nó', 'Chủ yếu cho chứng chỉ server; thiếu staple vẫn được chấp nhận trừ khi đặt Must-Staple'],
        ['Chứng chỉ ngắn hạn', 'Không cần biết gì: chứng chỉ tự hết hạn', 'Không gì thay đổi cho tới khi việc gia hạn bắt đầu thất bại', 'Thời gian phơi nhiễm bằng đúng thời hạn; việc gia hạn phụ thuộc vào CA'],
      ],
    },
    {
      type: 'p',
      text: 'OCSP soft-fail từng được ví như dây an toàn bị đứt đúng lúc đâm xe: kẻ đã có khoá của bạn thường cũng đứng ở vị trí chặn được yêu cầu OCSP. Hard-fail sửa điều đó bằng cách đưa responder vào mọi lần bắt tay, nên độ sẵn sàng của CA trở thành độ sẵn sàng của tất cả. Đó là lý do trình duyệt phần lớn tự phân phối danh sách thu hồi riêng, vì sao Let\'s Encrypt dừng dịch vụ OCSP vào năm 2025 để chuyển sang CRL, và vì sao các service mesh cấp chứng chỉ chỉ sống vài giờ và không kiểm tra thu hồi chút nào. Thu hồi vẫn quan trọng với chứng chỉ dài hạn, và với chứng chỉ trung gian: thu hồi một chứng chỉ trung gian bị lộ chính là việc CRL của root sinh ra để làm.',
    },
    {
      type: 'sequence',
      title: 'OCSP stapling',
      actors: ['client', 'server', 'OCSP responder'],
      messages: [
        { from: 1, to: 2, label: 'yêu cầu OCSP cho serial của chính nó', note: 'khoảng mỗi giờ, chạy nền' },
        { from: 2, to: 1, label: '"good" đã ký, nextUpdate sau 4 ngày' },
        { from: 0, to: 1, label: 'ClientHello kèm status_request' },
        { from: 1, to: 0, label: 'Certificate kèm response đã staple', note: 'client không bao giờ liên lạc với responder' },
      ],
    },
    { type: 'heading', text: 'Bảo vệ khoá' },
    {
      type: 'list',
      items: [
        '**Sinh khoá ngay nơi dùng nó.** Workload hoặc cert-manager tạo khoá và chỉ gửi đi CSR. Một private key từng đi qua e-mail, ticket hay biến CI phải được coi là đã lộ.',
        '**Dùng khoá mới mỗi lần gia hạn.** `rotationPolicy: Always` trong cert-manager. Gia hạn với khoá cũ chỉ kéo dài tuổi thọ của một khoá có thể đã bị đánh cắp.',
        '**Giữ khoá CA ở dạng không xuất được.** Một HSM, một khoá cloud KMS hay một mount transit hoặc PKI của Vault ký giúp bạn và không bao giờ trả khoá ra. Giới hạn ai được gọi thao tác ký, và ghi log mọi lần gọi.',
        '**Thu hẹp quyền trên file.** Mount Secret ở chế độ chỉ đọc với mode `0400` hoặc `0600`, chỉ user của dịch vụ đọc được, và không bao giờ đóng khoá vào image hay commit chúng; kiểu lộ phổ biến nhất là khoá bị dán vào log hoặc repository.',
      ],
    },
    { type: 'heading', text: 'Những cái bẫy của pinning' },
    {
      type: 'p',
      text: 'Pinning nghĩa là tin ít hơn những gì trust bundle cho phép. Pin quá thấp thì việc xoay vòng sẽ làm bạn sập. Pin một chứng chỉ **lá** sẽ hỏng ở mỗi lần gia hạn, mà với chứng chỉ 24 giờ thì là mỗi ngày. Pin một chứng chỉ **trung gian**, thường là vô tình như với `ca.crt` ở trên, sẽ hỏng ở lần xoay chứng chỉ trung gian kế tiếp, với bên nào gia hạn trước. Trình duyệt từng thử pin khoá công khai bằng HPKP rồi bỏ, Chrome gỡ nó ở phiên bản 67, vì một pin sai khoá người dùng khỏi website suốt thời gian `max-age` của header. Với các dịch vụ của chính bạn, root riêng đã là một pin: chỉ CA của bạn mới cấp được dưới nó. Nếu một ứng dụng di động buộc phải pin, hãy pin khoá công khai (hash SPKI) của CA của bạn hoặc của một khoá bạn sẽ chuyển sang, luôn có ít nhất một pin dự phòng, và có cách cập nhật pin mà không cần phát hành bản mới.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Những gì mô phỏng đã đơn giản hoá',
      text: 'Các mô phỏng dùng đồng hồ tính theo phút chẵn bắt đầu từ 2026-01-01, và việc dựng chuỗi chỉ đi theo một đường. Giống Go, mọi chứng chỉ trong `ClientCAs` đều là trust anchor; OpenSSL chỉ chấp nhận anchor không tự ký khi có `X509_V_FLAG_PARTIAL_CHAIN`. Trong lab, các workload gia hạn vào những thời điểm rải đều, CA có hạn mức cố định, và kẻ tấn công được giả định đánh cắp khoá ngay sau khi chứng chỉ được cấp. Các chuỗi lỗi, trường và giá trị mặc định của cert-manager là thật; hãy đối chiếu backoff chính xác và các trường hiện có với phiên bản cert-manager bạn đang chạy.',
    },
  ],
  check: [
    {
      question: 'payments-api dùng tls.RequireAndVerifyClientCert với ClientCAs chứa root nội bộ của bạn. Một pod của dịch vụ reports, có chứng chỉ thật từ CA của bạn, gọi POST /v1/charges. Điều gì nên chặn nó lại?',
      options: ['Bắt tay TLS, vì reports không nằm trong chuỗi', 'Không gì cả: một chứng chỉ hợp lệ từ CA của ta là đủ', 'Một bước phân quyền dựa trên SPIFFE ID trong chứng chỉ', 'CRL, vì reports lẽ ra phải bị thu hồi'],
      answer: 2,
      explanation: 'Kiểm tra chuỗi chỉ chứng minh CA của bạn đã cấp chứng chỉ, và nó cấp cho mọi dịch vụ. Quyết định danh tính này có được gọi route này hay không là một bước riêng mà server phải làm.',
    },
    {
      question: 'Vì sao bên kiểm tra tin root chứ không tin chứng chỉ trung gian cấp phát hiện hành?',
      options: [
        'Root dùng khoá mạnh hơn chứng chỉ trung gian',
        'Root không đổi khi chứng chỉ trung gian xoay vòng, nên bên kiểm tra không phải sửa gì; client gửi chứng chỉ trung gian kèm chứng chỉ lá',
        'Go không dùng được chứng chỉ trung gian làm trust anchor',
        'Chứng chỉ trung gian không ký được chứng chỉ client',
      ],
      answer: 1,
      explanation: 'Tin một chứng chỉ trung gian là pin nó: bên gọi đầu tiên gia hạn từ chứng chỉ kế nhiệm sẽ bị từ chối với lỗi unknown authority. Go vẫn chấp nhận chứng chỉ trung gian làm anchor, và đó chính là lý do lỗi này chạy êm cho tới lần xoay vòng.',
    },
    {
      question: 'CA cấp phát có thể ngừng hoạt động tới 10 giờ, và cert-manager thử lại lần cấp thất bại sau 1h, 2h, 4h, 8h. Với chứng chỉ 24 giờ, thiết lập gia hạn nào giữ mọi chứng chỉ còn hiệu lực qua sự cố?',
      options: ['Mặc định: gia hạn khi còn một phần ba (8 giờ)', 'Gia hạn khi còn 50% (12 giờ)', 'Gia hạn khi còn 70% (khoảng 17 giờ)', 'Thời hạn không quan trọng miễn là việc gia hạn được tự động hoá'],
      answer: 2,
      explanation: 'Một lần gia hạn bắt đầu đúng lúc CA sập sẽ thử lại ở +1h, +3h, +7h và thành công ở +15h. Chỉ cửa sổ dài hơn 15 giờ mới bao được trường hợp đó; 8 hay 12 giờ sẽ để chứng chỉ hết hạn trước khi CA chạy lại.',
    },
    {
      question: 'Vấn đề chính của OCSP soft-fail khi dùng để chống khoá bị đánh cắp là gì?',
      options: [
        'Response OCSP không được ký',
        'Kẻ tấn công chặn được lưu lượng thì cũng chặn được yêu cầu OCSP, và khi đó soft-fail chấp nhận chứng chỉ',
        'Nó chỉ dùng được cho chứng chỉ root',
        'Nó khiến mọi lần bắt tay phụ thuộc vào việc CA còn chạy',
      ],
      answer: 1,
      explanation: 'Soft-fail coi không có câu trả lời là good, và kẻ đang dùng khoá bị đánh cắp thường ở đúng vị trí để đảm bảo không có câu trả lời nào. Phụ thuộc vào CA ở mọi lần bắt tay là vấn đề của hard-fail, lựa chọn ngược lại.',
    },
    {
      question: 'Biện pháp nào dưới đây không làm giảm thiệt hại khi private key của một workload bị lộ?',
      options: [
        'Sinh khoá trên workload và chỉ gửi CSR',
        'rotationPolicy: Always, để mỗi lần gia hạn có khoá mới',
        'Rút ngắn thời hạn chứng chỉ',
        'Pin chứng chỉ lá của workload ở mọi bên gọi',
      ],
      answer: 3,
      explanation: 'Pin chứng chỉ lá không làm gì được kẻ trộm đang giữ đúng khoá và chứng chỉ đó, mà còn làm hỏng mọi bên gọi ở lần gia hạn kế tiếp. Ba biện pháp còn lại hoặc giữ cho khoá không phải di chuyển, hoặc khiến khoá bị đánh cắp nhanh chóng mất giá trị.',
    },
  ],
};
