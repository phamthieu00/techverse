import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Máy chủ biết mặt tất cả mọi người' },
    {
      type: 'p',
      text: 'Phần lớn công ty dùng PC Windows đều chạy **Active Directory**: một thư mục chứa mọi người dùng, máy tính, nhóm và dịch vụ. Các máy chủ lưu giữ nó gọi là **domain controller**. Mọi PC trong domain đều tin chúng, nên ai kiểm soát chúng thì kiểm soát mọi PC, mọi máy chủ file và mọi hộp thư đăng nhập qua chúng. Kẻ tấn công hiếm khi tới thẳng đó. Họ bắt đầu từ một chiếc PC cùng một tài khoản bình thường, rồi tìm tài khoản kế tiếp làm được nhiều hơn một chút. Bài này đi theo con đường ấy, ở mức khái quát và không nói tới công cụ, rồi chặn nó lại ở từng bước.',
    },
    { type: 'heading', text: 'Hai loại vé' },
    {
      type: 'terms',
      items: [
        { term: 'Kerberos', definition: 'Giao thức đăng nhập của domain. Thay vì gửi mật khẩu tới từng máy chủ, người dùng xuất trình những tấm vé do domain controller cấp.' },
        { term: 'TGT (ticket-granting ticket)', definition: 'Thứ nhận được khi đăng nhập. Nó chứng minh với các domain controller bạn là ai, và chỉ chúng đọc được. Dùng nó để xin mọi vé khác.' },
        { term: 'Service ticket (vé dịch vụ)', definition: 'Chứng minh bạn là ai với **một** dịch vụ. Nó được mã hoá bằng khoá của tài khoản chạy dịch vụ đó.' },
        { term: 'SPN (service principal name)', definition: 'Cái tên để tìm ra dịch vụ, ví dụ `HTTP/reports.corp.paperboat.example`. SPN được gắn vào một tài khoản, và tài khoản đó nhờ vậy thành tài khoản dịch vụ.' },
      ],
    },
    {
      type: 'sequence',
      title: 'Một lần đăng nhập, một dịch vụ',
      actors: ['PC của Linh', 'Domain controller', 'Máy chủ báo cáo'],
      messages: [
        { from: 0, to: 1, label: 'Tôi là linh', note: 'Bằng chứng: giờ hiện tại, mã hoá bằng khoá tạo từ mật khẩu của cô' },
        { from: 1, to: 0, label: 'TGT', note: 'Được ghi thành event 4768' },
        { from: 0, to: 1, label: 'TGT, kèm yêu cầu tới HTTP/reports' },
        { from: 1, to: 0, label: 'Vé dịch vụ', note: 'Mã hoá bằng khoá của svc-report. Event 4769' },
        { from: 0, to: 2, label: 'Vé dịch vụ', note: 'Máy chủ mở bằng khoá của mình rồi đọc tên và các nhóm của cô' },
      ],
    },
    {
      type: 'p',
      text: 'Có hai chi tiết quan trọng về bảo mật. Thứ nhất, ở thông điệp thứ tư, domain controller **không kiểm tra Linh có được phép dùng dịch vụ hay không**. Việc đó để cho dịch vụ. Vậy nên mọi tài khoản trong domain đều lấy được vé tới mọi dịch vụ. Thứ hai, tấm vé đó được mã hoá bằng khoá **tạo từ mật khẩu của tài khoản dịch vụ**. Ghép lại: người dùng nào cũng lấy được một thứ đã khoá bằng mật khẩu của người khác.',
    },
    { type: 'heading', text: 'Tài khoản dịch vụ: đoán mật khẩu ở nơi không ai trông' },
    {
      type: 'p',
      text: '**Kerberoasting** lợi dụng đúng điều này. Kẻ xâm nhập xin vé dịch vụ theo cách bình thường, mang về máy của mình rồi thử từng mật khẩu cho tới khi mở được một vé. Tài khoản không bao giờ bị khoá và không có lần đăng nhập sai nào được ghi lại, vì domain không tham gia vào việc đoán. Vậy nên mọi thứ phụ thuộc vào hai điều: mật khẩu tốt tới đâu, và mỗi lần thử tốn kém tới đâu. Với **RC4**, khoá chỉ là một phép hash nhanh của mật khẩu, không có salt. Với **AES**, khoá được dẫn xuất bằng PBKDF2, mặc định 4.096 vòng, lấy tên tài khoản làm salt. Nhờ vậy mỗi lần thử đắt hơn hàng nghìn lần. Điều đó làm một mật khẩu yếu lâu bị lộ hơn. Nó không biến mật khẩu yếu thành mạnh.',
    },
    {
      type: 'table',
      head: ['Mật khẩu của tài khoản dịch vụ', 'Việc đoán sẽ ra sao', 'Khi nào dùng'],
      rows: [
        ['Do người đặt, chưa từng đổi', 'Thường thành công, với RC4 thì rất nhanh', 'Không bao giờ. Những tài khoản này hay vừa cũ vừa lắm quyền'],
        ['Ngẫu nhiên, từ 25 ký tự trở lên', 'Vô vọng, kể cả với RC4', 'Phần mềm bắt buộc phải nhập mật khẩu'],
        ['**gMSA** (group managed service account)', 'Vô vọng. Domain tự tính mật khẩu và tự đổi, mặc định 30 ngày một lần. Chỉ những máy chủ được nêu tên mới lấy được', 'Lựa chọn đầu tiên cho dịch vụ trên Windows Server 2012 trở lên'],
        ['**dMSA** (delegated managed service account)', 'Như gMSA, và được tạo ra để thay thế một tài khoản dịch vụ sẵn có', 'Khi domain có domain controller chạy Windows Server 2025 và mọi máy chạy dịch vụ đều hỗ trợ dMSA'],
      ],
    },
    { type: 'heading', text: 'Từ một PC sang mọi PC' },
    {
      type: 'p',
      text: 'Con đường thứ hai chẳng cần tới tài khoản domain nào. Nhiều công ty cài PC từ cùng một image, và thế là **cùng một mật khẩu quản trị viên cục bộ** nằm trên tất cả. Ai là quản trị viên trên một PC thì đọc được hash của mật khẩu đó, mà giao thức NTLM đời cũ lại chấp nhận hash thay cho mật khẩu. Kỹ thuật này gọi là **pass the hash**, còn việc đi từ máy này sang máy khác gọi là **lateral movement** (di chuyển ngang). Câu trả lời là **Windows LAPS**: mỗi máy tự đặt một mật khẩu ngẫu nhiên, cất vào Active Directory hoặc Entra ID, rồi thay nó, mặc định sau 30 ngày và cả 24 giờ sau khi được dùng. Nó là một phần của Windows từ bản cập nhật tháng 4/2023, nhưng vẫn tắt cho tới khi có chính sách bật lên. Microsoft LAPS đời cũ, bản phải tải riêng, đã bị ngừng khuyến nghị. Hãy cân nhắc kỹ ai được đọc các mật khẩu đã cất, và kiểm tra xem chúng có thật sự được mã hoá trong Active Directory không: thiết lập này bật sẵn, nhưng cần domain functional level 2016.',
    },
    { type: 'heading', text: 'Những quyền không ai nhớ đã cấp' },
    {
      type: 'list',
      items: [
        '**Nhóm nằm trong nhóm.** Liệt kê thành viên Domain Admins thì dễ. Khó thấy hơn là nhóm hỗ trợ được đặt vào một nhóm khác, mà nhóm đó lại được đặt lại mật khẩu của một quản trị viên. Ai đặt lại được mật khẩu, đổi được nhóm hay sửa được policy của quản trị viên thì cũng là quản trị viên. Hãy rà soát những chuỗi như vậy, đừng chỉ xem nhóm trên cùng.',
        '**Tài khoản dịch vụ trong Domain Admins.** Một tài liệu cài đặt nào đó yêu cầu thế. Giờ chỉ cần đoán ra một mật khẩu là mở được cả domain. Hãy tìm hiểu dịch vụ thật sự làm gì, và cấp đúng chừng đó.',
        '**Unconstrained delegation (uỷ quyền không giới hạn).** Uỷ quyền cho phép dịch vụ hành động thay người truy cập, ví dụ một trang web đọc file dưới danh nghĩa người xem. Ở dạng cũ nhất, TGT của người đó được trao cho máy chủ, và máy chủ có thể đóng vai người đó **ở bất cứ đâu**. Hãy gỡ bỏ nó, trừ trên domain controller, nơi nó vốn thuộc về.',
        '**Constrained delegation (uỷ quyền có giới hạn).** Quản trị viên domain liệt kê những dịch vụ mà front end được liên hệ dưới danh nghĩa người xem. Tốt hơn nhiều, nhưng front end cũng đáng giá ngang với những gì trong danh sách đó.',
        '**Resource-based constrained delegation (uỷ quyền do tài nguyên quyết định).** Ở đây chính **back end** nói nó chấp nhận front end nào. Chủ của nó tự thiết lập được, nên hãy để ý xem ai được sửa thuộc tính này.',
      ],
    },
    { type: 'heading', text: 'Phân tầng: giữ tài khoản mạnh tránh xa máy yếu' },
    {
      type: 'stack',
      title: 'Ai được đăng nhập ở đâu',
      layers: [
        { label: 'Tier 0: danh tính', detail: 'Domain controller, máy chủ chứng chỉ và đồng bộ, cùng các bản sao lưu của chúng. Chỉ quản trị từ máy trạm riêng', tone: 'warn' },
        { label: 'Tier 1: máy chủ và ứng dụng', detail: 'Quản trị viên máy chủ, với tài khoản riêng. Tài khoản này không đăng nhập được vào PC hay tier 0', tone: 'accent' },
        { label: 'Tier 2: PC và người dùng', detail: 'Tài khoản của bộ phận hỗ trợ. Là quản trị viên trên PC, không có gì ở phía trên', tone: 'primary' },
      ],
    },
    {
      type: 'p',
      text: 'Khi một quản trị viên đăng nhập vào PC, thông tin xác thực dùng được sẽ nằm trong bộ nhớ của máy suốt phiên làm việc. Kẻ xâm nhập đang giữ PC chỉ việc chờ, hoặc gây ra một sự cố để có người tới xem. Tài khoản thứ hai không giúp gì nếu cũng được dùng trên chính PC đó. Vì vậy **phân tầng** đặt ra một quy tắc, được Windows thực thi bằng các giới hạn đăng nhập: tài khoản tầng trên không bao giờ đăng nhập vào máy tầng dưới. Mô hình hiện nay của Microsoft có nhiều phần hơn, gọi là enterprise access model, nhưng mục đích vẫn vậy: kiểm soát được tầng dưới không được dẫn tới tầng trên. Ngoài ra, hãy đưa quản trị viên vào nhóm **Protected Users**. Thành viên của nhóm không dùng được NTLM hay RC4, không bị uỷ quyền thay, không để lại thông tin đăng nhập được cache trên PC, và TGT của họ hết hạn sau bốn giờ. Hãy thử với vài tài khoản trước, vì quản trị viên nào không có khoá AES sẽ bị khoá ở ngoài. Không bao giờ thêm tài khoản dịch vụ hay máy tính vào nhóm này.',
    },
    { type: 'heading', text: 'RC4: tình hình năm 2026' },
    {
      type: 'table',
      head: ['Thời điểm', 'Điều gì thay đổi trên domain controller'],
      rows: [
        ['Tháng 11/2022', 'Khoá phiên mặc định dùng AES. Vé của nhiều tài khoản dịch vụ vẫn có thể là RC4'],
        ['Windows Server 2025', 'Domain controller chạy phiên bản này không còn cấp TGT bằng RC4'],
        ['Tháng 1/2026', 'Bản cập nhật cho CVE-2026-20833 thêm cảnh báo vào log System, nguồn Kdcsvc, về những tài khoản sẽ gặp trục trặc'],
        ['Tháng 4/2026', 'Tài khoản không có thiết lập riêng được coi là **chỉ AES**. Vẫn còn một giá trị registry để quay lui'],
        ['Tháng 7/2026', 'Giá trị registry đó không còn được đọc. RC4 chỉ còn dùng được ở nơi có người cho phép một cách tường minh'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Thiết lập không phải là chiếc khoá',
      text: 'Tài khoản cho phép những gì nằm ở thuộc tính `msDS-SupportedEncryptionTypes`: `0x18` nghĩa là chỉ AES, `0x1C` nghĩa là AES và RC4. Nhưng khoá AES chỉ được tạo ra **khi đặt mật khẩu**. Tài khoản có mật khẩu cũ hơn cả thời điểm domain hỗ trợ AES thì chỉ có khoá RC4, và giờ mọi yêu cầu tới nó đều bị từ chối với mã `0xE`. Cách sửa là đặt mật khẩu mới, không phải cho phép RC4. Nếu một thiết bị thật sự chỉ biết RC4, hãy cho phép trên đúng **một** tài khoản đó, với mật khẩu ngẫu nhiên dài và một ngày kết thúc. Đổi mặc định của domain là phơi mọi tài khoản ra cùng lúc.',
    },
    { type: 'heading', text: 'Log cho thấy gì' },
    {
      type: 'table',
      head: ['Event', 'Ý nghĩa', 'Xem kỹ hơn khi'],
      rows: [
        ['4769', 'Có yêu cầu xin vé dịch vụ (trên domain controller)', 'kiểu mã hoá của vé là `0x17` (RC4), hoặc một tài khoản xin vé tới nhiều dịch vụ trong vài giây'],
        ['4768, 4771', 'Có yêu cầu xin TGT; bước chứng minh mật khẩu thất bại', 'một địa chỉ thất bại với nhiều tài khoản'],
        ['4624, 4625', 'Đăng nhập thành công hoặc thất bại (trên chính máy đó). Loại 3: qua mạng, loại 10: remote desktop', 'cùng một tài khoản cục bộ đăng nhập từ PC này sang PC khác, hoặc tài khoản tier 0 xuất hiện trên một PC'],
        ['4672', 'Phiên mới có quyền quản trị', 'đó là tài khoản dịch vụ, hoặc máy đó là một PC'],
        ['4728, 4732, 4756', 'Có thành viên được thêm vào nhóm bảo mật global, local hoặc universal', 'nhóm đó có quyền quản trị. Trường hợp này luôn phải có người được báo'],
        ['4724, 4738', 'Có lần thử đặt lại mật khẩu; một tài khoản bị thay đổi', 'nó liên quan tới quản trị viên hoặc tài khoản dịch vụ'],
        ['1102', 'Log Security đã bị xoá', 'luôn luôn'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Bắt đầu từ đâu',
      text: 'Bốn việc đem lại nhiều nhất trong những tuần đầu: bật LAPS, đưa tài khoản dịch vụ ra khỏi Domain Admins, đặt mật khẩu ngẫu nhiên dài cho những tài khoản còn lại hoặc chuyển chúng thành gMSA, và không cho quản trị viên đăng nhập vào PC thường. Sau đó hãy đặt một cái bẫy: tạo một tài khoản có SPN mà không chương trình thật nào dùng, với mật khẩu ngẫu nhiên dài. Không ai có lý do xin vé tới nó, nên chỉ một event 4769 mang tên nó cũng đáng để gọi điện ngay. Hãy gửi log của các domain controller sang máy khác, như Trạm Gác đêm đã dạy.',
    },
  ],
  check: [
    {
      question: 'Vì sao Kerberoasting không làm tài khoản dịch vụ bị tấn công bị khoá?',
      options: ['Tài khoản dịch vụ được miễn việc khoá', 'Kẻ xâm nhập chỉ thử vài mật khẩu mỗi giờ', 'Mật khẩu được thử trên tấm vé, ở một máy nằm ngoài domain', 'Domain controller chấp nhận mọi mật khẩu khi xin vé'],
      answer: 2,
      explanation: 'Lần tiếp xúc duy nhất với domain là một yêu cầu xin vé bình thường. Sau đó tấm vé chỉ là một file, và mọi phỏng đoán được kiểm tra trên file ấy. Việc khoá dựa trên số lần đăng nhập sai, mà ở đây không có lần nào.',
    },
    {
      question: 'Một domain giờ chỉ cấp vé AES. Mật khẩu của svc-report vẫn là Paperboat2019!. Bạn đánh giá thế nào?',
      options: ['Mỗi lần đoán đắt hơn, nhưng vẫn tìm ra được mật khẩu này. Cần mật khẩu ngẫu nhiên hoặc gMSA', 'Xong rồi, vì AES không thể bị phá', 'Không có gì thay đổi, vì vẫn xin được vé', 'Tệ hơn trước, vì vé AES có hạn dài hơn'],
      answer: 0,
      explanation: 'Ở đây không ai phá AES, họ đoán mật khẩu dùng để tạo ra khoá. Tên công ty, một năm và dấu chấm than nằm ở đầu mọi danh sách.',
    },
    {
      question: 'Quản trị viên có tài khoản riêng để quản trị, và dùng nó khi tới giúp người dùng tại PC của họ. Còn thiếu điều gì?',
      options: ['Một mật khẩu dài hơn cho tài khoản thứ hai', 'Đưa tài khoản thứ hai vào Protected Users, như vậy PC nào cũng an toàn', 'LAPS cho tài khoản thứ hai', 'Quy tắc rằng tài khoản này không bao giờ đăng nhập vào PC. Việc đó đã có tài khoản hỗ trợ, chỉ có quyền ở đó'],
      answer: 3,
      explanation: 'Điều quyết định là thông tin xác thực được dùng ở đâu. Trong suốt phiên, chúng nằm trên PC, bất kể ai đang kiểm soát nó. Protected Users giảm bớt những gì bị để lại, nhưng không biến một chiếc máy lạ thành đáng tin.',
    },
    {
      question: 'Sau một bản cập nhật, yêu cầu tới một dịch vụ cũ thất bại với mã 0xE. Tài khoản không có thiết lập mã hoá nào, và mật khẩu có từ năm 2006. Làm gì thì giải quyết được?',
      options: ['Đặt thuộc tính thành 0x18 để dùng AES', 'Đặt mật khẩu mới để khoá AES được tạo ra', 'Cho phép RC4 làm mặc định cho cả domain', 'Thêm tài khoản vào Protected Users'],
      answer: 1,
      explanation: 'Thư mục chỉ giữ khoá RC4 cho tài khoản này. Thuộc tính cho phép các kiểu mã hoá nhưng không tạo ra khoá. Đổi mặc định của domain thì chạy được, nhưng phơi mọi tài khoản khác ra.',
    },
  ],
};
