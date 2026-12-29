import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Vòng lặp' },
    {
      type: 'p',
      text: 'Huấn luyện lặp lại bốn động tác: lấy một **batch** ví dụ, chạy xuôi, tính gradient theo chiều ngược, và để **optimizer** thay đổi trọng số. Mỗi vòng như thế là một **bước** (step). Khi mọi ví dụ đã được dùng một lần thì xong một **epoch**. Với 50.000 ví dụ và batch 128, một epoch có 391 bước, bước cuối dùng một batch nhỏ hơn.',
    },
    {
      type: 'code',
      title: 'Vẫn vòng lặp đó trong PyTorch',
      code: `for epoch in range(epochs):
    model.train()
    for x, y in train_loader:
        loss = loss_fn(model(x), y)
        optimizer.zero_grad()      # không xoá thì gradient cứ cộng dồn
        loss.backward()
        optimizer.step()

    model.eval()                   # tắt dropout, dùng thống kê đã lưu
    with torch.no_grad():
        validate(model, val_loader)`,
    },
    {
      type: 'p',
      text: 'Batch chỉ là một mẫu, nên gradient của nó là ước lượng có nhiễu. Batch lớn cho ước lượng êm hơn và tận dụng phần cứng tốt hơn, nhưng mỗi epoch có ít bước hơn. Batch nhỏ làm đường đi rung lắc, điều này thường vô hại và đôi khi còn giúp rời khỏi những chỗ bằng phẳng.',
    },
    { type: 'heading', text: 'Learning rate quyết định trước tiên' },
    {
      type: 'p',
      text: 'Trong mọi thiết lập, đây là thứ quan trọng nhất. Ở một thung lũng có độ cong `c`, gradient descent thuần sẽ phân kỳ ngay khi learning rate vượt quá `2 / c`, và hướng dốc nhất của mạng đặt ra giới hạn ấy cho mọi hướng còn lại. Hãy thử các mức cách nhau ba tới mười lần, chọn mức lớn nhất vẫn còn ổn định, rồi lùi xuống một chút. Trong lab ba địa hình, bạn có thể tự tay cảm nhận ranh giới này.',
    },
    {
      type: 'list',
      items: [
        '**Warm-up**: bắt đầu với learning rate rất nhỏ rồi tăng dần trong vài trăm hoặc vài nghìn bước đầu, khi trọng số còn ở vùng gồ ghề.',
        '**Decay**: để learning rate giảm dần về cuối, thường theo đường cosine, cho nhiễu của batch lắng xuống và mạng ổn định lại.',
        '**Clipping**: giới hạn độ dài của toàn bộ gradient, thường là 1, để một batch bất thường không phá hỏng cả một lần chạy dài.',
      ],
    },
    {
      type: 'table',
      head: ['Optimizer', 'Ý tưởng', 'Hợp với', 'Lưu ý'],
      rows: [
        ['SGD', 'Bước ngược chiều gradient', 'Để hiểu bản chất, bài toán đơn giản', 'Bò rất chậm trong khe hẹp'],
        ['SGD kèm momentum', 'Giữ một hướng đi tích luỹ, nhờ đó các bước zíc zắc triệt tiêu nhau', 'Mạng xử lý ảnh', 'Với momentum 0,9, độ dốc không đổi được đi theo nhanh gấp mười; hãy hạ learning rate tương ứng'],
        ['Adam', 'Chia mỗi bước cho độ lớn thường thấy của gradient đó', 'Điểm khởi đầu vững vàng cho hầu hết mọi thứ', 'Lưu thêm hai con số cho mỗi trọng số'],
        ['AdamW', 'Adam với weight decay áp thẳng vào trọng số', 'Transformer, fine-tuning', 'Thường không áp decay lên bias và trọng số của các lớp chuẩn hoá'],
      ],
    },
    { type: 'heading', text: 'Trọng số xuất phát từ đâu' },
    {
      type: 'p',
      text: 'Nếu mọi trọng số khởi đầu bằng nhau thì mọi nơ-ron trong một lớp tính ra cùng kết quả, nhận cùng gradient và mãi mãi là bản sao của nhau. Vì vậy trọng số phải khởi đầu **ngẫu nhiên**. Độ lớn cũng quan trọng, vì lớp nào cũng nhân tín hiệu lên. Nếu mỗi lớp phóng to thêm một nửa thì hai mươi lớp phóng to 3.300 lần; nếu mỗi lớp làm mất một phần mười thì hai mươi lớp chỉ giữ lại 12%. Quy tắc Xavier (phương sai cỡ `1 / số đầu vào`) và He (`2 / số đầu vào`, dành cho ReLU) giữ cho tín hiệu có độ lớn ổn định.',
    },
    {
      type: 'p',
      text: 'Trên đường quay về, độ dốc của các hàm kích hoạt cũng được nhân vào. Sigmoid chuyển tiếp tối đa một phần tư, nên sau mười lớp chỉ còn nhiều nhất `0,25¹⁰`, khoảng một phần triệu. Đây là **vanishing gradient** (gradient tắt dần), lý do khiến mạng sâu khó huấn luyện suốt một thời gian dài. Bốn thói quen sau giải quyết được phần lớn vấn đề:',
    },
    {
      type: 'list',
      items: [
        'ReLU và họ hàng của nó, có độ dốc khoảng 1 ở vùng hoạt động.',
        'Trọng số khởi đầu được co giãn theo kích thước lớp.',
        '**Chuẩn hoá** bên trong mạng (batch norm, layer norm, RMS norm), đưa các con số về độ lớn chuẩn ở từng lớp.',
        '**Kết nối tắt** (residual connection), `x + f(x)`, mở cho gradient một đường về không phải đi qua phép nhân.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Đầu vào cũng phải chuẩn hoá',
      text: 'Hãy đưa mọi cột số về trung bình 0 và độ lệch chuẩn 1, chỉ dùng trung bình và độ lệch chuẩn của tập **huấn luyện**, rồi lưu hai con số ấy cùng mô hình. Quên việc này trên production là đưa cho mạng những con số nó chưa từng thấy, và sẽ không có thông báo lỗi nào nhắc bạn.',
    },
    { type: 'heading', text: 'Học quy luật hay học thuộc ví dụ' },
    {
      type: 'p',
      text: 'Một mạng đủ nhiều trọng số có thể học thuộc dữ liệu huấn luyện, gồm cả nhiễu. Đó là **overfitting**: loss huấn luyện tiếp tục giảm trong khi loss trên dữ liệu giữ riêng quay đầu đi lên. Trong lab chạy trực tiếp của toà nhà này, một mạng 105 trọng số đã học thuộc 40 điểm có nhiễu. Loss huấn luyện của nó là 0,007 còn loss test là 1,79. Với weight decay 0,01, cũng mạng ấy đạt 0,206 và 0,305.',
    },
    {
      type: 'table',
      head: ['Cách chữa', 'Tác dụng', 'Cái giá'],
      rows: [
        ['Thêm dữ liệu hoặc augmentation', 'Khiến học thuộc khó hơn là hiểu', 'Phải thu thập, hoặc tìm ra phép biến đổi không làm đổi nhãn'],
        ['Dừng sớm (early stopping)', 'Giữ lại trọng số ở bước có kết quả validation tốt nhất', 'Gần như không có; cần một tập validation'],
        ['Weight decay', 'Kéo mọi trọng số về phía số không', 'Quá tay thì mạng chẳng nói được gì'],
        ['Dropout', 'Tắt ngẫu nhiên một số nơ-ron khi huấn luyện', 'Huấn luyện chậm hơn; phải tắt khi dự đoán'],
        ['Mạng nhỏ hơn', 'Lấy đi chỗ trống để học thuộc', 'Có thể quá nhỏ cho quy luật thật'],
      ],
    },
    { type: 'heading', text: 'Các đường cong đang nói gì' },
    {
      type: 'table',
      head: ['Bạn thấy', 'Nguyên nhân dễ gặp', 'Xem gì trước tiên'],
      rows: [
        ['Loss đứng yên ở mức đoán mò', 'Không có tín hiệu: trọng số bằng nhau, hàm kích hoạt bão hoà, sai thang đo', 'Độ lớn gradient theo từng lớp, trung bình và độ lệch chuẩn của đầu vào'],
        ['Loss nhảy vọt hoặc thành NaN', 'Learning rate quá cao, hoặc có phép chia cho không', 'Learning rate, clipping, batch cuối cùng trước cú nhảy'],
        ['Loss huấn luyện giảm, loss validation tăng', 'Overfitting', 'Dừng sớm, thêm dữ liệu, weight decay'],
        ['Cả hai đều cao và đi ngang', 'Mạng quá nhỏ, hoặc nhãn chỉ là nhiễu', 'Nó có học thuộc nổi mười ví dụ không? Tự đọc hai mươi dòng dữ liệu'],
        ['Validation tốt hơn huấn luyện', 'Dropout chỉ bật khi huấn luyện, hoặc có ví dụ rò rỉ giữa hai tập', 'Cách chia tập, trước khi ăn mừng'],
      ],
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Kiểm tra loss trước bước đầu tiên: phải bằng `ln` của số lớp, nếu không thì có gì đó sai.',
        'Cho mạng học thuộc một batch nhỏ. Nếu không làm được thì có bug, và không thiết lập nào chữa nổi.',
        'Nhìn dữ liệu đúng như cách mạng nhận được, sau mọi bước chuẩn bị.',
        'Mỗi lần chỉ đổi một thứ, ghi lại seed cùng các thiết lập, và chạy lại với vài seed khi kết quả sát nhau.',
      ],
    },
  ],
  check: [
    {
      question: 'Tập huấn luyện có 10.000 ví dụ và batch size là 64. Năm epoch gồm bao nhiêu bước, nếu batch nhỏ cuối cùng cũng được dùng?',
      options: ['157', '780', '785', '50.000'],
      answer: 2,
      explanation: '10.000 / 64 = 156,25, nên một epoch có 157 bước, và năm epoch là 785.',
    },
    {
      question: 'Với SGD thuần, learning rate 0,02 học chậm nhưng đều, còn 0,03 thì phân kỳ ngay. Vì sao thay đổi nhỏ như vậy lại phá hỏng tất cả?',
      options: [
        'Hướng dốc nhất có giới hạn khoảng 2 chia cho độ cong của nó, vượt qua đó thì mỗi bước lại vọt quá đà xa hơn bước trước',
        'SGD không cho phép learning rate trên 0,02',
        'Batch trở nên quá nhỏ so với learning rate cao hơn',
        'Mạng bắt đầu overfitting ngay lập tức',
      ],
      answer: 0,
      explanation: 'Dưới giới hạn, độ quá đà nhỏ dần qua từng bước, trên giới hạn thì nó lớn dần. Ranh giới này rất gắt, và chỉ cần một hướng dốc là đủ.',
    },
    {
      question: 'Loss huấn luyện 0,02 và còn giảm, loss validation 0,9 và tăng từ bước 3.000. Phản ứng hợp lý và rẻ nhất là gì?',
      options: [
        'Tăng learning rate để thoát khỏi cực tiểu',
        'Huấn luyện lâu hơn cho tới khi loss validation giảm theo',
        'Thêm lớp, vì mạng còn quá yếu',
        'Quay về trọng số ở quanh bước 3.000, rồi tính tới việc thêm dữ liệu hoặc weight decay',
      ],
      answer: 3,
      explanation: 'Mạng đã bắt đầu học thuộc. Trọng số tốt nhất là trọng số có loss validation thấp nhất, nên việc lưu checkpoint rất đáng công. Thêm lớp chỉ cho nó thêm chỗ để học thuộc.',
    },
    {
      question: 'Vì sao mạng sâu dùng kết nối tắt?',
      options: [
        'Vì chúng giảm số trọng số',
        'Vì chúng cho gradient một đường về không bị nhân qua từng lớp',
        'Vì chúng thay thế hàm kích hoạt',
        'Vì chúng bảo đảm loss không thể tăng',
      ],
      answer: 1,
      explanation: 'Độ dốc của `x + f(x)` chứa một số 1 không phụ thuộc vào f. Nhờ đó một phần tín hiệu vẫn tới được các lớp đầu, kể cả khi f chuyển tiếp rất ít.',
    },
    {
      question: 'Một mô hình được huấn luyện trên đầu vào đã chuẩn hoá. Trên production, nên dùng những con số nào để chuẩn hoá dữ liệu của một khách hàng mới?',
      options: [
        'Trung bình và độ lệch chuẩn của tập huấn luyện, được lưu cùng mô hình',
        'Trung bình và độ lệch chuẩn của khách hàng trong ngày hôm đó',
        'Huấn luyện xong thì không cần chuẩn hoá nữa',
        'Trung bình và độ lệch chuẩn của tập test',
      ],
      answer: 0,
      explanation: 'Trọng số chỉ có nghĩa với đầu vào ở đúng thang đo mà nó được huấn luyện. Trung bình hay độ lệch chuẩn khác đều làm xê dịch mọi đầu vào mà không báo lỗi gì.',
    },
  ],
};
