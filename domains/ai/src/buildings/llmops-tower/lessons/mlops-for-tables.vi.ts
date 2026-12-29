import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Mô hình chỉ là phần nhỏ' },
    {
      type: 'p',
      text: 'Phần lớn mô hình trong các công ty không phải mô hình ngôn ngữ. Chúng làm việc trên bảng dữ liệu: khách này có rời đi không, đơn này có phải gian lận không, ngày mai bán được bao nhiêu ổ bánh. Huấn luyện một mô hình mất vài phút. Giữ cho nó đúng suốt nhiều năm thì cần mọi thứ xung quanh: dữ liệu chảy vào, các đặc trưng (feature) tính từ đó, các phiên bản, các bước kiểm tra, đường quay về. Công việc này gọi là **MLOps**. Nó khác việc vận hành phần mềm bình thường trước hết ở một điểm: mô hình có thể trở nên sai dù không ai sửa một dòng code nào, vì thế giới mà nó mô tả đã thay đổi.',
    },
    {
      type: 'stack',
      title: 'Vòng đời của một mô hình, từ dưới lên',
      layers: [
        { label: 'Dữ liệu thô', detail: 'đơn hàng, lượt bấm, cảm biến, kèm thời điểm mà mỗi dữ kiện được biết tới', tone: 'muted' },
        { label: 'Đặc trưng', detail: 'các con số cho từng trường hợp, tính theo cùng một cách khi huấn luyện và khi dùng', tone: 'primary' },
        { label: 'Huấn luyện và kiểm thử', detail: 'một bản chụp dữ liệu cố định, một phiên bản code cố định, kiểm thử trên các tuần sau đó', tone: 'primary' },
        { label: 'Registry', detail: 'mọi mô hình đã huấn luyện, kèm nguồn gốc, kết quả và trạng thái', tone: 'accent' },
        { label: 'Phục vụ', detail: 'mỗi đêm cho tất cả, hoặc đúng lúc có yêu cầu', tone: 'accent' },
        { label: 'Theo dõi', detail: 'đầu vào thì ngay lập tức, kết quả thì khi đã biết; rồi quay lại phần đặc trưng', tone: 'warn' },
      ],
    },
    { type: 'heading', text: 'Cùng một đặc trưng, tính hai lần' },
    {
      type: 'p',
      text: 'Lỗi thường gặp nhất của một mô hình mới là **training/serving skew** (lệch giữa huấn luyện và phục vụ): một đặc trưng có giá trị khi chạy thật khác với khi huấn luyện. Nó nảy sinh vì hai bên thường được tính bằng hai chương trình khác nhau, một câu truy vấn trên kho dữ liệu để huấn luyện và vài dòng code trong dịch vụ để dùng. Chúng làm tròn khác nhau, xử lý giá trị thiếu khác nhau, hoặc nhìn vào một thời điểm khác nhau. Khi đó mô hình làm tốt trong mọi bài kiểm thử và làm kém ngay từ ngày đầu tiên.',
    },
    {
      type: 'code',
      title: '“Số đơn trong 30 ngày qua”, cho một đơn lúc 14:00 ngày 10 tháng 3',
      code: `truy vấn huấn luyện, chạy vào tháng 6
  WHERE order_day BETWEEN '2026-02-08' AND '2026-03-10'      -> 3
  nó đếm cả chính đơn này và một đơn lúc 19:00 cùng tối hôm đó

khi chạy thật, lúc 14:00 ngày 10 tháng 3
  mọi đơn đã tồn tại vào thời điểm đó                        -> 1

đúng cho việc huấn luyện
  WHERE order_time <  '2026-03-10 14:00'
    AND order_time >= '2026-02-08 14:00'                     -> 1`,
    },
    {
      type: 'p',
      text: 'Câu truy vấn đầu tiên còn chứa lỗi tệ hơn trong hai lỗi: nó nhìn vào tương lai. Đặc trưng để huấn luyện phải được tính **theo đúng thời điểm ra quyết định**, không có gì được biết sau đó. Ba thói quen ngăn được phần lớn chuyện này. Dùng chung một đoạn code cho cả hai phía, hoặc một **feature store**, dịch vụ giữ các giá trị cho huấn luyện và cho sử dụng từ cùng một định nghĩa. Hoặc ghi lại những đặc trưng mà dịch vụ đã thật sự dùng rồi huấn luyện trên bản ghi đó. Và so hai phía thường xuyên: lấy một trăm trường hợp từ dịch vụ, tính lại đặc trưng của chúng bằng code huấn luyện, rồi đếm số chỗ khác nhau. Con số mong đợi là không.',
    },
    { type: 'heading', text: 'Mô hình nào cũng có giấy khai sinh' },
    {
      type: 'p',
      text: '**Model registry** là danh sách mọi mô hình đã huấn luyện, kèm mọi thứ cần để dựng lại hoặc hiểu được từng mô hình về sau. Công dụng quan trọng nhất của nó không hề hào nhoáng: khi có chuyện, nó cho biết mô hình nào đang chạy, từ lúc nào, trước đó là mô hình nào, và biến việc quay về thành chuyện một phút. Điều này chỉ được khi mô hình cũ vẫn nhận các đặc trưng của hôm nay, nên hãy đánh phiên bản cho đặc trưng và mô hình cùng nhau.',
    },
    {
      type: 'code',
      title: 'Một mục trong registry',
      code: `model:      order-fraud 14
state:      đang chạy từ 2026-11-03, trước đó: 13
code:       commit 8c1f2ab, thư viện được ghim trong requirements.lock
data:       đơn hàng 2026-06-29 tới 2026-09-20, bản chụp s-0931, 48,000 dòng
features:   order-features v7 (amount, account_age, distance, new_device)
seed:       20261103
test:       tuần 2026-09-21 tới 2026-10-11: bắt 51% gian lận với 210 lượt xem lại mỗi tuần
compared:   phiên bản 13 trên cùng các tuần đó: 47%
approved:   nhóm rủi ro, 2026-11-02`,
    },
    {
      type: 'table',
      head: ['', 'Batch: mọi trường hợp, mỗi đêm', 'Online: đúng lúc có yêu cầu'],
      rows: [
        ['Hợp với', 'khách có khả năng rời đi, nhu cầu ngày mai', 'gian lận lúc thanh toán, xếp hạng kết quả tìm kiếm'],
        ['Đặc trưng', 'từ kho dữ liệu, đầy đủ', 'một phần từ chính yêu cầu, trong vài mili giây'],
        ['Khi hỏng', 'vẫn còn kết quả của hôm qua', 'cần có luật cho trường hợp không có mô hình'],
        ['Lỗi điển hình', 'việc chạy đêm chỉ xử lý một nửa dữ liệu mà không ai hay', 'skew, và một đặc trưng bị thiếu được lặng lẽ thay bằng 0'],
      ],
    },
    { type: 'heading', text: 'Drift, và một con số nói gì về nó' },
    {
      type: 'p',
      text: 'Chữ **drift** (trôi) gom chung những chuyện rất khác nhau. Đầu vào có thể dịch chuyển: nhiều khách trẻ hơn, đơn lớn hơn trong đợt giảm giá. Mô hình thường vẫn xử lý được, vì nó đã biết những trường hợp như vậy. Quan hệ giữa đầu vào và kết quả có thể thay đổi, gọi là **concept drift**: cùng một đơn, mùa xuân thì vô hại, mùa thu lại là gian lận. Khi đó mô hình sai. Và khá thường xuyên, thế giới chẳng có gì thay đổi cả; một hệ thống phía trước đã ngừng điền một trường. Thao trường Evaluation đã cho thấy phiên bản của chuyện này ở mô hình ngôn ngữ. Với bảng dữ liệu, có một thước đo được dùng rộng rãi cho sự dịch chuyển của một đầu vào, đó là **population stability index**, viết tắt PSI.',
    },
    {
      type: 'code',
      title: 'Tính tay PSI: năm khoảng, mỗi khoảng chứa một phần năm dữ liệu huấn luyện',
      code: `PSI = Σ (nay − xưa) × ln(nay / xưa)

tuổi tài khoản     xưa     nay     nay − xưa    ln(nay/xưa)    tích
tới 90 ngày        0.20    0.15     −0.05         −0.2877       0.0144
tới 220            0.20    0.18     −0.02         −0.1054       0.0021
tới 400            0.20    0.20      0.00          0.0000       0.0000
tới 800            0.20    0.22     +0.02         +0.0953       0.0019
trên 800           0.20    0.25     +0.05         +0.2231       0.0112
                                                         PSI  = 0.0296

cũng trường đó, khi 40% số đơn tới với giá trị 0
tới 90 ngày        0.20    0.52     +0.32         +0.9555       0.3058
mỗi khoảng còn lại 0.20    0.12     −0.08         −0.5108       0.0409 (bốn lần)
                                                         PSI  = 0.4692`,
    },
    {
      type: 'p',
      text: 'Tích nào cũng dương hoặc bằng không, dù khoảng đó tăng hay giảm, nên các dịch chuyển không thể triệt tiêu nhau. Theo quy tắc kinh nghiệm phổ biến, giá trị dưới 0,10 là yên ổn và trên 0,25 là dịch chuyển rõ rệt. Quy tắc này đến từ thực hành, không từ một lý thuyết nào. Giá trị phụ thuộc vào số khoảng và lượng dữ liệu: với mười khoảng và 200 trường hợp mỗi bên, riêng ngẫu nhiên đã tạo ra khoảng 9 × (1/200 + 1/200) = 0,09; với 4.000 trường hợp mỗi bên thì là 0,005. Hãy tìm ngưỡng của riêng bạn bằng cách tính PSI cho những tuần yên ổn trong quá khứ.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'PSI nhìn đầu vào, không nhìn sự thật',
      text: 'Giá trị cao có thể vô hại, và khi có concept drift, nó có thể vẫn thấp trong khi mô hình mỗi tuần một tệ hơn. Mô hình còn đúng hay không thì chỉ kết quả mới cho biết, mà kết quả tới muộn: gian lận sau vài tuần, khách rời đi sau vài tháng. Hãy theo dõi đầu vào vì nó nhanh, và kết quả vì nó thật. Ở nơi kết quả tới rất muộn, hãy nhờ người chấm một mẫu nhỏ mỗi tuần.',
    },
    { type: 'heading', text: 'Khi nào thì huấn luyện lại' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Sửa trước khi huấn luyện.** Nếu một trường ở phía trước đang hỏng, mô hình mới sẽ học luôn cái hỏng. Trước hết hãy tìm nguyên nhân trong pipeline: một cú nhảy đột ngột, một giá trị duy nhất, chỉ một nguồn.',
        '**Theo lịch**, khi thế giới thay đổi đều đặn và huấn luyện rẻ: mỗi tháng một lần, luôn với cùng một bài kiểm thử. Đơn giản, và nó âm thầm xử lý hộ bạn những thay đổi chậm.',
        '**Theo kết quả**, khi kết quả tới trong thời gian hợp lý: khi thước đo quan trọng đã giảm quá một mức định trước.',
        '**Với đúng các tuần.** Sau khi thế giới thay đổi, các tuần cũ dạy về thế giới cũ. Các tuần mới nhất thì kết quả chưa đủ: gian lận chưa ai báo trông như đơn hàng tử tế.',
        '**Không tự động đưa vào chạy.** Mô hình mới phải thắng mô hình đang chạy trên cùng những tuần về sau, rồi chạy song song hoặc cho một phần nhỏ trường hợp, như Thao trường Evaluation mô tả. Hãy giữ mô hình cũ ở trạng thái sẵn sàng.',
      ],
    },
    { type: 'heading', text: 'Điều người khác cần biết' },
    {
      type: 'p',
      text: '**Model card** là một trang mô tả mô hình cho những người không xây ra nó. Hình thức này được đề xuất năm 2019 và đã thành thông lệ với các mô hình được công bố. Với mô hình của riêng bạn, một trang là đủ, miễn là nó trả lời được câu hỏi của những người phụ thuộc vào mô hình.',
    },
    {
      type: 'table',
      head: ['Câu hỏi', 'Một câu trả lời có ích'],
      rows: [
        ['Nó dùng để làm gì, và không dùng để làm gì?', 'Chọn đơn hàng cho người xem lại. Không dùng để tự động từ chối khách.'],
        ['Nó được huấn luyện trên gì?', 'Mười hai tuần đơn hàng từ hai nước, không gồm khách doanh nghiệp.'],
        ['Nó giỏi tới đâu, và với ai?', '51% gian lận với 210 lượt xem lại; đơn từ ứng dụng 48%, từ web 55%.'],
        ['Khi nào nó thất bại?', 'Tài khoản chưa đầy một ngày, đơn trên $5.000, các tuần giảm giá.'],
        ['Ai trông nom nó?', 'Một nhóm có tên, một địa chỉ để báo vấn đề, và ngày kiểm tra kế tiếp.'],
      ],
    },
  ],
  check: [
    {
      question: 'Một đặc trưng có hai khoảng, mỗi khoảng 50% khi huấn luyện. Tuần này là 60% và 40%. PSI bằng bao nhiêu, biết ln 1,2 = 0,182 và ln 0,8 = −0,223?',
      options: ['−0,004', '0,041', '0,200', '0,405'],
      answer: 1,
      explanation: '0,10 × 0,182 + (−0,10) × (−0,223) = 0,0182 + 0,0223 = 0,041. Cả hai tích đều dương. Ai ra −0,004 là đã đánh rơi dấu của hiệu thứ hai.',
    },
    {
      question: 'Nhiều tháng nay mọi giá trị PSI đều dưới 0,02, vậy mà mô hình chỉ còn bắt được 35% gian lận thay vì 50%. Giải thích nào hợp lý nhất?',
      options: [
        'PSI được tính với quá nhiều khoảng, nên sự dịch chuyển bị che đi',
        'Mô hình chạy chậm hơn trước và không còn kịp xử lý mọi đơn',
        'Cách gian lận đã thay đổi, trong khi nhìn tổng thể các đơn hàng vẫn như cũ',
        'PSI quá thấp, vì giá trị dưới 0,05 là dấu hiệu pipeline bị hỏng',
      ],
      answer: 2,
      explanation: 'Đó là concept drift: quan hệ giữa đầu vào và kết quả đã đổi, còn phân bố của đầu vào thì không. PSI không thể thấy điều đó. Chỉ kết quả mới thấy, và vì vậy phải theo dõi cả hai.',
    },
    {
      question: 'Một ngày sau khi ứng dụng ra bản mới, PSI của đúng một đặc trưng nhảy từ 0,003 lên 0,6. Việc đầu tiên là gì?',
      options: [
        'Xem giá trị theo từng nguồn và kiểm tra xem trường đó có còn được gửi tới không',
        'Huấn luyện mô hình mới trên dữ liệu từ lúc phát hành',
        'Nâng ngưỡng, vì bản phát hành nào cũng gây dịch chuyển',
        'Chờ tới khi biết kết quả của tuần này',
      ],
      answer: 0,
      explanation: 'Một đặc trưng, một ngày, một bản phát hành: mọi thứ chỉ về pipeline. Kiểm tra chỉ mất vài phút. Mô hình mới sẽ học luôn trường bị hỏng, còn chờ đợi thì tốn nhiều tuần mà mô hình làm việc với giá trị sai.',
    },
    {
      question: 'Một mô hình xuất sắc trong kiểm thử nhưng kém hẳn khi chạy thật ngay từ ngày đầu. Đầu vào và khách hàng vẫn như trong giai đoạn kiểm thử. Bạn xem xét điều gì?',
      options: [
        'Mô hình có bị drift từ khi đưa vào chạy không',
        'Tốc độ học (learning rate) có quá cao không',
        'Máy chủ có đủ bộ nhớ không',
        'Dịch vụ có tính đặc trưng đúng y như code huấn luyện không, và lúc huấn luyện có nhìn thấy tương lai không',
      ],
      answer: 3,
      explanation: 'Khác biệt ngay từ ngày đầu không phải drift, vì drift cần thời gian. Nó đến từ skew hoặc từ một đặc trưng mà khi huấn luyện chứa thông tin có sau này. Tính lại một trăm trường hợp bằng cả hai chương trình sẽ nhanh chóng cho thấy điều đó.',
    },
    {
      question: 'Báo cáo gian lận mất tới ba tuần mới đủ. Vì sao huấn luyện trên dữ liệu tới tận hôm qua là sai lầm?',
      options: [
        'Vì các đơn mới nhất chưa được ghi vào kho dữ liệu',
        'Vì gian lận chưa được báo của những tuần cuối bị tính là đơn tử tế, nên mô hình học rằng các đơn như vậy là ổn',
        'Vì càng nhiều dữ liệu thì hồi quy logistic càng kém',
        'Vì đặc trưng của những tuần cuối luôn bị hỏng',
      ],
      answer: 1,
      explanation: 'Các tuần mới nhất trông sạch hơn thực tế, và chính kiểu gian lận mới lại vắng mặt trong nhãn. Hãy bỏ những tuần chưa đủ kết quả, hoặc cho nhãn đủ thời gian để tới.',
    },
    {
      question: 'Với mười khoảng và 200 trường hợp mỗi bên, bạn đo được PSI là 0,09. Từ đó suy ra điều gì?',
      options: [
        'Hầu như chưa có bằng chứng về dịch chuyển, vì ở cỡ mẫu này riêng ngẫu nhiên đã cho ra khoảng đó',
        'Đặc trưng đã dịch chuyển nhẹ và nên bị loại khỏi mô hình',
        'Phải huấn luyện lại mô hình, vì 0,09 đã gần 0,10',
        'Nên tăng số khoảng để giá trị chính xác hơn',
      ],
      answer: 0,
      explanation: 'Khi không có gì thay đổi, giá trị mong đợi đã là khoảng 9 × (1/200 + 1/200) = 0,09. Thêm khoảng sẽ còn làm nó cao hơn. Hãy gom thêm trường hợp trước khi so, chẳng hạn một tuần thay vì một giờ.',
    },
  ],
};
