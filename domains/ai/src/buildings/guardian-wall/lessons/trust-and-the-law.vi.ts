import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    {
      type: 'callout',
      tone: 'warn',
      title: 'Kiến thức tính tới tháng 12 năm 2026',
      text: 'Các mốc thời gian và quy định trong bài được kiểm tra vào tháng 12 năm 2026. Luật về AI thay đổi nhanh, và nhiều mốc ở đây đã bị dời trong năm 2026. Đây là bức tranh tổng quan cho người xây hệ thống, **không phải tư vấn pháp lý**. Trước khi dựa vào một quy định, hãy đọc văn bản hiện hành hoặc hỏi người hành nghề luật tại nước đó.',
    },
    { type: 'heading', text: 'Dữ liệu cá nhân trong prompt' },
    {
      type: 'p',
      text: 'Prompt là một bản sao. Khi ai đó dán thư của khách vào trợ lý, bức thư từ đó tồn tại trong yêu cầu, trong log của ứng dụng, trong trace của tool, có thể trong một bộ eval, và ở nhà cung cấp mô hình. Luật bảo vệ dữ liệu hỏi những câu giống nhau về từng nơi này: để làm gì, dựa trên căn cứ nào, giữ bao lâu, ai xem được, và xoá bằng cách nào.',
    },
    {
      type: 'table',
      head: ['Nơi', 'Cần làm rõ điều gì', 'Biện pháp thường dùng'],
      rows: [
        ['Prompt', 'công việc này có thật sự cần chi tiết đó không?', 'thay tên và số bằng ký hiệu giữ chỗ trước khi gọi'],
        ['Nhà cung cấp', 'văn bản có được lưu không, bao lâu, ở nước nào, có dùng để huấn luyện không?', 'hợp đồng xử lý dữ liệu; thời hạn lưu và việc dùng để huấn luyện được ghi rõ'],
        ['Log và trace', 'ai đọc chúng, và khi nào thì xoá?', 'phân quyền theo vai trò, ngày hết hạn, che dữ liệu ngay lúc ghi'],
        ['Index để tra cứu', 'ai hỏi cũng được thấy mọi tài liệu sao?', 'lọc theo quyền của người hỏi'],
        ['Dữ liệu huấn luyện', 'mục đích này có được bao trùm không, và nếu có người phản đối thì sao?', 'không đưa dữ liệu cá nhân vào, hoặc loại ra trước khi huấn luyện'],
      ],
    },
    {
      type: 'p',
      text: 'Dòng cuối là khó nhất. Một dòng trong cơ sở dữ liệu thì xoá được. Một mô hình đã học từ dòng đó thì không đơn giản quên đi được. Xoá ảnh hưởng của từng ví dụ khỏi trọng số đã huấn luyện vẫn là đề tài nghiên cứu, và cách đáng tin là huấn luyện lại mà không có chúng. Vì vậy hãy để dữ liệu cá nhân ở nơi mà việc xoá là một câu lệnh: trong cơ sở dữ liệu hoặc index, đừng để trong trọng số.',
    },
    {
      type: 'code',
      title: 'Ít dữ liệu hơn, kết quả như nhau (ví dụ hư cấu)',
      code: `việc      tìm lý do khiếu nại và gợi ý câu trả lời

trước     Lan Haddad, sinh ngày 4/5/1961, đơn TB-2291,
          viết: sau ca mổ đầu gối tôi cần thang máy, và ...

gửi đi    [KHÁCH], đơn [B1],
          viết: vì [LÝ DO SỨC KHOẺ] tôi cần thang máy, và ...

sau       code của bạn đặt [KHÁCH] và [B1] trở lại câu trả lời.
          Bảng ký hiệu không bao giờ rời hệ thống của bạn.`,
    },
    { type: 'heading', text: 'Ai chịu trách nhiệm về câu trả lời sai' },
    {
      type: 'p',
      text: 'Mô hình có thể khẳng định điều sai bằng giọng chắc chắn. Với người đã tin vào nó, đó không phải lỗi của mô hình mà là lỗi của bạn. Trong vụ Moffatt v. Air Canada (tháng 2 năm 2024), một chatbot nói với khách rằng có thể xin giá vé ưu đãi sau khi đã bay. Trang mà nó dẫn tới lại nói ngược lại. Hãng bay lập luận rằng chatbot tự chịu trách nhiệm về lời của nó. Toà tài phán ở British Columbia không đồng ý và buộc hãng bồi thường 650,88 đô la Canada: công ty chịu trách nhiệm về mọi thông tin trên website của mình, dù nó đến từ một trang cố định hay từ một con bot. Mỗi nước phán quyết mỗi khác, nhưng đừng trông vào câu “tại AI” để bào chữa.',
    },
    { type: 'heading', text: 'Công bằng, theo thước đo nào' },
    {
      type: 'p',
      text: 'Một mô hình không bao giờ thấy ai thuộc nhóm nào vẫn có thể đối xử khác nhau giữa các nhóm, vì dữ liệu khác mang sẵn thông tin đó: mã bưu chính, trường học, một quãng trống trong CV. Muốn biết thì phải đo, và có nhiều thước đo mâu thuẫn nhau. Đây là một ví dụ tính được bằng tay. Một bên cho vay chấm điểm 100 người thuộc nhóm A, trong đó 60 người sẽ trả đủ, và 100 người thuộc nhóm B, trong đó 30 người sẽ trả đủ.',
    },
    {
      type: 'table',
      head: ['Quyết định', 'Được duyệt: người trả đủ + người khác', 'Tỷ lệ được duyệt', 'Người trả đủ được duyệt', 'Người không trả đủ được duyệt', 'Người được duyệt sẽ trả đủ'],
      rows: [
        ['Nhóm A', '48 + 8 = 56', '56%', '48 trên 60 = 80%', '8 trên 40 = 20%', '48 trên 56 = 86%'],
        ['Nhóm B, equal opportunity', '24 + 14 = 38', '38%', '24 trên 30 = 80%', '14 trên 70 = 20%', '24 trên 38 = 63%'],
        ['Nhóm B, demographic parity', '30 + 26 = 56', '56%', '30 trên 30 = 100%', '26 trên 70 = 37%', '30 trên 56 = 54%'],
      ],
    },
    {
      type: 'list',
      items: [
        '**Equal opportunity** (cơ hội bình đẳng) đòi những người sẽ trả đủ có cơ hội như nhau ở cả hai nhóm (80% và 80%). Nhưng khi đó 56% nhóm A được vay, còn nhóm B chỉ 38%.',
        '**Demographic parity** (tỷ lệ chấp thuận ngang nhau) đòi tỷ lệ được duyệt như nhau (56% và 56%). Nhưng khi đó 37% người không trả đủ ở nhóm B nhận một khoản vay họ không trả nổi, so với 20% ở nhóm A, và vỡ nợ cũng làm chính họ thiệt hại.',
        '**Precision bằng nhau** (predictive parity) đòi một lời đồng ý có cùng ý nghĩa ở mọi nơi. Ở đây là 86% so với 63%, dù cơ hội đã như nhau.',
      ],
    },
    {
      type: 'p',
      text: 'Đây không phải là do mô hình được làm tồi. Nếu hai nhóm có tỷ lệ trả đủ khác nhau và dự đoán không hoàn hảo, các yêu cầu này không thể cùng lúc được đáp ứng hết. Kleinberg, Mullainathan và Raghavan, cùng với Chouldechova trong một công trình độc lập, đã chứng minh những kết quả loại này vào năm 2016. Lựa chọn giữa chúng không phải là lựa chọn kỹ thuật. Phải có người chọn, nêu lý do và chịu trách nhiệm, và lý do phụ thuộc vào tác hại của một lời đồng ý sai và một lời từ chối sai. Trong lab “Thế nào là công bằng”, bạn có thể thử đáp ứng tất cả.',
    },
    { type: 'heading', text: 'Minh bạch, giám sát, giấy tờ' },
    {
      type: 'terms',
      items: [
        { term: 'Minh bạch', definition: 'Người ta biết mình đang nói chuyện với máy, biết một văn bản hay tấm ảnh là do máy tạo ra, và biết một quyết định tự động dựa trên điều gì. Hãy nói ngay ở lần tiếp xúc đầu tiên, đừng để trong dòng chữ nhỏ.' },
        { term: 'Giám sát của con người', definition: 'Có người hiểu được đầu ra, có thể bỏ qua nó, đảo ngược nó và dừng hệ thống. Việc này cần thời gian, kiến thức và thẩm quyền. Người xác nhận 300 đề xuất mỗi ngày là một chữ ký, không phải sự giám sát. Khuynh hướng tin máy quá mức được gọi là automation bias.' },
        { term: 'Tài liệu', definition: 'Hệ thống dùng để làm gì và không dùng để làm gì, dùng dữ liệu nào và phiên bản mô hình nào, đã kiểm thử ra sao với kết quả gì, giới hạn đã biết, ai chịu trách nhiệm. Model card và data sheet là những mẫu quen thuộc cho việc này.' },
        { term: 'Quyền khiếu nại', definition: 'Người bị ảnh hưởng bởi một quyết định có thể yêu cầu con người xem lại. Ở EU, Điều 22 của GDPR hạn chế những quyết định chỉ do máy đưa ra và có hệ quả pháp lý hoặc hệ quả nghiêm trọng tương tự.' },
      ],
    },
    { type: 'heading', text: 'Đạo luật AI của EU' },
    {
      type: 'p',
      text: 'Đạo luật AI của EU (EU AI Act) có hiệu lực từ ngày 1 tháng 8 năm 2024. Nó cũng áp dụng cho công ty ngoài EU nếu hệ thống của họ được cung cấp ở đó hoặc đầu ra của nó được dùng ở đó. Nó phân loại theo cách sử dụng, không theo công nghệ: cùng một mô hình có thể nằm ở nhiều mức.',
    },
    {
      type: 'stack',
      title: 'Bốn mức rủi ro',
      layers: [
        { label: 'Bị cấm', detail: 'ví dụ chấm điểm xã hội, thao túng gây hại nghiêm trọng, và từ tháng 12 năm 2026 là hệ thống tạo ảnh tình dục của người khác khi họ không đồng ý', tone: 'warn' },
        { label: 'Rủi ro cao', detail: 'ví dụ chọn ứng viên, chấm điểm tín dụng cá nhân, tuyển sinh và thi cử; kèm nghĩa vụ về dữ liệu, tài liệu, giám sát, độ chính xác và bảo mật', tone: 'accent' },
        { label: 'Nghĩa vụ minh bạch', detail: 'chatbot nói rõ mình là gì; nội dung do máy tạo được đánh dấu; deepfake được công khai', tone: 'primary' },
        { label: 'Rủi ro tối thiểu', detail: 'ví dụ bộ lọc spam và phần lớn trò chơi; luật này không đặt thêm nghĩa vụ', tone: 'good' },
      ],
    },
    {
      type: 'table',
      head: ['Áp dụng từ', 'Nội dung'],
      rows: [
        ['2/2/2025', 'các điều cấm, và quy định về hiểu biết AI (AI literacy)'],
        ['2/8/2025', 'nghĩa vụ của nhà cung cấp mô hình AI đa dụng; cơ quan quản lý và chế tài'],
        ['2/8/2026', 'phần chung của đạo luật, gồm cả nghĩa vụ minh bạch ở Điều 50'],
        ['2/12/2026', 'điều cấm về ảnh tình dục không có sự đồng ý và nội dung xâm hại trẻ em; hệ thống tạo nội dung có mặt trên thị trường trước tháng 8 năm 2026 tới lúc này phải đánh dấu đầu ra'],
        ['2/12/2027', 'các cách dùng rủi ro cao ở Phụ lục III: việc làm, tín dụng, giáo dục và những lĩnh vực khác (dời từ tháng 8 năm 2026)'],
        ['2/8/2028', 'AI rủi ro cao trong sản phẩm như máy móc hay thiết bị y tế, Phụ lục I (dời từ tháng 8 năm 2027)'],
      ],
    },
    {
      type: 'p',
      text: 'Hai lần dời này đến từ Quy định (EU) 2026/1744, có hiệu lực từ ngày 27 tháng 7 năm 2026. Nhiều bài viết vẫn ghi mốc cũ. Mức phạt lên tới 35 triệu euro hoặc 7% doanh thu toàn cầu hằng năm với các hành vi bị cấm, và tới 15 triệu euro hoặc 3% khi vi phạm phần lớn nghĩa vụ khác. Với doanh nghiệp, mức trần là số cao hơn; với doanh nghiệp vừa và nhỏ là số thấp hơn.',
    },
    { type: 'heading', text: 'Việt Nam' },
    {
      type: 'table',
      head: ['Văn bản', 'Hiệu lực', 'Người xây hệ thống nên biết gì'],
      rows: [
        ['Luật Trí tuệ nhân tạo, số 134/2025/QH15', '1/3/2026', 'ba mức rủi ro: cao, trung bình, thấp; nghĩa vụ cho người dùng biết họ đang tương tác với AI và đánh dấu nội dung do AI tạo; hệ thống đang chạy từ trước phải tuân thủ trước ngày 1/3/2027, riêng y tế, giáo dục và tài chính là 1/9/2027'],
        ['Nghị định 142/2026/NĐ-CP hướng dẫn luật AI', '1/5/2026', 'chi tiết về phân loại, về thông báo hệ thống rủi ro trung bình và cao cho Bộ Khoa học và Công nghệ, và về báo cáo sự cố nghiêm trọng: trường hợp khẩn cấp phải có báo cáo ban đầu trong 72 giờ'],
        ['Luật Bảo vệ dữ liệu cá nhân, số 91/2025/QH15', '1/1/2026', 'sự đồng ý, mục đích và quyền của chủ thể dữ liệu; một điều riêng về AI; thông báo vi phạm trong 72 giờ; phạt tới 5% doanh thu năm trước với việc chuyển dữ liệu ra nước ngoài trái phép, và tới mười lần khoản thu lợi với việc mua bán dữ liệu cá nhân'],
      ],
    },
    {
      type: 'p',
      text: 'Con số 72 giờ cũng có trong GDPR: một vụ vi phạm phải được báo cho cơ quan có thẩm quyền trong thời hạn đó kể từ khi biết, trừ khi khó có khả năng gây rủi ro cho con người. Không ai viết xong một quy trình trong 72 giờ. Bạn chỉ có thể dùng một quy trình đã có sẵn.',
    },
    { type: 'heading', text: 'Những khung bạn có thể tự chọn' },
    {
      type: 'terms',
      items: [
        { term: 'NIST AI Risk Management Framework 1.0', definition: 'Của Hoa Kỳ, tháng 1 năm 2023, tự nguyện. Có bốn chức năng: Govern (ai quyết định), Map (hệ thống làm gì và ảnh hưởng tới ai), Measure (tốt tới đâu, đo bằng phép thử nào), Manage (xử lý điều đó ra sao). Bản dự thảo của khung kế nhiệm được công bố tháng 12 năm 2026 và nhận góp ý tới tháng 2 năm 2027.' },
        { term: 'ISO/IEC 42001:2023', definition: 'Tiêu chuẩn quốc tế đầu tiên cho hệ thống quản lý AI. Nó mô tả cách một tổ chức đặt chính sách, đánh giá rủi ro và cải tiến, tương tự ISO/IEC 27001 với an toàn thông tin. Các tổ chức độc lập có thể cấp chứng nhận. Chứng nhận nói điều gì đó về tổ chức, không nói rằng một mô hình nào đó an toàn.' },
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Mỗi hệ thống một trang giấy',
      text: 'Mục đích, và những gì không được dùng nó để làm. Dữ liệu của ai, lưu ở đâu, khi nào xoá. Mức rủi ro ở từng nước bạn cung cấp, kèm lý do. Thước đo công bằng, ai đã chọn và vì sao. Kết quả kiểm thử kèm ngày và phiên bản. Ai dừng được nó, và phải gọi cho ai trong 72 giờ. Nếu trang này dễ viết thì phần lớn công việc đã xong. Nếu không, bạn vừa tìm thấy công việc cần làm.',
    },
  ],
  check: [
    {
      question: 'Một khách hàng yêu cầu bạn xoá dữ liệu cá nhân. Nó nằm trong cơ sở dữ liệu, trong index tra cứu và trong bộ huấn luyện của một mô hình bạn đã fine-tune. Xoá ở đâu khó nhất?',
      options: [
        'Trong cơ sở dữ liệu, vì các bản sao lưu cũ vẫn còn dòng đã xoá',
        'Trong index, vì không ai đọc được tên từ một vector đã lưu',
        'Trong mô hình, vì ảnh hưởng của từng ví dụ vẫn nằm lại trong đó',
        'Không đâu khó cả, miễn là bản thân bộ huấn luyện đã bị xoá hết',
      ],
      answer: 2,
      explanation: 'Xoá bộ huấn luyện không thay đổi gì ở bộ trọng số đã hoàn thành. Dòng dữ liệu và mục trong index thì xoá được, bản sao lưu thì hết hạn. Vì vậy dữ liệu cá nhân nên nằm ở nơi mà việc xoá là một câu lệnh.',
    },
    {
      question: 'Trong ví dụ cho vay, 80% người trả đủ được duyệt ở cả hai nhóm. Vậy mà 56% nhóm A và 38% nhóm B được vay. Vì sao?',
      options: [
        'Tỷ lệ người trả đủ ở hai nhóm khác nhau, dù cơ hội của họ như nhau',
        'Mô hình đã dùng nhóm làm đầu vào, dù không ai bảo nó làm vậy',
        'Có lỗi tính toán, vì tỷ lệ bằng nhau luôn cho kết quả bằng nhau',
        'Ngưỡng của nhóm B được đặt quá thấp, nên quá ít người vượt qua',
      ],
      answer: 0,
      explanation: 'A: 0,8 × 60 + 0,2 × 40 = 56. B: 0,8 × 30 + 0,2 × 70 = 38. Cùng những tỷ lệ ấy áp vào hai nhóm khác nhau cho kết quả khác nhau. Điều đó có chấp nhận được hay không là câu hỏi về giá trị, và mô hình không trả lời câu hỏi này.',
    },
    {
      question: 'Một ngân hàng muốn mô hình ngôn ngữ đề xuất duyệt hay từ chối khoản vay cá nhân ở EU. Cũng mô hình đó phân loại thư rác cho họ. Đạo luật AI của EU xử lý thế nào?',
      options: [
        'Cả hai đều rủi ro cao, vì đứng sau là cùng một mô hình',
        'Cả hai đều không bị điều chỉnh, vì mô hình ngôn ngữ là mô hình đa dụng',
        'Cả hai đều bị cấm, vì có máy tham gia một quyết định về tiền',
        'Chấm điểm tín dụng cá nhân là rủi ro cao, lọc thư rác là rủi ro tối thiểu',
      ],
      answer: 3,
      explanation: 'Luật phân loại theo cách sử dụng. Đánh giá khả năng trả nợ của cá nhân nằm trong Phụ lục III, có nghĩa vụ áp dụng từ ngày 2/12/2027. Ngoài ra GDPR còn hạn chế những quyết định chỉ do máy đưa ra.',
    },
    {
      question: 'Một nhân viên xác nhận 300 đề xuất của mô hình mỗi ngày và suốt bốn tháng chưa từ chối đề xuất nào. Điều đó nói gì về sự giám sát của con người?',
      options: [
        'Nó hoạt động tốt, vì có người xem và xác nhận từng ca một',
        'Nó chỉ có trên giấy; có lẽ thiếu thời gian hoặc thẩm quyền để nói không',
        'Nó không cần thiết, vì rõ ràng mô hình chưa mắc lỗi nào',
        'Nó sẽ hoạt động nếu mỗi lần xác nhận đều được ký tay trên giấy',
      ],
      answer: 1,
      explanation: 'Với 300 ca mỗi ngày, mỗi ca có chưa tới hai phút. Một chuỗi xác nhận không đứt đoạn là dấu hiệu của automation bias. Có một phép thử hữu ích: trộn vào những ca có lỗi biết trước, rồi đếm xem bao nhiêu ca bị phát hiện.',
    },
    {
      question: 'Chatbot của bạn hứa với khách một khoản hoàn tiền mà điều khoản không có. Nên giả định thế nào cho hợp lý?',
      options: [
        'Nhà cung cấp mô hình chịu trách nhiệm, vì mô hình của họ viết ra câu đó',
        'Không ai chịu trách nhiệm, vì khách biết rằng bot hay mắc lỗi',
        'Bạn chịu trách nhiệm về website của mình, nên bot cần giới hạn và lối sang người thật',
        'Chỉ cần ghi “câu trả lời có thể sai” bằng chữ nhỏ bên dưới khung chat',
      ],
      answer: 2,
      explanation: 'Trong vụ Air Canada, toà tài phán nhìn nhận như vậy. Lời ghi chú giúp người đọc cân nhắc câu trả lời, nhưng không chắc chuyển được trách nhiệm đi nơi khác. Những phát biểu có tính ràng buộc nên đến từ một quy định hay một trang, đừng đến từ việc sinh chữ tự do.',
    },
  ],
};
