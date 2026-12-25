import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Điều mà một vector không thấy được' },
    {
      type: 'p',
      text: 'Embedding nén một văn bản thành một hướng duy nhất đại diện cho ý nghĩa của nó. Nhờ vậy “gói hàng tới trễ” tìm ra trang có tên “Đơn vị vận chuyển chậm trễ”. Cũng vì vậy `PAY-4012` tìm ra `PAY-4021`: với mô hình, cả hai đều là “một mã lỗi của hệ thống thanh toán”, và bốn chữ số không mang ý nghĩa nào mà nó có thể học được. Mã lỗi, mã sản phẩm, chuỗi phiên bản, tên hàm và họ tên người đều như thế. Tìm kiếm trả về các láng giềng có điểm rất đẹp, và không gì cho bạn biết rằng chi tiết quan trọng duy nhất đã bị bỏ qua. Bài này dựng pipeline mà hầu hết các hệ thống RAG nghiêm túc rồi cũng đi tới: hai kiểu tìm kiếm, một bước hợp nhất, và một người đọc thứ hai, chậm hơn.',
    },
    {
      type: 'table',
      head: ['Câu hỏi', 'Tìm theo từ khoá (BM25)', 'Tìm bằng vector'],
      rows: [
        ['“PAY-4012”', 'tìm ra trang: đây là một từ hiếm', 'tìm ra các trang về lỗi thanh toán'],
        ['“The package is late”', 'tìm ra các trang có chứa “the” và “is”', 'tìm ra “Carrier delays”'],
        ['“refund fails with PAY-4012”', 'tìm ra mã lỗi và các trang về hoàn tiền', 'tìm ra các trang về hoàn tiền'],
        ['“How do I do it in version 2?”', 'không thể biết phiên bản nào ứng với ai', 'cũng không: đây là việc của bộ lọc'],
      ],
    },
    { type: 'heading', text: 'BM25 trong một công thức' },
    {
      type: 'p',
      text: 'Keyword index lưu, với mỗi **từ** (term), những tài liệu có chứa nó. BM25 chấm điểm một tài liệu bằng cách cộng các từ của câu hỏi mà nó chứa. Từ hiếm được tính nhiều hơn (`idf`), từ lặp lại được tính thêm nhưng mức tăng giảm dần (`k1`), và tài liệu dài bị trừ bớt (`b`). Nó không cần huấn luyện, không cần GPU, và giải thích được từng điểm số.',
    },
    {
      type: 'code',
      title: 'Điểm số theo cách tính của Elasticsearch (bản thân Lucene bỏ hằng số k1 + 1; thứ tự không đổi)',
      code: `score(d, q) = Σ  idf(t) × tf × (k1 + 1) / (tf + k1 × (1 − b + b × |d| / avgdl))
             t in q

idf(t) = ln(1 + (N − n + 0.5) / (n + 0.5))      mặc định: k1 = 1.2, b = 0.75

N = 10,000 trang       n = số trang có từ đó        idf
"the"                  9,000                        0.11
"payment"              1,200                        2.12
"4012"                 2                            8.29`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Analyzer quyết định thế nào là một từ',
      text: 'Trước khi index bất cứ gì, một **analyzer** tách văn bản ra. Với analyzer `standard` của Elasticsearch, `PAY-4012` thành `pay` và `4012`. Với `simple`, loại tách ở mọi ký tự không phải chữ cái, chỉ còn lại `pay`, và mã lỗi đã biến mất trước cả lần tìm đầu tiên. Hãy thử các mã định danh của chính bạn bằng API `_analyze`. Với những mã quan trọng, hãy trích chúng ra một trường kiểu `keyword` và so khớp chính xác. Analyzer chạy trên cả tài liệu lẫn câu hỏi, nên thay đổi nó nghĩa là phải index lại tài liệu. Full-text search có sẵn của PostgreSQL cũng có bước này, gọi là text search configuration; lưu ý rằng `ts_rank` của nó không xét một từ hiếm tới mức nào trong kho, nên đó không phải BM25.',
    },
    { type: 'heading', text: 'Gộp hai bảng xếp hạng' },
    {
      type: 'p',
      text: 'Điểm BM25 không có giới hạn trên, giá trị cosine nằm giữa −1 và 1, và cả hai đều dao động theo từng câu hỏi. Cộng chúng lại thì một bên sẽ lấn át một cách tình cờ. **Reciprocal rank fusion** (RRF; Cormack, Clarke và Büttcher, 2009) tránh vấn đề bằng cách bỏ hẳn điểm số. Mỗi danh sách cho một tài liệu `1 / (k + thứ hạng)`, rồi sắp xếp theo tổng. Hằng số 60 lấy từ bài báo gốc, trong đó các tác giả chốt nó từ sớm và thấy giá trị chính xác không quan trọng lắm. Elasticsearch dùng cùng giá trị mặc định này.',
    },
    {
      type: 'code',
      title: 'Tính RRF bằng tay, k = 60',
      code: `hạng   vector    BM25
1      A         D            A: 1/61         = 0.0164
2      B         B            B: 1/62 + 1/62  = 0.0323   <- đứng đầu
3      C         E            D: 1/61         = 0.0164

Tài liệu đứng thứ hai ở cả hai danh sách thắng tài liệu chỉ đứng đầu ở một danh sách.
Nếu D là trang có đúng mã lỗi thì giờ nó đứng sau B.`,
    },
    {
      type: 'p',
      text: 'Ví dụ cho thấy cả điểm mạnh lẫn điểm yếu. RRF thưởng cho sự đồng thuận, một mặc định tốt khi không ai biết nên tin danh sách nào. Nhưng một trang mà chỉ keyword index tìm ra được thì không có ai để đồng thuận. Danh sách ứng viên càng dài thì càng nhiều trang tình cờ có mặt ở cả hai, và trang khớp chính xác càng tụt xuống. Bước hợp nhất bảo đảm trang đúng nằm **trong số** các ứng viên. Đưa nó lên đầu là việc của giai đoạn kế tiếp. Có những biến thể có trọng số, nhưng trọng số giúp mã lỗi lại làm hại các vấn đề mô tả bằng lời, nên hãy tinh chỉnh nó trên cả hai loại câu hỏi.',
    },
    {
      type: 'code',
      title: 'Hybrid search với một bộ lọc cho cả hai phía (Elasticsearch)',
      code: `GET pages/_search
{
  "size": 40,
  "retriever": { "rrf": {
    "filter": { "term": { "version": "v2" } },
    "rank_window_size": 40,
    "rank_constant": 60,
    "retrievers": [
      { "standard": { "query": { "match": { "content": "Checkout stops with PAY-4047" } } } },
      { "knn": { "field": "embedding", "query_vector": [0.021, -0.113, ...],
                 "k": 40, "num_candidates": 200 } }
    ]
  } }
}`,
    },
    { type: 'heading', text: 'Người đọc thứ hai, chậm hơn' },
    {
      type: 'p',
      text: 'Embedding của một trang được tính trước khi có ai đặt câu hỏi, nên nó phải là bản tóm tắt cho mọi câu hỏi có thể có. Một **cross-encoder** nhận câu hỏi và một trang cùng lúc rồi trả về điểm cho riêng cặp này. Nó thấy được rằng mã trong câu hỏi chính là mã trong tiêu đề, hay rằng trang viết “không” ở chỗ câu hỏi mong “có”. Cái giá là không tính trước được gì: mỗi ứng viên là một lần chạy mạng nơ-ron. Vì vậy các lượt tìm rẻ tiền chọn ứng viên, và **reranker** sắp xếp chúng.',
    },
    {
      type: 'stack',
      title: 'Mỗi giai đoạn thấy ít hơn và nhìn kỹ hơn',
      layers: [
        { label: 'Bộ lọc', detail: 'phiên bản, ngôn ngữ, quyền truy cập: metadata, không phải độ tương đồng', tone: 'muted' },
        { label: 'Tìm theo từ khoá và vector', detail: 'cả kho tài liệu, vài mili giây mỗi lượt, chạy song song', tone: 'primary' },
        { label: 'Hợp nhất', detail: 'hai danh sách thành một; nhắm tới recall', tone: 'accent' },
        { label: 'Reranker', detail: 'vài chục ứng viên, mỗi cặp một lần chạy mô hình; nhắm tới đúng thứ tự', tone: 'warn' },
        { label: 'Prompt', detail: 'vài chunk tốt nhất, kèm nguồn', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'Chi phí tăng theo số cặp và độ dài của trang. Tài liệu của Sentence Transformers ghi khoảng 1.800 cặp mỗi giây cho `ms-marco-MiniLM-L6-v2` và khoảng 340 cho mô hình `electra-base` lớn hơn, để so sánh giữa các mô hình và không nêu phần cứng. Hãy đo trên hệ thống của bạn với độ dài chunk thật. Có hai thiết lập đi cùng nhau: bạn lấy **bao nhiêu ứng viên** và **bao nhiêu trong số đó** được đọc lại. Lấy 200 rồi đọc 20 tệ hơn lấy 20 rồi đọc 20, vì các ứng viên thêm vào đẩy trang đúng xuống dưới vạch.',
    },
    {
      type: 'table',
      head: ['Triệu chứng', 'Mất ở đâu', 'Điều gì giúp được'],
      rows: [
        ['Trang không có trong danh sách nào', 'tìm kiếm', 'analyzer, ngữ cảnh cho chunk, viết lại câu hỏi, nhiều ứng viên hơn'],
        ['Có trong một danh sách, nhưng không nằm trong số được rerank', 'hợp nhất và độ sâu', 'reranker đọc sâu hơn, hoặc danh sách ứng viên ngắn hơn'],
        ['Reranker đã thấy nó và xếp thấp', 'reranker', 'mô hình khác; kiểm tra xem nó có thấy tiêu đề và có cắt cụt văn bản không'],
        ['Có trong prompt mà câu trả lời vẫn sai', 'sinh câu trả lời', 'không phải vấn đề truy xuất; hãy xem prompt'],
      ],
    },
    { type: 'heading', text: 'Cho mỗi giai đoạn đầu vào tốt hơn' },
    {
      type: 'list',
      items: [
        '**Lọc ngay trong lúc tìm.** Phiên bản, ngôn ngữ và trên hết là **quyền truy cập** là dữ kiện, không phải độ tương đồng. Bộ lọc đặt ở danh sách cuối chỉ loại bớt kết quả: những kết quả sai đã kịp dùng hết chỗ. Hãy đưa điều kiện vào cả hai lượt tìm.',
        '**Trả lại ngữ cảnh cho chunk.** “Giới hạn là 600 mỗi phút cho mỗi khoá” là vô dụng nếu thiếu tiêu đề. Hãy index tên tài liệu và đường dẫn mục cùng với chunk. Contextual retrieval của Anthropic đi xa hơn và để một mô hình viết 50 tới 100 token ngữ cảnh cho mỗi chunk.',
        '**Viết lại câu hỏi, một cách cẩn thận.** Trong một cuộc chat, “còn ở phiên bản 2 thì sao?” trước hết phải thành một câu hỏi đầy đủ. Tách một câu hỏi có hai phần, hoặc thêm từ đồng nghĩa, cũng có thể giúp. HyDE (Gao và cộng sự, 2022) embed một câu trả lời giả định thay cho câu hỏi. Mỗi lần viết lại tốn một lần gọi mô hình, và có thể làm mất đúng cái mã bạn cần, nên luôn tìm cả bằng câu chữ gốc.',
        '**Giữ prompt ngắn.** Thêm chunk không miễn phí: chúng tốn token, và mô hình dùng thông tin ở giữa một ngữ cảnh dài kém tin cậy hơn ở hai đầu (Liu và cộng sự, “Lost in the Middle”, 2023).',
      ],
    },
    { type: 'heading', text: 'Đo trước và sau' },
    {
      type: 'p',
      text: 'Giai đoạn nào nghe cũng giống một cải tiến, và giai đoạn nào cũng tốn thời gian và công bảo trì. Vì vậy hãy bắt đầu với các câu hỏi có nhãn: 50 tới 100 câu thật, mỗi câu kèm trang trả lời nó. Hãy đo **recall@k sau từng giai đoạn**, không chỉ ở cuối, vì nhờ vậy mới biết trang bị mất ở đâu. Và báo cáo riêng từng loại câu hỏi. Nếu 5% số câu hỏi có chứa mã lỗi thì dù hỏng hoàn toàn ở nhóm đó, con số trung bình cũng chỉ giảm tối đa năm điểm.',
    },
    {
      type: 'table',
      head: ['Anthropic, tháng 9/2024', 'Chunk đúng không nằm trong top 20', 'So với ban đầu'],
      rows: [
        ['Embedding', '5,7%', ''],
        ['Embedding kèm ngữ cảnh cho từng chunk', '3,7%', 'giảm 35% số lần trượt'],
        ['... cộng BM25 kèm ngữ cảnh', '2,9%', 'giảm 49%'],
        ['... cộng một reranker (150 ứng viên còn 20)', '1,9%', 'giảm 67%'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Đọc những con số này thế nào',
      text: 'Đó là trung bình trên các kho tài liệu của nghiên cứu ấy, và thứ tự của các mức cải thiện ở kho của bạn có thể khác. Trong benchmark BEIR (Thakur và cộng sự, 2021), BM25 là một mốc so sánh vững vàng mà nhiều bộ truy xuất đã huấn luyện không vượt qua được khi ra ngoài lĩnh vực huấn luyện của chúng. Kho tài liệu đồ chơi của toà nhà này nhỏ và được dựng sao cho giai đoạn nào cũng có tác dụng. Hãy dùng nó để học mỗi giai đoạn làm gì, chứ không phải nó đáng giá bao nhiêu.',
    },
  ],
  check: [
    {
      question: 'Một hybrid search lấy 20 ứng viên từ mỗi index, rerank 20 và chạy tốt. Có người tăng số ứng viên lên 200 mỗi index và giữ nguyên phần còn lại. Recall trong prompt giảm. Vì sao?',
      options: [
        'BM25 kém chính xác hơn khi trả về nhiều kết quả hơn',
        'Hằng số hợp nhất 60 chỉ cho phép 60 ứng viên mỗi danh sách',
        'Nhiều trang hơn có mặt ở cả hai danh sách, vượt qua trang đúng, và nó rơi ra ngoài 20 trang được rerank',
        'Reranker cho điểm thấp hơn khi có nhiều trang đang chờ',
      ],
      answer: 2,
      explanation: 'RRF cộng thứ hạng từ cả hai danh sách, nên một trang xoàng ở cả hai có thể vượt trang đứng đầu ở một bên. Reranker có thể sửa điều đó, nhưng nó chỉ đọc 20 trang đầu. Số ứng viên và độ sâu phải tăng cùng nhau, mà độ sâu thì tốn thời gian.',
    },
    {
      question: 'Vì sao reciprocal rank fusion bỏ qua điểm số của hai lượt tìm?',
      options: [
        'Chúng nằm trên hai thang đo không so sánh được, còn thứ hạng trong danh sách thì luôn so sánh được',
        'Đọc điểm số từ hai hệ thống sẽ mất quá nhiều thời gian',
        'Điểm số chỉ đúng nếu cả hai hệ thống dùng cùng một analyzer',
        'Vì điểm số của tìm kiếm vector thay đổi ở mỗi yêu cầu',
      ],
      answer: 0,
      explanation: 'Điểm BM25 bằng 12 và cosine bằng 0,71 không có đơn vị chung, và cả hai phân bố đều thay đổi theo câu hỏi. Thứ hạng thì so sánh được. Cái giá là một chiến thắng rất rõ ràng và một chiến thắng sát nút được tính như nhau.',
    },
    {
      question: 'Trợ lý chỉ được trích dẫn những tài liệu mà người dùng có quyền đọc. Quy tắc này nên đặt ở đâu?',
      options: [
        'Trong system prompt, dưới dạng một chỉ dẫn cho mô hình',
        'Sau reranker, bằng cách loại các chunk bị cấm khỏi danh sách cuối',
        'Trong reranker, để nó cho các chunk bị cấm điểm thấp hơn',
        'Trong cả hai lượt tìm, dưới dạng bộ lọc trên metadata',
      ],
      answer: 3,
      explanation: 'Quyền truy cập là một điều kiện cứng. Đặt trong lượt tìm, nó còn bảo đảm mọi ứng viên đều dùng được. Bộ lọc ở cuối thì an toàn nhưng có thể không còn lại gì, còn một chỉ dẫn hay một điểm số thấp hoàn toàn không phải là ranh giới.',
    },
    {
      question: 'Bạn chuyển trường từ khoá từ một analyzer bỏ chữ số sang một analyzer giữ chúng, và chỉ áp dụng cho các câu hỏi mới. Chuyện gì xảy ra với “PAY-4012”?',
      options: [
        'Tìm thấy, vì câu hỏi giờ có chứa từ 4012',
        'Vẫn không tìm thấy, vì index được dựng khi chưa có từ 4012',
        'Tìm kiếm thất bại với lỗi hai analyzer khác nhau',
        'Tìm thấy, nhưng với điểm thấp hơn trước',
      ],
      answer: 1,
      explanation: 'Index chứa những từ được tạo ra lúc index tài liệu. Tìm 4012 ở đó không ra gì. Phải index lại tài liệu bằng analyzer mới, thường là vào một index mới rồi chuyển alias sang nó.',
    },
  ],
};
