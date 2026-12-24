import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Vì sao cần truy xuất' },
    {
      type: 'p',
      text: 'Một mô hình ngôn ngữ biết hai thứ: những gì nó hấp thụ lúc huấn luyện, và những gì đang nằm trong context window của nó ngay lúc này. Tài liệu nội bộ của bạn, các thay đổi tuần trước hay bất cứ thứ gì riêng tư đều không thuộc cả hai. **Retrieval-augmented generation** (RAG) lấp khoảng trống ấy mà không cần huấn luyện lại gì: trước khi gọi mô hình, hệ thống tra những đoạn văn liên quan nhất đến câu hỏi rồi đặt chúng vào prompt. Tài liệu được chuẩn bị một lần từ trước — cắt thành chunk, embed, lưu vào vector index — còn mỗi câu hỏi sau đó chạy qua vòng lặp ngắn dưới đây.',
    },
    {
      type: 'sequence',
      title: 'Trả lời một câu hỏi',
      actors: ['Người dùng', 'Dịch vụ RAG', 'Mô hình embedding', 'Vector store', 'LLM'],
      messages: [
        { from: 0, to: 1, label: 'câu hỏi' },
        { from: 1, to: 2, label: 'embed(câu hỏi)' },
        { from: 2, to: 1, label: 'vector' },
        { from: 1, to: 3, label: 'search(vector, top_k)' },
        { from: 3, to: 1, label: 'chunk + điểm' },
        { from: 1, to: 4, label: 'chỉ dẫn + chunk + câu hỏi', note: 'prompt' },
        { from: 4, to: 1, label: 'câu trả lời kèm trích dẫn [n]' },
        { from: 1, to: 0, label: 'câu trả lời + nguồn' },
      ],
    },
    {
      type: 'terms',
      items: [
        {
          term: 'Chunk',
          definition: 'Một đoạn cắt ra từ tài liệu, đủ nhỏ để chỉ nói về một ý — thường là vài đoạn văn. Thứ được embed, truy xuất và đặt vào prompt là chunk chứ không phải cả tài liệu.',
        },
        {
          term: 'Embedding',
          definition: 'Một vector gồm vài trăm đến vài nghìn con số mà mô hình tính ra từ một đoạn văn bản. Các đoạn có nghĩa gần nhau nhận những vector chỉ về hướng gần nhau.',
        },
        {
          term: 'Cosine similarity',
          definition: 'Cosin của góc giữa hai vector: gần 1 khi chúng cùng hướng, quanh 0 khi hai đoạn văn không liên quan. Nó so sánh hướng và bỏ qua độ dài.',
        },
        {
          term: 'Top-k',
          definition: '`k` chunk giống câu hỏi nhất. Phép tìm kiếm luôn trả về `k` kết quả dù kém đến đâu, nên cần một mức điểm tối thiểu để loại những kết quả yếu.',
        },
        {
          term: 'Grounding',
          definition: 'Buộc mô hình trả lời dựa trên các đoạn văn được cung cấp thay vì dựa vào trí nhớ, và trích dẫn đoạn nào làm căn cứ cho từng nhận định.',
        },
      ],
    },
    {
      type: 'code',
      title: 'Cosine similarity qua một ví dụ nhỏ',
      code: `cos(q, d) = (q · d) / (|q| × |d|)

q  = [ 0.6, 0.8]                câu hỏi
d1 = [ 0.8, 0.6]   cos = 0.96   gần như cùng hướng: liên quan
d2 = [-0.8, 0.6]   cos = 0.00   vuông góc: không liên quan

Cả ba vector đều có độ dài 1, nên mẫu số bằng 1
và độ tương đồng chính là tích vô hướng:

q · d1 = 0.6 × 0.8 + 0.8 × 0.6 = 0.96`,
    },
    {
      type: 'table',
      head: ['Cách chia chunk', 'Được gì', 'Rủi ro gì'],
      rows: [
        ['Chunk nhỏ (vài câu)', 'Khớp chính xác và ít tốn chỗ trong prompt', 'Câu trả lời bị xẻ ra nhiều chunk sẽ mất ngữ cảnh xung quanh'],
        ['Chunk lớn (cả một mục)', 'Mỗi chunk tự nó đã đủ để hiểu', 'Một embedding làm nhoè nhiều chủ đề, và prompt đầy những đoạn lạc đề'],
        ['Các chunk kề nhau gối lên nhau', 'Một câu nằm ở ranh giới vẫn còn nguyên vẹn trong ít nhất một chunk', 'Phải lưu nhiều vector hơn và kết quả có những chunk gần như trùng nhau'],
      ],
    },
    {
      type: 'p',
      text: 'Truy xuất chỉ có ích khi prompt khiến mô hình dùng đến thứ đã tìm được. Một prompt có căn cứ gồm ba phần, theo thứ tự sau:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Chỉ dẫn**: chỉ trả lời dựa trên ngữ cảnh, trích dẫn những đoạn đã dùng, và nói rõ khi ngữ cảnh không chứa câu trả lời.',
        '**Ngữ cảnh**: các chunk truy xuất được, mỗi chunk được đánh số và ghi rõ nguồn.',
        '**Câu hỏi**: nguyên văn lời của người dùng, không chỉnh sửa.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Những điều RAG không sửa được',
      text: 'Bước truy xuất có thể bỏ sót đúng đoạn cần tìm, hoặc trả về một đoạn giống mà sai, chẳng hạn một đoạn nói về phiên bản khác của cùng API. Mô hình vẫn có thể đọc sai hoặc phớt lờ ngữ cảnh. Và bất cứ thứ gì viết trong tài liệu được truy xuất đều đến với mô hình dưới dạng văn bản, kể cả những chỉ dẫn do ai đó cài vào. Trích dẫn giúp câu trả lời kiểm chứng được; nó không làm cho câu trả lời đúng.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Hãy để nó nói "tôi không biết"',
      text: 'Đặt một mức điểm tương đồng tối thiểu và, khi không chunk nào vượt qua, đừng đính kèm ngữ cảnh mà hãy dặn mô hình nói rằng nó không biết. Hãy tinh chỉnh ngưỡng ấy trên chính những câu hỏi của bạn: điểm số chỉ so sánh được trong phạm vi một mô hình embedding. Đánh giá riêng bước truy xuất và bước sinh câu trả lời, để biết bước nào trong hai bước đã hỏng.',
    },
  ],
  check: [
    {
      question: 'Vì sao một hệ thống RAG truy xuất tài liệu trước khi gọi mô hình?',
      options: [
        'Để mô hình sinh văn bản nhanh hơn',
        'Để huấn luyện lại mô hình trên tài liệu của công ty',
        'Để đưa những đoạn văn liên quan và cập nhật vào prompt, vì mô hình chỉ biết dữ liệu huấn luyện và những gì nằm trong context của nó',
        'Để sửa lỗi chính tả trong câu hỏi',
      ],
      answer: 2,
      explanation: 'Mô hình không hề thay đổi. Bước truy xuất cung cấp, ngay tại thời điểm hỏi, phần tri thức riêng tư hoặc mới mà trọng số của mô hình không chứa, và mô hình đọc nó như mọi phần khác của prompt.',
    },
    {
      question: 'Hai vector embedding có độ dài 1 và cosine similarity gần bằng 1. Điều đó cho bạn biết gì?',
      options: [
        'Chúng chỉ về gần như cùng một hướng, nên hai đoạn văn nhiều khả năng gần nhau về nghĩa',
        'Hai đoạn văn chứa chính xác cùng những từ',
        'Hai đoạn văn có cùng số token',
        'Đoạn này là câu trả lời đúng cho đoạn kia',
      ],
      answer: 0,
      explanation: 'Cosine similarity đo góc giữa hai vector. Điểm cao nghĩa là hai đoạn liên quan về nghĩa; nó không nói gì về việc chung từ hay độ dài, và một đoạn liên quan chưa chắc đã là câu trả lời đúng.',
    },
    {
      question: 'Với một câu hỏi, chunk tốt nhất chỉ đạt 0.31 trong khi ngưỡng của bạn là 0.70. Pipeline nên làm gì?',
      options: [
        'Vẫn gửi chunk tốt nhất, vì có chút ngữ cảnh còn hơn không',
        'Không đính kèm ngữ cảnh và để trợ lý nói rằng nó không biết',
        'Hạ ngưỡng cho câu hỏi này đến khi có chunk vượt qua',
        'Để mô hình trả lời theo trí nhớ rồi thêm trích dẫn sau',
      ],
      answer: 1,
      explanation: 'Phép tìm kiếm luôn trả về các láng giềng gần nhất, kể cả khi không cái nào liên quan. Đưa những kết quả yếu cho mô hình là mời gọi một câu trả lời tự tin dựng trên văn bản không liên quan; một lời từ chối trung thực mới là kết cục an toàn.',
    },
  ],
};
