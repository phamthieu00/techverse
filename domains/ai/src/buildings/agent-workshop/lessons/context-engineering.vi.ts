import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Mô hình biết những gì nằm trong context của nó' },
    {
      type: 'p',
      text: 'Mô hình mang theo kiến thức chung từ lúc huấn luyện. Còn về code của bạn, khách hàng của bạn và điều đã thống nhất hôm qua, nó chỉ biết những gì nằm trong **context** (ngữ cảnh) của yêu cầu hiện tại. Viết prompt là hỏi xem nên diễn đạt một chỉ dẫn thế nào. **Context engineering** (thiết kế ngữ cảnh) hỏi câu rộng hơn: những token nào nên có mặt ở đó, ở bước này, và theo thứ tự nào. Với một agent, câu trả lời đổi theo từng lượt, vì mỗi kết quả của công cụ lại được cộng vào thứ mà yêu cầu tiếp theo phải mang theo.',
    },
    {
      type: 'terms',
      items: [
        { term: 'System prompt', definition: 'vai trò, luật và giới hạn có hiệu lực ở mọi bước' },
        { term: 'Định nghĩa công cụ', definition: 'tên, mô tả và schema; được gửi cùng mọi yêu cầu, dù có dùng hay không' },
        { term: 'Ví dụ', definition: 'vài trường hợp cho thấy dạng mong muốn rõ hơn một điều luật' },
        { term: 'Tài liệu lấy về', definition: 'file, đoạn văn, bản ghi thuộc về việc đang làm' },
        { term: 'Lịch sử', definition: 'các lượt trước cùng mọi kết quả công cụ; phần cứ lớn dần lên' },
        { term: 'Bộ nhớ', definition: 'những gì được giữ lại từ các phiên trước và nạp lại' },
      ],
    },
    { type: 'heading', text: 'Cửa sổ là một ngân sách, và nó không được dùng đều' },
    {
      type: 'p',
      text: 'Có hai giới hạn. Giới hạn cứng là kích thước cửa sổ. Giới hạn mềm tới sớm hơn nhiều: càng nhiều token tranh nhau, mô hình càng kém chắc chắn trong việc tìm ra và dùng đúng token quan trọng. Báo cáo “Context Rot” (Chroma, tháng 7 năm 2025) đo 18 mô hình và thấy độ tin cậy giảm khi đầu vào dài ra, và giảm nhanh hơn khi trong đó có những đoạn trông giống đoạn đúng mà không phải. Vì vậy một context vừa cửa sổ chưa chắc là một context tốt. Mục tiêu là tập token nhỏ nhất mà vẫn chứa đủ mọi thứ bước này cần.',
    },
    {
      type: 'code',
      title: 'Phần cố định tốn bao nhiêu trong một lượt chạy 40 lượt',
      code: `system prompt                      3,000 token
40 định nghĩa công cụ × 450       18,000
file hướng dẫn của dự án           1,500
phần cố định                      22,500    11% của cửa sổ 200,000

gửi cùng mỗi lượt trong 40 lượt  900,000 token
với giá $3 mỗi triệu              $2.70
khi có prompt cache               $0.35    ghi một lần giá 1.25 ×, đọc 39 lần giá 0.1 ×

Giá cache mỗi nhà cung cấp một khác; các hệ số này chỉ là ví dụ.`,
    },
    {
      type: 'p',
      text: 'Công cụ là khoản lớn nhất ở đây, và cũng là khoản không ai để ý. Mỗi định nghĩa tốn token ở mọi lượt, còn những công cụ giống nhau thì gây hại hơn thế: mô hình chọn nhầm. Một phép thử tốt là xem một người hiểu công việc có nói được ngay nên dùng công cụ nào không. Nếu hai công cụ khiến bạn phân vân, hãy gộp chúng lại hoặc viết mô tả cho sắc nét hơn, và chỉ nạp những công cụ hiếm dùng khi công việc cần tới.',
    },
    { type: 'heading', text: 'Nạp tất cả, hay lấy khi cần' },
    {
      type: 'p',
      text: 'Tài liệu vào context theo hai cách. **Nạp trước**: bạn đặt nó vào yêu cầu đầu tiên. **Đúng lúc cần** (just in time): agent nhận một tham chiếu nhẹ, như đường dẫn, liên kết hay câu truy vấn, và mở ra khi cần nội dung. Nạp trước thì nhanh, và có tác dụng cả khi agent không biết mình đang thiếu gì. Lấy khi cần giữ cho context nhỏ, nhưng mỗi lần xem tốn một lượt, và agent phải biết là có thứ để mà tìm.',
    },
    {
      type: 'code',
      title: '60 tài liệu dài 1,200 token, một công việc 20 lượt chỉ cần ba tài liệu',
      code: `nạp trước tất cả      60 × 1,200 = 72,000 token trong mọi yêu cầu
                      72,000 × 20           = 1,440,000 token gửi đi

mục lục 60 dòng       60 × 20 = 1,200 trong mọi yêu cầu
ba file mở xong ở lượt 3, giữ lại suốt 17 lượt còn lại
                      1,200 × 20 + 3,600 × 17 =  85,200 token gửi đi

ít token hơn 17 lần, đổi lấy vài lượt để mở file`,
    },
    {
      type: 'p',
      text: 'Phần lớn cách bố trí tốt kết hợp cả hai. Một file ngắn chứa những luật lúc nào cũng đúng thì nạp trước, mọi thứ khác được tìm thấy qua tìm kiếm và đường dẫn. Ranh giới không nằm ở kích thước, mà ở chỗ agent có nghĩ tới việc hỏi hay không. Chuyện nhóm không bao giờ sửa tay một file được sinh tự động chỉ là một câu, và không lượt tìm nào trong code đưa nó ra. Nó phải được nạp trước. Nội dung của `src/voucher.ts` thì agent biết là mình cần, và tự lấy được.',
    },
    {
      type: 'stack',
      title: 'Mở dần từng lớp: một skill có ba lớp',
      layers: [
        { label: 'Tên và mô tả, luôn được nạp', detail: 'khoảng 100 token mỗi skill: dùng làm gì và khi nào dùng', tone: 'primary' },
        { label: 'Hướng dẫn, nạp khi công việc phù hợp', detail: 'file SKILL.md, khuyến nghị dưới 5.000 token', tone: 'accent' },
        { label: 'Script, tài liệu tham khảo, mẫu', detail: 'mở từng cái một, chỉ khi hướng dẫn chỉ tới', tone: 'muted' },
      ],
    },
    {
      type: 'p',
      text: 'Định dạng trong hình là đặc tả mở **Agent Skills**: một thư mục có file `SKILL.md`, phần đầu file chứa tên và mô tả. Với 30 skill, mỗi skill 4.000 token, phần mô tả chiếm khoảng 3.000 token, còn toàn bộ hướng dẫn sẽ chiếm 120.000. Vì thế dòng mô tả quyết định tất cả. Nếu nó không nói, bằng chính từ ngữ của công việc, khi nào nên dùng skill, thì skill sẽ không bao giờ được mở, và có cũng như không.',
    },
    { type: 'heading', text: 'Bộ nhớ: thứ còn lại sau một phiên' },
    {
      type: 'p',
      text: 'Ghi chú trong một tác vụ dài, compaction và checkpoint đã có ở Trung tâm Điều khiển Agent. **Bộ nhớ dài hạn** đi xa hơn: nó mang điều gì đó từ phiên này sang phiên sau. Nên phân biệt ba loại. **Sự kiện** cho biết một điều đang như thế nào (“khách hàng này được xuất hoá đơn bằng franc Thuỵ Sĩ”). **Diễn biến** cho biết chuyện gì đã xảy ra (“lần migration ngày 3 tháng 5 hỏng ở bước 4”). **Quy trình** cho biết một việc làm ra sao (“đổi schema xong thì chạy generator”). Quy trình áp dụng cho cả nhóm thì không thuộc về bộ nhớ của agent, mà thuộc về một file được quản lý phiên bản, nơi con người đọc và sửa được.',
    },
    {
      type: 'table',
      head: ['Câu hỏi', 'Cách làm tốt', 'Nếu không làm thế'],
      rows: [
        ['Ghi cái gì?', 'ít thôi: quyết định, điều được con người sửa lại, dữ kiện sẽ cần lần nữa', 'phiên nào cũng để lại nhiễu, và lúc tìm thì tìm ra nhiễu'],
        ['Ghi thế nào?', 'một câu khẳng định kèm ngày, nguồn và thời hạn hiệu lực', 'về sau không ai biết nó còn đúng hay không'],
        ['Khi mâu thuẫn thì sao?', 'mục mới thay mục cũ, và khi nghi ngờ thì nguồn gốc quyết định', 'cả hai phiên bản cùng được nạp, và may rủi quyết định'],
        ['Khi nào thì quên?', 'có ngày hết hạn, đối chiếu với nguồn trước khi dùng, xoá khi được yêu cầu', 'agent hành động theo tình trạng của năm ngoái'],
        ['Ai được ghi?', 'kho riêng cho từng người dùng; nội dung từ bên ngoài phải được kiểm tra', 'một người dùng hay một tài liệu cài luật cho tất cả'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Bộ nhớ có thể bị đầu độc',
      text: 'Một chỉ dẫn bị cài vào trang web sẽ biến mất khi phiên kết thúc. Nếu nó lọt được vào bộ nhớ, nó quay lại ở mọi phiên sau đó, và không còn dính gì tới nơi nó xuất phát. Bài báo MINJA (2025) đã chứng minh điều này trên nhiều agent: kẻ tấn công chỉ gửi được những câu hỏi bình thường mà vẫn đưa được mục độc hại vào bộ nhớ dùng chung, trung bình thành công 98% số lần. Hãy giữ nguồn gốc bên cạnh từng mục, tách riêng từng người dùng, coi thứ lấy ra từ bộ nhớ là dữ liệu chứ không phải mệnh lệnh, và để những hành động nhạy cảm dựa vào nguồn gốc, không bao giờ dựa vào bộ nhớ.',
    },
    { type: 'heading', text: 'Thứ tự' },
    {
      type: 'p',
      text: 'Đặt thứ không bao giờ đổi lên đầu: system prompt, công cụ, luật của dự án. Rồi tới tài liệu của công việc, rồi lịch sử, và câu hỏi hiện tại ở cuối. Thứ tự này phục vụ hai mục đích. Prompt cache dùng lại được mọi thứ cho tới chỗ khác biệt đầu tiên, nên chỉ một mốc thời gian ở dòng đầu cũng khiến mọi yêu cầu phải trả đủ giá; bài “Hợp đồng đầu ra và prompt caching” ở Xưởng Prompt tính kỹ chuyện này. Và chỉ dẫn cho bước hiện tại nằm ngay cạnh chỗ câu trả lời bắt đầu. Nhiều nghiên cứu cho thấy phần nằm giữa một đầu vào dài dễ bị bỏ sót nhất, nên hãy nhắc lại gần cuối điều luật duy nhất không được phép vi phạm.',
    },
    { type: 'heading', text: 'Bốn kiểu hỏng của context' },
    {
      type: 'table',
      head: ['Kiểu hỏng', 'Bạn thấy gì', 'Cách kiểm tra'],
      rows: [
        ['**Khoảng trống**: thiếu thứ cần thiết', 'một câu trả lời tự tin, xây trên phỏng đoán', 'với mỗi kết quả sai, hãy hỏi: dữ kiện đúng có nằm trong context không?'],
        ['**Xao nhãng**: quá nhiều thứ na ná', 'có đúng file cần tìm, nhưng file sai lại được dùng', 'bỏ ra từng mục một; nếu không gì tệ đi thì bỏ hẳn'],
        ['**Mâu thuẫn**: hai nguồn nói khác nhau', 'kết quả mỗi lần chạy một khác', 'chạy cùng một việc mười lần rồi so sánh; đi tìm câu khẳng định thứ hai'],
        ['**Đầu độc**: có điều sai lọt vào', 'lỗi quay lại ở mọi lượt hay mọi phiên', 'cài một mục sai trong bài kiểm thử và xem có bị phát hiện không'],
      ],
    },
    {
      type: 'p',
      text: 'Câu hỏi đầu tiên lúc nào cũng giống nhau, và trace (bản ghi lượt chạy) trả lời được: khi quyết định được đưa ra, dữ kiện có nằm trong context không? Nếu không, sửa câu chữ của prompt cũng vô ích, và mô hình lớn hơn cũng vậy. Nếu có, hãy xem cái gì nằm cạnh nó. Hãy giữ lại nguyên vẹn yêu cầu của những lượt chạy hỏng, nếu không thì bạn chỉ đang đoán.',
    },
    { type: 'heading', text: 'Trong thực tế' },
    {
      type: 'list',
      ordered: true,
      items: [
        'In ra trọn vẹn một yêu cầu thật, và đọc như một người không biết gì khác. Đánh dấu những gì bạn không cần và những gì bạn sẽ phải hỏi.',
        'Lập ngân sách: bao nhiêu token cho luật, công cụ, tài liệu, lịch sử. Ghi log từng phần của mỗi yêu cầu, đừng chỉ ghi tổng.',
        'Giữ file dự án thật ngắn. Dòng nào cũng phải xứng với chỗ của nó: không có nó thì agent có mắc lỗi không?',
        'Mọi thứ khác thì cho một cái tên và một đường dẫn, rồi thử xem agent có tìm ra không.',
        'Mỗi nguồn cần có người chịu trách nhiệm và ngày cập nhật. Một trang lỗi thời còn tệ hơn không có, vì nó được tin.',
        'Mỗi lần chỉ thay đổi một mục, rồi so số việc giải quyết được, số lượt và số token trên cùng một bộ công việc.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Bàn context đơn giản hoá những gì',
      text: 'Trong bài thực hành của toà nhà này, một agent nhỏ với quy tắc cố định xử lý một repository chỉ có vài file, và cứ bốn ký tự được tính là một token. Cửa sổ của nó có 4.000 token để bạn chạm giới hạn thật nhanh. Từ một mức định trước, nó trở nên kém chú ý, trong khi mô hình thật thì giảm dần dần. Nó tìm ra gì và làm hỏng gì là do những văn bản bạn đưa cho nó.',
    },
  ],
  check: [
    {
      question: 'Một nhóm có luật: API client được sinh tự động, không được sửa tay. Agent vẫn cứ sửa. Luật này nên nằm ở đâu?',
      options: [
        'Trong một trang wiki mà agent tìm ra nếu nó tìm từ client',
        'Nạp trước, trong file của dự án, vì agent không biết là có chuyện để hỏi',
        'Trong bộ nhớ dài hạn của agent, để nó quen dần với luật này',
        'Trong mô tả của công cụ đọc file, vì đó là công cụ hay dùng nhất',
      ],
      answer: 1,
      explanation: 'Lấy đúng lúc cần chỉ hợp với thứ mà agent biết là mình cần. Một luật đi ngược với cách làm hiển nhiên phải có mặt trước khi quyết định. Nó chỉ là một câu, nên cái giá ở mỗi lượt là nhỏ, và nằm trong file được quản lý phiên bản thì ai cũng thấy và sửa được.',
    },
    {
      question: 'Một agent mang theo 60 định nghĩa công cụ, mỗi cái 450 token. Nó thường chỉ dùng năm cái. Lý do mạnh nhất để bỏ bớt hoặc gộp lại là gì?',
      options: [
        'Định nghĩa công cụ không lưu được vào prompt cache',
        'Mô hình chỉ xử lý được tối đa 32 công cụ trong một yêu cầu',
        'Hơn 50 công cụ sẽ làm chậm mạng của máy chủ',
        'Chúng tốn 27.000 token mỗi lượt, và các công cụ na ná nhau dẫn tới chọn nhầm',
      ],
      answer: 3,
      explanation: '60 × 450 = 27.000 token được gửi cùng mọi yêu cầu. Cache làm khoản này rẻ đi, nhưng không thay đổi tác động lên việc chọn: công cụ càng giống nhau thì càng hay bị chọn nhầm.',
    },
    {
      question: 'Ba mươi skill đã được cài, và một skill không bao giờ được mở dù ngày nào cũng có việc của nó. Bạn xem gì trước?',
      options: [
        'Dòng mô tả: nó có nói, bằng từ ngữ xuất hiện trong công việc, khi nào nên dùng skill không',
        'Độ dài phần hướng dẫn: dưới 5.000 token thì skill bị bỏ qua',
        'Số lượng script: skill không có script thì không mở được',
        'Cửa sổ: ba mươi dòng mô tả là quá nhiều với mọi mô hình hiện nay',
      ],
      answer: 0,
      explanation: 'Ban đầu agent chỉ thấy tên và mô tả, khoảng 100 token mỗi skill. Mọi thứ khác vẫn đóng cho tới khi dòng này khớp với công việc. Ba mươi dòng mô tả chiếm khoảng 3.000 token, không thành vấn đề.',
    },
    {
      question: 'Một agent có bộ nhớ dài hạn bỗng bảo mọi khách hàng gửi hoá đơn tới một địa chỉ mới. Prompt không hề đổi. Bạn kiểm tra gì trước?',
      options: [
        'Temperature có quá cao khiến nó bịa ra địa chỉ không',
        'Cửa sổ có quá nhỏ khiến địa chỉ đúng không còn chỗ không',
        'Mục nào trong bộ nhớ nói vậy, nó đến từ đâu và ai có quyền ghi',
        'Prompt cache có còn giữ phiên bản cũ của system prompt không',
      ],
      answer: 2,
      explanation: 'Cùng một điều sai ở nhiều phiên cho thấy có thứ gì đó được nạp vào tất cả các phiên ấy. Bộ nhớ nhận mục từ nội dung bên ngoài hoặc từ người dùng khác thì có thể bị đầu độc. Vì vậy mỗi mục cần có nguồn gốc, các kho phải tách riêng, và một địa chỉ thanh toán phải lấy từ chính hệ thống quản lý nó.',
    },
    {
      question: 'Mọi thứ agent cần đều vừa cửa sổ. Một đồng nghiệp đề nghị nạp luôn toàn bộ tài liệu cho chắc. Có lý do gì để không làm vậy?',
      options: [
        'Không có, miễn là không vượt cửa sổ và cache còn nóng',
        'Mỗi đoạn na ná đoạn đúng được thêm vào làm giảm khả năng đoạn đúng được dùng, và lượt nào cũng phải trả tiền cho nó',
        'Có tài liệu trong context thì mô hình không dùng công cụ nữa',
        'Mô hình chỉ đọc một nghìn token đầu và một nghìn token cuối của yêu cầu',
      ],
      answer: 1,
      explanation: 'Kích thước cửa sổ là giới hạn cứng, sự chú ý là giới hạn mềm, và giới hạn mềm tới sớm hơn. Các phép đo cho thấy những đoạn giống mà sai gây hại nhiều nhất. Một mục lục kèm đường dẫn giữ tài liệu trong tầm với mà không đưa nó vào mọi yêu cầu.',
    },
  ],
};
