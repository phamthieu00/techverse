import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Học cách gỡ nhiễu' },
    {
      type: 'p',
      text: 'Phá hỏng một bức ảnh thì dễ, tạo ra một bức ảnh thì khó. **Mô hình khuếch tán** (diffusion model) dùng chiều dễ để dạy chiều khó. Khi huấn luyện, ta lấy một bức ảnh và trộn nó với các số ngẫu nhiên, ít hoặc nhiều. Mạng nhìn kết quả và phải nói ra nhiễu nào đã được thêm vào. Khi nó làm được điều đó ở mọi mức nhiễu, bạn đưa cho nó nhiễu thuần và để nó gỡ đi phần mà nó tin là nhiễu, qua nhiều bước nhỏ. Thứ còn lại là một bức ảnh chưa từng tồn tại.',
    },
    {
      type: 'p',
      text: 'Việc trộn tuân theo một công thức. Pixel được đưa về khoảng từ −1 tới 1. Với mỗi bước `t` từ 0 tới 1000, một **noise schedule** (lịch nhiễu) cho biết bức ảnh còn lại bao nhiêu: đó là số `ᾱ` (alpha bar), giảm từ 1 xuống gần 0. Với nhiễu `ε` lấy từ phân phối chuẩn, ảnh nhiễu là `x_t = √ᾱ · x₀ + √(1 − ᾱ) · ε`. Hai hệ số được chọn sao cho phương sai gần như không đổi trên cả chặng, và bước nào cũng tính được thẳng từ ảnh sạch.',
    },
    {
      type: 'p',
      text: 'Hai schedule 1000 bước đã được công bố khác nhau ở tốc độ làm bức ảnh biến mất. Bảng cho thấy `ᾱ` và hai hệ số `√ᾱ`, `√(1 − ᾱ)` suy ra từ nó.',
    },
    {
      type: 'table',
      head: ['Bước', 'Linear: ᾱ', 'Ảnh : nhiễu', 'Cosine: ᾱ', 'Ảnh : nhiễu'],
      rows: [
        ['100', '0,897', '0,947 : 0,321', '0,972', '0,986 : 0,167'],
        ['300', '0,396', '0,630 : 0,777', '0,787', '0,887 : 0,462'],
        ['500', '0,079', '0,280 : 0,960', '0,494', '0,703 : 0,711'],
        ['750', '0,003', '0,058 : 0,998', '0,144', '0,380 : 0,925'],
        ['1000', '0,00004', '0,006 : 1,000', '0,000', '0,000 : 1,000'],
      ],
    },
    {
      type: 'p',
      text: 'Với schedule tuyến tính (linear), tới bước 500 bức ảnh hầu như không còn gì, nên nửa sau của chặng làm việc trên nhiễu gần như thuần tuý. Schedule cosine trải sự mất mát đều hơn. Điều này quan trọng nhất khi bạn chỉ được đi vài bước: với 4 bước thay vì 1000, bước nào cũng phải rơi vào chỗ có điều để quyết định.',
    },
    {
      type: 'code',
      title: 'Một ví dụ huấn luyện, một pixel, bước 300 của schedule tuyến tính',
      code: `pixel sạch         x0 =  0.80
nhiễu              ε  = -0.50
pixel nhiễu        x  = 0.630 × 0.80 + 0.777 × (-0.50)     =  0.115

mạng trả lời       ε' = -0.40
loss               (-0.50 + 0.40)²                         =  0.010

ảnh suy ra         x0' = (0.115 + 0.777 × 0.40) / 0.630    =  0.68

vẫn sai số 0.10 đó ở bước 900 (ảnh 0.017, nhiễu 1.000):
sai số của x0'     0.10 × 1.000 / 0.017                    ≈  6`,
    },
    {
      type: 'p',
      text: 'Loss (thước đo mức sai) rất đơn giản: trung bình bình phương hiệu giữa nhiễu thật và nhiễu dự đoán, trên ảnh ngẫu nhiên, bước ngẫu nhiên và nhiễu mới mỗi lần. Một mạng phục vụ mọi bước; số bước được đưa vào như một đầu vào phụ. Vì `x`, `ε` và `x₀` liên hệ với nhau bằng một phương trình, nói ra nhiễu và đoán ảnh sạch là cùng một việc. Những dòng cuối của ví dụ cho thấy vì sao một bước là không đủ. Gần điểm xuất phát, một sai số nhỏ ở nhiễu là một sai số khổng lồ ở bức ảnh.',
    },
    { type: 'heading', text: 'Lấy mẫu: nhiều lần đoán, bước đi nhỏ' },
    {
      type: 'p',
      text: 'Đằng sau một đầu vào rất nhiễu có thể là hàng nghìn bức ảnh khác nhau. Câu trả lời tốt nhất cho loss bình phương là trung bình của chúng, mà trung bình của nhiều bức ảnh là một mảng xám nhoè. Vì vậy bộ lấy mẫu (sampler) không nhảy thẳng tới ảnh đoán. Nó đi một phần nhỏ quãng đường rồi hỏi lại. Khi nhiễu bớt đi, số bức ảnh còn khả dĩ cũng ít đi, và trung bình trở nên sắc nét hơn. Hình khối lớn được định đoạt ở những bước đầu, chi tiết nhỏ ở những bước cuối.',
    },
    {
      type: 'p',
      text: 'Có hai cách đi. Bộ lấy mẫu ban đầu, **DDPM**, thêm một chút nhiễu mới sau mỗi bước, nên may rủi có tiếng nói trên suốt chặng. **DDIM** bỏ phần nhiễu mới. Khi đó đường đi không phụ thuộc vào gì khác ngoài nhiễu ban đầu, tức là vào **seed**. Cùng một seed, đi 10 bước hay 50 bước đều tới gần như cùng một bức ảnh, nhờ vậy bạn thử ý tưởng thật nhanh rồi tính bản cuối thật kỹ. Các bộ giải tốt hơn chỉ cần khoảng 20 tới 30 bước, còn những mô hình được huấn luyện để gộp nhiều bước làm một (**distillation**, chưng cất) thì cần một tới tám bước, thường đánh đổi bằng một phần sự đa dạng.',
    },
    { type: 'heading', text: 'Latent, văn bản và guidance' },
    {
      type: 'p',
      text: 'Chạy một mạng lớn năm mươi lần trên từng pixel thì tốn kém. **Latent diffusion** nén ảnh trước. Một bộ mã hoá riêng biến bức ảnh 512 × 512 × 3 = 786.432 con số thành một **latent** (bản nén) gồm 64 × 64 × 4 = 16.384 con số, ít hơn 48 lần, và một bộ giải mã biến nó trở lại. Toàn bộ quá trình khuếch tán diễn ra trên latent. Cái giá là chi tiết: thứ gì bộ giải mã không tái tạo được, như chữ nhỏ hay khuôn mặt ở xa, thì thêm bao nhiêu bước cũng không đem lại. Nội dung prompt đi vào qua **cross-attention**: mỗi vị trí của latent nhìn vào các embedding của prompt.',
    },
    {
      type: 'sequence',
      title: 'Từ prompt tới bức ảnh',
      actors: ['Bộ lấy mẫu', 'Bộ mã hoá văn bản', 'Bộ khử nhiễu', 'Bộ giải mã'],
      messages: [
        { from: 0, to: 1, label: 'prompt' },
        { from: 1, to: 2, label: 'embedding của văn bản', note: 'tính một lần, dùng ở mọi bước' },
        { from: 0, to: 2, label: 'latent nhiễu và số bước, có và không có văn bản' },
        { from: 2, to: 0, label: 'hai ước lượng nhiễu', note: 'gộp lại bằng guidance, rồi đi một bước; lặp lại 20 tới 50 lần' },
        { from: 0, to: 3, label: 'latent sạch' },
        { from: 3, to: 0, label: '512 × 512 pixel' },
      ],
    },
    {
      type: 'p',
      text: 'Chỉ riêng văn bản thì lái khá yếu, vì chú thích trong dữ liệu huấn luyện thường mơ hồ hoặc sai. **Classifier-free guidance** làm cho prompt có sức nặng hơn. Khi huấn luyện, người ta bỏ chú thích ở một phần nhỏ số ảnh, thường là một phần mười, để cùng mạng đó học cả cách làm việc không có văn bản. Khi vẽ, mạng được hỏi hai lần, và phần chênh lệch giữa hai câu trả lời được phóng đại: `ε = ε_không + w · (ε_có − ε_không)`. Với `w = 1` thì không phóng đại gì. Có bài báo viết cùng công thức này với `w = 0` là mức trung tính, nên hãy kiểm tra công cụ của bạn dùng cách nào.',
    },
    {
      type: 'code',
      title: 'Guidance cho một con số của latent',
      code: `ước lượng không có văn bản   0.30
ước lượng có văn bản         0.42      chênh lệch 0.12

w =  1     0.30 +  1 × 0.12 = 0.42
w =  3     0.30 +  3 × 0.12 = 0.66
w =  7.5   0.30 + 7.5 × 0.12 = 1.20
w = 15     0.30 + 15 × 0.12 = 2.10     vượt xa những gì mạng từng thấy khi huấn luyện`,
    },
    {
      type: 'p',
      text: 'Bảng tiếp theo được đo tại Xưởng khuếch tán của toà nhà này. Mỗi hàng ứng với 96 ảnh (schedule cosine, 20 bước, không thêm nhiễu mới, seed 1 tới 4), và tất cả đều được yêu cầu vẽ mũi tên sang trái.',
    },
    {
      type: 'table',
      head: ['Guidance', 'Có mũi tên', 'Số ảnh huấn luyện khác nhau đứng sau 24 kết quả', 'Giá trị sáng nhất được yêu cầu (trắng là 1)'],
      rows: [
        ['1', '57 trên 96', '9,3', '1,0'],
        ['3', '93 trên 96', '13,0', '2,3'],
        ['6', '96 trên 96', '11,3', '4,3'],
        ['12', '96 trên 96', '9,3', '8,0'],
      ],
    },
    {
      type: 'p',
      text: 'Cột thứ ba chỉ đếm những kết quả có mũi tên, nên lúc đầu nó tăng cùng sự vâng lời. Sau đó, thêm guidance không đem lại gì mà chỉ mất đa dạng: các bức ảnh dồn về vài ví dụ điển hình nhất của từ đó. Cột cuối giải thích vẻ ngoài của ảnh bị guidance quá tay. Các ước lượng vượt khỏi khoảng hiển thị được, bị cắt cụt, màu trở nên gắt và tương phản quá mạnh. Guidance cũng làm khối lượng tính mỗi bước tăng gấp đôi, vì phải có hai ước lượng.',
    },
    { type: 'heading', text: 'Vẽ vào một bức ảnh có sẵn' },
    {
      type: 'p',
      text: '**Inpainting** (vẽ bù) lấp một chỗ trống. Ở dạng đơn giản nhất, nó không cần huấn luyện riêng. Sau mỗi bước, các pixel đã biết được ghi đè bằng ảnh gốc, thêm nhiễu tới đúng mức của bước đó, và chỉ chỗ trống giữ lại thứ mà mạng tạo ra. Mạng nhìn thấy cả hai phần và nối tiếp các đường nét qua ranh giới. **Image to image** (từ ảnh sang ảnh) không bắt đầu từ nhiễu thuần mà từ một bức ảnh đã thêm nhiễu một phần chặng đường: ở mức 30% thì bố cục còn nguyên, ở mức 80% thì gần như chỉ còn màu sắc. Cả hai gặp cùng một giới hạn. Bộ giải mã viết lại mọi thứ, nên khuôn mặt và chữ nằm ngoài vùng che vẫn có thể thay đổi đôi chút, trừ khi bạn dán ảnh gốc trở lại.',
    },
    { type: 'heading', text: 'Bộ khử nhiễu hoàn hảo sẽ chỉ biết sao chép' },
    {
      type: 'p',
      text: 'Với một tập ảnh huấn luyện hữu hạn, câu trả lời tốt nhất có thể viết ra được: lấy trung bình của tất cả, mỗi ảnh có trọng số theo mức nó giải thích được đầu vào nhiễu. Đi theo câu trả lời lý tưởng này từ nhiễu tới cuối, lần nào bạn cũng tới đúng một ảnh huấn luyện. Mô hình được huấn luyện tạo ra ảnh mới vì nó không đạt tới lý tưởng đó. Nó không thể chứa hết mọi thứ, và các lớp của nó phán đoán mỗi vị trí chủ yếu theo vùng xung quanh, nên những vị trí khác nhau có thể đi theo những ví dụ khác nhau. Kamb và Ganguli (2024) đã chứng tỏ điều này cho mô hình tích chập: với cửa sổ giới hạn và cùng một quy tắc ở mọi vị trí, công thức chính xác sinh ra những bức ảnh mới được ghép từ các mảnh ảnh huấn luyện, và nó dự đoán khá sát đầu ra của mạng thật.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Xưởng khuếch tán của toà nhà này dùng chính bộ khử nhiễu lý tưởng đó',
      text: 'Trong Xưởng khuếch tán không có mạng nào được huấn luyện. Nó tính chính xác trung bình có trọng số trên 96 bức ảnh nhỏ, nhờ vậy mới chạy được trong trình duyệt của bạn, và cũng vì vậy mà nó **đọc thuộc lòng tập huấn luyện**: khi không có cửa sổ, 24 trên 24 kết quả là bản sao. Đó đúng là điều mà một mạng được huấn luyện không được phép làm. Giới hạn nó trong cửa sổ 7×7 pixel, yêu cầu mũi tên sang phải với guidance 3, thì 19 trên 24 trở thành ký hiệu mới có hình dạng tốt; với 11×11 thì chỉ còn 2. Schedule, số bước, guidance và inpainting hoạt động như trong một mô hình lớn; khả năng khái quát hoá thì không, nên đừng đánh giá mô hình thật qua mô hình này.',
    },
    {
      type: 'p',
      text: 'Mô hình thật cũng đọc thuộc, chỉ là hiếm. Carlini và các cộng sự (2023) đã trích ra hơn một trăm bức ảnh huấn luyện gần như y nguyên từ các mô hình khuếch tán đã công bố, chủ yếu là những ảnh xuất hiện nhiều lần trong dữ liệu. Từ đó có ba thói quen nên giữ. Loại ảnh trùng trước khi huấn luyện. So kết quả với dữ liệu huấn luyện bằng tìm kiếm embedding khi bạn huấn luyện trên ảnh của mình. Và cẩn thận với prompt hẹp cùng vùng che nhỏ, vì chúng để lại rất ít bức ảnh để chọn.',
    },
    { type: 'heading', text: 'Những cách tạo ảnh khác' },
    {
      type: 'table',
      head: ['Họ mô hình', 'Cách hoạt động', 'Mạnh ở', 'Yếu ở'],
      rows: [
        ['GAN', 'một mạng sinh ảnh cố đánh lừa mạng thứ hai chuyên tìm ảnh giả', 'mỗi ảnh chỉ một lượt tính, kết quả sắc nét', 'huấn luyện không ổn định; có thể chỉ sinh ra vài kiểu ảnh (mode collapse)'],
        ['VAE', 'bộ mã hoá nén ảnh thành một đám mây mã, bộ giải mã dựng lại ảnh', 'huấn luyện ổn định, không gian latent có trật tự', 'đứng một mình thì ảnh nhoè; ngày nay chủ yếu là bộ nén bên trong latent diffusion'],
        ['Khuếch tán', 'gỡ nhiễu từng bước một', 'đa dạng, chất lượng, điều khiển được khi lấy mẫu', 'mỗi ảnh cần nhiều lượt tính'],
        ['Flow matching', 'học hướng đi từ nhiễu tới ảnh theo đường thẳng', 'huấn luyện đơn giản, ít bước hơn', 'họ hàng gần của khuếch tán, lỗi cũng tương tự'],
        ['Tự hồi quy', 'sinh lần lượt từng token ảnh như một mô hình ngôn ngữ', 'một mô hình cho cả văn bản lẫn ảnh', 'chậm với ảnh lớn; lỗi ở đầu còn lại mãi'],
      ],
    },
    {
      type: 'p',
      text: '**Flow matching** đáng được nhìn kỹ hơn, vì nhiều mô hình gần đây dùng nó. Phép trộn là một đường thẳng, `x = (1 − t) · x₀ + t · ε`, và mạng học vận tốc `ε − x₀`. Với pixel ở trên, `x₀ = 0,8` và `ε = −0,5`, giá trị tại `t = 0,25` là `0,75 × 0,8 − 0,25 × 0,5 = 0,475` và vận tốc là −1,3. Đi ngược lại 0,25 cho ra `0,475 + 0,25 × 1,3 = 0,8`. Với một cặp duy nhất thì một bước là đủ. Nhưng mạng chỉ học được vận tốc trung bình của mọi cặp đi qua cùng một điểm, nên đường đi thật bị cong, và vẫn cần vài bước.',
    },
    { type: 'heading', text: 'Điều gì hay sai, và bạn nợ người khác điều gì' },
    {
      type: 'list',
      items: [
        '**Đếm và quan hệ vị trí.** “Ba cái cốc đỏ bên trái một cái cốc xanh” thường hỏng. Bộ mã hoá văn bản giữ được từ ngữ tốt hơn là trật tự của chúng. Bớt số vật thể trong mỗi prompt, hoặc thêm một bản phác làm điều kiện, có ích hơn là thêm một tính từ.',
        '**Chữ, bàn tay, khuôn mặt nhỏ.** Cấu trúc nhỏ bị mất trong latent, mà lỗi ở những chỗ đó lại dễ thấy. Hãy làm ở độ phân giải cao hơn, hoặc sửa riêng vùng đó bằng mặt nạ.',
        '**Cùng một bức ảnh lặp đi lặp lại.** Guidance quá cao, prompt quá hẹp hoặc mô hình đã chưng cất. Hãy giảm guidance trước khi đổ lỗi cho seed.',
        '**Khuôn mẫu xã hội.** Yêu cầu một y tá hay một giám đốc mà không nói gì thêm, bạn sẽ nhận được thứ xuất hiện nhiều nhất trong dữ liệu. Hãy kiểm tra cả loạt, không phải một ảnh.',
        '**Không biết sự thật.** Một sơ đồ mạch, bản đồ hay hình giải phẫu do mô hình sinh ra chỉ trông có vẻ đúng. Đừng dùng nó ở nơi có người dựa vào nó.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Nguồn gốc và sự đồng ý',
      text: '**C2PA** gắn vào file một bản ghi có chữ ký số: ai phát hành, dùng công cụ nào, đã chỉnh sửa gì. Chữ ký hợp lệ chứng minh bản ghi chưa bị sửa. Nó không chứng minh bức ảnh nói sự thật, và thiếu bản ghi cũng không chứng minh điều gì, vì nhiều nền tảng gỡ bỏ loại dữ liệu này. **Watermark ẩn** bền hơn, nhưng không qua được mọi phép chỉnh sửa. Hãy dùng cả hai và đừng coi cái nào là máy phát hiện. Trước khi mô phỏng khuôn mặt, giọng nói hay phong cách riêng của một người đang sống, hãy xin phép, nói rõ kết quả là do máy tạo, và kiểm tra luật hiện hành áp dụng cho bạn.',
    },
  ],
  check: [
    {
      question: 'Ở một bước nào đó, ᾱ bằng 0,64. Một pixel có giá trị sạch 0,5 và nhiễu bốc được cho nó là 1,0. Giá trị nhiễu của nó là bao nhiêu?',
      options: ['0,5 × 0,64 + 1,0 × 0,36 = 0,68', '0,5 × 0,8 + 1,0 × 0,6 = 1,0', '0,5 × 0,8 + 1,0 × 0,2 = 0,6', '0,5 + 1,0 × 0,64 = 1,14'],
      answer: 1,
      explanation: 'Hai hệ số là √0,64 = 0,8 và √(1 − 0,64) = 0,6. Bình phương của hai hệ số cộng lại bằng 1, nhờ đó phương sai ổn định. Quên lấy căn hoặc dùng 1 − 0,8 là những chỗ hay nhầm.',
    },
    {
      question: 'Vì sao bộ lấy mẫu không lấy luôn lần đoán đầu tiên về ảnh sạch làm kết quả?',
      options: [
        'Vì lần đoán đầu quá sắc nét và phải được làm dịu bằng nhiễu',
        'Vì mạng chỉ làm việc được với đầu vào hoàn toàn không có nhiễu',
        'Vì seed chưa được biết cho tới khi đi xong bước cuối cùng',
        'Vì khi nhiễu cao, ảnh đoán là trung bình của rất nhiều bức ảnh khả dĩ nên bị nhoè',
      ],
      answer: 3,
      explanation: 'Loss bình phương nhỏ nhất khi trả lời bằng trung bình của mọi thứ có thể nằm sau đầu vào. Chỉ khi một phần nhiễu đã mất thì mới còn ít ứng viên, và trung bình trở thành một bức ảnh rõ ràng. Mỗi bước nhỏ thu hẹp thêm lựa chọn.',
    },
    {
      question: 'Bạn tăng guidance từ 4 lên 14 vì ảnh chưa bám sát prompt. Giờ các bức ảnh trông giống nhau và màu bị cháy. Chuyện gì đã xảy ra?',
      options: [
        'Các ước lượng bị đẩy vượt xa những gì mạng thấy khi huấn luyện, và dồn về các ví dụ điển hình nhất của prompt',
        'Giá trị cao hơn đã tiêu hết số bước, nên những bước cuối không còn gỡ được nhiễu',
        'Bộ mã hoá văn bản hết token và lặp lại những từ đầu tiên của prompt',
        'Seed mất tác dụng, vì guidance thay thế nhiễu ban đầu',
      ],
      answer: 0,
      explanation: 'Guidance nhân phần chênh lệch giữa câu trả lời có và không có văn bản. Hệ số lớn làm kết quả vượt khoảng hiển thị và dồn lại một chỗ. Một prompt rõ hơn, một ảnh tham chiếu hoặc một mô hình tốt hơn mới giải quyết được vấn đề ban đầu, con số lớn hơn thì không.',
    },
    {
      question: 'Bạn tìm được một bố cục đẹp với DDIM ở 10 bước và muốn bản cuối nhiều chi tiết hơn. Bạn giữ gì và đổi gì?',
      options: [
        'Giữ số bước và đổi seed cho tới khi chi tiết xuất hiện',
        'Giữ seed và chuyển sang bộ lấy mẫu có nhiễu mới ở mỗi bước',
        'Giữ seed, prompt và bộ lấy mẫu không thêm nhiễu mới, rồi tăng số bước',
        'Giữ prompt và hạ guidance về 0 để mạng được tự do',
      ],
      answer: 2,
      explanation: 'Khi không thêm nhiễu mới, nhiễu ban đầu quyết định đường đi. Nhiều bước hơn thì đi theo cùng đường đó chính xác hơn. Seed mới là một bức ảnh mới, còn nhiễu mới dọc đường làm đổi kết quả ngay cả khi giữ nguyên seed.',
    },
    {
      question: 'Một đồng nghiệp huấn luyện mô hình khuếch tán trên 200 ảnh sản phẩm cho tới khi loss trên chúng thấp hết mức, và rất hài lòng với kết quả rực rỡ. Bạn nên kiểm tra gì trước tiên?',
      options: [
        'Schedule có phải tuyến tính không, vì schedule cosine không dùng được cho sản phẩm',
        'Kết quả có phải bản sao không: so từng ảnh với ảnh huấn luyện gần nó nhất',
        'Bộ giải mã có đủ lớn để hiển thị màu rực rỡ không',
        'Loss còn giảm được nữa không, vì loss thấp hơn luôn nghĩa là ảnh đẹp hơn',
      ],
      answer: 1,
      explanation: 'Với ít ảnh và huấn luyện lâu, mạng tiến gần tới bộ khử nhiễu lý tưởng, mà bộ đó thì trả lại ảnh huấn luyện. Khi ấy, loss huấn luyện rất thấp là một lời cảnh báo. Hãy so bằng khoảng cách embedding hoặc bằng mắt, và để riêng một số ảnh để xem loss trên chúng có còn giảm không.',
    },
    {
      question: 'Một bức ảnh được gửi tới kèm chữ ký C2PA hợp lệ của một hãng máy ảnh. Điều này cho bạn biết gì?',
      options: [
        'Rằng cảnh đó thực sự đã diễn ra như trong ảnh',
        'Rằng không có trí tuệ nhân tạo nào tham gia ở bất kỳ khâu nào',
        'Rằng bản ghi đi kèm do người giữ khoá đó phát hành và từ đó tới nay chưa bị sửa',
        'Rằng bức ảnh có thể được đăng mà không cần hỏi những người trong ảnh',
      ],
      answer: 2,
      explanation: 'Chữ ký bảo vệ bản ghi và gắn nó với file. Người ta vẫn có thể chụp lại một màn hình, dàn dựng một cảnh hay bỏ bớt chi tiết. Và một bản ghi về nguồn gốc không nói gì về sự đồng ý của những người được chụp.',
    },
  ],
};
