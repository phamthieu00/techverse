import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Ý nghĩa là hướng' },
    {
      type: 'p',
      text: '**Embedding** là một dãy số có độ dài cố định mà mô hình embedding tạo ra cho một đoạn văn bản. Mô hình được huấn luyện sao cho các văn bản có nghĩa gần nhau sẽ có vector chỉ về những hướng gần nhau: “reset my SSO login” và “how do I fix single sign-on” nằm sát nhau, còn “parental leave policy” nằm ở rất xa. Tìm kiếm khi đó trở thành bài toán hình học: embed truy vấn, rồi tìm các vector đã lưu gần nó nhất. Độ dài của dãy số là **số chiều** (dimension), do mô hình quy định: 384 với `all-MiniLM-L6-v2`, 1.536 với `text-embedding-3-small` của OpenAI, 3.072 với `text-embedding-3-large`. Không chiều nào tự nó mang ý nghĩa; chỉ vị trí tương đối giữa các vector mới có ý nghĩa.',
    },
    {
      type: 'stack',
      title: 'Từ văn bản tới một vector được lưu',
      layers: [
        { label: 'Văn bản', detail: 'một truy vấn, hoặc một chunk của tài liệu', tone: 'muted' },
        { label: 'Tokenizer', detail: 'bộ từ vựng riêng của mô hình embedding; văn bản dài bị cắt ở giới hạn của nó', tone: 'accent' },
        { label: 'Encoder', detail: 'một transformer tạo ra một vector cho mỗi token', tone: 'primary' },
        { label: 'Pooling', detail: 'lấy trung bình các vector token, hoặc vector của một token đặc biệt: mỗi văn bản một vector', tone: 'primary' },
        { label: 'Chuẩn hoá', detail: 'chia cho độ dài để ‖v‖ = 1; có mô hình tự làm, có mô hình để bạn làm', tone: 'accent' },
        { label: 'Vector index', detail: 'lưu vector kèm id và metadata, và trả lời truy vấn láng giềng gần nhất', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Cosine similarity', definition: '`cos(a, b) = a·b / (‖a‖ ‖b‖)`, từ −1 tới 1. Nó chỉ so sánh hướng; độ dài của cả hai vector bị triệt tiêu. Cosine **distance** là `1 − cos`, chính là dạng mà toán tử `<=>` của pgvector trả về.' },
        { term: 'Tích vô hướng (dot product, inner product)', definition: '`a·b = Σ aᵢbᵢ`. Nó tăng theo cả hướng lẫn độ dài, nên một vector dài có thể thắng một vector ngắn nhưng cùng hướng hơn. Rẻ nhất để tính: không cần căn bậc hai.' },
        { term: 'Khoảng cách Euclid (L2)', definition: '`‖a − b‖`, khoảng cách theo đường thẳng. Càng nhỏ càng gần. Nó tính cả chênh lệch về độ dài.' },
        { term: 'Chuẩn hoá (normalization)', definition: 'Chia một vector cho độ dài của nó. Trên vector đơn vị, `a·b = cos(a, b)` và `‖a − b‖² = 2 − 2·cos(a, b)`, nên cả ba độ đo cho cùng một thứ hạng.' },
        { term: 'Exact kNN', definition: 'Chấm điểm truy vấn với mọi vector đã lưu rồi giữ k kết quả tốt nhất. Luôn đúng; chi phí tăng tuyến tính theo kho dữ liệu.' },
        { term: 'ANN', definition: 'Approximate nearest neighbour: một index chỉ chấm điểm một phần nhỏ, nhiều triển vọng của các vector, chấp nhận bỏ sót vài láng giềng để đổi lấy độ trễ thấp hơn nhiều.' },
      ],
    },
    {
      type: 'code',
      title: 'Ba độ đo, tính bằng tay',
      code: `truy vấn q = [0.6, 0.8]          (‖q‖ = 1)

doc   vector       ‖d‖    cosine   dot     L2
d1    [3.0, 4.0]   5.0    1.000    5.00    4.000   cùng hướng, dài
d2    [0.8, 0.6]   1.0    0.960    0.96    0.283
d3    [0.0, 1.0]   1.0    0.800    0.80    0.632

thứ hạng  cosine: d1 d2 d3    dot: d1 d2 d3    L2: d2 d3 d1   ← không khớp

chuẩn hoá d1 → [0.6, 0.8]:
d1    [0.6, 0.8]   1.0    1.000    1.00    0.000
thứ hạng  cosine: d1 d2 d3    dot: d1 d2 d3    L2: d1 d2 d3   ← khớp
kiểm tra  L2(d2)² = 0.08 = 2 − 2 × 0.96`,
    },
    {
      type: 'table',
      head: ['Độ đo', 'So sánh', 'Thiết lập thường gặp', 'Cần để ý'],
      rows: [
        ['Cosine', 'chỉ hướng', 'pgvector `vector_cosine_ops`, đa số mô hình văn bản', 'tốn công hơn dot một chút cho mỗi lần so sánh'],
        ['Dot product', 'hướng và độ dài', 'FAISS `IndexFlatIP` trên vector đã chuẩn hoá', 'vector dài sẽ thắng nếu bạn quên chuẩn hoá'],
        ['L2', 'vị trí, kể cả độ dài', 'FAISS `IndexFlatL2`, pgvector `vector_l2_ops`', 'chỉ cho thứ hạng giống cosine trên vector đơn vị'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Dùng đúng độ đo mà mô hình được huấn luyện, và chuẩn hoá cả hai phía',
      text: 'Model card cho bạn biết mô hình được huấn luyện với độ tương đồng nào; với đa số mô hình embedding văn bản, đó là cosine. Một số API đã trả về vector đơn vị sẵn (các mô hình `text-embedding-3` của OpenAI là vậy); với sentence-transformers bạn phải yêu cầu bằng `normalize_embeddings=True`. Nếu bạn lưu vector chưa chuẩn hoá rồi tìm bằng dot product hoặc L2, độ dài sẽ lọt vào thứ hạng mà không có lỗi nào được báo. Hãy chuẩn hoá vector được lưu và vector truy vấn theo cùng một cách, và kiểm tra `‖v‖` trên một mẫu.',
    },
    {
      type: 'p',
      text: '**Tìm kiếm ngữ nghĩa và tìm kiếm từ khoá.** Embedding bắt được các cách diễn đạt khác nhau (“sign-on keeps looping” tìm ra bài viết về vòng lặp redirect của SSO) nhưng yếu với token chính xác: mã lỗi, mã sản phẩm, số phiên bản và những cái tên mô hình chưa từng thấy. Tìm kiếm từ khoá như BM25 thì ngược lại. Hệ thống tìm kiếm thực tế thường chạy cả hai rồi trộn hai bảng xếp hạng, ví dụ bằng reciprocal rank fusion.',
    },
    { type: 'heading', text: 'Tìm láng giềng cho nhanh' },
    {
      type: 'p',
      text: 'Tìm kiếm chính xác trên 10 triệu vector 768 chiều là 7,7 tỷ phép nhân-cộng cho mỗi truy vấn. Các index ANN tránh phần lớn khối lượng đó bằng cách tổ chức vector sao cho một truy vấn chỉ ghé một phần nhỏ, nhiều triển vọng. Cái giá phải trả là **recall**: một số láng giềng gần nhất thật sự không bao giờ được ghé tới. Index ANN nào cũng có một nút chỉnh lúc tìm kiếm để đổi độ trễ lấy recall, và thiết lập đúng là thiết lập rẻ nhất đạt được mức recall bạn cần, đo trên chính dữ liệu của bạn.',
    },
    {
      type: 'table',
      head: ['Index', 'Cách tìm kiếm', 'Nút chỉnh', 'Đánh đổi'],
      rows: [
        ['Flat', 'chấm điểm mọi vector', 'không có', 'chính xác; chi phí tuyến tính; là ground truth để đo các index khác'],
        ['IVF-Flat', 'k-means chia vector thành `nlist` list; truy vấn quét `nprobe` list có centroid gần nhất', '`nlist` lúc dựng; `nprobe` lúc truy vấn (FAISS mặc định 1, `ivfflat.probes` của pgvector mặc định `sqrt(lists)` từ bản 1.0, trước đó là 1)', 'cần dữ liệu để huấn luyện; láng giềng nằm ngay bên kia ranh giới list bị bỏ sót khi `nprobe` thấp'],
        ['HNSW', 'đi tham lam trên một đồ thị lân cận nhiều tầng, giữ một danh sách ứng viên cỡ `ef_search`', '`M` và `ef_construction` lúc dựng; `ef_search` lúc truy vấn (`hnsw.ef_search` của pgvector mặc định 40)', 'recall cao với độ trễ thấp; tốn bộ nhớ hơn và dựng chậm hơn'],
      ],
    },
    {
      type: 'code',
      title: 'Đo recall@k so với brute force (FAISS)',
      code: `import faiss, numpy as np

faiss.normalize_L2(xb); faiss.normalize_L2(xq)      # vector đơn vị: inner product = cosine
d = xb.shape[1]

flat = faiss.IndexFlatIP(d); flat.add(xb)
_, truth = flat.search(xq, 10)                       # top-10 chính xác: ground truth

ivf = faiss.IndexIVFFlat(faiss.IndexFlatIP(d), d, 64, faiss.METRIC_INNER_PRODUCT)
ivf.train(xb); ivf.add(xb)

for nprobe in (1, 4, 8, 16):
    ivf.nprobe = nprobe
    _, found = ivf.search(xq, 10)
    recall = np.mean([len(set(f) & set(t)) / 10 for f, t in zip(found, truth)])
    print(nprobe, round(recall, 3))`,
    },
    {
      type: 'p',
      text: '**recall@k** là tỷ lệ trong k láng giềng gần nhất thật sự mà index trả về được: `|top-k của ANN ∩ top-k chính xác| / k`, lấy trung bình trên một tập truy vấn sát thực tế. Nó chỉ đo riêng index, không đo việc các láng giềng có hữu ích hay không; đó là một bài đánh giá truy xuất khác. Hãy báo cáo nó cùng với độ trễ hoặc khối lượng công việc mỗi truy vấn, đo lại khi kho dữ liệu hoặc mô hình thay đổi, và giữ riêng một nhóm truy vấn có dùng bộ lọc, vì đó thường là nơi recall sụp đổ.',
    },
    { type: 'heading', text: 'Bộ lọc, bản trùng lặp và hub' },
    {
      type: 'callout',
      tone: 'info',
      title: 'Lọc trước hay sau khi tìm ANN?',
      text: 'Post-filter là xin index top k rồi bỏ đi các dòng không qua bộ lọc, nên một bộ lọc có tính chọn lọc cao có thể để lại cho bạn ít hơn k kết quả rất nhiều. README của pgvector đưa ra phép tính: nếu một điều kiện khớp 10% số dòng, với HNSW và `hnsw.ef_search` mặc định là 40 và không dùng iterative scan, trung bình chỉ khoảng 4 dòng khớp. Các cách sửa, từ tổng quát nhất trở xuống: để engine áp bộ lọc ngay trong lúc quét index; chuyển sang tìm kiếm chính xác trên các dòng khớp khi bộ lọc chọn lọc cao (Qdrant và Weaviate tự làm việc này khi dưới một ngưỡng); dùng iterative index scan (`hnsw.iterative_scan`, pgvector 0.8 trở lên, bật sẵn cho HNSW từ bản 1.0); hoặc phân vùng index theo khoá lọc, chẳng hạn mỗi tenant một phân vùng.',
    },
    {
      type: 'list',
      items: [
        'Chọn độ đo theo model card, chuẩn hoá khi nạp và khi truy vấn, và dùng cùng một phiên bản mô hình cho cả hai.',
        'Dựng ground truth bằng tìm kiếm chính xác trên một mẫu truy vấn thật, rồi chỉnh `nprobe` hoặc `ef_search` cho tới khi recall@k đạt mục tiêu với độ trễ chấp nhận được.',
        'Đo recall riêng cho các truy vấn có bộ lọc và cho các tenant hoặc danh mục nhỏ.',
        'Khử trùng lặp khi nạp: hash văn bản đã chuẩn hoá để bắt bản sao y hệt, và kiểm tra xem đã có vector nào với cosine rất cao chưa để bắt bản gần trùng.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Bản trùng lặp và hub chiếm chỗ của câu trả lời',
      text: 'Các chunk giống hệt nhau cho vector giống hệt nhau, nên năm bản sao của cùng một câu FAQ có thể lấp kín top 5 và đẩy mọi thứ khác ra ngoài. Một hiệu ứng tinh vi hơn trong không gian nhiều chiều là **hubness**: một vài vector, thường là văn bản chung chung hoặc boilerplate, xuất hiện trong danh sách láng giềng gần nhất của một phần lớn các truy vấn. Hãy đếm số lần mỗi id xuất hiện trong kết quả top-k trên log truy vấn của bạn; những id hiện ra cho cả các truy vấn chẳng liên quan là hub, đáng bị loại bỏ hoặc giảm trọng số.',
    },
    {
      type: 'p',
      text: '**Những gì công trình này đơn giản hoá.** Bài lab và thử thách dùng vector tổng hợp 16 chiều được gom theo chủ đề, vài nghìn dòng, và một index IVF-Flat nhỏ viết riêng để chạy trong trình duyệt. “Độ trễ” được tính bằng số phép tính khoảng cách mỗi truy vấn, vốn là phần chi phối một lần quét flat hay IVF, nhưng độ trễ thật còn phụ thuộc vào băng thông bộ nhớ, SIMD, cache và, với HNSW, việc duyệt đồ thị. Các con số recall là thật: chúng đến từ việc chạy index so với brute force.',
    },
  ],
  check: [
    {
      question: 'Một mô hình trả về vector có độ dài khác nhau và model card của nó dặn dùng cosine similarity. Bạn lưu nguyên các vector đó rồi tìm bằng dot product. Chuyện gì xảy ra?',
      options: [
        'Không sao cả; dot product và cosine luôn xếp hạng giống nhau',
        'Các vector dài hơn được lợi thế về thứ hạng, chẳng liên quan gì tới ý nghĩa',
        'Index từ chối các vector không có độ dài đơn vị',
        'Recall tăng lên, vì dot product dùng nhiều thông tin hơn',
      ],
      answer: 1,
      explanation: 'Dot product bằng ‖a‖‖b‖·cos(a, b). Khi chưa chuẩn hoá, độ dài của vector được lưu nhân vào mọi điểm số, nên vector dài thắng. Trên vector đơn vị, dot product và cosine là một.',
    },
    {
      question: 'Hai vector đơn vị có cosine similarity 0,96. Khoảng cách L2 giữa chúng là bao nhiêu?',
      options: ['0,04', 'Khoảng 0,28', '0,96', 'Khoảng 1,96'],
      answer: 1,
      explanation: 'Với vector đơn vị, ‖a − b‖² = 2 − 2·cos = 2 − 1,92 = 0,08, nên ‖a − b‖ ≈ 0,283. Vì đây là một hàm đơn điệu của cosine, L2 và cosine cho cùng một thứ hạng trên vector đã chuẩn hoá.',
    },
    {
      question: 'Một index IVF có nlist = 64 và nprobe = 1. Recall@10 so với brute force là 0,65. Cách trực tiếp nhất để nâng nó lên là gì?',
      options: [
        'Tăng nprobe, để mỗi truy vấn quét thêm các list gần nhất',
        'Giảm k từ 10 xuống 5',
        'Chuyển từ cosine sang dot product',
        'Thêm chiều cho các vector',
      ],
      answer: 0,
      explanation: 'Khi chỉ dò một list, mọi láng giềng thật mà k-means đặt vào list bên cạnh đều vô hình. Dò thêm list sẽ tìm ra chúng, đổi lại phải quét nhiều vector hơn; ef_search của HNSW đóng đúng vai trò này.',
    },
    {
      question: 'Recall@10 của một index ANN được đo như thế nào?',
      options: [
        'Bằng cách hỏi người dùng xem 10 kết quả đầu có hữu ích không',
        'Bằng tỷ lệ trong top 10 chính xác, từ tìm kiếm brute force, mà tìm kiếm ANN cũng trả về',
        'Bằng cosine similarity của kết quả đầu tiên',
        'Bằng số kết quả trả về chia cho 10',
      ],
      answer: 1,
      explanation: 'Recall@k so sánh index với tìm kiếm chính xác trên cùng các truy vấn: |top-k của ANN ∩ top-k chính xác| / k. Mức hữu ích với người dùng là một bài đánh giá khác; bài này tách riêng phần mà phép xấp xỉ làm mất.',
    },
    {
      question: 'Một index dùng chung chứa tài liệu của mọi tenant. Ứng dụng tìm top 10 rồi chỉ giữ các dòng của tenant hiện tại. Một tenant chiếm 3% số dòng thường chỉ nhận 0 hoặc 1 kết quả. Vì sao?',
      options: [
        'Vector của các tenant nhỏ không được chuẩn hoá',
        'Bộ lọc chạy sau khi top 10 đã được chọn, và dòng của các tenant khác đã lấp kín nó',
        'nprobe quá cao',
        'Index hết bộ nhớ',
      ],
      answer: 1,
      explanation: 'Một post-filter chỉ có thể bỏ bớt kết quả. Hãy áp bộ lọc như một phần của phép tìm kiếm, dùng tìm kiếm chính xác trên các dòng khớp khi bộ lọc chọn lọc cao, hoặc phân vùng theo tenant.',
    },
  ],
};
