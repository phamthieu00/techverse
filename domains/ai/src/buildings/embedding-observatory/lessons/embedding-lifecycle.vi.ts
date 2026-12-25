import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Vector thuộc về một mô hình' },
    {
      type: 'p',
      text: 'Bài đầu tiên của toà nhà này kết thúc với một hệ thống tìm kiếm chạy được. Bài này nói về những năm sau đó: mô hình bị thay, kho tài liệu lớn hơn bộ nhớ, và không ai nhận ra khi chất lượng tụt dần. Đằng sau phần lớn rắc rối là một sự thật. **Một vector chỉ có ý nghĩa so với các vector khác của cùng mô hình.** Việc huấn luyện bắt đầu từ các số ngẫu nhiên, nên hai mô hình đặt cùng một ý ở hai hướng khác nhau, dù cả hai đều trả về 1.024 số. Cosine giữa chúng là một con số không nói lên điều gì, và không cơ sở dữ liệu, phép kiểm tra kiểu hay index nào phản đối nó.',
    },
    {
      type: 'table',
      head: ['Thay đổi', 'Bạn thấy gì', 'Cần làm gì'],
      rows: [
        ['Mô hình khác, số chiều khác', 'lỗi ngay ở lần insert đầu tiên', 'một cột hoặc index mới, và embed lại tất cả'],
        ['Mô hình khác, cùng số chiều', 'không lỗi; tìm kiếm trả về văn bản không liên quan', 'như trên, và bạn phải tự nhận ra'],
        ['Cùng tên, khác revision, pooling hoặc tiền tố (`query:`, `passage:`)', 'không lỗi; điểm số lệch ít hoặc nhiều', 'ghim đúng revision và thiết lập; embed lại nếu chúng đã đổi'],
        ['Cách chia chunk hoặc làm sạch văn bản khác', 'không gian vẫn vậy, văn bản thì không', 'embed lại các tài liệu bị ảnh hưởng; trộn lẫn thì an toàn nhưng không đồng đều'],
        ['Dạng lưu trữ khác của cùng các vector', 'thứ tự hơi khác', 'dựng lại index; không cần tới văn bản'],
      ],
    },
    {
      type: 'p',
      text: 'Từ đó suy ra văn bản gốc mới là tài sản thật, còn vector chỉ là một bản cache của nó. Hãy giữ văn bản, hoặc cách lấy lại nó, và lưu kèm mỗi dòng những gì đã tạo ra nó: tên và revision của mô hình, phiên bản của văn bản, thiết lập chia chunk. Các cột đó tốn vài byte, và biến câu hỏi “dòng nào sai?” từ một cuộc điều tra thành một mệnh đề `WHERE`.',
    },
    { type: 'heading', text: 'Chuyển sang mô hình mới mà không gián đoạn' },
    {
      type: 'p',
      text: 'Không thể embed lại cả kho tài liệu trong chớp mắt, và mọi người vẫn sửa nó trong lúc bạn làm. Vì vậy vector mới có index riêng, và trong một thời gian cả hai đều được cập nhật. Thứ tự các bước rất quan trọng: phải ghi vào cả hai phía **trước** khi bắt đầu nạp lại dữ liệu cũ (backfill), để một thay đổi dù rơi vào sau hay trước chỗ backfill đang chạy thì đều được bắt lấy.',
    },
    {
      type: 'sequence',
      title: 'Hai index song song và một lần chuyển',
      actors: ['Tìm kiếm', 'Worker', 'Index cũ', 'Index mới'],
      messages: [
        { from: 1, to: 2, label: 'mọi thay đổi, mô hình cũ', note: 'người dùng vẫn tìm ở đây' },
        { from: 1, to: 3, label: 'mọi thay đổi, mô hình mới', note: 'bắt đầu trước tiên' },
        { from: 1, to: 3, label: 'backfill mọi dòng cũ hơn', note: 'theo lô, từ văn bản gốc' },
        { from: 1, to: 3, label: 'đối soát phiên bản và id', note: 'không gì lỗi thời, không gì thiếu' },
        { from: 0, to: 3, label: 'truy vấn bóng (shadow)', note: 'so sánh trên các câu hỏi có nhãn' },
        { from: 0, to: 3, label: 'chuyển mô hình và index trong một thiết lập', note: 'index cũ vẫn sẵn sàng để quay lui' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Backfill có thể ghi đè hiện tại',
      text: 'Một lô đọc bài viết, chờ dịch vụ embedding, rồi ghi kết quả. Nếu bài được sửa trong khoảng đó, lần ghi muộn sẽ thay vector mới bằng vector cũ. Hãy ghi có điều kiện: `... ON CONFLICT (id) DO UPDATE SET ... WHERE chunks_v2.text_version <= excluded.text_version`. Và cuối cùng hãy đối soát bằng cách so phiên bản, đừng so số dòng, vì số dòng sẽ khớp.',
    },
    {
      type: 'p',
      text: 'Hãy đánh giá mô hình mới trên câu hỏi **của bạn**, bằng recall@k hoặc nDCG so với nhãn, chứ không theo một bảng xếp hạng công khai hay theo điểm số thô. Giá trị cosine phân bố khác nhau ở mỗi mô hình: 0,45 có thể là khớp rất tốt ở mô hình này và chỉ là nhiễu ở mô hình kia. Mọi ngưỡng tương đồng, mọi quy tắc “không có câu trả lời” và mọi điểm số được cộng với điểm khác đều phải chọn lại. Việc xoá cũng cần cẩn thận như việc sửa: một tài liệu bị xoá trong lúc backfill không được phép sống lại trong index mới.',
    },
    { type: 'heading', text: 'Vector ngắn hơn' },
    {
      type: 'p',
      text: 'Thứ mà vector index tiêu tốn là bộ nhớ, và kích thước một vector bằng số chiều nhân số byte mỗi số. Có thể giảm thừa số đầu nếu mô hình được huấn luyện cho việc đó. **Matryoshka representation learning** (Kusupati và cộng sự, 2022) áp hàm mất mát lên nhiều phần đầu của vector cùng lúc, nên 64, 128 hay 256 số đầu tự chúng đã dùng được và các số sau bổ sung chi tiết. Các mô hình `text-embedding-3` của OpenAI có tham số `dimensions`, và nhiều mô hình mở ghi rõ trong model card những độ dài được hỗ trợ. Cắt vector của một mô hình **không** được huấn luyện theo cách này là vứt đi một phần ý nghĩa tuỳ tiện.',
    },
    {
      type: 'code',
      title: 'Cắt, rồi chuẩn hoá lại',
      code: `import numpy as np

def shorten(v, dims):
    head = v[..., :dims]
    return head / np.linalg.norm(head, axis=-1, keepdims=True)

v = np.array([0.6, 0.0, 0.8])      # độ dài 1
w = np.array([0.8, 0.6, 0.0])      # độ dài 1

v[:2]                 # [0.6, 0.0]   độ dài 0.6   <- mất điểm vì ngắn
w[:2]                 # [0.8, 0.6]   độ dài 1.0
shorten(v, 2)         # [1.0, 0.0]   độ dài 1.0   <- chỉ hướng là quan trọng`,
    },
    {
      type: 'p',
      text: 'Bước thứ hai là bước hay bị quên. Phần đầu của một vector đơn vị ngắn hơn 1, và ngắn hơn bao nhiêu thì mỗi văn bản một khác. Cosine chia phần đó đi, nhưng một index dùng dot product sẽ thưởng cho văn bản tình cờ mất ít nhất. Truy vấn phải được cắt và chuẩn hoá y hệt như các vector đã lưu.',
    },
    { type: 'heading', text: 'Ít bit hơn, và nhìn lại lần hai' },
    {
      type: 'table',
      head: ['Lưu dưới dạng', 'Số byte cho 1.024 số', '20 triệu vector', 'Mất gì'],
      rows: [
        ['float32', '4.096', '81,9 GB', 'không gì; đây là mốc so sánh'],
        ['float16 (`halfvec` trong pgvector)', '2.048', '41,0 GB', 'rất ít với đa số mô hình'],
        ['int8', '1.024', '20,5 GB', 'làm tròn về 256 bậc ở mỗi chiều'],
        ['nhị phân', '128', '2,6 GB', 'mọi thứ trừ dấu của từng số'],
        ['Liên kết của đồ thị HNSW, M = 16', 'khoảng 130 tới 160', 'khoảng 3 GB', 'cộng thêm vào bất kỳ dạng nào ở trên'],
      ],
    },
    {
      type: 'p',
      text: '**Lượng tử hoá** (quantization) lưu mỗi số với độ chính xác thấp hơn. Với int8, khoảng giá trị của từng chiều được đo trên một mẫu rồi chia thành 256 bậc, nên mẫu phải giống dữ liệu thật: giá trị nằm ngoài khoảng sẽ bị cắt về biên. Dạng nhị phân giữ một bit cho mỗi số và so sánh bằng khoảng cách Hamming, tức số bit khác nhau. Thứ tự bị mất được sửa bằng **chấm lại** (rescoring): lấy từ index nhỏ nhiều ứng viên hơn mức cần, rồi chỉ chấm điểm số đó bằng vector đầy đủ, vốn có thể nằm trên đĩa. Trong các phép đo do Hugging Face và mixedbread.ai công bố cho `mxbai-embed-large-v1`, vector nhị phân giữ được khoảng 92,5% chất lượng truy xuất khi không chấm lại và khoảng 96,5% khi có; int8 giữ khoảng 97%, và khoảng 99% khi có chấm lại. Mô hình khác có thể mất nhiều hơn, nên hãy đo trên mô hình của bạn.',
    },
    {
      type: 'code',
      title: 'Lượt đầu nhị phân, lượt sau vector đầy đủ (pgvector)',
      code: `CREATE INDEX CONCURRENTLY chunks_bits ON chunks
  USING hnsw ((binary_quantize(embedding)::bit(1024)) bit_hamming_ops);

SET hnsw.ef_search = 100;          -- ít nhất bằng số kết quả của lượt đầu

SELECT id, title
FROM (
  SELECT id, title, embedding
  FROM chunks
  ORDER BY binary_quantize(embedding)::bit(1024) <~> binary_quantize($1::vector(1024))
  LIMIT 100                        -- ứng viên, do index nhỏ chọn
) AS candidates
ORDER BY embedding <=> $1          -- thứ tự cuối, theo vector đầy đủ
LIMIT 10;`,
    },
    {
      type: 'list',
      items: [
        '**Tính kích thước index trước.** Số dòng × (byte mỗi vector + liên kết đồ thị) nên nằm gọn trong bộ nhớ và còn chỗ để lớn thêm. Một lần tìm HNSW nhảy giữa những phần xa nhau của đồ thị, và mỗi bước nhảy không có sẵn trong bộ nhớ phải chờ đĩa.',
        '**Rồi đo phần mất mát.** So tìm kiếm trên bản nén với tìm kiếm chính xác trên vector đầy đủ, với truy vấn thật, bằng recall@k.',
        '**Rồi mua lại nó.** Tăng số ứng viên cho tới khi recall không tăng nữa. Mỗi ứng viên là một lần đọc vector đầy đủ ở mỗi truy vấn, nên bội số lớn nhất không phải là tốt nhất.',
        '**Đừng mong chấm lại tìm ra thứ mà lượt đầu đã bỏ mất.** Nó chỉ sắp xếp lại các ứng viên. Nếu dòng đúng không nằm trong số đó thì không lượt thứ hai nào cứu được.',
        '**Giữ lại vector đầy đủ.** Không có chúng thì không có gì để chấm lại, và mỗi dạng lưu trữ mới đồng nghĩa với việc trả tiền embedding thêm lần nữa.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Kết hợp chúng theo đúng thứ tự',
      text: 'Cắt ngắn và lượng tử hoá nhân với nhau: 256 số ở dạng int8 nhỏ hơn 1.024 số float32 tới 16 lần. Nhưng cả hai cũng lấy đi thông tin, và một vector nhị phân 256 bit không còn lại bao nhiêu. Hãy thay đổi từng thừa số một và đo sau mỗi bước. Lab trong toà nhà này cho thấy điểm mà phép nén mạnh hơn không thể sửa lại được trong phạm vi ngân sách.',
    },
    { type: 'heading', text: 'Nhận ra khi có chuyện' },
    {
      type: 'p',
      text: 'Có hai chuyện khác nhau cùng được gọi là **drift** (trôi lệch). Bộ mã hoá có thể thay đổi: một lần cập nhật thư viện, một mô hình mặc định khác, một tiền tố bị mất. Và thế giới có thể thay đổi: sản phẩm mới, từ mới, ngôn ngữ khác, những câu hỏi năm ngoái chưa ai hỏi. Cả hai đều không sinh ra lỗi. Chuyện thứ nhất là một khiếm khuyết và có thể kiểm tra chính xác; chuyện thứ hai diễn ra dần dần và lộ ra trong phân bố của truy vấn và điểm số.',
    },
    {
      type: 'list',
      items: [
        '**Văn bản canary.** Mỗi ngày embed mười văn bản cố định bằng từng dịch vụ có ghi hoặc truy vấn, rồi so với vector đã lưu. Cosine phải bằng 1, chỉ sai số làm tròn. Khác đi nghĩa là bộ mã hoá đã thay đổi.',
        '**Từ chối trộn lẫn.** Lưu tên mô hình cùng index, gửi nó kèm mỗi truy vấn và mỗi lần ghi, và từ chối khi không khớp.',
        '**Chất lượng theo tuổi.** Chạy bộ câu hỏi có nhãn, nhóm theo ngày của tài liệu. Con số trung bình trên tất cả sẽ che mất một vấn đề chỉ ảnh hưởng tới các dòng mới.',
        '**Điểm số theo thời gian.** Theo dõi trung vị độ tương đồng của kết quả đầu tiên và tỷ lệ tìm kiếm nằm dưới ngưỡng. Giảm dần có nghĩa là câu hỏi đang rời xa nội dung.',
        '**Nhãn mới.** Mỗi tháng thêm các câu hỏi thật gần đây vào bộ đánh giá. Một bộ từ hai năm trước chỉ đo hệ thống tìm kiếm của hai năm trước.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá điều gì',
      text: 'Phần mô phỏng, lab và thử thách dùng 1.200 tài liệu tổng hợp, mỗi tài liệu 256 số, và hai mô hình tự nghĩ ra. Vector nén được quét toàn bộ thay vì qua một đồ thị, nên mọi mất mát bạn thấy đều do phép nén. Các giá trị recall được tính ra chứ không viết sẵn. Bộ nhớ được tính cho 20 triệu vector thật có 1.024 chiều. Với mô hình thật các tỷ lệ sẽ khác, nên hãy đo trên mô hình của bạn.',
    },
  ],
  check: [
    {
      question: 'Một nhóm chuyển truy vấn sang mô hình embedding mới có cùng số chiều và để nguyên 5 triệu vector đã lưu. Chuyện gì xảy ra?',
      options: [
        'Cơ sở dữ liệu từ chối truy vấn vì mô hình khác nhau',
        'Kết quả kém đi đôi chút cho tới khi index được dựng lại',
        'Kết quả tốt hơn cho truy vấn và giữ nguyên cho tài liệu',
        'Tìm kiếm vẫn thành công và trả về văn bản không liên quan gì tới truy vấn',
      ],
      answer: 3,
      explanation: 'Hình dạng khớp nên không gì phản đối. Nhưng hai không gian không liên quan tới nhau, và cosine giữa chúng gần như ngẫu nhiên. Dựng lại index không giúp gì, vì nó vẫn chứa các vector cũ. Mọi tài liệu phải được embed bằng mô hình mới.',
    },
    {
      question: 'Trong một cuộc di chuyển với hai index, vì sao phải ghi song song trước khi backfill?',
      options: [
        'Vì backfill nhanh hơn khi index mới đã có sẵn dòng',
        'Để một tài liệu thay đổi sau khi lô của nó đã xử lý xong vẫn tới được index mới',
        'Vì mô hình mới phải khởi động với lượng dữ liệu nhỏ',
        'Để người dùng tìm được trên index mới ngay trong lúc backfill',
      ],
      answer: 1,
      explanation: 'Backfill đi qua mỗi tài liệu đúng một lần. Một lần sửa tới sau chỉ đi tới nơi mà các lần ghi đi tới. Nếu đó chỉ là index cũ thì index mới đã lỗi thời ngay từ ngày đầu.',
    },
    {
      question: 'Một index 50 triệu vector, mỗi vector 768 số float32. Các vector chiếm bao nhiêu bộ nhớ, và bao nhiêu ở dạng int8?',
      options: [
        'Khoảng 154 GB, và khoảng 38 GB',
        'Khoảng 38 GB, và khoảng 10 GB',
        'Khoảng 154 GB, và khoảng 5 GB',
        'Khoảng 307 GB, và khoảng 77 GB',
      ],
      answer: 0,
      explanation: '768 × 4 byte = 3.072 byte, nhân 50 triệu = 153,6 GB. int8 dùng một byte thay vì bốn: 38,4 GB. Dạng nhị phân sẽ chiếm 96 byte mỗi vector, tức 4,8 GB. Trong mọi trường hợp, liên kết đồ thị phải cộng thêm.',
    },
    {
      question: 'Một index nhị phân trả thẳng top 10, với recall@10 bằng 0,6. Lấy 100 ứng viên rồi chấm lại bằng vector đầy đủ thì được 0,93. Điều gì giải thích sự cải thiện?',
      options: [
        'Vector đầy đủ được dùng để tìm lại toàn bộ kho lần thứ hai',
        'Một trăm ứng viên nghĩa là số kết quả hiển thị nhiều gấp mười',
        'Phần lớn láng giềng thật đã nằm trong 100 ứng viên, chỉ là sai thứ tự',
        'Chấm lại khôi phục các bit mà phép lượng tử hoá đã lấy khỏi index',
      ],
      answer: 2,
      explanation: 'Các bit dấu đủ tốt để tới gần, không đủ để xếp thứ tự chi tiết. Chấm lại sắp xếp chính xác 100 ứng viên. Phần 0,07 còn thiếu là những láng giềng không nằm trong 100 ứng viên, và không lượt thứ hai nào đưa chúng trở lại được.',
    },
  ],
};
