import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Luật bạn viết và luật được học' },
    {
      type: 'p',
      text: 'Trong lập trình thông thường, con người viết ra luật và máy tính áp dụng luật đó lên dữ liệu. **Machine learning** (học máy) đảo ngược lại: bạn đưa vào các ví dụ đã biết đáp án, và một chương trình đi tìm luật tái tạo được những đáp án ấy. Kết quả gọi là **mô hình** (model). Việc này đáng công khi luật có tồn tại nhưng không ai viết ra nổi, chẳng hạn tổ hợp nào giữa mức phí, mức sử dụng và thâm niên báo trước một lần huỷ dịch vụ. Nó không thể tìm ra một luật không có trong dữ liệu.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Dòng, hay ví dụ', definition: 'Một trường hợp để học: một khách hàng, một máy bơm vào một buổi sáng, một kiện hàng. Hãy quyết định sớm một dòng là gì, vì mọi thứ khác đều đi theo từ đó.' },
        { term: 'Feature (đặc trưng)', definition: 'Một cột mà mô hình được dùng: phí hằng tháng, số lần đăng nhập trong 30 ngày qua. Giá trị của nó phải được biết vào thời điểm dự đoán.' },
        { term: 'Label (nhãn), hay target', definition: 'Cột cần dự đoán: có rời đi trong 30 ngày hay không; số phút cho tới khi giao hàng.' },
        { term: 'Huấn luyện (training)', definition: 'Việc đi tìm luật, trên những dòng đã biết nhãn. Dùng luật đã tìm được cho dòng mới gọi là dự đoán (prediction), hay inference.' },
      ],
    },
    {
      type: 'table',
      head: ['Kiểu học', 'Cần gì', 'Ví dụ', 'Cho ra gì'],
      rows: [
        ['**Có giám sát** (supervised), hồi quy (regression)', 'các dòng có nhãn là một con số', 'chuyến giao hàng này mất bao lâu?', 'một con số'],
        ['**Có giám sát**, phân loại (classification)', 'các dòng có nhãn là một lớp', 'khách này có rời đi trong 30 ngày tới không?', 'điểm cho mỗi lớp, sau đó mới biến thành quyết định'],
        ['**Không giám sát** (unsupervised), phân cụm (clustering)', 'các dòng không có nhãn', 'những khách hàng nào giống nhau?', 'các nhóm, còn ý nghĩa thì con người phải tự gán'],
      ],
    },
    { type: 'heading', text: 'Bắt đầu bằng một thứ đơn giản để vượt qua' },
    {
      type: 'p',
      text: 'Một điểm số chẳng nói lên điều gì cho tới khi bạn biết không làm gì cả thì được bao nhiêu. Trong bảng khách hàng của toà nhà này, khoảng 22% rời đi trong vòng 30 ngày. Vì vậy câu “không ai rời đi” đúng với 78% số dòng mà không cần nhìn vào feature nào. Một mô hình có **accuracy** (tỷ lệ trả lời đúng) 79% gần như chưa học được gì. Với hồi quy, **baseline** (mốc so sánh) tương ứng là dự đoán trung vị hoặc trung bình của các nhãn huấn luyện cho mọi trường hợp. Baseline thứ hai là luật mà mọi người đang dùng hôm nay. Hãy ghi lại cả hai trước khi huấn luyện bất cứ thứ gì.',
    },
    {
      type: 'table',
      head: ['Một luật hay câu SQL tốt hơn khi', 'Đáng thử mô hình khi'],
      rows: [
        ['đáp án suy ra từ định nghĩa: các hợp đồng hết hạn tháng này mà chưa gia hạn', 'đáp án phụ thuộc vào nhiều dấu hiệu yếu, chỉ có giá trị khi xét cùng nhau'],
        ['từng quyết định đều phải giải thích được và không bao giờ được thay đổi', 'đúng nhiều hơn tính trung bình có giá trị hơn một lời giải thích ngắn'],
        ['có ít trường hợp có nhãn, hoặc nhãn thật ra chỉ là ý kiến', 'có hàng nghìn trường hợp, và kết cục đã được quan sát về sau'],
        ['không ai theo dõi kết quả sau khi đưa vào dùng', 'có người chịu trách nhiệm, đo đạc và tắt được nó'],
      ],
    },
    { type: 'heading', text: 'Ba tập dòng với ba nhiệm vụ' },
    {
      type: 'p',
      text: 'Mô hình có thể đạt điểm tuyệt đối trên chính những dòng đã dùng để huấn luyện, chỉ bằng cách nhớ chúng. Điều đáng kể là khả năng **tổng quát hoá** (generalisation): nó làm tốt tới đâu trên những dòng chưa từng thấy. Vì vậy phải chia các dòng ra trước mọi việc khác, và mỗi phần có một nhiệm vụ.',
    },
    {
      type: 'stack',
      title: 'Một cách chia thường gặp cho 2.000 dòng',
      layers: [
        { label: 'Tập huấn luyện: 1.280 dòng', detail: 'mô hình học luật ở đây; điểm trên các dòng này cho biết nó nhớ giỏi tới đâu', tone: 'primary' },
        { label: 'Tập validation: 320 dòng', detail: 'so sánh các mô hình, thiết lập và feature; bạn được nhìn bao nhiêu lần tuỳ ý', tone: 'accent' },
        { label: 'Tập test: 400 dòng', detail: 'chỉ mở một lần, để lấy con số cuối cùng; mỗi lần nhìn mà làm thay đổi quyết định sẽ biến nó thành tập validation thứ hai', tone: 'warn' },
      ],
    },
    {
      type: 'p',
      text: 'Dòng cuối có một lý do đơn giản. Nếu bạn thử hai mươi thiết lập và giữ cái có điểm cao nhất, một phần của điểm đó là may mắn: phép đo nào cũng lệch một chút, và bạn đã chọn đúng cái lệch theo hướng có lợi cho mình. Một tập càng hay tham gia vào việc lựa chọn thì điểm của nó càng tâng bốc bạn. Tập test chỉ trung thực chừng nào chưa có gì được chọn nhờ nó.',
    },
    { type: 'heading', text: 'Underfitting, overfitting, và sai số đến từ đâu' },
    {
      type: 'p',
      text: 'Mô hình quá đơn giản thì bỏ lỡ quy luật: đó là **underfitting** (học chưa đủ), và cả hai điểm đều kém. Mô hình quá linh hoạt thì học luôn cả những chuyện tình cờ trong các dòng huấn luyện: đó là **overfitting** (học quá khớp), và hai điểm tách xa nhau. Sai số kỳ vọng của một dự đoán có thể tách thành ba phần. **Bias** (độ chệch) là mức mô hình lệch khỏi sự thật tính trung bình trên nhiều tập huấn luyện. **Variance** (phương sai) là mức câu trả lời của nó thay đổi từ tập huấn luyện này sang tập khác. Phần còn lại là **nhiễu** (noise): những khách hàng có các cột y hệt nhau mà vẫn hành động khác nhau. Không mô hình nào khử được nhiễu.',
    },
    {
      type: 'table',
      head: ['Mô hình', 'Bias²', 'Variance', 'Tổng'],
      rows: [
        ['cây có độ sâu 1', '0,047', '0,005', '0,052'],
        ['cây có độ sâu 4', '0,011', '0,021', '**0,032**'],
        ['cây có độ sâu 7', '0,004', '0,053', '0,057'],
        ['cây lớn tới cùng', '0,003', '0,126', '0,129'],
        ['rừng gồm 60 cây như thế', '0,006', '0,011', '**0,017**'],
      ],
    },
    {
      type: 'p',
      text: 'Các con số này được đo thật ở đây, không phải vẽ minh hoạ. Luật đằng sau những khách hàng tưởng tượng này đã biết, nên từ đó đã rút ra 200 bảng huấn luyện, mỗi bảng 1.280 khách (60 bảng cho rừng), huấn luyện một mô hình trên mỗi bảng, rồi cho tất cả chấm điểm cùng 500 người. Cây càng sâu thì tính trung bình càng gần sự thật, nhưng từng cây riêng lẻ lại bị các dòng của nó kéo đi lung tung. Lấy trung bình nhiều cây giữ được bias thấp và khử phần lớn variance, đó là toàn bộ ý tưởng của random forest. Cộng thêm vào mỗi tổng là phần nhiễu 0,112 mà không ai khử được.',
    },
    { type: 'heading', text: 'Cross-validation: để mỗi dòng làm giám khảo một lần' },
    {
      type: 'p',
      text: 'Một tập validation nhỏ là vị giám khảo thiếu chắc chắn. Với 320 dòng, trong đó 70 người rời đi, điểm của một mô hình có sai số chuẩn khoảng 0,04, lớn hơn chênh lệch giữa nhiều mô hình. **k-fold cross-validation** (kiểm định chéo k phần) cắt các dòng thành k phần, huấn luyện k lần trên mọi phần trừ một, chấm điểm trên phần bị để ra, rồi lấy trung bình. Cái giá là k lần huấn luyện, và thường người ta dùng 5 hoặc 10 phần.',
    },
    {
      type: 'table',
      head: ['Độ sâu của cây (ROC-AUC)', 'Một tập validation 320 dòng', 'Trung bình năm phần'],
      rows: [
        ['4', '0,664', '0,701'],
        ['5', '0,712', '**0,731**'],
        ['6', '0,697', '0,725'],
        ['7', '**0,761**', '0,718'],
        ['8', '0,729', '0,699'],
        ['10', '0,669', '0,675'],
      ],
    },
    {
      type: 'list',
      items: [
        'Các phần phải mô phỏng tương lai. Nếu nhiều dòng thuộc về cùng một khách hàng hay một cỗ máy, hãy giữ chúng trong cùng một phần (chia theo **nhóm**). Nếu bạn dự đoán ngày mai từ hôm nay, hãy huấn luyện trên quá khứ và validation trên những gì đến sau (chia theo **thời gian**).',
        'Khi nhãn hiếm, hãy giữ tỷ lệ của nó bằng nhau trong mọi phần (chia **phân tầng**, stratified).',
        'Cross-validation thay cho tập validation, không thay cho tập test. Trung bình cao nhất trong nhiều thiết lập vẫn là một con số đã được chọn.',
        'Khi thiết lập đã chốt, hãy huấn luyện lại một lần trên mọi dòng và bỏ các mô hình của từng phần đi.',
      ],
    },
    { type: 'heading', text: 'Data leakage: khi đáp án đã nằm sẵn trong bảng' },
    {
      type: 'p',
      text: '**Leakage** (rò rỉ dữ liệu) nghĩa là quá trình huấn luyện hoặc validation đã dùng một thứ sẽ không có khi mô hình phải dự đoán. Đây là lý do phổ biến nhất khiến báo cáo rực rỡ mà mô hình vô dụng, vì chẳng có gì báo lỗi: code vẫn chạy và điểm thì tăng. Phép thử cho mỗi cột là một câu hỏi về thời gian.',
    },
    {
      type: 'code',
      title: 'Người vay này có lỡ kỳ trả nợ nào trong 90 ngày tới không?',
      code: `thời điểm dự đoán          1 tháng 6

đã biết vào 1 tháng 6      thu nhập, các khoản nợ, lịch trả tới 31/5   được dùng
ghi sau 1 tháng 6          cuộc gọi nhắc nợ, phí trễ hạn, địa chỉ mới  rò rỉ
nhãn                       lỡ một kỳ trả từ 1 tháng 6 tới 29 tháng 8

Trong bảng cũ, mọi cột này đứng cạnh nhau.
Bảng không nói mỗi giá trị được ghi vào lúc nào.`,
    },
    {
      type: 'table',
      head: ['Dạng rò rỉ', 'Xảy ra như thế nào', 'Cách nhận ra hoặc phòng tránh'],
      rows: [
        ['Một cột từ tương lai', 'giá trị được điền vào chính vì kết cục đã xảy ra', 'một cột gánh gần hết điểm số; hãy hỏi nó được ghi lúc nào'],
        ['Cùng một thứ ở cả hai phía', 'các dòng của một khách hàng hoặc bản ghi trùng nằm ở cả huấn luyện lẫn validation', 'đếm những định danh xuất hiện ở cả hai phần; chia theo nhóm'],
        ['Chuẩn bị dữ liệu trước khi chia', 'chuẩn hoá, điền chỗ trống hoặc chọn cột với sự trợ giúp của mọi dòng', 'đưa mọi bước có học từ dữ liệu vào pipeline, bên trong từng phần'],
        ['Du hành thời gian', 'chia ngẫu nhiên trong một giai đoạn, nên tập huấn luyện chứa những ngày sau ngày validation', 'chia theo thời gian; chừa một khoảng trống dài bằng tầm nhìn trước của nhãn'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Chỉ riêng khâu chuẩn bị cũng có thể bịa ra kết quả',
      text: 'Chúng tôi rút 100 dòng với 2.000 cột toàn nhiễu và một nhãn chẳng liên quan gì tới chúng. Chọn 20 cột tương quan mạnh nhất với nhãn trên mọi dòng, rồi mới cross-validation một bộ phân loại đơn giản trên các cột đó, cho accuracy từ 84 tới 88% trong năm lần lặp lại. Khi việc chọn cột được làm lại bên trong từng phần, cùng quy trình ấy cho 48 tới 53%, và đó mới là sự thật: chẳng có gì để tìm cả.',
    },
    { type: 'heading', text: 'Trình tự công việc' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Viết ra quyết định phụ thuộc vào dự đoán, ai đưa ra nó và vào lúc nào. Điều này chốt luôn một dòng là gì và những cột nào được phép có mặt.',
        'Để riêng tập test, chia theo đúng cách mà tương lai sẽ khác quá khứ.',
        'Tính baseline và điểm của luật đang dùng.',
        'Huấn luyện một mô hình đơn giản, đặt điểm huấn luyện và validation cạnh nhau, và đọc vài lỗi của nó.',
        'Thêm feature hoặc độ linh hoạt từng bước một, và chỉ giữ những gì có ích trong cross-validation.',
        'Mở tập test một lần. Sau khi đưa vào dùng hãy tiếp tục đo, vì khách hàng và máy móc thay đổi, và luật nào cũng cũ đi.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Đi tiếp từ đây',
      text: 'Bài sau nói về ý nghĩa của các điểm số và cách biến chúng thành quyết định. Xưởng Nơ-ron cho thấy cùng khoảng cách giữa huấn luyện và validation trên đường loss của một mạng, còn Thao trường Evaluation đặt những câu hỏi tương tự cho các hệ thống dựng quanh một mô hình ngôn ngữ.',
    },
  ],
  check: [
    {
      question: 'Mỗi tháng 8% khách hàng của bạn huỷ dịch vụ. Một đồng nghiệp báo cáo một mô hình có accuracy 92%. Bạn kết luận gì?',
      options: [
        'Mô hình tốt, vì nó đúng với hơn chín trên mười khách hàng',
        'Chưa kết luận được gì, vì câu “không ai huỷ” cũng đạt đúng con số đó',
        'Mô hình bị overfitting, vì accuracy trên 90% là không thực tế',
        'Tập test hẳn là quá nhỏ nên mới có con số cao như vậy',
      ],
      answer: 1,
      explanation: 'Baseline không dùng feature nào vẫn đúng với 92% khách ở lại. Trong việc tìm ra 8% kia, mô hình có thể tốt hơn hoặc kém hơn thế, và chỉ riêng accuracy thì không cho thấy điều đó.',
    },
    {
      question: 'Một cây đạt 0,99 trên các dòng huấn luyện và 0,68 trên validation. Thay đổi nào có khả năng giúp ích nhất?',
      options: [
        'Cho cây lớn sâu hơn để nó nắm được nhiều chi tiết hơn',
        'Huấn luyện lâu hơn trên cùng các dòng cho tới khi hai điểm gặp nhau',
        'Chuyển các dòng validation sang huấn luyện và báo cáo điểm huấn luyện',
        'Giới hạn độ sâu hoặc lấy trung bình nhiều cây, rồi so sánh bằng cross-validation',
      ],
      answer: 3,
      explanation: 'Khoảng cách lớn là dấu hiệu của variance. Giới hạn độ linh hoạt hoặc lấy trung bình nhiều mô hình sẽ làm nó giảm. Cây sâu hơn khiến khoảng cách rộng thêm, còn điểm huấn luyện thì không cho biết có gì tốt lên hay không.',
    },
    {
      question: 'Mỗi sáng bạn dự đoán một cỗ máy có hỏng trong 7 ngày tới hay không. Bảng có 200 máy, mỗi ngày một dòng. Tập validation nào trả lời được câu “nó sẽ chạy tốt tới đâu trên những máy ta lắp năm sau”?',
      options: [
        'Mọi dòng của 40 máy hoàn toàn không xuất hiện trong tập huấn luyện',
        'Một phần năm số dòng chọn ngẫu nhiên, giữ nguyên tỷ lệ hỏng',
        'Cứ năm ngày lấy một ngày của mỗi máy, để máy nào cũng có mặt',
        'Những dòng có giá trị cảm biến cao nhất, vì chúng quan trọng nhất',
      ],
      answer: 0,
      explanation: 'Máy mới là thứ mô hình chưa từng gặp, nên các máy dùng để validation cũng phải mới. Nếu chọn dòng ngẫu nhiên hoặc cứ năm ngày lấy một ngày, gần như mỗi dòng validation đều có một dòng kề bên của cùng máy trong tập huấn luyện, và việc nhớ lại trông như dự đoán.',
    },
    {
      question: 'Trước khi chia tập, bạn điền các chỗ trống trong cột thu nhập bằng trung bình của mọi dòng. Vấn đề là gì?',
      options: [
        'Không có, vì phép tính trung bình không dùng tới nhãn',
        'Không bao giờ được thay giá trị thiếu bằng trung bình',
        'Các dòng huấn luyện giờ chứa thông tin từ các dòng validation, nên phép tính trung bình phải nằm trong pipeline',
        'Mô hình sẽ huấn luyện chậm hơn trên các cột đã được điền',
      ],
      answer: 2,
      explanation: 'Mọi con số được ước lượng từ dữ liệu đều phải ước lượng chỉ từ các dòng huấn luyện. Với trung bình của nhiều dòng, thiệt hại thường nhỏ, nhưng cùng thói quen đó khi chọn cột hay khi target encoding có thể bịa ra cả một kết quả.',
    },
    {
      question: 'Nhóm của bạn so sánh 60 thiết lập trên tập test và báo cáo điểm cao nhất, 0,84. Bạn nên chờ đợi điều gì trong production?',
      options: [
        'Khoảng 0,84, vì tập test chưa bao giờ được dùng để huấn luyện',
        'Thấp hơn một chút, vì phép đo tốt nhất trong 60 phép đo có nhiễu có phần là may mắn',
        'Cao hơn một chút, vì mô hình cuối cùng được huấn luyện trên nhiều dòng hơn',
        'Đúng bằng trung bình của 60 điểm, vì các sai số triệt tiêu lẫn nhau',
      ],
      answer: 1,
      explanation: 'Chọn giá trị lớn nhất cũng là chọn những phép đo lệch lên trên. Tập này đã tham gia vào quyết định nên nó đóng vai trò tập validation. Cần những dòng mới để có con số trung thực.',
    },
  ],
};
