import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Vì sao phải cắt văn bản' },
    {
      type: 'p',
      text: 'Mô hình ngôn ngữ tính toán bằng số. Trước khi mô hình thấy văn bản, một chương trình riêng là **tokenizer** cắt văn bản thành các mảnh lấy từ một danh sách cố định, gọi là **vocabulary** (bộ từ vựng), rồi thay mỗi mảnh bằng số thứ tự của nó trong danh sách. Mô hình không bao giờ thấy chữ cái. Mọi thứ nó đọc và viết là một dãy những con số như vậy, gọi là **token**. Giá tiền, tốc độ và độ dài ngữ cảnh dùng được đều tính theo token.',
    },
    {
      type: 'table',
      head: ['Đơn vị', 'Bộ từ vựng', 'Độ dài văn bản', 'Điều không ổn'],
      rows: [
        ['Ký tự', 'nhỏ: vài nghìn mục cho nhiều hệ chữ', 'dài', 'mô hình tốn ngữ cảnh và công sức cho việc đánh vần'],
        ['Cả từ', 'không bao giờ đủ', 'ngắn', 'tên riêng, lỗi gõ và từ mới không có số'],
        ['**Subword** (mảnh từ)', 'tự chọn: thường 30.000 tới 250.000', 'ở giữa', 'chỗ cắt theo tần suất, không theo nghĩa'],
      ],
    },
    {
      type: 'p',
      text: 'Gần như mọi mô hình hiện nay đều dùng subword: từ hay gặp là một token, từ hiếm được ghép từ nhiều mảnh. Các mảnh này không do nhà ngôn ngữ học thiết kế. Chúng được học từ một văn bản huấn luyện, và cách phổ biến nhất là **byte-pair encoding** (BPE), một ý tưởng nén dữ liệu được đưa vào dịch máy năm 2016 và ngay sau đó vào các mô hình ngôn ngữ nói chung.',
    },
    { type: 'heading', text: 'Làm byte-pair encoding bằng tay' },
    {
      type: 'p',
      text: 'Huấn luyện một tokenizer BPE thực chất là đếm. Bắt đầu với từng ký hiệu đơn. Đếm mọi cặp đứng cạnh nhau, biến cặp hay gặp nhất thành một ký hiệu mới, thay nó ở mọi nơi, rồi đếm lại. Các lần gộp (**merge**) đã học, theo đúng thứ tự, chính là tokenizer. Trong ví dụ này văn bản huấn luyện có bốn từ, `_` là khoảng trắng đứng trước từ, và không cặp nào được đếm vắt qua hai từ.',
    },
    {
      type: 'code',
      title: 'Bốn lần gộp từ 18 từ',
      code: `văn bản huấn luyện   _tea ×6    _team ×4    _steam ×3    _seat ×5      87 ký hiệu

gộp 1   e + a     18 lần  (6+4+3+5)     _ t ea    _ t ea m    _ s t ea m    _ s ea t
gộp 2   t + ea    13 lần  (6+4+3)       _ tea     _ tea m     _ s tea m     _ s ea t
gộp 3   _ + tea   10 lần  (6+4)         _tea      _tea m      _ s tea m     _ s ea t
gộp 4   _ + s      8 lần  (3+5)         _tea      _tea m      _s tea m      _s ea t

                                                                    38 ký hiệu

từ mới, chưa từng có trong văn bản huấn luyện
_steams   →   _s | tea | m | s        4 token
_meat     →   _ | m | ea | t          4 token`,
    },
    {
      type: 'p',
      text: 'Khi mã hoá một văn bản mới, tokenizer áp dụng các lần gộp theo thứ tự đã học, không theo thứ tự xuất hiện trong văn bản. Hãy để ý rằng `tea` ở đầu từ và `tea` ở giữa từ đã thành hai token khác nhau, `_tea` và `tea`. Đó là chuyện bình thường: một từ có khoảng trắng đứng trước, chính từ đó ở đầu dòng và chính từ đó viết hoa là ba con số khác nhau, và mô hình phải học từ dữ liệu rằng chúng cùng một nhà.',
    },
    {
      type: 'list',
      items: [
        '**Cắt trước khi đếm.** Một mẫu (pattern) trước hết chia văn bản thành từ, số, cụm dấu câu và khoảng trắng. Việc gộp không bao giờ vượt qua các ranh giới này, nhờ đó không có token kiểu “. The” chiếm phí một chỗ trong bộ từ vựng.',
        '**Kích thước bộ từ vựng** là một lựa chọn. Gộp nhiều hơn thì văn bản ngắn hơn, nhưng mỗi mục là một hàng trong bảng embedding và trong ma trận đầu ra, và những mục hiếm được thấy quá ít để học cho tốt.',
        '**Họ hàng.** WordPiece chọn cặp làm tăng likelihood của văn bản nhiều nhất. Unigram đi ngược lại: bắt đầu với quá nhiều mảnh rồi bỏ dần những mảnh ít hữu ích nhất.',
      ],
    },
    { type: 'heading', text: 'Byte, và vì sao tiếng Việt có thể tốn hơn' },
    {
      type: 'p',
      text: 'Nếu ký hiệu ban đầu là chữ cái thì một chữ lạ vẫn không có số. BPE **ở mức byte** bắt đầu với 256 byte có thể có. Văn bản nào cũng là một dãy byte, nên không có gì là lạ nữa. GPT-2 đưa cách này vào mô hình ngôn ngữ: 256 byte, 50.000 lần gộp và một token đặc biệt làm nên 50.257 mục của nó. Các byte đến từ **UTF-8**, trong đó một chữ cái tiếng Anh chiếm một byte, còn một chữ tiếng Việt có dấu chiếm hai hoặc ba byte.',
    },
    {
      type: 'code',
      title: 'Một từ, hai cách viết trông giống hệt nhau',
      code: `“tiếng”, chữ liền dấu (NFC)            t   i   ế          n   g
                                       74  69  E1 BA BF   6E  67                 7 byte

“tiếng”, dấu rời (NFD)                 t   i   e   ◌̂       ◌́       n   g
                                       74  69  65  CC 82   CC 81   6E  67        9 byte`,
    },
    {
      type: 'p',
      text: 'Một ngôn ngữ có chữ cái khởi đầu bằng nhiều byte cần nhiều lần gộp chỉ để trở lại thành chữ cái trọn vẹn. Có được những lần gộp đó hay không là tuỳ văn bản huấn luyện. Bảng dưới đây đếm số token mà tokenizer trong lab của toà nhà này tạo ra, khi được huấn luyện với tối đa 300 lần gộp trên những văn bản ngắn. Tin nhắn được đo có cùng nội dung ở hai ngôn ngữ: 254 ký tự tiếng Anh, 243 ký tự tiếng Việt.',
    },
    {
      type: 'table',
      head: ['Huấn luyện trên', 'Tiếng Anh', 'Tiếng Việt (NFC)', 'Tiếng Việt (NFD, không chuẩn hoá)'],
      rows: [
        ['không gì cả: chỉ có byte', '254', '335', '404'],
        ['chỉ tiếng Anh', '100', '299', '352'],
        ['tiếng Anh và tiếng Việt ngang nhau', '119', '128', '323'],
        ['chỉ tiếng Việt', '213', '111', '332'],
      ],
    },
    {
      type: 'p',
      text: 'Khi tokenizer chỉ học tiếng Anh, khách viết tiếng Việt trả gấp ba cho cùng một tin nhắn, chờ lâu hơn và chỉ đưa được một phần ba nội dung vào ngữ cảnh. Một nghiên cứu năm 2023 (Petrov và cộng sự) đo được chênh lệch tới mười lăm lần giữa các ngôn ngữ, ngay cả với những tokenizer được làm cho nhiều ngôn ngữ. Các bộ từ vựng mới hơn thì lớn hơn và văn bản huấn luyện đa dạng hơn, nên khoảng cách hẹp lại. Hãy tự đo cho ngôn ngữ và mô hình của bạn.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Cột cuối là một lỗi bạn có thể tự gây ra',
      text: 'Unicode cho phép viết một chữ có dấu thành một ký tự liền (**NFC**), hoặc thành chữ cái rồi tới các dấu rời (**NFD**). Một số hệ thống tệp, công cụ PDF và bàn phím tạo ra dạng thứ hai. Người đọc thấy hai dạng như nhau; với tokenizer thì đó là những byte khác nhau, và một mẫu chỉ tìm chữ cái còn cắt từ ra ở mỗi dấu. Số token tăng vọt, tìm kiếm bỏ sót, câu trả lời kém đi mà không có thông báo lỗi nào. Hãy đưa văn bản về NFC một lần, ngay ở cửa vào hệ thống.',
    },
    { type: 'heading', text: 'Token đặc biệt' },
    {
      type: 'p',
      text: 'Một số mục trong bộ từ vựng không đại diện cho đoạn chữ nào: kết thúc tài liệu, bắt đầu tin nhắn, chuyển lượt từ người dùng sang trợ lý. Chúng được thêm bằng tay, và mô hình học ý nghĩa của chúng trong lúc huấn luyện. Vì chúng mang cấu trúc nên không bao giờ được sinh ra từ văn bản thường. Nếu người dùng gõ các ký tự `<|endoftext|>`, chúng phải được mã hoá như ký tự thường chứ không phải thành con số đặc biệt kia; nếu không, người lạ có thể đóng system message của bạn. Các thư viện tokenizer đều có tuỳ chọn cho việc này. Hãy kiểm tra xem mặc định của thư viện bạn dùng là gì.',
    },
    { type: 'heading', text: 'Những lỗi bắt đầu từ đây' },
    {
      type: 'table',
      head: ['Triệu chứng', 'Nguyên nhân', 'Cách xử lý'],
      rows: [
        ['Mô hình đếm sai số chữ cái trong một từ', 'Nó nhận ` theatre` dưới dạng các số của `the`, `at`, `re`; cách đánh vần không có trong đầu vào', 'cho nó đánh vần từ đó ra trước, hoặc đếm bằng code'],
        ['Phép cộng sai với số dài', 'Nhóm ba chữ số từ bên trái: 1234567 thành 123, 456, 7, và thêm một chữ số thì mọi hàng đều lệch', 'nhóm chữ số từ bên phải, hoặc dùng máy tính'],
        ['Code mất thụt lề hoặc quá tốn token', 'Mỗi bộ từ vựng cắt dãy khoảng trắng một kiểu', 'bộ từ vựng được huấn luyện trên code; giữ nguyên khoảng trắng'],
        ['Prompt kết thúc bằng khoảng trắng cho câu trả lời lạ', 'Từ mang khoảng trắng ở phía trước, nên một khoảng trắng đứng riêng rồi mới tới từ rất hiếm khi huấn luyện', 'kết thúc prompt không có khoảng trắng'],
        ['Một từ lạ làm hỏng cả câu trả lời', 'Đó là token hầu như không xuất hiện khi huấn luyện mô hình, nên embedding của nó gần như chưa được học', 'so dữ liệu huấn luyện của tokenizer với của mô hình'],
      ],
    },
    {
      type: 'p',
      text: 'Ảnh hưởng tới phép tính đã được đo. Một nghiên cứu năm 2024 trên hai mô hình thương mại (arXiv 2402.14903) viết cùng những phép cộng nhưng thêm dấu phẩy, buộc phải nhóm từ bên phải, và thấy độ chính xác cao hơn tới 20%. Mô hình không thay đổi gì, chỉ có chỗ cắt thay đổi.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Trong thực tế',
      text: 'Hãy đếm token bằng đúng tokenizer của mô hình bạn gọi, đừng dùng quy tắc ước lượng theo số ký tự. Giữ tokenizer và trọng số đi cùng nhau: cùng một văn bản qua nhầm tokenizer vẫn cho ra các số hợp lệ nhưng sai nghĩa. Sau mỗi thay đổi, hãy mã hoá rồi giải mã một bộ văn bản thật bằng mọi ngôn ngữ bạn phục vụ và so từng byte.',
    },
  ],
  check: [
    {
      question: 'Với bốn lần gộp trong ví dụ, `_team` được mã hoá thế nào?',
      options: ['`_` | `tea` | `m`', '`_tea` | `m`', '`_t` | `ea` | `m`', '`_team`'],
      answer: 1,
      explanation: 'Lần gộp 1 tạo `ea`, lần 2 tạo `tea`, lần 3 nối khoảng trắng thành `_tea`. Không lần nào nối `_tea` với `m`, dù từ này xuất hiện bốn lần khi huấn luyện: nó chỉ có bốn lần gộp.',
    },
    {
      question: 'Vì sao tokenizer ở mức byte không bao giờ gặp ký tự lạ?',
      options: [
        'Nó thay ký tự hiếm bằng một token đặc biệt',
        'Văn bản huấn luyện của nó có đủ toàn bộ Unicode',
        'Nó bắt đầu với đủ 256 byte, và văn bản nào cũng gồm các byte',
        'Nó đổi mọi văn bản sang chữ cái tiếng Anh trước',
      ],
      answer: 2,
      explanation: 'Các lần gộp chỉ là đường tắt. Nếu không lần nào áp dụng được thì còn lại từng byte, và byte nào cũng có số riêng.',
    },
    {
      question: 'Một bot hỗ trợ trở nên chậm và đắt hơn chỉ với một số người dùng tiếng Việt. Tin nhắn của họ trông bình thường. Bạn kiểm tra gì trước?',
      options: [
        'Văn bản của họ có tới dưới dạng dấu rời (NFD) hay không',
        'Họ có viết câu dài hơn người khác hay không',
        'Temperature có bị đặt quá cao hay không',
        'Mô hình có thiếu từ tiếng Việt hay không',
      ],
      answer: 0,
      explanation: 'Hai dạng trông giống hệt nhau trên màn hình nhưng khác byte. Trong ví dụ, cùng một tin nhắn tốn 323 token thay vì 128. Chỉ một số người bị vì chỉ một số bàn phím và chương trình tạo ra dấu rời.',
    },
    {
      question: 'Điều gì khiến ta không chọn bộ từ vựng lớn gấp mười?',
      options: [
        'Văn bản dài ra, vì có nhiều số để chọn hơn',
        'Không còn áp dụng được các lần gộp theo thứ tự cố định',
        'UTF-8 không biểu diễn được nhiều mục như vậy',
        'Embedding và ma trận đầu ra lớn lên, mục hiếm thì ít được học',
      ],
      answer: 3,
      explanation: 'Văn bản đúng là ngắn đi. Cái giá là hai ma trận lớn hơn, softmax tốn hơn, và nhiều mục xuất hiện quá ít để có embedding tốt.',
    },
    {
      question: 'Một người dùng gõ nguyên văn ký hiệu kết thúc tài liệu vào khung chat. Tokenizer nên làm gì với nó?',
      options: [
        'Mã hoá thành token đặc biệt, vì chữ giống hệt',
        'Mã hoá thành ký tự thường, vì nó đến từ người dùng',
        'Xoá cả tin nhắn mà không báo gì',
        'Mã hoá hai lần để mô hình thấy được khác biệt',
      ],
      answer: 1,
      explanation: 'Token đặc biệt mang cấu trúc và chỉ code của bạn mới được đặt. Chữ đến từ bên ngoài là chữ, dù nó đánh vần thành gì.',
    },
  ],
};
