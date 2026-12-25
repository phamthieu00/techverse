import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một log, nhiều máy' },
    {
      type: 'p',
      text: 'Bài mở đầu của toà nhà này đã cho thấy đồng thuận dùng để làm gì: đa số chọn một leader cho mỗi term, nên không term nào có hai leader. Bài này mở chiếc hộp đó ra. **Raft** giữ một **log** các lệnh trên mỗi thành viên của nhóm. Nếu mọi thành viên có cùng các lệnh theo cùng thứ tự và áp dụng chúng lên cùng một trạng thái ban đầu, tất cả sẽ kết thúc ở cùng một trạng thái. Cách này gọi là replicated state machine, và trong etcd hay Consul, trạng thái đó là một kho key-value nhỏ. Vậy Raft chỉ có một việc: làm cho các log giống nhau, dù thành viên sập, khởi động lại và lỡ thông điệp.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Term', definition: 'Một con số chỉ tăng. Mỗi cuộc bầu cử mở ra một term mới. Thành viên nào thấy term cao hơn trong bất kỳ thông điệp nào sẽ nhận term đó, và leader hay ứng viên thì rút lui.' },
        { term: 'Log entry', definition: 'Một lệnh kèm index (vị trí trong log) và term của leader đã tạo ra nó.' },
        { term: 'Đã commit', definition: 'Entry đã an toàn: mọi leader về sau đều sẽ có nó. Chỉ khi đó mới được áp dụng nó và trả lời client.' },
        { term: 'Commit index', definition: 'Entry đã commit có vị trí cao nhất. Leader tính ra và báo cho follower trong thông điệp kế tiếp.' },
      ],
    },
    { type: 'heading', text: 'Bầu cử và bộ đếm giờ ngẫu nhiên' },
    {
      type: 'p',
      text: 'Follower chờ heartbeat từ leader. Nếu không có heartbeat nào trong suốt một **election timeout**, nó tăng term, bầu cho chính mình và xin phiếu của những thành viên khác. Mỗi thành viên có một phiếu cho mỗi term, ai tới trước được trước, và phải ghi lá phiếu xuống đĩa rồi mới trả lời. Nếu hai ứng viên bắt đầu cùng lúc, số phiếu có thể bị chia và không ai thắng. Raft không cấm chuyện đó. Nó làm chuyện đó trở nên hiếm: mỗi thành viên rút timeout ngẫu nhiên, ví dụ từ 150 tới 300 ms, nên thường có một thành viên thức dậy sớm hơn hẳn các thành viên khác. Trong thí nghiệm của bài báo Raft, chỉ 5 ms ngẫu nhiên đã đủ kéo thời gian trung vị không có leader xuống 287 ms; không có chút ngẫu nhiên nào thì lần bầu cử nào cũng mất hơn 10 giây.',
    },
    {
      type: 'p',
      text: 'Timeout là một sự thoả hiệp. Nó phải dài hơn nhiều so với một lượt trao đổi thông điệp, nếu không một chút chậm trễ sẽ mở ra cuộc bầu cử không ai cần. Nó cũng quyết định nhóm đứng yên bao lâu khi leader chết thật. etcd 3.6 mặc định gửi heartbeat mỗi 100 ms và chờ 1.000 ms. Hướng dẫn của etcd khuyên đặt heartbeat khoảng bằng một lượt khứ hồi giữa các thành viên, và etcd không khởi động nếu election timeout ngắn hơn năm heartbeat. etcd còn hỏi trước, trong một vòng **pre-vote**, xem ứng viên có cơ hội thắng hay không. Thiếu bước này, một thành viên bị cô lập một tiếng sẽ trở lại với term cao hơn nhiều và buộc một leader khoẻ mạnh phải rút lui.',
    },
    { type: 'heading', text: 'Nhân bản một lượt ghi' },
    {
      type: 'sequence',
      title: 'Một lượt ghi trong nhóm ba thành viên',
      actors: ['client', 'leader', 'follower 1', 'follower 2'],
      messages: [
        { from: 0, to: 1, label: 'put price=10', note: 'leader thêm entry 8, term 4' },
        { from: 1, to: 2, label: 'AppendEntries', note: 'entry 8; ngay trước nó: index 7, term 4' },
        { from: 1, to: 3, label: 'AppendEntries', note: 'giống hệt, cùng lúc' },
        { from: 2, to: 1, label: 'success', note: 'entry 8 đã ở trên đĩa của nó: 2 trên 3' },
        { from: 1, to: 0, label: 'OK', note: 'đã commit và áp dụng' },
        { from: 3, to: 1, label: 'success', note: 'muộn hơn; không ai phải chờ nó' },
      ],
    },
    {
      type: 'p',
      text: 'Mỗi `AppendEntries` nêu rõ entry đứng **ngay trước** các entry mới, bằng index và term. Follower nào không có đúng entry đó sẽ từ chối, và leader thử lại lùi một bước, cho tới khi hai log gặp nhau. Từ điểm đó, follower bỏ mọi thứ khác biệt và nhận các entry của leader. Leader không bao giờ sửa log của mình; nó chỉ thêm vào cuối. Vì vậy, chỉ một phép kiểm tra trong mỗi thông điệp cho ta một bảo đảm rất mạnh: nếu hai log có cùng term ở cùng index, chúng giống hệt nhau từ đầu tới điểm đó.',
    },
    {
      type: 'p',
      text: 'Một lượt ghi tốn một lượt khứ hồi tới **đa số nhanh nhất**, nên một follower chậm không sao cả. Nếu leader sập giữa chừng, client không nhận được câu trả lời nào. Lượt ghi có thể đã commit hoặc chưa, nên client phải gửi lại, và việc gửi lại phải vô hại. Hãy dùng điều kiện trên version (`txn` trong etcd), hoặc một mã mà state machine ghi nhớ.',
    },
    { type: 'heading', text: 'Lá phiếu bảo vệ những gì đã commit' },
    {
      type: 'p',
      text: 'Leader mới phải có sẵn mọi entry đã commit, vì nó sẽ ghi đè lên các log khác. Do đó một thành viên từ chối bỏ phiếu nếu log của chính nó **mới hơn**: entry cuối thuộc term muộn hơn thì thắng, cùng term thì log dài hơn thắng. Một entry đã commit nằm trên đa số, và người thắng cần phiếu của đa số. Ít nhất một cử tri thuộc cả hai nhóm, và cử tri đó không bầu cho kẻ thiếu entry này.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Ba trên năm đã có, mà nó vẫn biến mất',
      text: 'Lập luận trên có một lỗ hổng, được nêu ở Hình 8 của bài báo và trong phần mô phỏng. Leader của term 4 thấy một entry thuộc term 2 còn dang dở và chép nó tới đa số. Một thành viên khác có một entry khác, thuộc term 3, ở đúng vị trí đó. Term cuối của nó **muộn hơn**, nên nó có thể thắng cuộc bầu cử kế tiếp và ghi đè entry mà ba trên năm thành viên đã lưu. Vì thế leader chỉ đếm bản sao cho entry thuộc term của **chính mình**. Ngay khi một entry như vậy được commit, mọi thứ đứng trước nó cũng được commit. Đó là lý do leader mới ghi một entry rỗng trước tiên: nó không thể biết những gì đã commit cho tới khi có một entry thuộc term của nó được commit.',
    },
    { type: 'heading', text: 'Bao nhiêu thành viên?' },
    {
      type: 'p',
      text: 'Đa số của `n` thành viên là `⌊n/2⌋ + 1`, tính trên **tất cả** thành viên, kể cả những máy đã chết. Bốn thành viên cần ba, nên chịu được một lỗi, đúng bằng ba thành viên. Cái thứ tư chỉ thêm một máy có thể hỏng và một đa số khó đạt hơn. Nếu mạng bị chia hai đối hai thì không bên nào làm việc được. Hãy dùng ba thành viên để chịu một lỗi, năm nếu một máy có thể sập trong lúc máy khác đang nâng cấp. Ít nhóm cần nhiều hơn, vì leader phải gửi mỗi entry cho mọi follower. Tài liệu etcd khuyên không quá bảy.',
    },
    {
      type: 'table',
      head: ['Cách đặt năm thành viên', 'Khi mất một địa điểm', 'Thời gian commit'],
      rows: [
        ['Một zone', 'Tất cả dừng lại', 'Một lần flush và chưa tới một mili giây trên mạng'],
        ['Hai zone, 3 + 2', 'Dừng nếu đó là zone có ba thành viên', 'Một lần flush, thường gói gọn trong zone lớn hơn'],
        ['Ba zone, 2 + 2 + 1', 'Còn ba: vẫn chạy tiếp', 'Một lần flush và khoảng một mili giây'],
        ['Ba region xa nhau, 2 + 2 + 1', 'Vẫn chạy tiếp', 'Mỗi lượt ghi phải chờ một region khác, hàng chục mili giây trở lên'],
      ],
    },
    { type: 'heading', text: 'Thay đổi nhóm trong lúc đang chạy' },
    {
      type: 'p',
      text: 'Nếu các thành viên chuyển từ danh sách cũ sang danh sách mới vào những thời điểm khác nhau, danh sách cũ và danh sách mới có thể mỗi bên có một đa số và bầu ra một leader. Raft tránh việc đó bằng một trong hai cách. Với **joint consensus**, trong giai đoạn chuyển tiếp mọi quyết định cần đa số của cả danh sách cũ **lẫn** danh sách mới. Hoặc chỉ thêm, bớt **từng thành viên một**, vì khi đó hai đa số bất kỳ vẫn giao nhau. Thành viên mới bắt đầu với log rỗng và chưa giúp được gì cho tới khi đuổi kịp. Vì vậy hãy cho nó vào mà chưa có quyền bầu, với vai trò **learner**.',
    },
    {
      type: 'code',
      title: 'Thay một thành viên đã chết (etcd 3.6)',
      code: `# trước hết đưa thành viên đã chết ra: 3 thành viên cần 2, và chỉ còn đúng 2
$ etcdctl member remove a8266ecf031671f3

# rồi đưa thành viên mới vào, chưa có quyền bầu, và khởi động etcd trên đó
$ etcdctl member add etcd-4 --learner --peer-urls=https://192.0.2.14:2380

# nó chép snapshot và log; khi đã đuổi kịp thì trao quyền bầu
$ etcdctl member promote 9bf1b35fc7761a23

# so các thành viên: term giống nhau, raftIndex sát nhau
$ etcdctl endpoint status --cluster -w json |
    jq -c '.[] | [.Endpoint, .Status.raftTerm, .Status.raftIndex]'`,
    },
    {
      type: 'p',
      text: 'Thêm trước một thành viên có quyền bầu là sai thứ tự. Với bốn thành viên, đa số là ba, nhưng chỉ có hai máy còn sống cộng một máy vừa mới bắt đầu. Nếu gõ nhầm địa chỉ của nó, nhóm đã mất đa số và thậm chí không hoàn tác được thay đổi đó. Vì vậy etcd mặc định từ chối việc thêm này (`--strict-reconfig-check`).',
    },
    { type: 'heading', text: 'Snapshot: log không được dài mãi' },
    {
      type: 'p',
      text: 'Theo thời gian, log sẽ làm đầy đĩa và mỗi lần khởi động lại mất hàng giờ. Vì vậy thỉnh thoảng mỗi thành viên ghi toàn bộ trạng thái của mình ra một **snapshot**, ghi chú index và term của entry cuối nằm trong đó, rồi bỏ phần log trước điểm này. etcd mặc định làm việc đó sau mỗi 10.000 entry (`--snapshot-count`, bản 3.6). Follower nào vắng mặt lâu tới mức leader không còn giữ entry kế tiếp của nó sẽ nhận snapshot. Với vài gigabyte dữ liệu, lượt truyền này đè lên mạng và đĩa của leader đúng lúc nhóm đang thiếu một thành viên.',
    },
    { type: 'heading', text: 'Lượt đọc không bao giờ cũ' },
    {
      type: 'p',
      text: 'Ngay cả leader cũng không được cứ thế trả lời từ bộ nhớ. Có thể nó đã bị cô lập và bị thay mà không hay biết. Một lượt đọc **linearizable** phải thấy mọi lượt ghi đã được xác nhận trước khi lượt đọc bắt đầu, và có vài cách để đạt được điều đó:',
    },
    {
      type: 'table',
      head: ['Cách', 'Chuyện gì xảy ra', 'Giá và rủi ro'],
      rows: [
        ['Đọc qua log', 'Lượt đọc trở thành một entry riêng', 'Đúng, nhưng tốn một lần flush đĩa trên đa số'],
        ['ReadIndex', 'Leader ghi lại commit index, xác nhận bằng một vòng heartbeat rằng mình còn là leader, chờ tới khi đã áp dụng tới index đó, rồi trả lời', 'Một lượt khứ hồi, không đụng đĩa. Là mặc định của etcd; nhiều lượt đọc dùng chung một vòng'],
        ['Leader lease', 'Sau một vòng heartbeat, leader tự trả lời trong một khoảng ngắn hơn election timeout', 'Không tốn khứ hồi, nhưng chỉ đúng nếu các đồng hồ chạy gần như cùng tốc độ'],
        ['Đọc tại chỗ', 'Thành viên bất kỳ trả lời từ bản sao của mình', 'Nhanh, chạy được cả khi không có leader, **có thể cũ**: `etcdctl get --consistency=s`, `?stale` trong Consul'],
      ],
    },
    {
      type: 'p',
      text: 'Hãy nắm rõ mặc định của kho bạn dùng. Lượt đọc của etcd là linearizable trừ khi bạn yêu cầu `serializable`. HTTP API của Consul dùng chế độ `default`: leader trả lời dựa trên lease, và trong trường hợp hiếm, một leader cũ có thể trả về giá trị cũ trong thời gian ngắn. `?consistent` bịt lỗ hổng đó với giá thêm một lượt khứ hồi. Giao diện DNS của Consul mặc định cho phép câu trả lời cũ. Với danh sách máy chủ đang khoẻ thì như vậy là hợp lý. Với câu hỏi "ai đang giữ lock?" thì không.',
    },
    { type: 'heading', text: 'Cái đĩa quyết định nhịp độ' },
    {
      type: 'p',
      text: 'Một thành viên chỉ được trả lời "tôi đã có nó" sau khi `fsync`. Nếu không, một lần mất điện sẽ làm nó quên một entry hay một lá phiếu, và hai đa số không còn giao nhau nữa. Vì vậy mỗi lượt ghi đều chờ một lần flush, và leader mắc kẹt trong một lần flush chậm trông y như đã chết. Tài liệu etcd nêu mức tối thiểu là 50 IOPS tuần tự và 500 cho cụm chịu tải nặng, và muốn phân vị thứ 99 của `etcd_disk_wal_fsync_duration_seconds` dưới 10 ms. Nhiều lượt ghi dùng chung một lần flush, nên thông lượng tốt hơn nhiều so với mỗi lần flush một lượt ghi.',
    },
    {
      type: 'list',
      items: [
        'Cho log một thiết bị mà không job nào khác ghi vào. Một bản backup hay một lần kéo image trên cùng đĩa là nguyên nhân kinh điển của những cuộc bầu cử vào đúng một giờ mỗi ngày.',
        'Cảnh báo theo số lần đổi leader và theo thời gian flush, không chỉ theo "một thành viên bị sập".',
        'Tăng election timeout cho một **mạng** chậm. Với đĩa chậm, việc đó chỉ che triệu chứng.',
        'Giữ dữ liệu nhỏ. Các kho này dành cho cấu hình, danh sách thành viên, lock và bầu leader: Kubernetes giữ các object của nó trong etcd, Consul giữ danh mục dịch vụ. Đơn hàng và hình ảnh thuộc về nơi khác.',
        'Đồng thuận không phải backup. Một lệnh `delete` nhầm được nhân bản tới mọi thành viên trong vài mili giây, nên hãy chạy `etcdctl snapshot save` đều đặn và thử khôi phục.',
      ],
    },
  ],
  check: [
    {
      question: 'Một nhóm tăng từ ba lên bốn thành viên. Điều gì thay đổi?',
      options: ['Giờ nó chịu được hai lỗi', 'Đọc chậm đi, ghi nhanh lên', 'Đa số giờ là ba, nên nó vẫn chỉ chịu được một lỗi', 'Không gì cả, vì thành viên thứ tư không bỏ phiếu'],
      answer: 2,
      explanation: 'Bốn thành viên cần ba phiếu, ba thành viên cần hai. Trong cả hai trường hợp chỉ một máy được phép hỏng. Cái thứ tư thêm chi phí và thêm một thứ có thể hỏng.',
    },
    {
      question: 'Leader của term 4 đã chép một entry thuộc term 2 tới ba trên năm thành viên. Nó đã được báo với client là lượt ghi an toàn chưa?',
      options: ['Chưa: trước hết một entry của term 4 phải tới được đa số', 'Được, vì ba trên năm là đa số', 'Được, nhưng chỉ sau khi cả năm đều có', 'Không, entry của term cũ phải bị xoá'],
      answer: 0,
      explanation: 'Một thành viên có entry thuộc term 3 vẫn có thể thắng cử và ghi đè nó. Khi một entry của term hiện tại đã nằm trên đa số, không ai thiếu nó còn thắng được, và mọi entry đứng trước cũng được commit.',
    },
    {
      question: 'ReadIndex bảo vệ khỏi điều gì?',
      options: ['Một client đọc quá thường xuyên', 'Một follower bị đầy đĩa', 'Hai ứng viên trong cùng một term', 'Một leader đã bị thay mà chưa nhận ra'],
      answer: 3,
      explanation: 'Trước khi trả lời, leader xác nhận với đa số rằng mình vẫn là leader. Leader đã bị thay không nhận được xác nhận đó nên không thể trả về giá trị cũ.',
    },
    {
      question: 'Một trong ba thành viên etcd đã hỏng hẳn. Thứ tự nào an toàn nhất?',
      options: ['Thêm thành viên mới, rồi gỡ thành viên đã chết', 'Gỡ thành viên đã chết, rồi thêm thành viên mới làm learner và promote nó', 'Khôi phục cả ba từ một snapshot', 'Tăng election timeout, rồi thêm hai thành viên'],
      answer: 1,
      explanation: 'Sau khi gỡ, nhóm có hai thành viên và cần cả hai. Thêm trước nghĩa là bốn thành viên và đa số là ba, trong khi chỉ hai máy còn sống. Một sai sót ở thành viên mới khi đó sẽ chặn cả nhóm.',
    },
  ],
};
