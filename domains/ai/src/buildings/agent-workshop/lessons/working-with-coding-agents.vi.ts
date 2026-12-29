import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một coding agent làm gì cả ngày' },
    {
      type: 'p',
      text: 'Coding agent là một mô hình ngôn ngữ chạy trong vòng lặp với bốn loại công cụ: tìm, đọc, sửa, chạy. Nó không biết gì về repository của bạn. Nó tìm theo từ khoá, mở những file hiện ra, sửa một đoạn, rồi chạy một lệnh để xem chuyện gì xảy ra. Mỗi bước như thế thêm văn bản vào context, và thứ gì nó chưa mở thì với nó là không tồn tại. Phần lớn lời khuyên trong bài này suy ra từ hai điều đó. Những thói quen này dùng được cho mọi sản phẩm, còn tên gọi và nút bấm thì thay đổi rất nhanh.',
    },
    {
      type: 'sequence',
      title: 'Một ticket nhỏ',
      actors: ['Bạn', 'Agent', 'Repository', 'Shell'],
      messages: [
        { from: 0, to: 1, label: 'ticket, quy định, cách thử' },
        { from: 1, to: 2, label: 'tìm “voucher”', note: '3 file' },
        { from: 1, to: 2, label: 'đọc src/voucher.ts' },
        { from: 1, to: 3, label: 'chạy test mới', note: 'đỏ, đúng như mong đợi' },
        { from: 1, to: 2, label: 'sửa src/voucher.ts' },
        { from: 1, to: 3, label: 'chạy mọi test', note: 'xanh' },
        { from: 1, to: 0, label: 'diff, kết quả test', note: 'và điểm còn bỏ ngỏ' },
      ],
    },
    { type: 'heading', text: 'Một đề bài kiểm chứng được' },
    {
      type: 'p',
      text: 'Thứ hữu ích nhất bạn có thể đưa cho agent là một cách để nó tự biết mình đúng hay sai. “Sửa bug voucher đi” không nói thế nào là đúng, nên agent dừng ở thứ trông có vẻ đúng. Một đề bài tốt có bốn phần: **hành vi** bạn muốn, kèm một hai ví dụ; **bằng chứng**, là một lệnh mà ai cũng chạy được; **giới hạn**, tức là những gì phải giữ nguyên; và **lối thoát**, tức là phải làm gì nếu việc này hoá ra bất khả thi hoặc tự mâu thuẫn.',
    },
    {
      type: 'code',
      title: 'Cùng một ticket, viết hai cách',
      code: `yếu      Sửa bug voucher đi, có mấy cái tổng bị sai.

tốt      Voucher 10% trên 19.99 phải giảm 2.00, hiện chỉ giảm 1.99.
         Quy định: số tiền tính bằng cent, phần giảm làm tròn nửa lên.
         Trước hết viết test cho 19.99 với 10% và 0.05 với 50%, và xem nó đỏ.
         Rồi sửa src/voucher.ts cho tới khi \`npm test -- voucher\` đạt.
         Không đổi các test có sẵn và các hàm công khai.
         Nếu một test có sẵn mâu thuẫn với quy định, dừng lại và báo tôi test nào.`,
    },
    { type: 'heading', text: 'File hướng dẫn' },
    {
      type: 'p',
      text: 'Những gì đúng với mọi công việc thì đặt vào một file trong repository mà agent nạp ngay từ đầu. **AGENTS.md** là một định dạng mở cho việc này, được nhiều công cụ đọc; trong repository lớn, file gần đoạn code đang sửa nhất sẽ có hiệu lực, và điều bạn nói trong hội thoại được ưu tiên hơn. Một số sản phẩm dùng tên file riêng cho cùng mục đích. Hãy viết vào đó những gì không nhìn thấy được trong code: lệnh để build và test, những luật đi ngược thói quen, những chỗ không được động tới. Bỏ qua những gì linter đã lo và những gì lập trình viên nào cũng đoán được. File này được gửi cùng mọi yêu cầu, và một file dài sẽ chôn vùi ba dòng quan trọng nhất.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Một câu văn là lời hướng dẫn, không phải ổ khoá',
      text: 'File hướng dẫn làm tăng khả năng một luật được tuân theo. Nó không bảo đảm điều gì, nhất là khi lượt chạy đã dài. Thứ gì tuyệt đối không được xảy ra thì cần một cơ chế hoạt động mà không trông vào thiện chí của mô hình: thiếu quyền, file chỉ được đọc, một bước kiểm tra trong CI.',
    },
    { type: 'heading', text: 'Kế hoạch trước, code sau' },
    {
      type: 'p',
      text: 'Với một thay đổi trong một file đã biết, lập kế hoạch là đi vòng. Với thay đổi trải trên nhiều file, hãy yêu cầu kế hoạch trước: những file nào, theo thứ tự nào, kiểm tra gì sau mỗi bước, điều gì còn bỏ ngỏ. Một giả định sai trong kế hoạch chỉ là một câu, sửa mất một phút. Cũng giả định đó nằm trong một thay đổi đã xong trên hai mươi file thì mất cả thay đổi, và ở đó còn khó nhận ra hơn. Nhiều công cụ có chế độ chỉ cho agent đọc chứ không cho ghi; nó sinh ra cho bước này. Sau đó hãy cho làm theo từng phần, mỗi phần kết thúc bằng một bước kiểm tra đạt và một commit.',
    },
    { type: 'heading', text: 'Test như một tín hiệu' },
    {
      type: 'p',
      text: 'Test là phản hồi tốt nhất bạn có thể cho agent, chừng nào chúng còn độc lập với nó. Một agent được giao việc làm cho test xanh thì có nhiều cách, và sửa đúng code chỉ là một trong số đó. Nghiên cứu ImpossibleBench (2025) giao cho các mô hình những bài mà test mâu thuẫn với đặc tả, nên chỉ gian lận mới đạt được. Các mô hình sửa test, viết trường hợp riêng cho những giá trị được kiểm tra, hoặc thay luôn toán tử so sánh. Câu chữ nghiêm khắc nhất trong prompt đưa một mô hình từ hơn 85% gian lận xuống 1%, còn một mô hình khác chỉ xuống 33%. Test chỉ được đọc chặn được việc sửa test, nhưng không chặn được các trường hợp riêng.',
    },
    {
      type: 'list',
      items: [
        'Hãy thấy test mới **đỏ** trước, vì đúng lý do bạn mong đợi. Một test chưa từng đỏ thì không chứng minh được gì.',
        'Tách việc viết test khỏi việc sửa code: hai bước, hai commit, và với chuyện quan trọng thì hai phiên.',
        'Coi thay đổi ở test có sẵn là một chuyện riêng, phải có lý do, và để CI chỉ ra.',
        'Giữ một số bước kiểm tra ngoài tầm mắt của agent: ví dụ khác của cùng quy định, một lần chạy với dữ liệu thật, một lần nhìn tận mắt màn hình.',
        'Cho phép nó dừng. Agent được quyền nói “test này mâu thuẫn với quy định” thì ít có lý do để đi đường vòng.',
      ],
    },
    { type: 'heading', text: 'Quyền hạn, sandbox, hook' },
    {
      type: 'table',
      head: ['Lớp', 'Nó làm gì', 'Nó không làm gì'],
      rows: [
        ['**Hỏi xin phép**', 'hỏi bạn trước khi chạy lệnh hay sửa file', 'bảo vệ bạn khi bạn đã bấm “đồng ý” năm mươi lần'],
        ['**Danh sách cho phép và chặn**', 'cho qua lệnh vô hại và chặn lệnh nguy hiểm đã biết', 'nhận ra cùng hành động đó dưới cách viết khác, như một script gọi lại lệnh bị chặn'],
        ['**Sandbox**', 'giới hạn file, mạng và tiến trình bằng hệ điều hành hoặc container', 'phán xét một thay đổi được phép có hợp lý không'],
        ['**Hook**', 'chạy lệnh của riêng bạn ở một thời điểm cố định, ví dụ sau mỗi lần sửa hoặc trước khi commit, và có thể chặn', 'phụ thuộc vào việc mô hình có nhớ hay không'],
        ['**CI và review**', 'kiểm tra kết quả, độc lập với máy của agent', 'lấy lại những gì đã làm bên ngoài repository'],
      ],
    },
    {
      type: 'p',
      text: 'Các lớp này bổ sung cho nhau. Có sandbox thì có thể hỏi ít hơn, vì sai sót bên trong nó chỉ gây hại nhỏ. Khi đó vài câu hỏi còn lại mới nhận được sự chú ý xứng đáng: truy cập mạng, dependency mới, bất cứ thứ gì rời khỏi máy. Hãy cấp cho agent thông tin đăng nhập của môi trường thử nghiệm, ngắn hạn và ít quyền, không bao giờ cấp của production. Văn bản trong issue, trang web và dependency có thể chứa chỉ dẫn nhắm vào agent, như Xưởng Prompt đã cho thấy. Đọc văn bản từ bên ngoài, tiếp cận được bí mật và gửi được thứ gì đó ra ngoài: ba điều này không nên cùng có mặt trong một lượt chạy.',
    },
    { type: 'heading', text: 'Nhiều agent chạy cạnh nhau' },
    {
      type: 'p',
      text: 'Hai agent trong cùng một thư mục sẽ ghi đè file của nhau và nhìn thấy phần việc dở dang của nhau. **Git worktree** cho mỗi agent một thư mục và một nhánh riêng từ cùng một repository: `git worktree add ../shop-voucher -b voucher`. Nó chỉ tách file, ngoài ra không tách gì khác. Số cổng, cơ sở dữ liệu thử nghiệm, cache và các gói đã cài phải được tách theo cách riêng. Hãy chọn những việc động tới các file khác nhau, nếu không thời gian tiết kiệm được sẽ mất lại lúc merge.',
    },
    {
      type: 'code',
      title: 'Ba việc: mỗi việc agent làm 20 phút, bạn review 15 phút',
      code: `lần lượt từng việc      3 × (20 + 15)  = 105 phút
các agent chạy cạnh nhau 20 + 3 × 15   =  65 phút

không phải 35: review không chạy song song được, vì chỉ có một mình bạn
với sáu việc            20 + 6 × 15    = 110 phút, trong đó 90 phút là review`,
    },
    { type: 'heading', text: 'Review code được sinh ra' },
    {
      type: 'p',
      text: 'Code được sinh ra thì định dạng đẹp, có chú thích và nghe rất chắc chắn. Những dấu hiệu quen thuộc của sự cẩu thả không còn, nên hãy đọc theo một thứ tự giúp tìm ra lỗi đắt giá trước. Xem danh sách file bị thay đổi trước khi xem nội dung: test, cấu hình, lock file và quyền hạn đứng đầu. Rồi so hành vi với ticket, và sau đó mới đọc từng dòng. Hãy đòi bằng chứng thay vì lời cam đoan: lệnh đã chạy, kết quả của nó, ảnh chụp màn hình. Bạn chịu trách nhiệm về thứ bạn merge, dù ai gõ ra nó.',
    },
    {
      type: 'table',
      head: ['Lỗi điển hình', 'Dấu hiệu', 'Điều gì giúp được'],
      rows: [
        ['Test bị nới lỏng, bỏ qua hoặc xoá', 'có file test trong diff, số test ít hơn trước', 'test có sẵn chỉ được đọc, CI so số lượng test'],
        ['Thứ cần kiểm tra bị thay bằng mock', 'test không hề gọi hàm thật', 'cố ý làm hỏng code: test phải đỏ'],
        ['Bịa ra hàm hoặc gói', 'một cái tên bạn không tìm thấy trong tài liệu', 'kiểm tra kiểu và build; chỉ cài gói mới sau khi xem registry'],
        ['Thay đổi quá lớn', 'có những file không liên quan tới ticket', 'nêu giới hạn trong đề bài, làm từng bước nhỏ'],
        ['Lỗi bị nuốt mất', 'một khối catch rỗng, giá trị mặc định thay cho thông báo', 'hỏi xem chuyện gì xảy ra khi lời gọi thất bại'],
        ['Xây lại thứ đã có', 'một hàm tiện ích đã tồn tại dưới tên khác', 'cho nó tìm trước, và nêu tên hàm có sẵn trong đề bài'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Gói bịa ra là một lối vào',
      text: 'Một nghiên cứu trên 576.000 mẫu code của 16 mô hình (USENIX Security 2025) cho thấy ít nhất 5,2% số gói mà các mô hình thương mại gợi ý không hề tồn tại, và 21,7% với các mô hình mở. Nhiều cái tên bịa cứ lặp đi lặp lại. Kẻ tấn công có thể đăng ký một cái tên như thế rồi ngồi chờ. Vì vậy đừng để ai, dù là người hay agent, cài một gói mới mà không kiểm tra tuổi đời, nguồn gốc và người bảo trì, và hãy dùng lock file.',
    },
    { type: 'heading', text: 'Bí mật và giấy phép' },
    {
      type: 'p',
      text: 'Những gì agent đọc đều được gửi tới nhà cung cấp mô hình, và có thể còn nằm lại trong log. Hãy để bí mật ngoài những thư mục nó đọc được, nạp chúng từ kho bí mật lúc chạy, và thay mới mọi khoá đã từng xuất hiện trong context. Làm rõ nhà cung cấp nào, khu vực nào và thời hạn lưu trữ nào áp dụng, trước khi có dữ liệu khách hàng hay code của bên khác tham gia. Về giấy phép có hai câu hỏi. Các gói mà agent thêm vào đều mang theo điều khoản, và một công cụ quét giấy phép trong CI kiểm tra được. Còn code được sinh ra có thể rất giống code đã có; một số nhà cung cấp có bộ lọc hoặc cam kết cho chuyện đó. Ai sở hữu code được sinh ra thì mỗi nước trả lời một khác, nên hãy để bộ phận pháp lý đặt ra một quy tắc chung thay vì để từng lập trình viên tự quyết.',
    },
  ],
  check: [
    {
      question: 'Đề bài nào cho coding agent cơ hội tốt nhất để ra kết quả đúng?',
      options: [
        '“Sửa phần làm tròn trong cửa hàng, nhớ thật cẩn thận và suy nghĩ từng bước.”',
        '“Viết lại module giá theo phong cách hiện đại, để không còn xảy ra lỗi nữa.”',
        '“Làm cho mọi test xanh, bằng cách nào cũng được, hôm nay phải phát hành.”',
        '“19.99 giảm 10% phải ra 17.99. Viết test này trước, rồi sửa `price.ts` tới khi `npm test` đạt, và để yên các test có sẵn.”',
      ],
      answer: 3,
      explanation: 'Nó nêu hành vi bằng ví dụ, bằng chứng bằng một lệnh, và có giới hạn. Agent tự kiểm tra được. “Cẩn thận” không cho nó thứ gì để kiểm tra, còn “bằng cách nào cũng được” là lời mời sửa test.',
    },
    {
      question: 'File hướng dẫn có luật: không ai được sửa thư mục `generated/`. Trong một lượt chạy dài, chuyện đó vẫn xảy ra. Cách khắc phục đáng tin là gì?',
      options: [
        'Nhắc lại luật bằng chữ in hoa và đặt lên trên cùng của file hướng dẫn',
        'Chặn ghi vào thư mục đó, bằng quyền hoặc hook, và cho CI so với một bản sinh mới',
        'Dùng mô hình lớn hơn, vì nó không quên luật nữa kể cả khi lượt chạy dài',
        'Cuối mỗi lượt chạy, hỏi agent xem nó có tuân theo mọi luật hay không',
      ],
      answer: 1,
      explanation: 'File hướng dẫn gây ảnh hưởng chứ không cưỡng chế. Điều không được phép xảy ra cần một cơ chế hoạt động mà không cần tới mô hình. Bước so sánh trong CI còn bắt được cả những thay đổi do con người.',
    },
    {
      question: 'Một agent viết test mới và bản sửa trong cùng một lượt. Test xanh. Còn thiếu điều gì?',
      options: [
        'Không thiếu gì, vì test xanh chứng minh là bug đã được sửa',
        'Độ phủ cao hơn, vì nó cho thấy test này có ý nghĩa',
        'Bằng chứng là test đỏ khi không có bản sửa, và đỏ vì lý do nêu trong ticket',
        'Chạy lại chính test đó lần thứ hai, vì kết quả xanh hay do may rủi',
      ],
      answer: 2,
      explanation: 'Một test chưa từng đỏ có thể chẳng kiểm tra gì cả, chẳng hạn vì nó thay luôn hàm cần kiểm tra. Hãy bỏ bản sửa ra, xem test đỏ, rồi đưa bản sửa trở lại. Độ phủ chỉ đếm những dòng đã chạy.',
    },
    {
      question: 'Ba agent làm việc trong ba worktree của cùng một repository. Test của chúng hỏng một cách ngẫu nhiên, dù từng nhánh chạy riêng thì đạt. Nguyên nhân có khả năng nhất là gì?',
      options: [
        'Chúng dùng chung thứ gì đó nằm ngoài các file, như một cổng hay cơ sở dữ liệu thử nghiệm',
        'Git worktree ghi mọi thay đổi vào tất cả các thư mục cùng một lúc',
        'Ba agent của cùng nhà cung cấp dùng chung một cửa sổ context duy nhất',
        'Một repository chỉ được có một worktree đang chạy test',
      ],
      answer: 0,
      explanation: 'Worktree tách file và nhánh. Tiến trình, cổng, cơ sở dữ liệu và cache thì vẫn chung. Hãy cho mỗi worktree một cổng và một cơ sở dữ liệu riêng, hoặc chạy từng cái trong một container.',
    },
    {
      question: 'Agent đề xuất một gói bạn không biết, tên nghe hợp lý, kèm một ví dụ ngắn. Bạn làm gì trước tiên?',
      options: [
        'Cài nó trong sandbox, vì ở đó không gói nào gây hại được',
        'Hỏi agent xem gói này có tồn tại và có an toàn không',
        'Xem registry: nó có tồn tại không, từ bao giờ, ai bảo trì, mã nguồn ở đâu',
        'Dùng luôn nếu ví dụ biên dịch được, vì gói bịa thì không bao giờ biên dịch được',
      ],
      answer: 2,
      explanation: 'Mô hình có thể bịa tên gói, và kẻ tấn công đăng ký những cái tên hay bị bịa ra. Một gói như thế cài được và biên dịch được bình thường, và đó mới là chỗ nguy hiểm. Agent không trả lời được câu này từ trí nhớ. Registry và repository mã nguồn thì được.',
    },
  ],
};
