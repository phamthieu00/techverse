import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Bắt đầu bằng một lời gọi' },
    {
      type: 'p',
      text: 'Trung tâm Điều khiển Agent đã cho thấy điều gì xảy ra bên trong một agent. Toà nhà này nói về bước đứng trước đó: một công việc nên có hình dạng nào. Có hai từ cần phân biệt. Trong một **workflow** (quy trình), đường đi được viết sẵn trong code của bạn, còn mô hình làm từng bước. Trong một **agent**, mô hình tự chọn đường đi trong lúc làm. Cách phân biệt này lấy từ bài “Building effective agents” (Anthropic, tháng 12 năm 2024), và lời khuyên đầu tiên của bài cũng vậy: hãy chọn giải pháp đơn giản nhất mà chạy được, và chỉ thêm bộ phận khi phép đo cho thấy cần tới nó.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Mốc so sánh đi trước',
      text: 'Hãy viết một prompt tốt, có đúng tài liệu cần thiết, rồi chạy trên hai mươi tới năm mươi ví dụ thật. Ghi lại cái gì hỏng, và hỏng bao nhiêu lần. Mỗi pattern dưới đây trả lời cho một kiểu hỏng cụ thể. Không có danh sách lỗi này, bạn không biết mình cần pattern nào, và cũng không nhận ra khi nó chẳng thay đổi được gì.',
    },
    { type: 'heading', text: 'Độ tin cậy là phép nhân' },
    {
      type: 'p',
      text: 'Mỗi bước bạn thêm vào đều có thể hỏng. Nếu các bước phụ thuộc nhau và hỏng độc lập với nhau, khả năng cả công việc đúng bằng tích các khả năng riêng lẻ. Một bước đúng 95 trên 100 lần nghe có vẻ tốt. Mười bước như thế nối nhau thì đúng 60 trên 100 lần. Một bước kiểm tra đặt giữa hai bước cải thiện điều này nhiều hơn một mô hình tốt hơn, vì nó chặn lỗi lại trước khi bước sau xây tiếp lên đó.',
    },
    {
      type: 'code',
      title: 'n bước nối nhau, tất cả đều phải đúng',
      code: `số bước  mỗi bước 95%  mỗi bước 99%  mỗi bước 95%, có kiểm tra sau từng bước
  5         77%           95%           96%
 10         60%           90%           93%
 20         36%           82%           86%

Bước kiểm tra bắt được 9 trên 10 lỗi, rồi bước đó được làm lại một lần:
  0.95 + 0.05 × 0.9 × 0.95 = 0.99275 mỗi bước      0.99275^10 = 0.93
  giá: 1 + 0.05 × 0.9 = 1.045 lời gọi mỗi bước, cộng với chính bước kiểm tra`,
    },
    {
      type: 'p',
      text: 'Bước kiểm tra rẻ nhất là code. Danh sách có đủ không, con số cộng có khớp không, file có biên dịch được không, câu trích có thật sự nằm trong nguồn không: những việc này không cần mô hình, gần như không tốn gì và lần nào cũng cho cùng một câu trả lời. Chỉ dùng mô hình làm giám khảo cho thứ code không quyết định được, như giọng văn hay một lập luận có đứng vững không.',
    },
    { type: 'heading', text: 'Năm kiểu workflow' },
    {
      type: 'table',
      head: ['Pattern', 'Hình dạng', 'Hợp khi', 'Bạn trả giá bằng'],
      rows: [
        ['**Prompt chaining** (nối chuỗi)', 'bước → kiểm tra → bước', 'công việc luôn chia thành những phần giống nhau', 'thời gian: các bước phải chờ nhau'],
        ['**Routing** (định tuyến)', 'phân loại, rồi đi một trong nhiều nhánh', 'đầu vào khác nhau rõ rệt và cần cách xử lý khác nhau', 'lỗi của bộ phân loại'],
        ['**Parallelisation** (song song)', 'nhiều lời gọi cùng lúc, code gộp lại', 'các phần độc lập, hoặc nhiều ý kiến sẽ có ích', 'token: lời gọi nào cũng phải trả tiền'],
        ['**Orchestrator và worker**', 'một mô hình chia việc, các worker làm từng phần, kết quả được gộp lại', 'chỉ biết có những phần nào sau khi xem công việc', 'lập kế hoạch, gộp lại, kẽ hở giữa các phần'],
        ['**Evaluator và optimizer**', 'viết, chấm, viết lại', 'tiêu chí rõ ràng và góp ý thật sự làm bản nháp tốt lên', 'nhiều vòng thời gian và token'],
      ],
    },
    {
      type: 'p',
      text: '**Chaining** giao cho mỗi bước một việc hẹp và một context ngắn. Bước sau đọc kết quả của bước trước thay vì đọc toàn bộ tài liệu gốc, nên mô hình đắt tiền có khi chỉ cần xem một phần nhỏ số token. Khoảng giữa hai bước là chỗ tự nhiên để đặt một bước kiểm tra, thường gọi là gate (cổng). Hãy chọn chỗ cắt sao cho kết quả ở giữa kiểm tra được: một danh sách có id tốt hơn một đoạn văn.',
    },
    {
      type: 'p',
      text: '**Routing** tách những đầu vào hay làm phiền nhau khi nằm chung một prompt, và có thể tiết kiệm tiền. Router thấy mọi yêu cầu, nên tỷ lệ lỗi của nó là mức trần cho tất cả những gì nằm phía sau: một câu hỏi khó đi nhầm vào nhánh dễ là coi như mất, dù nhánh khó có tốt tới đâu. Hãy cho nó một nhánh “không chắc”, và đếm lỗi của nó theo từng loại.',
    },
    {
      type: 'code',
      title: 'Router tiết kiệm được bao nhiêu, khi 70% yêu cầu là dễ',
      code: `một yêu cầu: 1,000 token vào, 300 token ra
mô hình nhỏ   $0.30 / $1.50 mỗi triệu         $0.00075
mô hình lớn   $3.00 / $15.00 mỗi triệu        $0.00750
router        300 token vào, 5 ra, mô hình nhỏ $0.00010

tất cả vào mô hình lớn                        $0.00750
có router   0.7 × 0.00075 + 0.3 × 0.0075 + 0.0001
            = $0.00287                        bằng 38% mức trên

Các mức giá chỉ là ví dụ. Hãy thay bằng giá của nhà cung cấp bạn dùng.`,
    },
    {
      type: 'p',
      text: '**Parallelisation** có hai dạng. **Sectioning** (chia phần) cắt công việc thành những phần độc lập: ba phần mất 4, 6 và 5 giây cộng 2 giây để gộp thì xong sau 8 giây, thay vì 15 giây nếu làm lần lượt. **Voting** (bỏ phiếu) giao cùng một việc cho nhiều lời gọi rồi lấy đa số. Ba phiếu độc lập, mỗi phiếu đúng 90%, cho một đa số đúng 97,2%. Nhưng các phiếu của cùng một mô hình với cùng một prompt thì không độc lập. Nếu một nửa số lỗi là lỗi mà cả ba cùng mắc, đa số chỉ đạt 94,2%. Prompt khác nhau hoặc tài liệu khác nhau có ích hơn là thêm phiếu thứ tư, thứ năm.',
    },
    {
      type: 'p',
      text: '**Orchestrator và worker** (bên điều phối và bên làm) trông giống sectioning, nhưng các phần không nằm trong code của bạn. Một mô hình điều phối xem xét công việc, quyết định chia thành những phần nào và viết bản giao việc cho từng worker. Cách này hợp với những việc như một thay đổi động tới số file chưa biết trước. Điểm yếu nằm ở bản giao việc và ở các mối nối: các worker không nhìn thấy nhau, nên hai worker có thể làm cùng một việc, hoặc mâu thuẫn nhau, hoặc cùng để lại một việc cho bên kia. Bài “Tác vụ dài và nhiều agent” ở Trung tâm Điều khiển Agent cho thấy một bản giao việc phải có những gì.',
    },
    {
      type: 'sequence',
      title: 'Evaluator và optimizer: hai vòng',
      actors: ['Code của bạn', 'Người viết', 'Giám khảo'],
      messages: [
        { from: 0, to: 1, label: 'đề bài và tài liệu' },
        { from: 1, to: 2, label: 'bản nháp 1' },
        { from: 2, to: 1, label: 'hai nhận xét', note: 'chỗ nào, lý do, tiêu chí' },
        { from: 1, to: 2, label: 'bản nháp 2' },
        { from: 2, to: 0, label: 'chấp nhận', note: 'hoặc: hết số vòng cho phép, giao lại kèm nhận xét' },
      ],
    },
    {
      type: 'p',
      text: '**Evaluator và optimizer** (bên chấm và bên cải thiện) chỉ đáng dùng khi có đủ hai điều kiện: con người nói được bản nháp sai ở đâu, và người viết làm tốt hơn khi được chỉ ra. Nếu ở mỗi vòng một bản nháp được chấp nhận với khả năng 60%, thì ba vòng đưa 1 − 0,4³ = 93,6% công việc tới một bản được chấp nhận, trung bình 1,56 bản nháp mỗi việc. Luôn đặt giới hạn số vòng. Một giám khảo không có rubric (bộ tiêu chí chấm) thì lần nào cũng tìm ra điều gì đó để chê, còn một giám khảo là chính mô hình đó với cùng góc nhìn thì dễ thích thứ mình vừa viết. Cách kiểm tra một giám khảo bằng cách so với con người là chủ đề của Thao trường Evaluation.',
    },
    { type: 'heading', text: 'Khi đường đi còn bỏ ngỏ: agent' },
    {
      type: 'p',
      text: 'Có những việc không có số bước cố định. Tìm nguyên nhân của một bug có thể mất ba lượt tìm kiếm, cũng có thể ba mươi. Ở đây mô hình phải chọn bước tiếp theo dựa trên thứ nó vừa thấy, và đó là một **agent tự chủ**: một vòng lặp có công cụ, mục tiêu và điểm kết thúc. Nó hợp khi không thể viết trước đường đi, khi môi trường cho phản hồi trung thực như kết quả test, và khi lỗi có thể hoàn tác. Cái giá là chi phí và thời gian thay đổi giữa các lần chạy, và một ngã rẽ sai từ sớm sẽ bị mang theo tới cuối. Giới hạn số bước và số tiền, quyền hạn và sandbox phải có ngay từ ngày đầu.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Nhiều agent hơn không có nghĩa là thông minh hơn',
      text: 'Mỗi agent thêm vào là thêm một context chỉ biết một phần câu chuyện, và thêm một lần bàn giao làm rơi mất điều gì đó. Nhiều agent có ích khi các phần thật sự tách rời, khi một context không chứa nổi tài liệu, hoặc khi cái nhìn thứ hai không được phép biết ý kiến thứ nhất. Chúng không giúp gì khi một agent với đề bài rõ hơn và một công cụ tốt hơn là đủ.',
    },
    { type: 'heading', text: 'Chọn thế nào trong thực tế' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Đo một lời gọi trên các ví dụ thật, và phân loại lỗi.',
        'Nếu thứ cần thiết không có trong context, hãy sửa context. Bài tiếp theo nói về việc đó. Không pattern nào thay được những dữ kiện còn thiếu.',
        'Nếu code nhận ra được lỗi, hãy thêm bước kiểm tra đó và một lần làm lại.',
        'Nếu đầu vào khác nhau cần cách xử lý khác nhau, hãy dùng routing. Nếu các phần độc lập, hãy chạy song song. Nếu chỉ thiếu chất lượng câu chữ, hãy thêm một giám khảo có rubric và giới hạn số vòng.',
        'Nếu chỉ biết có những phần nào khi đã thấy công việc, hãy để mô hình lập kế hoạch. Nếu ngay cả bước tiếp theo cũng chưa biết, hãy xây một agent.',
        'Đo lại trên chính các ví dụ đó: tỷ lệ kết quả đúng, chi phí cho mỗi kết quả đúng, trung vị và phân vị 95 của thời gian. Bỏ đi mọi bộ phận không cải thiện được con số nào.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Trong bài dựng pattern và bài xem pattern chuyển động, mô hình chỉ là quy tắc và xác suất: mô hình nhỏ đúng ít hơn, đầu vào dài che mất những thứ nhỏ, một số lỗi lặp lại ở mọi lần thử. Giá và tốc độ là những con số tròn để làm ví dụ, còn thời gian mô hình đọc đầu vào thì được bỏ qua. Các so sánh giữa những thiết kế được tính từ các giả định này. Chúng cho thấy các bộ phận phối hợp với nhau ra sao, không phải benchmark của sản phẩm nào.',
    },
  ],
  check: [
    {
      question: 'Một chain có năm bước phụ thuộc nhau, mỗi bước đúng 95%. Kết quả hoàn chỉnh đúng trong 77% trường hợp. Cách trực tiếp nhất để cải thiện là gì?',
      options: [
        'Chạy cả chain năm lần rồi lấy kết quả nào dài nhất',
        'Thêm bước thứ sáu, trong đó một mô hình tóm tắt năm bước kia',
        'Kiểm tra kết quả sau từng bước, bằng code nếu được, và làm lại bước nào hỏng',
        'Đưa cho mỗi bước toàn bộ lịch sử của các bước khác để bước nào cũng biết hết',
      ],
      answer: 2,
      explanation: 'Lỗi nhân lên vì mỗi bước xây trên bước trước. Một bước kiểm tra bắt được chín trên mười lỗi cùng một lần làm lại nâng từng bước lên 99,3% và cả chain năm bước lên 96%, với khoảng 5% lời gọi nhiều hơn. Thêm một bước không kiểm tra gì thì chỉ là thêm một chỗ để hỏng.',
    },
    {
      question: 'Một nhóm hỗ trợ muốn tiết kiệm tiền. 70% câu hỏi là dễ, và mô hình nhỏ trả lời tốt những câu đó. Điều gì quyết định routing có thành công không?',
      options: [
        'Router gửi nhầm câu hỏi khó cho mô hình nhỏ bao nhiêu lần, vì phía sau không gì sửa lại được',
        'Router và mô hình lớn có cùng nhà cung cấp và dùng chung một bảng giá hay không',
        'Có bao nhiêu nhánh, vì mỗi nhánh thêm vào đều làm câu trả lời tốt hơn',
        'Router có chạy sau khi trả lời hay không, để nó chấm được cả câu trả lời',
      ],
      answer: 0,
      explanation: 'Router là mức trần cho chất lượng của mọi thứ phía sau. Hãy đo lỗi của nó theo từng loại, nhất là những câu khó bị coi là dễ, và cho nó một cách để nói rằng nó không chắc.',
    },
    {
      question: 'Ba lời gọi với cùng mô hình và cùng prompt bỏ phiếu cho một câu trả lời. Mỗi lời gọi đúng 90%, nhưng đa số lại đúng ít hơn hẳn mức 97,2% đã tính. Vì sao?',
      options: [
        'Đa số của ba phiếu không bao giờ tốt hơn một phiếu đơn lẻ',
        'Công thức chỉ đúng với mô hình có temperature bằng không',
        'Ba phiếu là số lẻ, trong khi công thức cần một số chẵn',
        'Các lời gọi hay mắc cùng một lỗi, nên lỗi của chúng không độc lập',
      ],
      answer: 3,
      explanation: 'Bỏ phiếu loại được những lỗi xảy ra ngẫu nhiên. Điều gì mô hình hiểu sai một cách có hệ thống, hoặc điều gì thiếu trong prompt, thì cả ba cùng sai. Prompt khác nhau, tài liệu khác nhau hoặc một kiểu kiểm tra khác sẽ làm lỗi bớt giống nhau.',
    },
    {
      question: 'Orchestrator với các worker khác sectioning ở điểm nào?',
      options: [
        'Các worker của orchestrator nhìn thấy nhau và tự giải quyết xung đột',
        'Các phần không cố định trong code: một mô hình quyết định sau khi xem công việc',
        'Orchestrator luôn dùng mô hình nhỏ hơn mô hình của các worker',
        'Sectioning chạy lần lượt từng phần, còn orchestrator chạy song song',
      ],
      answer: 1,
      explanation: 'Cả hai đều có thể chạy song song. Khác biệt là ai vạch ranh giới: code của bạn hay một mô hình. Điều đó làm pattern này linh hoạt, và cũng biến bản giao việc và khâu gộp thành nơi phát sinh lỗi, vì các worker không nhìn thấy nhau.',
    },
    {
      question: 'Một vòng lặp gồm người viết và giám khảo thường chạy tới mười vòng, mà từ sau vòng hai văn bản không tốt lên nữa. Bạn thay đổi gì trước tiên?',
      options: [
        'Tăng giới hạn lên hai mươi vòng để vòng lặp có thể hội tụ',
        'Bỏ giám khảo và để người viết tự quyết định bài của mình đã tốt chưa',
        'Cho giám khảo một rubric với những tiêu chí đạt được, và giới hạn hai tới ba vòng',
        'Thay người viết bằng một orchestrator chia văn bản cho nhiều worker',
      ],
      answer: 2,
      explanation: 'Giám khảo không có tiêu chí cố định thì lúc nào cũng tìm ra điều mới, nên vòng lặp không tự kết thúc. Tiêu chí rõ ràng cho nó một điểm mà tại đó văn bản là đủ tốt, còn giới hạn bảo vệ phần còn lại. Những gì vẫn chưa xong thì chuyển cho con người, kèm theo các nhận xét.',
    },
  ],
};
