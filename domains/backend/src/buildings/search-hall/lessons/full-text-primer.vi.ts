import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Vì sao cơ sở dữ liệu là chưa đủ' },
    {
      type: 'p',
      text: '`WHERE title ILIKE \'%áo%\'` đọc từng dòng, tìm ra cả "báo giấy", bỏ sót người gõ "ao", và không hề biết trong 3.000 kết quả thì cái nào nên đứng đầu. Một **máy tìm kiếm toàn văn** (full-text) giải các bài toán này trong hai bước. Trước khi tìm, nó biến mỗi văn bản thành danh sách các từ đã chuẩn hoá và giữ một bảng tra từ từ tới tài liệu. Khi tìm, nó tra vài từ và tính xem tài liệu nào phù hợp nhất. Elasticsearch và OpenSearch là hai máy chủ nổi tiếng nhất cho việc này. Cả hai đều dựng trên thư viện **Lucene**, và những gì dưới đây đúng cho cả hai trừ khi có ghi chú. PostgreSQL có một phiên bản nhỏ hơn của cùng ý tưởng (`tsvector` với index GIN), và với một danh mục vừa phải thì như vậy thường là đủ.',
    },
    { type: 'heading', text: 'Phân tích: từ văn bản tới term' },
    {
      type: 'p',
      text: '**Analyzer** là một dây chuyền: character filter làm sạch văn bản, một **tokenizer** cắt nó thành từ, và các **token filter** biến đổi các từ. Kết quả gọi là **term**. Việc tìm kiếm so các term theo từng byte, ngoài ra không so gì khác. Vì vậy analyzer quyết định cái gì được coi là bằng nhau.',
    },
    {
      type: 'table',
      head: ['Bước', 'Đầu vào', 'Đầu ra', 'Hệ quả'],
      rows: [
        ['Tokenizer `standard`', 'Áo khoác KB-2201', 'Áo, khoác, KB, 2201', 'Cắt ở khoảng trắng và hầu hết dấu câu, kể cả trong mã sản phẩm'],
        ['`lowercase`', 'Áo', 'áo', 'Chữ hoa và chữ thường như nhau'],
        ['`asciifolding`', 'áo, đèn', 'ao, den', 'Dấu không còn quan trọng'],
        ['`stemmer` (tiếng Anh)', 'jackets, running', 'jacket, run', 'Số ít tìm ra số nhiều; đôi khi các từ không liên quan cũng gặp nhau'],
        ['`stop`', 'the, of', '(bị bỏ)', 'Ngày nay hiếm khi đáng làm: BM25 vốn gần như không cho từ phổ biến trọng lượng nào'],
      ],
    },
    {
      type: 'p',
      text: 'Nếu không cấu hình gì thêm, field text dùng analyzer `standard`: tokenizer này cộng với `lowercase`, không stemming, không bỏ dấu, không stop word. Đừng đoán một analyzer làm gì. Hãy hỏi nó:',
    },
    {
      type: 'code',
      title: 'Hai field cho một tiêu đề, và chúng biến nó thành gì',
      code: `PUT /products_v8
{ "settings": { "analysis": { "analyzer": {
      "folded": { "tokenizer": "standard", "filter": ["lowercase", "asciifolding"] } } } },
  "mappings": { "properties": {
      "title": { "type": "text",
                 "fields": { "folded": { "type": "text", "analyzer": "folded" } } },
      "sku":   { "type": "keyword", "normalizer": "lowercase" } } } }

$ curl -s 'http://search:9200/products_v8/_analyze' -H 'Content-Type: application/json' \\
    -d '{"field": "title.folded", "text": "Đèn bàn KB-2201"}' | jq -c '[.tokens[].token]'
["den","ban","kb","2201"]`,
    },
    { type: 'heading', text: 'Tiếng Việt: khoảng trắng nằm trong từ, nghĩa nằm ở dấu' },
    {
      type: 'list',
      items: [
        '**Khoảng trắng không ngăn cách từ mà ngăn cách âm tiết.** "Bàn phím" trở thành `bàn` và `phím`, và tìm kiếm với `or` sẽ ra cả "bàn chải". Hãy yêu cầu khớp tất cả hoặc phần lớn các term, và thêm một mệnh đề `match_phrase` để thưởng điểm cho các âm tiết đứng liền nhau. Tách từ đúng nghĩa cần có từ điển, thứ mà các tokenizer có sẵn không có cho tiếng Việt.',
        '**Người dùng gõ không dấu.** "ao khoac" phải tìm ra "áo khoác", vì vậy mới có field bỏ dấu.',
        '**Nhưng dấu mang nghĩa.** "Ví da" và "vỉ đá" bỏ dấu đi đều thành `vi da`. Vì vậy hãy giữ cả field nguyên dấu và cộng hai điểm số lại (`multi_match` với `"type": "most_fields"`): ai chịu khó gõ dấu thì được thưởng.',
        '**Cùng một chữ có thể được lưu theo hai cách**, thành một ký tự dựng sẵn hoặc thành chữ cái gốc kèm dấu tổ hợp. `asciifolding` chỉ xử lý loại thứ nhất. Hãy chuẩn hoá văn bản về NFC trước khi đánh index, hoặc dùng plugin ICU (`icu_folding`).',
        '**Không cần stemming**, vì từ tiếng Việt không biến đổi hình thái.',
      ],
    },
    { type: 'heading', text: 'Inverted index' },
    {
      type: 'code',
      title: 'Term, tài liệu, vị trí',
      code: `1: áo khoác nam        2: áo thun nam        3: giá treo áo khoác

term     tài liệu (vị trí)
ao       1 (0)   2 (0)   3 (2)
gia      3 (0)
khoac    1 (1)   3 (3)
nam      1 (2)   2 (2)
thun     2 (1)
treo     3 (1)

"ao khoac", cả hai từ    ->  {1, 2, 3} ∩ {1, 3} = {1, 3}
dưới dạng cụm từ         ->  khoac đứng ngay sau ao: 1 và 3`,
    },
    {
      type: 'p',
      text: 'Các term được sắp xếp, nên một lần tra chỉ mất vài bước kể cả giữa hàng triệu term, và chỉ danh sách của các term có trong truy vấn mới phải đọc. Ký tự đại diện đứng đầu (`*khoac`) phá mất lợi thế đó, vì khi ấy phải xét mọi term. Lucene ghi index thành các **segment** không bao giờ thay đổi. Một lượt cập nhật đánh dấu phiên bản cũ là đã xoá và ghi phiên bản mới, rồi một lượt **merge** chạy nền sau đó gộp các segment và bỏ đi những gì đã bị đánh dấu.',
    },
    { type: 'heading', text: 'BM25: cái gì đứng trước?' },
    {
      type: 'code',
      title: 'Điểm của một term trong một tài liệu (Lucene)',
      code: `idf   = ln(1 + (N - n + 0.5) / (n + 0.5))          N tài liệu, n trong số đó chứa term
tf    = f / (f + k1 × (1 - b + b × length / avg))   f lần xuất hiện trong tài liệu này
score = idf × tf                                    cộng qua các term của truy vấn

k1 = 1.2, độ dài trung bình, chưa tính idf:
f = 1 -> 0.45     f = 2 -> 0.63     f = 5 -> 0.81     f = 20 -> 0.94`,
    },
    {
      type: 'list',
      items: [
        '**Term hiếm nói lên nhiều hơn** (idf). Trong một cửa hàng quần áo, "áo" chẳng quyết định gì, còn "khoác" thì quyết định nhiều.',
        '**Lặp lại giúp ích ngày càng ít.** `k1` (mặc định 1,2) điều khiển tốc độ bão hoà. Hai mươi lần nhắc tới chỉ đáng giá khoảng gấp đôi một lần, không phải gấp hai mươi.',
        '**Field dài bị giảm điểm.** `b` (mặc định 0,75) điều khiển mức giảm: 0 bỏ qua độ dài, 1 áp dụng trọn vẹn. Với `b` = 0, những tiêu đề nhồi từ khoá sẽ thắng.',
        '**Điểm số chỉ so được trong cùng một truy vấn.** Một ngưỡng cố định như "chỉ lấy kết quả trên 5 điểm" mang nghĩa khác nhau với mỗi truy vấn và sau mỗi lần dữ liệu thay đổi.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Tinh chỉnh bằng judgment list, đừng theo một lời than phiền',
      text: 'Hãy ghi ra hai mươi tới năm mươi truy vấn thật kèm kết quả bạn muốn, và chạy lại chúng sau mỗi thay đổi về mapping hay truy vấn. Thêm `"explain": true` để xem một điểm số từ đâu ra. Chỉnh `k1` và `b` sau cùng: việc chọn field, số từ phải khớp và các tín hiệu như doanh số hay tồn kho quan trọng hơn nhiều. Tìm theo ý nghĩa bằng vector, và cách kết hợp nó với BM25, là chủ đề của đảo AI.',
    },
    { type: 'heading', text: 'Text hay keyword, lúc index hay lúc truy vấn' },
    {
      type: 'table',
      head: ['', '`text`', '`keyword`'],
      rows: [
        ['Được lưu thành', 'Nhiều term, do analyzer tạo ra', 'Một term duy nhất, là toàn bộ giá trị (normalizer có thể đổi sang chữ thường)'],
        ['Dành cho', 'Tiêu đề, mô tả', 'SKU, trạng thái, nhãn, địa chỉ email'],
        ['Truy vấn', '`match`, `match_phrase`', '`term`, `terms`, `prefix`; sắp xếp và aggregation'],
        ['Lỗi kinh điển', 'Truy vấn `term` với "Áo Khoác": nó không được phân tích, mà index chỉ có `áo` và `khoác`. Không kết quả nào', '`match` với một từ trong một giá trị dài hơn. Không kết quả nào'],
      ],
    },
    {
      type: 'p',
      text: 'Nếu bạn đánh index một chuỗi mà không khai mapping, bạn nhận được cả hai: một field `text` và một sub-field `.keyword`, field con này bỏ qua các giá trị dài hơn 256 ký tự. Truy vấn cũng được phân tích, bình thường là bằng analyzer của field. Một `search_analyzer` khác chỉ đúng trong vài trường hợp, chẳng hạn khi autocomplete đánh index phần đầu của các từ nhưng không nên cắt vụn truy vấn, hoặc với từ đồng nghĩa. Nếu hai bên vô tình tạo ra term khác nhau, kết quả là một danh sách rỗng mà không có lỗi. Và không thể đổi analyzer cho những tài liệu đã đánh index, nên mới cần tới reindex.',
    },
    { type: 'heading', text: 'Shard, replica và một giây trước khi tìm thấy' },
    {
      type: 'p',
      text: 'Một index gồm các **shard** primary, mỗi shard là một index Lucene hoàn chỉnh, và các **replica** của chúng trên những node khác. Tài liệu nằm ở shard được chọn bằng hash của id, nên số primary được cố định khi tạo index (mặc định 1). Mỗi lượt tìm hỏi một bản sao của **mọi** shard rồi gộp các câu trả lời. Vì vậy replica thêm sức đọc và độ an toàn, còn nhiều shard nhỏ chủ yếu chỉ thêm việc. Hướng dẫn của Elastic nhắm tới 10 tới 50 GB mỗi shard. Mỗi shard còn dùng thống kê từ của riêng nó để tính điểm. Khi có ít tài liệu nằm rải trên vài shard, thứ hạng trông sẽ kỳ lạ, và cách chữa đơn giản là dùng một shard.',
    },
    {
      type: 'p',
      text: 'Một lượt ghi đi vào buffer và vào **translog**, nên nó sống sót qua cú sập. Nó tìm được sau lần **refresh** kế tiếp, mặc định mỗi giây một lần chừng nào index còn đang được tìm kiếm. Đọc theo id thì thấy ngay. Khi người dùng phải thấy thay đổi của chính mình trong danh sách, hãy ghi với `refresh=wait_for`, tức là hoãn câu trả lời tới lúc refresh. `refresh=true` ở mỗi lượt ghi tạo ra rất nhiều segment tí hon và làm chậm mọi thứ.',
    },
    { type: 'heading', text: 'Phân trang sâu' },
    {
      type: 'p',
      text: '`from: 10000, size: 10` bắt **mỗi** shard gom 10.010 kết quả tốt nhất của mình, rồi node điều phối sắp xếp tất cả để trả về mười cái. Vì vậy một request vượt quá `index.max_result_window` (10.000) bị từ chối. Nâng giới hạn chỉ chuyển vấn đề vào bộ nhớ của cluster. Với nút "xem thêm" và việc export, hãy dùng `search_after` với các giá trị sắp xếp của kết quả cuối cùng, kèm một **point in time** (PIT), để dữ liệu không xê dịch giữa hai trang. Đó chính là phân trang bằng cursor ở Sàn giao dịch API. Còn với con người, trang thứ 400 vốn dĩ vô dụng: hãy đưa ra bộ lọc.',
    },
    { type: 'heading', text: 'Index chỉ là một bản sao' },
    {
      type: 'p',
      text: 'Cơ sở dữ liệu vẫn là nguồn sự thật, và index phải là thứ bạn có thể vứt đi. Ghi vào cả hai từ ứng dụng sẽ làm mất thay đổi mỗi khi tiến trình chết ở giữa. Hãy lấy các thay đổi từ một **outbox** hoặc từ change data capture, gửi nguyên tài liệu thay vì phần khác biệt, và gửi kèm phiên bản lấy từ cơ sở dữ liệu (`version_type: external`). Khi đó một thông điệp cũ tới muộn sẽ bị từ chối thay vì ghi đè lên trạng thái mới hơn. Với lượt xoá, lớp bảo vệ này rất ngắn: phiên bản của một tài liệu đã xoá bị quên sau `index.gc_deletes`, mặc định 60 giây.',
    },
    {
      type: 'sequence',
      title: 'Mapping mới mà không downtime',
      actors: ['bạn', 'products_v7', 'products_v8', 'alias products'],
      messages: [
        { from: 0, to: 2, label: 'tạo', note: 'mapping mới, refresh_interval -1' },
        { from: 1, to: 2, label: '_reindex', note: 'hoặc đổ từ cơ sở dữ liệu: một thời điểm duy nhất' },
        { from: 0, to: 2, label: 'phát lại các thay đổi', note: 'từ lúc bắt đầu chép, gồm cả lượt xoá và phiên bản' },
        { from: 0, to: 2, label: 'kiểm tra', note: 'refresh, so với cơ sở dữ liệu, chạy judgment list' },
        { from: 0, to: 3, label: 'hoán đổi', note: 'gỡ v7, thêm v8 trong một request _aliases' },
        { from: 0, to: 1, label: 'xoá sau', note: 'tới lúc đó nó là đường lui, nếu vẫn nhận các thay đổi' },
      ],
    },
  ],
  check: [
    {
      question: 'Field title dùng `lowercase` và `asciifolding`. Truy vấn `{"term": {"title": "Áo Khoác"}}` không tìm thấy gì. Vì sao?',
      options: ['Index chưa được refresh', 'Truy vấn `term` không được phân tích, và index không có term "Áo Khoác"', 'BM25 cho tài liệu 0 điểm', '`asciifolding` không biết các chữ tiếng Việt'],
      answer: 1,
      explanation: 'Index chứa `ao` và `khoac`. `term` tìm đúng chuỗi byte "Áo Khoác". `match` thì sẽ đưa truy vấn qua analyzer của field.',
    },
    {
      question: 'Khách tìm cả có dấu lẫn không dấu, và "ví da" không được đưa "vỉ đá" lên đầu. Mapping nào phù hợp?',
      options: ['Chỉ một field bỏ dấu', 'Chỉ một field nguyên dấu', 'Một field `keyword` có normalizer', 'Một field nguyên dấu và một field bỏ dấu, cộng điểm lại'],
      answer: 3,
      explanation: 'Field bỏ dấu tìm ra sản phẩm khi khách gõ không dấu. Field nguyên dấu cho thêm điểm khi dấu khớp. Field keyword chỉ tìm được nguyên cả tiêu đề.',
    },
    {
      question: '`b` trong BM25 làm gì?',
      options: ['Điều khiển mức giảm điểm của một field dài', 'Đặt số từ phải khớp', 'Là trọng lượng của các term hiếm', 'Giới hạn số kết quả mỗi shard'],
      answer: 0,
      explanation: '0 bỏ qua độ dài, 1 áp dụng trọn vẹn, 0,75 là mặc định. Trọng lượng của term hiếm là idf, còn `k1` quyết định việc lặp lại hết tác dụng nhanh tới đâu.',
    },
    {
      question: 'Trong một lần reindex 40 phút, có sản phẩm bị sửa và bị xoá. Điều gì làm index mới trở nên đúng trước khi chuyển alias?',
      options: ['Refresh index mới', 'Số tài liệu bằng nhau ở hai index', 'Phát lại mọi thay đổi từ lúc bắt đầu chép, gồm cả lượt xoá, kèm phiên bản', 'Tăng số replica'],
      answer: 2,
      explanation: 'Bản chép cho thấy thời điểm nó bắt đầu. Mọi thứ sau đó phải được áp dụng chồng lên. Số lượng có thể bằng nhau dù một sản phẩm bị thiếu và một sản phẩm đã xoá quay trở lại.',
    },
  ],
};
