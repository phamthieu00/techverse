import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Không có gì để quét, không có gì để chặn' },
    {
      type: 'p',
      text: 'Bài đầu tiên trên cầu tàu này nói về những lá thư nói dối về người gửi và những trang nói dối về địa chỉ. Bài này nói về kiểu lừa đảo mà cả hai đều không cần giả. Không file đính kèm độc hại, không malware, đôi khi địa chỉ cũng chẳng sai. Trong **business email compromise** (BEC, lừa đảo qua thư công việc), có người nhờ bạn chuyển một khoản tiền, lịch sự và đúng lúc. Trong **consent phishing** (phishing qua lời đồng ý), có người xin bạn cấp quyền, ngay trên trang đăng nhập thật. Cả hai đều nhắm vào một bước làm việc hết sức bình thường, nên thứ chặn được chúng là cách tổ chức bước làm việc đó.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Quy mô của chuyện này',
      text: 'Trung tâm IC3 của FBI ghi nhận 24.768 khiếu nại về business email compromise trong năm 2025, với thiệt hại được báo cáo khoảng 3,05 tỷ đô la Mỹ. Chỉ lừa đảo đầu tư gây thiệt hại lớn hơn. Đây mới chỉ là các vụ có người trình báo.',
    },
    { type: 'heading', text: 'Ba cách bẻ hướng một khoản thanh toán' },
    {
      type: 'table',
      head: ['Biến thể', 'Nạn nhân nhìn thấy gì', 'Xác thực thư nói gì', 'Điều gì chặn được'],
      rows: [
        ['Nhà cung cấp nhái', 'Thư từ `letterpres.example`, thiếu một chữ, kèm tài khoản ngân hàng mới', 'Xanh hết: tên miền đó thuộc về kẻ trộm', 'Gọi vào số đã có sẵn trong hồ sơ'],
        ['Chiếm chuỗi thư (reply-chain hijack)', 'Một thư trả lời trong cuộc trao đổi thật, từ địa chỉ thật, trích đủ các thư trước', 'Xanh hết: thư là thật, chỉ người viết là giả', 'Vẫn cuộc gọi đó. Trong thư không có gì để lộ'],
        ['Yêu cầu từ cấp trên', 'Giám đốc cần một khoản chi kín đáo cho người nhận mới', 'Còn tuỳ: địa chỉ cá nhân, tên miền nhái, hoặc tài khoản bị đánh cắp', 'Quy tắc phải xác nhận cả người nhận mới, bất kể ai yêu cầu'],
      ],
    },
    {
      type: 'p',
      text: 'Hãy nhớ dòng thứ hai. Hộp thư của **nhà cung cấp** đã bị chiếm. Kẻ trộm đọc ké suốt nhiều tuần, biết ai trả bao nhiêu và khi nào, rồi trả lời vào chuỗi thư có sẵn đúng ngày hoá đơn đến hạn. SPF, DKIM và DMARC đều đạt, vì thư thật sự đến từ đó. Nhân viên đã học cách soi kỹ người gửi cũng không thấy gì sai, vì người gửi chẳng có gì sai.',
    },
    {
      type: 'sequence',
      title: 'Một vụ chiếm chuỗi thư, và cuộc gọi chấm dứt nó',
      actors: ['kẻ trộm', 'hộp thư nhà cung cấp', 'kế toán', 'nhà cung cấp qua điện thoại'],
      messages: [
        { from: 0, to: 1, label: 'đọc ké bằng phiên bị đánh cắp', note: 'suốt nhiều tuần' },
        { from: 1, to: 2, label: 'hoá đơn thật số 4471' },
        { from: 0, to: 2, label: 'Re: hoá đơn 4471, chúng tôi đã đổi ngân hàng', note: 'gửi từ hộp thư thật' },
        { from: 2, to: 3, label: 'gọi vào số có trong hồ sơ' },
        { from: 3, to: 2, label: '"Chúng tôi có đổi gì đâu"' },
      ],
    },
    { type: 'heading', text: 'Những quy tắc phát hiện được nó' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Xác nhận qua một kênh không do lá thư chọn.** Đừng trả lời thư, vì kẻ trộm sẽ đáp lại. Đừng gọi số trong chữ ký, vì kẻ trộm viết ra nó. Hãy dùng số đã nằm trong hồ sơ nhà cung cấp từ trước khi thư tới.',
        '**Nói rõ khi nào phải gọi:** mỗi lần đổi tài khoản ngân hàng và mỗi lần có người nhận mới. Quy tắc dành cho yêu cầu “đáng ngờ” thì không phải quy tắc, vì những vụ làm khéo chẳng có gì đáng ngờ.',
        '**Trên một mức tiền, phải có người thứ hai duyệt,** ngay trong hệ thống thanh toán và bằng tài khoản của riêng họ. Cách này bắt được khoản chi không ai yêu cầu, do kẻ xâm nhập nhập vào bằng phiên bị đánh cắp.',
        '**Cho người thứ hai nhìn vào một thứ khác.** Nếu cả hai cùng đọc một lá thư được chuyển tiếp thì cả hai cùng tin. Người duyệt cần thấy tài khoản cũ và mới đặt cạnh nhau, cùng ghi chú đã gọi cho ai và lúc nào.',
        '**Giữ số lần kiểm tra ở mức thấp.** Người duyệt một trăm khoản chi mỗi ngày thì thực ra không còn kiểm tra khoản nào.',
      ],
    },
    {
      type: 'code',
      title: 'Những gì người duyệt nên nhìn thấy',
      code: [
        'Khoản chi 2026-1207         27.150,00 EUR',
        'Người nhận  Letterpress     từ 2023-04-18',
        'Tài khoản   …4410  ->  …9073   ĐÃ ĐỔI 2026-12-15 bởi j.tran',
        'Gọi lại     +00 555 0142 (có trong hồ sơ từ 2023-04-18)',
        '            đã gọi được: CHƯA GHI NHẬN',
        '',
        '[ Duyệt ]  bị khoá: tài khoản đã đổi, chưa gọi xác nhận',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Nếu tiền đã đi rồi',
      text: 'Gọi ngân hàng ngay lập tức để yêu cầu thu hồi lệnh chuyển, rồi trình báo công an. Trong những giờ đầu, tiền thường vẫn còn nằm ở tài khoản nhận đầu tiên. Đừng dọn hộp thư khi chưa lưu bằng chứng, và hãy liên hệ đối tác bằng điện thoại, vì một trong hai hộp thư của các bạn đang bị đọc trộm.',
    },
    { type: 'heading', text: 'Quy tắc lặng lẽ trong hộp thư' },
    {
      type: 'p',
      text: 'Kẻ chiếm được hộp thư muốn đọc tiếp cả sau khi mật khẩu bị đổi, và không muốn chủ hộp thư nhận ra các thư trả lời. Quy tắc hộp thư (inbox rule) làm được cả hai. Một quy tắc chuyển mọi thư có chữ “invoice” ra địa chỉ bên ngoài. Một quy tắc khác đưa thư trả lời của ngân hàng vào thư mục chẳng ai mở, như RSS Feeds, và đánh dấu đã đọc. Quy tắc chạy trên máy chủ, không cần phiên đăng nhập nào, chừng nào nó còn tồn tại.',
    },
    {
      type: 'table',
      head: ['Biện pháp', 'Tác dụng', 'Điều cần biết'],
      rows: [
        ['Chặn tự động chuyển tiếp ra ngoài', 'Quy tắc có thể tồn tại, nhưng thư của nó không ra được', 'Trong Exchange Online, đây là một thiết lập của outbound spam policy. Hãy đặt hẳn thành Off: giá trị mặc định “Automatic” có nghĩa gì còn tuỳ tổ chức được tạo từ bao giờ'],
        ['Ngoại lệ đích danh', 'Hệ thống ticket vẫn nhận được thư', 'Một policy riêng cho một hộp thư, không phải công tắc cho tất cả'],
        ['Cảnh báo khi có quy tắc mới', 'Làm lộ vụ xâm nhập, kể cả những quy tắc chỉ dùng để giấu thư', 'Trong audit log của Microsoft 365, tìm `New-InboxRule`, `Set-InboxRule`, `UpdateInboxRules` và `Set-Mailbox`'],
      ],
    },
    { type: 'heading', text: 'Consent phishing: đúng trang, sai câu hỏi' },
    {
      type: 'p',
      text: 'OAuth cho phép một ứng dụng làm việc với dữ liệu của bạn mà không bao giờ thấy mật khẩu. Bạn đăng nhập ở nhà cung cấp của mình, đọc xem ứng dụng xin gì, rồi bấm Chấp nhận. Bản thân luồng đăng nhập được giải thích ở Cổng gác Danh tính trong Pháo đài Bảo mật. Kẻ tấn công dùng nó đúng như thiết kế. Chúng đăng ký một ứng dụng với cái tên vô hại, gửi link tới trang chấp thuận của nhà cung cấp thật, rồi chờ. Địa chỉ trên trình duyệt hoàn toàn đúng nên passkey hoạt động, và MFA cũng được thoả mãn.',
    },
    {
      type: 'sequence',
      title: 'Thứ được trao đi không phải là mật khẩu',
      actors: ['đồng nghiệp', 'nhà cung cấp thật', 'ứng dụng độc hại', 'mail API'],
      messages: [
        { from: 0, to: 1, label: 'đăng nhập bằng passkey', note: 'đúng địa chỉ, đúng người' },
        { from: 1, to: 0, label: '"Invoice Viewer" muốn đọc và gửi thư' },
        { from: 0, to: 1, label: 'Chấp nhận' },
        { from: 1, to: 2, label: 'access token + refresh token' },
        { from: 2, to: 3, label: 'đọc thư', note: 'hôm nay, ngày mai, cả sau khi đổi mật khẩu' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Scope', definition: 'Một quyền mà ứng dụng xin, chẳng hạn `Mail.Read`. `offline_access` thêm vào một refresh token, để ứng dụng làm việc được cả khi bạn vắng mặt.' },
        { term: 'Grant', definition: 'Bản ghi ở nhà cung cấp, nói rằng: người dùng này (hoặc tổ chức này) đã cho ứng dụng này những scope này. Đây chính là thứ bạn phải xoá.' },
        { term: 'Access token', definition: 'Chìa khoá ngắn hạn để gọi API, thường có giá trị khoảng một giờ. Nhiều API chỉ kiểm tra chữ ký và thời hạn, nên nó có thể còn dùng được tới lúc đó, kể cả khi grant đã mất.' },
        { term: 'Refresh token', definition: 'Chìa khoá dài hạn dùng để lấy access token mới. Nó hết giá trị khi grant hoặc chính token bị thu hồi.' },
      ],
    },
    { type: 'heading', text: 'Vì sao cách sơ cứu quen thuộc không giúp được' },
    {
      type: 'p',
      text: 'Sau một sự cố, người ta đổi mật khẩu và kết thúc các phiên. Làm vậy là đúng, nhưng ở đây có thể chưa đủ, vì ứng dụng chưa bao giờ dùng tới hai thứ đó. Microsoft nói thẳng trong hướng dẫn về illicit consent: đặt lại mật khẩu hay bắt buộc MFA không có tác dụng, vì ứng dụng nằm bên ngoài tổ chức. Chính xác thứ gì còn sống sót thì tuỳ nhà cung cấp, nên hãy kiểm tra **trước khi** cần tới.',
    },
    {
      type: 'table',
      head: ['Bước', 'Chấm dứt được gì', 'Có thể còn lại gì'],
      rows: [
        ['Đổi mật khẩu', 'Việc đăng nhập bằng mật khẩu cũ. Ở Google còn có cả refresh token chứa scope của Gmail', 'Ứng dụng có scope khác; ở nhiều nhà cung cấp là mọi token của ứng dụng'],
        ['Kết thúc hoặc thu hồi mọi phiên', 'Các phiên trình duyệt; ở Microsoft Entra ID có cả những refresh token đã cấp', 'Chính lời đồng ý: lần sau ứng dụng nhận token mà không phải hỏi lại'],
        ['Gỡ grant', 'Mọi token về sau của ứng dụng này cho tài khoản này', 'Access token đã cấp, tới khi hết hạn; cũng ứng dụng đó ở các tài khoản khác'],
        ['Chặn ứng dụng trên toàn tổ chức', 'Tất cả những thứ trên, với mọi tài khoản', 'Ứng dụng kế tiếp mang tên khác, nếu chính sách chấp thuận không thay đổi'],
      ],
    },
    {
      type: 'code',
      title: 'Microsoft Entra ID: liệt kê và gỡ grant của một người dùng (Microsoft Graph PowerShell)',
      code: [
        'Get-MgUserOauth2PermissionGrant -UserId accounts@paperboat.example |',
        '  Select-Object Id, ClientId, ConsentType, Scope',
        '',
        '# ClientId là object ID của service principal: đó là ai?',
        'Get-MgServicePrincipal -ServicePrincipalId <ClientId> |',
        '  Select-Object DisplayName, VerifiedPublisher',
        '',
        'Remove-MgOauth2PermissionGrant -OAuth2PermissionGrantId <Id>',
      ].join('\n'),
    },
    { type: 'heading', text: 'Một chính sách, để không ai phải tinh ranh' },
    {
      type: 'p',
      text: 'Trang chấp thuận bắt một nhân viên kế toán đánh giá một công ty phần mềm qua cái tên. Hãy cất quyết định đó khỏi bàn làm việc của họ. Cho phép người dùng chấp nhận ứng dụng của **nhà phát hành đã xác minh** (verified publisher) với những quyền bạn đã xếp loại ít tác động, và chuyển mọi yêu cầu khác cho quản trị viên. Trong Entra ID, đó là chính sách dựng sẵn `microsoft-user-default-low` kết hợp với admin consent workflow. Đừng bỏ qua nửa thứ hai. Nếu lời từ chối không dẫn tới đâu, mọi người sẽ tìm đường khác, và thường là gõ thẳng mật khẩu vào công cụ. Thay đổi chính sách chỉ ảnh hưởng tới các yêu cầu về sau, nên hãy rà lại cả những grant đã có.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Thứ tự cần làm sau khi một tài khoản bị chiếm',
      text: 'Một danh sách, năm nơi: **phiên đăng nhập, yếu tố thứ hai, quy tắc hộp thư và chuyển tiếp, người được uỷ quyền, ứng dụng**. Lần nào cũng xem đủ cả năm, rồi tìm thứ bạn vừa phát hiện trên toàn tổ chức. Cùng một ứng dụng hay cùng một địa chỉ chuyển tiếp hiếm khi chỉ nằm trong một tài khoản.',
    },
  ],
  check: [
    {
      question: 'Một nhà cung cấp viết từ địa chỉ quen thuộc, ngay trong cuộc trao đổi đang diễn ra, rằng họ đã đổi tài khoản ngân hàng. SPF, DKIM và DMARC đều đạt. Bước tiếp theo đúng là gì?',
      options: [
        'Thanh toán: địa chỉ thật trong chuỗi thư thật là đủ bằng chứng',
        'Trả lời thư và xin xác nhận bằng văn bản',
        'Gọi vào số trong chữ ký của lá thư',
        'Gọi vào số đã có trong hồ sơ nhà cung cấp từ trước lá thư này',
      ],
      answer: 3,
      explanation: 'Nếu hộp thư đã bị chiếm, thư trả lời sẽ tới tay kẻ trộm, và chữ ký cũng do kẻ trộm viết. Chỉ thông tin liên hệ có từ trước lá thư mới dẫn tới nhà cung cấp thật.',
    },
    {
      question: 'Mỗi khoản chi trên 5.000 EUR do hai người duyệt. Cả hai cùng nhận một e-mail được chuyển tiếp và đối chiếu hoá đơn với nó. Biện pháp này sai ở đâu?',
      options: [
        'Đó là một phép kiểm tra làm hai lần: cả hai đều dựa vào lá thư có thể là giả',
        'Mức tiền quá thấp nên không có tác dụng',
        'Việc duyệt phải làm trên giấy mới có giá trị',
        'Không sai gì, hai người luôn tốt hơn một',
      ],
      answer: 0,
      explanation: 'Cặp mắt thứ hai chỉ có ích khi nhìn vào thứ khác: thay đổi số tài khoản trong dữ liệu gốc, ghi nhận về cuộc gọi, hoặc việc không hề có đơn đặt hàng.',
    },
    {
      question: 'Sau một sự cố, mật khẩu đã được đổi. Một ứng dụng có offline access và scope đọc thư vẫn tiếp tục đọc ở nhà cung cấp của bạn. Điều gì chấm dứt quyền của nó?',
      options: [
        'Một mật khẩu dài hơn',
        'Bắt buộc passkey ở lần đăng nhập tới',
        'Gỡ grant, và chặn ứng dụng với tất cả mọi người',
        'Chờ refresh token hết hạn sau một giờ',
      ],
      answer: 2,
      explanation: 'Ứng dụng sống nhờ grant. Nó không đăng nhập nên mật khẩu và passkey không liên quan. Mốc một giờ là của access token; refresh token sống lâu hơn nhiều.',
    },
    {
      question: 'Vì sao chặn chuyển tiếp ra ngoài với tất cả mọi người, mà không có cảnh báo, mới chỉ là một nửa giải pháp?',
      options: [
        'Thư bị chặn rồi cũng được gửi đi sau đó',
        'Nó làm hỏng những luồng chuyển tiếp cần thiết, và không ai biết có kẻ xâm nhập đã tạo quy tắc',
        'Quy tắc chuyển tiếp chạy trong trình duyệt nên không chặn được',
        'Nó khiến nhân viên không trả lời được khách hàng',
      ],
      answer: 1,
      explanation: 'Quy tắc mới là một trong những dấu hiệu rõ nhất của hộp thư bị chiếm. Hãy chặn chuyển tiếp, nêu đích danh vài ngoại lệ, và để mọi quy tắc mới đều phát cảnh báo.',
    },
  ],
};
