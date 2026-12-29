import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Mô hình là một thư mục' },
    {
      type: 'p',
      text: 'Thứ bạn tải về không phải một chương trình mà là một bộ tệp, còn server là chương trình biết phải làm gì với chúng. Phần lớn dung lượng nằm ở trọng số. Phần lớn rắc rối lại đến từ những tệp nhỏ bên cạnh, vì dùng sai chúng không sinh ra thông báo lỗi nào. Server khởi động, trả lời nhanh, và câu trả lời thì tệ.',
    },
    {
      type: 'table',
      head: ['Tệp', 'Quyết định điều gì', 'Khi sai thì sao'],
      rows: [
        ['`config.json`', 'kiến trúc, số lớp, số head, ngữ cảnh dài nhất, định dạng', 'server không khởi động, hoặc giữ chỗ sai lượng bộ nhớ'],
        ['`*.safetensors`', 'trọng số, cắt thành nhiều mảnh', 'thiếu một mảnh là không khởi động được'],
        ['`tokenizer.json`', 'con số nào ứng với mẩu chữ nào', 'những mẩu từ trông trơn tru mà vô nghĩa'],
        ['`chat_template.jinja`', 'danh sách tin nhắn thành một văn bản ra sao, và một lượt nói kết thúc thế nào', 'câu trả lời phớt lờ system prompt hoặc không bao giờ dừng'],
        ['`generation_config.json`', 'temperature và top-p được khuyên dùng, các token kết thúc', 'những lỗi nhỏ lúc có lúc không'],
      ],
    },
    {
      type: 'p',
      text: '**Safetensors** chỉ chứa tensor, nên việc mở một tệp như vậy không thể chạy mã nào. Các tệp `.bin` đời cũ là pickle của Python, và nạp một tệp của người lạ nghĩa là chạy mã của người lạ. `--trust-remote-code` cũng vậy: nó chạy các tệp Python lấy từ kho của mô hình. **GGUF**, định dạng của llama.cpp, gói trọng số, tokenizer và template vào một tệp duy nhất, thường với trọng số đã lượng tử hoá.',
    },
    { type: 'heading', text: 'Ba loại server' },
    {
      type: 'table',
      head: ['', 'vLLM', 'llama.cpp server', 'Ollama'],
      rows: [
        ['Làm ra để', 'phục vụ nhiều người cùng lúc trên card trung tâm dữ liệu', 'chạy trên một máy bất kỳ, cả khi không có GPU', 'thử mô hình trên máy của mình mà ít tốn công'],
        ['Tệp mô hình', 'safetensors từ một kho hoặc thư mục', 'một tệp GGUF', 'GGUF đứng sau một tag như `sampan:8b`'],
        ['Khi VRAM quá nhỏ', 'không khởi động, và nói rõ thiếu bao nhiêu', 'để một số lớp ở bộ nhớ chính, chậm hơn', 'để một số lớp ở bộ nhớ chính, chậm hơn, và chỉ nói điều đó trong `ollama ps`'],
        ['Nạp mô hình', 'một mô hình, lúc khởi động', 'lúc khởi động', 'khi có yêu cầu đầu tiên; gỡ ra sau 5 phút không ai hỏi'],
        ['Nghe ở', 'mọi địa chỉ, cổng 8000', '`127.0.0.1`', '`127.0.0.1`, cổng 11434'],
      ],
    },
    {
      type: 'p',
      text: 'Trong thực tế, hàng thứ ba quan trọng nhất. Một server không chịu khởi động chỉ làm bạn bực một phút. Một server lặng lẽ chuyển bớt lớp sang CPU thì vẫn chạy, chỉ còn một phần nhỏ tốc độ, và vài tuần sau mới có người phát hiện. Hãy chọn vLLM hoặc loại server tương tự khi nhiều người dùng chung một card, vì nó gói được nhiều yêu cầu vào mỗi bước. Chọn hai loại kia cho bàn làm việc, laptop hoặc máy không có card trung tâm dữ liệu.',
    },
    { type: 'heading', text: 'Một giao diện cho tất cả' },
    {
      type: 'code',
      title: 'API mà OpenAI đã làm cho phổ biến, cả ba server đều hiểu',
      code: `curl http://gpu-1:8000/v1/chat/completions \\
  -H "Authorization: Bearer $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "paperboat-chat",
       "messages": [{"role": "user", "content": "What is a KV cache?"}],
       "max_tokens": 200, "stream": true}'

data: {"choices":[{"delta":{"content":"A"},"finish_reason":null}]}
data: {"choices":[{"delta":{"content":" KV"},"finish_reason":null}]}
...
data: {"choices":[{"delta":{"content":""},"finish_reason":"stop"}]}
data: [DONE]`,
    },
    {
      type: 'p',
      text: 'Vì giao diện giống nhau, ứng dụng có thể đổi server phía sau chỉ bằng cách đổi một địa chỉ. Hãy nhìn hai trường trong mọi câu trả lời. `finish_reason` là `stop` khi mô hình tự kết thúc, và là `length` khi nó chạm một giới hạn và phần chữ bị cắt ngang. `usage` đếm số token. Lỗi 400 thường nghĩa là prompt dài hơn ngữ cảnh, 401 là thiếu khoá, còn 404 là sai tên mô hình.',
    },
    { type: 'heading', text: 'Những thiết lập đáng kể' },
    {
      type: 'table',
      head: ['Cờ của vLLM', 'Ý nghĩa', 'Khi nào cần đổi'],
      rows: [
        ['`--max-model-len`', 'yêu cầu dài nhất, tính cả prompt lẫn câu trả lời', 'mô hình cho phép dài hơn mức card chứa nổi'],
        ['`--gpu-memory-utilization`', 'phần của cả card mà server này được lấy', 'có thứ khác chạy trên cùng card'],
        ['`--max-num-seqs`', 'số yêu cầu nhiều nhất trong một bước', 'các yêu cầu đẩy nhau ra khỏi cache'],
        ['`--max-num-batched-tokens`', 'số token nhiều nhất trong một bước, kể cả prompt', 'prompt dài làm câu trả lời khác giật cục (giảm), hoặc token đầu tiên tới muộn (tăng)'],
        ['`--enable-prefix-caching`', 'giữ phần đầu của prompt cho yêu cầu sau', 'mặc định đã bật; tắt đi khi muốn đo lúc không có nó'],
        ['`--tensor-parallel-size`', 'số card chia nhau mọi ma trận', 'mô hình không vừa một card'],
      ],
    },
    {
      type: 'p',
      text: 'Hai họ server tính cache theo hai cách. vLLM có một kho khối dùng chung, và yêu cầu lấy thêm khối khi nó dài ra, nên giới hạn 16.384 token không tốn gì chừng nào chưa ai viết dài đến thế. Ollama thì giữ chỗ cả ngữ cảnh cho từng yêu cầu song song ngay khi nạp mô hình. Với `OLLAMA_CONTEXT_LENGTH=16384` và `OLLAMA_NUM_PARALLEL=4`, một mô hình cần 144 KiB mỗi token sẽ đòi 65.536 × 144 KiB = 9 GiB, kể cả khi không ai hỏi gì. Rộng tay tăng cả hai thiết lập là cách thường gặp nhất để đẩy các lớp sang CPU.',
    },
    { type: 'heading', text: 'Adapter bên cạnh mô hình' },
    {
      type: 'p',
      text: '**LoRA adapter** là một cặp ma trận mỏng cho mỗi ma trận lớn, được huấn luyện cho một việc. Với Sampan-8B và rank 32, nó nặng 167 MiB, so với 8,4 GiB trọng số, nên một server giữ được cả mô hình gốc lẫn vài adapter. Trong vLLM, `--enable-lora` bật tính năng này, `--lora-modules support=/srv/adapters/support` nạp một adapter, và `--max-lora-rank` phải ít nhất bằng rank của adapter lớn nhất, vì mặc định chỉ là 16. Client chọn adapter bằng cách ghi tên nó vào trường `model`. Một adapter chỉ chạy đúng với chính mô hình gốc mà nó được huấn luyện cùng.',
    },
    { type: 'heading', text: 'Nó có khoẻ không?' },
    {
      type: 'list',
      items: [
        '`/health` cho biết tiến trình còn sống và engine đang chạy. Hãy trỏ load balancer vào đó, và cho lúc khởi động một giới hạn riêng dài hơn, vì mô hình lớn cần vài phút để nạp.',
        '`/metrics` dành cho Prometheus. Hãy theo dõi `vllm:num_requests_waiting` (có hàng đợi không?), `vllm:kv_cache_usage_perc` (cache đã đầy chưa? bằng 1 là đầy), `vllm:num_preemptions_total` (có yêu cầu nào bị đẩy ra rồi tính lại không?) và histogram `vllm:time_to_first_token_seconds`.',
        'Log in ra mười giây một dòng, kể cùng bức tranh đó bằng lời, và lúc khởi động có ghi kích thước KV cache tính bằng token. Dòng đó cho bạn biết server này hứa được bao nhiêu.',
        'Không thứ nào ở trên nhìn vào nội dung câu trả lời. Muốn vậy bạn cần một bộ câu hỏi nhỏ đã biết đáp án, hỏi lại sau mỗi thay đổi.',
      ],
    },
    { type: 'heading', text: 'Một cổng để mở' },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Khoá của server chỉ là một ổ khoá mỏng',
      text: 'vLLM nghe trên mọi địa chỉ trừ khi `--host` nói khác đi. `--api-key` của nó bảo vệ các đường dẫn dưới `/v1`; những đường khác như `/metrics` và `/health` trả lời mà không cần khoá. Khoá đặt trên dòng lệnh thì tài khoản nào cũng thấy qua `ps aux`, nên hãy đưa nó vào biến môi trường, từ một tệp chỉ root đọc được. Và cổng mà Docker mở bằng `-p` vẫn truy cập được dù `ufw` cấm, vì Docker đặt các luật của riêng nó lên trước.',
    },
    {
      type: 'p',
      text: 'Hãy coi server mô hình là một dịch vụ nội bộ. Người dùng nói chuyện với một gateway biết họ là ai, giới hạn họ và nói TLS, và chỉ gateway mới được tới cổng 8000. Một server mô hình để mở sẽ bị các máy quét tìm ra rất nhanh, rồi người lạ dùng điện của bạn, làm đầy hàng đợi của bạn và đọc những gì metrics để lộ.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Giấy phép là một phần của lựa chọn',
      text: 'Trọng số tải về được chưa chắc đã được dùng tự do. Có mô hình theo Apache 2.0 hoặc MIT, có mô hình theo điều khoản riêng: cấm dùng thương mại, giới hạn quy mô công ty hoặc đòi ghi nguồn. Bản lượng tử hoá và adapter thừa hưởng điều khoản của mô hình mà chúng được làm ra từ đó. Hãy đọc tệp giấy phép trước khi bắt tay vào việc, và giữ một bản sao cạnh trọng số kèm tên phiên bản.',
    },
  ],
  check: [
    {
      question: 'Một mô hình mới khởi động không lỗi và trả lời nhanh. System prompt bị phớt lờ, và câu trả lời nào cũng dừng với `finish_reason: length`. Bạn nhìn vào đâu trước?',
      options: ['Chat template mà server đang dùng', 'Phần bộ nhớ GPU mà nó lấy', 'Checksum của các tệp trọng số', 'Số yêu cầu chạy song song'],
      answer: 0,
      explanation: 'Template đánh dấu vai trò và điểm kết thúc một lượt nói. Với các dấu của mô hình khác, system prompt thành văn bản thường và mô hình không bao giờ thấy chỗ mà nó phải dừng. Trọng số hỏng hay thiếu bộ nhớ có biểu hiện khác.',
    },
    {
      question: 'Ollama chạy một mô hình cần 144 KiB cache mỗi token. Bạn đặt ngữ cảnh 32.768 token và 4 yêu cầu song song. Cache cần bao nhiêu bộ nhớ?',
      options: ['4,5 GiB, vì các yêu cầu dùng chung một ngữ cảnh', 'Không tốn gì cho tới khi có người hỏi', '18 GiB, vì nó được giữ chỗ cho từng yêu cầu song song', '1,1 GiB, vì ngữ cảnh được chia cho bốn'],
      answer: 2,
      explanation: '4 × 32.768 = 131.072 token, mỗi token 144 KiB là 18 GiB, được giữ chỗ ngay khi nạp mô hình. Cộng với trọng số thì vượt quá một card 24 GB, và phần lớp còn lại sẽ sang CPU.',
    },
    {
      question: 'Bạn thêm một adapter rank 32, và vLLM không chịu khởi động vì rank. Thay đổi nào là đúng?',
      options: ['Huấn luyện lại adapter với rank 16', 'Đặt `--max-lora-rank 32`', 'Đặt `--max-loras 32`', 'Lượng tử hoá mô hình gốc để lấy chỗ'],
      answer: 1,
      explanation: 'Server chuẩn bị chỗ cho adapter tới một rank nhất định, mặc định là 16. `--max-loras` là số adapter khác nhau trong một batch, đó là chuyện khác.',
    },
    {
      question: 'Một server chạy trong Docker với `-p 8000:8000`, và `ufw` chỉ cho phép một địa chỉ vào cổng 8000. Ai tới được nó?',
      options: ['Chỉ địa chỉ được phép, vì ufw đứng trước', 'Không ai cả, vì Docker cần một luật riêng trong ufw', 'Chỉ các chương trình trên cùng máy', 'Mọi máy tới được host'],
      answer: 3,
      explanation: 'Docker chuyển hướng các cổng đã mở bằng luật của riêng nó, và gói tin không hề đi qua chuỗi mà ufw kiểm soát. Hãy mở cổng trên `127.0.0.1`, dùng mạng của host cùng ufw, hoặc lọc ở chuỗi mà Docker dành sẵn cho việc này.',
    },
    {
      question: 'Bảng theo dõi cho thấy `kv_cache_usage_perc` ở 0,99 và `num_preemptions_total` tăng dần. Người dùng nhận ra điều gì?',
      options: ['Thỉnh thoảng gặp lỗi 401', 'Câu trả lời đứng lại rồi chạy tiếp, vì cache của nó bị bỏ đi và phải tính lại', 'Câu trả lời sai ngôn ngữ', 'Không gì cả, vì cả hai con số đều nói về ổ đĩa'],
      answer: 1,
      explanation: 'Khi cache đầy, server lấy lại các khối của một yêu cầu và về sau tính lại chúng. Trong lúc đó câu trả lời đứng yên. Thêm chỗ cho cache hoặc bớt số yêu cầu cùng lúc sẽ chữa được.',
    },
  ],
};
