import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Quy tắc có trước ví dụ' },
    {
      type: 'p',
      text: 'Viết script huấn luyện mất một buổi chiều. Dữ liệu đằng sau nó mất nhiều tuần, và chính dữ liệu quyết định kết quả. Mô hình học mọi thứ có quy luật trong các ví dụ, dù bạn có chủ ý hay không. Vì vậy công việc bắt đầu bằng một **bản hướng dẫn**: một trang giấy nói rõ mỗi danh mục gồm những gì, một câu trả lời tốt chứa gì, và phải làm sao với những trường hợp nằm ở ranh giới. Nếu hai người cẩn thận không áp dụng nó giống nhau được thì không mô hình nào học nổi.',
    },
    {
      type: 'p',
      text: 'Muốn biết, hãy để hai người gán nhãn cùng 200 ví dụ mà không trao đổi với nhau. Chỉ nhìn tỷ lệ nhãn trùng nhau là chưa đủ, vì một phần trong đó là may rủi. **Cohen’s kappa** loại phần may rủi ra: lấy mức đồng thuận quan sát được, trừ đi mức đồng thuận do ngẫu nhiên, rồi chia cho phần tối đa còn có thể đạt thêm.',
    },
    {
      type: 'table',
      head: ['Hai bên trùng nhau 85%', 'Do ngẫu nhiên', 'Kappa', 'Cách hiểu'],
      rows: [
        ['bốn danh mục, tần suất bằng nhau', '4 × 0,25² = 25%', '(0,85 − 0,25) / 0,75 = 0,80', 'bản hướng dẫn dùng được'],
        ['hai danh mục, 90% và 10%', '0,9² + 0,1² = 82%', '(0,85 − 0,82) / 0,18 = 0,17', 'hầu như không hơn đoán mò'],
      ],
    },
    {
      type: 'p',
      text: 'Hàng thứ hai rất hay gặp ngoài đời: gian lận, báo cáo an toàn, khiếu nại. Ở đó 85% nghe thì ổn mà gần như chẳng nói lên điều gì. Hãy đọc những ví dụ mà hai người gán khác nhau. Phần lớn chúng chỉ ra một câu còn thiếu trong bản hướng dẫn, và viết thêm câu đó rẻ hơn bất kỳ lần huấn luyện nào.',
    },
    { type: 'heading', text: 'Một ví dụ nặng bao nhiêu' },
    {
      type: 'p',
      text: 'Loss của mô hình ngôn ngữ là trung bình trên các **token**, không phải trên các ví dụ. Một trăm câu trả lời ngắn 30 token là 3.000 token. Mười câu dài 900 token là 9.000, và chúng chiếm 75% những gì mô hình được uốn nắn. Một bộ dữ liệu trông cân bằng trong bảng thống kê có thể thực chất là bộ dữ liệu về câu trả lời dài. Hãy đếm số token trả lời theo từng danh mục và từng nguồn trước khi bắt đầu.',
    },
    {
      type: 'list',
      items: [
        '**Bản sao chính là trọng lượng.** Một ticket xuất hiện 180 lần được tính 180 lần. Đôi khi đó là chủ ý. Thường thì do một robot, một lần xuất dữ liệu hoặc một lần gửi lại.',
        '**Tần suất cũng là bài học.** Nếu 60% ví dụ kết thúc bằng lời xin lỗi, mô hình học cách xin lỗi. Tỷ lệ pha trộn nên theo những gì mô hình sẽ gặp, và chủ động nâng các trường hợp hiếm mà đắt giá lên.',
        '**Nhân bản một trường hợp hiếm chỉ thêm trọng lượng, không thêm hiểu biết.** Mười bản sao của một ticket về chiếc đèn nóng dạy đúng ticket đó. Mười ticket khác nhau mới dạy được chủ đề.',
      ],
    },
    { type: 'heading', text: 'Đường tắt' },
    {
      type: 'p',
      text: 'Mô hình đi con đường dễ nhất để có loss thấp. Nếu hệ thống ticket cũ đã viết sẵn danh mục vào nội dung, hoặc có một đội luôn ký tên và chỉ xử lý hoàn tiền, thì mô hình học cái mã hay chữ ký đó chứ không học nội dung. Trong huấn luyện và validation, chuyện này trông như thành công, vì cả hai đều chứa dấu hiệu ấy. Trong thực tế thì dấu hiệu không có. Dấu hiệu như vậy gọi là **rò rỉ (leak)**, còn thói quen tương ứng của mô hình là **đường tắt (shortcut)**.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Hai phép thử nhanh để tìm rò rỉ',
      text: 'Huấn luyện một bộ phân loại tí hon chỉ trên những thứ đáng lẽ không quan trọng: nguồn, độ dài, ngày tháng, tên file. Nếu nó đoán nhãn tốt, dữ liệu của bạn có một cửa hông. Sau đó, xem những đặc trưng mạnh nhất theo từng danh mục của một mô hình văn bản đơn giản. Một mã, một cái tên hay một dòng chân thư đứng đầu danh sách cho biết mô hình lớn của bạn rồi cũng sẽ dựa vào đâu.',
    },
    { type: 'heading', text: 'Dữ liệu tổng hợp' },
    {
      type: 'p',
      text: 'Khi thiếu ví dụ thật, một mô hình mạnh có thể viết thêm. Nghiên cứu Self-Instruct năm 2022 bắt đầu từ 175 nhiệm vụ viết tay và để một mô hình nhân chúng lên thành khoảng 52.000 chỉ dẫn. Một chỉ dẫn mới chỉ được giữ nếu phần trùng với những cái đã có nằm dưới một ngưỡng. Các tác giả cũng kiểm tra ngẫu nhiên 200 cái và ghi nhận 46% có thể có vấn đề nào đó. Cả hai vế đều quan trọng: phương pháp này mở rộng được, và thứ thu về chỉ là nguyên liệu thô.',
    },
    {
      type: 'table',
      head: ['Phép kiểm tra', 'Tìm ra', 'Bỏ sót'],
      rows: [
        ['**Định dạng**: đọc thử, so nhãn với danh sách', 'câu trả lời bị cắt, danh mục bịa ra', 'mọi thứ đúng định dạng mà sai nội dung'],
        ['**Gần như trùng**: cụm từ chung, hoặc embedding', 'cùng một câu chỉ đổi tên', 'so cụm từ sẽ bỏ sót bản trùng viết bằng chữ khác'],
        ['**Mô hình thứ hai**, không thấy nhãn đầu', 'nhãn mơ hồ và nhãn sai', 'lỗi mà cả hai mô hình cùng mắc'],
        ['**Trùng với tập test**', 'ví dụ nâng điểm mà không tốn công', 'một tập test mà bản thân đã lỗi thời'],
        ['**Người đọc một mẫu ngẫu nhiên**', 'những điều chưa ai nghĩ tới', 'lỗi hiếm, nếu mẫu nhỏ'],
      ],
    },
    {
      type: 'p',
      text: 'Một mẫu cho bạn ước lượng, không phải phán quyết. Nếu 4 trên 100 ví dụ sai, tỷ lệ thật nằm khoảng từ 1,6% đến 9,8% (khoảng tin cậy 95%). Nếu không cái nào trong 100 cái sai, vẫn có thể có tới 3% sai. Hãy quyết định trước mức mình chấp nhận. Giữ cho tập test là dữ liệu thật: mô hình được kiểm tra bằng câu hỏi bịa chỉ chứng minh rằng nó hiểu người bịa. Và đừng đem văn bản sinh ra cho học lại hết thế hệ này tới thế hệ khác. Một nghiên cứu trên Nature năm 2024 cho thấy mô hình huấn luyện kiểu đó mất các trường hợp hiếm trước tiên và cuối cùng mất cả ý nghĩa, hiện tượng được gọi là **model collapse**.',
    },
    { type: 'heading', text: 'Học từ một mô hình thầy' },
    {
      type: 'p',
      text: 'Trong **distillation (chưng cất)**, một mô hình nhỏ học từ một mô hình lớn. Dạng đơn giản dùng câu trả lời viết ra của mô hình thầy làm ví dụ huấn luyện. Dạng mạnh hơn dùng **xác suất** của nó. Nhãn chỉ nói “Hàng hỏng”. Mô hình thầy nói “Hàng hỏng 66%, Hoàn tiền 30%, Giao hàng 4%”, và câu đó còn giải thích những danh mục nào nằm gần nhau. Chia logit của cả hai mô hình cho một temperature *T* lớn hơn 1 khiến các xác suất nhỏ cũng có tiếng nói. Gradient co lại khoảng 1/*T*², nên loss được nhân với *T*² để giữ trọng lượng của nó bên cạnh loss thông thường.',
    },
    {
      type: 'code',
      title: 'Distillation cho một bộ phân loại (PyTorch)',
      code: `T = 3.0
soft = F.kl_div(
    F.log_softmax(student_logits / T, dim=-1),
    F.softmax(teacher_logits / T, dim=-1),
    reduction="batchmean",
) * T * T                                     # gradients shrink by 1/T^2
hard = F.cross_entropy(student_logits, labels)

loss = 0.7 * soft + 0.3 * hard                # the mix is a setting to test`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Mô hình thầy này có được phép dạy không?',
      text: 'Nhiều nhà cung cấp cấm dùng đầu ra của mô hình họ để phát triển mô hình cạnh tranh, và có quy định còn đi xa hơn. Các mô hình mở trọng số đi kèm giấy phép, mỗi cái một khác. Hãy đọc điều khoản có hiệu lực vào ngày bạn sinh dữ liệu, và giữ một bản sao cạnh bộ dữ liệu.',
    },
    { type: 'heading', text: 'Nên thu thập ví dụ nào tiếp theo' },
    {
      type: 'p',
      text: 'Lần huấn luyện đầu tiên chủ yếu là công cụ để biết còn thiếu gì. Hãy xếp các lỗi trên tập validation theo nguyên nhân, đừng xếp theo danh mục: hướng dẫn chưa rõ, thiếu chủ đề, thông tin không có trong đầu vào, nhãn sai. Mỗi nguyên nhân có cách chữa riêng, và chỉ nguyên nhân thứ hai mới cần thêm ví dụ cùng loại. Kế tiếp là những đầu vào mà mô hình còn lưỡng lự giữa hai câu trả lời, vì ở đó một nhãn dạy được nhiều nhất. Thêm nữa những gì đã chạy tốt thì hầu như chẳng thay đổi gì.',
    },
    { type: 'heading', text: 'Sau khi huấn luyện' },
    {
      type: 'p',
      text: 'Adapter là tích của hai ma trận mỏng, nhân với hệ số `lora_alpha / r`. Tích đó có đúng hình dạng của ma trận lớn, nên có hai cách dùng. Bạn có thể **gộp (merge)** nó vào, và được một mô hình bình thường cho một nhiệm vụ. Hoặc bạn **nạp nó bên cạnh** mô hình gốc, và khi đó nhiều adapter dùng chung một bản trọng số.',
    },
    {
      type: 'code',
      title: 'Cả hai cách (Hugging Face PEFT)',
      code: `base = AutoModelForCausalLM.from_pretrained(BASE, dtype=torch.bfloat16)

model = PeftModel.from_pretrained(base, "adapters/customer-a")
model.load_adapter("adapters/customer-b", adapter_name="b")
model.set_adapter("b")                # switch, the base stays as it is

merged = PeftModel.from_pretrained(base_16bit, "adapters/customer-a")
merged = merged.merge_and_unload()    # an ordinary model again`,
    },
    {
      type: 'p',
      text: 'Hãy gộp vào trọng số 16 bit, kể cả sau QLoRA. Phần hiệu chỉnh rất nhỏ, và trong những trọng số đã làm tròn xuống 4 bit thì một phần của nó sẽ mất. Kiểm thử lại mô hình đã gộp trước khi đưa ra dùng, và kiểm thử thêm lần nữa nếu sau đó bạn quantize nó.',
    },
    { type: 'heading', text: 'Giấy tờ của một bộ dữ liệu' },
    {
      type: 'list',
      items: [
        '**Nguồn của từng ví dụ**: hệ thống nào, khách hàng nào, do người viết hay do mô hình nào viết. Chỉ có vậy sau này bạn mới gỡ được một nguồn xấu, hoặc một khách hàng phản đối.',
        '**Phiên bản của bản hướng dẫn và của các bộ lọc.** Hướng dẫn tốt hơn làm cho nhãn cũ thành sai.',
        '**Quyền sử dụng**: hợp đồng, giấy phép, sự đồng ý, và có hiệu lực tới khi nào.',
        '**Những lỗ hổng đã biết**: ngôn ngữ, sản phẩm và trường hợp không xuất hiện. Người dùng mô hình tiếp theo không nên phải tự tìm ra.',
        '**Dấu vân tay của tập test**, để ai cũng chứng minh được rằng huấn luyện chưa từng thấy nó.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Các lab ở đây đơn giản hoá điều gì',
      text: 'Hai bàn thí nghiệm của phần này huấn luyện một mô hình thật ngay trong trình duyệt, nhưng rất nhỏ: một ma trận duy nhất đếm các cụm từ. Việc cần rank đủ cao, chuyện quên, đường tắt và nhãn sai hiện ra ở đó giống như ở các mô hình lớn. Còn các con số phần trăm chỉ thuộc về những ticket bịa ra này.',
    },
  ],
  check: [
    {
      question: 'Hai người gán nhãn 200 giao dịch là bình thường hoặc gian lận. Họ trùng nhau 85%. Cả hai đều chọn “bình thường” cho khoảng 90% giao dịch. Rút ra điều gì?',
      options: [
        'Nhãn tốt, vì 85% cao hơn hẳn mức 50% của việc tung đồng xu',
        'Riêng ngẫu nhiên đã cho khoảng 82%, nên bản hướng dẫn cần sửa thêm',
        'Cần người thứ ba quyết định 15% còn lại, thế là ổn',
        'Gian lận quá hiếm để học được, nên cần bỏ nó ra',
      ],
      answer: 1,
      explanation: 'Hai người mà mười lần thì chín lần nói “bình thường” sẽ tình cờ trùng nhau 0,9² + 0,1² = 82% số trường hợp. Kappa chỉ khoảng 0,17. Ý kiến thứ ba giải quyết được từng trường hợp, còn quy tắc thì vẫn không rõ.',
    },
    {
      question: 'Một bộ phân loại đạt 97% trong validation và 61% trong thực tế. Dấu hiệu mạnh nhất của nó cho “hoá đơn” là đoạn chữ `[CAT 4]`. Chuyện gì đã xảy ra?',
      options: [
        'Mô hình quá nhỏ và đã học thuộc từng ví dụ',
        'Learning rate quá cao đối với danh mục hoá đơn',
        'Hoá đơn trong thực tế khó hơn hoá đơn ngày trước',
        'Hệ thống cũ đã viết danh mục vào nội dung, còn ticket thật thì không có',
      ],
      answer: 3,
      explanation: 'Cái mã để lộ đáp án trong cả huấn luyện lẫn validation, nên hai điểm số đều trông rất đẹp. Ở nơi không có nó, mô hình chưa từng phải học nội dung. Xoá mã khỏi phần chữ là sửa được dữ liệu mà không mất ticket nào.',
    },
    {
      question: 'Vì sao mô hình trò học được nhiều hơn từ xác suất của mô hình thầy so với chỉ từ câu trả lời đứng đầu?',
      options: [
        'Chúng còn cho biết câu trả lời nào gần đúng và câu nào không thể nào đúng',
        'Chúng luôn chính xác, còn một câu trả lời đơn lẻ thì có thể sai',
        'Chúng cần ít bộ nhớ hơn một nhãn trong lúc huấn luyện',
        'Chúng khiến learning rate trở nên không cần thiết',
      ],
      answer: 0,
      explanation: 'Phân phối xác suất mang theo quan hệ giữa các danh mục trong từng ví dụ. Nó đúng hay sai ngang với chính mô hình thầy, và nó tốn nhiều bộ nhớ hơn một nhãn chứ không ít hơn.',
    },
    {
      question: 'Bạn có 12 ticket thật về một lỗi hiếm nhưng nguy hiểm, và 3.000 ticket về mọi chuyện khác. Bước nào giúp nhiều nhất?',
      options: [
        'Nhân bản 12 ticket đó cho tới khi có 1.000 cái',
        'Bỏ chúng ra để bộ dữ liệu giữ được cân bằng',
        'Thu thập hoặc viết thêm những ticket khác nhau về lỗi đó, và cho người kiểm tra',
        'Hạ temperature khi mô hình trả lời',
      ],
      answer: 2,
      explanation: 'Bản sao làm tăng trọng lượng của mười hai câu, và mô hình vẫn chỉ biết đúng mười hai câu đó. Thứ còn thiếu là sự đa dạng: chữ khác, sản phẩm khác, người viết khác. Ví dụ viết thêm cũng được, miễn có người kiểm tra và tập test vẫn là dữ liệu thật.',
    },
    {
      question: 'Một mô hình gốc phục vụ 20 khách hàng, mỗi khách một adapter 80 MB. Mô hình gốc được thay bằng phiên bản mới cùng kích thước. Mọi adapter nạp vào không báo lỗi. Điều gì sẽ xảy ra?',
      options: [
        'Mọi thứ chạy tốt hơn, vì mô hình gốc mới mạnh hơn',
        'Câu trả lời kém đi mà không có thông báo lỗi nào, vì mỗi adapter hiệu chỉnh các con số của mô hình gốc cũ',
        'Server từ chối khởi động ngay khi yêu cầu đầu tiên tới',
        'Không có gì thay đổi, vì adapter độc lập với mô hình gốc',
      ],
      answer: 1,
      explanation: 'Hình dạng khớp nên không có gì hỏng. Nhưng adapter là phần chênh lệch so với những trọng số cụ thể. Hãy lưu phiên bản chính xác của mô hình gốc cùng với mỗi adapter, so sánh khi nạp, và huấn luyện lại adapter cho phiên bản mới.',
    },
  ],
};
