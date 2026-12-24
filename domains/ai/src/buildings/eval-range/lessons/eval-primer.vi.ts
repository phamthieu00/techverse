import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Cảm nhận không phải là bằng chứng' },
    {
      type: 'p',
      text: 'Bạn sửa một prompt, thử năm câu hỏi trong cửa sổ chat, và thấy nó tốt hơn. Điều đó cho biết phiên bản mới **có thể** chạy đúng, chứ không cho biết nó đúng thường xuyên tới đâu. Chính bạn chọn câu hỏi, bạn biết câu trả lời nào là của bản mới, và bạn nhớ những câu gây ấn tượng. **Evaluation** (eval) thay cảm giác đó bằng một phép đo mà người khác có thể lặp lại: đầu vào cố định, một bộ chấm, một con số kèm độ bất định của nó, và một luật biến con số thành quyết định.',
    },
    {
      type: 'p',
      text: 'Hãy viết luật đó ra **trước khi** thay đổi. Ví dụ: “v13 được phát hành nếu tỷ lệ đạt trên bộ support held-out cao hơn v12 với p < 0,05, không slice nào kém đi có ý nghĩa thống kê, và mỗi câu trả lời tốn dưới $0.01.” Nếu viết tiêu chí sau khi đã thấy kết quả, bạn sẽ luôn tìm ra một tiêu chí mà bản mới tình cờ thoả mãn.',
    },
    {
      type: 'stack',
      title: 'Từ câu hỏi tới quyết định',
      layers: [
        { label: 'Tiêu chí', detail: '“tốt hơn” nghĩa là gì, viết ra trước khi thay đổi', tone: 'primary' },
        { label: 'Dataset', detail: 'các câu hỏi held-out có tính đại diện, được chia thành slice', tone: 'accent' },
        { label: 'Bộ chấm', detail: 'code, một mô hình judge đã được kiểm định, hoặc con người', tone: 'accent' },
        { label: 'Thống kê', detail: 'một khoảng tin cậy, và phép so sánh theo cặp với bản đang chạy trên production', tone: 'muted' },
        { label: 'Cổng phát hành', detail: 'phát hành hay giữ lại, do luật quyết định trong CI', tone: 'good' },
        { label: 'Production', detail: 'mỗi tuần chấm một mẫu ngẫu nhiên, và đưa các ca lỗi trở lại dataset', tone: 'primary' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Golden dataset', definition: 'Các đầu vào có kết quả mong đợi đáng tin cậy: một đáp án tham chiếu, những tài liệu phải tìm ra, hoặc các dữ kiện mà câu trả lời phải có. Được quản lý phiên bản và review như code.' },
        { term: 'Slice', definition: 'Một phần của dataset mà bạn báo cáo riêng, chẳng hạn câu hỏi về thanh toán hay câu hỏi bằng tiếng Việt.' },
        { term: 'Bộ held-out', definition: 'Những ví dụ không ai nhìn vào trong lúc tinh chỉnh. Chúng trả lời câu hỏi “với thứ chưa từng gặp thì nó có chạy đúng không?”.' },
        { term: 'Bộ chấm (grader)', definition: 'Bất cứ thứ gì biến một đầu ra thành phán quyết. Mô hình được dùng theo cách này thường gọi là LLM judge.' },
        { term: 'Bộ test hồi quy', definition: 'Những ca từng bị lỗi và đã được sửa. Mọi bản phát hành đều vẫn phải vượt qua chúng.' },
      ],
    },
    { type: 'heading', text: 'Golden dataset' },
    {
      type: 'list',
      items: [
        '**Lấy mẫu ngẫu nhiên từ log production** (đã loại bỏ dữ liệu cá nhân). Câu hỏi do đội tự nghĩ ra thường dễ và gọn gàng hơn những gì người dùng gõ, nên điểm sẽ cao quá mức thực tế.',
        '**Đặt tên cho các slice và đếm chúng.** Nếu 3% traffic là tiếng Việt thì 500 câu hỏi ngẫu nhiên chỉ có khoảng 15 câu, quá ít để nhận ra cả một đợt giảm chất lượng nghiêm trọng. Hãy thêm ví dụ cho các slice nhỏ, và để chúng ngoài điểm trung bình chung, hoặc gán trọng số theo tỷ trọng traffic.',
        '**Để các ca biên vào một bộ riêng**: đầu vào rỗng, tấn công, câu hỏi mà tài liệu không trả lời được. Chúng quan trọng, nhưng trộn chúng vào điểm trung bình sẽ khiến con số đó không còn mô tả điều gì cụ thể.',
        '**Giữ lại một bộ riêng.** Tinh chỉnh trên một bộ và ra quyết định trên bộ khác.',
        '**Giữ cho bộ dữ liệu luôn mới.** Mỗi lỗi tìm thấy trên production trở thành một test case. Loại bỏ những ví dụ mà đáp án đúng đã thay đổi, và lấy mẫu mới khi traffic thay đổi.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Rò rỉ: khi bài thi đã lộ đáp án',
      text: 'Nếu một ví dụ few-shot cũng là một câu hỏi kiểm thử thì mô hình chỉ việc chép lại. Các bản gần trùng lặp cũng làm lộ đề, và sự kiên nhẫn cũng vậy: sau ba mươi vòng “sửa prompt, xem điểm test”, bạn đã tinh chỉnh trên bộ test dù chẳng chép gì cả. Hãy loại bỏ trùng lặp giữa hai bộ, hạn chế xem điểm held-out, và thay bộ mới khi nó đã cũ mòn.',
    },
    { type: 'heading', text: 'Chọn bộ chấm' },
    {
      type: 'table',
      head: ['Bộ chấm', 'Phù hợp với', 'Điểm mù', 'Mỗi 1.000 câu trả lời*'],
      rows: [
        ['Code', 'JSON và schema hợp lệ, nhãn chính xác, con số, nguồn trích dẫn có tồn tại, độ trễ, chi phí', 'văn bản tự do: câu trả lời đúng nhưng diễn đạt khác sẽ bị trượt', 'khoảng $0'],
        ['Mô hình judge', 'văn bản tự do, so với một rubric hoặc đáp án tham chiếu', 'các thiên lệch của chính nó; phải kiểm định trước', '$12'],
        ['Con người', 'ground truth, và những kiểu lỗi mới', 'chậm, mệt mỏi, và cũng bất đồng với nhau', '$1,500'],
      ],
    },
    {
      type: 'p',
      text: 'Hãy dùng bộ chấm rẻ nhất có thể nhìn thấy lỗi. Cái gì code kiểm tra được thì để code kiểm tra, dùng judge cho phần còn lại, và dành thời gian của con người cho những nhãn giúp judge trung thực. (*Đơn giá là mức mà bài thực hành của toà nhà này giả định: $0.012 cho mỗi lần gọi judge, và ba phút làm việc của một người với mức $30 một giờ.)',
    },
    { type: 'heading', text: 'Metric cho retrieval, tính bằng tay' },
    {
      type: 'p',
      text: 'Trong một hệ thống RAG, hãy đánh giá phần truy xuất tách khỏi câu trả lời cuối cùng; nếu không, bạn sẽ không biết phần nào bị lỗi. Một người gán nhãn chunk nào liên quan tới từng câu hỏi, đôi khi kèm theo mức điểm. (Recall so với brute force ở Đài quan sát Embedding là chuyện khác: nó hỏi index có tìm ra cùng những láng giềng như tìm kiếm chính xác không, chứ không hỏi các láng giềng đó có ích hay không.)',
    },
    {
      type: 'code',
      title: 'Một bảng xếp hạng, bốn con số (k = 3)',
      code: `question   How long should I wait after a 429?
relevant   rate-limits.md#4 (grade 3), rate-limits.md#3 (grade 1)

rank  chunk              grade  discount = 1/log2(rank+1)
1     webhooks.md#2      0      1.000
2     rate-limits.md#4   3      0.631
3     rate-limits.md#3   1      0.500

precision@3      2 relevant / 3 returned           = 0.67
recall@3         2 found / 2 relevant              = 1.00
reciprocal rank  first relevant at rank 2: 1/2     = 0.50
DCG@3            0×1.000 + 3×0.631 + 1×0.500       = 2.393
ideal DCG@3      3×1.000 + 1×0.631                 = 3.631
nDCG@3           2.393 / 3.631                     = 0.66`,
    },
    {
      type: 'table',
      head: ['Metric', 'Câu hỏi mà nó trả lời', 'Những gì nó bỏ qua'],
      rows: [
        ['precision@k', 'Trong những gì tôi trả về, bao nhiêu là có ích?', 'thứ tự, và những gì bị bỏ sót'],
        ['recall@k', 'Trong những gì có ích, tôi trả về được bao nhiêu?', 'thứ tự, và phần nhiễu xung quanh'],
        ['MRR', 'Trung bình thì kết quả có ích đầu tiên nằm sâu tới đâu?', 'mọi thứ sau kết quả trúng đầu tiên'],
        ['nDCG@k', 'Thứ tự này gần với thứ tự tốt nhất có thể tới mức nào?', 'mọi thứ dưới hạng k; nó cũng khó giải thích nhất'],
      ],
    },
    {
      type: 'p',
      text: 'Khi mô hình đọc cả k chunk thì recall@k thường là con số cần theo dõi: thứ không được truy xuất thì không thể được dùng. Khi con người lướt một danh sách thì thứ tự cũng quan trọng, nên hãy báo cáo thêm MRR hoặc nDCG. Có hai điều cần lưu ý. Phép tính ở trên dùng gain tuyến tính, giống `ndcg_score` của scikit-learn; có công cụ lại dùng 2^grade − 1, và các con số đó không so sánh với nhau được. Ngoài ra, recall không xác định với câu hỏi không có tài liệu liên quan nào, nên hãy kiểm thử những câu đó riêng: kết quả đúng ở đó là kết quả rỗng.',
    },
    { type: 'heading', text: 'Khi mô hình là người chấm' },
    {
      type: 'list',
      items: [
        'Đưa cho judge một **đáp án tham chiếu và một rubric**: mỗi tiêu chí một câu hỏi có/không, chẳng hạn “Câu trả lời có nêu giới hạn 60 yêu cầu mỗi phút không?”. Điểm “chất lượng” từ 1 tới 10 thì mỗi lần lại mang một ý nghĩa khác.',
        'Yêu cầu một lý do ngắn trước phán quyết, và trả cả hai dưới dạng đầu ra có cấu trúc, để bạn đọc được vì sao nó đánh trượt.',
        'Ghim đúng mô hình judge và quản lý phiên bản prompt của judge. Khi một trong hai thay đổi, điểm cũ và điểm mới không còn so sánh được với nhau.',
      ],
    },
    {
      type: 'table',
      head: ['Thiên lệch', 'Chuyện gì xảy ra', 'Nên làm gì'],
      rows: [
        ['Vị trí', 'khi so sánh theo cặp, một vị trí thắng thường xuyên hơn', 'chấm theo cả hai thứ tự; chỉ tính là thắng khi hai phán quyết khớp nhau'],
        ['Độ dài', 'câu trả lời dài hơn trông có vẻ tốt hơn', 'nói rõ trong rubric rằng độ dài không phải là tiêu chí; so sánh tỷ lệ chấm sai theo độ dài'],
        ['Ưu ái chính mình', 'mô hình có thể thiên vị văn bản do chính nó hoặc cùng họ với nó viết', 'dùng judge thuộc họ mô hình khác, hoặc đối chiếu với con người'],
      ],
    },
    {
      type: 'p',
      text: 'Sau đó, hãy **chấm điểm bộ chấm**. Lấy 100 tới 200 đầu ra thật, nhờ con người gán nhãn mà không cho xem phán quyết của judge, rồi so sánh. Tỷ lệ đồng thuận thô gây hiểu lầm khi phần lớn câu trả lời đều đạt: một judge lúc nào cũng nói “đạt” sẽ đồng ý với con người mỗi khi câu trả lời tốt. **Cohen’s kappa** hiệu chỉnh điều đó: κ = (quan sát − kỳ vọng) / (1 − kỳ vọng), trong đó “kỳ vọng” là mức đồng thuận của hai người chấm đoán bừa với cùng tỷ lệ đạt như thế. 1 là hoàn hảo, 0 là không hơn gì may rủi.',
    },
    {
      type: 'code',
      title: 'Kappa của judge mơ hồ trong phần mô phỏng của toà nhà này',
      code: `               judge pass  judge fail
people pass        157          10       167 of 200 = 0.835
people fail         21          12
               178 of 200 = 0.890

observed   (157 + 12) / 200                    = 0.845
expected   0.835×0.890 + 0.165×0.110           = 0.761
kappa      (0.845 - 0.761) / (1 - 0.761)       = 0.35

"always pass": observed 0.835, expected 0.835, kappa 0.00`,
    },
    {
      type: 'p',
      text: 'Hãy đo cả kappa giữa hai người với nhau: đó là trần trên. Nếu họ không thống nhất được, hãy viết lại tiêu chí trước khi đổ lỗi cho judge.',
    },
    { type: 'heading', text: 'Nhiễu: 85% có tốt hơn 82% không?' },
    {
      type: 'p',
      text: 'Trên 100 ví dụ, 82% có khoảng tin cậy 95% từ khoảng 73% tới 88%, còn 85% là từ 77% tới 91%. **Khoảng Wilson** dùng ở đây vẫn đáng tin với mẫu nhỏ và với tỷ lệ gần 0 hoặc 1, những chỗ mà công thức p ± 1,96·SE trong sách giáo khoa cho kết quả kém. Cả hai phiên bản đã trả lời cùng những câu hỏi, nên ta làm được tốt hơn việc so hai con số tổng: chỉ nhìn vào những ví dụ mà chúng **cho kết quả khác nhau**. Đó là **kiểm định McNemar**.',
    },
    {
      type: 'code',
      title: 'Vẫn những con số đó trong Python (statsmodels)',
      code: `from statsmodels.stats.proportion import proportion_confint
from statsmodels.stats.contingency_tables import mcnemar

# phương pháp mặc định là "normal", nên phải chỉ định Wilson
proportion_confint(82, 100, method="wilson")   # 0.733, 0.883
proportion_confint(85, 100, method="wilson")   # 0.767, 0.907

#         v13 pass  v13 fail
table = [[79,       3],         # v12 pass
         [ 6,      12]]         # v12 fail
mcnemar(table, exact=True).pvalue              # 0.508

# tính tay: 9 ví dụ khác kết quả, chia 6 và 3, so với đồng xu cân bằng
# 2 × (1 + 9 + 36 + 84) / 2^9 = 260 / 512 = 0.508`,
    },
    {
      type: 'list',
      items: [
        'Khoảng cách 3 câu trên 100 ví dụ không bao giờ đủ thuyết phục: kể cả 3 câu được sửa và 0 câu bị hỏng cũng chỉ cho p = 0,25. Dưới 6 thay đổi nghiêng hẳn về một phía, phép kiểm định không thể xuống tới 0,05.',
        'Để phát hiện một mức tăng thật từ 82% lên 85% (mức ý nghĩa 5%, power 80%), bạn cần khoảng 2.400 ví dụ cho mỗi phiên bản nếu mỗi bản nhận câu hỏi riêng. Nếu cả hai trả lời cùng các câu hỏi và khác nhau ở 7% số câu, khoảng 600 là đủ.',
        'Muốn thu hẹp khoảng tin cậy còn một nửa thì cần số ví dụ gấp bốn.',
        'Nhìn nhiều lần thì thế nào cũng thấy gì đó. Ở mức 5%, cứ hai mươi lần so sánh hai phiên bản như nhau thì có thể tới một lần trông “có ý nghĩa thống kê”, nên hãy quyết định trước sẽ kiểm định điều gì, và xác nhận lại điều bất ngờ trên các ví dụ mới.',
        'Không có ý nghĩa thống kê không có nghĩa là bằng nhau. Nó có nghĩa là bài eval này không phân biệt được.',
        'Nếu đầu ra thay đổi giữa các lần chạy, hãy lặp lại từng ví dụ và lấy trung bình **theo từng ví dụ**. Mười lần chạy 100 câu hỏi vẫn là 100 câu hỏi, không phải 1.000.',
      ],
    },
    { type: 'heading', text: 'Trung bình đẹp hơn vẫn có thể che giấu hồi quy' },
    {
      type: 'table',
      head: ['Slice', 'Traffic', 'v12', 'compact', 'Thay đổi'],
      rows: [
        ['how-to', '55%', '88%', '95%', '+7'],
        ['errors', '28%', '80%', '91%', '+11'],
        ['billing', '14%', '80%', '80%', '0'],
        ['Tiếng Việt', '3%', '80%', '50%', '−30'],
        ['tổng thể', '100%', '84,4%', '90,4%', '+6'],
      ],
    },
    {
      type: 'p',
      text: 'Đây là ứng viên `compact` trong bài thực hành. Trung bình tăng sáu điểm dù một nửa câu trả lời tiếng Việt giờ đã sai: một slice chiếm 3% traffic mà tụt 30 điểm chỉ kéo trung bình xuống chưa tới một điểm. Hãy báo cáo từng slice bên cạnh điểm tổng, và cho mỗi slice đủ ví dụ để kiểm định riêng. Nhiều slice hơn cũng có nghĩa là nhiều cơ hội báo động giả hơn, nên hãy chạy lại slice trông có vẻ xấu trên các ví dụ mới trước khi chặn hẳn một bản phát hành.',
    },
    { type: 'heading', text: 'Chặn ở cổng phát hành, rồi tiếp tục theo dõi' },
    {
      type: 'list',
      items: [
        'Trong CI, chạy một bộ nhỏ và nhanh cho mọi pull request đụng tới prompt, mô hình, phần truy xuất hay tool, và chạy đủ bộ held-out trước khi phát hành.',
        'So ứng viên với bản đang chạy trên production trên cùng các ví dụ, và so với cả một phiên bản tham chiếu cố định, để một chuỗi những mức giảm nhỏ không thể cộng dồn mà không ai để ý.',
        'Kiểm tra chính cái cổng: so một phiên bản với **chính nó**. Nếu cổng báo là có cải thiện, thì nó đang đo một thứ khác.',
        'Lưu phiên bản dataset, phiên bản prompt, id mô hình, phiên bản judge và từng phán quyết cùng với kết quả, để ba tháng sau bạn vẫn giải thích được một con số.',
      ],
    },
    {
      type: 'p',
      text: 'Eval offline chỉ biết những câu hỏi của ngày hôm qua. Trên production, mỗi tuần hãy để con người hoặc một judge đã được kiểm định chấm một **mẫu ngẫu nhiên** các cuộc hội thoại, và theo dõi tỷ lệ các chủ đề: một sản phẩm mới hay một thị trường mới mang tới những câu hỏi mà dataset của bạn chưa có. Đó là **drift**, và cách xử lý là lấy mẫu mới. Hãy coi nút thích và không thích là nguồn ví dụ, đừng coi là metric. Rất ít người dùng bấm đánh giá, và người không hài lòng bấm thường xuyên hơn hẳn: trong mô phỏng của toà nhà này, v30 chỉ được 43% lượt thích, trong khi người chấm các cuộc hội thoại ngẫu nhiên cho đạt 86%.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Về các mô hình trong toà nhà này',
      text: 'Không có mô hình thật nào được gọi. Trợ lý và các bộ chấm được **mô phỏng với xác suất và seed cố định**, nên chất lượng thật của mọi phiên bản đều đã biết và có thể chấm xem bài eval kết luận đúng hay sai. Các metric, khoảng tin cậy, giá trị p và kappa được tính bằng công thức thật. Bộ chấm ngoài đời mắc những lỗi phụ thuộc vào chủ đề và phụ thuộc lẫn nhau, khó xử lý hơn những lỗi độc lập ở đây.',
    },
  ],
  check: [
    {
      question: 'v13 đạt 85 trên 100 ví dụ, còn v12 đạt 82 trên cùng 100 ví dụ đó. Bạn kết luận được gì?',
      options: [
        'v13 tốt hơn 3 điểm, nên phát hành thôi',
        'Rất ít: kể cả trong trường hợp tốt nhất (3 câu được sửa, 0 câu bị hỏng), p = 0,25',
        'Hai phiên bản tốt như nhau',
        'Dataset bị hỏng, vì điểm phải chênh nhau nhiều hơn',
      ],
      answer: 1,
      explanation: 'Chỉ những ví dụ mà hai phiên bản cho kết quả khác nhau mới mang thông tin, và mức chênh ròng 3 câu không thể có ý nghĩa thống kê. Điều đó không chứng minh chúng bằng nhau; bài eval này quá nhỏ để phân biệt. Hãy dùng nhiều ví dụ hơn, cho cả hai phiên bản.',
    },
    {
      question: '84% câu trả lời là tốt. Một judge đồng ý với con người ở 85% số câu, với κ = 0,35. Nên hiểu điều này thế nào?',
      options: [
        'Đồng thuận 85% là đủ để dùng judge này',
        'Chắc kappa bị tính sai, vì nó phải gần với tỷ lệ đồng thuận',
        'Một judge lúc nào cũng nói “đạt” cũng đồng thuận được 84%, nên judge này đóng góp rất ít; hãy cải thiện rubric rồi đo lại',
        'Nên thay con người, vì họ bất đồng với judge',
      ],
      answer: 2,
      explanation: 'Với tỷ lệ đạt cao như vậy, chỉ riêng may rủi cũng tạo ra mức đồng thuận cao. Kappa loại bỏ phần đó và cho thấy judge bắt được rất ít câu trả lời dở, mà đó chính là những câu nó có nhiệm vụ phải tìm ra.',
    },
    {
      question: 'Trợ lý của bạn đưa 5 chunk đứng đầu vào prompt. Câu trả lời thường sai vì thiếu một chunk cần thiết. Metric nào theo dõi vấn đề này trực tiếp nhất?',
      options: ['precision@5', 'recall@5', 'MRR', 'Tỷ lệ lượt thích'],
      answer: 1,
      explanation: 'recall@5 đo tỷ lệ chunk liên quan đã được truy xuất. Precision đo độ nhiễu, MRR chỉ nhìn vào kết quả trúng đầu tiên, còn lượt thích trộn lẫn phần truy xuất với mọi thứ khác mà người dùng cảm nhận.',
    },
    {
      question: 'Một ứng viên nâng tỷ lệ đạt tổng thể từ 84% lên 90%, p < 0,001. Bạn kiểm tra gì trước khi phát hành?',
      options: [
        'Không cần gì: kết quả đã có ý nghĩa thống kê',
        'Giá trị p có còn dưới 0,001 với một phép kiểm định khác không',
        'Kết quả theo từng slice, với đủ ví dụ ở các slice nhỏ',
        'Những người dùng đã bấm thích có thích nó không',
      ],
      answer: 2,
      explanation: 'Một mức trung bình có ý nghĩa thống kê vẫn có thể che giấu một slice kém đi rất nhiều. 3% traffic có thể sụp đổ trong khi trung bình vẫn tăng, và một mẫu ngẫu nhiên chứa quá ít ví dụ loại đó để lộ ra, trừ khi bạn thêm vào.',
    },
    {
      question: 'Một judge so sánh theo cặp nói rằng v30 thắng v30 ở 73% số cặp. Điều này cho bạn biết gì?',
      options: [
        'v30 là một phiên bản tốt khác thường',
        'Bài eval cần nhiều ví dụ hơn',
        'Judge cần đặt temperature bằng 0',
        'Có thứ khác ngoài chất lượng đang quyết định phán quyết, chẳng hạn vị trí của câu trả lời',
      ],
      answer: 3,
      explanation: 'So với chính nó, một phiên bản nên thắng khoảng một nửa số cặp phân định được. Con số 73% ổn định là thiên lệch, không phải nhiễu: thêm ví dụ hay đặt temperature bằng 0 chỉ làm cho con số sai trở nên chính xác hơn. Hãy chấm theo cả hai thứ tự và coi bất đồng là hoà.',
    },
  ],
};
