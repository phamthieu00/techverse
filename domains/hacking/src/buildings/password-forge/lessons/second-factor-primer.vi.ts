import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Hãy coi như mật khẩu đã lộ' },
    {
      type: 'p',
      text: 'Bài đầu tiên trong lò rèn này kết thúc với credential stuffing: mật khẩu đúng ngay lần thử đầu, vì chủ của nó đã dùng nó ở cả nơi khác. Từ đó trở đi, mọi thứ trông vào yếu tố thứ hai. Nó không phải lá chắn thần kỳ. Nó là một giao thức nhỏ gồm một bí mật dùng chung, một chiếc đồng hồ, một bộ đếm và một lối ra cho người mất điện thoại, và cả bốn phần đó đều từng là chỗ yếu trong các sự cố có thật. Đòi yếu tố nào với ai là chuyện chính sách, đã có Cổng gác Danh tính trong Pháo đài Bảo mật bàn tới. Ở đây bạn sẽ thấy từng phần hoạt động ra sao và gãy ở đâu.',
    },
    { type: 'heading', text: 'Sáu chữ số từ một bí mật và một chiếc đồng hồ' },
    {
      type: 'p',
      text: 'Ứng dụng xác thực không nhận mã từ đâu cả. Nó tự tính, và máy chủ cũng vậy. Khi bạn quét mã QR, hai bên lưu cùng một bí mật ngẫu nhiên. Về sau, cả hai lấy Unix time hiện tại chia cho 30 và dùng kết quả làm bộ đếm. Bí mật và bộ đếm được đưa vào HMAC, rồi kết quả được rút ngắn còn sáu chữ số. Đó là **TOTP** (RFC 6238). Nó xây trên **HOTP** (RFC 4226), vốn làm y như vậy với một bộ đếm tăng lên sau mỗi lần dùng.',
    },
    {
      type: 'code',
      title: 'Bên trong mã QR có gì (với bí mật thử nghiệm của RFC)',
      code: [
        'otpauth://totp/Paperboat:linh@paperboat.example',
        '    ?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ    base32, 20 byte',
        '    &issuer=Paperboat&algorithm=SHA1&digits=6&period=30',
      ].join('\n'),
    },
    {
      type: 'code',
      title: 'Tính tay một mã: Unix time 59, một test vector đã công bố',
      code: [
        'bộ đếm     59 / 30 = 1                       dạng 8 byte: 0000000000000001',
        'HMAC-SHA-1 75a48a19d4cbe100644e8a c1397eea 747a2d33ab',
        '                                  ^^^^^^^^          ^',
        'offset     4 bit cuối: 0xb = 11   lấy 4 byte từ vị trí 11',
        'con số     0xc1397eea bỏ bit đầu          = 0x41397eea = 1094287082',
        'mã         sáu chữ số cuối                = 287082',
      ].join('\n'),
    },
    {
      type: 'bitfield',
      title: 'Bốn byte được chọn',
      width: 32,
      fields: [
        { label: 'bỏ', bits: 1, tone: 'muted' },
        { label: 'số 31 bit, chia lấy dư cho 1.000.000', bits: 31, tone: 'primary' },
      ],
    },
    {
      type: 'p',
      text: 'Bước chọn ra bốn byte được gọi là **dynamic truncation** (cắt động). Chính kết quả HMAC cho biết phải cắt ở đâu, và bit đầu được bỏ đi để không ngôn ngữ lập trình nào hiểu nhầm con số thành số âm. RFC 6238 còn liệt kê các mã tám chữ số cho bí mật này: `94287082` tại thời điểm 59, `07081804` tại thời điểm 1111111109. Nếu có lúc bạn viết hoặc review đoạn mã kiểu này, hãy thử nó với những giá trị đó. Ngoài việc ấy ra, hãy dùng một thư viện đang được bảo trì.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Điều này có nghĩa gì với cơ sở dữ liệu của bạn',
      text: 'Mật khẩu lưu dưới dạng hash được, còn bí mật TOTP thì không: máy chủ cần nó để tính. Ai đọc được bảng đó thì tạo được mã hợp lệ cho tất cả mọi người. Hãy mã hoá các bí mật bằng một khoá nằm ngoài cơ sở dữ liệu, và đừng bao giờ ghi mã hay bí mật vào log. Passkey không vướng chuyện này, vì máy chủ chỉ giữ khoá công khai.',
    },
    { type: 'heading', text: 'Cửa sổ: đồng hồ không bao giờ đúng hẳn' },
    {
      type: 'p',
      text: 'Đồng hồ điện thoại luôn lệch một chút, và gõ mã cũng mất thời gian. Vì vậy máy chủ chấp nhận cả các bước lân cận. RFC 6238 khuyên cho phép tối đa **một bước** để bù độ trễ trên đường truyền. Với một bước ở mỗi bên thì lúc nào cũng có ba mã hợp lệ. Đó là lý do một mã vẫn dùng được thêm một lúc sau khi ứng dụng đã chuyển sang mã mới. Cửa sổ rộng hơn giải quyết chuyện của vài chiếc đồng hồ sai bằng cách bắt mọi người trả giá: nhiều mã để đoán trúng hơn, và mã bị đánh cắp sống lâu hơn. Tốt hơn là nhắc người dùng “hãy kiểm tra giờ trên điện thoại”, hoặc lưu lại độ lệch của từng thiết bị như RFC mô tả.',
    },
    {
      type: 'table',
      head: ['Số bước mỗi bên', 'Số mã cùng hợp lệ', 'Điện thoại được phép lệch (gõ mất 10 giây)', 'Xác suất sau 100 lần đoán'],
      rows: [
        ['0', '1', 'không chút nào: mã gõ vào cuối bước sẽ bị từ chối', '0,01%'],
        ['1', '3', '20 giây', '0,03%'],
        ['4', '9', '110 giây', '0,09%'],
        ['10', '21', '290 giây', '0,21%'],
      ],
    },
    { type: 'heading', text: 'Ba quy tắc máy chủ không được quên' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Mỗi mã chỉ chấp nhận một lần.** Trong cửa sổ của nó, một mã bị nhìn trộm qua vai hay nằm trong file log vẫn dùng lại được. Hãy lưu bộ đếm của mã được chấp nhận gần nhất và từ chối mọi mã từ đó trở về trước. RFC 6238 bắt buộc điều này, và các thư viện thường để bạn tự lo.',
        '**Đếm lần sai theo tài khoản, không theo phiên.** Sáu chữ số chỉ có một triệu khả năng, trong đó ba cái hợp lệ. Sau khoảng 231.000 lần đoán, xác suất trúng là một nửa. Mười lần đoán mỗi giây thì chỉ mất một đêm. Một giới hạn quay về 0 với mỗi phiên mới, địa chỉ mới hay mã mới gửi thì không phải là giới hạn. NIST SP 800-63B cho phép tối đa 100 lần sai liên tiếp trên mỗi tài khoản, và nói rõ rằng việc tạo mã mới không được đặt lại bộ đếm.',
        '**Hãy coi mã sai đi sau mật khẩu đúng là một tin quan trọng.** Nó có nghĩa là ai đó đã biết mật khẩu. Hãy báo cho chủ tài khoản, đừng chờ tới lần thử thứ mười.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Giới hạn cũng có thể bị dùng để chống lại chủ tài khoản',
      text: 'Nếu tài khoản bị khoá cả ngày sau ba lần sai, thì ai biết mật khẩu cũng khoá được chủ của nó mỗi ngày. Nên chọn kiểu tạm khoá tăng dần, ban đầu chỉ vài phút, và để ngỏ một lối không thể đoán, chẳng hạn passkey.',
    },
    { type: 'heading', text: 'Tin nhắn SMS và số điện thoại biết đi' },
    {
      type: 'p',
      text: 'Mã gửi qua SMS không được tính trên điện thoại. Nó tới tay bất kỳ ai đang giữ **số điện thoại**, mà điều đó do nhà mạng quyết định. Trong một vụ **SIM swap** (đánh tráo SIM), kẻ tấn công thuyết phục hoặc mua chuộc ai đó ở nhà mạng chuyển số sang một SIM mới. Điện thoại nạn nhân mất sóng, còn mã thì về chỗ khác. NIST xếp SMS và cuộc gọi thoại vào loại **restricted** (bị hạn chế): vẫn được dùng, nhưng bạn phải đánh giá rủi ro, đưa ra phương án thay thế, và để ý các dấu hiệu như SIM vừa bị đổi. SMS vẫn tốt hơn nhiều so với chỉ có mật khẩu. Nó là lựa chọn kém cho những người đáng để kẻ xấu bỏ công, và là lối vòng rất dở để tránh một yếu tố mạnh hơn.',
    },
    { type: 'heading', text: 'Thông báo push và những ngón tay mệt mỏi' },
    {
      type: 'p',
      text: 'Với push thì không cần gõ gì: “Bạn đang đăng nhập phải không? Đồng ý hay Từ chối”. Kẻ tấn công có mật khẩu gửi hết thông báo này tới thông báo khác, nếu cần thì giữa đêm, có khi kèm một cuộc gọi từ “phòng IT”. Chỉ một cú bấm là đủ. Đó là **push fatigue** (dội thông báo tới khi mệt). Cách chữa là **number matching** (khớp số): trang đăng nhập hiện một con số, và ứng dụng hỏi lại con số đó. Người không hề đăng nhập thì chẳng có số nào để gõ. Microsoft Authenticator bật sẵn cơ chế này cho thông báo push, người dùng không tắt được, và hướng dẫn hiện hành của NIST không còn chấp nhận kiểu chỉ yêu cầu so rồi bấm đồng ý. Hãy giới hạn cả số lần gửi thông báo, và để nút “Không phải tôi” phát cảnh báo.',
    },
    { type: 'heading', text: 'Trang đứng giữa' },
    {
      type: 'sequence',
      title: 'Yếu tố nào do con người mang qua thì đều chuyển tiếp được',
      actors: ['bạn', 'login.paperb0at.example', 'login.paperboat.example'],
      messages: [
        { from: 0, to: 1, label: 'mật khẩu' },
        { from: 1, to: 2, label: 'mật khẩu', note: 'chỉ sau vài giây' },
        { from: 2, to: 1, label: 'hãy xác nhận bằng số 47' },
        { from: 1, to: 0, label: 'hãy xác nhận bằng số 47', note: 'con số đúng, trang thì sai' },
        { from: 0, to: 2, label: 'gõ con số vào ứng dụng' },
        { from: 2, to: 1, label: 'session cookie' },
      ],
    },
    {
      type: 'p',
      text: 'Cầu tàu Phishing đã mô tả một trang như vậy hoạt động ra sao. Điều quan trọng ở đây là vì sao nó thắng mọi yếu tố kể trên: một mã, một cú bấm hay một con số cho biết **rằng** bạn có mặt, chứ không cho biết bạn đang **ở đâu**. **Passkey** lấp khoảng trống này. Khi đăng nhập, chính trình duyệt chứ không phải con người đưa địa chỉ trang vào phần dữ liệu được ký, và nó chỉ đưa khoá ra cho đúng tên miền mà khoá được tạo. Ở sai trang thì không có khoá, không có mã, và không có quyết định nào để mà sai. Đó là ý nghĩa của cụm từ **phishing-resistant** (chống được phishing).',
    },
    {
      type: 'table',
      head: ['Yếu tố', 'Đoán mò', 'Số bị chuyển đi', 'Ngón tay mệt mỏi', 'Trang đứng giữa'],
      rows: [
        ['Mã SMS', 'Cần giới hạn', 'Thất thủ', 'Không ảnh hưởng', 'Thất thủ'],
        ['Mã từ ứng dụng (TOTP)', 'Cần giới hạn', 'Không ảnh hưởng', 'Không ảnh hưởng', 'Thất thủ'],
        ['Push, bấm Đồng ý', 'Không có gì để đoán', 'Không ảnh hưởng', 'Thất thủ', 'Thất thủ'],
        ['Push kèm con số', 'Cần giới hạn', 'Không ảnh hưởng', 'Đứng vững', 'Thất thủ'],
        ['Passkey, khoá bảo mật', 'Không có gì để đoán', 'Không ảnh hưởng', 'Không có gì để bấm', 'Đứng vững'],
      ],
    },
    { type: 'heading', text: '“Tôi bị mất điện thoại”' },
    {
      type: 'p',
      text: 'Một tài khoản chỉ mạnh bằng **lối vào yếu nhất** của nó. Gặp passkey, kẻ tấn công không tìm cách phá. Chúng bấm “Thử cách khác” hoặc gọi cho bộ phận hỗ trợ. Giọng nói thân thiện và vội vã, còn đáp án cho các câu hỏi bảo mật thì nằm sẵn trong vụ lộ dữ liệu gần nhất. Vì vậy hãy thiết kế việc khôi phục như một lần đăng nhập đúng nghĩa, cẩn thận ngang với lối chính.',
    },
    {
      type: 'list',
      items: [
        '**Hai phương tiện ngay từ đầu.** Khi người dùng cài passkey đầu tiên, hãy mời họ thêm passkey thứ hai hoặc một khoá bảo mật. Khi đó mất điện thoại chỉ là phiền phức chứ không phải tình huống khẩn cấp.',
        '**Mã khôi phục:** ngẫu nhiên, dùng một lần, lưu dưới dạng hash, chỉ hiện một lần. NIST yêu cầu ít nhất 64 bit cho mã mà người dùng cất giữ, tức khoảng 13 ký tự base32. Sáu chữ số không đủ cho một thứ không bao giờ hết hạn.',
        '**Bộ phận hỗ trợ không quyết định bằng tai.** Họ gọi lại một số đã có trong hồ sơ từ lâu, hoặc hỏi người quản lý, hoặc kiểm tra giấy tờ tuỳ thân qua video. Họ không bao giờ đọc mã qua điện thoại và không bao giờ đăng ký yếu tố mới hộ người gọi.',
        '**Mỗi lần khôi phục đều gửi thông báo** tới mọi địa chỉ đã biết của tài khoản, và những bước nhạy cảm như đổi tài khoản nhận tiền phải chờ chừng một ngày.',
        '**Không hạ cấp trong im lặng.** Nếu đã cài passkey mà tin nhắn SMS vẫn được chấp nhận, thì tài khoản đó đang được bảo vệ bằng tin nhắn SMS.',
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'HOTP', definition: 'Mã dùng một lần tính từ một bí mật và một bộ đếm tăng lên sau mỗi lần dùng (RFC 4226).' },
        { term: 'TOTP', definition: 'HOTP lấy thời gian làm bộ đếm, thường theo bước 30 giây (RFC 6238).' },
        { term: 'Number matching', definition: 'Thông báo push chỉ duyệt được khi gõ con số đang hiện trên trang đăng nhập.' },
        { term: 'SIM swap', definition: 'Chuyển một số điện thoại sang SIM của kẻ tấn công nhờ nhà mạng, bằng cách lừa hoặc mua chuộc.' },
      ],
    },
  ],
  check: [
    {
      question: 'Máy chủ cho phép năm mã sai mỗi phiên đăng nhập, sau đó người dùng phải đăng nhập lại. Kẻ tấn công biết mật khẩu. Giới hạn này tốt tới đâu?',
      options: [
        'Tốt: năm trên một triệu mã thì gần như chẳng là gì',
        'Vô giá trị: mỗi phiên mới lại cho năm lần thử, nên số lần đoán là không giới hạn',
        'Tốt, miễn là cửa sổ chỉ có một bước',
        'Vô giá trị, vì có thể tính ra mã mới từ các mã cũ',
      ],
      answer: 1,
      explanation: 'Kẻ tấn công đăng nhập bao nhiêu lần tuỳ thích. Chỉ bộ đếm thuộc về tài khoản mới giới hạn được tổng số. Mã cũ không giúp gì cho ai: không có bí mật thì HMAC chẳng để lộ điều gì.',
    },
    {
      question: 'Một người dùng báo rằng mã nào cũng bị từ chối. Bí mật đúng, và chiếc điện thoại vừa theo chủ đi xa. Nguyên nhân dễ xảy ra nhất và cách sửa đúng là gì?',
      options: [
        'Ứng dụng cần kết nối internet: bật chuyển vùng dữ liệu',
        'Bí mật đã hết hạn: nới cửa sổ lên mười bước cho mọi người',
        'Người dùng ở múi giờ khác: đổi múi giờ của máy chủ',
        'Đồng hồ điện thoại bị lệch: bật chế độ tự chỉnh giờ',
      ],
      answer: 3,
      explanation: 'TOTP dùng Unix time, vốn không phụ thuộc múi giờ, và ứng dụng chạy được khi không có mạng. Nếu ai đó chỉnh giờ bằng tay, đồng hồ có thể lệch nhiều phút hay nhiều giờ. Nới cửa sổ cho tất cả là làm yếu mọi tài khoản chỉ vì một chiếc đồng hồ sai.',
    },
    {
      question: 'Vì sao number matching chặn được push fatigue mà không chặn được trang đứng giữa?',
      options: [
        'Trang đứng giữa cho nạn nhân thấy đúng con số mà trang thật đang hiện',
        'Con số quá ngắn',
        'Trang đứng giữa không cần mật khẩu',
        'Number matching chỉ chạy trên trình duyệt di động',
      ],
      answer: 0,
      explanation: 'Giữa đêm, trước mặt không có trang đăng nhập nào, thì không có số để gõ. Trên một trang được chuyển tiếp thì con số có đó, và còn là số đúng. Chỉ yếu tố nào tự kiểm tra địa chỉ mới nhận ra khác biệt.',
    },
    {
      question: 'Mọi quản trị viên đều dùng passkey. Vậy mà một tài khoản vẫn bị chiếm. Bạn xem ở đâu trước?',
      options: [
        'Độ dài của các khoá riêng',
        'Cửa sổ thời gian của máy chủ TOTP',
        'Các lối vào khác: SMS làm phương án dự phòng, và cách bộ phận hỗ trợ xử lý một người gọi "mất" thiết bị',
        'Phiên bản trình duyệt của các quản trị viên',
      ],
      answer: 2,
      explanation: 'Không ai tấn công cánh cửa chắc nhất khi có cửa khác đang mở. Một phương án dự phòng, hay một cách khôi phục chỉ cần giọng nói thân thiện, mới là thứ quyết định mức bảo vệ thật.',
    },
  ],
};
