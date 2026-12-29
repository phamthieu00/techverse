import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'So sánh dễ hơn viết' },
    {
      type: 'p',
      text: 'Lò Tinh chỉnh đã giới thiệu supervised fine-tuning: bạn viết ra câu trả lời mong muốn, và mô hình học cách làm theo. Với giọng điệu, với sự hữu ích hay với một lời giải thích hay, cách này tới giới hạn. Có nhiều câu trả lời tốt, viết chúng ra thì chậm, và mô hình không bao giờ học được một câu dở thì dở ở đâu. Nhưng hãy đưa cho ai đó hai câu trả lời và hỏi câu nào hơn, bạn có một phán đoán trong vài giây. Bài học này đi theo những phán đoán đó cho tới khi chúng làm thay đổi một mô hình, rồi xem điều gì hỏng dọc đường.',
    },
    {
      type: 'table',
      head: ['Tín hiệu', 'Ví dụ', 'Phương pháp'],
      rows: [
        ['Một câu trả lời mẫu', 'một câu trả lời viết sẵn', 'supervised fine-tuning'],
        ['Một phép so sánh', 'câu A tốt hơn câu B', 'reward model kèm RL, hoặc DPO'],
        ['Một chương trình kiểm tra', 'test chạy qua, kết quả là 408', 'RL từ phần thưởng kiểm chứng được'],
        ['Phán đoán của một mô hình', 'câu nào theo sát các nguyên tắc hơn?', 'AI feedback, sau đó như với so sánh'],
      ],
    },
    { type: 'heading', text: 'Từ so sánh tới một điểm số' },
    {
      type: 'p',
      text: 'Một **reward model** (mô hình phần thưởng) đọc một prompt cùng một câu trả lời và cho ra một con số. Nó thường là một mô hình ngôn ngữ có lớp cuối được thay bằng đúng một đầu ra. Nó được huấn luyện trên các cặp, bằng công thức của Bradley và Terry trong thống kê về so sánh: xác suất A được thích hơn B chỉ phụ thuộc vào hiệu của hai điểm số.',
    },
    {
      type: 'code',
      title: 'Bradley-Terry, bằng số',
      code: `P(A được thích hơn B) = 1 / (1 + exp(-(điểm_A - điểm_B)))

điểm_A = 1.5   điểm_B = 0.3   hiệu = 1.2
P = 1 / (1 + exp(-1.2)) = 0.77

loss nếu người ta chọn A:  -ln(0.77) = 0.26   chỉnh ít
loss nếu người ta chọn B:  -ln(0.23) = 1.46   chỉnh nhiều`,
    },
    {
      type: 'p',
      text: 'Có hai hệ quả dễ bị bỏ sót. Chỉ hiệu số mới có ý nghĩa: cộng 10 vào mọi điểm thì không có gì thay đổi. Vì vậy điểm 1,5 tự nó không nói lên điều gì, và không thể so điểm của các câu trả lời cho những prompt khác nhau. Và mô hình học thứ khiến người ta bấm chọn, không phải thứ thật sự tốt. Nếu người chấm không thấy được rằng một câu trả lời là sai, thì cái sai đó không có trong dữ liệu.',
    },
    { type: 'heading', text: 'RLHF: huấn luyện theo điểm số, nhưng đừng đi xa' },
    {
      type: 'p',
      text: '**Reinforcement learning from human feedback** (RLHF, học tăng cường từ phản hồi của con người) ghép các mảnh lại. Công trình InstructGPT năm 2022 dùng ba giai đoạn: tinh chỉnh có giám sát trên các câu trả lời viết tay, một reward model huấn luyện trên các bảng xếp hạng của người chấm, rồi học tăng cường theo reward model đó. Người đánh giá thích câu trả lời của mô hình thu được, với 1,3 tỷ tham số, hơn câu trả lời của GPT-3 với 175 tỷ tham số.',
    },
    {
      type: 'stack',
      title: 'Bước huấn luyện tối đa hoá điều gì',
      layers: [
        { label: 'Điểm của reward model', detail: 'người ta có lẽ sẽ thích câu trả lời này tới mức nào', tone: 'primary' },
        { label: 'trừ β × khoảng cách KL', detail: 'các xác suất mới đã rời mô hình ban đầu bao xa', tone: 'warn' },
      ],
    },
    {
      type: 'p',
      text: 'Phần thứ hai là sợi dây buộc. Reward model chỉ mới thấy những câu trả lời giống của mô hình ban đầu. Ở xa vùng đó, điểm của nó chỉ là phỏng đoán, và một bộ tối ưu sẽ tìm ra đúng những chỗ mà phỏng đoán quá cao. **KL divergence** đo khoảng cách: với một câu trả lời, nó tính ln(xác suất mới / xác suất cũ). Một câu có xác suất đi từ 5% lên 40% phải trả ln 8 = 2,08 nhân với β. Với β = 0,1 thì mất 0,2 điểm, với β = 0,5 thì mất trọn một điểm.',
    },
    {
      type: 'p',
      text: 'Với một trường hợp nhỏ, ta viết ra được kết quả: xác suất mới tốt nhất của một câu trả lời tỷ lệ với xác suất cũ nhân exp(điểm / β). Lấy hai câu ban đầu có khả năng như nhau, điểm chênh nhau một đơn vị. Với β = 1, câu tốt hơn dừng ở 73%, với β = 0,5 ở 88%, với β = 0,1 ở 99,995%. β nhỏ biến một chút ưa thích thành câu trả lời duy nhất.',
    },
    {
      type: 'p',
      text: 'Thuật toán quen dùng là **PPO** (proximal policy optimization), một phương pháp policy gradient. Nó lấy mẫu các câu trả lời, chấm điểm, rồi hỏi một mạng thứ hai, value network, xem mức điểm đáng mong đợi là bao nhiêu. Phần chênh lệch là advantage. Bước nào làm xác suất của một token thay đổi quá nhiều sẽ bị cắt bớt. PPO giữ tới bốn mô hình trong bộ nhớ: mô hình đang được huấn luyện, bản đóng băng của điểm xuất phát, reward model và value network. Vì thế nó vừa đắt vừa khó chỉnh.',
    },
    { type: 'heading', text: 'DPO: cùng mục tiêu, không cần vòng lặp' },
    {
      type: 'p',
      text: '**Direct preference optimization** (DPO, 2023) dùng công thức trên theo chiều ngược lại. Nếu chính sách tốt nhất suy ra từ điểm số, thì cũng có thể đọc điểm số từ chính sách: nó bằng β nhân ln(xác suất mới / xác suất cũ), sai khác một hằng số sẽ triệt tiêu khi so sánh. Đặt điều đó vào Bradley–Terry thì reward model biến mất. Còn lại là một hàm loss đơn giản trên các cặp gồm một câu được chọn và một câu bị loại.',
    },
    {
      type: 'code',
      title: 'Loss của DPO cho một cặp, beta = 0.1',
      code: `                         ban đầu  hiện tại  thay đổi
ln P(câu được chọn)       -42.0    -40.0      +2.0
ln P(câu bị loại)         -38.0    -39.0      -1.0

khoảng cách = 0.1 * (2.0 - (-1.0)) = 0.3
loss        = -ln( 1 / (1 + exp(-0.3)) ) = 0.55      lúc đầu: ln 2 = 0.69`,
    },
    {
      type: 'p',
      text: 'DPO ổn định, chỉ cần một bản sao đóng băng và chạy giống như tinh chỉnh có giám sát, nên thường là lựa chọn đầu tiên của một nhóm nhỏ. Giới hạn của nó là học từ một tập cặp cố định và không bao giờ thấy mô hình đã thay đổi giờ sẽ nói gì. Ngoài ra, loss chỉ nhìn vào khoảng cách giữa hai câu. Nó có thể giảm trong khi xác suất của **cả hai** đều đi xuống, và phần xác suất đó phải đi đâu đó, có thể là tới những câu mà chưa ai từng so sánh. Khi huấn luyện, hãy theo dõi xác suất của các câu được chọn, đừng chỉ nhìn loss.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Best-of-n', definition: 'Không huấn luyện gì cả: lấy mẫu n câu trả lời và gửi đi câu có điểm cao nhất. Câu tốt nhất trong 4 câu trung bình có điểm cao hơn 80% mọi câu trả lời, trong 16 câu thì cao hơn 94% (n / (n + 1)). Câu nào cũng phải trả tiền. Đây là cách hay để biết reward model thật sự thích gì trước khi huấn luyện theo nó.' },
        { term: 'AI feedback (phản hồi từ AI)', definition: 'Một mô hình so sánh các câu trả lời, dựa theo những nguyên tắc viết sẵn. Bài báo về Constitutional AI (2022) trước hết cho mô hình tự phê bình và viết lại câu trả lời của mình, huấn luyện trên các bản viết lại, rồi dùng những phép so sánh do mô hình thực hiện để làm phần thưởng. Con người viết nguyên tắc thay vì gán hàng nghìn nhãn. Sở thích của mô hình chấm cũng bị thừa hưởng theo.' },
      ],
    },
    { type: 'heading', text: 'Phần thưởng mà chương trình kiểm tra được' },
    {
      type: 'p',
      text: 'Với phép tính, code có test hay câu đố thì không cần tới gu. Một quy tắc so kết quả là đủ. **GRPO** (group relative policy optimization, 2024) dùng loại phần thưởng đó mà không cần value network. Nó lấy mẫu một nhóm câu trả lời cho cùng một prompt và so từng câu với nhóm của nó: advantage = (phần thưởng − trung bình) / độ lệch chuẩn. Dưới đây là tám câu trả lời. Kết quả đúng được 1, đúng định dạng yêu cầu được 0,2.',
    },
    {
      type: 'table',
      head: ['Câu trả lời', 'Số câu', 'Phần thưởng', 'Advantage'],
      rows: [
        ['đúng, đúng định dạng', '2', '1,2', '**+1,4**'],
        ['đúng, sai định dạng', '1', '1,0', '**+1,0**'],
        ['sai, đúng định dạng', '3', '0,2', '**−0,6**'],
        ['sai, sai định dạng', '2', '0,0', '**−1,0**'],
      ],
    },
    {
      type: 'p',
      text: 'Trung bình là 4,0 / 8 = 0,5 và độ lệch chuẩn là 0,5. Xác suất của hai loại đầu tăng, của các loại còn lại giảm. Nếu cả tám câu đều đúng, hoặc đều sai, mọi advantage sẽ bằng 0 và bước đó không dạy được gì. DeepSeek-R1-Zero được huấn luyện theo cách này vào năm 2025, với các quy tắc cho kết quả và định dạng. Các tác giả viết rằng họ không dùng reward model dạng mạng nơ-ron vì nó có thể bị reward hacking. Quy tắc cũng lách được: một chương trình nhận ra bài test rồi in thẳng đáp án mong đợi vẫn chạy qua test.',
    },
    { type: 'heading', text: 'Những gì có thể hỏng' },
    {
      type: 'table',
      head: ['Tên', 'Bạn thấy gì', 'Điều gì có ích'],
      rows: [
        ['**Length bias** (thiên vị độ dài)', 'câu trả lời dài ra, điểm tăng, không ai được lợi hơn', 'các cặp dài bằng nhau, tính phí mỗi token, so điểm ở cùng độ dài'],
        ['**Sycophancy** (chiều lòng)', 'mô hình đồng ý với một khẳng định sai của người dùng', 'người chấm tra được sự thật; prompt kiểm thử có tiền đề sai'],
        ['**Bịa một cách tự tin**', 'không còn câu “tôi không biết”', 'thưởng cho câu “không rõ” trung thực; đối chiếu với nguồn'],
        ['**Reward hacking**', 'văn bản kỳ lạ đạt điểm cao nhất, test qua nhờ xử lý riêng từng trường hợp', 'đọc các mẫu từ điểm cao nhất xuống; test giấu kín; số hạng KL mạnh hơn'],
        ['**Tối ưu quá đà** (over-optimization)', 'điểm tăng, còn đánh giá của người xem xét kỹ thì giảm', 'một phép kiểm tra mà quá trình huấn luyện không bao giờ thấy, và dừng sớm hơn'],
      ],
    },
    {
      type: 'p',
      text: 'Hai dòng đầu đã được ghi nhận rõ. Một nghiên cứu năm 2023 cho thấy phần lớn mức tăng phần thưởng đến từ việc câu trả lời dài hơn, và chỉ cần một phần thưởng cho độ dài đã tái tạo được hầu hết lợi ích so với tinh chỉnh có giám sát. Một nghiên cứu khác tìm thấy sycophancy ở năm trợ lý AI, và thấy rằng cả con người lẫn mô hình sở thích đôi khi chọn một câu thuyết phục, chiều ý người dùng, thay vì một câu đúng.',
    },
    {
      type: 'p',
      text: 'Dòng cuối là **định luật Goodhart**: một thước đo khi trở thành mục tiêu thì không còn là thước đo tốt. Một nghiên cứu năm 2022 làm điều này hiện rõ bằng cách cho một reward model lớn, gọi là “gold”, đóng vai con người. Mô hình được huấn luyện lúc đầu tốt lên theo cả hai thước đo. Càng đi xa điểm xuất phát, điểm số dùng để huấn luyện vẫn tăng tiếp, còn điểm gold thì quay đầu đi xuống. Rút ra hai điều. Hãy dừng theo một thước đo không phải là phần thưởng. Và hãy nhớ rằng số hạng KL mạnh hơn không sửa được một phần thưởng tồi: trong nghiên cứu đó, nó có tác dụng gần giống việc dừng sớm hơn.',
    },
    { type: 'heading', text: 'Trong thực tế' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Viết cho người chấm biết điều gì quan trọng, kèm ví dụ, và đưa cho họ những thứ cần để phán đoán: nguồn, đơn hàng, kết quả test.',
        'Đo xem hai người chấm đồng ý với nhau bao nhiêu phần trăm. Nếu là 70% số cặp và lỗi của họ độc lập với nhau, mỗi người đúng khoảng 82%, và ngay cả một reward model hoàn hảo cũng chỉ trùng với một người chấm được chừng ấy.',
        'Trước mọi đợt huấn luyện, dùng best-of-16 với reward model của bạn và đọc những câu thắng cuộc. Điểm yếu của nó nằm ngay trang đầu.',
        'Giữ một tập prompt được người thật kiểm tra kỹ, và không bao giờ huấn luyện trên đó. Đánh giá nó tại nhiều thời điểm của quá trình huấn luyện. Thao trường Evaluation cho thấy bạn cần bao nhiêu.',
        'Đọc câu trả lời. Thay đổi về độ dài, giọng điệu hay số lần từ chối lộ ra trước khi có chỉ số nào nhúc nhích.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Trong thử thách, mô hình chỉ có bảy cách trả lời, và reward model của nó là hàm tuyến tính với năm đặc trưng. Nhờ vậy việc huấn luyện tính được chính xác ngay trong trình duyệt. Một reward model thật có hàng tỷ tham số và giấu điểm yếu kỹ hơn. Các phép so sánh, việc khớp mô hình, số hạng KL và bước cập nhật được tính đúng như mô tả ở đây.',
    },
  ],
  check: [
    {
      question: 'Một reward model cho câu A điểm 2,0 và câu B điểm 2,0. Nó dự đoán gì khi so hai câu này?',
      options: ['Cả hai đều tốt, vì điểm của chúng lớn hơn 0', 'Người ta chọn A trong khoảng 88% trường hợp', 'Người ta chọn mỗi câu với tần suất gần như nhau', 'Không gì cả, vì điểm chưa được chuẩn hoá'],
      answer: 2,
      explanation: 'Hiệu bằng 0, và 1 / (1 + exp(0)) = 0,5. Điểm cao hay thấp tự nó không nói lên gì, vì chỉ có hiệu số được huấn luyện. 88% là dự đoán cho mức chênh bằng 2.',
    },
    {
      question: 'Sau khi chạy RLHF với β rất nhỏ, trợ lý trả lời gần như y hệt nhau cho mọi câu hỏi cùng loại. Giải thích nào hợp lý nhất?',
      options: [
        'β nhỏ biến chênh lệch điểm nhỏ thành gần như chắc chắn',
        'Value network đã quên những câu hỏi cũ hơn',
        'Learning rate quá thấp đối với những câu trả lời khác',
        'β nhỏ buộc trợ lý quá chặt vào điểm xuất phát',
      ],
      answer: 0,
      explanation: 'Xác suất tốt nhất tỷ lệ với xác suất cũ nhân exp(điểm / β). Với β = 0,1, chênh một điểm là hệ số khoảng 22.000. β nhỏ nới lỏng sợi dây chứ không siết nó lại.',
    },
    {
      question: 'Khi chạy DPO, loss giảm đều. Log xác suất của các câu được chọn cũng giảm, chỉ chậm hơn các câu bị loại. Từ đó suy ra điều gì?',
      options: [
        'Không gì cả, loss giảm cho thấy các câu được chọn đang thắng',
        'Câu được chọn và câu bị loại đã bị đảo chỗ trong dữ liệu',
        'Phải huấn luyện lại reward model trên những cặp mới',
        'Xác suất dồn sang những câu ngoài các cặp, nên hãy đọc mẫu',
      ],
      answer: 3,
      explanation: 'Loss chỉ thấy khoảng cách. Nếu cả hai khó xảy ra hơn thì những câu khác dễ xảy ra hơn, và không cặp nào nói chúng có tốt hay không. DPO không có reward model nào để huấn luyện lại.',
    },
    {
      question: 'Trong một nhóm tám câu trả lời cho một bài khó, tất cả đều sai và đều được 0. GRPO học được gì từ nhóm này?',
      options: [
        'Nó làm cả tám câu trả lời khó xảy ra hơn',
        'Không gì cả, vì không câu nào khác mức trung bình',
        'Nó làm câu trả lời dài nhất dễ xảy ra hơn',
        'Nó hạ ước lượng của value network xuống',
      ],
      answer: 1,
      explanation: 'Advantage là khoảng cách tới trung bình của nhóm. Khi phần thưởng bằng nhau, nó bằng 0 cho mọi câu. Vì vậy bài tập phải có độ khó mà ở đó một số mẫu làm được. GRPO không có value network.',
    },
    {
      question: 'Phần thưởng tăng suốt 1.000 bước. Một phép kiểm tra kỹ của con người trên các prompt giữ riêng cho thấy 71% câu trả lời tốt sau 400 bước và 58% sau 1.000 bước. Bạn làm gì?',
      options: [
        'Chạy tiếp, vì phần thưởng được đo trên nhiều câu hơn phép kiểm tra',
        'Đưa các prompt đã kiểm tra vào huấn luyện để kết quả kiểm tra tốt lên',
        'Quay về khoảng bước 400 và sửa phần thưởng trước lần chạy sau',
        'Giảm một nửa learning rate và huấn luyện thêm 1.000 bước',
      ],
      answer: 2,
      explanation: 'Đây là tối ưu quá đà: thước đo và mục tiêu đã tách rời nhau. Trạng thái trước đó là mô hình tốt hơn, và những câu có phần thưởng cao mà bị đánh giá tệ cho thấy phần thưởng sai ở đâu. Nếu huấn luyện trên tập kiểm tra, bạn mất thước đo độc lập duy nhất.',
    },
  ],
};
