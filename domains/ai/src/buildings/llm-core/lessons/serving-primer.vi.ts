import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Attention tính cái gì' },
    {
      type: 'p',
      text: 'Bài đầu tiên của toà nhà này nói rằng các lớp attention cho phép một token tận dụng mọi token đứng trước. Đây là điều đó dưới dạng phép tính. Ở mỗi lớp, mỗi token có ba vector nhỏ, tính từ trạng thái hiện tại của nó bằng các ma trận đã học: **query** (token này đang tìm gì), **key** (nó có gì để người khác tìm thấy) và **value** (nó đưa ra gì khi có người nhìn vào). Với một token, attention so query của nó với key của mọi token từ đầu cho tới chính nó, biến điểm số thành trọng số bằng softmax, rồi trả về tổng có trọng số của các value. Công thức trong bài báo Transformer năm 2017 là `softmax(Q·Kᵀ / √d) · V`, với `d` là độ dài của một key.',
    },
    {
      type: 'code',
      title: 'Một query, ba key, tính bằng tay (d = 2)',
      code: `query của token mới       q = [2, 0]

token     key      value        q·k    q·k/√2   exp      trọng số
refund    [2, 0]   [1.0, 0.0]   4      2.828    16.92    0.768
order     [0, 1]   [0.0, 1.0]   0      0.000     1.00    0.045
it        [1, 1]   [0.5, 0.5]   2      1.414     4.11    0.187
                                                 22.03   1.000

kết quả = 0.768·[1.0, 0.0] + 0.045·[0.0, 1.0] + 0.187·[0.5, 0.5]
        = [0.861, 0.139]       chủ yếu là value của "refund"`,
    },
    {
      type: 'p',
      text: 'Một lớp thật làm việc này nhiều lần song song, trong các **head** riêng biệt, mỗi head học cách tìm một thứ khác nhau, và một mô hình xếp chồng hàng chục lớp. Người vận hành mô hình cần nhớ hai hệ quả. Thứ nhất, một query phải chạm vào key và value của **mọi** token đứng trước, nên khối lượng tính toán và bộ nhớ tăng theo độ dài ngữ cảnh. Thứ hai, attention chỉ nhìn ngược lại các token đã đứng trước nó. Key và value của token 17 không phụ thuộc vào token 18, nên một khi đã tính xong thì chúng không bao giờ đổi.',
    },
    { type: 'heading', text: 'KV cache và kích thước của nó' },
    {
      type: 'p',
      text: 'Quá trình sinh văn bản thêm từng token một. Nếu không có bộ nhớ, mô hình sẽ phải tính lại key và value của cả prompt cho mỗi token mới. **KV cache** giữ chúng lại: với mỗi token của mỗi yêu cầu, một key và một value cho mỗi lớp. Nhờ vậy việc sinh văn bản mới có chi phí chấp nhận được, và đó cũng là thứ lấp đầy GPU. Kích thước của nó tính được từ tệp cấu hình của mô hình.',
    },
    {
      type: 'code',
      title: 'Số byte mỗi token, từ config.json của Llama 3.1',
      code: `byte mỗi token = 2 (key và value) × số lớp × số KV head × cỡ head × byte mỗi số

8B    num_hidden_layers 32   num_key_value_heads 8   cỡ head 4096/32 = 128
      2 × 32 × 8 × 128 × 2 byte (FP16)  = 131,072 byte = 128 KiB mỗi token

70B   num_hidden_layers 80   num_key_value_heads 8   cỡ head 8192/64 = 128
      2 × 80 × 8 × 128 × 2              = 327,680 byte = 320 KiB mỗi token

một cuộc chat   8,192 token trên mô hình 8B      1 GiB
một cuộc chat 131,072 token trên mô hình 8B     16 GiB, ngang với trọng số`,
    },
    {
      type: 'p',
      text: 'Mô hình 8B có 32 attention head nhưng chỉ có 8 KV head. Đây là **grouped-query attention**: bốn query head dùng chung một bộ key và value, khiến cache nhỏ đi bốn lần so với khi mỗi head có một bộ riêng. Luôn đọc `num_key_value_heads`, đừng đọc `num_attention_heads`; nhầm hai thứ này ở đây cho ra con số sai bốn lần. Cũng có những mô hình nén cache theo cách khác, nên hãy xem kiến trúc trước khi tin vào công thức.',
    },
    {
      type: 'stack',
      title: 'Một card 24 GB với mô hình 8B ở FP16',
      layers: [
        { label: 'Trọng số: 16,1 GB', detail: '8,03 tỷ tham số × 2 byte; một người dùng hay năm mươi người thì cũng vậy', tone: 'primary' },
        { label: 'Dự trữ cho runtime: khoảng 2 GB', detail: 'activation, vùng nháp, các đồ thị đã biên dịch; con số chính xác tuỳ từng server', tone: 'muted' },
        { label: 'KV cache: 5,9 GB còn lại', detail: 'khoảng 45.000 token, chia cho mọi yêu cầu chạy cùng lúc', tone: 'warn' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Giới hạn ngữ cảnh không hứa hẹn gì về số yêu cầu đồng thời',
      text: 'Tài liệu mô hình ghi ngữ cảnh 128K token. Trên card này, cache không chứa nổi dù chỉ một yêu cầu như thế. Hãy chia cache cho số token mà một yêu cầu điển hình giữ, **tính cả prompt lẫn câu trả lời**, và bạn biết bao nhiêu yêu cầu chạy được cùng lúc: 45.000 token đủ cho khoảng 30 cuộc chat 1.500 token, hoặc 11 cuộc 4.000 token. Khi một tính năng làm prompt dài ra bao nhiêu lần thì số yêu cầu đồng thời giảm đi bấy nhiêu lần, dù số người dùng không đổi.',
    },
    { type: 'heading', text: 'Prefill và decode bị chặn bởi hai thứ khác nhau' },
    {
      type: 'p',
      text: 'Một yêu cầu đi qua hai giai đoạn. **Prefill** tính cả prompt một lượt và cho ra token đầu tiên. Mọi token của prompt đã biết sẵn, nên GPU xử lý chúng song song và bị giới hạn bởi tốc độ tính toán. Sau đó **decode** sinh mỗi bước một token. Một bước chỉ có ít phép tính, nhưng phải đọc toàn bộ trọng số và cache của yêu cầu từ bộ nhớ, nên nó bị giới hạn bởi **băng thông** bộ nhớ. Từ đó có một mức trần mà bạn tính được trước khi thuê bất cứ thứ gì: băng thông chia cho kích thước trọng số.',
    },
    {
      type: 'table',
      head: ['', 'Prefill', 'Decode'],
      rows: [
        ['Khối lượng mỗi bước', 'hàng trăm tới hàng nghìn token của một prompt', 'một token cho mỗi yêu cầu đang chạy'],
        ['Nút thắt thường gặp', 'năng lực tính toán (FLOPS)', 'băng thông bộ nhớ (GB/s)'],
        ['Người dùng cảm nhận', '**TTFT**, time to first token: thời gian chờ cộng prefill', '**ITL**, inter-token latency: nhịp chảy của câu trả lời'],
        ['Xấu đi khi', 'prompt dài hơn, có hàng đợi trước server', 'trọng số lớn, ngữ cảnh dài, prefill chen vào cùng bước'],
        ['Cải thiện nhờ', 'prompt ngắn hơn, dùng lại phần đầu đã cache, thêm năng lực tính toán', 'trọng số nhỏ hơn, thêm băng thông, speculative decoding'],
      ],
    },
    {
      type: 'code',
      title: 'Mức trần cho một luồng, băng thông 600 GB/s',
      code: `định dạng  trọng số    600 GB/s ÷ trọng số    ở mức 60% của datasheet
FP16       16.06 GB     37 token/s             22 token/s
INT8        8.03 GB     75 token/s             45 token/s
INT4        4.02 GB    149 token/s             90 token/s

Mức trần này bỏ qua cache và mọi chi phí phụ. Server thật luôn thấp hơn.
Mười yêu cầu trong một bước dùng chung một lần đọc trọng số:
vì thế gộp batch tăng tổng thông lượng gần như miễn phí.`,
    },
    {
      type: 'p',
      text: 'Hãy báo cáo hai loại độ trễ riêng nhau, và theo phân vị (percentile). “40 token mỗi giây” không nói gì về người dùng đã nhìn khung trống suốt chín giây, và số trung bình trên cả luồng che mất một lần đứng hình hai giây ở giữa. Tổng **thông lượng** (token mỗi giây của mọi người dùng cộng lại) là con số thứ ba, và nó kéo theo hướng ngược lại: batch lớn hơn làm nó tăng, trong khi từng luồng riêng lẻ chậm đi.',
    },
    { type: 'heading', text: 'Continuous batching' },
    {
      type: 'p',
      text: 'Với batch **tĩnh**, server gom một số yêu cầu, chạy cho tới khi câu trả lời dài nhất xong, rồi mới nhận nhóm kế tiếp. Câu trả lời ngắn để lại chỗ trống, còn người tới sau phải chờ câu trả lời dài của một người xa lạ. **Continuous batching** (batch liên tục), được bài báo Orca (OSDI 2022) giới thiệu dưới tên lập lịch theo từng vòng lặp, quyết định lại trước mỗi bước: yêu cầu xong thì rời đi, yêu cầu đang chờ thì vào. Các server suy luận phổ biến như vLLM hoạt động theo cách này.',
    },
    {
      type: 'sequence',
      title: 'Yêu cầu C vào trong khi B vẫn đang sinh chữ',
      actors: ['Client', 'Bộ lập lịch', 'GPU'],
      messages: [
        { from: 1, to: 2, label: 'bước 20: decode A, decode B' },
        { from: 2, to: 1, label: 'A đã xong', note: 'cache của nó được trả lại ngay' },
        { from: 0, to: 1, label: 'C đang chờ' },
        { from: 1, to: 2, label: 'bước 21: decode B, prefill C' },
        { from: 2, to: 1, label: 'token kế tiếp của B, token đầu tiên của C' },
      ],
    },
    {
      type: 'p',
      text: 'Bước 21 lộ ra một vấn đề mới. Prompt của C nằm chung bước với token kế tiếp của B, và bước chỉ kết thúc cho cả hai khi phần chậm hơn xong. Nếu C mang theo 12.000 token, B đứng hình mấy giây. **Chunked prefill** (bài báo Sarathi-Serve, 2024) đặt một ngân sách token cho mỗi bước: câu trả lời đang chạy được phục vụ trước, prompt bị cắt cho vừa phần còn lại. Trong vLLM, ngân sách này là `--max-num-batched-tokens`, và tài liệu của họ mô tả sự đánh đổi: giá trị nhỏ cho inter-token latency tốt hơn, giá trị lớn cho time to first token tốt hơn.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Chuyện gì xảy ra khi cache đầy',
      text: 'Câu trả lời dài dần ra, nên một server nhận yêu cầu quá lạc quan có thể hết cache giữa chừng. Khi đó vLLM **preempt** một yêu cầu, tức là đẩy nó ra: xoá cache của nó và về sau tính lại từ đầu, kể cả prompt. Người dùng thấy câu trả lời dừng rồi chạy tiếp; bạn thấy `vllm:kv_cache_usage_perc` sát 1, `vllm:num_requests_waiting` tăng dần và một cảnh báo trong log. Cách xử lý trong tài liệu của họ là thêm bộ nhớ cho cache hoặc giảm số yêu cầu đồng thời. Còn một điều đáng nhớ: GPU utilization đều gần 100% trong mọi trạng thái này, nên nó không cho biết bạn đang thiếu năng lực tính toán, băng thông hay bộ nhớ.',
    },
    { type: 'heading', text: 'Quantization: số nhỏ hơn, cái giá phải đo' },
    {
      type: 'p',
      text: '**Quantization** (lượng tử hoá) lưu trọng số bằng ít bit hơn. Nó có lợi hai lần: trọng số tốn ít bộ nhớ hơn nên cache có thêm chỗ, và mỗi bước decode đọc ít byte hơn. Cái giá là độ chính xác giảm đôi chút, nhiều hay ít tuỳ mô hình, phương pháp và bài toán của bạn. Một nghiên cứu trên họ Llama 3.1 với hơn 500.000 lượt đánh giá (Kurtic và cộng sự, “Give Me BF16 or Give Me Death?”) thấy số thực 8 bit gần như không mất mát, INT8 tinh chỉnh tốt kém chính xác hơn 1 tới 3%, còn INT4 chỉ áp cho trọng số thì sát với 8 bit hơn dự đoán. Đó là số trung bình trên các benchmark công khai. Prompt trích xuất hay các cuộc chat tiếng Việt của bạn có thể cư xử khác, nên hãy chạy bộ eval của mình trên đúng bộ trọng số đã lượng tử hoá mà bạn định dùng.',
    },
    {
      type: 'list',
      items: [
        'W4A16 nghĩa là trọng số 4 bit với activation 16 bit. Nó tiết kiệm bộ nhớ và băng thông nhưng không giảm nhiều phép tính, nên giúp decode nhiều hơn prefill. Cũng nghiên cứu trên thấy nó tiết kiệm chi phí nhất khi phục vụ từng yêu cầu một, còn W8A8 tốt hơn cho các batch liên tục lớn.',
        'KV cache cũng lượng tử hoá được, tách riêng khỏi trọng số. Cách này tăng số yêu cầu đồng thời và cần được kiểm tra chất lượng riêng, nhất là với ngữ cảnh dài.',
        'Một mô hình đã lượng tử hoá là một mô hình khác. Hãy đặt tên riêng, ghi log tên đó với mỗi yêu cầu, và cho nó qua cùng cổng phát hành như một prompt mới.',
      ],
    },
    { type: 'heading', text: 'Phác hoạ speculative decoding' },
    {
      type: 'p',
      text: 'Decode lãng phí năng lực tính toán: GPU phải chờ bộ nhớ. **Speculative decoding** (giải mã suy đoán) tận dụng phần nhàn rỗi đó. Một mô hình nháp nhỏ đề xuất vài token kế tiếp, và mô hình lớn kiểm tra tất cả trong một bước, giống như một lần prefill tí hon. Các đề xuất được chấp nhận từ trái sang phải cho tới token đầu tiên không qua phép thử, và phép thử được thiết kế để đầu ra tuân theo đúng phân phối như khi không có bản nháp. Bài báo gốc ghi nhận tốc độ tăng 2 tới 3 lần với mô hình T5-XXL của họ. Nếu mỗi đề xuất được chấp nhận với xác suất `a` và bản nháp đề xuất `k` token, một bước cho trung bình `(1 − a^(k+1)) / (1 − a)` token.',
    },
    {
      type: 'table',
      head: ['Tỷ lệ chấp nhận', 'k = 3', 'k = 5', 'Ý nghĩa'],
      rows: [
        ['0,5', '1,88 token mỗi bước', '1,97', 'bản nháp dài hơn chỉ phí công'],
        ['0,8', '2,95', '3,69', 'rất hợp, ví dụ code hoặc văn bản lặp lại'],
        ['0,95', '3,71', '5,30', 'đầu ra gần như đoán trước được'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Khi nào suy đoán không đáng',
      text: 'Mô hình nháp có trọng số riêng, lấy từ phần của KV cache, và token bị từ chối vẫn tốn phép tính. Khi có nhiều yêu cầu đồng thời thì không còn năng lực tính toán nhàn rỗi. Tài liệu vLLM khuyên dùng kỹ thuật này khi tần suất yêu cầu từ thấp tới trung bình và tải bị chặn bởi bộ nhớ. Hãy đo ở tải thật, đừng đo bằng một prompt thử duy nhất.',
    },
    { type: 'heading', text: 'Tính cỡ một dịch vụ, từng bước' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Đo lưu lượng: số yêu cầu mỗi giây lúc cao điểm, và phân bố độ dài của prompt lẫn đầu ra. Phần đuôi dài quan trọng hơn số trung bình.',
        'Tính bộ nhớ: trọng số, dự trữ, và số token cache trong phần còn lại. Chia cho số token mỗi yêu cầu để ra số yêu cầu đồng thời.',
        'Tính mức trần của một luồng từ băng thông, rồi so với nhịp bạn cần.',
        'Thử tải với độ dài giống thật. Đọc cùng lúc p95 của TTFT, khoảng ngắt dài nhất giữa hai token, hàng đợi và số lần preempt.',
        'Mỗi lần chỉ đổi một thứ, và chạy lại bộ eval mỗi khi trọng số thay đổi.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Bộ mô phỏng cộng dồn chi phí của trọng số, cache và token prompt trong mỗi bước, dùng 60% băng thông trên datasheet và 4.000 token prompt mỗi giây, và chỉ tính lợi ích về bộ nhớ cho quantization. Điểm eval là số giả định. Hình dạng của các đánh đổi là thật; các con số mili giây không phải benchmark của sản phẩm nào.',
    },
  ],
  check: [
    {
      question: 'Một mô hình có 28 lớp, 28 attention head, 4 KV head, cỡ head 128, và lưu cache ở FP16. Một token cần bao nhiêu cache?',
      options: [
        '2 × 28 × 28 × 128 × 2 byte, khoảng 392 KiB',
        '28 × 4 × 128 × 2 byte, 28 KiB',
        '2 × 28 × 4 × 128 × 2 byte, 56 KiB',
        'Tuỳ kích thước bộ từ vựng, mà đề không cho',
      ],
      answer: 2,
      explanation: 'Mỗi lớp và mỗi KV head có một key và một value: 2 × 28 × 4 × 128 số, mỗi số 2 byte, tức 57.344 byte. Dùng 28 attention head thì phóng đại lên bảy lần, còn bỏ thừa số 2 là quên mất các value.',
    },
    {
      question: 'Một tính năng chat bắt đầu gửi lượng ngữ cảnh gấp bốn. Số người dùng không đổi, và giờ yêu cầu phải xếp hàng dù chưa bao giờ chạm `max_num_seqs`. Giới hạn nào có khả năng nhất?',
      options: [
        'KV cache: mỗi yêu cầu giữ số token gấp khoảng bốn lần, nên ít yêu cầu vừa chỗ cùng lúc hơn',
        'Tokenizer, vì nó không theo kịp prompt dài hơn',
        'Bộ từ vựng của mô hình, vì nó quá nhỏ cho ngữ cảnh mới',
        'Số chỗ: tăng `max_num_seqs` sẽ giải toả hàng đợi',
      ],
      answer: 0,
      explanation: 'Để được nhận, một yêu cầu cần cả chỗ trống lẫn cache trống. Khi hàng đợi dài ra mà chưa chạm giới hạn số chỗ, cache là thứ đang chặn, và thêm chỗ không tạo ra bộ nhớ. Prompt ngắn hơn, trọng số nhỏ hơn hoặc định dạng cache gọn hơn thì có.',
    },
    {
      question: 'Người đọc than rằng thỉnh thoảng chữ đứng hình khoảng hai giây. TTFT và số token mỗi giây trung bình trông ổn. Bạn xem gì trước tiên?',
      options: [
        'Temperature, vì lấy mẫu token hiếm thì lâu hơn',
        'Kích thước trọng số, vì bước nào cũng đọc chúng',
        'Số lớp, vì mô hình sâu hay ngắt hơn',
        'Khoảng ngắt dài nhất giữa hai token, đặt cạnh số token prompt được tính trong cùng bước và số lần preempt',
      ],
      answer: 3,
      explanation: 'Khoảng ngắt dài thỉnh thoảng mới có đến từ những bước phải tính thêm một prompt lớn, hoặc từ một lần preempt. Trọng số và số lớp làm mọi bước chậm như nhau, và điều đó sẽ lộ ra ở số trung bình. Ngân sách token mỗi bước nhỏ hơn hạn chế nguyên nhân thứ nhất, thêm cache hoặc bớt yêu cầu hạn chế nguyên nhân thứ hai.',
    },
    {
      question: 'Speculative decoding, như mô tả trong bài báo gốc, làm gì với văn bản sinh ra?',
      options: [
        'Kém đi một chút, vì mô hình nhỏ viết phần lớn',
        'Tuân theo cùng phân phối như khi chỉ dùng mô hình lớn, vì mọi token nháp đều được kiểm tra trước khi chấp nhận',
        'Luôn giống hệt giải mã greedy',
        'Ngắn hơn, vì các token bị từ chối bị bỏ đi',
      ],
      answer: 1,
      explanation: 'Phép thử chấp nhận được thiết kế để các token được chấp nhận và được sửa gộp lại tuân theo phân phối của mô hình lớn. Bản nháp thay đổi tốc độ, không thay đổi kết quả. Có những biến thể đổi độ chính xác lấy tốc độ, nên hãy đọc tài liệu của biến thể bạn bật.',
    },
  ],
};
