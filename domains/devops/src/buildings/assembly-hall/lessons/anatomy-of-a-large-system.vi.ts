import type { Lesson } from '@techverse/domain-contracts';
import { PARTS } from '../model/parts';
import { PART_IDS } from '../model/plan';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một cú bấm, cả chục thành phần' },
    {
      type: 'p',
      text: 'Một khách của cửa hàng văn phòng phẩm Paper Boat bấm vào một sản phẩm, và trang hiện ra khi tay còn chưa rời chuột. Trong khoảng thời gian đó, request đã đi qua dịch vụ tên miền, một bản sao của cửa hàng ở thành phố gần đó, một bộ lọc, load balancer, gateway, một trong nhiều máy ứng dụng và cache. Khi khách đặt hàng thì có thêm database, hàng đợi và worker. Bài này đi dọc con đường ấy, nói rõ từng phần dùng để làm gì, rồi nhìn vào hậu trường, nơi có những phần mà không request nào đi qua.',
    },
    {
      type: 'p',
      text: 'Các thành phần đều như nhau, dù máy nằm trong phòng của chính bạn (**on-premises**) hay được thuê theo phút (**cloud**). Khác nhau là tên sản phẩm, và ai phải thức dậy giữa đêm khi nó hỏng.',
    },
    {
      type: 'sequence',
      title: 'Một trang, rồi một đơn hàng',
      actors: ['Khách hàng', 'Vùng biên', 'Lối vào', 'Ứng dụng', 'Dữ liệu'],
      messages: [
        { from: 0, to: 1, label: 'GET /products/origami-boat', note: 'DNS đã chỉ tới điểm biên gần nhất; ảnh được trả lời ngay tại đó' },
        { from: 1, to: 2, label: 'chỉ còn chính trang đó', note: 'sau khi WAF đã xem qua' },
        { from: 2, to: 3, label: 'tới một máy khoẻ mạnh', note: 'load balancer, rồi gateway: token và giới hạn' },
        { from: 3, to: 4, label: 'sản phẩm, giá, giỏ hàng?', note: 'cache có đủ' },
        { from: 3, to: 0, label: 'trang sản phẩm', note: 'khoảng 75 ms sau cú bấm' },
        { from: 0, to: 3, label: 'POST /api/orders', note: 'vẫn con đường đó, qua từng phần' },
        { from: 3, to: 4, label: 'đơn hàng, tồn kho, thông điệp', note: 'một transaction trong database chính' },
        { from: 3, to: 0, label: '201 Created', note: 'hoá đơn và email do worker làm sau' },
      ],
    },
    { type: 'heading', text: 'Vùng biên: ở gần khách' },
    {
      type: 'p',
      text: 'Vùng biên là thứ đi thuê, kể cả với công ty có trung tâm dữ liệu riêng. Giá trị của nó là có mặt ở hàng trăm nơi cùng lúc, và không ai xây điều đó cho một cửa hàng.',
    },
    {
      type: 'table',
      head: ['Thành phần', 'Làm gì', 'Nếu thiếu'],
      rows: [
        ['**DNS**', 'Đổi tên miền thành địa chỉ. Kèm health check, nó có thể dẫn khách sang địa điểm thứ hai.', 'Không có tên thì không có cửa hàng. Còn máy chủ tên miền đặt trong chính toà nhà gặp sự cố thì không chỉ đường cho ai được nữa.'],
        ['**CDN**', 'Giữ bản sao của ảnh, script và style ở gần khách. Khoảng 95 trên 100 request loại này dừng ở đây.', 'Mọi tấm ảnh đều đi ra bằng đường truyền của bạn. Khách ở xa phải chờ vài lượt đi về rất dài mới thấy được thứ gì đó.'],
        ['**WAF và chống DDoS**', 'Đọc từng request, chặn tấn công và phần lớn bot. Vì đứng bên ngoài, nó hứng được cả những đợt tấn công lớn hơn đường truyền của bạn.', 'Một làn sóng bot trông y như một làn sóng khách. Bạn thêm máy và trả tiền để phục vụ bot.'],
      ],
    },
    { type: 'heading', text: 'Lối vào: ai được vào, và đi tới đâu' },
    {
      type: 'table',
      head: ['Thành phần', 'Làm gì', 'Nếu thiếu'],
      rows: [
        ['**Đường truyền Internet**', 'Kết nối ra thế giới. On-premises, đó là sợi cáp thật với độ rộng cố định, tốt nhất là hai sợi của hai nhà mạng. Trên cloud, nó nằm sẵn trong dịch vụ.', 'Khi chưa có đường tốt hơn, cửa hàng dùng chung đường của văn phòng, và buổi tối đông khách đầu tiên sẽ làm nó nghẽn.'],
        ['**Tường lửa**', 'Quyết định máy nào được nói chuyện với máy nào. Bên ngoài tới được máy chủ web, máy chủ web tới được database, chỉ vậy thôi.', 'Một cổng bị bỏ quên là database trả lời cả người lạ.'],
        ['**Load balancer**', 'Một địa chỉ đứng trước nhiều máy chủ. Nó kết thúc kết nối TLS, chia request và bỏ qua máy không qua được health check.', 'Mọi request dồn vào một máy. Máy thứ hai đứng cạnh mà không có việc gì làm.'],
        ['**API gateway**', 'Kiểm tra token, đếm request của từng client, đưa mỗi đường dẫn tới đúng service. Khi quá tải, nó từ chối phần dư bằng `429`.', 'Mỗi service kiểm tra token theo một kiểu, và khi quá tải thì mọi khách cùng chìm chứ không chỉ người đến sau.'],
      ],
    },
    { type: 'heading', text: 'Load balancer, reverse proxy, gateway khác nhau thế nào?' },
    {
      type: 'p',
      text: 'Ba từ này chồng lên nhau, vì chúng gọi tên công việc chứ không phải chương trình. **Reverse proxy** là bất kỳ máy chủ nào nhận request thay cho máy khác. Load balancer hiểu HTTP là một reverse proxy, gateway cũng vậy. Nginx hay Envoy làm được cả ba việc, tuỳ cách cấu hình.',
    },
    {
      type: 'table',
      head: ['Công việc', 'Nó nhìn vào đâu', 'Nó trả lời câu hỏi nào', 'Thường gặp'],
      rows: [
        ['**Load balancer tầng 4**', 'Địa chỉ và cổng. Nó không mở kết nối TLS và không thấy đường dẫn.', 'Kết nối này giao cho máy nào?', 'LVS, HAProxy ở chế độ TCP, Network Load Balancer'],
        ['**Load balancer tầng 7**', 'Request HTTP: host, đường dẫn, header, cookie.', 'Request này giao cho máy khoẻ mạnh nào?', 'HAProxy, Nginx, Application Load Balancer'],
        ['**Reverse proxy**', 'Request HTTP và cả câu trả lời.', 'Tôi làm đỡ được gì cho máy phía sau? TLS, nén, giữ hộ dữ liệu cho client chậm, một cache nhỏ.', 'Nginx, Envoy, Traefik'],
        ['**API gateway**', 'Request và người gửi: token, gói dịch vụ, hạn mức, phiên bản.', 'Ai được hỏi gì, và bao nhiêu lần?', 'Kong, Apache APISIX, Amazon API Gateway'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Có cần cả hai không?',
      text: 'Cửa hàng chỉ có một ứng dụng thì cần load balancer, chưa cần gateway: ứng dụng tự kiểm tra token của mình. Gateway bắt đầu đáng tiền khi nhiều service hoặc đối tác bên ngoài cần cùng một bộ quy tắc. Khi đó mọi request đều đi qua nó, nên phải có ít nhất hai cái, và trước chúng vẫn cần một load balancer.',
    },
    { type: 'heading', text: 'Ứng dụng: dễ nhân lên' },
    {
      type: 'table',
      head: ['Thành phần', 'Làm gì', 'Nếu thiếu'],
      rows: [
        ['**Máy chủ ứng dụng**', 'Chạy mã của bạn. Chúng không giữ gì cho riêng mình: phiên nằm trong cache, file trong kho đối tượng, đơn hàng trong database.', 'Chỉ cần một máy giữ riêng thứ gì đó là khách bị buộc vào máy ấy, và bạn không thể bỏ hay thay nó mà không mất mát.'],
        ['**Worker chạy nền**', 'Lấy việc chậm từ hàng đợi: hoá đơn, email, ảnh thu nhỏ.', 'Hàng đợi cứ đầy lên mà không ai lấy ra.'],
        ['**Kubernetes**', 'So thứ cần chạy với thứ đang chạy. Nó khởi động lại container, dời chúng khỏi máy đã chết và phát hành phiên bản mới theo từng bước.', 'Phải có người làm bằng tay, kể cả lúc ba giờ sáng. Với ba máy thì ổn. Với ba mươi máy thì không.'],
      ],
    },
    { type: 'heading', text: 'Dữ liệu: khó nhân lên' },
    {
      type: 'p',
      text: 'Máy ứng dụng thứ hai là một bản sao. Database thứ hai là một câu hỏi: trong hai cái, cái nào đúng? Vì vậy phần lớn thành phần trong một hệ thống lớn sinh ra để bớt việc cho đúng một cỗ máy, database chính.',
    },
    {
      type: 'table',
      head: ['Thành phần', 'Làm gì', 'Nếu thiếu'],
      rows: [
        ['**Cache**', 'Giữ những câu trả lời được hỏi nhiều trong bộ nhớ. Chín trên mười lượt đọc dừng ở đây.', 'Trang nào cũng phải tính lại từ database, kể cả trang cả tuần không đổi.'],
        ['**Bộ gộp kết nối**', 'Cho hàng trăm kết nối từ ứng dụng dùng chung vài chục kết nối tới database.', 'Mỗi máy ứng dụng mới mang theo kết nối của riêng nó, tới khi database từ chối: `too many clients already`.'],
        ['**Database chính**', 'Sự thật về đơn hàng và tiền bạc. Mọi thao tác ghi đều kết thúc ở đây.', 'Nó chạy ngay trên máy ứng dụng, và thêm máy thứ hai là có hai sự thật.'],
        ['**Standby**', 'Bản sao y hệt ở phòng hoặc zone khác, tiếp quản khi primary hỏng.', 'Hỏng một máy là nhiều giờ không nhận được đơn, và có thể mất luôn những phút cuối.'],
        ['**Replica chỉ đọc**', 'Bản sao trả lời các lượt đọc, chậm hơn primary một nhịp.', 'Báo cáo và khách hàng cùng hỏi đúng chiếc máy đang nhận đơn.'],
        ['**Máy tìm kiếm**', 'Tìm chữ trong văn bản bằng chỉ mục dành riêng cho việc đó.', 'Trong một trăm request có ba lượt tìm kiếm, và chúng chiếm phần lớn database.'],
        ['**Hàng đợi thông điệp**', 'Giữ việc lại tới khi có người rảnh để làm.', 'Khách phải chờ máy chủ mail, và khi nó chết thì không ai đặt hàng được.'],
        ['**Kho đối tượng**', 'Ảnh, hoá đơn và file tải lên ở một nơi mọi máy đều thấy.', 'File tải lên nằm trên đĩa của máy đã nhận nó. Máy bên cạnh không tìm thấy.'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Standby, replica và bản sao lưu là ba thứ khác nhau',
      text: '**Standby** bảo vệ bạn khi một máy hỏng. **Replica** gánh bớt lượt đọc. Cả hai đều lặp lại một lệnh `DELETE` nhầm chỉ sau vài mili giây. Chỉ **bản sao lưu** mới đưa bạn về thời điểm trước đó, và chỉ khi bạn đã tập khôi phục nó.',
    },
    { type: 'heading', text: 'Hậu trường' },
    {
      type: 'p',
      text: 'Không request nào của khách đi qua những phần này. Chúng quyết định một sự cố kéo dài bao lâu, và sau đó cửa hàng có còn hay không. Vì vậy, vài phần trong số này cần có trước cả máy chủ thứ hai.',
    },
    {
      type: 'table',
      head: ['Thành phần', 'Làm gì', 'Nếu thiếu'],
      rows: [
        ['**Giám sát và log**', 'Metric, log và trace ở một nơi, và báo động khi khách bị ảnh hưởng.', 'Báo động đầu tiên là một khách hàng bực bội gọi điện.'],
        ['**Sao lưu**', 'Những bản sao để quay về, trong đó một bản ở nơi khác và thuộc tài khoản khác.', 'Một lệnh sai là mất đơn hàng của năm năm.'],
        ['**Pipeline phát hành**', 'Build, test và phát hành mọi thay đổi theo cùng một cách, và rút lại được.', 'Có người chép file lên hai mươi máy và hy vọng không sót máy nào.'],
        ['**Kho bí mật**', 'Cấp mật khẩu và khoá trong thời gian ngắn, và đổi chúng thường xuyên.', 'Mật khẩu database nằm trong kho mã, trong đoạn chat và trên laptop của một người đã nghỉ việc.'],
        ['**Lối vào cho đội vận hành**', 'Một cánh cửa có canh gác cho người vận hành, có xác thực hai lớp và có ghi lại.', 'SSH mở ra cả thế giới, và không ai biết tối qua ai đã đổi thiết lập.'],
        ['**Nguồn điện dự phòng**', 'Bộ lưu điện cho vài phút đầu, máy phát cho những giờ sau đó. Trên cloud, nhà cung cấp đã có sẵn.', 'Khu phố mất điện là cửa hàng tắt theo.'],
        ['**Địa điểm thứ hai**', 'Một thành phố hoặc region khác, tiếp quản được khi mất toàn bộ nơi thứ nhất.', 'Sau một đám cháy, bạn làm lại từ bản sao lưu, trên những máy còn phải đi mua.'],
      ],
    },
    { type: 'heading', text: 'Cùng một thành phần ở hai bên' },
    {
      type: 'p',
      text: 'Đây là thứ bạn thật sự sẽ dùng cho từng phần. Hãy để ý những dòng mà cột trái là chương trình bạn tự chạy, còn cột phải là dịch vụ bạn gọi tới: ở đó, bạn trả tiền cho nhà cung cấp để làm phần việc mà đội của bạn đáng lẽ phải làm.',
    },
    {
      type: 'table',
      head: ['Thành phần', 'On-premises', 'Trên cloud (AWS)'],
      rows: PART_IDS.map((id) => [`**${PARTS[id].name.vi}**`, PARTS[id].sides.onprem?.product.vi ?? 'Không phải mua gì', PARTS[id].sides.cloud?.product.vi ?? 'Đã có sẵn, không phải mua']),
    },
    { type: 'heading', text: 'Đừng bắt đầu với tất cả' },
    {
      type: 'p',
      text: 'Hệ thống lớn là hệ thống nhỏ đã sống sót. Mỗi phần được thêm vào khi có thứ gì đó đã quá nhỏ, quá chậm hoặc quá rủi ro. Paper Boat lớn lên như sau. Cột “Chịu được” là con số mà mô hình của toà nhà này tính ra cho thiết kế đó, on-premises trước, cloud sau.',
    },
    {
      type: 'table',
      head: ['Giai đoạn', 'Giờ cao điểm', 'Thêm những gì', 'Chịu được (request mỗi giây)'],
      rows: [
        ['Một máy chủ', '300 request mỗi giây, 60.000 lượt khách mỗi ngày', 'Ứng dụng, database và ảnh trên một máy, có tường lửa và sao lưu ngay từ ngày đầu', '1.200 / 390'],
        ['Mỗi phần một máy', '1.500, tức 300.000 lượt khách', 'Máy riêng cho database, load balancer, máy ứng dụng thứ hai, kho đối tượng, CDN, giám sát', '4.100 / 4.000'],
        ['Hỏi ít đi, chờ ít đi', '6.000, tức 1,2 triệu lượt khách', 'Cache, máy tìm kiếm, hàng đợi và worker, standby cho database, WAF, pipeline, kho bí mật', '9.800 / 18.000'],
        ['Không gì được đứng một mình', '20.000, tức 4 triệu lượt khách', 'Ba phòng máy hoặc ba zone, thứ gì cũng có cái thứ hai, gateway, pooler, replica, Kubernetes', '40.000 / 33.000'],
        ['Cả nước mua sắm', '100.000, tức 20 triệu lượt khách', 'Chia shard cho cache, database cỡ lớn nhất còn hợp lý, thêm replica, địa điểm thứ hai', '187.000 / 190.000'],
      ],
    },
    {
      type: 'list',
      items: [
        '**Phần nào cũng có thể hỏng.** Tám phần nối tiếp nhau, mỗi phần chạy tốt 99,9% thời gian, thì cả chuỗi chỉ chạy tốt 99,2%. Tức là gần sáu giờ hỏng mỗi tháng thay vì 44 phút. Thêm thành phần chỉ làm hệ thống tin cậy hơn khi mỗi phần đều có hai.',
        '**Phần nào cũng đòi được hiểu.** Cache kéo theo câu hỏi khi nào một mục đã cũ. Hàng đợi kéo theo những thông điệp tới hai lần. Replica kéo theo những lượt đọc chậm một nhịp.',
        '**Phần nào cũng tốn tiền khi không có khách.** Thiết kế cho cả nước tốn khoảng 61.000 USD mỗi tháng ở cả hai bên, dù chỉ có vài người khách như ở giai đoạn đầu.',
        '**Một phần không giải quyết vấn đề nào sẽ che mất vấn đề tiếp theo.** Hãy đo xem phần nào đang chạm giới hạn, rồi mới thêm thứ giúp được đúng chỗ đó.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Những gì phải có từ ngày đầu',
      text: 'Một bản sao lưu đã từng được khôi phục thử, một tường lửa mặc định đóng, một cách phát hành không phụ thuộc vào một người, và một báo động khi cửa hàng không trả lời. Không thứ nào làm cửa hàng nhanh hơn, và thứ nào cũng khó thêm vào khi sự cố đang diễn ra.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Origin', definition: 'Nơi CDN hỏi khi nó không có bản sao: load balancer hoặc kho đối tượng của bạn.' },
        { term: 'Stateless', definition: 'Máy chủ không giữ gì giữa hai request. Máy khác có thể thay nó bất cứ lúc nào.' },
        { term: 'Health check', definition: 'Một request nhỏ, vài giây một lần, hỏi máy chủ xem có làm việc được không. Máy nào không trả lời thì không được giao khách.' },
        { term: 'Single point of failure', definition: 'Thành phần chỉ có một, và mất nó là mọi thứ dừng lại.' },
        { term: 'Failover', definition: 'Khoảnh khắc cái thứ hai tiếp quản. Nó mất từ vài giây tới vài phút, và phải được tập trước.' },
      ],
    },
  ],
  check: [
    {
      question: 'Bạn thêm máy ứng dụng thứ hai, nhưng tải của máy thứ nhất không đổi. Còn thiếu gì?',
      options: ['Một read replica', 'Một đường truyền rộng hơn', 'Một load balancer đứng trước cả hai', 'Một API gateway để kiểm tra token'],
      answer: 2,
      explanation: 'Tên miền của cửa hàng vẫn dẫn tới máy thứ nhất. Chỉ có load balancer, với một địa chỉ đứng trước cả hai, mới chia được request, và nó còn bỏ qua máy không còn trả lời.',
    },
    {
      question: 'Có người chạy `DELETE FROM orders` mà quên WHERE. Thứ gì cứu được bạn?',
      options: ['Bản sao lưu cho phép quay về phút trước đó', 'Standby ở zone kia', 'Một read replica', 'Cache, vì nó vẫn còn các đơn hàng'],
      answer: 0,
      explanation: 'Standby và replica lặp lại mọi thay đổi chỉ sau vài mili giây, kể cả thay đổi sai. Cache chỉ giữ một phần, và chỉ trong một lúc. Quay ngược thời gian là việc của bản sao lưu.',
    },
    {
      question: 'Quy tắc nào thuộc về API gateway chứ không phải load balancer tầng 4?',
      options: ['Bỏ qua máy không nhận kết nối', 'Chia đều các kết nối', 'Chuyển địa chỉ cho máy thứ hai khi máy thứ nhất im lặng', 'Đối tác này được gọi /api/orders 100 lần mỗi phút'],
      answer: 3,
      explanation: 'Load balancer tầng 4 chỉ thấy địa chỉ và cổng. Đường dẫn và đối tác nằm bên trong request đã mã hoá, còn đếm theo từng client là việc của gateway.',
    },
    {
      question: 'Vì sao cả công ty có trung tâm dữ liệu riêng cũng thuê dịch vụ chống DDoS?',
      options: ['Vì WAF đi thuê thì không cần luật', 'Vì cuộc tấn công làm nghẽn đường truyền phải bị chặn từ trước đường truyền', 'Vì luật pháp bắt buộc', 'Vì tường lửa của họ không chặn được địa chỉ'],
      answer: 1,
      explanation: 'Khi đường truyền đã nghẽn, không thiết bị nào phía sau giúp được: gói tin của khách thật không tới nơi nữa. Bộ lọc phải đứng bên ngoài và rộng hơn cuộc tấn công.',
    },
    {
      question: 'Đặt hàng bị chậm vì máy chủ mail mất ba giây mới trả lời. Thành phần nào giải quyết đúng nguyên nhân?',
      options: ['Thêm máy ứng dụng', 'Một hàng đợi, với worker gửi email sau', 'Một database lớn hơn', 'Một CDN'],
      answer: 1,
      explanation: 'Khách không cần có email mới thấy được mã đơn hàng. Hàng đợi giữ việc lại, worker làm ngay khi có thể, và máy chủ mail chậm hay chết cũng không còn chặn được việc thanh toán.',
    },
    {
      question: 'Một cửa hàng mới dự kiến 300 request mỗi giây vào giờ cao điểm. Khởi đầu nào hợp lý?',
      options: ['Thiết kế đầy đủ với ba zone, để sau này khỏi phải đổi', 'Kubernetes, vì nó tự mở rộng', 'Ba shard database', 'Một máy chủ, cộng với bản sao lưu đã thử khôi phục, tường lửa đóng và một báo động'],
      answer: 3,
      explanation: 'Một máy chủ gánh được tải đó. Điều nó không làm được là bảo vệ bạn khỏi sai sót, nên sao lưu, tường lửa và báo động phải có trước. Phần còn lại thêm vào khi số đo cho thấy thứ gì đã quá nhỏ.',
    },
  ],
};
