import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Cây là một danh sách câu hỏi' },
    {
      type: 'p',
      text: 'Phần lớn dữ liệu kinh doanh là một bảng: các cột có đơn vị khác nhau, vài cột là danh mục, vài cột có chỗ trống. Với loại dữ liệu này, chỉ một nhúm mô hình làm gần hết công việc. Đầu tiên là **cây quyết định** (decision tree). Nó hỏi một câu về một cột, chia các dòng theo câu trả lời, rồi lặp lại ở mỗi nhánh. Một dòng mới đi theo các câu hỏi xuống tới một **lá** (leaf), và tỷ lệ dương tính trong các dòng huấn luyện của lá đó là dự đoán cho nó.',
    },
    {
      type: 'p',
      text: 'Để chọn câu hỏi, cây cần một thước đo xem một nhóm lẫn lộn tới mức nào. Thước đo thường dùng là **Gini impurity** (độ lẫn Gini): `1 − p² − (1 − p)²` với `p` là tỷ lệ dương tính. Nó bằng 0 với nhóm thuần nhất và 0,5 với nhóm chia đôi đều. Cây thử mọi cột và mọi vị trí cắt, rồi lấy vị trí để lại ít độ lẫn nhất, mỗi nhánh tính theo tỷ lệ số dòng của nó. Dưới đây là mười hai khách hàng và vị trí cắt thắng cuộc.',
    },
    {
      type: 'code',
      title: 'Số lần đăng nhập trong 30 ngày, số tháng là khách hàng, và ai đã rời đi (*)',
      code: `đăng nhập  2*   3*   5    6*   8*  |  11   12   14   15   18*  21   24
số tháng   5    28   30   3    9   |  26   4    40   8    2    12   33

trước khi cắt    5 trên 12 rời đi    1 - (5/12)² - (7/12)²          0,486

đăng nhập <= 9,5   có:    4 trên 5   1 - 0,8² - 0,2²       0,320
                   không: 1 trên 7   1 - (1/7)² - (6/7)²   0,245
                   có trọng số       5/12 × 0,320 + 7/12 × 0,245    0,276
số tháng <= 3,5    có: 2 trên 2, không: 3 trên 10
                   có trọng số       2/12 × 0 + 10/12 × 0,420       0,350`,
    },
    {
      type: 'p',
      text: 'Vị trí cắt 9,5 lần đăng nhập thắng. Ở nhánh trái, câu hỏi kế tiếp tách những khách có tới 29 tháng khỏi người khách 30 tháng, còn ở nhánh phải thì tách những khách có tới 3 tháng khỏi phần còn lại. Sau ba câu hỏi, mọi dòng huấn luyện đều đúng, và hai trong bốn lá chỉ dựa trên đúng một người. Đây là điểm yếu của phương pháp: nếu để mặc, cây lớn tới khi giải thích xong mọi chuyện tình cờ. Các giới hạn như độ sâu tối đa hay số dòng tối thiểu mỗi lá sẽ kìm nó lại.',
    },
    {
      type: 'list',
      items: [
        'Cây không cần đưa các cột về cùng thang đo. Chỉ thứ tự các giá trị trong cột là quan trọng, nên tính bằng đồng hay nghìn đồng cũng như nhau.',
        'Chúng tự tìm ra sự tương tác giữa các cột: một ngưỡng chỉ có hiệu lực trong nhánh của nó, nên “ít đăng nhập” có thể xấu với nhóm này mà vô hại với nhóm kia.',
        'Chúng không ngoại suy được. Vượt quá giá trị lớn nhất từng thấy khi huấn luyện, câu trả lời vẫn là của lá cuối cùng, và điều này đáng ngại với giá cả hay nhu cầu tăng mãi.',
        'Chúng không ổn định. Chỉ cần vài dòng khác đi, câu hỏi đầu tiên có thể đổi, kéo theo mọi thứ bên dưới.',
      ],
    },
    { type: 'heading', text: 'Random forest: nhiều cây, một trung bình' },
    {
      type: 'p',
      text: '**Random forest** (rừng ngẫu nhiên) biến sự thiếu ổn định thành điểm mạnh. Mỗi cây được huấn luyện trên các dòng rút có hoàn lại (mẫu **bootstrap**), và ở mỗi lần chia nó chỉ được chọn trong một ít cột rút ngẫu nhiên, với bài toán phân loại thường là căn bậc hai của số cột. Khi đó các cây mắc những lỗi khác nhau, và trung bình các câu trả lời khử bớt nhiều lỗi trong số đó.',
    },
    {
      type: 'code',
      title: 'Vì sao thêm cây thì tốt hơn, và khi nào không tốt thêm nữa',
      code: `phương sai của trung bình = ρ·σ² + (1 - ρ)·σ² / B
  σ²  phương sai của một cây    ρ  tương quan giữa các cây    B  số cây

với σ² = 1 và ρ = 0,3        B = 1     1,000
                             B = 10    0,370
                             B = 100   0,307
                             B = ∞     0,300

Thêm cây không bao giờ làm rừng overfitting, nhưng không thể xuống dưới ρ·σ².
Việc chọn cột ngẫu nhiên làm ρ giảm.`,
    },
    {
      type: 'p',
      text: 'Mỗi mẫu bootstrap bỏ sót khoảng 37% số dòng, vì `(1 − 1/n)^n` tiến tới `1/e`. Chấm điểm mỗi dòng chỉ bằng những cây chưa từng thấy nó cho ta điểm **out-of-bag**, một phép validation không tốn thêm gì. Nó có cùng điểm mù với cách chia ngẫu nhiên: nếu nhiều dòng thuộc về cùng một khách hàng, chúng sẽ nhắc bài cho nhau.',
    },
    { type: 'heading', text: 'Gradient boosting: cây sau sửa lỗi cây trước' },
    {
      type: 'p',
      text: '**Gradient boosting** dựng các cây lần lượt từng cây một. Mỗi cây nhỏ mới được huấn luyện trên phần còn sai, gọi là **phần dư** (residual), và chỉ một phần câu trả lời của nó được cộng vào, theo **learning rate** (tốc độ học). Với sai số bình phương, phần dư đơn giản là nhãn trừ dự đoán. Với phân loại, nó là nhãn trừ xác suất dự đoán, tức gradient của log loss, và tên phương pháp đến từ đó.',
    },
    {
      type: 'table',
      head: ['Bốn dòng, learning rate 0,5', 'Dòng 1', 'Dòng 2', 'Dòng 3', 'Dòng 4', 'Sai số bình phương trung bình'],
      rows: [
        ['Nhãn', '10', '12', '20', '22', ''],
        ['Khởi đầu: trung bình', '16', '16', '16', '16', '26,0'],
        ['Phần dư', '-6', '-4', '4', '6', ''],
        ['Cây 1, một lần chia ở giữa', '-5', '-5', '5', '5', ''],
        ['Dự đoán sau cây 1', '13,5', '13,5', '18,5', '18,5', '7,25'],
        ['Phần dư', '-3,5', '-1,5', '1,5', '3,5', ''],
        ['Dự đoán sau cây 2', '12,25', '12,25', '19,75', '19,75', '2,56'],
      ],
    },
    {
      type: 'table',
      head: ['', 'Random forest', 'Gradient boosting'],
      rows: [
        ['Các cây', 'sâu, độc lập với nhau', 'nhỏ, mỗi cây dựng trên các cây trước'],
        ['Chủ yếu làm giảm', 'variance', 'bias'],
        ['Thêm cây', 'vô hại, chỉ chậm hơn', 'tới lúc nào đó sẽ overfitting, nên hãy dừng khi validation xấu đi (**early stopping**)'],
        ['Thiết lập', 'tốt ngay với giá trị mặc định', 'learning rate, số cây và kích thước cây đi cùng nhau và cần tinh chỉnh'],
        ['Kết quả thường gặp', 'vị trí thứ hai vững vàng mà không tốn công', 'thường là điểm cao nhất trên dữ liệu bảng, sau khi bỏ công'],
      ],
    },
    { type: 'heading', text: 'Hai mô hình không dùng cây' },
    {
      type: 'p',
      text: '**Logistic regression** (hồi quy logistic) cộng các cột lại, mỗi cột một trọng số, rồi biến tổng đó thành xác suất bằng hàm sigmoid. Trọng số đọc được trực tiếp. Nếu một cột đã chuẩn hoá có trọng số 0,8, thì tăng thêm một độ lệch chuẩn sẽ nhân **odds** (tỷ số giữa xác suất có và xác suất không) với e^0,8 = 2,23. Một người đang ở xác suất 0,20 khi đó chuyển lên 0,36. Nó huấn luyện trong vài mili giây, hầu như không overfitting khi số cột còn ít, và thường được hiệu chỉnh tốt. Nó không thấy được sự tương tác hay những chỗ uốn cong, trừ khi bạn thêm cột cho chúng.',
    },
    {
      type: 'p',
      text: '**k-nearest neighbours** (k láng giềng gần nhất) không học trước điều gì. Nó giữ mọi dòng huấn luyện, với mỗi câu hỏi thì tìm k dòng giống nhất rồi trả về tỷ lệ dương tính của chúng. Với k = 1 nó nhớ tất cả, với k lớn nó làm nhoè. Mọi thứ phụ thuộc vào việc “giống” nghĩa là gì, và ở đây thang đo quyết định.',
    },
    {
      type: 'code',
      title: 'Ai là láng giềng gần nhất của một người 27 tuổi có thu nhập 52.200?',
      code: `           tuổi  thu nhập  khoảng cách thô            chia cho độ lệch chuẩn (12 và 15.000)
Bảo         61   52.300    √(34² + 100²)   =  106     √(2,83² + 0,01²) = 2,83
Lan         26   50.000    √(1² + 2.200²)  = 2.200    √(0,08² + 0,15²) = 0,17

Ở dạng thô, thu nhập lấn át tuổi và Bảo là láng giềng. Sau khi chuẩn hoá thì là Lan.`,
    },
    { type: 'heading', text: 'Nên thử mô hình nào trước' },
    {
      type: 'table',
      head: ['Mô hình', 'Chuẩn hoá', 'Tương tác', 'Đáng chọn đầu tiên khi'],
      rows: [
        ['Logistic regression', 'có, vì phần phạt và để so sánh trọng số', 'chỉ những gì bạn thêm vào', 'có ít dòng, phải nêu được lý do, hoặc làm baseline cho phần còn lại'],
        ['k-NN', 'bắt buộc', 'có', 'ít cột và có khoảng cách tự nhiên; trả lời chậm trên bảng lớn'],
        ['Một cây đơn', 'không', 'có', 'con người phải làm theo luật trên giấy'],
        ['Random forest', 'không', 'có', 'bạn muốn kết quả vững mà gần như không phải tinh chỉnh'],
        ['Gradient boosting', 'không', 'có', 'điểm số quan trọng và có từ hàng nghìn dòng trở lên'],
      ],
    },
    {
      type: 'p',
      text: 'Thứ tự này không chỉ là sở thích. Một nghiên cứu so sánh trên 45 bộ dữ liệu bảng (Grinsztajn, Oyallon và Varoquaux, NeurIPS 2022) cho thấy các mô hình dựa trên cây vẫn đi trước mạng sâu ở mức khoảng 10.000 dòng huấn luyện, với thời gian tính ít hơn nhiều. Với các bảng nhỏ, bức tranh đang thay đổi: TabPFN, một transformer được huấn luyện trước trên hàng triệu bảng tổng hợp, báo cáo kết quả tốt hơn gradient boosting đã tinh chỉnh trên các bộ dữ liệu tới 10.000 dòng (Nature, tháng 1 năm 2025). Cả hai đều là lý do tốt để bắt đầu bằng một mô hình rẻ và một phép validation sạch, rồi để con số quyết định.',
    },
    { type: 'heading', text: 'Chuẩn bị các cột' },
    {
      type: 'list',
      items: [
        '**Chuẩn hoá thang đo (scaling).** Trừ trung bình rồi chia cho độ lệch chuẩn, cả hai chỉ tính trên các dòng huấn luyện. Cần cho logistic regression có phần phạt, k-NN, k-means và mạng nơ-ron, và vô ích với cây.',
        '**Danh mục.** One-hot encoding tạo một cột 0/1 cho mỗi giá trị và hợp với danh sách ngắn. Đánh số các giá trị từ 1 tới n là bịa ra một thứ tự, gây hại nhiều nhất cho mô hình tuyến tính và k-NN.',
        '**Danh mục có nhiều giá trị.** Target encoding thay một giá trị bằng nhãn trung bình của các dòng mang nó. Một mã bưu chính chỉ xuất hiện một lần khi đó nhận chính nhãn của mình, một chỗ rò rỉ hoàn hảo. Hãy tính mã cho mỗi dòng từ các phần khác, và kéo những giá trị hiếm về phía trung bình chung.',
        '**Giá trị thiếu.** Trước hết hãy hỏi vì sao chúng thiếu, vì chính chỗ trống có thể là tín hiệu. Điền bằng trung vị và thêm một cột “đã bị thiếu”, hoặc dùng thư viện boosting tự học ở mỗi lần chia xem chỗ trống nên đi về nhánh nào.',
      ],
    },
    { type: 'heading', text: 'Độ quan trọng của feature và những cái bẫy' },
    {
      type: 'p',
      text: 'Các thư viện đưa ra hai loại độ quan trọng. **Độ quan trọng theo impurity** cộng lại mức mỗi cột đã làm giảm độ lẫn khi các cây lớn lên. Nó có sẵn không tốn gì, nhưng được đo trên các dòng huấn luyện và ưu ái những cột có nhiều giá trị khác nhau, vì chúng có nhiều chỗ để cắt hơn. **Độ quan trọng theo hoán vị** (permutation importance) xáo trộn một cột trong các dòng validation và đo xem điểm tụt bao nhiêu. Trong dữ liệu khách hàng của toà nhà này có một cột hoàn toàn ngẫu nhiên. Trong một rừng 60 cây, nó chiếm 17% mức giảm độ lẫn, còn xáo trộn nó thì điểm validation thay đổi chưa tới 0,01.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Điều mà độ quan trọng không nói',
      text: 'Nếu hai cột mang cùng thông tin, xáo trộn một cột gần như không gây hại, vì mô hình đọc cột kia. Khi đó cả hai trông đều không quan trọng. Và không độ quan trọng nào là nguyên nhân. Một cột có thể dự đoán được việc huỷ dịch vụ mà khi bạn thay đổi nó, chẳng ai ở lại lâu hơn. Muốn biết một hành động có tác dụng gì, bạn cần một thí nghiệm. Độ quan trọng cao cũng là dấu hiệu đầu tiên của rò rỉ: khi một cột gánh gần như tất cả, hãy hỏi nó được ghi vào lúc nào.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Một ngày đầu hợp lý với bảng dữ liệu mới',
      text: 'Baseline, rồi logistic regression, rồi gradient boosting với thiết lập mặc định và early stopping, tất cả trên cùng các phần chia. Nếu boosting chỉ hơn đường thẳng chút ít, hãy giữ đường thẳng. Nếu nó hơn hẳn, có những tương tác đáng để tìm hiểu. Sau đó, một cột mới mang thông tin thật thường đem lại nhiều hơn một tuần tinh chỉnh nữa.',
    },
  ],
  check: [
    {
      question: 'Một nhóm 10 dòng có 5 dương tính. Một vị trí cắt đưa 4 dòng với 4 dương tính sang trái và 6 dòng với 1 dương tính sang phải. Độ lẫn còn lại là bao nhiêu?',
      options: [
        '0,50, vì vẫn còn một nửa số dòng là dương tính',
        '0,14, vì hai nhánh được tính ngang nhau',
        '0,00, vì nhánh trái đã thuần nhất',
        '0,17, tức 4/10 × 0 + 6/10 × 0,278',
      ],
      answer: 3,
      explanation: 'Nhánh trái thuần nhất nên độ lẫn bằng 0. Nhánh phải có 1 − (1/6)² − (5/6)² = 0,278. Mỗi nhánh được tính theo tỷ lệ số dòng của nó, cho ra 0,167.',
    },
    {
      question: 'Một rừng có 100 cây và overfitting rõ rệt. Thay đổi nào ít có khả năng giúp ích nhất?',
      options: [
        'Huấn luyện 1.000 cây thay vì 100',
        'Yêu cầu ít nhất 20 dòng trong mỗi lá',
        'Bỏ các cột không mang tín hiệu',
        'Thu thập thêm dòng huấn luyện',
      ],
      answer: 0,
      explanation: 'Thêm cây chỉ đẩy trung bình tới gần giới hạn của nó hơn. Việc đó không gây ra mà cũng không chữa được overfitting. Lá lớn hơn, ít cột vô dụng hơn và nhiều dòng hơn mới thay đổi điều mà từng cây học được.',
    },
    {
      question: 'Cây thứ ba của một mô hình gradient boosting học từ cái gì?',
      options: [
        'Một mẫu dòng ngẫu nhiên mới với nhãn gốc của chúng',
        'Những dòng mà hai cây đầu xếp vào các lá lớn nhất',
        'Phần còn thiếu giữa nhãn và tổng dự đoán hiện tại',
        'Trung bình các dự đoán của hai cây đầu tiên',
      ],
      answer: 2,
      explanation: 'Mỗi cây được khớp với phần dư, nói tổng quát là với gradient âm của loss tại dự đoán hiện tại. Các cây độc lập trên những mẫu mới với nhãn gốc là công thức của random forest.',
    },
    {
      question: 'Bạn ghi thu nhập theo nghìn thay vì theo từng đồng rồi huấn luyện lại với cùng thiết lập. Dự đoán của ai có thể thay đổi?',
      options: [
        'Của cây quyết định và random forest',
        'Của k-NN trên các cột chưa chuẩn hoá',
        'Của mọi mô hình, vì dữ liệu đã khác',
        'Không của mô hình nào, vì thông tin vẫn thế',
      ],
      answer: 1,
      explanation: 'k-NN đo khoảng cách, và khi con số nhỏ đi thì thu nhập mất bớt ảnh hưởng lên khoảng cách. Cây chỉ dùng thứ tự của các giá trị, mà thứ tự thì không đổi. Nếu k-NN chuẩn hoá các cột trước, câu trả lời của nó cũng không đổi.',
    },
    {
      question: 'Độ quan trọng theo impurity xếp cột mã số khách hàng ở vị trí thứ hai. Độ quan trọng theo hoán vị trên các dòng validation cho nó bằng không. Cách hiểu nào đúng nhất?',
      options: [
        'Kết quả hoán vị sai, vì nó dùng ít dòng hơn',
        'Cột này quan trọng, nhưng chỉ với khách hàng cũ',
        'Nên lấy trung bình hai con số để có thứ hạng ổn định',
        'Các cây đã dùng vô số giá trị của nó để khớp các dòng huấn luyện, và chẳng điều gì trong đó còn đúng trên dòng mới',
      ],
      answer: 3,
      explanation: 'Một con số mà mỗi người một khác thì có chỗ cắt cho mọi chuyện tình cờ, nên nó gom được mức giảm độ lẫn khi huấn luyện. Trên những dòng mô hình chưa thấy, nó chẳng làm được gì. Hãy bỏ nó ra và kiểm tra xem điểm có giữ nguyên không.',
    },
    {
      question: 'Trên dữ liệu của bạn, logistic regression đạt ROC-AUC 0,71, gradient boosting 0,83, trong cùng một cross-validation. Khoảng cách này gợi ý điều gì?',
      options: [
        'Tác dụng của vài cột phụ thuộc vào cột khác hoặc uốn cong, điều mà một tổng có trọng số không diễn tả được',
        'Logistic regression bị overfitting, nên cần tăng phần phạt của nó',
        'Mô hình boosting hẳn đã thấy các dòng validation',
        'Các lớp quá hiếm nên logistic regression không chạy được',
      ],
      answer: 0,
      explanation: 'Một đường thẳng thua kém trên cùng các phần chia là dấu hiệu của bias. Hãy tìm sự tương tác trong các cây, rồi bạn có thể giữ boosting hoặc thêm cột kết hợp vào mô hình đơn giản. Rò rỉ thường sẽ nâng điểm của cả hai.',
    },
  ],
};
