import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Cánh cửa tự mở khi có người gõ thật lịch sự' },
    {
      type: 'p',
      text: 'Tìm một lỗ hổng trên máy chủ cần cả kỹ năng lẫn may mắn. Nhờ một người mở cửa giúp thì chỉ cần một tin nhắn. **Phishing** là tin nhắn giả làm người bạn tin tưởng và nhờ bạn làm một việc: đăng nhập, chuyển tiền, mở một file, đọc một mã số. Nó có tác dụng cả với người cẩn thận và thông minh, vì nó nhắm đúng lúc họ đang bận. Vì vậy toà nhà này không kết thúc bằng câu “hãy cẩn thận hơn”. Nó nói về những biện pháp vẫn đứng vững khi đã có người bấm vào.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Phishing', definition: 'Tin nhắn lừa đảo gửi cho nhiều người. **Spear phishing** được viết riêng cho một người, dùng các chi tiết về công việc hay dự án của họ.' },
        { term: 'Business e-mail compromise', definition: 'Thư trông như của giám đốc hay nhà cung cấp, yêu cầu thanh toán hoặc báo tài khoản ngân hàng mới. Thường không có link và không có file đính kèm, nên bộ quét chẳng có gì để phát hiện.' },
        { term: 'Tên miền nhái (lookalike domain)', definition: 'Tên miền kẻ tấn công đăng ký cho giống tên thật: `paperb0at.example` với số 0, hoặc `paperboat-billing.example`.' },
        { term: 'MFA fatigue', definition: 'Kẻ tấn công đã có mật khẩu và gửi dồn dập hết thông báo xác nhận này đến thông báo khác, cho tới khi chủ tài khoản bấm Đồng ý chỉ để được yên.' },
        { term: 'Kẻ đứng giữa (adversary in the middle, AiTM)', definition: 'Một trang giả chuyển tiếp mọi thứ tới trang đăng nhập thật rồi trả ngược lại. Nó thu được mật khẩu, mã dùng một lần và thứ giá trị nhất: session cookie.' },
        { term: 'Passkey', definition: 'Một cặp khoá tạo riêng cho một website. Khoá riêng nằm trên thiết bị của bạn, và trình duyệt chỉ dùng nó ở đúng trang mà nó được tạo ra.' },
      ],
    },
    { type: 'heading', text: 'Đọc một lá thư đáng ngờ' },
    {
      type: 'code',
      title: 'Một ví dụ ngắn, mổ xẻ từng phần',
      code: [
        'From:    "Giám đốc" <director@paperb0at.example>       (1)',
        'Subject: Hoá đơn phải trả trong hôm nay                (2)',
        '',
        'Tôi đang họp, nhờ bạn thanh toán trước 12 giờ trưa     (2)',
        'và đừng gọi, tôi không nghe máy được.                  (3)',
      ].join('\n'),
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Nhìn địa chỉ, đừng nhìn tên.** Tên hiển thị muốn ghi gì cũng được. Ở đây tên miền có số 0 thay cho chữ o.',
        '**Hạn chót chỉ còn vài giờ.** Sự gấp gáp có mặt ở đó để bạn không kịp kiểm tra.',
        '**Một lý do để bạn đừng dùng kênh khác.** Đây là dấu hiệu rõ nhất. Yêu cầu thật thì không sợ một cuộc gọi.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Một quy tắc thắng mọi chiêu trò',
      text: 'Mọi yêu cầu chuyển tiền, đổi tài khoản ngân hàng hay hỏi mật khẩu đều phải được xác nhận qua **một kênh thứ hai do chính bạn chọn**: số điện thoại đã có trong danh bạ, không bao giờ là số ghi trong thư. Hãy viết thành quy định của công ty, để không ai phải thấy ngại khi làm theo.',
    },
    { type: 'heading', text: 'Thư này do ai gửi? SPF, DKIM và DMARC' },
    {
      type: 'p',
      text: 'E-mail ra đời mà không có cách nào chứng minh người gửi. Một lá thư mang hai địa chỉ người gửi, và cả hai chỉ là chữ: địa chỉ **phong bì** trong `MAIL FROM`, dùng để trả lại thư không gửi được, và header `From:`, thứ mà người đọc nhìn thấy. Ba bản ghi DNS được thêm vào sau này để bù phần chứng minh. Mỗi bản ghi trả lời một câu hỏi khác nhau.',
    },
    {
      type: 'table',
      head: ['', 'SPF', 'DKIM', 'DMARC'],
      rows: [
        ['Câu hỏi', 'Địa chỉ IP này có được gửi thư cho tên miền phong bì không?', 'Tên miền này có ký lá thư không, và nội dung còn nguyên không?', 'Một trong hai có khớp với tên miền trong `From:` không, và nếu không thì sao?'],
        ['Công bố tại', '`paperboat.example`', '`<selector>._domainkey.paperboat.example`', '`_dmarc.paperboat.example`'],
        ['Ví dụ', '`v=spf1 mx include:_spf.deskhand.example ~all`', '`v=DKIM1; k=rsa; p=MIIB…`', '`v=DMARC1; p=reject; rua=mailto:…`'],
        ['Hỏng khi', 'Thư được chuyển tiếp, vì địa chỉ gửi thay đổi', 'Nội dung bị sửa trên đường đi, ví dụ mailing list chèn thêm chân thư', 'Cả hai cái kia đều không đạt hoặc thuộc về tên miền khác'],
      ],
    },
    {
      type: 'p',
      text: 'Từ khoá quan trọng là **sự khớp miền** (alignment). Bản thân SPF chỉ nhìn vào phong bì, thứ người đọc không bao giờ thấy, nên kẻ giả mạo có thể đạt SPF bằng tên miền của chính mình mà vẫn ghi địa chỉ giám đốc của bạn vào `From:`. DMARC lấp khoảng trống đó: nó đạt khi SPF **hoặc** DKIM đạt, và tên miền được xác nhận khớp với tên miền hiển thị. Ở chế độ relaxed mặc định, tên miền con cũng được tính là khớp; chế độ strict đòi tên giống hệt.',
    },
    {
      type: 'sequence',
      title: 'Một lá thư giả gặp p=reject',
      actors: ['Kẻ giả mạo', 'Server nhận thư', 'DNS công khai'],
      messages: [
        { from: 0, to: 1, label: 'MAIL FROM: bulk-post.example', note: 'SPF đạt cho tên miền này' },
        { from: 0, to: 1, label: 'From: director@paperboat.example' },
        { from: 1, to: 2, label: 'TXT _dmarc.paperboat.example' },
        { from: 2, to: 1, label: 'v=DMARC1; p=reject' },
        { from: 1, to: 0, label: '550 rejected per DMARC policy', note: 'không kết quả đạt nào khớp miền' },
      ],
    },
    { type: 'heading', text: 'Triển khai DMARC mà không mất thư' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Bắt đầu với `p=none` và một địa chỉ nhận báo cáo.** Chưa có gì bị chặn. Các bên nhận sẽ gửi báo cáo tổng hợp hằng ngày (`rua`) về việc ai đang gửi thư bằng tên miền của bạn, và luôn có vài nơi bạn đã quên.',
        '**Làm cho mọi nguồn gửi thật đều đạt và khớp miền.** Nên ưu tiên DKIM với tên miền của chính bạn, vì nó vẫn đúng khi thư được chuyển tiếp. Dùng `include` trong SPF cho những dịch vụ không ký được.',
        '**Giữ SPF ngắn gọn.** Việc đánh giá bản ghi chỉ được tốn tối đa mười lần tra DNS, tính cả các include lồng nhau. Lần thứ mười một biến kết quả thành `permerror`, tức là không đạt. Mỗi tên miền chỉ công bố đúng một bản ghi SPF.',
        '**Chuyển sang `p=quarantine`, rồi `p=reject`,** khi báo cáo cho thấy chỉ còn người lạ là không đạt.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: '~all và -all khác nhau thế nào',
      text: 'Cả hai đều có nghĩa “ngoài ra không ai được phép”. Với `-all`, một số bên nhận từ chối thư trước cả khi đọc chữ ký DKIM, và điều đó làm hại thư được chuyển tiếp. Khi đã có chính sách DMARC, `~all` là lựa chọn phổ biến: SPF báo thất bại mềm, còn DMARC mới là bên quyết định.',
    },
    { type: 'heading', text: 'Điều mà cả ba đều không làm được' },
    {
      type: 'p',
      text: 'Chúng chứng minh **tên miền nào** đã gửi thư. Chúng không chứng minh tên miền đó đáng tin. Ai đăng ký được `paperb0at.example` thì cũng công bố được SPF, DKIM và DMARC hoàn hảo cho nó, và mọi kiểm tra sẽ đạt. Chúng cũng không nói gì về một tài khoản thật đã bị chiếm. Dấu tích xanh trong ứng dụng mail nghĩa là “không bị giả mạo”. Nó không có nghĩa là “an toàn”.',
    },
    { type: 'heading', text: 'Mã dùng một lần bị đánh cắp thế nào' },
    {
      type: 'p',
      text: 'Mã sáu chữ số chứng minh rằng lúc đó bạn đang cầm điện thoại. Nó không chứng minh bạn đã gõ mã vào trang nào. Trang đứng giữa chuyển nguyên trang đăng nhập thật tới bạn, chuyển tiếp những gì bạn gõ trong vài giây, rồi nhận lấy **session cookie** mà trang thật trao ra sau khi đăng nhập thành công. Từ lúc đó kẻ tấn công đơn giản là đang đăng nhập, và đổi mật khẩu có thể không chấm dứt được phiên ấy.',
    },
    {
      type: 'table',
      head: ['Yếu tố thứ hai', 'Mật khẩu bị lộ ở nơi khác', 'Trang đứng giữa', 'Dội thông báo tới khi bạn chịu thua'],
      rows: [
        ['Mã qua tin nhắn', 'Có ích', 'Không giúp được', 'Không bị ảnh hưởng'],
        ['Mã từ ứng dụng', 'Có ích', 'Không giúp được', 'Không bị ảnh hưởng'],
        ['Thông báo: bấm Đồng ý', 'Có ích', 'Không giúp được', 'Dễ bị'],
        ['Thông báo: gõ con số hiện trên màn hình', 'Có ích', 'Không giúp được', 'Khó hơn nhiều'],
        ['Passkey hoặc khoá bảo mật', 'Không có gì để lộ', 'Chặn được', 'Không có gì để bấm'],
      ],
    },
    {
      type: 'p',
      text: 'Passkey (WebAuthn) khác hẳn về bản chất. Nó được tạo cho đúng một tên miền, và bên kiểm tra địa chỉ là **trình duyệt** chứ không phải con người. Ở `login.paperb0at.example`, trình duyệt không tìm thấy passkey nào, nên không có gì để gõ và không có gì để chuyển tiếp. Đó chính là ý nghĩa của “chống phishing”. Điều này chỉ đúng khi tài khoản không âm thầm chấp nhận tin nhắn SMS làm phương án dự phòng.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Khi chuyện đã xảy ra',
      text: 'Hãy làm theo thứ tự này. **Kết thúc mọi phiên**, thu hồi refresh token và đặt lại mật khẩu. **Tìm những gì đã bị thêm vào**: quy tắc chuyển tiếp, yếu tố thứ hai, ứng dụng liên kết, app password. **Xác định những gì đã bị đọc**, và báo cho người bị ảnh hưởng. Và hãy cảm ơn người đã báo cáo: nơi nào phạt người bấm nhầm thì nơi đó sẽ không còn ai báo nữa, mà giờ đầu tiên chính là lúc một báo cáo đáng giá nhất.',
    },
  ],
  check: [
    {
      question: 'Một lá thư ghi From: director@paperboat.example. SPF đạt cho bulk-post.example, không có chữ ký DKIM, và paperboat.example công bố p=reject. Chuyện gì xảy ra?',
      options: ['Thư được chuyển tới, vì SPF đã đạt', 'Thư vào thư rác, vì thiếu DKIM', 'Thư bị từ chối, vì kết quả đạt không khớp với tên miền trong From:', 'Thư được chuyển tới, vì DMARC chỉ gửi báo cáo'],
      answer: 2,
      explanation: 'DMARC cần một kết quả đạt và khớp miền. SPF đạt cho tên miền phong bì của chính kẻ giả mạo, không phải tên miền người đọc nhìn thấy, nên DMARC không đạt và p=reject được áp dụng.',
    },
    {
      question: 'Loại thư nào có thể đạt cả SPF, DKIM và DMARC mà vẫn là lừa đảo?',
      options: ['Thư gửi từ một tên miền nhái do kẻ tấn công đăng ký', 'Thư ghi đúng tên miền của bạn trong From:', 'Thư có nội dung bị sửa', 'Không có: đạt cả ba nghĩa là thư an toàn'],
      answer: 0,
      explanation: 'Các kiểm tra chứng minh tên miền nào đã gửi thư. Chủ của paperb0at.example hoàn toàn có thể cấu hình đúng cho tên miền đó. Các kiểm tra không thể biết rằng người ta sẽ đọc nhầm tên.',
    },
    {
      question: 'Một khách hàng chuyển tiếp mọi thư từ địa chỉ của trường đại học sang hộp thư riêng. Kiểm tra nào vẫn đúng với thư xác nhận đơn hàng của bạn?',
      options: ['SPF, vì phong bì không đổi', 'DKIM, vì chữ ký đi cùng lá thư', 'Cả hai', 'Không cái nào, nên thư chuyển tiếp luôn bị mất'],
      answer: 1,
      explanation: 'Sau khi chuyển tiếp, thư đến từ địa chỉ của trường, địa chỉ này không có trong bản ghi SPF của bạn. Chữ ký DKIM là một phần của lá thư và vẫn hợp lệ miễn là nội dung không bị sửa.',
    },
    {
      question: 'Vì sao passkey chặn được trang đứng giữa còn mã sáu chữ số thì không?',
      options: ['Vì nó dài hơn sáu chữ số', 'Vì nó hết hạn nhanh hơn', 'Vì nó được gửi qua kết nối mã hoá', 'Vì trình duyệt chỉ dùng nó ở đúng tên miền mà nó được tạo ra'],
      answer: 3,
      explanation: 'Mã thì gõ được vào bất kỳ trang nào rồi bị chuyển đi. Passkey gắn với tên miền của nó, và chính trình duyệt làm việc so sánh, nên ở một trang có địa chỉ khác sẽ chẳng có gì để trao ra.',
    },
    {
      question: 'Sáng nay một đồng nghiệp đã đăng nhập vào trang giả, gõ cả mã. Việc đầu tiên cần làm là gì?',
      options: ['Mở một khoá đào tạo về phishing', 'Kết thúc mọi phiên của tài khoản và đặt lại mật khẩu', 'Chặn địa chỉ IP của máy chứa trang giả', 'Chờ báo cáo từ DMARC'],
      answer: 1,
      explanation: 'Nhiều khả năng kẻ tấn công đang giữ một session cookie. Chừng nào các phiên chưa bị kết thúc, mật khẩu mới có thể chưa nhốt được chúng ở ngoài. Ngay sau đó là tìm quy tắc chuyển tiếp và yếu tố thứ hai bị thêm vào.',
    },
  ],
};
