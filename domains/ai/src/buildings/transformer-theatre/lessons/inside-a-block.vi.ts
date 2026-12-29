import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một dòng chảy mà lớp nào cũng cộng thêm vào' },
    {
      type: 'p',
      text: 'Sau tokenizer, văn bản là một hàng số. Ma trận đầu tiên của mô hình, bảng **embedding**, biến mỗi số thành một vector có độ rộng `d` bằng cách tra một hàng của bảng. Từ đó trở đi mỗi token có một vector riêng, và vector này chảy qua mọi block tới tận cuối. Block không bao giờ thay thế nó. Block đọc vector, tính một thứ gì đó rồi **cộng** kết quả vào. Đường đi này gọi là **residual stream** (dòng phần dư): `x = x + attention(norm(x))`, rồi `x = x + mlp(norm(x))`.',
    },
    {
      type: 'stack',
      title: 'Chuyện gì xảy ra với vector của một token trên đường đi',
      layers: [
        { label: 'Embedding', detail: 'số của token → vector độ rộng d, một hàng của bảng', tone: 'primary' },
        { label: 'Norm, attention, cộng', detail: 'các token trao đổi thông tin; đây là nơi duy nhất có việc đó', tone: 'accent' },
        { label: 'Norm, MLP, cộng', detail: 'từng token được xử lý riêng; phần lớn tham số nằm ở đây', tone: 'accent' },
        { label: '… lặp lại hai bước đó ở mỗi block', detail: 'cùng kích thước, khác trọng số', tone: 'muted' },
        { label: 'Norm và unembedding', detail: 'vector → một điểm (logit) cho mỗi mục trong bộ từ vựng', tone: 'primary' },
      ],
    },
    {
      type: 'p',
      text: 'Phép cộng có lý do thực tế. Gradient của một tổng đi tới cả hai số hạng mà không đổi, nên tín hiệu lỗi có đường thẳng từ lớp cuối về lớp đầu, và nhờ vậy huấn luyện được những chồng cả trăm block. Nó cũng giải thích vì sao các lớp phối hợp được với nhau: những gì một block ghi vào dòng chảy thì mọi block sau đều đọc được.',
    },
    { type: 'heading', text: 'Kích thước qua từng bước' },
    {
      type: 'p',
      text: 'Toà nhà Lõi LLM đã tính tay một bước attention. Ở đây ta xem các kích thước khớp với nhau thế nào khi nhiều token và nhiều head được tính cùng lúc. Các con số thuộc về mô hình tí hon mà bạn có thể huấn luyện trong toà nhà này: độ rộng 32, bốn head mỗi head 8 số, ngữ cảnh 64 token, bộ từ vựng 43 ký tự.',
    },
    {
      type: 'code',
      title: 'Một block của mô hình tí hon, với T = 64 token',
      code: `số của các token                 [64]
tra bảng embedding               [64, 32]        bảng: 43 × 32
norm                             [64, 32]
q, k, v = x·Wq, x·Wk, x·Wv       [64, 32] mỗi cái   ba ma trận 32 × 32
chia thành 4 head                [4, 64, 8] mỗi cái
scores = q·kᵀ / √8               [4, 64, 64]     mọi token với mọi token
mask                             [4, 64, 64]     các ô bên phải đường chéo = −∞
weights = softmax(scores)        [4, 64, 64]     mỗi hàng có tổng bằng 1
heads = weights·v                [4, 64, 8]
ghép, nhân Wo, cộng vào dòng     [64, 32]        một ma trận 32 × 32
norm, MLP, cộng vào dòng         [64, 32]        32 → 128 → 32
logits = norm(x)·U               [64, 43]        một dự đoán sau mỗi token`,
    },
    {
      type: 'list',
      items: [
        '**Mask.** Khi huấn luyện, mô hình dự đoán token kế tiếp ở cả 64 vị trí trong một lượt. Không có mask thì vị trí 10 chỉ việc đọc vị trí 11. Đặt điểm thành âm vô cùng trước softmax làm các trọng số này đúng bằng không.',
        '**Phép chia cho √8.** Tích vô hướng của hai vector có 8 phần tử độc lập, trung bình 0 và phương sai 1, thì có phương sai 8. Không chia thì head rộng cho điểm rất lớn, softmax dồn hết vào một token, và gần như không còn gradient.',
        '**Các head.** Một softmax cho một phân bố. Bốn head có thể nhìn vào bốn chỗ khác nhau cùng lúc, với khối lượng tính bằng một head rộng.',
      ],
    },
    { type: 'heading', text: 'Thứ tự đến từ đâu' },
    {
      type: 'p',
      text: 'Bản thân attention không biết gì về thứ tự. Nếu bạn xáo các token phía trước, token cuối vẫn gặp những key và value ấy, và tổng có trọng số vẫn như cũ. (Các lớp sâu hơn sau một causal mask nhận được một gợi ý yếu, vì mỗi token thấy một số lượng token phía trước khác nhau.) Vị trí phải được đưa thêm vào. Transformer gốc cộng những **sóng sin** cố định vào embedding, GPT-2 cộng một vector **học được** cho mỗi vị trí, còn phần lớn mô hình hiện nay dùng **rotary position embedding** (RoPE, vị trí xoay): xoay query và key một góc lớn dần theo vị trí.',
    },
    {
      type: 'code',
      title: 'RoPE trên một cặp số, 0,5 radian mỗi vị trí',
      code: `q = k = [1, 0]                      tích vô hướng chỉ phụ thuộc góc giữa hai vector

query ở vị trí 5, key ở vị trí 3    q → [−0.801, 0.598]   k → [0.071, 0.997]
                                    q·k = −0.057 + 0.597 = 0.540 = cos(2 × 0.5)

query ở vị trí 105, key ở 103       cả hai xoay thêm 50 radian
                                    q·k = 0.540              chỉ khoảng cách là quan trọng

một head 128 số có 64 cặp như vậy, mỗi cặp một tốc độ riêng
base 10,000     cặp nhanh nhất: một vòng sau 6.3 vị trí    chậm nhất: khoảng 54,000
base 500,000    cặp nhanh nhất: một vòng sau 6.3 vị trí    chậm nhất: khoảng 2.6 triệu`,
    },
    {
      type: 'p',
      text: 'RoPE có ba ưu điểm: không cần tham số, phụ thuộc vào khoảng cách thay vì vị trí tuyệt đối, và không làm xáo trộn các value được truyền đi. Vị trí học được thì hết bảng là hết. RoPE tính được cho mọi vị trí, nhưng chỉ vậy thôi chưa làm mô hình giỏi ở những độ dài nó chưa từng được huấn luyện. Các mô hình có ngữ cảnh dài đổi base, kéo giãn các góc, rồi được huấn luyện thêm trên văn bản dài.',
    },
    { type: 'heading', text: 'Norm và MLP' },
    {
      type: 'p',
      text: 'Vì block nào cũng cộng thêm vào dòng chảy, các con số sẽ lớn dần qua từng lớp. **Norm** đưa mỗi vector về một cỡ chuẩn trước khi dùng. **LayerNorm** trừ trung bình rồi chia cho độ lệch chuẩn. **RMSNorm** chỉ chia cho căn của trung bình bình phương. Bài báo đề xuất nó (2019) ghi nhận chất lượng tương đương với ít thời gian hơn cho mỗi bước. Sau đó cả hai đều nhân với một hệ số học được. Các mô hình hiện nay đặt norm trước attention và MLP (pre-norm), nên bản thân dòng chảy được giữ nguyên.',
    },
    {
      type: 'table',
      head: ['', 'Công thức', 'Kết quả với [3, −1, 2, 4]'],
      rows: [
        ['LayerNorm', '`(x − 2) / 1.871`', '[0,535; −1,604; 0,000; 1,069]'],
        ['RMSNorm', '`x / 2.739`', '[1,095; −0,365; 0,730; 1,461]'],
      ],
    },
    {
      type: 'p',
      text: '**MLP** xử lý riêng từng token: mở rộng, áp dụng một hàm phi tuyến, rồi thu hẹp lại. Dạng cổ điển dùng hai ma trận, một lớp ẩn `4d` và **GELU**, một họ hàng trơn của ReLU. **SwiGLU** dùng ba ma trận: một nhánh đi qua một hàm trơn rồi nhân từng số với nhánh thứ hai, nhờ đó lớp này tự mở và đóng các kênh của mình. Để số tham số không đổi, lớp ẩn của nó được làm hẹp đi khoảng một phần ba.',
    },
    { type: 'heading', text: 'Đếm từng tham số' },
    {
      type: 'code',
      title: 'Mô hình tí hon của toà nhà này, và Llama 3.1 8B theo config.json',
      code: `               tí hon: d 32, 1 block, 4 head  8B: d 4096, 32 block, 32 head, 8 KV head

embedding      43 × 32          1,376         128,256 × 4096                  525,336,576

mỗi block
  attention    4 × 32²          4,096         2 × 4096² + 2 × 4096 × 1024      41,943,040
  MLP          2 × 32 × 128     8,192         3 × 4096 × 14,336 (SwiGLU)      176,160,768
  hai norm     2 × 32              64         2 × 4096                              8,192
mọi block      × 1             12,352         × 32                          6,979,584,000

norm cuối                          32                                               4,096
ma trận ra     32 × 43          1,376         4096 × 128,256                  525,336,576
                               ──────                                       ─────────────
tổng                           15,136                                       8,030,261,248`,
    },
    {
      type: 'p',
      text: 'Cùng một cách tính sổ dùng được cho cả hai, dù chúng cách nhau năm bậc độ lớn. Trong mô hình lớn, các MLP giữ 70% tổng số tham số còn attention giữ 17%. Mô hình nhỏ thường dùng chung một bảng cho embedding và đầu ra (**weight tying**); với mô hình tí hon, cách đó tiết kiệm được 9%. Số head không xuất hiện trong phép đếm, vì head chỉ chia nhỏ độ rộng. Số **KV head** thì có.',
    },
    { type: 'heading', text: 'Các biến thể và cái giá của chúng' },
    {
      type: 'p',
      text: 'Phần lớn mô hình trên thị trường là block ở trên với một hai thay đổi. Mỗi thay đổi được chỗ này thì phải trả ở chỗ khác. Ba hàng đầu tính cho một block có `d = 4096` và 32 query head, với cache ở FP16.',
    },
    {
      type: 'table',
      head: ['Biến thể', 'Thay đổi gì', 'Được', 'Mất'],
      rows: [
        ['**MHA**: mỗi head một bộ key và value', '67,1 triệu tham số attention, 16 KiB cache mỗi token', 'mỗi head tự do nhất', 'cache lớn nhất'],
        ['**GQA**: 8 bộ cho 32 head', '41,9 triệu tham số, 4 KiB', 'cache còn một phần tư, chất lượng gần MHA', 'các head trong nhóm dùng chung thứ để tìm'],
        ['**MQA**: một bộ cho mọi head', '34,6 triệu tham số, 0,5 KiB', 'decode nhanh nhất', 'chất lượng có thể giảm'],
        ['**Sliding window** (cửa sổ trượt)', 'mỗi token chỉ thấy w token gần nhất', 'khối lượng tính và cache thôi tăng theo độ dài', 'phần văn bản cũ chỉ tới gián tiếp, qua từng lớp'],
        ['**Mixture of experts**', 'nhiều MLP; một router chọn vài cái cho mỗi token', 'nhiều tham số, ít phép tính', 'mọi expert phải nằm trong bộ nhớ; tải không đều'],
      ],
    },
    {
      type: 'p',
      text: '**Mixture of experts** tách những gì mô hình chứa được khỏi những gì nó phải tính. Mixtral 8x7B có kích thước của một mô hình 7B nhưng mỗi block có tám MLP, và router chọn hai cái cho mỗi token. Theo cách đếm ở trên, đó là 46,7 tỷ tham số trong bộ nhớ và 12,9 tỷ được dùng cho mỗi token. Router cũng phải được huấn luyện. Để mặc thì nó có xu hướng dồn mọi thứ cho vài expert, những expert này học được nhiều hơn nên lại càng được chọn, vì vậy khi huấn luyện người ta thêm một loss phạt tải không đều.',
    },
    {
      type: 'p',
      text: 'Ngữ cảnh dài tốn kém vì một lý do khác. Trong mô hình 8B, các ma trận tốn khoảng 15 tỷ phép tính mỗi token, dù văn bản dài bao nhiêu. Phần tính điểm và tổng có trọng số tốn trung bình 2,1 tỷ mỗi token ở độ dài 8.192 token và 34 tỷ ở 131.072, vì mỗi token gặp mọi token phía trước: dài gấp mười sáu lần thì số điểm gấp 256 lần. Cửa sổ 4.096 token giảm số điểm ở độ dài lớn đi 32 lần. Qua 32 lớp, thông tin vẫn đi được khoảng 131.000 token, nhưng chỉ bằng cách chuyền tay.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Đọc một mô hình lạ',
      text: 'Mở config.json của nó và tìm độ rộng, số lớp, số head và KV head, kích thước MLP, bộ từ vựng, embedding dùng chung hay tách riêng, base và cách co giãn RoPE, cửa sổ, số expert. Rồi đếm như trên. Nếu tổng của bạn khác con số được công bố thì bạn đã hiểu sai điều gì đó, và biết điều này bây giờ tốt hơn là sau khi đã đặt mô hình lên một máy quá nhỏ.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Những lỗi không báo gì',
      text: 'Mọi kích thước đều khớp, loss vẫn giảm, mà mô hình vẫn sai: mask thiếu hoặc lệch một vị trí, attention nhìn thấy cả phần padding, base của RoPE khác lúc huấn luyện, vị trí đếm lại từ không sau khi dùng lại cache. Hai phép thử nhanh bắt được phần lớn. Đổi một token phía sau: không dự đoán nào phía trước được phép thay đổi. Sinh văn bản có cache và không cache: logit phải khớp nhau, chỉ lệch do làm tròn.',
    },
  ],
  check: [
    {
      question: 'Phần nào của block cho phép một token dùng thông tin của token khác?',
      options: ['MLP, vì đó là phần lớn nhất', 'Norm, vì nó lấy trung bình qua các token', 'Attention, và chỉ attention', 'Residual stream, vì nó cộng các token lại với nhau'],
      answer: 2,
      explanation: 'MLP và norm xử lý riêng từng token, còn dòng chảy cộng kết quả vào chính token đó. Chỉ attention trộn các vị trí.',
    },
    {
      question: 'Bạn tăng gấp đôi số head, giữ nguyên độ rộng và mỗi head vẫn có một bộ KV. Attention giờ có bao nhiêu tham số?',
      options: ['Gấp đôi', 'Vẫn như cũ', 'Một nửa', 'Gấp bốn'],
      answer: 1,
      explanation: 'Head chia nhỏ độ rộng: gấp đôi số head thì mỗi head hẹp đi một nửa. Bốn ma trận vẫn có kích thước d × d.',
    },
    {
      question: 'Ngoài bản thân các vector, tích vô hướng của query đã xoay và key đã xoay phụ thuộc vào gì?',
      options: ['Khoảng cách giữa hai vị trí', 'Chỉ vị trí tuyệt đối của query', 'Độ dài của toàn bộ ngữ cảnh', 'Số thứ tự của lớp'],
      answer: 0,
      explanation: 'Cả hai được xoay một góc tỷ lệ với vị trí của mình. Trong góc giữa hai vector, phần chung triệt tiêu và chỉ còn hiệu của hai vị trí.',
    },
    {
      question: 'Một mô hình có 8 expert mỗi block và dùng 2 cho mỗi token. Khi chạy, điều đó tiết kiệm gì?',
      options: ['Bộ nhớ cho trọng số', 'Bộ nhớ cho KV cache', 'Bảng embedding', 'Số phép tính cho mỗi token'],
      answer: 3,
      explanation: 'Chỉ hai expert tính cho một token, nhưng token kế tiếp có thể cần expert khác, nên cả tám phải nằm trong bộ nhớ. KV cache thuộc về attention và không thay đổi.',
    },
    {
      question: 'Mọi lớp đều dùng cửa sổ trượt 4.096 token. Chuyện gì xảy ra với một dữ kiện nằm cách 20.000 token về trước?',
      options: [
        'Nó mất hẳn, vì không lớp nào thấy được',
        'Nó chỉ tới được qua các token trung gian, trải trên nhiều lớp',
        'Nó được thấy trực tiếp, vì KV cache giữ mọi token',
        'Chỉ lớp đầu tiên thấy nó trực tiếp',
      ],
      answer: 1,
      explanation: 'Mỗi lớp đưa thông tin đi xa thêm nhiều nhất một cửa sổ. Sau năm lớp nó có thể đi được 20.000 token, nếu các token ở giữa mang nó theo. Truy cập trực tiếp thì không còn.',
    },
  ],
};
