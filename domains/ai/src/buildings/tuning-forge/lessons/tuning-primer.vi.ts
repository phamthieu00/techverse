import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Công cụ thứ ba, không phải thứ nhất' },
    {
      type: 'p',
      text: 'Một mô hình ngôn ngữ bước ra khỏi đợt huấn luyện dài với các trọng số (weight) đã cố định. Mọi thứ tới giờ trên hòn đảo này đều không động tới chúng: prompt đưa ra chỉ dẫn, retrieval bổ sung dữ kiện, tool bổ sung khả năng. **Fine-tuning** (tinh chỉnh) huấn luyện tiếp một thời gian ngắn trên ví dụ của chính bạn, nên trọng số thay đổi. Nghe như giải pháp triệt để, và vì thế nó thường được chọn quá sớm. Nó tốn công nhất, sửa sai chậm nhất, và có một nhóm lỗi lớn mà nó không sửa được.',
    },
    {
      type: 'table',
      head: ['Hỏng ở đâu', 'Thử trước', 'Vì sao'],
      rows: [
        ['Mô hình hiểu sai bài toán', 'một **prompt** tốt hơn, có ví dụ', 'thay đổi chỉ mất vài phút và kiểm thử được ngay'],
        ['Nó không biết dữ kiện của bạn, hoặc dữ kiện hay thay đổi', '**retrieval** hoặc một lời gọi tool', 'một dòng trong cơ sở dữ liệu thì sửa được và trích dẫn được; một trọng số thì không'],
        ['Nó biết hết nhưng sai hình thức, giọng điệu hoặc cách phân loại nội bộ', '**fine-tuning**, nếu prompt đã tới giới hạn', 'một thói quen giống nhau ở mọi ví dụ là thứ huấn luyện dạy tốt nhất'],
        ['Prompt chạy tốt, nhưng dài, còn mô hình thì lớn và đắt', '**fine-tuning** hoặc distillation cho một mô hình nhỏ hơn', 'ví dụ chuyển từ prompt vào trọng số; có lợi khi số lần gọi lớn'],
      ],
    },
    {
      type: 'p',
      text: 'Dòng thứ hai cần một lời giải thích. Có thể ép mô hình lặp lại dữ kiện mới, và việc đó có tác dụng phụ. Trong một nghiên cứu có kiểm soát về trả lời câu hỏi không tra cứu, các ví dụ chứa kiến thức **mới** được học chậm hơn các ví dụ khớp với điều mô hình đã biết, và khi đã học xong thì mô hình bịa nhiều hơn ở những chỗ khác. Huấn luyện trên những dữ kiện nó không có là dạy nó khẳng định mà không cần căn cứ. Vì vậy hãy đo prompt tốt nhất trước. Điểm của nó là mức mà mô hình tinh chỉnh phải vượt qua, và khá thường xuyên dự án kết thúc ngay ở đó, một cách thành công.',
    },
    { type: 'heading', text: 'Từ một cuộc trò chuyện tới một bước huấn luyện' },
    {
      type: 'p',
      text: 'Trong **supervised fine-tuning** (SFT, tinh chỉnh có giám sát), mỗi ví dụ là một cuộc trò chuyện kèm câu trả lời mà bạn mong muốn. Nhưng mô hình không đọc cuộc trò chuyện. Nó đọc một dãy token. **Chat template** biến cái này thành cái kia: nó đặt các token đặc biệt quanh mỗi tin nhắn, và nó thuộc về mô hình. Tài liệu của Hugging Face lưu ý rằng ngay cả hai mô hình chat được tinh chỉnh từ cùng một mô hình gốc cũng có thể dùng template khác nhau, và token điều khiển sai khiến mô hình kém đi rõ rệt.',
    },
    {
      type: 'code',
      title: 'Cùng một hàm cho huấn luyện và phục vụ',
      code: `messages = [
    {"role": "system", "content": "Summarise the ticket. End with a category."},
    {"role": "user", "content": "My lamp arrived broken, order ord_1042."},
    {"role": "assistant", "content": "Lamp damaged in transit. Category: D-07"},
]

# huấn luyện: trọn cuộc trò chuyện, gồm cả câu trả lời
tokenizer.apply_chat_template(messages, tokenize=False)

# phục vụ: không có câu trả lời, nhưng có dấu mở đầu nó
tokenizer.apply_chat_template(messages[:-1], tokenize=False,
                              add_generation_prompt=True)

# văn bản đã chứa sẵn token đặc biệt, nên đừng thêm lần thứ hai
tokenizer(text, add_special_tokens=False)`,
    },
    {
      type: 'p',
      text: 'Khi huấn luyện, mô hình dự đoán từng token kế tiếp, và **loss** (hàm mất mát) đo xem nó bất ngờ tới mức nào trước token thật. Bạn muốn nó học các câu trả lời, không phải lời than phiền của khách. Vì vậy các token trước câu trả lời bị **che** (mask): nhãn của chúng được đặt là -100, giá trị mà loss bỏ qua. Việc này có xảy ra hay không tuỳ vào định dạng dữ liệu. Trong thư viện TRL, một bộ dữ liệu có hai trường riêng cho prompt và completion chỉ tính phần completion, còn một danh sách tin nhắn thông thường thì tính tất cả, trừ khi bạn đặt `assistant_only_loss=True`. Hãy in một ví dụ cùng mask của nó trước khi bắt đầu. Chỉ mất một phút, và nó còn lộ ra hai lỗi kinh điển nữa: câu trả lời bị cắt ở độ dài tối đa, và thiếu token kết thúc, thứ cho bạn một mô hình nói mãi không ngừng.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Hai chuỗi buộc phải bằng nhau',
      text: 'Nếu huấn luyện dùng template còn server thì nối các tin nhắn bằng “User:” và “Assistant:”, sẽ không có gì báo lỗi. Chỉ là câu trả lời tệ, trong khi validation trông tuyệt vời, vì validation chạy ngay bên trong script huấn luyện. Hãy so token id của một cuộc trò chuyện ở cả hai phía, bằng một bài test tự động. Thử thách của toà nhà này nói về loại chênh lệch đó.',
    },
    { type: 'heading', text: 'LoRA: huấn luyện một phần nhỏ bên cạnh mô hình' },
    {
      type: 'p',
      text: 'Huấn luyện toàn bộ trọng số cần nhiều bộ nhớ hơn hẳn việc sử dụng chúng. Bên cạnh mỗi trọng số là gradient của nó, và optimizer thông dụng, Adam, giữ thêm hai giá trị trung bình động cho mỗi trọng số. **LoRA** (low-rank adaptation) đóng băng mô hình và chỉ học một phần hiệu chỉnh. Cạnh một ma trận trọng số 4.096 × 4.096, nó đặt hai ma trận mỏng, 4.096 × *r* và *r* × 4.096, rồi cộng thêm tích của chúng. **Rank** *r* quyết định phần hiệu chỉnh phong phú tới đâu. Một trong hai ma trận bắt đầu bằng số không, nên việc huấn luyện khởi hành từ đúng mô hình ban đầu.',
    },
    {
      type: 'table',
      head: ['7 tỷ tham số, rank 16', 'Phần huấn luyện', 'Trọng số đóng băng', 'Phần huấn luyện kèm gradient và Adam', 'Tổng'],
      rows: [
        ['Toàn bộ trọng số', '7.000 triệu', 'không có', '12 byte mỗi số: 84 GB', '84 GB'],
        ['LoRA', '40 triệu', '16 bit: 14 GB', '16 byte mỗi số: 0,6 GB', '14,6 GB'],
        ['QLoRA', '40 triệu', '4 bit: 3,6 GB', '16 byte mỗi số: 0,6 GB', '4,3 GB'],
      ],
    },
    {
      type: 'p',
      text: 'Đây là phép tính, không phải số đo. Nó giả định trọng số và gradient 16 bit cùng giá trị trung bình 32 bit khi huấn luyện toàn bộ, toàn số 32 bit cho adapter, và LoRA đặt trên mọi ma trận attention và feed-forward của một Llama 7B. Activation của lô (batch) hiện tại cộng thêm vào đó, thường là vài gigabyte, và tăng theo độ dài ví dụ. **QLoRA** lưu trọng số đóng băng ở 4 bit và tính toán ở 16 bit; nhóm tác giả đã tinh chỉnh một mô hình 65 tỷ tham số trên một GPU duy nhất có 48 GB. Hai tính chất của adapter rất đáng kể trong công việc hằng ngày. Adapter là một file nhỏ, nên mười bài toán có thể dùng chung một mô hình gốc. Và nó chỉ khớp với đúng mô hình gốc đó, ở đúng phiên bản đã huấn luyện.',
    },
    {
      type: 'code',
      title: 'Một cấu hình LoRA (Hugging Face PEFT)',
      code: `from peft import LoraConfig

config = LoraConfig(
    r=16,                         # rank; mặc định là 8
    lora_alpha=32,                # phần hiệu chỉnh được nhân với lora_alpha / r
    target_modules="all-linear",  # mọi lớp tuyến tính, trừ lớp đầu ra
    lora_dropout=0.05,
    task_type="CAUSAL_LM",
)`,
    },
    { type: 'heading', text: 'Dữ liệu quyết định' },
    {
      type: 'list',
      items: [
        '**Chất lượng trước số lượng.** Nghiên cứu LIMA tinh chỉnh một mô hình 65 tỷ tham số chỉ với 1.000 ví dụ được chọn kỹ và đạt kết quả tốt. Hướng dẫn của OpenAI khuyên bắt đầu với 50 ví dụ làm cẩn thận và xem có cải thiện không trước khi gom thêm.',
        '**Lỗi cũng được học như mọi thứ khác.** Nếu một phần năm số câu trả lời trong log là cẩu thả, thì sự cẩu thả là một phần của bài học.',
        '**Mọi thứ câu trả lời cần tới phải có trong ví dụ.** Nếu nhân viên biết ngày giao hàng nhờ một màn hình khác, và nó không có trong văn bản, thì bạn đang dạy mô hình bịa ra ngày tháng.',
        '**Phủ cả các trường hợp từ chối và ca lạ**: ticket trống, sai ngôn ngữ, câu hỏi không thuộc phận sự của nó. Thứ gì thiếu trong dữ liệu thì phó mặc cho may rủi.',
        '**Ba tập, chia theo nguồn gốc.** Tập huấn luyện để dạy, validation để chọn thiết lập và điểm dừng, còn tập test chỉ dùng một lần ở cuối. Hãy đặt trọn từng khách hàng, tài liệu hoặc tháng về một phía, và loại các bản gần trùng trước.',
      ],
    },
    {
      type: 'p',
      text: 'Điểm cuối cùng là nơi những dự án trông rất đẹp bị khai tử. Ticket, biểu mẫu và trang web hay lặp lại. Nếu một ví dụ validation có anh em song sinh trong tập huấn luyện, mô hình có thể đọc thuộc câu trả lời, và điểm số tăng mà không cần kỹ năng nào. Khi các nhà nghiên cứu tìm bản trùng trong những bộ dữ liệu ngôn ngữ nổi tiếng, họ thấy ở vài bộ có hơn 4% ví dụ validation cũng xuất hiện trong dữ liệu huấn luyện. Chia ngẫu nhiên một bảng có nhiều dòng cho mỗi khách hàng thì còn tệ hơn. Câu hỏi cho việc chia là: điều gì sẽ mới trên production? Một khách hàng mới? Vậy thì tập validation phải gồm những khách hàng mới.',
    },
    { type: 'heading', text: 'Khi nào thì dừng' },
    {
      type: 'p',
      text: 'Một lượt đi qua dữ liệu là một **epoch**. Ban đầu mô hình tốt lên ở cả tập huấn luyện lẫn validation. Rồi training loss tiếp tục giảm trong khi validation kém đi: mô hình đã bắt đầu học thuộc. Đó là **overfitting** (quá khớp), và mô hình tốt nhất là checkpoint trước khúc ngoặt, không phải cái cuối cùng. Một mất mát thứ hai dễ bị bỏ sót hơn. Trong lúc học bài toán của bạn, mô hình có thể kém đi ở mọi thứ khác, gọi là **catastrophic forgetting** (quên thảm hoạ). Adapter hạn chế điều đó: một so sánh trên lập trình và toán học cho thấy LoRA học được ít hơn fine-tuning toàn bộ, và cũng quên ít hơn. Hãy giữ một bộ nhỏ gồm câu hỏi chung, việc làm theo chỉ dẫn và các ca cần từ chối vì an toàn, rồi hỏi chúng trước và sau.',
    },
    { type: 'heading', text: 'Ngoài việc bắt chước: sở thích và người thầy' },
    {
      type: 'terms',
      items: [
        { term: 'Preference tuning (DPO)', definition: 'Với giọng điệu, độ hữu ích và an toàn, thường không có một câu trả lời đúng duy nhất, nhưng con người nói được câu nào tốt hơn trong hai câu. Direct preference optimization học từ các bộ ba gồm prompt, câu được chọn và câu bị loại. Nó tăng xác suất của câu tốt hơn so với câu kém hơn, và giữ mô hình ở gần một bản đóng băng của mô hình xuất phát. Nó không cần một reward model riêng hay một vòng lặp học tăng cường. Bước này thường đi sau SFT. Người chọn có thiên lệch gì, ví dụ chuộng câu trả lời dài, thì thiên lệch đó cũng được học theo.' },
        { term: 'Distillation (chưng cất)', definition: 'Một mô hình lớn, người thầy, tạo ra câu trả lời, và một mô hình nhỏ, học trò, được huấn luyện trên đó. Với một bài toán hẹp, học trò có thể tới gần thầy với chi phí mỗi lần gọi chỉ bằng một phần nhỏ. Nó cũng thừa hưởng lỗi của thầy, nên hãy kiểm tra các câu trả lời trước, và kiểm tra xem giấy phép hoặc điều khoản của mô hình thầy có cho phép không.' },
      ],
    },
    { type: 'heading', text: 'Mô hình tốn những gì sau khi huấn luyện' },
    {
      type: 'table',
      head: ['Nghĩa vụ', 'Nó có nghĩa là gì'],
      rows: [
        ['**So sánh trung thực**', 'cùng một tập test cho mô hình gốc với prompt tốt nhất, mô hình đã tinh chỉnh, và một mô hình gốc mới hơn; nhìn cả chi phí và tốc độ'],
        ['**Mô hình gốc già đi**', 'adapter không chuyển sang mô hình gốc mới được. Hãy giữ dữ liệu, script và bài test để còn huấn luyện lại. Ví dụ OpenAI đã đóng dịch vụ tự tinh chỉnh vào ngày 15/12/2026; các mô hình đã tinh chỉnh chỉ chạy tới khi mô hình gốc của chúng bị ngừng'],
        ['**Giấy phép**', 'trọng số “mở” vẫn có điều kiện. Ví dụ giấy phép của Llama 3.3 đòi tên của mô hình dẫn xuất được phân phối phải bắt đầu bằng “Llama”, kèm dòng ghi “Built with Llama”'],
        ['**Dữ liệu cá nhân**', 'thứ có trong ví dụ có thể trở ra trong câu trả lời, và không thể xoá riêng một người khỏi trọng số. Hãy thay tên và số trước khi huấn luyện. Các cơ quan bảo vệ dữ liệu châu Âu cho rằng một mô hình có được coi là ẩn danh hay không phải xét từng trường hợp'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Bộ nhớ trong phần minh hoạ và bài thực hành được tính như bảng ở trên, với 6 GB giả định cho activation. Các đường học được đặt ra: hình dạng thì điển hình, còn giá trị thì không đem dùng cho bài toán của bạn được. `forge-7b` và template của nó chỉ tồn tại ở đây, và vài từ ngữ đóng thay vai token thật.',
    },
  ],
  check: [
    {
      question: 'Một trợ lý trả lời đúng giọng điệu nhưng báo phí giao hàng của năm ngoái. Một đồng nghiệp đề xuất fine-tuning với mức phí mới. Bạn khuyên gì?',
      options: [
        'Fine-tuning, nhưng với rank cao để chứa đủ các con số',
        'Preference tuning, với mức phí cũ làm câu bị loại',
        'Tra mức phí ngay lúc trả lời, bằng retrieval hoặc một tool',
        'Giảm temperature, để mô hình bám sát dữ kiện',
      ],
      answer: 2,
      explanation: 'Phí thay đổi và phải đúng tới từng xu. Một giá trị được tra cứu thì sửa ở một chỗ và đưa ra làm bằng chứng được. Nằm trong trọng số, nó sẽ lỗi thời sau lần thay đổi tới, và không ai thấy được nó từ đâu ra.',
    },
    {
      question: 'Validation cho 95%, production khoảng 60%. Chính các ví dụ validation đó, khi gửi qua server production, cũng chỉ đạt 60%. Nguyên nhân nào có khả năng nhất?',
      options: [
        'Server dựng prompt khác với lúc huấn luyện, ví dụ không dùng chat template',
        'Tập validation chứa bản sao của ví dụ huấn luyện',
        'Câu hỏi trên production đã thay đổi',
        'Mô hình được huấn luyện quá nhiều epoch',
      ],
      answer: 0,
      explanation: 'Ví dụ như nhau và trọng số như nhau, nên chỉ còn lại cách hỏi. Bản sao bị rò rỉ hay overfitting thì vẫn giữ điểm cao trên các ví dụ này dù chạy ở đâu, còn câu hỏi mới thì không có vai trò gì trong phép so sánh này.',
    },
    {
      question: 'Vì sao LoRA với rank 16 cần ít bộ nhớ huấn luyện hơn hẳn việc thay đổi toàn bộ trọng số?',
      options: [
        'Nó chỉ nạp những lớp đang cần dùng',
        'Nó dùng ít ví dụ huấn luyện hơn',
        'Nó loại phần lớn trọng số khỏi mô hình',
        'Chỉ các ma trận nhỏ cần gradient và giá trị trung bình của optimizer; trọng số đóng băng chỉ được đọc',
      ],
      answer: 3,
      explanation: 'Cả mô hình vẫn nằm trong bộ nhớ và vẫn được dùng. Nhưng những thứ đắt đỏ đi kèm một trọng số, tức gradient và các giá trị trung bình động, chỉ tồn tại cho 40 triệu số được huấn luyện chứ không phải 7 tỷ. QLoRA còn thu nhỏ luôn phần đóng băng.',
    },
    {
      question: 'Bạn có 6.000 ticket của 300 khách, nhiều ticket của cùng một khách gần như giống hệt nhau. Bạn tách tập validation thế nào để dự đoán được chất lượng với khách mới?',
      options: [
        'Chọn ngẫu nhiên 600 ticket',
        'Để riêng mọi ticket của 30 khách, sau khi loại các bản gần trùng',
        'Lấy 600 ticket ngắn nhất, vì chúng rõ ràng nhất',
        'Validation ngay trên dữ liệu huấn luyện, vì nó có đủ mọi khách',
      ],
      answer: 1,
      explanation: 'Nếu chọn ngẫu nhiên, gần như ticket validation nào cũng có anh em trong tập huấn luyện, và điểm số chỉ đo trí nhớ. Cách chia phải mô phỏng thứ sẽ mới về sau, và ở đây đó là khách hàng.',
    },
  ],
};
