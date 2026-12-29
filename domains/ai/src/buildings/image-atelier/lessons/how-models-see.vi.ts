import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một bức ảnh là một khối số' },
    {
      type: 'p',
      text: 'Một ảnh màu 224×224 pixel là ba bảng giá trị độ sáng, mỗi bảng cho một màu đỏ, xanh lá và xanh dương: 224 × 224 × 3 = 150.528 con số. File ảnh lưu chúng dưới dạng số nguyên từ 0 tới 255. Mạng nơ-ron nhận chúng sau khi đã co về một khoảng, chẳng hạn từ 0 tới 1, rồi dịch và chia sao cho mỗi màu có trung bình gần 0. Một khối số như vậy gọi là **tensor**. Quy ước của nó rất quan trọng: có thư viện đặt màu lên đầu, có thư viện đặt màu ở cuối, có nơi đọc xanh dương trước đỏ. Mô hình nhận sai thứ tự sẽ không báo lỗi. Nó vẫn trả lời, chỉ là kém hơn.',
    },
    {
      type: 'p',
      text: 'Mạng đơn giản nhất sẽ nối mọi nơ-ron với mọi pixel. Chỉ với 1.000 nơ-ron ở lớp đầu đã là 150 triệu trọng số, mà mạng còn không biết hai pixel nào nằm cạnh nhau. Nó phải học cái cốc ở góc trên bên trái và cái cốc ở giữa ảnh như hai thứ không liên quan. **Tích chập** (convolution) giải quyết cả hai vấn đề bằng một ý tưởng: chỉ nhìn vào một cửa sổ nhỏ, và dùng cùng một bộ trọng số ở mọi vị trí.',
    },
    { type: 'heading', text: 'Tính tích chập bằng tay' },
    {
      type: 'p',
      text: '**Kernel** là một bảng trọng số nhỏ, thường là 3×3. Ta đặt nó lên ảnh, nhân mỗi trọng số với pixel nằm dưới nó, rồi cộng các tích lại cùng với một bias (hằng số cộng thêm). Kết quả là một con số cho vị trí này. Sau đó kernel dịch đi một pixel. Tất cả kết quả gộp lại thành một bức ảnh mới gọi là **feature map** (bản đồ đặc trưng), cho biết mẫu của kernel xuất hiện ở đâu trong ảnh.',
    },
    {
      type: 'code',
      title: 'Một vị trí của kernel 3×3',
      code: `cửa sổ             kernel            tích
20   20   90       −1    0    1       −20    0    90
20   90   90       −2    0    2       −40    0   180
20   90   90       −1    0    1       −20    0    90

tổng  = (90 + 180 + 90) − (20 + 40 + 20)       = 280
+ bias bằng −100                               = 180
ReLU  = max(0, 180)                            = 180   "bên phải sáng hơn"

mọi pixel sáng thêm 50:   (140 + 280 + 140) − (70 + 140 + 70) = 280   không đổi
mọi pixel sáng gấp đôi:                                         560   gấp đôi`,
    },
    {
      type: 'p',
      text: 'Chín trọng số cộng lại bằng 0, nên một lượng ánh sáng cộng thêm đều khắp sẽ triệt tiêu. Còn khi ánh sáng tăng gấp đôi thì câu trả lời vẫn tăng gấp đôi. Trong mạng đã huấn luyện, không ai chọn các trọng số này: chúng khởi đầu là số ngẫu nhiên và được học bằng gradient descent (đi từng bước nhỏ theo hướng làm loss giảm), như mọi trọng số khác. Các lớp đầu thường học được cạnh, tương phản màu và kết cấu đơn giản, các lớp sau ghép chúng thành góc, hoa văn và bộ phận của vật thể.',
    },
    { type: 'heading', text: 'Kích thước, padding và stride' },
    {
      type: 'p',
      text: 'Ba con số quyết định kích thước của feature map. **Padding** thêm một viền số 0 quanh ảnh để kernel có thể đặt tâm vào cả pixel ở mép. **Stride** là độ dài mỗi bước dịch. Với cạnh ảnh `n`, cạnh kernel `k`, padding `p` và stride `s`, map có `⌊(n + 2p − k) / s⌋ + 1` con số dọc theo cạnh đó. Kernel luôn xuyên qua mọi kênh (channel) của đầu vào, nên số trọng số của nó là `k × k × số kênh + 1`.',
    },
    {
      type: 'code',
      title: 'Một lớp đầu có thật: 64 kernel, 7×7, stride 2, padding 3',
      code: `đầu vào          224 × 224 × 3
cạnh             ⌊(224 + 6 − 7) / 2⌋ + 1 = ⌊111.5⌋ + 1 = 112
đầu ra           112 × 112 × 64

trọng số         64 × (7 × 7 × 3 + 1)           =           9,472
phép nhân        112 × 112 × 64 × (7 × 7 × 3)   =     118,013,952

lớp nối đầy đủ với cùng đầu vào và đầu ra:
trọng số         150,528 × 802,816              = 120,846,286,848`,
    },
    {
      type: 'p',
      text: 'Ít trọng số không có nghĩa là ít việc: vẫn 9.472 con số đó, mỗi số được dùng hơn mười nghìn lần. **Pooling** thu nhỏ map mà không cần trọng số nào. Max pooling với cửa sổ 2×2 giữ số lớn nhất trong bốn số cạnh nhau và giảm mỗi cạnh còn một nửa. Thứ nó đánh mất là vị trí chính xác. Khi ảnh dịch đi một pixel, feature map cũng dịch theo; tính chất này của tích chập gọi là **equivariance** (đẳng biến). Pooling biến nó thành một mức dung sai có giới hạn: một số giá trị sau pooling giữ nguyên, một số khác thì không.',
    },
    { type: 'heading', text: 'Phác thảo một mạng tích chập' },
    {
      type: 'p',
      text: 'Các lớp như vậy được xếp chồng lên nhau. Đây là một mạng nhỏ cho ảnh màu 32×32 pixel và mười lớp phân loại. Vùng nhìn là phần của bức ảnh mà một con số phụ thuộc vào.',
    },
    {
      type: 'table',
      head: ['Lớp mạng', 'Đầu ra', 'Số phải học', 'Vùng nhìn'],
      rows: [
        ['Tích chập 3×3, 16 kernel, padding 1', '32 × 32 × 16', '448', '3 × 3'],
        ['Tích chập 3×3, 16 kernel, padding 1', '32 × 32 × 16', '2.320', '5 × 5'],
        ['Max pooling 2×2', '16 × 16 × 16', '0', '6 × 6'],
        ['Tích chập 3×3, 32 kernel, padding 1', '16 × 16 × 32', '4.640', '10 × 10'],
        ['Tích chập 3×3, 32 kernel, padding 1', '16 × 16 × 32', '9.248', '14 × 14'],
        ['Max pooling 2×2', '8 × 8 × 32', '0', '16 × 16'],
        ['Tích chập 3×3, 64 kernel, padding 1', '8 × 8 × 64', '18.496', '24 × 24'],
        ['Trung bình trên từng map', '64', '0', 'cả bức ảnh'],
        ['Lớp tuyến tính và softmax', '10', '650', 'cả bức ảnh'],
      ],
    },
    {
      type: 'p',
      text: 'Cột cuối là **receptive field** (vùng nhìn). Một kernel 3×3 đơn lẻ không phân biệt được nét dài với nét ngắn, vì nó không bao giờ thấy quá ba pixel của nét. Càng nhiều lớp thì vùng nhìn càng rộng, và mỗi lần pooling làm tốc độ mở rộng tăng gấp đôi. Cả mạng này có 35.802 trọng số. Những mạng lớn hơn thêm hai thứ giúp huấn luyện được ở độ sâu lớn: chuẩn hoá, giữ cho các con số của mỗi lớp nằm trong một khoảng ổn định, và **residual connection** (đường nối tắt), cộng đầu vào của một khối vào đầu ra của nó, để gradient có đường ngắn quay về. Xưởng Nơ-ron cho thấy điều gì xảy ra khi thiếu chúng.',
    },
    { type: 'heading', text: 'Vision transformer: mảnh ảnh thay cho cửa sổ' },
    {
      type: 'p',
      text: '**Vision transformer** (ViT) cắt ảnh thành các ô vuông, chẳng hạn 16×16 pixel, gọi là **patch**, và coi mỗi ô như một token của văn bản. Ảnh 224×224 cho 14 × 14 = 196 patch. Mỗi patch chứa 16 × 16 × 3 = 768 con số, được một ma trận học được biến thành embedding (vector đại diện). Một vector vị trí cũng do học mà có được cộng vào, vì bản thân attention không biết patch đến từ đâu. Từ đó trở đi, nó là transformer mà Lõi LLM mô tả, chỉ khác là các patch được nhìn mọi patch khác theo cả hai chiều. Cái giá của patch nhỏ rất dốc: với ô 8×8 sẽ có 784 token, gấp bốn lần, và attention phải so khoảng mười sáu lần số cặp.',
    },
    {
      type: 'table',
      head: ['', 'Mạng tích chập', 'Vision transformer'],
      rows: [
        ['Giả định có sẵn', 'pixel cạnh nhau thì liên quan với nhau, và một mẫu mang cùng ý nghĩa ở mọi nơi', 'hầu như không có; mạng học từ dữ liệu xem cái gì đi với cái gì'],
        ['Vùng nhìn', 'rộng dần qua từng lớp', 'cả bức ảnh ngay từ lớp đầu'],
        ['Khi có ít dữ liệu', 'thường là lựa chọn tốt hơn', 'cần huấn luyện trước hoặc augmentation mạnh'],
        ['Ảnh lớn hơn', 'khối lượng tính tăng theo số pixel', 'attention tăng theo bình phương số patch'],
        ['Nơi thường dùng', 'điện thoại, camera, phát hiện vật thể thời gian thực', 'bộ mã hoá lớn được huấn luyện trước, mô hình kết hợp ảnh và văn bản'],
      ],
    },
    { type: 'heading', text: 'Ít dữ liệu: augmentation và transfer learning' },
    {
      type: 'p',
      text: '**Augmentation** (tăng cường dữ liệu) cho mạng xem các bản biến đổi của ảnh huấn luyện: dịch đi, cắt bớt, lật gương, tối hơn, nhiễu hơn. Mỗi phép biến đổi là một lời khẳng định về thế giới: “điều này không làm đổi câu trả lời”. Nếu lời khẳng định sai, nó gây hại. Con mèo lật gương vẫn là con mèo, nhưng mũi tên sang trái lật gương lại thành mũi tên sang phải, và số 6 quay ngược thành số 9. Chỉ biến đổi ảnh huấn luyện, không bao giờ biến đổi tập kiểm tra, và hãy chọn những thay đổi mà người dùng của bạn thực sự gây ra.',
    },
    {
      type: 'p',
      text: '**Transfer learning** (học chuyển giao) bắt đầu từ một mạng đã được huấn luyện trên hàng triệu ảnh khác. Các lớp đầu của nó đã biết cạnh, kết cấu và hình dạng. Hãy bỏ lớp cuối, giữ cố định mọi thứ còn lại, rồi huấn luyện một lớp tuyến tính mới cho các lớp của bạn: vài trăm ảnh có nhãn có thể đã đủ cho kết quả đầu tiên. Nếu kết quả chững lại, hãy mở khoá các lớp phía trên và học tiếp với learning rate nhỏ hơn mười tới một trăm lần. Chuẩn bị ảnh đúng y như lần huấn luyện gốc, cùng kích thước, thứ tự màu, trung bình và độ trải. Lò Tinh chỉnh nói kỹ về fine-tuning.',
    },
    { type: 'heading', text: 'Nó nằm ở đâu? Khung và mặt nạ' },
    {
      type: 'p',
      text: '**Phân loại** (classification) cho một câu trả lời cho cả bức ảnh. **Phát hiện vật thể** (detection) trả về một danh sách khung, mỗi khung có lớp và độ tin cậy. **Phân đoạn** (segmentation) gán lớp cho từng pixel. Để chấm một khung hay một mặt nạ, ta so nó với cái mà con người đã vẽ, bằng **intersection over union** (IoU): phần diện tích chung chia cho phần diện tích mà ít nhất một trong hai phủ lên.',
    },
    {
      type: 'code',
      title: 'IoU của hai khung, ghi theo trái, trên, phải, dưới',
      code: `người vẽ             20  30  120  110     diện tích 100 × 80 = 8,000
mô hình tìm ra       50  50  140  130     diện tích  90 × 80 = 7,200

phần chung           50  50  120  110     diện tích  70 × 60 = 4,200
phần hợp             8,000 + 7,200 − 4,200                   = 11,000

IoU  = 4,200 / 11,000            = 0.38    trượt với ngưỡng 0.5 thường dùng
Dice = 2 × 4,200 / 15,200        = 0.55    điểm số phổ biến còn lại cho mặt nạ`,
    },
    {
      type: 'p',
      text: 'Bộ phát hiện còn phải quyết định cần chắc chắn tới đâu thì mới báo một khung. Để chấm nó ở mọi mức cùng lúc, hãy xếp các khung theo độ tin cậy rồi đi dần xuống. Trong ví dụ này, ảnh kiểm tra có ba vật thể thuộc một lớp, và bộ phát hiện đã đề xuất năm khung.',
    },
    {
      type: 'table',
      head: ['Độ tin cậy', 'IoU trên 0,5?', 'Precision tới đây', 'Recall tới đây'],
      rows: [
        ['0,95', 'có', '1 / 1 = 1,00', '1 / 3'],
        ['0,90', 'không', '1 / 2 = 0,50', '1 / 3'],
        ['0,80', 'có', '2 / 3 = 0,67', '2 / 3'],
        ['0,60', 'có', '3 / 4 = 0,75', '3 / 3'],
        ['0,50', 'không', '3 / 5 = 0,60', '3 / 3'],
      ],
    },
    {
      type: 'p',
      text: '**Precision** là tỷ lệ khung đúng trong số khung đã đưa ra tới lúc đó, **recall** là tỷ lệ vật thể đã được tìm thấy. Ở mỗi mức recall, lấy precision tốt nhất đạt được tại mức đó hoặc cao hơn: 1,00, 0,75 và 0,75. Trung bình của chúng, 0,83, là **average precision** (AP) của lớp này. **mAP** là trung bình của AP trên mọi lớp, và benchmark COCO còn lấy trung bình trên các ngưỡng IoU từ 0,50 tới 0,95, nhờ đó thưởng cho khung khít. Chỉ so sánh được hai con số mAP nếu cả hai nói rõ đã dùng ngưỡng nào. Bộ phát hiện hay đề xuất cùng một vật nhiều lần, nên người ta giữ khung tốt nhất và bỏ những khung chồng nhiều lên nó (**non-maximum suppression**). Đặt ngưỡng đó quá chặt thì hai người đứng sát nhau sẽ thành một.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Bộ phân loại không có từ nào cho “không phải cái nào cả”',
      text: 'Softmax chia 100% cho các lớp mà nó biết. Đưa cho bộ phân loại biển báo một tấm ảnh bữa trưa của bạn, nó vẫn sẽ gọi tên một biển báo, thường với độ tin cậy cao. Hãy thêm một lớp cho mọi thứ còn lại, hoặc từ chối những câu trả lời dưới một ngưỡng mà bạn đã đo trên các ảnh không phù hợp. Bản thân xác suất cũng thường quá cao, nên hãy đối chiếu nó với tỷ lệ trả lời đúng trước khi để nó quyết định điều gì.',
    },
    { type: 'heading', text: 'Trong thực tế' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Xem một trăm tấm ảnh của bạn trước khi huấn luyện bất cứ thứ gì. Nhãn sai, ảnh trùng và phông nền lạ dễ nhìn ra hơn là dễ gỡ lỗi.',
        'Chia dữ liệu theo nguồn, không theo từng ảnh. Mười tấm ảnh của cùng một linh kiện, cùng một bệnh nhân hay cùng một buổi chiều phải nằm về cùng một phía.',
        'Bắt đầu từ một mạng đã huấn luyện trước với lớp cuối mới, và ghi lại kết quả làm mốc so sánh.',
        'Viết phần chuẩn bị ảnh đúng một lần, và dùng cùng đoạn mã đó khi huấn luyện, khi kiểm tra và khi vận hành.',
        'Đọc kết quả theo nhóm: camera, ánh sáng, kích thước vật thể, lớp hiếm. Trung bình 97% có thể che giấu một lớp không bao giờ được nhận ra.',
        'Thu thập những ảnh bị sai khi vận hành. Đó là dữ liệu huấn luyện quý nhất mà bạn có thể có.',
      ],
    },
  ],
  check: [
    {
      question: 'Một lớp có 32 kernel 5×5, stride 1, padding 2, nhận đầu vào 64 × 64 × 16. Đầu ra và số trọng số của nó, tính cả bias, là bao nhiêu?',
      options: ['60 × 60 × 32 và 12.832 trọng số', '64 × 64 × 32 và 832 trọng số', '64 × 64 × 32 và 12.832 trọng số', '64 × 64 × 512 và 12.800 trọng số'],
      answer: 2,
      explanation: 'Dọc theo mỗi cạnh có (64 + 4 − 5) / 1 + 1 = 64 vị trí. Mỗi kernel xuyên qua cả 16 kênh: 5 × 5 × 16 + 1 = 401 trọng số, nhân 32 kernel là 12.832. Con số 832 quên mất các kênh, còn 60 quên mất padding.',
    },
    {
      question: 'Vì sao một lớp tích chập cần ít trọng số hơn hẳn một lớp nối đầy đủ có cùng đầu vào và đầu ra?',
      options: [
        'Nó dùng cùng một bộ trọng số nhỏ ở mọi vị trí và chỉ nối mỗi đầu ra với một cửa sổ nhỏ',
        'Nó lưu trọng số bằng ít bit hơn, vì giá trị độ sáng không cần độ chính xác cao',
        'Nó bỏ màu ở bước đầu tiên rồi thêm màu trở lại ở lớp cuối cùng',
        'Nó chỉ tính cách một vị trí lấy một vị trí, nên một nửa số kết nối biến mất',
      ],
      answer: 0,
      explanation: 'Cửa sổ nhỏ và trọng số dùng chung là hai khoản tiết kiệm. Chúng cũng mang một giả định hợp với ảnh: một mẫu đáng tìm dù nằm ở đâu. Stride làm đổi số lượng đầu ra, không làm đổi số trọng số.',
    },
    {
      question: 'Bạn huấn luyện bộ phân loại biển báo có mũi tên sang trái và sang phải. Phép augmentation nào là sai lầm?',
      options: [
        'Làm ảnh tối đi hoặc sáng lên tới một phần ba',
        'Dịch biển báo đi vài pixel theo hướng bất kỳ',
        'Thêm một chút nhiễu như một camera rẻ tiền tạo ra',
        'Lật gương trái phải một nửa số ảnh mà giữ nguyên nhãn',
      ],
      answer: 3,
      explanation: 'Lật gương biến lớp này thành lớp kia trong khi nhãn giữ nguyên, nên mạng được dạy rằng hai mũi tên là một. Ba phép còn lại mô phỏng những thay đổi có thật và không đụng tới ý nghĩa.',
    },
    {
      question: 'Hai khung 60 × 60 pixel chồng lên nhau một vùng 40 × 60 pixel. IoU của chúng là bao nhiêu?',
      options: ['0,33, vì 2.400 / 7.200', '0,50, vì 2.400 / 4.800', '0,67, vì 2.400 / 3.600', '0,80, vì 4.800 / 6.000'],
      answer: 1,
      explanation: 'Phần hợp là 3.600 + 3.600 − 2.400 = 4.800, nên IoU là 0,50. Chia cho tổng hai diện tích thì tính phần chung hai lần, còn chia cho một khung thì bỏ qua khung kia.',
    },
    {
      question: 'Một vision transformer xử lý ảnh 224 × 224 pixel với patch 16 × 16. Bạn chuyển sang patch 8 × 8 để bắt được chi tiết nhỏ. Chi phí của attention thay đổi thế nào?',
      options: [
        'Tăng gấp đôi, vì mỗi cạnh giờ có gấp đôi số patch',
        'Giữ nguyên, vì số pixel không thay đổi',
        'Giảm còn một phần tư, vì mỗi patch chỉ chứa một phần tư số pixel',
        'Tăng khoảng mười sáu lần: số token gấp bốn, và token nào cũng được so với mọi token khác',
      ],
      answer: 3,
      explanation: 'Số patch tăng từ 196 lên 784, mà attention so từng cặp, nên khối lượng tính tăng theo bình phương: 4² = 16. Vì vậy các mô hình dùng patch mịn hoặc ảnh lớn phải chia cửa sổ, gộp patch, hoặc trả giá bằng thời gian và bộ nhớ.',
    },
    {
      question: 'Một mạng chỉ có một lớp tích chập 3×3 rồi lấy số lớn nhất trên cả map thì không phân biệt được nét dài 9 pixel với nét dài 3 pixel. Nó thiếu gì?',
      options: [
        'Nhiều kernel hơn trong cùng lớp đó, để chúng có thể bỏ phiếu',
        'Receptive field rộng hơn, nhờ thêm lớp hoặc pooling, nhìn thấy cùng lúc hơn ba pixel của nét',
        'Padding, vì hai đầu nét bị cắt mất ở rìa ảnh',
        'Nhiều ảnh huấn luyện hơn, để kernel học được nét dài trông thế nào',
      ],
      answer: 1,
      explanation: 'Mỗi con số của map được tính từ ba pixel của nét, và số mạnh nhất trong đó giống nhau ở cả hai nét. Không trọng số nào và không lượng dữ liệu nào thay đổi được điều này. Một lớp thứ hai nhìn vào nhiều con số ấy cùng lúc thì được.',
    },
  ],
};
