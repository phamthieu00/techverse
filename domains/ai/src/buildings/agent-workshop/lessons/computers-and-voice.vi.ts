import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Agent ngồi trước màn hình' },
    {
      type: 'p',
      text: 'Nhiều phần mềm không có giao diện cho chương trình, chỉ có giao diện cho con người. Agent cũng dùng được loại này. Trong một vòng lặp, nó nhận trạng thái màn hình, chọn một hành động như nhấp chuột, gõ chữ hay nhấn phím, rồi nhận trạng thái mới. Nhờ vậy gần như thứ gì cũng với tới được, và đó cũng là con đường chậm nhất, dễ hỏng nhất. Nếu có API, có chức năng xuất dữ liệu hay dòng lệnh, hãy dùng chúng. Màn hình dành cho phần còn lại.',
    },
    {
      type: 'table',
      head: ['', 'Ảnh chụp màn hình', 'Cây accessibility'],
      rows: [
        ['Mô hình nhận gì', 'điểm ảnh, và trả lời bằng toạ độ', 'vai trò, tên và trạng thái dưới dạng văn bản, mỗi phần tử có một mã tham chiếu'],
        ['Dùng được cho', 'mọi thứ nhìn thấy được, kể cả hình vẽ và máy từ xa', 'trang web và chương trình có gắn nhãn cho phần tử'],
        ['Kích thước', 'thường 1.000 tới 2.000 token mỗi ảnh', 'từ vài trăm tới nhiều nghìn token, tuỳ trang'],
        ['Hỏng khi', 'phần tử quá nhỏ, ảnh bị co giãn, hoặc có thứ đang chuyển động', 'phần tử không có tên, hoặc nội dung được vẽ trên canvas'],
        ['Lỗi điển hình', 'nhấp lệch sang bên cạnh', 'dùng mã tham chiếu từ một bản chụp cũ không còn tồn tại'],
      ],
    },
    {
      type: 'p',
      text: 'Cây accessibility (cây trợ năng) là cấu trúc mà trình duyệt và hệ điều hành dựng lên cho trình đọc màn hình. Một trang mà người dùng trình đọc màn hình thao tác tốt cũng là một trang mà agent thao tác tốt. Nhiều công cụ kết hợp cả hai: cây để tìm và nhấp, ảnh để kiểm tra kết quả.',
    },
    {
      type: 'code',
      title: 'Một biểu mẫu 30 bước, tính cụ thể',
      code: `thời gian 30 × (3 s mô hình + 1.5 s trang)            = 135 s
khả năng  mỗi bước đúng 98 trên 100 lần: 0.98^30      =  55%
token     1,500 mỗi ảnh, giữ mọi ảnh trong lịch sử
          1,500 × (1 + 2 + … + 30)                    = 697,500
          chỉ giữ ba ảnh gần nhất                     = 130,500

Một lời gọi API cho cùng việc đó: khoảng một giây, một bước.`,
    },
    {
      type: 'p',
      text: 'Các con số cho thấy nên bắt đầu từ đâu. Bớt bước thì lợi cả hai đường, nên hãy mở thẳng địa chỉ đúng thay vì nhấp qua từng menu, và điền cả biểu mẫu trong một hành động nếu công cụ cho phép. Sau mỗi hành động quan trọng, agent phải nhìn xem nó có tác dụng không, vì mô hình hay mặc định là đã thành công. Hãy chờ một trạng thái (“nút đã bấm được”) chứ đừng chờ một số giây.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Một trang web là văn bản từ bên ngoài, có kèm nút bấm',
      text: 'Bất cứ thứ gì trên màn hình cũng có thể chứa chỉ dẫn nhắm vào agent, mà agent thì đang đăng nhập dưới tên một ai đó. Hãy cho nó một máy riêng hoặc một hồ sơ trình duyệt riêng không có phiên đăng nhập của bạn, một danh sách tên miền được phép, và một tài khoản ít quyền. Thanh toán, gửi tin cho người khác, xoá dữ liệu và đồng ý điều khoản cần một người xác nhận đúng hành động cụ thể đó.',
    },
    { type: 'heading', text: 'Giọng nói: ngân sách tính bằng mili giây' },
    {
      type: 'p',
      text: 'Khi người nói chuyện với người, khoảng lặng giữa hai lượt nói thường chỉ khoảng 200 mili giây. Khoảng đó ngắn hơn thời gian cần để nghĩ ra một câu: ta chuẩn bị câu trả lời ngay khi người kia còn đang nói. Một voice agent (agent giọng nói) ghép từ ba phần, chuyển giọng nói thành văn bản, mô hình ngôn ngữ và chuyển văn bản thành giọng nói, phải nhét tất cả vào khoảng lặng ấy. Điều đáng kể là thời gian từ từ cuối cùng của người dùng tới âm thanh đầu tiên của câu trả lời.',
    },
    {
      type: 'code',
      title: 'Từ lời cuối cùng tới âm thanh đầu tiên',
      code: `chờ im lặng, để chắc là người dùng đã nói xong          500 ms
phần cuối của bản chép lời                                150
mô hình ngôn ngữ, token đầu tiên                          400
phần còn lại của vế đầu, 15 token với tốc độ 60 mỗi giây  250
tổng hợp giọng nói, âm thanh đầu tiên                     150
mạng và bộ đệm phát                                       150
                                                        ------
                                                        1,600 ms

Đây là các giá trị ví dụ. Hãy tự đo, từng phần một.`,
    },
    {
      type: 'p',
      text: 'Các phần phải gối lên nhau: tổng hợp giọng nói bắt đầu ngay với vế câu đầu tiên, không đợi cả câu trả lời. Khoản lớn nhất không phải là mô hình mà là việc chờ. **Voice activity detection** (phát hiện có tiếng nói) quyết định dựa vào âm lượng và thời gian: im lặng đủ bấy nhiêu mili giây thì coi như người dùng đã nói xong. Với 300 ms, nó cắt lời những người đang suy nghĩ; với 800 ms, câu trả lời nào cũng có vẻ chậm. Cách phát hiện **theo ngữ nghĩa** xét cả nội dung đã nói, chờ lâu hơn sau “số của tôi là…” và chờ ngắn hơn sau một câu hỏi trọn vẹn. Nếu phải chạy một công cụ, hãy để agent nói ra trước khi bắt đầu, nếu không khoảng im lặng sẽ bị hiểu là mất kết nối.',
    },
    {
      type: 'p',
      text: 'Mô hình nhận âm thanh và trả thẳng âm thanh thì bỏ được các khâu bàn giao, và giữ được giọng điệu lẫn sự ngập ngừng. Đổi lại, văn bản không còn là một khâu riêng để bạn kiểm tra, lọc và ghi log. Dù chọn cách nào, hãy đọc lại cho người dùng nghe những gì bắt buộc phải đúng. Tên riêng, số tiền và chữ số bị nghe nhầm nhiều hơn mọi thứ khác.',
    },
    {
      type: 'sequence',
      title: 'Barge-in: người dùng ngắt lời',
      actors: ['Người dùng', 'Code của bạn', 'Mô hình'],
      messages: [
        { from: 2, to: 1, label: 'cả câu trả lời', note: 'dài 12 giây, sinh trong 2' },
        { from: 1, to: 0, label: '“Hàng rời kho thứ Hai, …”', note: 'bắt đầu phát' },
        { from: 0, to: 1, label: '“Khoan, không phải thứ Hai!”', note: 'sau khi phát được 3,2 giây' },
        { from: 1, to: 1, label: 'dừng phát', note: 'và xoá bộ đệm' },
        { from: 1, to: 2, label: 'lịch sử: 3,2 giây đã nói', note: 'chỉ phần đã được nghe' },
      ],
    },
    {
      type: 'p',
      text: 'Thông điệp cuối cùng là thứ hay bị quên. Giọng nói được sinh ra nhanh hơn được phát, nên mô hình đã xong từ lâu một câu trả lời mà người dùng mới nghe được một phần tư. Nếu cả câu trả lời nằm lại trong lịch sử, mô hình tin là mọi thứ đã được nói ra, và nhắc tới một ngày giao hàng mà chưa ai nghe thấy. Hãy cắt lịch sử ở đúng chỗ việc phát dừng lại. Và hãy bảo đảm agent không nghe thấy chính mình: không có khử tiếng vọng, nó sẽ tự ngắt lời mình.',
    },
    { type: 'heading', text: 'Agent chạy khi không ai theo dõi' },
    {
      type: 'list',
      items: [
        'Một lượt chạy theo lịch có thể khởi động hai lần hoặc chồng lên lượt trước. Hãy dùng khoá, cho mỗi lượt một id, và làm cho mọi hành động lặp lại được mà không gây tác động lần thứ hai.',
        'Trạng thái phải nằm ngoài tiến trình: việc gì đã xong, việc gì tiếp theo, đã quyết định điều gì. Trung tâm Điều khiển Agent nói về checkpoint và ghi chú.',
        'Đặt giới hạn từ trước, về số bước, tiền và thời gian, và quyết định sẽ làm gì khi chạm giới hạn: dừng kèm báo cáo, không phải chỉ dừng.',
        'Im lặng là kết quả nguy hiểm nhất. Hãy để mỗi lượt chạy báo rằng nó đã kết thúc, và phát cảnh báo khi không thấy báo cáo.',
        'Sau một sự cố, hãy quyết định có chủ ý: chạy bù những lượt đã lỡ, hay chạy tiếp từ lượt sau. Mười báo cáo hằng ngày cùng lúc không giúp được ai.',
      ],
    },
    { type: 'heading', text: 'Con người trong vòng lặp' },
    {
      type: 'p',
      text: 'Hãy hỏi con người ở những chỗ hành động không hoàn tác được, tốn kém, hoặc chính agent không chắc chắn. Câu hỏi phải trả lời được: chính xác điều gì sẽ xảy ra, vì sao, có những lựa chọn nào khác, và cần câu trả lời trước lúc nào. “Tôi làm tiếp được không?” không phải là câu hỏi như thế. Hãy đếm xem con người từ chối bao nhiêu lần. Nếu trong năm trăm lần duyệt không có lần nào bị từ chối thì không còn ai đọc nữa. Khi đó hãy hỏi ít đi và hỏi đúng chuyện, phần còn lại thì kiểm tra theo mẫu.',
    },
    { type: 'heading', text: 'Agent nói chuyện với agent' },
    {
      type: 'p',
      text: 'Bến MCP nối agent với công cụ: lời gọi đi vào, kết quả trả về. Một agent khác là kiểu đối tác khác. Nó làm việc trong vài phút hay vài ngày, có câu hỏi của riêng nó, và thuộc về một nhóm hay công ty khác không để lộ bên trong. **Giao thức A2A** (Agent2Agent, do Linux Foundation quản lý, phiên bản 1.0) mô tả trường hợp này. Một **agent card** bằng JSON cho biết agent là ai, làm được gì, liên lạc ở đâu và đăng nhập thế nào. Công việc là một **task** có id và trạng thái: đã gửi, đang làm, cần thêm thông tin, cần xác thực, hoàn thành, thất bại, bị huỷ hoặc bị từ chối. Kết quả trả về dưới dạng **artifact**. Điều giao thức không giải quyết là lòng tin. Câu trả lời của một agent bên ngoài cũng là đầu vào như mọi đầu vào khác và phải được kiểm tra.',
    },
    { type: 'heading', text: 'Đánh giá agent' },
    {
      type: 'p',
      text: 'Với agent có hai thứ cần nhìn. **Kết quả**: ticket đã giải quyết chưa, đơn hàng đã nằm trong cơ sở dữ liệu chưa, xét theo trạng thái cuối cùng chứ không theo lời agent kể. Và **trajectory** (đường đi): những bước nào dẫn tới đó. Kết quả đúng bằng con đường bị cấm là thất bại, còn kết quả sai sau chín bước tốt trên mười cho bạn biết cần sửa ở đâu. Hãy chấm kết quả bằng code nếu được, và chấp nhận nhiều đường đi khác nhau, vì một danh sách bước cố định sẽ phạt cả những lời giải hay.',
    },
    {
      type: 'p',
      text: 'Cùng một agent cho kết quả khác nhau trên cùng một việc. Vì vậy hãy chạy mỗi việc nhiều lần. **pass@k** là khả năng có ít nhất một trong k lần thành công, hợp khi có người chọn ra bản nháp tốt nhất. **pass^k** là khả năng cả k lần đều thành công, hợp khi khách hàng trông cậy vào nó. Trong bài báo τ-bench (2024), nơi giới thiệu pass^k, agent tốt nhất giải được khoảng 61% số việc bán lẻ trong một lần thử, và dưới 25% nếu đòi cả tám lần đều đúng.',
    },
    {
      type: 'code',
      title: 'Hai agent cùng trung bình 60%, mười việc',
      code: `agent A   việc nào cũng thành công với khả năng 0.6
agent B   sáu việc luôn thành công, bốn việc không bao giờ

            một lần thử   pass@3             pass^3
agent A       60%         1 − 0.4³ = 94%     0.6³ = 22%
agent B       60%         60%                60%

Ước lượng từ 8 lần thử một việc, trong đó 6 lần thành công:
pass^3 = C(6,3) / C(8,3) = 20 / 56 = 36%       pass@3 = 1 − 0 / 56 = 100%`,
    },
    {
      type: 'p',
      text: 'Agent B dễ cải thiện hơn và dễ đưa cho khách hơn, vì bạn biết phải giữ bốn việc nào tránh xa nó. Chỉ nhìn trung bình thì không thấy điều đó, nên hãy báo cáo theo từng việc. Đặt chi phí bên cạnh, dưới dạng **chi phí cho mỗi việc giải quyết được**: một lượt chạy giá $0,12 thành công 60% thì tốn $0,20 cho mỗi lời giải, một lượt $0,30 thành công 95% thì tốn $0,32. Nếu mỗi thất bại gây ra $4 công sức cho con người thì thứ tự đảo lại: $0,12 + 0,4 × $4 = $1,72 so với $0,30 + 0,05 × $4 = $0,50 cho mỗi việc.',
    },
  ],
  check: [
    {
      question: 'Một agent thao tác biểu mẫu web nhấp trượt ra ngoài nút sau khi bố cục thay đổi. Thay đổi nào chống kiểu lỗi này tốt nhất?',
      options: [
        'Cho nó gọi phần tử qua cây accessibility theo vai trò và tên, và kiểm tra trạng thái sau khi nhấp',
        'Gửi mỗi ảnh chụp màn hình hai lần để mô hình so sánh được toạ độ',
        'Chờ thêm năm giây trước mỗi lần nhấp để trang tải xong hẳn',
        'Giữ mọi ảnh chụp cũ trong lịch sử để nó nhớ được vị trí trước đây',
      ],
      answer: 0,
      explanation: 'Toạ độ đổi theo từng bố cục, vai trò và tên thì thường không. Việc nhìn lại trạng thái sau đó bắt được những gì vẫn còn sai. Thời gian chờ cố định làm bước nào cũng chậm đi, còn ảnh cũ tốn token và cho thấy thứ không còn tồn tại.',
    },
    {
      question: 'Người dùng một voice agent phàn nàn là trả lời chậm. Từ lời cuối cùng tới âm thanh đầu tiên mất 1,9 giây. Bạn bắt đầu từ đâu?',
      options: [
        'Từ một giọng đọc nhanh hơn, vì như vậy câu trả lời ngắn đi',
        'Từ một mô hình ngôn ngữ lớn hơn, vì nó cần ít từ hơn để trả lời',
        'Từ việc đo từng phần, kể cả thời gian chờ im lặng, và cho các khâu gối lên nhau',
        'Từ việc chờ lâu hơn trước khi coi là hết lượt nói, để bản chép lời tốt hơn',
      ],
      answer: 2,
      explanation: 'Con số tổng che mất nguyên nhân. Thời gian chờ để phát hiện hết lượt nói thường là khoản lớn nhất, và khâu nào phải đợi trọn vẹn đầu ra của khâu trước là khoản thứ hai. Chờ lâu hơn cải thiện bản chép lời đôi chút và làm chính lời phàn nàn này nặng thêm.',
    },
    {
      question: 'Người dùng ngắt lời một voice agent. Sau đó nó nhắc tới một ngày giao hàng mà người dùng chưa hề nghe thấy. Sai ở đâu?',
      options: [
        'Khâu nhận dạng giọng nói nghe nhầm ngày và chép thành ngày khác',
        'Temperature quá cao nên mô hình tự bịa ra một ngày',
        'Ngưỡng im lặng quá ngắn nên người dùng bị cắt lời',
        'Lịch sử chứa cả câu trả lời đã sinh ra, thay vì chỉ phần đã được phát',
      ],
      answer: 3,
      explanation: 'Giọng nói được sinh ra nhanh hơn được phát. Nếu không cắt lịch sử ở chỗ bị ngắt, mọi thứ đã sinh ra đều được coi là đã nói. Hãy dừng phát, xoá bộ đệm, rút lịch sử về đúng phần đã được nghe.',
    },
    {
      question: 'Hai agent cùng giải được trung bình 60% số lần thử. Khách hàng chỉ thử đúng một lần và trông cậy vào kết quả. Con số nào cho bạn biết nhiều nhất về chuyện đó?',
      options: [
        'pass@8, vì nó cho thấy agent làm được tới đâu trong trường hợp tốt nhất',
        'pass^k theo từng việc, vì nó cho thấy những việc nào lần nào cũng thành công',
        'Số bước trung bình, vì đường đi ngắn thì đáng tin hơn',
        'Tỷ lệ lượt chạy kết thúc mà công cụ không báo lỗi nào',
      ],
      answer: 1,
      explanation: 'pass@k thưởng cho một agent thỉnh thoảng thành công. Đáng tin nghĩa là cùng một việc thì lần nào cũng thành công, và pass^k đo đúng điều đó. Tách theo từng việc, nó còn cho thấy những việc nào chưa nên giao cho agent.',
    },
    {
      question: 'Một agent thanh toán hoá đơn mỗi đêm. Một buổi sáng, 14 hoá đơn đã bị trả hai lần. Log cho thấy hai lượt chạy chồng lên nhau. Điều gì ngăn được chuyện này về lâu dài?',
      options: [
        'Một khoá cho lượt chạy và một id thanh toán cho mỗi hoá đơn, để lệnh lặp lại không có tác động lần hai',
        'Một dòng trong prompt nói rằng không được trả hoá đơn nào hai lần',
        'Khoảng cách lớn hơn giữa hai lượt chạy, để chúng khó chồng lên nhau',
        'Một báo cáo mỗi sáng liệt kê mọi khoản thanh toán trong đêm',
      ],
      answer: 0,
      explanation: 'Khoá ngăn việc chồng nhau, còn id khiến hành động vô hại kể cả khi nó bị lặp lại vì lý do khác. Giãn cách ra chỉ làm chuyện này hiếm đi. Prompt không giúp gì, vì không lượt nào trong hai lượt biết về lượt kia. Báo cáo thì hữu ích, nhưng tới khi tiền đã đi rồi.',
    },
  ],
};
