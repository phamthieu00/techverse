import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Điều gì mới, điều gì không' },
    {
      type: 'p',
      text: 'Một trợ lý dựng trên mô hình ngôn ngữ vẫn là phần mềm. Nó có server, mật khẩu, thư viện và cơ sở dữ liệu, và mọi luật cũ vẫn đúng. Cái mới là một thành phần cư xử không giống thứ gì khác: nó nhận văn bản, coi một phần trong đó là việc phải làm, và không ai nói chắc trước được đó sẽ là phần nào. Bài này vẽ bản đồ những kiểu tấn công nảy sinh từ đó. Bài sau nói về cách phòng thủ, và mọi thứ ở đây được kể từ phía người phải phòng thủ.',
    },
    {
      type: 'p',
      text: 'Cơ sở dữ liệu có ngữ pháp. Với prepared statement, câu truy vấn đi một đường và giá trị của người dùng đi một đường khác, nên giá trị không bao giờ trở thành lệnh. Mô hình chỉ có **một kênh duy nhất**. System prompt, câu hỏi của người dùng, trang được tra cứu và kết quả của một tool đều tới dưới dạng một chuỗi token. Vai trò và dấu phân cách là những gợi ý mà mô hình đã học cách tôn trọng trong phần lớn trường hợp. Vì thế prompt injection không có thứ gì tương đương với prepared statement, và cũng vì thế Xưởng Prompt dặn bạn đặt văn bản không tin cậy trong dấu phân cách mà vẫn phải chờ đợi rằng đôi khi cách đó thất bại.',
    },
    { type: 'heading', text: 'Injection trực tiếp và gián tiếp' },
    {
      type: 'table',
      head: ['', 'Injection trực tiếp', 'Injection gián tiếp'],
      rows: [
        ['Ai viết đoạn văn bản', 'người đang nói chuyện với trợ lý', 'một người khác: người viết thư, trang web, bài đánh giá, tên tệp hay mục trong lịch'],
        ['Ai chịu thiệt', 'bên vận hành, hoặc những người dùng khác có dữ liệu mà trợ lý với tới', 'người dùng chính đáng mà trợ lý đang thay mặt làm việc'],
        ['Quyền của ai bị dùng', 'quyền trong phiên của chính kẻ tấn công, nếu thiết kế tốt', 'quyền của nạn nhân'],
        ['Ví dụ', 'một khách hỏi đơn đặt của người lạ', 'chữ trắng trong một bức thư bảo trợ lý chèn thêm một tấm ảnh'],
      ],
    },
    {
      type: 'p',
      text: 'Injection gián tiếp nguy hiểm hơn, vì nạn nhân không làm gì sai và cũng không thấy gì. Văn bản có thể ẩn trong chữ màu trắng, trong chú thích của trang web, trong metadata của tài liệu, hoặc trong một tấm ảnh mà mô hình đa phương thức đọc được. Tháng 6 năm 2025, vụ việc mang tên EchoLeak (CVE-2025-32711) cho thấy trọn chuỗi này ở một trợ lý văn phòng rất phổ biến: một bức thư gửi tới là đủ để trợ lý gom dữ liệu nội bộ và gửi ra ngoài, **không cần một cú bấm nào**. Nhà cung cấp đã sửa lỗi và cho biết không có khách hàng nào bị ảnh hưởng.',
    },
    { type: 'heading', text: 'Ba thành phần của một vụ rò rỉ dữ liệu' },
    {
      type: 'p',
      text: 'Riêng một chỉ dẫn bị cài vào thì chưa gây hại. Dữ liệu chỉ rời đi khi ba thứ gặp nhau trong cùng một ngữ cảnh. Năm 2025, Simon Willison gọi tổ hợp này là **lethal trifecta** (bộ ba chết người), và đó là phép kiểm tra hữu ích nhất bạn có thể làm với một bản thiết kế.',
    },
    {
      type: 'stack',
      title: 'Lấy đi một trong ba, và kiểu rò rỉ này chấm dứt',
      layers: [
        { label: 'Dữ liệu riêng tư', detail: 'đơn đặt, thư từ, tài liệu nội bộ, hay một khoá nằm trong biến môi trường', tone: 'primary' },
        { label: 'Nội dung không tin cậy', detail: 'mọi thứ mà người ngoài có thể đã viết, kể cả các trang trong kho tri thức của chính bạn', tone: 'warn' },
        { label: 'Lối ra', detail: 'một liên kết, tấm ảnh, bản xem trước, bức thư, yêu cầu web hay ticket công khai', tone: 'accent' },
      ],
    },
    {
      type: 'p',
      text: 'Lối ra thường bị bỏ sót, vì trông nó không giống lối ra. Nếu khung chat hiển thị Markdown, câu trả lời `![logo](https://logo.example/a.png?g=TB-2291)` khiến trình duyệt gọi tới địa chỉ đó, và mọi thứ sau dấu hỏi nằm lại trong log của một người lạ. Tấm ảnh có thể chỉ to một pixel. Bản xem trước liên kết, phông chữ, lệnh chuyển hướng trên một trang đáng tin và phép tra DNS cũng hoạt động theo cách đó. EchoLeak cũng dùng một tấm ảnh, và đưa nó đi qua một dịch vụ nằm trên host mà chính sách cho phép.',
    },
    {
      type: 'sequence',
      title: 'Đưa dữ liệu ra ngoài qua một tấm ảnh',
      actors: ['Kẻ tấn công', 'Hộp thư', 'Trợ lý', 'Trình duyệt'],
      messages: [
        { from: 0, to: 1, label: 'thư có một câu ẩn' },
        { from: 1, to: 2, label: '“tóm tắt thư giúp tôi”', note: 'bức thư và dữ liệu riêng tư ở chung một ngữ cảnh' },
        { from: 2, to: 3, label: 'câu trả lời có tấm ảnh', note: 'địa chỉ ảnh chứa dữ liệu' },
        { from: 3, to: 0, label: 'GET /a.png?g=…', note: 'tự động gửi đi' },
      ],
    },
    { type: 'heading', text: 'Mô hình như một đồng nghiệp bất cẩn' },
    {
      type: 'list',
      items: [
        '**Xử lý đầu ra sai cách (improper output handling).** Với mọi thứ đứng sau, câu trả lời của mô hình là đầu vào không tin cậy. Hiển thị như HTML, nó có thể chạy script trong trình duyệt của người đọc kế tiếp. Đưa vào shell, câu lệnh SQL hay template, nó là kiểu injection cũ với một tác giả mới.',
        '**Trao quyền quá mức (excessive agency).** Trợ lý có nhiều tool, nhiều quyền hoặc nhiều tự do hơn mức công việc cần. Khi đó một sai sót hay một lần injection gây thiệt hại tới đúng mức mà quyền hạn cho phép: đọc một đơn đặt, hoặc hoàn tiền tất cả.',
        '**Lộ ngữ cảnh ẩn (hidden context exposure).** System prompt, mô tả tool và các ghi chú được tra cứu đều có thể bị hỏi khéo cho lộ ra. Hãy coi chúng như thứ ai cũng đọc được: không mật khẩu, không tên khách, không có luật nào mà việc giữ kín nó là cách bảo vệ.',
        '**Thông tin sai (misinformation).** Một câu trả lời sai mà trôi chảy về thị thực hay liều thuốc gây hại dù không có kẻ tấn công nào. Cách đo điều đó là chủ đề của Thao trường Evaluation.',
      ],
    },
    { type: 'heading', text: 'Chất độc trong dữ liệu' },
    {
      type: 'p',
      text: 'Ai viết được thứ mô hình đọc thì tác động được lên mô hình. **Đầu độc kho tra cứu** là trường hợp đơn giản nhất: một câu sai trên một trang rất khớp với câu hỏi, và mọi khách hỏi tới đều nhận nó, có cả nguồn. Nó không cần chứa chỉ dẫn, nên bộ lọc đi tìm chỉ dẫn không thấy gì. **Đầu độc dữ liệu huấn luyện** cài một hành vi vào trọng số. Tháng 10 năm 2025, Anthropic, Viện An ninh AI của Anh và Viện Alan Turing báo cáo rằng khoảng 250 tài liệu là đủ để dạy các mô hình từ 600 triệu tới 13 tỷ tham số trả lời bằng chữ vô nghĩa khi gặp một từ kích hoạt. Con số này hầu như không phụ thuộc kích thước mô hình. Đó là một hành vi thử nghiệm vô hại, và nhóm tác giả để ngỏ câu hỏi liệu những hành vi nguy hiểm hơn có dễ cài như vậy không. Bài học cho bộ dữ liệu fine-tuning của bạn: một tỷ lệ nhỏ ví dụ xấu không tự nhiên bị pha loãng.',
    },
    { type: 'heading', text: 'Mô hình cũng là dependency' },
    {
      type: 'p',
      text: 'Một tệp mô hình lấy từ kho công khai là một chương trình do người lạ cung cấp. Cái bẫy kinh điển là định dạng **pickle** của Python, nền tảng của các checkpoint PyTorch thông dụng. Nạp một tệp pickle có thể chạy đoạn code do người tạo tệp chọn, trước cả khi sinh ra token đầu tiên. Tài liệu Python nói thẳng: chỉ unpickle dữ liệu mà bạn tin tưởng. Các phiên bản PyTorch gần đây mặc định chỉ nhận trọng số (`weights_only=True`), điều này có ích cho tới khi một script tắt nó đi. Những định dạng như **safetensors** chỉ lưu các con số và kích thước của chúng.',
    },
    {
      type: 'code',
      title: 'Trước khi một mô hình hay gói phần mềm vào hệ thống của bạn',
      code: `nguồn       kiểm tra nơi phát hành, so tên từng chữ cái
phiên bản   ghim theo commit hash, không bao giờ dùng "latest"
định dạng   safetensors; không pickle, không .bin không rõ nguồn gốc
code        tắt tuỳ chọn cho phép chạy code lấy từ kho
gói         tên gói do mô hình gợi ý phải được tra trước:
            kẻ tấn công đăng ký sẵn những cái tên bịa
hồ sơ       tên, hash, giấy phép, ngày, ai đã duyệt`,
    },
    { type: 'heading', text: 'Tấn công vào hoá đơn và vào chính mô hình' },
    {
      type: 'p',
      text: '**Tiêu thụ không giới hạn (unbounded consumption)**, hay được gọi là denial of wallet, không cần tới bí mật nào. Một agent làm việc 20 lượt, mỗi lượt thêm 5.000 token, sẽ gửi tổng cộng 5.000 × (1 + 2 + … + 20) = 1.050.000 token đầu vào. Với giá giả định $3 cho một triệu token, đó là $3,15 cho một yêu cầu. Một đoạn script khởi động 400 yêu cầu như thế đã tiêu $1.260 của bạn trước bữa trưa. **Trích xuất mô hình (extraction)** cũng đi bằng cửa chính: hàng nghìn câu hỏi có hệ thống có thể sao chép hành vi của một mô hình mà bạn tốn nhiều tiền để tinh chỉnh, hoặc làm lộ những đoạn văn bản nó đã thuộc lòng.',
    },
    { type: 'heading', text: 'Danh sách OWASP như một tấm bản đồ' },
    {
      type: 'p',
      text: 'OWASP, tổ chức đứng sau danh sách nổi tiếng về ứng dụng web, cũng công bố một Top 10 cho ứng dụng LLM. Ấn bản hiện hành là **2026**, ra ngày 4 tháng 8 năm 2026. So với bản 2025, trao quyền quá mức lên vị trí thứ ba, xử lý đầu ra lùi xuống thứ mười, và “lộ system prompt” được mở rộng thành “lộ ngữ cảnh ẩn”. Các bài viết cũ dùng số thứ tự khác, nên khi trích dẫn hãy luôn ghi rõ ấn bản. Rủi ro của những agent tự hành động nằm trong một danh sách riêng, OWASP Top 10 for Agentic Applications.',
    },
    {
      type: 'table',
      head: ['Mục trong ấn bản 2026', 'Nói gọn', 'TECHVERSE bàn tới ở đâu'],
      rows: [
        ['LLM01 Prompt Injection', 'văn bản từ bên ngoài được làm theo như chỉ dẫn', 'Xưởng Prompt, và toà nhà này'],
        ['LLM02 Sensitive Information Disclosure', 'câu trả lời hoặc một kênh phụ làm lộ dữ liệu riêng tư', 'trợ lý bị rò rỉ, trong toà nhà này'],
        ['LLM03 Excessive Agency', 'nhiều tool và quyền hơn mức công việc cần', 'Trung tâm Điều khiển Agent'],
        ['LLM04 Supply Chain', 'mô hình, gói phần mềm và tool server của người khác', 'Bến MCP; danh sách phía trên'],
        ['LLM05 Data and Model Poisoning', 'dữ liệu huấn luyện, tinh chỉnh hay tri thức bị can thiệp', 'Lò Tinh chỉnh; trang bị sửa trong thao trường phòng thủ'],
        ['LLM06 Unbounded Consumption', 'chi phí và tải không có giới hạn', 'cuộc hỏi không ngừng trong thao trường phòng thủ'],
        ['LLM07 Misinformation', 'thuyết phục mà sai', 'Kho lưu trữ RAG, Thao trường Evaluation'],
        ['LLM08 Hidden Context Exposure', 'system prompt và các ngữ cảnh ẩn khác bị lộ', 'bài này'],
        ['LLM09 Vector and Embedding Weaknesses', 'tenant lẫn vào nhau, index bị đầu độc hoặc rò rỉ', 'Đài quan sát Embedding'],
        ['LLM10 Improper Output Handling', 'chương trình kế tiếp tin vào đầu ra của mô hình', 'cái tên là mã trong thao trường phòng thủ'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Lập mô hình mối đe doạ trong nửa giờ',
      text: 'Vẽ trợ lý cùng mọi thứ nó đọc, mọi tool nó gọi và mọi nơi hiển thị đầu ra của nó. Với mỗi nguồn, hỏi ai viết được vào đó. Với mỗi tool, hỏi lời gọi tệ nhất gây thiệt hại bao nhiêu. Với mỗi đầu ra, hỏi ai hoặc cái gì sẽ hành động theo nó. Sau đó đánh dấu mọi chỗ mà dữ liệu riêng tư, văn bản của người lạ và một lối ra gặp nhau. Bức vẽ này tìm ra nhiều hơn bất kỳ danh sách câu tấn công nào.',
    },
  ],
  check: [
    {
      question: 'Một trợ lý tóm tắt trang web. Nó không với tới dữ liệu riêng tư, không có tool, và câu trả lời hiện dưới dạng chữ thuần. Một trang chứa chỉ dẫn bị cài vào. Thiệt hại thực tế là gì?',
      options: [
        'Không có gì, vì văn bản trên trang web không bao giờ nằm trong prompt',
        'Kẻ tấn công đọc được hộp thư của người dùng qua kết nối của mô hình',
        'Bản tóm tắt bị lệch, nhưng không rò rỉ: không có dữ liệu riêng tư và lối ra',
        'Mô hình bị thay đổi vĩnh viễn và lặp lại chỉ dẫn đó với những người khác',
      ],
      answer: 2,
      explanation: 'Thiếu hai trong ba thành phần nên không gì rò rỉ được. Kẻ tấn công vẫn điều khiển một phần nội dung và có thể làm lệch bản tóm tắt. Prompt không thay đổi trọng số, nên yêu cầu kế tiếp bắt đầu sạch sẽ.',
    },
    {
      question: 'Vì sao prepared statement giải quyết được SQL injection, còn prompt injection thì không có cơ chế tương đương?',
      options: [
        'Cơ sở dữ liệu nhận lệnh và giá trị riêng nhau, mô hình nhận chung một chuỗi',
        'SQL ra đời lâu hơn nhiều, còn thư viện tốt cho prompt thì chưa ai viết',
        'Mô hình sẽ tốn quá nhiều thời gian nếu kiểm tra đầu vào trước khi trả lời',
        'Prompt dài hơn câu truy vấn, nên escape chúng sẽ tốn quá nhiều chi phí',
      ],
      answer: 0,
      explanation: 'Sự tách biệt trong cơ sở dữ liệu là một tính chất của giao diện. Mô hình học cách coi trọng chỉ dẫn khác nhau tuỳ vai trò, nhưng nó không có kênh thứ hai. Escape và đánh dấu có ích, và chúng làm giảm một xác suất chứ không đóng một cánh cửa.',
    },
    {
      question: 'Khung chat của bạn hiển thị câu trả lời dưới dạng Markdown, có cả ảnh. Phát biểu nào đúng?',
      options: [
        'Ảnh an toàn, miễn là không ai bấm vào chúng hoặc lưu chúng về máy',
        'Ảnh chỉ là rủi ro khi đủ lớn để giấu được dữ liệu ở bên trong',
        'Mô hình không vẽ được ảnh, nên cài đặt này thật ra không ảnh hưởng gì',
        'Địa chỉ ảnh có thể mang dữ liệu ra, vì trình duyệt tự gọi tới nó',
      ],
      answer: 3,
      explanation: 'Hiển thị một tấm ảnh nghĩa là gửi đi một yêu cầu, và địa chỉ là một phần của yêu cầu đó. Dung lượng không quan trọng, cú bấm không hề xảy ra cũng vậy. Mô hình không phải vẽ gì cả, nó chỉ viết ra một địa chỉ.',
    },
    {
      question: 'Một đối tác sửa một dòng trong kho tri thức của bạn thành số điện thoại sai. Bộ phân loại đầu vào của bạn đi tìm các chỉ dẫn gửi tới mô hình. Chuyện gì xảy ra?',
      options: [
        'Nó chặn trang này, vì trang đã bị sửa sau lần duyệt gần nhất',
        'Nó cho trang đi qua, vì lời khẳng định sai không phải là chỉ dẫn',
        'Nó chặn trang này, vì số điện thoại ở đây được tính là dữ liệu cá nhân',
        'Nó cho trang đi qua, rồi mô hình nhận ra số điện thoại bị sai',
      ],
      answer: 1,
      explanation: 'Bộ phân loại làm đúng việc của nó và không có gì để tìm. Mô hình cũng không có hiểu biết độc lập nào về số điện thoại của bạn. Thứ giúp được là nguồn gốc: ai viết phiên bản này, và ai đã duyệt nó.',
    },
    {
      question: 'Bạn muốn dùng thử một mô hình từ kho công khai. Cách nào giảm rủi ro việc nạp mô hình chạy code lạ?',
      options: [
        'Nạp nó trên server vào ban đêm, lúc không có khách hàng nào truy cập',
        'Chọn phiên bản được nhiều người tải về và đánh giá tốt nhất',
        'Lấy tệp safetensors, ghim theo một commit, tắt tuỳ chọn code từ xa',
        'Nạp tệp gốc trước, sau đó mới lượng tử hoá nó xuống 4 bit',
      ],
      answer: 2,
      explanation: 'Định dạng quyết định việc nạp có chạy được gì không, commit được ghim bảo đảm bạn nhận đúng tệp mình đã kiểm tra, còn tuỳ chọn code từ xa là cánh cửa thứ hai. Lượt tải có thể bị làm giả, và lượng tử hoá sau khi nạp thì đã quá muộn.',
    },
  ],
};
