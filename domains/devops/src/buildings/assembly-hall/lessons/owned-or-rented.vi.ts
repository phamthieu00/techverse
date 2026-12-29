import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Hai cách để có một máy chủ' },
    {
      type: 'p',
      text: 'Bạn có thể mua một máy chủ, hoặc thuê nó theo giây. Chương trình chạy trên đó không nhận ra khác biệt. Mọi thứ xung quanh thì có: ai sửa nó, bạn trả tiền lúc nào, phải chờ bao lâu để có máy thứ hai, và thứ gì sẽ hỏng cùng với nó. Bài này so sánh hai cách mà không chọn bên thắng, vì câu trả lời phụ thuộc vào những con số chỉ mình bạn biết. Đọc xong, bạn sẽ biết đó là những con số nào.',
    },
    { type: 'heading', text: 'Ai làm việc gì' },
    {
      type: 'p',
      text: 'Đi thuê không làm công việc biến mất. Nó chuyển một phần sang nhà cung cấp, nhiều hay ít tuỳ bạn thuê thứ gì. Chữ “Bạn” trong bảng này nghĩa là trong đội phải có người biết làm việc đó, kể cả lúc nửa đêm.',
    },
    {
      type: 'table',
      head: ['Công việc', 'Phòng máy riêng', 'Thuê máy chủ (EC2)', 'Dịch vụ có sẵn (RDS, S3)'],
      rows: [
        ['Toà nhà, điện, làm mát, bảo vệ', 'Bạn, hoặc trung tâm dữ liệu cho bạn thuê tủ rack', 'Nhà cung cấp', 'Nhà cung cấp'],
        ['Máy chủ, ổ đĩa, switch, linh kiện thay thế', 'Bạn', 'Nhà cung cấp', 'Nhà cung cấp'],
        ['Hệ điều hành và các bản vá', 'Bạn', 'Bạn', 'Nhà cung cấp'],
        ['Cài database, failover, chạy sao lưu', 'Bạn', 'Bạn', 'Nhà cung cấp, sau khi bạn đã bật'],
        ['Luật mạng và quyền truy cập', 'Bạn', 'Bạn', 'Bạn'],
        ['Schema, truy vấn, kích cỡ, chi phí', 'Bạn', 'Bạn', 'Bạn'],
        ['Mã nguồn của bạn và dữ liệu của khách', 'Bạn', 'Bạn', 'Bạn'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Ba dòng cuối không bao giờ đổi chủ',
      text: 'Các nhà cung cấp gọi đây là **shared responsibility** (trách nhiệm chia sẻ). Họ chịu trách nhiệm về toà nhà và máy móc. Một bucket mở ra cả thế giới, một khoá nằm trong repository công khai hay một database không có sao lưu là lỗi của bạn, ở bên nào cũng vậy.',
    },
    { type: 'heading', text: 'Mua cho giờ cao điểm, trả theo mức dùng' },
    {
      type: 'p',
      text: 'Máy của bạn được mua cho giờ đông nhất trong năm, và nó vẫn nằm đó trong mọi giờ còn lại. Trên cloud, autoscaler thêm máy vào buổi tối và bớt máy vào ban đêm. Đổi lại, mỗi giờ thuê máy đắt hơn. Với cùng 16 nhân, mô hình của toà nhà này tính ra khoảng 10 USD cho mỗi nhân mỗi tháng nếu máy nằm trong tủ rack của bạn (tiền mua chia cho bốn năm, bảo hành, điện) và khoảng 30 USD nếu đi thuê.',
    },
    {
      type: 'p',
      text: 'Từ đó có một quy tắc hữu ích: nếu chỉ xét riêng cỗ máy, **mua rẻ hơn khi máy bận hơn khoảng một phần ba thời gian**. Một cửa hàng mà giờ trung bình có tải bằng 40% giờ cao điểm thì nằm gần ranh giới đó. Hệ thống tính lương chỉ chạy hai ngày mỗi tháng nằm rất xa phía dưới, còn hệ thống mã hoá video không bao giờ nghỉ nằm rất xa phía trên.',
    },
    {
      type: 'p',
      text: 'Cỗ máy chỉ là một dòng trong hoá đơn. Còn phòng ốc, switch, con người và mọi thứ phải có hai cái, và phần lớn khoản đó tốn như nhau dù có khách hay không. Lấy thiết kế cho 6.000 request mỗi giây rồi chỉ cho 300 request tới. Chi phí mỗi tháng giảm từ 20.900 USD xuống 16.200 USD ở on-premises, và từ 14.100 USD xuống 7.800 USD trên cloud. Không bên nào về 0. Cloud chỉ giảm được sâu hơn.',
    },
    { type: 'heading', text: 'Vài tuần hay vài phút' },
    {
      type: 'table',
      head: ['Bạn cần', 'On-premises', 'Trên cloud'],
      rows: [
        ['Thêm một máy ứng dụng', 'Khoảng 6 tuần: báo giá, đặt hàng, giao hàng, lắp đặt', 'Khoảng 2 phút, không cần tới bạn'],
        ['Một database lớn hơn', 'Khoảng 6 tuần, rồi một lần chuyển có kế hoạch', 'Gián đoạn vài phút trong lúc failover'],
        ['Đường truyền nhanh hơn', 'Khoảng 2 tháng, lâu hơn nếu phải đào đường', 'Không phải đặt gì'],
        ['Nguồn điện dự phòng', 'Khoảng 3 tháng', 'Đã có sẵn'],
        ['Địa điểm thứ hai', 'Từ 4 tháng trở lên', 'Ngay trong ngày, nếu hạ tầng là mã nguồn'],
        ['Bỏ một thứ đi', 'Bán lại, hoặc chờ khấu hao xong', 'Xoá nó, và hoá đơn dừng lại'],
      ],
    },
    {
      type: 'p',
      text: 'Vì vậy on-premises cần dự báo: đợi biểu đồ chuyển đỏ mới đặt hàng là đã trễ sáu tuần. Còn cloud thì cần giới hạn: hạn mức của tài khoản phải được nâng trước ngày trọng đại, và phải có cảnh báo ngân sách, vì một lỗi trong vòng lặp cũng có thể bật cả trăm máy chỉ trong vài phút.',
    },
    { type: 'heading', text: 'Cùng một cửa hàng ở hai bên' },
    {
      type: 'p',
      text: 'Paper Boat ở ba quy mô. Hai thiết kế đều được làm cho cùng một giờ cao điểm: 6.000, 20.000 và 100.000 request mỗi giây. Tiền mua được chia cho 48 tháng, giờ trung bình có 40% tải của giờ cao điểm, một kỹ sư tốn 3.000 USD mỗi tháng, và giá cloud là giá niêm yết.',
    },
    {
      type: 'table',
      head: ['Lượt khách mỗi ngày', '1,2 triệu', '4 triệu', '20 triệu'],
      rows: [
        ['**On-premises**, trước khi chạy', '191.000 USD', '360.000 USD', '1.040.000 USD'],
        ['On-premises, mỗi tháng tính đủ', '20.900 USD', '41.800 USD', '91.600 USD'],
        ['trong đó tiền người', '6.500 USD', '7.900 USD', '11.500 USD'],
        ['Số ngày tới khi sẵn sàng', '90', '90', '120'],
        ['**Cloud**, trước khi chạy', '0 USD', '0 USD', '0 USD'],
        ['Cloud, mỗi tháng tính đủ', '14.100 USD', '29.600 USD', '139.900 USD'],
        ['trong đó tiền người', '2.900 USD', '3.900 USD', '9.200 USD'],
        ['Chịu được, on-premises / cloud (request mỗi giây)', '9.800 / 18.000', '40.000 / 33.000', '187.000 / 190.000'],
      ],
    },
    {
      type: 'list',
      items: [
        '**Quy mô nhỏ nhất trong ba thì rẻ hơn trên cloud.** On-premises, nó cần hai tủ rack, switch, một cặp tường lửa và một người hiểu hết những thứ đó, cho những cỗ máy phần lớn thời gian ngồi không.',
        '**Quy mô lớn nhất thì rẻ hơn ở on-premises.** Phần cố định được chia cho rất nhiều khách, còn giá mỗi nhân và mỗi gigabyte cao hơn của cloud giờ bị tính trên từng người khách. Cái giá phải trả là một khoản mua cả triệu USD và bốn tháng chờ đợi.',
        '**Ở khoảng giữa, giả định quyết định kết quả.** Đổi một giả định là kết quả có thể lật ngược: cam kết một hoặc ba năm làm máy trên cloud rẻ đi đáng kể, lương kỹ sư cao đánh vào bên cần nhiều người hơn, tải đều nghiêng về mua, tải thất thường nghiêng về thuê.',
        '**Có một phần hoá đơn giống hệt nhau.** Ở cột giữa, CDN và WAF tốn khoảng 12.000 USD mỗi tháng cho cả hai bên, vì bên nào cũng phải thuê.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Tin bảng này tới mức nào',
      text: 'Nó đúng về độ lớn, không đúng tới từng USD. Nếu hai bên chênh nhau chưa tới một phần ba, hãy coi như bằng nhau và quyết định theo điều khác: bạn phải thay đổi nhanh tới đâu, bạn tuyển được ai, dữ liệu được phép nằm ở đâu. Bạn có thể tự dựng lại cả hai thiết kế và mỗi lần chỉ đổi một thứ.',
    },
    { type: 'heading', text: 'Điều gây bất ngờ trên cloud' },
    {
      type: 'list',
      items: [
        '**Dữ liệu đi ra.** Dữ liệu đi vào thì miễn phí, đi ra thì tính tiền theo gigabyte. Ở thiết kế giữa, nếu không có CDN thì khoản này khoảng 25.000 USD mỗi tháng. Có CDN thì còn 10.400 USD.',
        '**Dịch vụ tính theo request.** API gateway có sẵn lúc đầu gần như không tốn gì. Với 4 triệu lượt khách mỗi ngày, nó tốn khoảng 5.700 USD mỗi tháng. Ba instance tự chạy gateway tốn 360 USD, cộng với thời gian của người trông coi chúng.',
        '**Dữ liệu giữa các zone.** Ba zone nói chuyện với nhau liên tục, và mỗi gigabyte bị tính ở cả hai chiều: khoảng 3.400 USD mỗi tháng ở thiết kế giữa.',
        '**NAT gateway.** Nó tính tiền theo giờ và theo từng gigabyte đi qua, kể cả dữ liệu tới kho lưu trữ trong cùng region. Gateway endpoint cho S3 thì miễn phí và bỏ được phần đó.',
        '**Log theo dung lượng.** Một thiết lập debug quên tắt có thể tốn hơn cả những máy chủ mà nó theo dõi.',
        '**Những thứ không ai xoá.** Ổ đĩa không gắn với máy nào, snapshot cũ, môi trường thử nghiệm của một dự án đã kết thúc từ mùa xuân.',
      ],
    },
    { type: 'heading', text: 'Điều gây bất ngờ ở on-premises' },
    {
      type: 'list',
      items: [
        '**Những thứ quanh máy chủ.** Switch và cáp cho ba tủ rack: 36.000 USD. Bộ lưu điện và máy phát: 55.000 USD. Cả hai đều phải có trước người khách đầu tiên.',
        '**Bảo hành và linh kiện.** Mỗi năm khoảng một phần mười tiền mua, tức 3.000 USD mỗi tháng ở thiết kế giữa. Không có nó, bạn ngồi chờ một bộ nguồn trong lúc cửa hàng đang sập.',
        '**Đường truyền.** Hai đường 10 Gbps của hai nhà mạng tốn khoảng 7.200 USD mỗi tháng, dù dữ liệu đi qua ít tới đâu.',
        '**Con người.** Ở cột giữa, mô hình cần 2,6 kỹ sư, nhưng không ai trực được mọi tuần. Một lịch trực công bằng cần khoảng năm người, dù phép tính nói gì.',
        '**Lần mua thứ hai.** Sau bốn, năm năm, bảo hành hết hạn và mọi thứ phải mua lại. Ai không để dành trước thì phải chạy trên máy cũ.',
        '**Người duy nhất biết hết.** Khi một người tự tay dựng hệ thống lưu trữ rồi nghỉ việc, kiến thức cũng đi theo.',
      ],
    },
    { type: 'heading', text: 'Những gì hỏng cùng nhau' },
    {
      type: 'p',
      text: '**Failure domain** là tất cả những gì một sự kiện lấy đi cùng lúc. Hai bản sao chỉ có ích khi chúng nằm ở hai failure domain khác nhau. Tên gọi ở hai bên khác nhau, câu hỏi thì không.',
    },
    {
      type: 'table',
      head: ['Mất cùng lúc', 'On-premises', 'Trên cloud', 'Thứ gì giúp được'],
      rows: [
        ['Một máy', 'Bộ nguồn, ổ đĩa, bộ nhớ', 'Máy vật lý bên dưới instance của bạn', 'Một máy thứ hai đang chạy sẵn'],
        ['Một nơi', 'Một phòng máy: báo cháy, làm mát, nhảy aptomat', 'Một availability zone: những toà nhà riêng có nguồn điện riêng', 'Bản sao ở ba phòng hoặc ba zone'],
        ['Tất cả ở đây', 'Toà nhà hoặc thành phố: lụt, máy xúc, mất điện', 'Region: hiếm, và thường do một thay đổi lỗi của nhà cung cấp', 'Địa điểm hoặc region thứ hai'],
        ['Tất cả những gì bạn kiểm soát', 'Mật khẩu quản trị bị đánh cắp', 'Tài khoản bị chiếm hoặc bị khoá', 'Bản sao lưu mà tài khoản đó không xoá được'],
      ],
    },
    {
      type: 'p',
      text: 'Vì sao là ba nơi mà không phải hai? Vì những phần quyết định ai đang làm chủ, như etcd của Kubernetes và của Patroni, cần **đa số** (quorum). Không có quy tắc đó, hai nửa không còn thấy nhau có thể cùng đưa lên một primary, và sẽ có hai sự thật về cùng những đơn hàng.',
    },
    {
      type: 'table',
      head: ['Thành viên', 'Khi mất nơi có nhiều hơn', 'Đủ đa số?', 'Kết quả'],
      rows: [
        ['3 ở hai phòng (2 + 1)', 'Còn 1 trên 3', 'Không', 'Phòng còn khoẻ không dám tiếp quản'],
        ['5 ở hai phòng (3 + 2)', 'Còn 2 trên 5', 'Không', 'Thêm thành viên cũng không giúp gì'],
        ['3 ở ba phòng (1 + 1 + 1)', 'Còn 2 trên 3', 'Có', 'Các phòng còn lại chạy tiếp'],
      ],
    },
    {
      type: 'p',
      text: 'Nơi thứ ba có thể rất nhỏ. Một chiếc máy bé chỉ để bỏ phiếu là đủ, chẳng hạn đặt ở một toà nhà khác. Trên cloud, phần lớn region có từ ba zone trở lên, và dịch vụ có sẵn kèm standby sẽ tự quyết định thay bạn. Nếu tự chạy cluster, hãy tự rải các thành viên của nó ra ba zone.',
    },
    { type: 'heading', text: 'Dữ liệu nằm ở đâu, và làm sao để rời đi' },
    {
      type: 'list',
      items: [
        '**Vị trí.** Bạn chọn region, và dữ liệu ở yên đó trừ khi bạn sao chép nó đi. Với khách ở Việt Nam, region ở Singapore là nước ngoài. Nhiều nước có quy định về dữ liệu cá nhân đi qua biên giới, còn ngân hàng, bệnh viện và cơ quan nhà nước thường có quy định chặt hơn. Hãy hỏi luật sư trước lần nhập dữ liệu đầu tiên, đừng để sau đó.',
        '**Lock-in.** PostgreSQL, Redis, Kafka và Kubernetes ở đâu cũng có, nên bạn dời đi được. Một database chỉ một nhà cung cấp có, những function gắn với sự kiện của họ và hàng nghìn quy tắc truy cập của họ thì phải viết lại. Việc đó vẫn có thể đáng, nếu bạn quyết định một cách có chủ ý.',
        '**Sức nặng của dữ liệu.** Dời máy chủ mất một ngày. Dời 200 TB mất nhiều tuần, và bạn trả tiền cho từng gigabyte đi ra.',
        '**Phòng máy riêng cũng trói bạn:** vào hợp đồng thuê tủ rack, vào bản quyền phần mềm, và vào những cỗ máy đã trả tiền nhưng chưa khấu hao xong.',
      ],
    },
    { type: 'heading', text: 'Dùng cả hai' },
    {
      type: 'p',
      text: 'Phần lớn công ty lớn cuối cùng đều dùng cả hai. Cách này chạy tốt khi ít thứ phải đi qua ranh giới, và chạy tệ khi mỗi trang phải qua lại đó nhiều lần.',
    },
    {
      type: 'table',
      head: ['Cách kết hợp', 'Chạy được vì', 'Cần để ý'],
      rows: [
        ['Thuê DNS, CDN và WAF, phần còn lại ở phòng máy riêng', 'Vùng biên đằng nào cũng phải ở bên ngoài', 'Chỉ địa chỉ của WAF được tới đường truyền của bạn'],
        ['Sao lưu và địa điểm thứ hai nằm trên cloud', 'Bây giờ chỉ trả tiền lưu trữ, khi khẩn cấp mới trả tiền máy chủ', 'Hãy tập khôi phục, và tính trước tiền dữ liệu quay về'],
        ['Dự án mới và hệ thống thử nghiệm trên cloud', 'Chúng thay đổi hằng tuần và hay được tắt đi', 'Phải có người nhớ tắt'],
        ['Database trong tủ rack của bạn, máy ứng dụng trên cloud', 'Hiếm khi ổn', 'Mỗi truy vấn đi đường mất 10 ms trở lên, mà một trang hỏi rất nhiều truy vấn'],
      ],
    },
    { type: 'heading', text: 'Quyết định thế nào' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Tải đều tới mức nào?** Hãy nhìn một tuần có thật: lấy giờ trung bình chia cho giờ cao điểm.',
        '**Bạn biết rõ năm sau tới đâu?** Nếu không rõ thì hãy thuê. Đoán sai trên cloud mất một tháng, trong tủ rack mất bốn năm.',
        '**Ai sẽ vận hành?** Hãy đếm những người bạn đang có, đừng đếm những người bạn muốn tuyển.',
        '**Dữ liệu được phép đi đâu?** Luật và hợp đồng có thể trả lời câu hỏi này trước cả giá tiền.',
        '**Bao nhiêu dữ liệu đi ra?** Hàng terabyte video hay file tải về làm đổi phép tính nhiều hơn máy chủ.',
        '**Rồi tính cả hai bên** bằng con số của chính bạn, gồm cả con người và đường lui. Và hai năm một lần, hãy tính lại.',
      ],
    },
  ],
  check: [
    {
      question: 'Một database có sẵn trên cloud đã chạy được một năm. Có người mở cổng của nó ra cả Internet. Ngăn chuyện đó là việc của ai?',
      options: ['Của nhà cung cấp, vì đây là dịch vụ có sẵn', 'Của bạn, vì luật mạng và quyền truy cập vẫn thuộc về bạn', 'Không của ai, database có sẵn không thể truy cập từ bên ngoài', 'Của hãng làm ra database'],
      answer: 1,
      explanation: 'Nhà cung cấp lo máy móc, bản vá và failover. Ai được tới database là cấu hình của bạn, với mọi loại dịch vụ.',
    },
    {
      question: 'Một hệ thống tính toán hết công suất ngày đêm, nhiều năm liền, và gần như không gửi dữ liệu ra ngoài. Điều gì nghiêng về việc mua máy?',
      options: ['Máy mua được giao nhanh hơn', 'Máy mua không cần hợp đồng bảo hành', 'Máy mua ít hỏng hơn máy trên cloud', 'Máy bận hơn một phần ba thời gian rất nhiều, và giá mỗi nhân thấp hơn được hưởng trong từng giờ'],
      answer: 3,
      explanation: 'Lợi thế của việc thuê là có thể ngừng trả tiền. Ai không bao giờ ngừng thì chẳng được gì từ mức giá theo giờ cao hơn. Phòng ốc và con người vẫn phải cộng thêm vào phép tính.',
    },
    {
      question: 'Ba thành viên etcd nằm ở hai phòng máy, hai trong số đó ở phòng A. Phòng A mất điện. Điều gì xảy ra?',
      options: ['Thành viên ở phòng B chỉ là một trên ba, nên không ai được đưa primary mới lên', 'Thành viên ở phòng B tiếp quản ngay', 'Không có gì, vì việc này không cần etcd', 'Hai phòng cùng chạy tiếp, mỗi phòng một primary'],
      answer: 0,
      explanation: 'Một trên ba không phải là đa số. Thành viên còn lại không thể biết phòng kia đã chết hay chỉ bị cắt mạng, nên nó không làm gì cả. Thêm nơi thứ ba với một thành viên sẽ giải quyết được.',
    },
    {
      question: 'Hoá đơn cloud tăng gấp đôi, dù số khách không tăng. Tiền máy chủ vẫn như trước. Bạn xem ở đâu trước?',
      options: ['Giá của tên miền', 'Số lượng kỹ sư', 'Những khoản tính theo lượng: dữ liệu đi ra, dữ liệu giữa các zone, log', 'Control plane của Kubernetes'],
      answer: 2,
      explanation: 'Máy chủ có giá theo giờ mà bạn nhìn thấy được. Bất ngờ nằm ở những dòng đi theo khối lượng: thiếu một header cache, một service nói quá nhiều với zone khác, hay một log debug quên tắt.',
    },
    {
      question: 'Bốn tuần nữa một chương trình truyền hình sẽ giới thiệu cửa hàng, và bạn dự kiến tải gấp mười lần trong hai buổi tối. Cách nào hợp lý?',
      options: ['Đặt thêm gấp mười lần máy chủ cho tủ rack', 'Thuê phần công suất tăng thêm, nâng hạn mức từ trước và thử tải', 'Tắt CDN để đếm được hết khách', 'Đặt thêm một đường truyền của nhà mạng khác'],
      answer: 1,
      explanation: 'Máy mới sẽ tới sau khi chương trình phát sóng, rồi nằm không suốt bốn năm. Hai buổi tối chính là việc dành cho đi thuê, miễn là hạn mức của tài khoản cho phép và bạn đã thử một lần.',
    },
    {
      question: 'Kế hoạch kết hợp nào nhiều khả năng làm cửa hàng chậm đi?',
      options: ['Mỗi đêm chép bản sao lưu từ phòng máy riêng lên cloud', 'Thuê CDN, còn origin nằm ở phòng máy riêng', 'Máy ứng dụng trên cloud hỏi database ở phòng máy riêng, nhiều lần cho mỗi trang', 'Môi trường thử nghiệm chạy trên cloud'],
      answer: 2,
      explanation: 'Hai mươi truy vấn nối tiếp nhau, mỗi lần đi đường 10 ms, cộng thêm 200 ms cho mỗi trang. Những thứ nói chuyện với nhau liên tục phải ở cùng một nơi.',
    },
  ],
};
