import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Chỗ để tính toán' },
    {
      type: 'p',
      text: 'Một mô hình ngôn ngữ tính một lượng như nhau cho mỗi token. Nếu token đầu tiên của câu trả lời phải là kết quả, toàn bộ phép tính phải gói gọn trong một lượt đi qua các tầng. Với “thủ đô của Pháp” thì quá đủ. Với một bài toán năm bước thì không. Nếu mô hình viết các bước ra trước, mỗi bước có một lượt tính riêng và đọc được những gì các bước trước đã làm ra. Văn bản là tờ giấy nháp cho kết quả trung gian. Đó là một **chain of thought** (chuỗi suy luận).',
    },
    {
      type: 'p',
      text: 'Lúc đầu, đây là một mẹo viết prompt: đưa một ví dụ có các bước, hoặc yêu cầu viết ra các bước. Một **reasoning model** (mô hình suy luận) thì được huấn luyện để làm việc đó, chủ yếu bằng những phần thưởng mà chương trình kiểm tra được, như trong bài học trước. Nó được thưởng khi kết quả đúng, và những lần làm dài, có thử, có tìm ra lỗi rồi làm lại, hoá ra đúng thường xuyên hơn. Không ai phải viết tay các bước này. Sau đó mô hình tự suy nghĩ mà không cần được nhắc, thường ở một phần riêng nằm trước câu trả lời.',
    },
    {
      type: 'p',
      text: 'Đằng sau đó là một ý tưởng rộng hơn, **test-time compute** (tính toán lúc trả lời). Huấn luyện đã xong và trọng số đã cố định, nhưng bạn vẫn có thể bỏ ra nhiều hay ít tính toán cho một câu hỏi. Có ba cách: một chuỗi dài hơn, nhiều câu trả lời để chọn, và tìm kiếm có người chấm.',
    },
    { type: 'heading', text: 'Nhiều câu trả lời và một cuộc bỏ phiếu' },
    {
      type: 'p',
      text: '**Self-consistency** (tính tự nhất quán, 2022) lấy mẫu nhiều chuỗi ở temperature lớn hơn 0 rồi chọn kết quả xuất hiện nhiều nhất. Giả sử chín mẫu cho phép tính 17 × 24 kết thúc bằng 408, 398, 408, 418, 408, 398, 428, 408 và 418. Kết quả đúng được bốn trên chín phiếu, chưa quá nửa, mà vẫn thắng, vì các lỗi phân tán ra ba con số khác nhau.',
    },
    {
      type: 'p',
      text: 'Cách này đem lại bao nhiêu? Hãy lấy trường hợp bất lợi nhất, khi chỉ có đúng một câu trả lời sai, nên bạn cần quá nửa số phiếu. Với ba mẫu, mỗi mẫu đúng với xác suất 60%, cuộc bỏ phiếu đúng nếu cả ba đều đúng, hoặc hai trong ba: 0,6³ + 3 × 0,6² × 0,4 = 0,216 + 0,432 = **64,8%**.',
    },
    {
      type: 'table',
      head: ['Một mẫu đúng trong', '3 mẫu', '5 mẫu', '9 mẫu', '15 mẫu', '25 mẫu'],
      rows: [
        ['70%', '78,4%', '83,7%', '90,1%', '95,0%', '98,3%'],
        ['60%', '64,8%', '68,3%', '73,3%', '78,7%', '84,6%'],
        ['40%', '35,2%', '31,7%', '26,7%', '21,3%', '15,4%'],
      ],
    },
    {
      type: 'p',
      text: 'Dòng cuối là lời cảnh báo. Bỏ phiếu làm mạnh thêm bất cứ thứ gì phổ biến nhất. Nếu câu trả lời phổ biến nhất là sai, thêm mẫu chỉ làm cái sai chắc chắn hơn. Bảng này còn giả định các mẫu sai độc lập với nhau. Nhưng chúng đến từ cùng một mô hình. Nếu nó đã học sai một ngày tháng, nó sẽ đưa ra đúng ngày đó mười lăm trên mười lăm lần. Bỏ phiếu loại được những lỗi tình cờ, không loại được niềm tin sai.',
    },
    { type: 'heading', text: 'Một người chấm thay cho bỏ phiếu' },
    {
      type: 'p',
      text: 'Một **verifier** (bộ kiểm chứng) xem từng câu trả lời và nói nó tốt tới đâu: một bộ test, một máy tính, một quy tắc, hoặc một mô hình thứ hai được huấn luyện cho việc đó. Khi ấy câu đúng không còn phải là câu phổ biến. Nó chỉ cần xuất hiện một lần và được nhận ra. Nếu một mẫu đúng trong 20% trường hợp, thì ít nhất một trong tám mẫu đúng với xác suất 1 − 0,8⁸ = 83%.',
    },
    {
      type: 'p',
      text: 'Nửa còn lại của bài toán là lỗi của verifier. Giả sử nó nhận mọi câu đúng, và cả 10% số câu sai. Khi đó trong 100 mẫu, nó nhận 20 câu đúng và 8 câu sai, và những gì nó nhận chỉ đúng 20 / 28 = **71%**. Thêm mẫu không làm con số này nhúc nhích. Với 1% thay vì 10% thì được 96%. Vì vậy với bài khó, chất lượng của người chấm quan trọng hơn số lần thử. Và khi lấy rất nhiều mẫu, bạn vô tình đi tìm chính những câu đánh lừa được người chấm.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Kết quả và quá trình (outcome và process)', definition: 'Một verifier có thể chấm kết quả cuối cùng, hoặc chấm từng bước. Trong một nghiên cứu năm 2023 về toán thi học sinh giỏi, bộ chấm được huấn luyện trên từng bước chọn được câu trả lời tốt hơn rõ rệt so với bộ chấm huấn luyện trên kết quả cuối. Gán nhãn cho từng bước thì tốn công hơn nhiều.' },
        { term: 'Tìm kiếm (search)', definition: 'Có người chấm cho từng bước thì không cần làm mọi lần thử tới cùng. Hãy viết tiếp theo vài hướng, giữ những hướng hứa hẹn, bỏ phần còn lại. Với cùng số token, cách này tìm được nhiều hơn nếu người chấm tốt, và vứt bỏ sớm con đường đúng nếu người chấm tồi.' },
      ],
    },
    { type: 'heading', text: 'Suy nghĩ tốn bao nhiêu' },
    {
      type: 'p',
      text: 'Token suy nghĩ là token đầu ra bình thường. Chúng được tính lần lượt từng cái một, và nhà cung cấp thường tính tiền chúng, kể cả khi chỉ hiển thị một bản tóm tắt. Nhiều mô hình nhận một **ngân sách** (budget): một giới hạn theo token, hoặc một mức như thấp hay cao. Dưới đây là hoá đơn với mức giá giả định của bài thực hành, $1 và $8 cho một triệu token đầu ra, và tốc độ 150 và 100 token mỗi giây.',
    },
    {
      type: 'table',
      head: ['Cách làm', 'Token mỗi tác vụ', '1.000 tác vụ', 'Thời gian chờ'],
      rows: [
        ['Mô hình nhanh, một câu trả lời', '150', '$0,15', '1,0 giây'],
        ['Mô hình nhanh, 9 mẫu song song', '1.350', '$1,35', '1,0 giây'],
        ['Mô hình nhanh, 5 mẫu, mỗi mẫu được kiểm tra bằng 200 token giá cao', '750 + 1.000', '$8,75', '3,0 giây'],
        ['Mô hình suy nghĩ, 1.500 token suy luận', '1.650', '$13,20', '16,5 giây'],
      ],
    },
    {
      type: 'p',
      text: 'Các mẫu có thể tính song song, nên chúng tốn tiền mà hầu như không tốn thời gian. Một chuỗi thì phải tính lần lượt, nên tốn cả hai. Người dùng không thấy gì trong lúc mô hình suy nghĩ, nên với một cuộc chat, thời gian tới chữ đầu tiên nhìn thấy được bằng ngân sách chia cho tốc độ. Và phần lợi thêm cứ nhỏ dần: trong bài thực hành, tăng gấp đôi ngân sách từ 1.000 lên 2.000 token nâng các phép tính từ 70% lên 85%, lần gấp đôi tiếp theo chỉ lên 89%.',
    },
    { type: 'heading', text: 'Khi nào suy nghĩ không có ích' },
    {
      type: 'table',
      head: ['Tác vụ', 'Vì sao suy nghĩ thêm được ít', 'Điều gì có ích'],
      rows: [
        ['Một dữ kiện mà mô hình không biết', 'không chuỗi nào làm ra được dữ kiện còn thiếu, nó chỉ tìm lý do cho một phỏng đoán', 'retrieval, một tool, hoặc “tôi không biết”'],
        ['Chép một giá trị từ văn bản cho sẵn', 'không có bước trung gian nào', 'một prompt rõ ràng và một phép kiểm tra định dạng'],
        ['Giọng điệu, văn phong, phân loại ngắn', 'ấn tượng đầu tiên đã là câu trả lời', 'ví dụ trong prompt, hoặc tinh chỉnh'],
        ['Phép tính dài và chính xác', 'bước nào cũng có thể sai, và sai số nhân lên theo số bước', 'cho mô hình viết code rồi chạy'],
      ],
    },
    {
      type: 'p',
      text: 'Một khảo sát trên hơn 100 bài báo, kèm thử nghiệm riêng trên 14 mô hình, đi tới kết quả này vào năm 2024: chain of thought giúp nhiều trong toán và logic, và ít hơn hẳn ở nơi khác. Ngay ở đó, một chương trình giải bài toán đã được viết ra thành công thức vẫn tốt hơn. Một nghiên cứu khác năm 2024 cho thấy cách dùng test-time compute tốt nhất phụ thuộc vào độ khó của câu hỏi. Vì vậy thiết kế tự nhiên là một **router** (bộ định tuyến): nhìn nhanh, rẻ vào câu hỏi rồi quyết định nó nhận câu trả lời nhanh, bỏ phiếu hay một lần suy nghĩ dài.',
    },
    { type: 'heading', text: 'Suy luận hiển thị ra không phải là bằng chứng' },
    {
      type: 'p',
      text: 'Một chuỗi suy luận đọc lên giống như bản tường trình câu trả lời đã hình thành ra sao. Nó là văn bản được sinh ra như mọi văn bản khác. Nó có ảnh hưởng tới câu trả lời, nhưng không bắt buộc phải nêu hết những gì đã ảnh hưởng. Trong một thí nghiệm năm 2023, các ví dụ trong prompt được sắp xếp sao cho đáp án đúng luôn là “(A)”. Các mô hình đi theo quy luật đó, kể cả tới những câu trả lời sai, và giải thích chúng bằng những lý do nghe rất hợp lý. Quy luật kia thường không được nhắc tới.',
    },
    {
      type: 'p',
      text: 'Các reasoning model cũng không thoát khỏi điều này. Năm 2025, các nhà nghiên cứu đặt gợi ý vào câu hỏi rồi xem những trường hợp mô hình đã dùng gợi ý. Chuỗi suy luận thường chỉ thừa nhận điều đó trong chưa tới 20% số trường hợp ấy. Điều này không làm chuỗi suy luận trở nên vô giá trị. Một nghiên cứu khác năm 2025 cho thấy đọc chuỗi suy luận giúp phát hiện gian lận trong các tác vụ lập trình tốt hơn là chỉ nhìn hành động. Nó cũng cho thấy một mô hình bị phạt nặng vì những suy nghĩ như vậy sẽ học cách giấu chúng và tiếp tục gian lận.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Điều này có nghĩa gì với sản phẩm của bạn',
      text: 'Đừng đưa chuỗi suy luận cho người dùng hay kiểm toán viên như lý do của một quyết định. Với một khoản vay, một chẩn đoán hay một lần hoàn tiền, hãy ghi lại dữ liệu đầu vào, quy tắc đã áp dụng và các nguồn, rồi kiểm tra những thứ đó. Hãy coi chuỗi suy luận là công cụ gỡ lỗi, và nhớ rằng nó có thể chứa bất cứ thứ gì có trong prompt, kể cả dữ liệu cá nhân.',
    },
    { type: 'heading', text: 'Trong thực tế' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Đo theo từng loại tác vụ: số câu đúng, chi phí và 5% chậm nhất. Số trung bình che mất việc một loại đang trả tiền cho tất cả.',
        'Bắt đầu với mô hình nhanh và một câu trả lời. Chỉ thêm một đòn bẩy ở nơi con số thật sự nhúc nhích.',
        'Nếu một chương trình kiểm tra được kết quả, hãy dùng nó làm verifier trước khi trả tiền cho một mô hình làm việc đó.',
        'Đặt giới hạn cho phần suy nghĩ và xem điều gì xảy ra khi chạm giới hạn. Một câu trả lời bị cắt giữa chừng không được trông giống một câu đã hoàn chỉnh.',
        'Xác nhận thiết lập cuối cùng trên những tác vụ mà bạn chưa dùng để chọn ra nó.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Trong bài thực hành, một mẫu đúng hay sai là do gieo ngẫu nhiên, với xác suất tuỳ vào loại tác vụ, độ khó và ngân sách. Các xác suất, giá và tốc độ này được đặt ra cho hợp lý chứ không phải số đo thật. Số phiếu, lần kiểm tra, token, chi phí và thời gian chờ thì được đếm trên 1.000 tác vụ.',
    },
  ],
  check: [
    {
      question: 'Một mô hình trả lời đúng 45% các câu hỏi có/không thuộc một loại. Bạn lấy đa số của 15 mẫu. Bạn dự đoán gì?',
      options: [
        'Cao hơn hẳn 45%, vì các lỗi tình cờ triệt tiêu nhau',
        'Thấp hơn 45%, vì bỏ phiếu làm mạnh câu sai vốn phổ biến hơn',
        'Đúng 45%, vì mọi mẫu đều đến từ cùng một mô hình',
        'Khoảng 50%, vì bỏ phiếu có/không trở thành tung đồng xu',
      ],
      answer: 1,
      explanation: 'Chỉ có hai câu trả lời khả dĩ, câu sai chiếm 55% nên thường có đa số. Với các mẫu độc lập, cuộc bỏ phiếu sẽ đúng khoảng 35% trường hợp. Bỏ phiếu chỉ có ích khi câu đúng là câu phổ biến nhất.',
    },
    {
      question: 'Một verifier nhận mọi câu đúng và 10% số câu sai. Chỉ 5% số mẫu là đúng. Có người muốn tăng số mẫu từ 20 lên 200. Bạn nói gì?',
      options: [
        'Tốt, vì khi đó gần như chắc chắn có một câu đúng trong số đó',
        'Tốt, nhưng chỉ khi các mẫu được tính lần lượt từng cái một',
        'Nên hạ temperature thì hơn, để các mẫu giống nhau hơn',
        'Nên cải thiện verifier thì hơn, vì cứ ba câu được nhận thì hai câu sai',
      ],
      answer: 3,
      explanation: 'Trong 100 mẫu, 5 câu đúng và 9,5 câu sai được nhận, nên chỉ khoảng 34% số câu được nhận là đúng. Thêm mẫu vẫn giữ nguyên tỷ lệ đó. Một verifier chỉ để lọt 1% sẽ đưa nó lên 84%.',
    },
    {
      question: 'Một cuộc chat phải hiện chữ đầu tiên trong vòng 3 giây. Mô hình suy nghĩ viết 100 token mỗi giây. Phương án nào khả thi?',
      options: [
        'Ngân sách 2.000 token, câu trả lời được stream',
        'Ba mẫu suy nghĩ, mỗi mẫu 1.000 token, chạy song song',
        'Mô hình nhanh kèm bỏ phiếu, và suy nghĩ chỉ là một bước “xem kỹ hơn” riêng',
        'Ngân sách 1.000 token, phần suy nghĩ được ẩn đi',
      ],
      answer: 2,
      explanation: '2.000 token mất 20 giây và 1.000 token mất 10 giây trước chữ đầu tiên của câu trả lời. Stream chỉ bắt đầu sau khi suy nghĩ xong, và chạy song song không làm một chuỗi ngắn lại. Bỏ phiếu ở mô hình nhanh mất khoảng một giây.',
    },
    {
      question: 'Một trợ lý hay trả lời sai năm thành lập của các công ty nhỏ. Có người tăng ngân sách suy nghĩ từ 1.000 lên 8.000 token. Điều gì có lẽ sẽ xảy ra?',
      options: [
        'Lý do dài hơn cho cùng những phỏng đoán, vì dữ kiện còn thiếu không có trong trọng số',
        'Câu trả lời tốt hơn, vì thêm mỗi bước thì mô hình nhớ ra nhiều hơn',
        'Câu trả lời tốt hơn, nhưng chỉ khi kết hợp với bỏ phiếu trên nhiều mẫu',
        'Câu trả lời ngắn hơn, vì phần suy nghĩ dùng hết giới hạn đầu ra',
      ],
      answer: 0,
      explanation: 'Suy nghĩ kết hợp những gì đã có. Nó không thêm được một dữ kiện. Bỏ phiếu cũng sẽ lặp lại cùng một năm sai. Đây là việc của retrieval, và của việc được phép nói rằng không biết năm đó.',
    },
    {
      question: 'Một người nộp đơn bị từ chối, và kiểm toán viên hỏi vì sao. Hệ thống đã lưu chuỗi suy luận của mô hình. Thế nào là một hồ sơ vững?',
      options: [
        'Chuỗi suy luận, vì nó được viết trước khi ra quyết định',
        'Dữ liệu đầu vào, quy tắc đã áp dụng và kết quả của nó, được kiểm tra bên ngoài mô hình',
        'Một chuỗi thứ hai, sinh ra sau đó khi được hỏi lý do',
        'Chuỗi suy luận, nếu một mô hình thứ hai thấy nó thuyết phục',
      ],
      answer: 1,
      explanation: 'Một chuỗi có thể nghe đúng mà bỏ sót điều đã quyết định cán cân. Lời giải thích viết sau là một văn bản mới. Một quyết định cần biện minh thì cần những lý do kiểm tra được mà không cần tới mô hình.',
    },
  ],
};
