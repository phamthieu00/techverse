import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Từng token một' },
    {
      type: 'p',
      text: 'Một mô hình ngôn ngữ lớn chỉ làm đúng một việc: với một chuỗi **token** cho trước, nó tính xác suất cho mọi token có thể đứng tiếp theo. Mọi thứ khác — trả lời câu hỏi, viết code, làm theo chỉ dẫn — đều là bước đó chạy lặp đi lặp lại. Mô hình dự đoán một phân phối xác suất, một **bộ lấy mẫu** (sampler) chọn ra một token từ đó, token này được nối vào đầu vào, rồi mô hình chạy lại. Mỗi token sinh ra tốn trọn một lượt tính toán qua toàn bộ mạng nơ-ron.',
    },
    {
      type: 'stack',
      title: 'Từ văn bản tới token kế tiếp',
      layers: [
        { label: 'Văn bản', detail: 'prompt và mọi thứ đã sinh ra tới lúc này', tone: 'muted' },
        { label: 'Tokenizer', detail: 'cắt văn bản thành các mảnh thuộc một bộ từ vựng cố định rồi ánh xạ chúng sang id', tone: 'accent' },
        { label: 'Transformer', detail: 'các lớp attention cho phép mỗi token tận dụng mọi token đứng trước nó trong ngữ cảnh', tone: 'primary' },
        { label: 'Logit', detail: 'một điểm thô cho mỗi token trong bộ từ vựng, thường từ 100.000 token trở lên', tone: 'primary' },
        { label: 'Softmax với temperature', detail: 'biến điểm số thành xác suất có tổng bằng 1', tone: 'accent' },
        { label: 'Bộ lấy mẫu', detail: 'greedy, hoặc rút ngẫu nhiên trong phạm vi giới hạn bởi top-k hay top-p', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Token', definition: 'Đơn vị mà mô hình đọc và viết: một từ, một phần của từ, một từ kèm dấu cách phía trước, hoặc một dấu câu. Với tiếng Anh, có thể ước lượng khoảng 4 ký tự hay ¾ từ cho mỗi token; tiếng Việt và code thường cần nhiều token hơn trên mỗi ký tự. Chỉ tokenizer của chính mô hình mới cho con số chính xác.' },
        { term: 'Context window', definition: 'Số token tối đa mà mô hình có thể xét cùng lúc, tính cả prompt lẫn câu trả lời nó sinh ra. Thứ gì nằm ngoài đó coi như không tồn tại đối với mô hình.' },
        { term: 'Logit', definition: 'Điểm thô mà mạng nơ-ron gán cho một token ứng viên. Chỉ hiệu giữa các logit là có ý nghĩa: cộng cùng một hằng số vào tất cả không làm thay đổi gì.' },
        { term: 'Softmax', definition: '`p_i = exp(z_i / T) / Σ_j exp(z_j / T)`. Hàm này làm mọi xác suất đều dương, giữ nguyên thứ tự của các logit và khiến tổng của chúng bằng 1.' },
        { term: 'Temperature', definition: 'Chữ `T` trong softmax. Nhỏ hơn 1 thì phân phối nhọn hơn, dồn về token đứng đầu; lớn hơn 1 thì phân phối phẳng ra. `T = 0` được hiểu là giải mã greedy: luôn lấy token có xác suất cao nhất.' },
        { term: 'Top-p (nucleus)', definition: 'Chỉ giữ những token có xác suất cao nhất mà tổng xác suất đạt ít nhất `p`, chuẩn hoá lại rồi mới lấy mẫu. Phân phối nhọn chỉ còn một hai token, phân phối phẳng giữ lại nhiều token.' },
      ],
    },
    {
      type: 'code',
      title: 'Tự tính softmax và temperature',
      code: `logit z = [2.0, 1.0, 0.1]

T = 1.0   exp(z)     = [7.389, 2.718, 1.105]   tổng 11.212
          p          = [0.659, 0.242, 0.099]

T = 0.5   exp(z/0.5) = [54.60, 7.389, 1.221]   tổng 63.21
          p          = [0.864, 0.117, 0.019]   nhọn hơn

T = 2.0   exp(z/2)   = [2.718, 1.649, 1.051]   tổng 5.418
          p          = [0.502, 0.304, 0.194]   phẳng hơn

top_p = 0.8 trên p = [0.516, 0.190, 0.115, 0.094, 0.085]
  cộng dồn         = [0.516, 0.706, 0.821, …]  → giữ 3 token đầu
  chuẩn hoá lại    = [0.628, 0.231, 0.140]`,
    },
    {
      type: 'table',
      head: ['Thiết lập', 'Tác dụng', 'Dùng khi nào'],
      rows: [
        ['T = 0 (greedy)', 'Luôn lấy đúng một token có xác suất cao nhất; kết quả lặp lại được', 'Trích xuất, phân loại, kiểm thử'],
        ['T = 0,2 đến 0,7', 'Chủ yếu là các token có khả năng cao, thay đổi chút ít', 'Trả lời dữ kiện, viết code, tóm tắt'],
        ['T ≈ 1', 'Giữ nguyên xác suất của chính mô hình', 'Chat thông thường, viết nháp'],
        ['T > 1,2', 'Token ít khả năng được tăng trọng số; văn bản lạc đề và xuống cấp', 'Hiếm khi hữu ích nếu dùng riêng'],
        ['top_p ≈ 0,9', 'Cắt bỏ phần đuôi dài các token ít khả năng trước khi lấy mẫu', 'Đa dạng mà không vô nghĩa'],
      ],
    },
    {
      type: 'p',
      text: 'Context window là tài nguyên dùng chung: prompt và câu trả lời cùng trích từ một ngân sách. Với context window 1.536 token và `max_output_tokens = 256`, prompt được dùng 1.280 token. Khi cuộc hội thoại dài vượt mức đó, chính ứng dụng — chứ không phải mô hình — quyết định bỏ bớt thứ gì, và mô hình hoàn toàn không biết gì về những thứ không được gửi tới nó.',
    },
    {
      type: 'list',
      items: [
        'Đếm token bằng tokenizer của đúng mô hình bạn gọi; quy tắc 4 ký tự chỉ dùng để ước lượng.',
        'Dành chỗ cho câu trả lời trước khi lấp đầy prompt, và kiểm tra ngân sách ở mọi yêu cầu chứ không chỉ yêu cầu đầu tiên.',
        'Khi buộc phải cắt, hãy quyết định rõ thứ gì là thiết yếu (chỉ dẫn, câu hỏi mới nhất) và thứ gì có thể bỏ (các lượt cũ, nội dung dán vào cồng kềnh).',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Nghe hợp lý không có nghĩa là đúng',
      text: 'Mô hình xếp hạng các cách viết tiếp theo mức độ có khả năng xảy ra dựa trên dữ liệu huấn luyện, chứ không theo việc chúng đúng hay sai. Với “The capital of Australia is”, một đáp án sai nhưng phổ biến như “Sydney” vẫn có xác suất đáng kể, và việc lấy mẫu đôi khi sẽ chọn nó. Những dữ kiện thay đổi sau thời điểm thu thập dữ liệu huấn luyện, hoặc chưa từng xuất hiện trong đó, đơn giản là không có: mô hình lấp chỗ trống bằng thứ nghe có vẻ đúng. Đó chính là hiện tượng người ta gọi là **hallucination**.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Chọn thiết lập lấy mẫu',
      text: 'Dùng temperature thấp (hoặc 0) khi chỉ có một đáp án đúng, và temperature vừa phải kèm top-p khoảng 0,9 khi bạn muốn sự đa dạng. Mỗi lần chỉ thay đổi một thiết lập và đánh giá qua nhiều lần chạy: một mẫu duy nhất cho bạn biết rất ít về cả một phân phối.',
    },
  ],
  check: [
    {
      question: 'Ở mỗi bước sinh văn bản, mô hình ngôn ngữ tính ra điều gì?',
      options: [
        'Toàn bộ câu trả lời một lượt, rồi mới tách thành token',
        'Xác suất để mỗi token trong bộ từ vựng là token kế tiếp',
        'Kết quả tra cứu câu giống nhất trong dữ liệu nó từng được huấn luyện',
        'Số token còn trống trong context window',
      ],
      answer: 1,
      explanation: 'Mạng nơ-ron đưa ra một logit cho mỗi token trong bộ từ vựng; softmax biến chúng thành một phân phối xác suất, và bộ lấy mẫu chọn ra một token. Lặp lại bước này sẽ tạo ra văn bản.',
    },
    {
      question: 'Các logit là [2.0, 1.0, 0.1]. Xác suất của token đầu tiên thay đổi thế nào khi temperature giảm từ 1,0 xuống 0,5?',
      options: [
        'Tăng, từ khoảng 0,66 lên khoảng 0,86',
        'Giảm, từ khoảng 0,66 xuống khoảng 0,50',
        'Giữ nguyên; temperature chỉ ảnh hưởng tới các token khác',
        'Trở thành đúng bằng 1',
      ],
      answer: 0,
      explanation: 'Chia các logit cho 0,5 làm khoảng cách giữa chúng tăng gấp đôi, nên sau softmax token đứng đầu chiếm phần xác suất lớn hơn: 0,659 thành 0,864. Chỉ T = 0 mới khiến nó đúng bằng 1.',
    },
    {
      question: 'Với top_p = 0,9, riêng token có khả năng cao nhất đã có xác suất 0,95. Bộ lấy mẫu có thể chọn những gì?',
      options: [
        'Bất kỳ token nào có xác suất trên 0,9',
        'Các token đứng đầu cho tới khi phủ được 90% bộ từ vựng',
        'Chỉ đúng token đó, vì riêng nó đã đạt 0,9',
        'Bất kỳ token nào, vì top-p chỉ có tác dụng khi temperature lớn hơn 1',
      ],
      answer: 2,
      explanation: 'Nucleus là tập nhỏ nhất gồm các token đứng đầu có tổng xác suất đạt ít nhất p. Ở đây tập đó chỉ có một phần tử, nên bước này thực chất trở thành greedy, trong khi một phân phối phẳng hơn sẽ giữ lại nhiều token.',
    },
    {
      question: 'Một mô hình có context window 1.536 token và yêu cầu dành 256 token cho đầu ra. Lịch sử hội thoại dài 1.400 token. Điều gì xảy ra?',
      options: [
        'Mô hình đọc 1.536 token đầu tiên và bỏ qua phần dành cho đầu ra',
        'Phải bỏ ra ngoài ít nhất 120 token lịch sử, và ứng dụng là bên quyết định bỏ phần nào',
        'Mô hình tự động nén lịch sử lại và nhớ được toàn bộ',
        'Không có gì; token đầu ra không tính vào context window',
      ],
      answer: 1,
      explanation: 'Đầu vào và đầu ra dùng chung context window, nên prompt chỉ được dùng 1.536 − 256 = 1.280 token. Phần còn lại, 120 token hoặc hơn, phải bị cắt bởi bên dựng prompt, và thứ gì bị cắt thì mô hình không thể nhìn thấy.',
    },
  ],
};
