import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Vì sao cần card thứ hai' },
    {
      type: 'p',
      text: 'Có ba lý do để dùng nhiều hơn một GPU, và mỗi lý do có cách chữa riêng. Mô hình không **vừa**: khi đó phải cắt nó thành nhiều mảnh. Có quá nhiều **yêu cầu**: khi đó bạn cần nhiều bản sao. Một câu trả lời quá **chậm**: khi đó phải chia công việc của từng bước, và cách này chỉ giúp tới một mức nào đó, vì các card phải nói chuyện với nhau. Hãy gọi tên lý do của bạn trước khi chọn, vì mỗi cách chữa có một cái giá khác.',
    },
    {
      type: 'table',
      head: ['', 'Data parallel', 'Tensor parallel', 'Pipeline parallel'],
      rows: [
        ['Mỗi card giữ gì', 'một bản đầy đủ', 'một phần của mọi ma trận', 'một số lớp'],
        ['Ai nói chuyện với ai', 'không ai cả', 'mọi card với nhau, hai lần ở mỗi lớp', 'chặng này với chặng sau, một lần mỗi bước'],
        ['Có ích khi', 'có thêm nhiều yêu cầu', 'mô hình không vừa, và cần một câu trả lời nhanh hơn', 'mô hình không vừa, kể cả trải qua nhiều máy'],
        ['Không giúp được khi', 'mô hình không vừa', 'đường nối giữa các card chậm', 'cần một câu trả lời nhanh hơn'],
        ['Trong vLLM', 'nhiều server, hoặc `--data-parallel-size`', '`--tensor-parallel-size`', '`--pipeline-parallel-size`'],
      ],
    },
    { type: 'heading', text: 'Các bản sao' },
    {
      type: 'p',
      text: 'Nếu mô hình vừa một card, đặt nhiều bản sao sau một load balancer là cách mở rộng đơn giản nhất. Hai bản sao phục vụ gấp đôi số yêu cầu, và khi một bản hỏng thì bản kia vẫn chạy. Có một chi tiết khiến nhiều người mất rất nhiều tốc độ. Mỗi bản sao có prefix cache riêng, nên một cuộc hội thoại mỗi lần rơi vào một bản khác nhau sẽ phải tính lại từ đầu hết lần này tới lần khác. Hãy gửi những yêu cầu có cùng phần đầu tới cùng một bản sao. Các router dành cho mô hình ngôn ngữ làm sẵn việc này, và một balancer thường cũng làm được bằng cách băm theo người dùng hoặc phiên.',
    },
    { type: 'heading', text: 'Cắt mọi ma trận' },
    {
      type: 'p',
      text: 'Với **tensor parallelism**, mỗi trong hai card nhân với một nửa ma trận rồi cộng các kết quả từng phần lại. Phép cộng xuyên qua các card gọi là **all-reduce**: ai cũng góp một phần, và ai cũng nhận về tổng đầy đủ. Nó cần thiết sau phần attention và sau phần feed-forward của mỗi lớp. Giữa hai lần trao đổi, card làm việc một mình được, còn trong lúc trao đổi thì tất cả cùng chờ.',
    },
    {
      type: 'code',
      title: 'Sampan-30B ở FP8 trên hai A10, một bước',
      code: `trọng số        31,8 GB, tức 15,9 GB trên mỗi card
decode          một card đủ chỗ              92,1 ms mỗi token
                hai card                     51,5 ms, nhanh gấp 1,79 lần
                trong đó trao đổi             3,9 ms, 128 lần trao đổi

prefill 2.000 token
  một lần       2.000 × 5.120 con số × 2 byte         = 20,5 MB
  một bước      64 lớp × 2 lần trao đổi × 20,5 MB     = 2,62 GB
  qua PCIe      ở 25 GB/s                               105 ms
  qua NVLink    ở 450 GB/s một chiều                      6 ms`,
    },
    {
      type: 'p',
      text: 'Ví dụ cho thấy khi nào **đường nối giữa các card** (interconnect) mới đáng kể. Khi decode, các gói tin rất nhỏ, và thời gian mất vào việc khởi động từng lần gửi. Khi prefill, chúng lớn, và bề rộng con đường quyết định. Card không có NVLink vẫn chạy tốt theo cặp. Với bốn hay tám card và prompt dài, đường nối trở thành nút thắt, còn giữa các máy thì mạng thông thường quá chậm cho tensor parallelism. Số attention head cũng phải chia hết cho số card, vì vậy người ta hay dùng 2, 4 và 8 chứ không dùng 3.',
    },
    { type: 'heading', text: 'Chia các lớp' },
    {
      type: 'sequence',
      title: 'Pipeline parallelism: lớp 1 tới 32 ở một card, 33 tới 64 ở card kia',
      actors: ['Bộ lập lịch', 'GPU 0', 'GPU 1'],
      messages: [
        { from: 0, to: 1, label: 'batch A' },
        { from: 1, to: 2, label: 'hidden state của A', note: 'mỗi bước một gói tin thay vì 128' },
        { from: 0, to: 1, label: 'batch B, trong khi A ở GPU 1' },
        { from: 2, to: 0, label: 'các token kế tiếp của A' },
      ],
    },
    {
      type: 'p',
      text: 'Với **pipeline parallelism**, mỗi token lần lượt đi qua cả hai card, nên một câu trả lời riêng lẻ không nhanh hơn so với một card lớn. Lợi ích xuất hiện khi có ít nhất bằng ấy batch như số chặng, vì khi đó không card nào ngồi không. Các card trao đổi rất ít, và mạng trung tâm dữ liệu thông thường là đủ. Tài liệu của vLLM khuyên theo thứ tự dễ hiểu: một card nếu mô hình vừa, tensor parallelism trong một máy nếu không vừa, và kết hợp hai cách, tensor parallelism bên trong từng máy còn pipeline giữa các máy, nếu một máy là quá nhỏ.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Prefill và decode trên những card khác nhau',
      text: 'Prefill cần tính toán còn decode cần băng thông, và trong cùng một server chúng làm phiền nhau: một prompt dài làm các câu trả lời đang chạy bị giật cục. Vì vậy các hệ thống lớn tách chúng ra. Một nhóm server đọc prompt rồi gửi KV cache đã tính xong sang nhóm thứ hai, nơi viết câu trả lời. Một prompt 4.000 token trên Sampan-8B có cache 0,59 GB, mất 189 ms ở 25 Gbit/s và 47 ms ở 100 Gbit/s, nên mạng phải tốt. vLLM nói rõ rằng cách này không làm tăng thông lượng. Nó cho phép bạn điều chỉnh thời gian tới token đầu tiên và nhịp của câu trả lời độc lập với nhau.',
    },
    { type: 'heading', text: 'Huấn luyện trên nhiều card' },
    {
      type: 'p',
      text: 'Huấn luyện dùng cùng những ý tưởng đó nhưng phải mang theo nhiều hơn. Khi huấn luyện data parallel, mỗi card tính gradient trên phần batch của mình, và một phép all-reduce lấy trung bình sau mỗi bước, nên gói tin lớn bằng phần trọng số được huấn luyện. Bộ nhớ mới là phần khó hơn. Huấn luyện toàn bộ với Adam ở 32 bit cần một trọng số, một gradient và hai moment cho mỗi tham số, tổng cộng 16 byte, tức 128 GB cho một mô hình 8B khi chưa lưu activation nào. Vì vậy **FSDP** và ZeRO trải các trạng thái này ra nhiều card và chỉ gom từng lớp lại khi cần. Một LoRA adapter rank 32 huấn luyện 87 triệu con số thay vì 8 tỷ, cần 1,4 GB cho cùng bốn giá trị đó, và vừa trên một card.',
    },
    { type: 'heading', text: 'GPU trong Kubernetes' },
    {
      type: 'code',
      title: 'Một Pod xin một GPU',
      code: `spec:
  nodeSelector:
    nvidia.com/gpu.product: NVIDIA-A10
  containers:
    - name: vllm
      image: vllm/vllm-openai:v0.36.0
      args: ["--model", "/models/sampan-8b-fp8", "--max-model-len", "16384"]
      resources:
        limits:
          nvidia.com/gpu: 1        # chỉ nhận số nguyên, request lấy theo
      startupProbe:                # nạp mô hình có thể mất vài phút
        httpGet: { path: /health, port: 8000 }
        periodSeconds: 10
        failureThreshold: 60
      readinessProbe:
        httpGet: { path: /health, port: 8000 }`,
    },
    {
      type: 'table',
      head: ['Nhiều chương trình trên một card', 'Mức tách biệt', 'Hợp khi'],
      rows: [
        ['Mỗi card một Pod', 'hoàn toàn', 'chạy server mô hình, vốn đằng nào cũng muốn cả bộ nhớ'],
        ['**MIG**: card được cắt thành các phần cố định, H100 tối đa bảy phần', 'mỗi phần có bộ nhớ và đơn vị tính toán riêng', 'vài mô hình nhỏ hoặc vài nhóm dùng một card lớn'],
        ['Time-slicing', 'không có: các chương trình thay phiên nhau và dùng chung bộ nhớ', 'notebook và phép thử phần lớn thời gian ngồi không'],
        ['Hai server với phần cố định', 'không có: mỗi bên phải tự giữ lời hứa', 'bạn kiểm soát cả hai chương trình và đã cộng các mức đỉnh của chúng'],
      ],
    },
    {
      type: 'p',
      text: 'Kubernetes đếm GPU bằng số nguyên, và không biết một Pod dùng bao nhiêu bộ nhớ hay card đang bận tới đâu. Một device plugin báo các card của từng node, và nhãn cho biết chúng thuộc loại nào. Cluster mới hơn có thể dùng **Dynamic Resource Allocation**, ổn định từ Kubernetes 1.34, nơi Pod mô tả thiết bị nó cần, chẳng hạn ít nhất 40 GB bộ nhớ. Trong cả hai trường hợp, việc kéo một image lớn và nạp trọng số mất vài phút, nên đợi tới giờ cao điểm mới mở rộng thì đã muộn.',
    },
    { type: 'heading', text: 'Thuê hay mua' },
    {
      type: 'code',
      title: 'Một phép tính với giá giả định: hãy thay bằng giá của bạn',
      code: `mua     server có hai card, $18.000 chia 36 tháng          $500 mỗi tháng
        điện, 0,6 kW × 730 h × $0,15                         $66
        chỗ đặt máy, linh kiện dự phòng, công người trông   $150
                                                           ------
                                                            $716 mỗi tháng, dùng hay không

thuê    cùng chiếc máy đó giá $1,80 mỗi giờ, chỉ tính khi chạy
        điểm hoà vốn  716 / 1,80 = 398 giờ mỗi tháng, 54% thời gian

cho một triệu token, máy thuê, ở 700 token mỗi giây
        luôn bận             1,80 / 2,52 triệu             $0,71
        bận 20% thời gian                                  $3,57`,
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Dòng cuối quyết định phần lớn trường hợp',
      text: 'Với các con số này, thuê tốn $263 so với $716 khi dùng 146 giờ mỗi tháng, và $1.314 so với $716 khi máy không bao giờ nghỉ. Card bận tới đâu trong lúc bạn trả tiền còn quan trọng hơn: một token đắt gấp năm lần khi card chỉ làm việc 20% thời gian đó. Trước khi đặt phần cứng, hãy đo xem giờ cao điểm và một giờ trung bình cần bao nhiêu token, rồi so với giá của một API có sẵn cho mô hình cùng chất lượng. Vẫn còn những lý do để tự chạy: dữ liệu không được ra khỏi công ty, một adapter của riêng bạn, hoặc tải đều đặn suốt cả ngày.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Hãy thử lượng tử hoá trước khi dùng card thứ hai: mô hình vừa một card thì không phải trao đổi gì cả.',
        'Dùng các card cùng loại trong một nhóm. Card chậm nhất, hoặc card còn ít bộ nhớ trống nhất, đặt ra giới hạn cho tất cả.',
        'Xem sơ đồ kết nối bằng `nvidia-smi topo -m` trước khi chọn card nào ghép thành cặp.',
        'Đo ở mức tải bạn dự kiến, với độ dài prompt bạn dự kiến. Phép thử với một prompt ngắn không cho thấy hiệu ứng nào trong bài này.',
      ],
    },
  ],
  check: [
    {
      question: 'Một mô hình vừa một card và trả lời đủ nhanh, nhưng buổi trưa các yêu cầu phải xếp hàng. Có một card thứ hai cùng loại đang rảnh. Dùng nó thế nào là tốt nhất?',
      options: ['Chia mọi ma trận ra cả hai card', 'Đặt mỗi card một nửa số lớp', 'Chạy bản sao thứ hai và phân chia yêu cầu', 'Chuyển KV cache sang card thứ hai'],
      answer: 2,
      explanation: 'Vấn đề là số lượng yêu cầu, và hai bản sao phục vụ gấp đôi mà các card không phải trao đổi gì. Chia ra cũng chạy được, nhưng tốn thêm phần trao đổi và một bên hỏng là dừng tất cả.',
    },
    {
      question: 'Vì sao tensor parallelism giữa hai máy qua mạng 10 Gbit/s thường gây thất vọng?',
      options: ['Mọi card phải chờ trao đổi hai lần ở mỗi lớp', 'Trọng số phải được gửi lại cho từng token', 'Không thể chia attention head giữa hai máy', 'Tokenizer phải chạy trên cả hai máy'],
      answer: 0,
      explanation: 'Một mô hình 64 lớp cần 128 lần trao đổi mỗi bước, lần nào cũng chịu độ trễ của mạng, và prefill phải chuyển hàng gigabyte. Pipeline chỉ gửi một gói tin mỗi bước nên hợp với mạng hơn.',
    },
    {
      question: 'Sau khi thêm bản sao thứ hai sau một balancer round-robin, thời gian tới token đầu tiên của các cuộc hội thoại dài lại tệ hơn. Nguyên nhân nào có khả năng nhất?',
      options: ['Hai bản sao dùng chung băng thông bộ nhớ của một card', 'Balancer làm đổi thứ tự các tin nhắn', 'Các bản sao phải đồng bộ trọng số với nhau', 'Mỗi lượt hỏi thường rơi vào bản sao không có cache của cuộc hội thoại'],
      answer: 3,
      explanation: 'Prefix cache nằm bên trong từng server. Với round-robin, một nửa số lượt không tìm thấy gì và phải tính lại toàn bộ lịch sử. Định tuyến theo phiên hoặc theo phần đầu của prompt sẽ lấy lại được các lần trúng cache.',
    },
    {
      question: 'Hai nhóm dùng chung một card bằng time-slicing. Nhóm A chạy một server giữ hết bộ nhớ trống. Chuyện gì xảy ra với nhóm B?',
      options: ['B nhận đúng một nửa, vì bộ lập lịch chia đều bộ nhớ', 'B có thể gặp lỗi hết bộ nhớ, vì bộ nhớ không được tách riêng', 'B được tự động chuyển sang card khác', 'B chạy chậm đi một nửa nhưng luôn khởi động được'],
      answer: 1,
      explanation: 'Time-slicing chỉ chia thời gian. Mọi chương trình thấy cùng một bộ nhớ, và chương trình đầu tiên có thể lấy hết. MIG thì cho mỗi phần một vùng nhớ riêng.',
    },
    {
      question: 'Với giá giả định trong bài, một máy thuê chạy 200 giờ mỗi tháng. Phát biểu nào đúng?',
      options: ['Mua rẻ hơn ngay từ tháng đầu tiên', 'Hai cách tốn như nhau, vì cùng một phần cứng', 'Mua rẻ hơn ngay khi máy chạy quá 100 giờ', 'Thuê rẻ hơn: $360 so với $716'],
      answer: 3,
      explanation: '200 × $1,80 = $360. Máy đã mua tốn $716 dù có làm việc hay không, và hai cách gặp nhau ở 398 giờ. Dưới mức đó, khi thuê thì những giờ không dùng tới không tốn gì.',
    },
  ],
};
