import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một không gian chung cho ảnh và chữ' },
    {
      type: 'p',
      text: 'Bộ mã hoá ảnh và bộ mã hoá văn bản đều biến đầu vào của mình thành một vector. Lúc đầu hai loại vector đó không liên quan gì tới nhau. **Huấn luyện tương phản** (contrastive training), quen thuộc từ mô hình CLIP, đặt chúng vào một không gian chung. Nó lấy các cặp ảnh và chú thích trên web, tính độ tương đồng của mọi ảnh với mọi chú thích trong batch, rồi kéo các cặp đúng lại gần nhau và đẩy tất cả cặp khác ra xa. Không ai phải định nghĩa các lớp, chính chú thích là nhãn. Đài quan sát Embedding giải thích độ tương đồng và tìm kiếm vector; ở đây ta xem việc huấn luyện làm gì với chúng.',
    },
    {
      type: 'code',
      title: 'Một batch ba cặp, temperature 0.07',
      code: `độ tương đồng cosine   chó trên bãi biển   xe buýt đỏ   trạm xe buýt dưới mưa
ảnh 1 (chó)                 0.31              0.12              0.18
ảnh 2 (xe buýt)             0.15              0.28              0.24
ảnh 3 (trạm)                0.10              0.20              0.33

chia cho 0.07 rồi softmax theo từng hàng            −ln(cặp đúng)
ảnh 1                      0.818             0.054             0.128      0.201
ảnh 2                      0.091             0.581             0.328      0.543
ảnh 3                      0.031             0.131             0.838      0.177
                                                        trung bình        0.307
tương tự theo từng cột (ảnh nào hợp với chú thích)                        0.275
loss = (0.307 + 0.275) / 2 = 0.291          đoán bừa: ln 3              = 1.099`,
    },
    {
      type: 'p',
      text: 'Phần lớn loss đến từ ảnh 2, vì xe buýt và trạm xe buýt khó phân biệt. Những **hard negative** (cặp sai nhưng khó) như vậy dạy được nhiều nhất, và đó là một lý do các mô hình này được huấn luyện với hàng nghìn cặp mỗi batch. **Temperature** quyết định những khác biệt nhỏ được tính nghiêm tới đâu: các giá trị cosine nằm sát nhau, và chia cho 0,07 sẽ kéo chúng giãn ra. Con số này cũng do mô hình tự học.',
    },
    {
      type: 'p',
      text: 'Kết quả là mô hình xếp được ảnh vào những lớp mà nó chưa từng được huấn luyện (**zero-shot classification**). Hãy viết một câu cho mỗi lớp, chẳng hạn “ảnh chụp một chiếc xe nâng”, tính embedding cho các câu, rồi chọn câu gần bức ảnh nhất. Cũng những vector đó dùng được để tìm ảnh bằng văn bản. Các giới hạn đến từ cách huấn luyện. Một chú thích bị nén vào một vector, nên “chó cắn người” và “người cắn chó” nằm sát nhau. Số lượng và vị trí hầu như không được thể hiện. Và thứ mà không chú thích nào nhắc tới, như vết nứt chân chim trên sản phẩm của bạn, sẽ không được tách ra.',
    },
    { type: 'heading', text: 'Mô hình ngôn ngữ biết đọc ảnh' },
    {
      type: 'stack',
      title: 'Một vision-language model',
      layers: [
        { label: 'Mô hình ngôn ngữ', detail: 'đọc token ảnh và token chữ trong cùng một chuỗi rồi trả lời bằng chữ', tone: 'primary' },
        { label: 'Projector', detail: 'một mạng nhỏ gộp các patch cạnh nhau và đưa chúng về bề rộng của mô hình ngôn ngữ' },
        { label: 'Bộ mã hoá ảnh', detail: 'thường là một vision transformer đã huấn luyện trước, mỗi patch một vector' },
        { label: 'Chuẩn bị ảnh', detail: 'đổi kích thước ảnh, đôi khi cắt thành ô; chữ nhỏ còn hay mất được quyết định ở đây', tone: 'warn' },
      ],
    },
    {
      type: 'p',
      text: 'Để trả lời câu hỏi, một vector cho cả bức ảnh là quá ít. **Vision-language model** giữ lại vector của từng patch, chuyển đổi chúng bằng một mạng nhỏ, rồi đặt vào context như những từ. Từ đó attention lo phần còn lại. Điều này cũng có nghĩa một bức ảnh tốn những gì mà token tốn: tiền, thời gian tới token đầu tiên, và chỗ trong KV cache. Bao nhiêu token thì tuỳ thiết kế. Có mô hình dùng một số token cố định cho mọi ảnh, có mô hình cắt ảnh lớn thành ô, và có mô hình, như trong ví dụ này, để số token tăng theo kích thước.',
    },
    {
      type: 'code',
      title: 'Số token với mô hình dùng patch 14 pixel, gộp 2 × 2',
      code: `một token phủ 28 × 28 pixel

224 × 224       8 ×  8  =     64 token
1288 × 728     46 × 26  =  1,196 token
A4, 150 dpi    1240 × 1754, làm tròn thành 1232 × 1764
               44 × 63  =  2,772 token
               × 128 KiB mỗi token (mô hình 8B của Lõi LLM) = 347 MiB KV cache

chữ cỡ 8 point ở 150 dpi              8 / 72 × 150    = cao 16.7 pixel
trang thu nhỏ còn cao 768 pixel       16.7 × 768/1754 = cao  7.3 pixel`,
    },
    {
      type: 'p',
      text: 'Hai dòng cuối giải thích nhiều kết quả đáng thất vọng. Một dịch vụ âm thầm thu mọi ảnh về 768 pixel sẽ biến phần chữ nhỏ của hợp đồng thành những hàng chấm nhoè, và mô hình lấp chỗ trống bằng thứ thường đứng ở đó. Hãy tìm hiểu dịch vụ của bạn làm gì với ảnh lớn. Nếu chữ trở nên quá nhỏ, hãy cắt trang thành các phần chồng mép nhau và gửi từng phần ở kích thước đầy đủ.',
    },
    {
      type: 'list',
      items: [
        '**Đếm.** Số lượng nhỏ thì thường ổn; với cả chục vật giống nhau, câu trả lời trôi về những con số tròn nghe hợp lý. Khi số lượng quan trọng, hãy dùng bộ phát hiện vật thể và đếm số khung.',
        '**Vị trí.** Trái và phải, trên và dưới, đường nào nối vào ô nào: hãy yêu cầu toạ độ hoặc ảnh cắt rồi kiểm tra lại.',
        '**Kỳ vọng thắng pixel.** Đồng hồ trong quảng cáo hay chỉ mười giờ mười, nên một giờ khác thường có thể bị đọc thành mười giờ mười. Một số hoá đơn không đọc được sẽ trở lại dưới dạng một số đúng khuôn mẫu nhưng sai. Hãy cho phép rõ ràng câu trả lời “không đọc được”, và đưa nó thành một giá trị trong định dạng đầu ra.',
        '**Chữ trong ảnh là đầu vào từ bên ngoài.** Một câu trên mẩu giấy được chụp lại có thể hoạt động như một mệnh lệnh. Hãy đối xử với nó như mọi văn bản không đáng tin khác; Prompt Studio chỉ cách làm.',
      ],
    },
    { type: 'heading', text: 'Tài liệu: OCR hay mô hình thị giác' },
    {
      type: 'table',
      head: ['', 'OCR kèm quy tắc hoặc mô hình văn bản', 'Vision-language model đọc cả trang'],
      rows: [
        ['Đầu ra', 'ký tự kèm vị trí và độ tin cậy cho từng ký tự', 'câu trả lời theo đúng dạng bạn yêu cầu'],
        ['Làm tốt', 'chữ in rõ, trang dài, con số chính xác', 'bảng không kẻ dòng, con dấu, chữ viết tay có ngữ cảnh, bố cục hỗn hợp'],
        ['Lỗi điển hình', 'một ký tự: 8 thay vì B, mất dấu phẩy thập phân', 'một điều bịa nghe hợp lý: điền thêm dòng bị thiếu, đảo hai cột'],
        ['Lỗi lộ ra thế nào', 'độ tin cậy thấp, từ vô nghĩa', 'hầu như không lộ; văn bản đọc rất trôi'],
        ['Chi phí', 'thấp, chạy được trên CPU', 'hàng nghìn token mỗi trang'],
      ],
    },
    {
      type: 'p',
      text: 'Hai cách mắc những lỗi khác nhau, và điều đó có ích. Với số tiền và số tài khoản, hãy chạy cả hai rồi so. Kiểm tra những gì kiểm được bằng phép tính: các khoản có cộng đúng thành tổng không, chữ số kiểm tra có khớp không, ngày đó có tồn tại không. Chỉ chuyển cho con người những trang có chỗ không khớp. File PDF số thường đã chứa sẵn văn bản; hãy đọc nó ra trước khi biến trang thành ảnh.',
    },
    { type: 'heading', text: 'Từ âm thanh tới văn bản' },
    {
      type: 'p',
      text: 'Âm thanh tới dưới dạng một dãy số dài, với tiếng nói thường là 16.000 số mỗi giây. Như vậy đủ cho các tần số tới 8.000 Hz, một nửa tần số lấy mẫu. Đường điện thoại với 8.000 mẫu dừng ở 4.000 Hz, nơi phần lớn khác biệt giữa âm “s” và “ph” đã mất, nên hãy thử bằng bản ghi từ đúng kênh thật. Dãy số được cắt thành các cửa sổ chồng nhau, thường dài 25 ms và cách nhau 10 ms. Với mỗi cửa sổ, người ta tính năng lượng nằm trong, chẳng hạn, 80 dải tần được chia theo cách tai người nghe (**thang mel**). Xếp cạnh nhau, các cột này tạo thành **spectrogram** (ảnh phổ): một bức ảnh của âm thanh, thời gian từ trái sang phải, cao độ từ dưới lên trên.',
    },
    {
      type: 'code',
      title: 'Ba mươi giây tiếng nói, tính bằng số',
      code: `số mẫu             30 × 16,000                 = 480,000
một cửa sổ         25 ms × 16 mẫu mỗi ms       =     400 mẫu
bước dịch          10 ms                       =     160 mẫu
số cột             30 s / 10 ms                =   3,000
spectrogram        3,000 cột × 80 dải          = 240,000 con số
sau một lớp tích chập stride 2                 =   1,500 vị trí cho bộ mã hoá`,
    },
    {
      type: 'p',
      text: 'Mọi điều ở bài đầu tiên lại áp dụng được: lớp tích chập thu gọn bức ảnh, transformer liên hệ các phần của nó. Ở đầu ra có hai thiết kế phổ biến. **Encoder-decoder** nghe trọn một đoạn rồi viết văn bản từng token một, như một người phiên dịch. Nó chính xác và thêm được dấu câu, nhưng cần có cả đoạn trước. Các mô hình **CTC** và **transducer** quyết định ngay khi âm thanh đang tới, nên hợp với phụ đề trực tiếp. Loại thứ nhất có một thói quen nguy hiểm. Bộ giải mã của nó là một mô hình ngôn ngữ, và khi được đưa cho khoảng lặng hoặc tiếng nhạc, nó có thể viết ra những câu trôi chảy mà không ai nói. Hãy cắt bỏ những đoạn không có tiếng nói trước khi nhận dạng (**voice activity detection**) và nghi ngờ những cụm từ lặp lại.',
    },
    {
      type: 'code',
      title: 'Tính word error rate bằng tay',
      code: `đã nói       xin  chuyển  linh  kiện  tới  cổng  bốn  hôm  nay
nhận dạng    xin  chuyển   -    kiện  tới  cổng  bán  hôm  nay  nhé

bị mất       linh                        1
bị thay      bốn → bán                   1
bị thêm      nhé                         1

WER = (1 + 1 + 1) / 9 tiếng đã nói = 33%`,
    },
    {
      type: 'p',
      text: '**Word error rate** (WER, tỷ lệ lỗi từ) đếm số phép thay, xoá và thêm ít nhất để biến văn bản này thành văn bản kia, chia cho số từ đã nói. Với tiếng Việt, đơn vị cách nhau bởi dấu cách là tiếng, nên con số thực chất là tỷ lệ lỗi trên tiếng. WER có thể vượt 100%. Trước khi đếm, cả hai văn bản được đưa về cùng một dạng: chữ thường, bỏ dấu câu, số viết cùng một kiểu. Quy ước khác nhau cho ra con số khác nhau, nên đừng bao giờ so hai con số được chuẩn hoá theo hai cách. Và WER coi mọi từ nặng như nhau. “Đừng mở cổng số bốn” bị nhận thành “mở cổng số bốn” có tỷ lệ lỗi 20% mà nghĩa thì ngược lại. Hãy đếm riêng tên, con số và từ phủ định.',
    },
    { type: 'heading', text: 'Từ văn bản tới âm thanh' },
    {
      type: 'p',
      text: '**Tổng hợp tiếng nói** (speech synthesis) trước hết biến văn bản thành thứ đọc lên được: “3/4” có thể là ngày tháng, phân số hay số cổng, và bước này gây ra nhiều phàn nàn hơn cả chất giọng. Sau đó một mô hình tạo ra spectrogram, và mạng thứ hai, gọi là **vocoder**, biến nó thành dạng sóng. Các hệ thống mới hơn sinh lần lượt từng token âm thanh đã nén, như mô hình ngôn ngữ sinh văn bản. Chúng nghe sống động hơn và có thể bắt chước một giọng nói từ vài giây ghi âm, vì vậy sự đồng ý của người có giọng phải đi trước công nghệ. Chúng cũng có thể bỏ sót hoặc lặp từ, nên hãy cho một bộ nhận dạng nghe lại kết quả rồi so.',
    },
    {
      type: 'sequence',
      title: 'Một trợ lý giọng nói: 1,3 giây đi đâu (số liệu ví dụ)',
      actors: ['Người gọi', 'Nhận dạng', 'Mô hình ngôn ngữ', 'Tổng hợp'],
      messages: [
        { from: 0, to: 1, label: 'tiếng nói, ngay khi đang nói', note: 'chờ 500 ms im lặng để chắc là câu đã hết' },
        { from: 1, to: 2, label: 'văn bản cuối cùng', note: '+ 150 ms' },
        { from: 2, to: 3, label: 'câu đầu tiên của câu trả lời', note: '+ 450 ms' },
        { from: 3, to: 0, label: 'âm thanh đầu tiên', note: '+ 200 ms' },
      ],
    },
    {
      type: 'p',
      text: 'Khoản lớn nhất là chờ người gọi nói xong. Rút ngắn khoảng chờ thì bạn cắt lời những người đang suy nghĩ; kéo dài ra thì trợ lý có vẻ chậm. Mỗi khâu chuyển kết quả đi trước khi hoàn tất, và người gọi phải ngắt lời được. Những mô hình nhận và tạo âm thanh trực tiếp bỏ được đoạn vòng qua văn bản và giữ được ngữ điệu. Đổi lại, bạn mất bản chép lời làm chỗ để kiểm tra và ghi log, trừ khi tạo thêm một bản.',
    },
    { type: 'heading', text: 'Đo lường' },
    {
      type: 'table',
      head: ['Bài toán', 'Điểm số thường dùng', 'Điều nó che giấu'],
      rows: [
        ['Tìm ảnh bằng văn bản', 'recall trong k kết quả đầu', 'các ứng viên sai giống ảnh đúng tới mức nào'],
        ['Hỏi đáp về ảnh', 'tỷ lệ trả lời đúng', 'những câu hỏi trả lời được mà không cần ảnh'],
        ['Đọc tài liệu', 'tỷ lệ trường đúng hoàn toàn', 'trường nào sai: sai số tiền đắt hơn sai tên đường'],
        ['Nhận dạng tiếng nói', 'word error rate', 'từ phủ định và con số; những nhóm người nói có kết quả kém hơn hẳn'],
        ['Tổng hợp tiếng nói', 'cho người nghe chấm, thêm tỷ lệ lỗi của một bộ nhận dạng', 'tên riêng, chữ viết tắt, văn bản dài'],
        ['Ảnh do máy tạo', 'khoảng cách giữa thống kê đặc trưng của tập thật và tập sinh ra (FID), thử nghiệm sở thích', 'bản sao của ảnh huấn luyện được điểm rất cao'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Hãy lấy bức ảnh đi',
      text: 'Trước khi tin một điểm số hỏi đáp về ảnh, hãy hỏi đúng những câu đó mà **không kèm ảnh**. Nếu mô hình vẫn đúng 55%, số điểm đó đến từ thói quen ngôn ngữ: chuối thì màu vàng, và câu trả lời cho “có … không” phần lớn là có. Chỉ phần nằm trên mốc này mới là thứ nó thực sự nhìn thấy. Thao trường Evaluation chỉ ra bạn cần bao nhiêu ví dụ và cách đọc kết quả theo nhóm.',
    },
  ],
  check: [
    {
      question: 'Trong huấn luyện tương phản, ảnh 2 có độ tương đồng 0,15, 0,28 và 0,24 với ba chú thích; chú thích thứ hai là đúng. Loss làm gì với hàng này?',
      options: [
        'Không làm gì, vì chú thích đúng đã có giá trị cao nhất',
        'Nó nâng cả ba độ tương đồng, vì mọi chú thích đều thuộc cùng một batch',
        'Nó nâng 0,28 và hạ các số còn lại, hạ 0,24 nhiều nhất, vì chú thích sai này chiếm phần softmax lớn hơn',
        'Nó thay chú thích có giá trị 0,24, vì giá trị này nằm gần ngưỡng nhất',
      ],
      answer: 2,
      explanation: 'Softmax cho cặp đúng 58% và cho chú thích có 0,24 tới 33%. Gradient tỷ lệ với các phần này, nên cặp sai nhưng khó bị đẩy ra mạnh nhất. Đứng đầu là chưa đủ khi phần của nó còn dưới 100%.',
    },
    {
      question: 'Một mô hình dùng patch 14 pixel và gộp 2 × 2 patch thành một token. Bức ảnh 560 × 840 pixel tốn bao nhiêu token?',
      options: ['600', '2.400', '470', '64'],
      answer: 0,
      explanation: 'Một token phủ 28 × 28 pixel: 560 / 28 = 20 và 840 / 28 = 30, nên là 600. Con số 2.400 đếm patch trước khi gộp, còn 64 chỉ đúng với ảnh 224 × 224 pixel.',
    },
    {
      question: 'Dịch vụ của bạn đọc phiếu giao hàng bằng vision-language model. Thỉnh thoảng một số lô bị sai dù trông hoàn toàn hợp lệ. Điều gì có ích nhất?',
      options: [
        'Tăng temperature để mô hình cân nhắc nhiều phương án hơn',
        'Yêu cầu mô hình cẩn thận và kiểm tra lại từng con số',
        'Chỉ nhận những câu trả lời có đúng độ dài, vì số sai thì có độ dài khác',
        'Gửi vùng đó ở độ phân giải đầy đủ, cho phép “không đọc được”, và so với OCR hoặc chữ số kiểm tra',
      ],
      answer: 3,
      explanation: 'Con số bịa vẫn đúng khuôn mẫu nên kiểm tra định dạng không bắt được, còn lời nhắc cẩn thận thì không thêm được pixel nào. Độ phân giải cao hơn cho mô hình cái để nhìn, quyền từ chối làm mất áp lực phải đoán, và một lần đọc độc lập làm lộ phần còn lại.',
    },
    {
      question: 'Câu đã nói: “tắt máy bơm hai ngay” (5 tiếng). Nhận dạng ra: “tất máy bơm hay ngay nhé”. Word error rate là bao nhiêu?',
      options: ['40%, vì hai trong năm tiếng bị sai', '60%, vì hai tiếng bị thay và một tiếng bị thêm', '50%, vì ba trong sáu tiếng nhận dạng được là sai', '20%, vì chỉ có một tiếng bị thêm'],
      answer: 1,
      explanation: 'Hai phép thay (tắt → tất, hai → hay) và một phép thêm (nhé) là 3 lỗi, chia cho 5 tiếng đã nói. Độ dài của văn bản nhận dạng không phải là mẫu số, vì vậy tỷ lệ này còn có thể vượt 100%.',
    },
    {
      question: 'Bản chép lời của một tổng đài chứa những câu trôi chảy ở đúng chỗ người gọi đang chờ máy. Nguyên nhân dễ xảy ra nhất là gì?',
      options: [
        'Bộ giải mã của mô hình nhận dạng là một mô hình ngôn ngữ và cũng viết ra điều nghe hợp lý cho khoảng lặng hoặc tiếng nhạc',
        'Tần số lấy mẫu quá cao, nên mô hình nghe được những tần số mà con người không nghe được',
        'Word error rate được tính khi chưa bỏ dấu câu',
        'Spectrogram có quá ít dải tần, nên khoảng lặng trông giống một giọng trầm',
      ],
      answer: 0,
      explanation: 'Encoder-decoder luôn viết tiếp văn bản, dù trong âm thanh có tiếng nói hay không. Hãy cắt bỏ các đoạn không có tiếng nói trước, và đánh dấu những đoạn có xác suất thấp hoặc cụm từ lặp lại. Các phương án khác không tạo ra cả câu hoàn chỉnh.',
    },
    {
      question: 'Một mô hình mới trả lời đúng 71% trong 400 câu hỏi về ảnh, mô hình cũ 68%. Cả hai đạt 60% khi bỏ ảnh đi. Bạn đọc kết quả này thế nào?',
      options: [
        'Mô hình mới rõ ràng tốt hơn, vì 71 lớn hơn 68',
        'Cả hai mô hình đều vô dụng, vì không có ảnh chúng cũng làm được',
        'Phần lớn số điểm đến từ thói quen ngôn ngữ, và 3 điểm trên 400 câu có thể là ngẫu nhiên; hãy soạn câu hỏi thật sự cần ảnh',
        'Bài kiểm tra quá khó, vì không ai đạt 100%',
      ],
      answer: 2,
      explanation: 'Chỉ có 8 và 11 điểm nằm trên mốc không có ảnh. Độ bất định của một tỷ lệ quanh 70% với 400 câu là khoảng ±4,5 điểm, nên khác biệt giữa hai mô hình chưa được xác lập. Những câu hỏi không đoán được sẽ cho một bài kiểm tra nói lên nhiều điều hơn.',
    },
  ],
};
