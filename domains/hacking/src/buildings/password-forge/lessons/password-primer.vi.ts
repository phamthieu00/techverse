import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Hai cách đoán rất khác nhau' },
    {
      type: 'p',
      text: 'Không ai "phá" được mật khẩu. Người ta đoán nó, và mọi thứ phụ thuộc vào việc đoán ở đâu. **Trực tuyến** (online), mỗi lần đoán là một lần đăng nhập vào máy chủ của bạn: bạn nhìn thấy, làm chậm được và chặn được. **Ngoại tuyến** (offline), kẻ tấn công đã có bản sao bảng mật khẩu và đoán trên phần cứng của chúng: bạn không thấy gì và không chặn được gì. Hai kiểu này cần hai hàng phòng thủ khác nhau, và một hệ thống cần cả hai.',
    },
    {
      type: 'table',
      head: ['', 'Đoán trực tuyến', 'Bẻ khoá ngoại tuyến'],
      rows: [
        ['Kẻ tấn công cần gì', 'Một form đăng nhập và danh sách tên tài khoản', 'Một bản sao bảng mật khẩu bị đánh cắp'],
        ['Tốc độ', 'Tuỳ máy chủ trả lời nhanh tới đâu, thường vài lần mỗi phút', 'Hàng tỷ lần mỗi giây nếu hash thuộc loại nhanh'],
        ['Bạn thấy được gì', 'Mọi lần thử, nếu có ghi log', 'Không gì cả'],
        ['Điều gì chặn được', 'Giới hạn tần suất, danh sách chặn, yếu tố thứ hai', 'Chỉ có hash bạn đã chọn từ trước vụ trộm, và bản thân mật khẩu'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Chỉ khi được phép',
      text: 'Chỉ bẻ những hash bạn được phép kiểm thử: của chính bạn, của một bộ luyện tập, hoặc bảng của khách hàng nằm trong phạm vi đã ký. Đem mật khẩu vừa bẻ được thử vào tài khoản của người khác là hành vi xâm nhập, bất kể lý do.',
    },
    { type: 'heading', text: 'Trong bảng nên có gì' },
    {
      type: 'terms',
      items: [
        { term: 'Hash', definition: 'Hàm một chiều. Máy chủ lưu kết quả, và khi đăng nhập thì hash thứ vừa được gõ rồi so sánh. Đây không phải mã hoá: không có khoá và không có gì để giải mã, nên muốn đi ngược lại chỉ có cách đoán.' },
        { term: 'Salt', definition: 'Một giá trị ngẫu nhiên lưu cạnh mỗi hash và được trộn vào nó. Mật khẩu giống nhau cho ra hash khác nhau, và mỗi lần đoán phải làm lại cho từng tài khoản. Salt không phải bí mật, và không bảo vệ gì cho riêng một mật khẩu yếu.' },
        { term: 'Hệ số công việc (work factor)', definition: 'Thiết lập khiến mỗi lần hash cố ý chậm hoặc ngốn bộ nhớ: cost của bcrypt, hay bộ nhớ và số lượt của Argon2id. Nó được lưu cùng hash nên có thể tăng dần về sau, từng tài khoản một, ở lần đăng nhập kế tiếp.' },
        { term: 'Pepper', definition: 'Một bí mật được trộn vào mọi hash và cất ngoài cơ sở dữ liệu, chẳng hạn trong kho secret. Nó có ích khi chỉ có cơ sở dữ liệu bị lộ. Đây là phần cộng thêm, không thay được hash chậm.' },
      ],
    },
    {
      type: 'p',
      text: 'MD5, SHA-1 và SHA-256 được thiết kế để chạy **nhanh**, điều này đúng khi kiểm tra một file tải về và sai khi lưu mật khẩu. Salt chữa được một nhược điểm của hash nhanh: việc một lần đoán kiểm tra được cả bảng cùng lúc. Nó không làm hash chậm đi. Các hash dành cho mật khẩu như **Argon2id**, scrypt và bcrypt được cố ý làm chậm, và Argon2id còn đòi một khối bộ nhớ cho mỗi lần đoán, thứ mà card đồ hoạ với hàng nghìn nhân nhỏ thiếu nhất.',
    },
    {
      type: 'table',
      head: ['Lưu bằng', 'Số lần đoán mỗi giây, một GPU', 'Một lần kiểm tra trên máy chủ'],
      rows: [
        ['MD5, không salt', '160 tỷ, cho mọi tài khoản cùng lúc', 'dưới 1 ms'],
        ['SHA-256 có salt', '22 tỷ, mỗi lần một tài khoản', 'dưới 1 ms'],
        ['bcrypt, cost 10', 'khoảng 5.800', '60 ms'],
        ['Argon2id, 19 MiB, 2 lượt', 'khoảng 4.000', '23 ms'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Những con số này từ đâu ra',
      text: 'Ba tốc độ đầu được làm tròn từ các benchmark hashcat đã công bố của một card NVIDIA RTX 4090. Với Argon2id chưa có con số nào chắc chắn tương đương, nên toà nhà này giả định 4.000 lần đoán mỗi giây rồi điều chỉnh theo bộ nhớ và số lượt. Thời gian trên máy chủ tính cho một nhân của máy cloud thông thường. Hãy tự đo trên hệ thống của bạn trước khi chọn. Tỷ lệ giữa các con số quan trọng hơn từng chữ số.',
    },
    {
      type: 'code',
      title: 'Một hash tốt trông thế nào trong cơ sở dữ liệu',
      code: [
        '$argon2id$v=19$m=19456,t=2,p=1$bdobn+f66gTUigC/y74O8g$lUG7nICvd5+qdbR7MRSl…',
        ' │         │    │                │                      └ chính giá trị hash',
        ' │         │    │                └ salt, 16 byte ngẫu nhiên',
        ' │         │    └ 19 MiB bộ nhớ, 2 lượt, 1 luồng',
        ' │         └ phiên bản của thuật toán',
        ' └ thuật toán nào, nhờ đó hash cũ và hash mới nằm chung một bảng',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'OWASP Password Storage Cheat Sheet chọn Argon2id với tối thiểu `m=19456` (19 MiB), `t=2`, `p=1` làm ưu tiên số một, và bcrypt với cost ít nhất là 10 cho những hệ thống không dùng được nó. Cao hơn thì tốt hơn, miễn là máy chủ đăng nhập của bạn vẫn theo kịp. bcrypt có một cái bẫy: nó chỉ đọc **72 byte** đầu. Một chữ cái tiếng Việt có dấu chiếm hai hoặc ba byte trong UTF-8, nên một cụm mật khẩu 50 ký tự có thể đã quá dài. Hãy từ chối rõ ràng thay vì lặng lẽ cắt bớt.',
    },
    { type: 'heading', text: 'Thứ tự đoán' },
    {
      type: 'p',
      text: 'Kẻ tấn công không bắt đầu từ `aaaaaaaa`. Chúng bắt đầu từ những mật khẩu đã lộ, xếp theo độ phổ biến, rồi áp các **quy tắc** (rule): viết hoa chữ đầu, thêm năm, thay `a` bằng `@`, gắn `!` vào cuối. Người dùng bị yêu cầu có chữ hoa, chữ số và ký hiệu cũng làm đúng những việc đó ở đúng những vị trí đó, nên `Winter2026!` thoả mọi quy tắc phức tạp kiểu cũ mà vẫn rơi vào một trăm triệu lần đoán đầu tiên. Một cụm bốn từ không liên quan, hay bất cứ thứ gì trình quản lý mật khẩu sinh ra, thì không hề có trong danh sách như vậy.',
    },
    { type: 'heading', text: 'Ba đòn tấn công trực tuyến' },
    {
      type: 'list',
      items: [
        '**Brute force:** nhiều mật khẩu nhắm vào một tài khoản. Giới hạn số lần sai trên mỗi tài khoản sẽ chặn được. NIST cho phép tối đa 100 lần sai liên tiếp; đa số trang web chọn ít hơn nhiều.',
        '**Password spraying:** một hai mật khẩu phổ biến, thử chậm rãi trên mọi tài khoản. Không tài khoản nào sai đủ nhiều để bị khoá. Bạn chỉ nhận ra khi đếm xem có bao nhiêu tài khoản **khác nhau** đăng nhập sai.',
        '**Credential stuffing:** các cặp e-mail và mật khẩu lộ ra từ trang khác. Nếu chủ nhân dùng lại mật khẩu thì ngay lần đầu đã đúng, nên giới hạn số lần gần như vô nghĩa. Yếu tố thứ hai thì không.',
      ],
    },
    {
      type: 'sequence',
      title: 'Spraying luôn nằm dưới ngưỡng khoá',
      actors: ['kẻ tấn công', 'trang đăng nhập', 'tài khoản A', 'tài khoản B'],
      messages: [
        { from: 0, to: 1, label: 'A : Winter2026!', note: '21:00, địa chỉ thứ nhất' },
        { from: 1, to: 2, label: 'sai lần 1 trên 10', note: 'chưa bị khoá' },
        { from: 0, to: 1, label: 'B : Winter2026!', note: '21:00, địa chỉ khác' },
        { from: 1, to: 3, label: 'đúng', note: 'một tài khoản đã mở' },
        { from: 0, to: 1, label: 'A : Paperboat2026!', note: '23:40, bộ đếm đã về 0' },
      ],
    },
    { type: 'heading', text: 'Những lời khuyên đã thay đổi' },
    {
      type: 'table',
      head: ['Thói quen cũ', 'NIST SP 800-63B hiện nói gì'],
      rows: [
        ['Ít nhất 8 ký tự', 'Ít nhất 15 khi mật khẩu là yếu tố duy nhất, ít nhất 8 khi đi kèm yếu tố thứ hai'],
        ['Phải có chữ hoa, chữ số và ký hiệu', 'Không áp đặt quy tắc thành phần: chúng tạo ra những khuôn mẫu dễ đoán'],
        ['Cứ 90 ngày đổi một lần', 'Không bắt đổi định kỳ. Chỉ bắt đổi khi có bằng chứng bị lộ'],
        ['Mật khẩu nào đúng khuôn mẫu cũng được', 'So với danh sách chặn gồm mật khẩu phổ biến, dễ đoán và đã lộ'],
        ['Cấm dán vào ô mật khẩu', 'Cho phép trình quản lý mật khẩu, và chấp nhận ít nhất 64 ký tự'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Thứ Hai này nên làm gì',
      text: 'Lưu mật khẩu bằng Argon2id. So mật khẩu mới với danh sách đã lộ; các dịch vụ như Pwned Passwords làm được việc này mà không hề nhìn thấy mật khẩu. Giới hạn số lần sai trên từng tài khoản và trên toàn bộ tài khoản. Hỗ trợ passkey hoặc một yếu tố thứ hai khác, và bắt buộc với bất kỳ ai có khả năng gây thiệt hại. Nếu trong bảng vẫn còn MD5, hãy bọc nó lại ngay, dạng `argon2id(md5(password))`, rồi thay bằng hash sạch khi từng người đăng nhập lần tới.',
    },
  ],
  check: [
    {
      question: 'Một bảng SHA-256 có salt bị lộ. Salt đã làm được gì?',
      options: [
        'Giữ bí mật các hash, vì kẻ tấn công không biết salt',
        'Buộc kẻ tấn công lặp lại mỗi lần đoán cho từng tài khoản',
        'Khiến mỗi lần đoán lâu hơn thấy rõ',
        'Bảo vệ cả những tài khoản có mật khẩu là 123456',
      ],
      answer: 1,
      explanation: 'Salt nằm ngay trong cùng dòng, nên kẻ tấn công cũng có nó. Nó ngăn việc lấy một hash đem so với cả bảng, và che đi những mật khẩu trùng nhau. Mỗi lần đoán vẫn nhanh như SHA-256, và 123456 vẫn là lần đoán đầu tiên.',
    },
    {
      question: 'Trong một đêm, 400 tài khoản mỗi tài khoản có hai lần đăng nhập sai từ nhiều địa chỉ khác nhau, và ba lần đăng nhập thành công. Không tài khoản nào bị khoá. Đó là gì?',
      options: ['Brute force vào 400 tài khoản', 'Bẻ khoá ngoại tuyến một bảng bị đánh cắp', 'Một ứng dụng mail cấu hình sai', 'Password spraying'],
      answer: 3,
      explanation: 'Vài mật khẩu phổ biến được thử, mỗi cái một lần, trên mọi tài khoản. Số lần sai trên từng tài khoản nằm dưới ngưỡng khoá; điều nổi bật là số tài khoản khác nhau đăng nhập sai.',
    },
    {
      question: 'Quy tắc đăng ký nào có tác dụng nhất với cả spraying lẫn bẻ khoá?',
      options: [
        'Từ chối mật khẩu có trong danh sách đã lộ và dễ đoán',
        'Bắt buộc có chữ hoa, chữ số và ký hiệu',
        'Bắt buộc đổi mật khẩu mỗi 90 ngày',
        'Không cho phép quá 16 ký tự',
      ],
      answer: 0,
      explanation: 'Kẻ tấn công đoán theo độ phổ biến, nên từ chối những mật khẩu phổ biến chính là loại bỏ các lần đoán có tác dụng. Quy tắc thành phần và việc bắt đổi định kỳ dẫn tới những khuôn mẫu như Winter2026!, còn giới hạn độ dài tối đa thấp thì cấm luôn cụm mật khẩu.',
    },
    {
      question: 'Bạn tăng bộ nhớ của Argon2id từ 19 MiB lên 256 MiB. Phải kiểm tra điều gì trước?',
      options: [
        'Khách hàng còn gõ được mật khẩu không',
        'Các hash cũ còn dùng được không',
        'Máy chủ đăng nhập có đủ bộ nhớ và CPU cho phút cao điểm nhất không',
        'Salt đã đủ dài chưa',
      ],
      answer: 2,
      explanation: 'Mỗi lượt đăng nhập đang xử lý giữ chừng đó bộ nhớ trong suốt lúc kiểm tra. Nếu giờ cao điểm cần nhiều hơn máy chủ có, các lượt đăng nhập phải xếp hàng hoặc dịch vụ bị giết, và bất kỳ ai cũng gây ra được chỉ bằng mật khẩu sai. Hash cũ mang theo tham số của chính nó nên vẫn dùng được.',
    },
    {
      question: 'Vì sao cụm mật khẩu dài cần cẩn thận khi dùng bcrypt?',
      options: [
        'bcrypt không nhận dấu cách',
        'bcrypt bỏ qua mọi thứ sau 72 byte đầu, mà mỗi chữ có dấu chiếm hai hoặc ba byte',
        'bcrypt lưu mật khẩu dạng rõ nếu nó quá dài',
        'Mật khẩu dài khiến bcrypt chậm đi theo cấp số nhân',
      ],
      answer: 1,
      explanation: 'Giới hạn tính theo byte, không theo ký tự. Với bcrypt, hai cụm mật khẩu có 72 byte đầu giống nhau là cùng một mật khẩu. Hãy áp giới hạn đó kèm thông báo rõ ràng, hoặc dùng Argon2id vì nó không có giới hạn này.',
    },
  ],
};
