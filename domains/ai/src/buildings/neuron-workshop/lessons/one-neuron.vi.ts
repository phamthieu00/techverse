import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một nơ-ron tính gì' },
    {
      type: 'p',
      text: 'Nơ-ron trong phần mềm là một công thức nhỏ. Nó nhân mỗi đầu vào với một **trọng số** (weight), cộng các tích lại cùng một con số nữa gọi là **bias**, rồi cho tổng đi qua một **hàm kích hoạt** (activation function). Trọng số cho biết mỗi đầu vào quan trọng đến đâu và theo chiều nào, còn bias dịch chuyển điểm mà nơ-ron bắt đầu phản ứng. Mọi điều một mạng biết đều nằm trong những con số này.',
    },
    {
      type: 'code',
      title: 'Một nơ-ron có hai đầu vào, tính bằng tay',
      code: `đầu vào    x = [1, 2]
trọng số   w = [0.5, -0.25]      bias b = 0.1

tổng       z = 0.5·1 + (-0.25)·2 + 0.1 = 0.1
đầu ra     p = sigmoid(0.1) = 1 / (1 + e^-0.1) = 0.525`,
    },
    {
      type: 'p',
      text: 'Với sigmoid ở cuối, nơ-ron trả lời câu hỏi có hay không bằng một xác suất, ở đây là 52,5%. Đây chính là **logistic regression**. Ranh giới giữa có và không là đường `z = 0`, và một nơ-ron không bao giờ vẽ được gì khác ngoài đường thẳng, mặt phẳng, hoặc thứ tương tự ở nhiều chiều hơn.',
    },
    { type: 'heading', text: 'Vì sao hàm kích hoạt phải cong' },
    {
      type: 'p',
      text: 'Đặt hai lớp nối tiếp nhau mà không có hàm kích hoạt thì lớp thứ hai chỉ nhân vào kết quả của lớp thứ nhất: `W₂(W₁x) = (W₂W₁)x`. Kết quả lại là một lớp duy nhất. Chỉ khi giữa các lớp có một hàm bị bẻ cong thì chiều sâu mới có giá trị.',
    },
    {
      type: 'table',
      head: ['Hàm kích hoạt', 'Công thức', 'Độ dốc lớn nhất', 'Dùng ở đâu'],
      rows: [
        ['Sigmoid', '1 / (1 + e⁻ᶻ)', '0,25 tại z = 0', 'Đầu ra cho câu hỏi có hay không; ngày nay hiếm khi nằm bên trong mạng'],
        ['Tanh', '(eᶻ − e⁻ᶻ) / (eᶻ + e⁻ᶻ)', '1 tại z = 0', 'Mạng nhỏ, mạng hồi quy (RNN)'],
        ['ReLU', 'max(0, z)', '1 với mọi z > 0', 'Lựa chọn đầu tiên thường thấy cho lớp ẩn'],
        ['GELU, SiLU', 'họ hàng trơn của ReLU', 'khoảng 1', 'Transformer'],
      ],
    },
    {
      type: 'p',
      text: 'Các nơ-ron đứng cạnh nhau tạo thành một **lớp** (layer), các lớp nối tiếp nhau tạo thành mạng. Mỗi nơ-ron ẩn vẽ một đường thẳng, và nơ-ron đầu ra kết hợp chúng lại. Đó là cách một mạng quây kín một hình tròn: ba đường tạo thành tam giác, thêm vài đường nữa thì gần như tròn. Bạn sẽ thấy điều này xảy ra trong lab chạy trực tiếp của toà nhà.',
    },
    {
      type: 'code',
      title: 'Đếm trọng số của một mạng nhỏ cho ảnh 28 × 28 điểm ảnh',
      code: `784 đầu vào → 128 nơ-ron ẩn → 10 đầu ra

lớp thứ nhất   784 · 128 trọng số + 128 bias = 100.480
lớp thứ hai    128 ·  10 trọng số +  10 bias =   1.290
                                              --------
                                               101.770 tham số`,
    },
    { type: 'heading', text: 'Loss biến “sai” thành một con số' },
    {
      type: 'p',
      text: 'Muốn tiến bộ, mạng phải biết mình sai đến mức nào. Với bài toán phân lớp, thước đo thông dụng là **cross-entropy**: trừ logarit của xác suất mà mạng dành cho lớp đúng. Sai mà tự tin thì bị phạt nặng hơn nhiều so với sai mà lưỡng lự.',
    },
    {
      type: 'table',
      head: ['Xác suất dành cho lớp đúng', '0,99', '0,90', '0,50', '0,10', '0,01'],
      rows: [['Loss', '0,010', '0,105', '0,693', '2,303', '4,605']],
    },
    {
      type: 'p',
      text: 'Con số 0,693 rất đáng nhớ. Đó là loss của việc tung đồng xu giữa hai lớp, nên một mạng chưa huấn luyện phải bắt đầu quanh mức này. Với mười lớp, đoán mò như vậy tốn `ln 10 = 2,303`.',
    },
    { type: 'heading', text: 'Gradient cho biết hướng nào là xuống dốc' },
    {
      type: 'p',
      text: 'Huấn luyện là thay đổi mỗi trọng số một chút sao cho loss giảm. **Gradient** của một trọng số cho biết loss tăng nhanh cỡ nào khi trọng số ấy tăng. Vì vậy trọng số đi ngược chiều gradient, một đoạn do **learning rate** quyết định. Với sigmoid đi cùng cross-entropy, độ dốc theo `z` đơn giản đến bất ngờ: dự đoán trừ sự thật, `p − y`. Mọi thứ phía trước nó suy ra từ quy tắc chuỗi.',
    },
    {
      type: 'code',
      title: 'Một bước cho nơ-ron ở trên, lớp đúng y = 1, learning rate 0.5',
      code: `loss           -ln(0.525)            =  0.644
độ dốc tại z   p - y = 0.525 - 1     = -0.475
gradient       w1: -0.475 · 1        = -0.475
               w2: -0.475 · 2        = -0.950
               b :                     -0.475

giá trị mới    w1 =  0.5  + 0.5·0.475 = 0.738
               w2 = -0.25 + 0.5·0.950 = 0.225
               b  =  0.1  + 0.5·0.475 = 0.338

kiểm tra       z = 1.525,  p = 0.821,  loss = 0.197`,
    },
    {
      type: 'p',
      text: 'Trọng số của đầu vào thứ hai đi xa gấp đôi, vì đầu vào đó lớn gấp đôi. Đây cũng là lý do những đầu vào có đơn vị chênh nhau quá xa sẽ gây rắc rối: một cột tính bằng hàng nghìn sẽ sinh ra gradient cỡ hàng nghìn.',
    },
    { type: 'heading', text: 'Lan truyền ngược: mọi gradient trong một lượt' },
    {
      type: 'p',
      text: 'Ta có thể đo từng gradient bằng cách nhích một trọng số rồi chạy lại mạng. Với 101.770 tham số, riêng một bước đã cần thêm 101.770 lượt chạy. **Lan truyền ngược** (backpropagation) lấy được tất cả chỉ trong một lượt đi từ cuối về đầu. Mỗi lớp nhận sai số từ lớp phía sau, nhân với trọng số của mình và độ dốc của hàm kích hoạt, rồi chuyển tiếp. Cả xuôi lẫn ngược cộng lại chỉ tốn vài lần một lượt chạy xuôi, dù mạng có bao nhiêu trọng số.',
    },
    {
      type: 'list',
      items: [
        'Lượt xuôi phải giữ lại đầu ra của mọi lớp, vì lượt ngược cần tới chúng. Vì thế huấn luyện tốn bộ nhớ hơn hẳn việc chạy một mô hình đã xong.',
        'Các độ dốc trên đường đi được nhân với nhau. Nhiều độ dốc dưới 1 khiến tín hiệu tắt dần, nhiều trọng số lớn khiến nó bùng nổ.',
        'Cách nhích từng trọng số vẫn hữu ích để kiểm tra. Nếu lượt ngược do bạn tự viết cho kết quả khác với cách này trên một mạng tí hon, thì lượt ngược đang sai.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Framework làm giúp bạn điều gì',
      text: 'Những thư viện như PyTorch ghi lại mọi phép tính của lượt xuôi rồi suy ra lượt ngược từ bản ghi đó. Bạn chỉ viết lượt xuôi và loss. Nhưng để hiểu vì sao một loss không nhúc nhích thì bạn vẫn cần bài học này.',
    },
  ],
  check: [
    {
      question: 'Một mạng có hai lớp ẩn, và ai đó đã bỏ hết hàm kích hoạt ở giữa. Nó còn học được gì?',
      options: [
        'Vẫn như trước, chỉ chậm hơn',
        'Chỉ những gì một lớp duy nhất học được, vì các ma trận nhân lại thành một',
        'Không học được gì, vì mọi gradient đều bằng không',
        'Đường biên cong, miễn là các lớp đủ rộng',
      ],
      answer: 1,
      explanation: 'Các bước tuyến tính nối tiếp nhau vẫn là một bước tuyến tính. Gradient vẫn ổn và việc huấn luyện vẫn chạy, nhưng đường biên mãi là đường thẳng dù các lớp rộng đến đâu.',
    },
    {
      question: 'Một bộ phân loại hai lớp bắt đầu huấn luyện với loss 4,6 trên dữ liệu cân bằng. Điều đó cho bạn biết gì?',
      options: [
        'Nó sai mà lại tự tin ngay từ đầu, nên trọng số khởi đầu hoặc độ lớn của đầu vào có vấn đề',
        'Đây là điểm xuất phát bình thường với hai lớp',
        'Learning rate quá nhỏ',
        'Mạng đã dành cho lớp đúng xác suất 99%',
      ],
      answer: 0,
      explanation: 'Một khởi đầu không thiên lệch nằm quanh 0,693. Loss 4,6 nghĩa là lớp đúng thường chỉ được khoảng 1%, tức đầu ra đã cực đoan khi chưa học được gì.',
    },
    {
      question: 'Ở một nơ-ron dùng sigmoid và cross-entropy, p = 0,8 còn lớp đúng là 0. Đầu vào x₁ bằng 3. Gradient của w₁ là bao nhiêu?',
      options: ['−0,6', '0,8', '0,48', '2,4'],
      answer: 3,
      explanation: 'Độ dốc tại z là p − y = 0,8, và gradient của trọng số bằng độ dốc ấy nhân với đầu vào: 0,8 · 3 = 2,4. Trọng số sẽ bị giảm, và như vậy là đúng, vì câu trả lời đang quá cao.',
    },
    {
      question: 'Vì sao huấn luyện cần nhiều bộ nhớ hơn hẳn so với chạy mạng đã xong?',
      options: [
        'Trọng số được lưu một bản cho mỗi ví dụ huấn luyện',
        'Phải lưu loss cho từng trọng số',
        'Đầu ra của mọi lớp được giữ lại tới khi lượt ngược dùng xong, và optimizer cũng giữ những con số riêng của nó',
        'Gradient được tính lần lượt từng trọng số một',
      ],
      answer: 2,
      explanation: 'Lượt ngược nhân sai số với thứ mà mỗi lớp đã nhận, nên những giá trị này phải nằm chờ trong bộ nhớ cho cả batch. Gradient và trạng thái của optimizer cộng thêm vài bản sao của trọng số nữa.',
    },
    {
      question: 'Một lớp nhận 20 đầu vào và có 5 nơ-ron, kèm bias, thì có bao nhiêu tham số?',
      options: ['100', '105', '120', '125'],
      answer: 1,
      explanation: 'Mỗi nơ-ron có 20 trọng số và một bias: 5 · 21 = 105.',
    },
  ],
};
