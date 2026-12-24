import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Bắt đầu từ câu hỏi' },
    {
      type: 'p',
      text: 'Các toà nhà khác trên lục địa này lo cho một con số được đúng. Toà nhà này nói về đoạn đường cuối cùng, nơi một con số đúng biến thành hình ảnh và ai đó ra quyết định dựa vào nó. Biểu đồ là một câu trả lời, nên hãy viết câu hỏi ra trước, gói trong một câu: “Chi nhánh nào cần chú ý?”, “Giao hàng có đang nhanh hơn không?”. Loại câu hỏi quyết định loại biểu đồ. Nếu chưa viết được câu hỏi thì bạn chưa cần biểu đồ; bạn cần một cuộc trao đổi.',
    },
    {
      type: 'table',
      head: ['Câu hỏi về', 'Bắt đầu với', 'Vì', 'Cẩn thận với'],
      rows: [
        ['**So sánh**: cái nào lớn hơn?', 'Cột hoặc thanh, sắp theo giá trị', 'Mọi cột đều xuất phát từ cùng một vạch', 'Trục không bắt đầu từ 0'],
        ['**Xu hướng**: đang thay đổi ra sao?', 'Đường, thời gian đi từ trái sang phải', 'Độ dốc chính là mức thay đổi', 'Kỳ cuối cùng chưa kết thúc'],
        ['**Phân bố**: các giá trị trải ra thế nào?', 'Histogram; box plot khi có nhiều nhóm', 'Thấy được hình dạng, khoảng trống và phần đuôi', 'Một số trung bình đứng thay cho tất cả'],
        ['**Phần trong tổng thể**: chiếm bao nhiêu?', 'Một thanh chồng, hoặc các thanh phần trăm đã sắp thứ tự', 'Các tỉ trọng của cùng một tổng nằm cạnh nhau', 'Pie có hơn hai, ba lát'],
        ['**Quan hệ**: hai thứ có đi cùng nhau không?', 'Scatter plot', 'Mỗi chấm là một cửa hàng, một ngày, một đơn hàng', 'Đọc nó thành nguyên nhân và kết quả'],
      ],
    },
    {
      type: 'p',
      text: 'Nhiều khi chỉ một con số là đủ. “Doanh thu tuần trước: 222 triệu VND, giảm 0,9%” không cần biểu đồ nào. Còn khi người ta cần tra giá trị chính xác thì câu trả lời đúng là một cái bảng.',
    },
    { type: 'heading', text: 'Mắt đọc tốt những gì' },
    {
      type: 'p',
      text: 'Năm 1984, William Cleveland và Robert McGill đo xem con người đọc con số từ các kiểu hình vẽ khác nhau chính xác đến đâu. Thứ hạng của họ, từ chính xác nhất tới kém nhất:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Vị trí trên một thang chung**: chấm, đường, và các cột có chung đường gốc.',
        '**Vị trí trên các thang giống nhau nhưng không thẳng hàng**: small multiples, tức cùng một biểu đồ nhỏ lặp lại cho từng nhóm.',
        '**Độ dài, hướng và góc**: các đoạn giữa của cột chồng, độ dốc của đường, các lát của pie.',
        '**Diện tích**: bong bóng và treemap.',
        '**Thể tích và độ cong**: mọi thứ 3D.',
        '**Độ đậm nhạt và độ bão hoà màu**: heat map.',
      ],
    },
    {
      type: 'p',
      text: 'Đó là lý do các thanh đã sắp thứ tự thắng pie: 24% và 27% rất dễ so khi là thanh, còn khi là lát bánh thì gần như chịu. Đó cũng là lý do chỉ có đoạn dưới cùng của cột chồng là theo dõi được qua thời gian: các đoạn khác lơ lửng ở độ cao khác nhau trong từng cột. Các nghiên cứu sau này cho thấy khoảng cách giữa các bậc thường nhỏ và còn tuỳ việc cần đọc, nên hãy coi thứ hạng này là lựa chọn mặc định chứ không phải định luật. Heat map vẫn là cách tốt nhất để hiển thị 24 giờ × 7 ngày, miễn là không ai phải đọc giá trị chính xác từ nó.',
    },
    { type: 'heading', text: 'Những trục biết phóng đại' },
    {
      type: 'p',
      text: 'Cột nói lên giá trị bằng độ dài. Cắt bỏ phần dưới của trục thì độ dài không còn khớp với con số nữa. **Lie factor** của Edward Tufte đo mức sai lệch đó: độ lớn của thay đổi trên hình chia cho độ lớn của thay đổi trong dữ liệu. Tufte coi giá trị trên 1,05 hoặc dưới 0,95 là méo mó đáng kể. Với hai cột trên một trục bắt đầu từ `b`, công thức rút gọn thành `first / (first - b)`.',
    },
    {
      type: 'code',
      title: 'Doanh thu theo quý, triệu VND: vẫn hai con số đó',
      code: `trục từ 2560                        lie factor 52.2
Q1 2610 |███████████
Q2 2688 |█████████████████████████████

trục từ 0                           lie factor 1.0
Q1 2610 |███████████████████████████████
Q2 2688 |████████████████████████████████`,
    },
    {
      type: 'p',
      text: 'Dữ liệu tăng 3,0%, còn hình đầu tiên tăng 156%. Chẳng cần ai cố ý: phần mềm bảng tính tự co trục cho sát dữ liệu khi các giá trị gần nhau. Vì vậy, với biểu đồ cột, hãy tự đặt trục bắt đầu từ 0. Đường và chấm được đọc theo vị trí chứ không theo độ dài, nên trục của chúng **có thể** bắt đầu cao hơn; hãy ghi số rõ ràng, và đừng kéo một dao động 1% ra hết chiều cao của hình. Còn hai cách phóng đại nữa:',
    },
    {
      type: 'list',
      items: [
        '**Diện tích và chiều sâu.** Tăng gấp đôi chiều cao một biểu tượng thì chiều rộng cũng gấp đôi: giá trị gấp hai, diện tích gấp bốn. Ở dạng 3D thì thể tích gấp tám, và phối cảnh khiến lát gần nhất trông to nhất.',
        '**Hai trục giá trị.** Hai đường cắt nhau ở đâu, đường nào trông dốc hơn, chỉ phụ thuộc vào giới hạn mà ai đó đã chọn cho trục thứ hai. Hãy vẽ tỉ lệ giữa hai chuỗi số, hoặc đặt hai biểu đồ trên dưới, chung trục thời gian.',
      ],
    },
    { type: 'heading', text: 'Thời gian gây hiểu lầm' },
    {
      type: 'list',
      items: [
        '**Kỳ chưa kết thúc.** Vào ngày 12, cột của tháng này mới có 11 ngày và trông như một cú sụp. Hãy bỏ nó ra, vẽ khác đi kèm ghi chú, hoặc so với đúng số ngày đó của kỳ trước.',
        '**Tổng luỹ kế.** Đường luỹ kế của doanh thu không bao giờ đi xuống. Nó hợp để xem tiến độ so với mục tiêu và sai khi hỏi “tình hình đang ra sao?”.',
        '**Các khoảng dài ngắn khác nhau.** “Tháng 6, tháng 7, tuần trước” vẽ thành ba cột ngang hàng là đem 30 ngày so với 7. Hãy dùng các kỳ bằng nhau hoặc hiển thị mức trung bình mỗi ngày. Các tháng cũng khác nhau: tháng 2 ngắn hơn tháng 1 khoảng 10%.',
        '**Điểm bắt đầu tiện lợi.** Một xu hướng khởi đầu từ ngày thấp nhất trong năm thì lúc nào cũng đi lên. Hãy hiển thị đủ lịch sử của một mùa, và nói rõ vì sao biểu đồ bắt đầu từ đó.',
      ],
    },
    { type: 'heading', text: 'Số trung bình che giấu điều gì' },
    {
      type: 'code',
      title: '1.000 lượt giao, theo số ngày từ lúc thanh toán tới lúc nhận: trung bình 2,85 ngày',
      code: `1d 420 |██████████████████████████████
2d 180 |█████████████
3d  30 |██
4d  40 |███
5d 190 |██████████████
6d 110 |████████
7d  30 |██`,
    },
    {
      type: 'p',
      text: 'Chỉ 30 trong 1.000 đơn này mất đúng ba ngày. Có hai nhóm, nội thành và đường dài, còn giá trị trung bình rơi vào khoảng trống ở giữa. Hãy xem histogram trước khi chọn cách tóm tắt. Với những giá trị lệch như thời gian giao hàng, thời gian phản hồi hay giá trị đơn hàng, hãy báo cáo **trung vị** (2 ngày: một nửa số đơn đã tới) cùng một **phân vị** cao (phân vị 90 là 6 ngày: ít nhất một phần mười số khách phải chờ chừng đó hoặc lâu hơn).',
    },
    {
      type: 'p',
      text: 'Trung bình của nhiều nhóm thậm chí có thể chỉ sai hướng. Một cửa hàng thiết kế lại trang thanh toán. Hãy so bốn tuần trước với bốn tuần sau:',
    },
    {
      type: 'table',
      head: ['', 'Lượt truy cập trước', 'Chuyển đổi trước', 'Lượt truy cập sau', 'Chuyển đổi sau'],
      rows: [
        ['Mobile', '4.000', '2,0%', '9.000', '2,4%'],
        ['Desktop', '6.000', '5,0%', '3.000', '5,6%'],
        ['**Tất cả**', '10.000', '**3,8%**', '12.000', '**3,2%**'],
      ],
    },
    {
      type: 'p',
      text: 'Cả hai thiết bị đều tốt lên mà con số tổng lại giảm. Đây là **nghịch lý Simpson**: cơ cấu dịch về phía mobile, vốn chuyển đổi thấp hơn ở cả hai giai đoạn. Không con số nào sai cả. Con số tổng trả lời “bao nhiêu lượt truy cập thành đơn?”, còn từng dòng trả lời “trên mỗi thiết bị, trang có tốt lên không?”. Trước khi giải thích một thay đổi ở con số tổng, hãy tách nó theo dimension dễ dịch chuyển nhất: thiết bị, kênh, vùng, khách mới và khách cũ.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Đừng bao giờ lấy trung bình của các số trung bình',
      text: 'Trung bình cộng của hai tỉ lệ đi từ 3,5% lên 4,0%, không khớp với câu trả lời nào ở trên, vì nó coi 3.000 lượt truy cập nặng ngang 9.000 lượt. Tỉ lệ phải được **tính lại ở đúng grain mà bạn hiển thị**: `SUM(orders) / SUM(visits)` cho chính dòng đó, tháng đó, tổng đó. Số đếm distinct cũng vướng vấn đề này. Một khách mua hàng trong năm ngày khác nhau vẫn chỉ là một khách của tháng, nên không thể cộng số khách distinct theo ngày để ra con số của tháng.',
    },
    { type: 'heading', text: 'Một metric, một định nghĩa' },
    {
      type: 'terms',
      items: [
        { term: 'Metric', definition: 'Một con số đi kèm quy tắc: tổng hợp cái gì, bằng cách nào, và những dòng nào được tính. “Doanh thu” chưa phải là metric cho tới khi bạn nói rõ có tính đơn huỷ, VAT và phí giao hàng hay không.' },
        { term: 'Dimension', definition: 'Thứ dùng để tách hoặc lọc một metric: tháng, chi nhánh, thiết bị, kênh.' },
        { term: 'Semantic layer', definition: 'Một nơi duy nhất, nằm giữa warehouse và các dashboard, lưu những quy tắc đó và viết ra SQL. Ví dụ: dbt với MetricFlow, LookML trong Looker, Cube, và semantic model của Power BI.' },
      ],
    },
    {
      type: 'p',
      text: 'Khi không có định nghĩa chung, dashboard nào cũng mang câu SQL riêng cho “doanh thu”, và các bản sao cứ lệch dần nhau sau mỗi lần sửa. Với semantic layer, dashboard hỏi một metric ở một grain, và nhận về câu SQL luôn áp dụng cùng một quy tắc. Tỉ lệ được lưu thành tử số và mẫu số, rồi chia ở bước cuối cùng, đúng tại grain được hỏi.',
    },
    {
      type: 'code',
      title: 'models/marts/orders.yml (dbt v1.12 trở lên)',
      code: `models:
  - name: orders
    semantic_model:
      enabled: true
    agg_time_dimension: ordered_at
    columns:
      - name: order_id
        entity: {name: order, type: primary}
      - name: ordered_at
        granularity: day
        dimension: {type: time}
      - name: status
        dimension: {type: categorical}
      - name: branch
        dimension: {type: categorical}
    metrics:
      - name: revenue
        label: Revenue
        type: simple
        agg: sum
        expr: amount
        filter: "{{ Dimension('order__status') }} = 'paid'"
      - name: paid_orders
        label: Paid orders
        type: simple
        agg: count
        expr: order_id
        filter: "{{ Dimension('order__status') }} = 'paid'"
      - name: average_order_value
        label: Average order value
        type: ratio
        numerator: revenue
        denominator: paid_orders

# $ mf query --metrics average_order_value --group-by metric_time__month,order__branch`,
    },
    {
      type: 'p',
      text: 'Khi hai dashboard lệch nhau, đừng bắt đầu bằng câu hỏi số của ai trông hợp lý hơn. Hãy đặt hai bên cạnh nhau và so theo thứ tự này:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Định nghĩa**: hai bên có hiểu cùng một nghĩa cho cái từ nằm trên tiêu đề không?',
        '**Điều kiện lọc**: trạng thái, tài khoản test, đơn hoàn tiền, kênh.',
        '**Grain**: mỗi dòng đang đếm cái gì, và có thứ gì không cộng được mà lại đang bị cộng không?',
        '**Khoảng thời gian**: tháng dương lịch hay 30 ngày gần nhất, và theo múi giờ nào?',
        '**Độ mới**: mỗi bên được làm mới lúc nào, và có dữ liệu tới dòng nào?',
      ],
    },
    { type: 'heading', text: 'Một dashboard trả lời một câu hỏi' },
    {
      type: 'list',
      items: [
        'Lấy câu hỏi làm tiêu đề và đưa câu trả lời lên đầu: con số, nó được so với cái gì, và biểu đồ giải thích nó.',
        'Với từng ô, hãy hỏi: “nếu con số này thay đổi, chúng ta sẽ làm gì khác đi?”. Nếu câu trả lời là không gì cả, hãy xoá ô đó.',
        'Hai nhóm người đọc cần hai dashboard. Ban lãnh đạo muốn xem cả quý; quản lý chi nhánh muốn xem hôm qua.',
        'Ghi ngay trên trang dữ liệu được làm mới lúc nào, bao gồm những ngày nào, và định nghĩa nằm ở đâu.',
        'Viết ra phát hiện chứ đừng viết chủ đề: “TP.HCM đã giảm bốn tuần liên tiếp” thay vì “Doanh thu theo chi nhánh”.',
      ],
    },
    { type: 'heading', text: 'Biểu đồ mà ai cũng đọc được' },
    {
      type: 'p',
      text: 'Khoảng 8% nam giới gốc Âu, và 4% đến 6,5% nam giới người Trung Quốc và Nhật Bản, bị mù màu đỏ-lục, trong khi ở nữ giới con số này chưa tới 1%. Trong một buổi họp có mười người đàn ông, rất có thể có một người không dùng được chú giải xanh đỏ. WCAG 2.2, tiêu chuẩn về khả năng tiếp cận cho web, có ba quy định áp dụng được cho biểu đồ:',
    },
    {
      type: 'table',
      head: ['Tiêu chí', 'Mức', 'Với biểu đồ, nghĩa là'],
      rows: [
        ['1.4.1 Use of Color', 'A', 'Màu không bao giờ là cách duy nhất để phân biệt: hãy thêm tên, kiểu nét hoặc ký hiệu'],
        ['1.4.3 Contrast (Minimum)', 'AA', 'Nhãn chữ có độ tương phản tối thiểu 4,5:1 với nền, 3:1 nếu chữ lớn'],
        ['1.4.11 Non-text Contrast', 'AA', 'Đường, cột và lát cần thiết để hiểu biểu đồ có tối thiểu 3:1'],
      ],
    },
    {
      type: 'p',
      text: 'Bảng màu Okabe-Ito được thiết kế để người mù màu vẫn phân biệt được, và là một lựa chọn mặc định tốt. Nhưng phân biệt được chưa có nghĩa là đủ tương phản: trên nền trắng, màu xanh dương (5,19:1), đỏ cam (3,87:1) và lục lam (3,42:1) của nó đạt mức 3:1, còn cam, xanh da trời và vàng thì không. Bước hữu ích nhất lại chẳng cần bảng màu nào: viết tên ngay cạnh từng đường rồi xoá chú giải. Sau đó hãy in thử biểu đồ ra giấy đen trắng.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Biểu đồ được vẽ bằng ký tự, nên cột bị làm tròn theo từng ô và đường được xoay ngang. Dữ liệu doanh thu được cố ý làm cho đều đặn: với dữ liệu thật, trước khi công bố một thay đổi, hãy hỏi xem nó có lớn hơn mức dao động bình thường giữa các tuần hay không. Mù màu chỉ được mô phỏng cho một loại, deuteranopia, ở mức nặng nhất. Quy tắc trục tự động của Excel là quy tắc Microsoft công bố cho các phiên bản cũ. Dashboard cho người trực hệ thống, với cảnh báo và mức dịch vụ, có những quy tắc riêng và không được bàn ở đây.',
    },
  ],
  check: [
    {
      question: 'Hai cột thể hiện 50 và 52 trên một trục bắt đầu từ 48. Lie factor là bao nhiêu?',
      options: ['1,04', '2', '25', '100'],
      answer: 2,
      explanation: 'Dữ liệu tăng 2/50 = 4%. Hai cột dài 2 và 4 đơn vị, nên hình vẽ tăng 100%. 100 / 4 = 25. Công thức rút gọn cho cùng kết quả: 50 / (50 - 48) = 25.',
    },
    {
      question: 'Cứ thứ Tư là biểu đồ doanh thu theo tuần kết thúc bằng một cú giảm mạnh, và đến thứ Hai thì cú giảm đó biến mất. Cách sửa nào tốt nhất?',
      options: ['Cho trục bắt đầu cao hơn để cú giảm trông nhỏ đi', 'Chỉ hiển thị các tuần trọn vẹn, hoặc đánh dấu tuần hiện tại là chưa xong', 'Chuyển sang tổng luỹ kế, vì nó không giảm', 'Lấy trung bình hai tuần gần nhất'],
      answer: 1,
      explanation: 'Vào thứ Tư, tuần hiện tại mới có hai ngày trọn vẹn. Không thể so nó với bảy ngày. Tổng luỹ kế xoá được cú giảm này bằng cách giấu đi mọi cú giảm, kể cả những cú giảm thật.',
    },
    {
      question: 'Cửa hàng A giao đúng hẹn 90 trên 100 đơn, cửa hàng B 10 trên 20. Dòng “tất cả cửa hàng” nên hiện con số nào?',
      options: ['70%, trung bình của 90% và 50%', '83,3%, tức 100 trên 120', '140%, tức là tổng', 'Không hiện gì: không thể hiển thị tỉ lệ cho nhiều cửa hàng'],
      answer: 1,
      explanation: 'Hãy tính lại tỉ lệ ở đúng grain của dòng đó: (90 + 10) / (100 + 20) = 83,3%. Trung bình của hai phần trăm cho cửa hàng B, vốn chỉ có một phần sáu số đơn, tới một nửa trọng số.',
    },
    {
      question: 'Tỉ lệ chuyển đổi tăng trên mobile và tăng trên desktop, nhưng tỉ lệ chung lại giảm. Cách giải thích nào hợp lý nhất?',
      options: ['Một trong ba câu query có lỗi, vì chuyện này không thể xảy ra', 'Con số chung bị làm tròn sai', 'Lượt truy cập bị đếm hai lần', 'Nhóm chuyển đổi thấp hơn giờ chiếm phần lớn hơn trong số lượt truy cập'],
      answer: 3,
      explanation: 'Tỉ lệ chung là trung bình có trọng số theo lượt truy cập. Khi trọng số dịch về phía tỉ lệ thấp, con số chung có thể giảm dù tỉ lệ nào cũng tăng: đó là nghịch lý Simpson. Hãy xem số lượt truy cập của từng nhóm bên cạnh các tỉ lệ.',
    },
    {
      question: 'Một biểu đồ đường phân biệt ba chi nhánh bằng đường xanh lục, vàng và đỏ kèm chú giải. Chỉ một thay đổi nào giúp người mù màu nhiều nhất?',
      options: ['Viết tên từng chi nhánh ở cuối đường của nó', 'Dùng màu sáng hơn', 'Thêm một chú giải nữa bên dưới biểu đồ', 'Đổi biểu đồ thành pie'],
      answer: 0,
      explanation: 'Khi tên nằm ngay trên đường thì không còn cần tới màu nữa. Màu sáng hơn thường làm giảm độ tương phản trên nền trắng, còn chú giải thì vẫn phải đối chiếu bằng màu.',
    },
  ],
};
