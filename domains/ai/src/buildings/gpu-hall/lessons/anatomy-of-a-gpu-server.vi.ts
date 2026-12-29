import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Trong thùng máy có gì' },
    {
      type: 'p',
      text: 'Một GPU server là một server bình thường có gắn một hay nhiều card tăng tốc. **Host** có CPU, bộ nhớ chính và ổ đĩa. Mỗi **GPU** có bộ xử lý riêng và bộ nhớ riêng, gọi là **VRAM**, đặt ngay cạnh chip. Trọng số của mô hình đi từ ổ đĩa vào bộ nhớ chính, qua bus **PCIe** vào VRAM, và từ đó được đọc lại cho từng token. Bề rộng của các con đường này chênh nhau rất xa: ổ NVMe cho vài GB/s, PCIe 4.0 với 16 làn chở được 32 GB/s mỗi chiều, còn VRAM của một card trung tâm dữ liệu cho hàng trăm tới hàng nghìn GB/s. Mô hình chạy nhanh chừng nào nó còn nằm ở cuối con đường đó.',
    },
    {
      type: 'table',
      head: ['Theo datasheet', 'A10', 'L40S', 'H100 SXM'],
      rows: [
        ['Bộ nhớ', '24 GB GDDR6', '48 GB GDDR6', '80 GB HBM3'],
        ['Băng thông bộ nhớ', '600 GB/s', '864 GB/s', '3.350 GB/s'],
        ['Đọc 9 GB trọng số một lần', '15,0 ms', '10,4 ms', '2,7 ms'],
        ['Đường tới card thứ hai', 'PCIe 4.0', 'PCIe 4.0', 'NVLink, 900 GB/s'],
        ['Công suất tối đa', '150 W', '350 W', '700 W'],
      ],
    },
    {
      type: 'p',
      text: 'Ba con số của một card trả lời ba câu hỏi khác nhau. **Dung lượng** bộ nhớ quyết định mô hình có chạy được hay không. **Băng thông** bộ nhớ giới hạn tốc độ chảy của câu trả lời, vì mỗi token sinh ra cần đọc qua toàn bộ trọng số một lần. Tốc độ **tính toán**, ghi bằng teraFLOPS, giới hạn tốc độ đọc prompt. Bài “Từ attention tới một mô hình được phục vụ” ở Lõi LLM giải thích vì sao; ở đây chỉ cần nhớ phải nhìn vào con số nào.',
    },
    { type: 'heading', text: 'Những gì phải vừa trong VRAM' },
    {
      type: 'p',
      text: 'Trọng số, KV cache và nhu cầu của runtime dùng chung bộ nhớ. Trọng số thì cố định. **KV cache** lớn dần theo từng token mà yêu cầu đang chạy đã đọc hoặc viết, và kích thước mỗi token suy ra được từ `config.json`. Hãy lấy Sampan-8B, mô hình tự đặt tên của sảnh này, có hình dạng của một mô hình 8B thường gặp: 36 lớp, 8 KV head, mỗi head 128 con số, mỗi số 16 bit.',
    },
    {
      type: 'code',
      title: 'Sampan-8B ở BF16 trên A10, tính từng bước',
      code: `card       22.731 MiB, theo nvidia-smi                 22,20 GiB
trọng số   7,994 tỷ × 2 byte = 15,99 GB                14,89 GiB
runtime    CUDA context 0,45, activation 0,31,
           đồ thị đã biên dịch 0,58                     1,34 GiB
dự trữ     cho các vùng đệm tạm thời                    0,35 GiB
                                                       ---------
KV cache   phần còn lại                                 5,61 GiB

mỗi token  2 × 36 × 8 × 128 × 2 byte = 147.456 byte = 144 KiB
số token   5,61 GiB / 144 KiB = khoảng 40.900

một yêu cầu dùng hết ngữ cảnh 131.072 token            18,00 GiB
hai mươi cuộc chat 2.000 token                          5,49 GiB`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'GB, GiB và con số trên vỏ hộp',
      text: 'Tệp và datasheet đếm bằng GB, luỹ thừa của mười. `nvidia-smi` và phần lớn log đếm bằng MiB và GiB, luỹ thừa của hai, và 1 GiB lớn hơn 1 GB khoảng 7%. A10 được bán với 24 GB và báo 22.731 MiB, tức 23,8 GB hay 22,2 GiB, vì ECC và driver giữ lại một phần. Hãy đổi mọi thứ về cùng một đơn vị trước khi trừ, nếu không một mô hình vừa trên giấy sẽ thiếu mất cả gigabyte.',
    },
    { type: 'heading', text: 'Các định dạng số' },
    {
      type: 'table',
      head: ['Tên', 'Byte mỗi trọng số', 'Là gì', 'Nên biết'],
      rows: [
        ['FP16', '2', '5 bit số mũ, 10 bit phần lẻ', 'giá trị lớn nhất 65.504, nên có thể bị tràn'],
        ['BF16', '2', '8 bit số mũ, 7 bit phần lẻ', 'khoảng giá trị của FP32 với độ chính xác thấp hơn; phần lớn trọng số được công bố ở dạng này'],
        ['FP8', '1', 'số thực 8 bit, thường có 4 bit số mũ', 'tính toán trực tiếp cần chip Ada, Hopper hoặc mới hơn; chip cũ như A10 chỉ lưu ở FP8 và tính ở 16 bit'],
        ['INT8', '1', 'số nguyên kèm hệ số tỷ lệ cho từng nhóm', 'chạy được cả trên chip cũ; cần hiệu chỉnh cẩn thận'],
        ['AWQ, GPTQ', 'khoảng 0,5', 'số nguyên 4 bit kèm hệ số tỷ lệ, activation 16 bit', 'hai cách chọn hướng làm tròn; decode nhanh hơn, prefill thì hầu như không'],
        ['Q8_0, Q5_K_M, Q4_K_M', '1,06; 0,71; 0,61', 'hỗn hợp nhiều định dạng trong tệp GGUF', 'tên gọi của llama.cpp; chữ số là số bit chính, trung bình thật thì cao hơn'],
      ],
    },
    {
      type: 'p',
      text: 'Ít bit hơn có lợi hai lần: trọng số chừa lại nhiều chỗ hơn cho cache, và mỗi token cần đọc ít byte hơn. Sampan-8B chiếm 14,89 GiB ở BF16, 8,42 GiB ở FP8 và 5,32 GiB ở AWQ, còn cache trên A10 tăng từ khoảng 40.900 lên 88.000 rồi 110.600 token. Kích thước không giảm đúng còn một nửa hay một phần tư, vì ma trận embedding thường vẫn ở 16 bit và các định dạng 4 bit phải mang theo hệ số tỷ lệ. Việc làm tròn làm giảm chất lượng bao nhiêu thì phải đo bằng chính câu hỏi của bạn.',
    },
    { type: 'heading', text: 'Driver, CUDA và container' },
    {
      type: 'p',
      text: 'Phần mềm cho GPU gồm hai nửa. **Driver** thuộc về kernel của host, và cả máy chỉ có một bản. Thư viện **CUDA** thuộc về ứng dụng: gói PyTorch và container image mang theo bản riêng của mình. Driver phải đủ mới so với phiên bản CUDA của ứng dụng, và driver mới vẫn chạy được ứng dụng cũ. Vì thế dòng `CUDA Version` ở đầu bảng `nvidia-smi` hay gây hiểu nhầm. Đó là phiên bản mới nhất mà driver này hỗ trợ, và không nói gì về thứ đang được cài. Bên trong container, driver phải lấy từ host, và đó là việc của **NVIDIA Container Toolkit**.',
    },
    {
      type: 'sequence',
      title: 'docker run --gpus all',
      actors: ['Bạn', 'Docker', 'Container Toolkit', 'Container'],
      messages: [
        { from: 0, to: 1, label: 'run --gpus all vllm/vllm-openai' },
        { from: 1, to: 2, label: 'chuẩn bị container này cho GPU' },
        { from: 2, to: 3, label: 'tệp thiết bị và thư viện driver của host', note: 'image chứa CUDA, không bao giờ chứa driver' },
        { from: 1, to: 3, label: 'khởi động chương trình' },
        { from: 3, to: 0, label: 'nvidia-smi chạy được cả ở bên trong' },
      ],
    },
    { type: 'heading', text: 'Đọc nvidia-smi' },
    {
      type: 'table',
      head: ['Trường', 'Cho biết', 'Không cho biết'],
      rows: [
        ['`Memory-Usage`', 'bộ nhớ mà các tiến trình đã giữ chỗ', 'bao nhiêu trong đó đang chứa thứ gì: server lấy 97% lúc khởi động vẫn có thể đang ngồi không'],
        ['`GPU-Util`', 'phần thời gian trong kỳ đo gần nhất có ít nhất một kernel chạy', 'kernel đó dùng bao nhiêu phần của chip, hay nó đang chờ bộ nhớ'],
        ['`Pwr:Usage/Cap`', 'công suất lúc này, và giới hạn', 'vì sao nó thấp; dù vậy đây vẫn là dấu hiệu tốt hơn về việc thật sự đang làm'],
        ['`Perf`', 'mức hiệu năng, `P0` là nhanh nhất', 'chip đang chạy ở xung nhịp nào'],
        ['`Processes`', 'ai đang giữ bộ nhớ, theo PID', 'tiến trình trong container khác có thể không hiện, nhưng bộ nhớ chúng giữ thì vẫn tính'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Mức sử dụng không phải là hiệu suất',
      text: 'NVIDIA định nghĩa mức sử dụng GPU (GPU utilisation) là phần trăm thời gian có một hay nhiều kernel đang chạy. Một cuộc chat decode một mình đã giữ nó gần 90%, và bốn mươi cuộc chat cũng vậy, với lượng chữ sinh ra gấp nhiều lần. Vì thế giá trị cao không có nghĩa là card đã đầy, và chỉ giá trị thấp mới rõ nghĩa: GPU đang chờ thứ gì đó. Số token mỗi giây, số yêu cầu đang chạy và mức dùng KV cache mới cho biết nó làm được bao nhiêu việc.',
    },
    { type: 'heading', text: 'Điện và nhiệt' },
    {
      type: 'p',
      text: 'Card tự hạ xung nhịp khi chạm giới hạn công suất hoặc quá nóng, và mọi thứ vẫn chạy, chỉ là chậm hơn. `nvidia-smi -q -d PERFORMANCE` liệt kê lý do, chẳng hạn `SW Power Cap` hay `HW Thermal Slowdown`. Chạm giới hạn công suất khi đầy tải là bình thường. Giảm xung vì nhiệt thì không: hãy xem quạt, luồng gió và máy nằm cạnh trong tủ rack. Cũng phải tính trước điện năng. Tám card 700 W tiêu thụ 5,6 kW khi chưa kể CPU nào, và toàn bộ số đó lại toả ra thành nhiệt.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Trên một máy lạ, hãy chạy `nvidia-smi`, `free -h` và `df -h` trước: card, những người dùng khác, bộ nhớ chính, chỗ trống trên đĩa cho trọng số.',
        'Đọc `config.json` của mô hình: số lớp, số KV head, cỡ head, ngữ cảnh, định dạng.',
        'Cộng trọng số, 1 tới 2 GiB cho runtime, và cache cho những yêu cầu phải chạy cùng lúc.',
        'So với bộ nhớ đang còn trống lúc này, đừng so với con số trên vỏ hộp.',
        'Khởi động server rồi so phép cộng của bạn với dòng nói về KV cache trong log. Lệch nhiều nghĩa là bạn đã hiểu sai điều gì đó, và rất đáng tìm ra đó là điều gì.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Các máy trong sảnh này đơn giản hoá những gì',
      text: 'Các bài thực hành tính bộ nhớ và thời gian từ hình dạng của mô hình và datasheet của A10, lấy 60% băng thông và 50% tốc độ tính toán. Các con số của runtime là giả định ở đúng tầm cỡ, còn mô hình và điểm số của chúng là tự đặt ra. Lệnh và thông báo bám sát công cụ thật; server thật in ra nhiều hơn.',
    },
  ],
  check: [
    {
      question: 'Một mô hình có 32 lớp, 8 KV head, mỗi head 128 con số, và cache 16 bit. Log báo KV cache có 10 GiB. Nó chứa được bao nhiêu token?',
      options: ['Khoảng 41.000', 'Khoảng 164.000', 'Khoảng 82.000', 'Khoảng 10.000'],
      answer: 2,
      explanation: 'Một token chiếm 2 × 32 × 8 × 128 × 2 = 131.072 byte, tức 128 KiB. 10 GiB là 10.485.760 KiB, chia cho 128 được 81.920 token. Quên rằng có cả key lẫn value sẽ cho ra con số gấp đôi.',
    },
    {
      question: '`nvidia-smi` báo 98% bộ nhớ đang dùng và GPU-Util 0% trên một máy chạy vLLM server. Trạng thái nào có khả năng nhất?',
      options: ['Server đã nạp xong và không ai hỏi gì', 'Server đã sập và bỏ lại phần bộ nhớ của nó', 'Card quá tải và từ chối kernel mới', 'Mô hình bị chạy nhầm trên CPU'],
      answer: 0,
      explanation: 'Loại server này giữ chỗ KV cache ngay lúc khởi động và giữ mãi. Không có yêu cầu thì không có kernel nào chạy, nên mức sử dụng bằng không. Khi một tiến trình kết thúc, driver sẽ trả lại bộ nhớ của nó.',
    },
    {
      question: 'Đầu bảng `nvidia-smi` ghi `CUDA Version: 13.2`. Bạn biết được điều gì?',
      options: ['CUDA 13.2 đã được cài trên host', 'PyTorch trên máy này được build cho CUDA 13.2', 'Container cần image có đúng CUDA 13.2', 'Driver hỗ trợ ứng dụng dùng CUDA tới 13.2'],
      answer: 3,
      explanation: 'Con số này thuộc về driver và là mức trần. Thư viện đi kèm với ứng dụng hoặc image, và các phiên bản cũ hơn cũng chạy được trên driver này.',
    },
    {
      question: 'Bạn chuyển Sampan-8B từ A10 sang H100. Với một câu trả lời dài duy nhất, bạn chờ đợi tác dụng nào?',
      options: ['Nó chảy nhanh như cũ, vì mô hình vẫn vậy', 'Nó chảy nhanh hơn vài lần, vì băng thông bộ nhớ gấp 5,6 lần', 'Nó chảy nhanh gấp ba, vì bộ nhớ lớn gấp ba', 'Chỉ token đầu tiên tới sớm hơn, phần còn lại không đổi'],
      answer: 1,
      explanation: 'Decode đọc toàn bộ trọng số cho mỗi token, nên băng thông quyết định nhịp: 3.350 so với 600 GB/s. Bộ nhớ lớn hơn cho phép nhiều yêu cầu chạy cùng lúc chứ không làm một yêu cầu nhanh hơn.',
    },
    {
      question: 'Một mô hình 8B với trọng số 4 bit vẫn lớn hơn một phần tư kích thước ở BF16. Vì sao?',
      options: ['KV cache được lưu trong cùng tệp', 'Tệp được làm tròn lên từng gigabyte', 'Embedding thường vẫn ở 16 bit, và khối 4 bit mang theo hệ số tỷ lệ', 'Tokenizer phình ra khi trọng số nhỏ lại'],
      answer: 2,
      explanation: 'Cái tên cho biết định dạng chính của các lớp, không phải mức trung bình. Những ma trận dễ hỏng khi làm tròn được giữ nguyên, và mỗi khối trọng số cần hệ số tỷ lệ riêng. Hãy nhìn kích thước tệp thay vì nhân với 4 bit.',
    },
  ],
};
