import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Sau báo động là những câu hỏi' },
    {
      type: 'p',
      text: 'Bài đầu tiên ở đây nói về việc nhận ra kẻ xâm nhập. Bài này nói về những ngày sau đó, khi ai cũng hỏi cùng những điều ấy. Chúng vào bằng cách nào? Từ bao giờ? Chúng lấy gì? Chúng đi hẳn chưa? Ai cài lại máy trước rồi mới hỏi thì sẽ không bao giờ biết, và có khi còn khôi phục đúng bản sao lưu mà kẻ xâm nhập đã nằm sẵn trong đó. Nghề trả lời những câu hỏi này là **điều tra số** (digital forensics). Một nhóm nhỏ chỉ cần một phần khiêm tốn của nó: thu thập đúng thứ tự, giữ bằng chứng là chưa có gì bị sửa, và đưa mọi nguồn về cùng một đồng hồ.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Bằng chứng (evidence)', definition: 'Bất cứ thứ gì ủng hộ hoặc bác bỏ một phát biểu về chuyện đã xảy ra: một dòng log, một ảnh bộ nhớ, một file, một bản ghi của tường lửa.' },
        { term: 'Thứ tự bay hơi (order of volatility)', definition: 'Quy tắc: thứ gì mất trước thì thu thập trước.' },
        { term: 'Chuỗi lưu giữ (chain of custody)', definition: 'Bản ghi đầy đủ về việc ai giữ một bằng chứng, lúc nào, và đã làm gì với nó.' },
        { term: 'Dòng thời gian (timeline)', definition: 'Mọi sự kiện từ mọi nguồn trong một danh sách, sắp theo thời gian đã hiệu chỉnh.' },
        { term: 'Lệch đồng hồ (clock skew)', definition: 'Chênh lệch giữa đồng hồ của một máy và giờ thật. Nếu chênh lệch lớn dần thì gọi là trôi (drift).' },
      ],
    },
    { type: 'heading', text: 'Thứ gì mất trước thì lấy trước' },
    {
      type: 'table',
      head: ['Bằng chứng', 'Tồn tại bao lâu', 'Điều chỉ mình nó nói được'],
      rows: [
        ['Kết nối đang mở, danh sách tiến trình', 'Vài giây tới vài phút', 'Ngay lúc này máy đang nói chuyện với ai, và chương trình nào đang làm việc đó'],
        ['Bộ nhớ', 'Tới khi mất điện', 'Chương trình chưa từng nằm trên đĩa, khoá, lệnh đã gõ vào shell'],
        ['Hệ thống file tạm như `/tmp` hay `/dev/shm`', 'Thường tới lần khởi động lại kế tiếp', 'Công cụ và file nén được đặt tạm'],
        ['Ổ đĩa', 'Tới khi bị ghi đè, kể cả file đã xoá', 'Thứ gì đã được cài, sửa và gỡ'],
        ['Log trên máy khác', 'Tới khi hết thời hạn lưu', 'Câu chuyện do một bên mà kẻ xâm nhập không với tới kể lại'],
        ['Bản sao lưu', 'Nhiều tháng', 'Lúc nào thì một file còn sạch'],
      ],
    },
    {
      type: 'p',
      text: 'RFC 3227 mô tả thứ tự này và kèm hai lời cảnh báo dễ quên. Đừng tắt máy trước khi thu thập xong. Và **đừng tin các chương trình trên máy đó**: kẻ xâm nhập có root có thể đã thay `ps` và `ls`, nên hãy mang theo công cụ của mình và ghi kết quả sang máy khác, đừng ghi lên chính ổ đĩa đang khám nghiệm. Trên cloud hay máy ảo thì dễ hơn, vì snapshot của đĩa, và nhiều khi cả của bộ nhớ, chụp được từ bên ngoài, nơi kẻ xâm nhập không có tiếng nói.',
    },
    {
      type: 'code',
      title: 'Những phút đầu trên một máy Linux đã cô lập (kết quả gửi sang máy chứa bằng chứng)',
      code: [
        '# trước hết ghi lại giờ ở đây và giờ của một đồng hồ đáng tin',
        "$ date -u +%FT%TZ; ssh evidence.shop.example 'date -u +%FT%TZ'",
        '2026-11-03T03:04:10Z',
        '2026-11-03T03:04:12Z',
        '',
        '# bản công cụ đáng tin, mount chỉ đọc',
        '$ /mnt/tools/ss -tupan | ssh evidence.shop.example "cat > case-0117/ss.txt"',
        '$ /mnt/tools/ps -eo pid,ppid,user,lstart,cmd | ssh evidence.shop.example "cat > case-0117/ps.txt"',
        '$ /mnt/tools/ls -l /proc/*/exe 2>/dev/null | grep deleted',
        'lrwxrwxrwx 1 root root 0 Nov  3 03:01 /proc/4418/exe -> /dev/shm/.k (deleted)',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Dòng cuối cho thấy vì sao thứ tự lại quan trọng. Có một chương trình đang chạy mà file của nó đã bị xoá, và vốn chưa từng nằm trên ổ đĩa. Chừng nào tiến trình còn sống, nội dung của nó vẫn chép ra được từ `/proc/4418/exe`. Sau khi khởi động lại, thậm chí chẳng ai biết nó từng tồn tại.',
    },
    { type: 'heading', text: 'Cô lập, nhưng đừng tắt máy' },
    {
      type: 'p',
      text: 'Hãy cắt máy khỏi mạng ở switch hoặc bằng security group, chỉ chừa đường tới máy chứa bằng chứng. Hãy làm việc đó từ **bên ngoài**: quy tắc tường lửa đặt ngay trên máy thì ai có root trên đó cũng gỡ được. Hãy quyết định từ trước ai được phép làm, vì lúc ba giờ sáng đó là câu hỏi tốn thời gian nhất. Rồi bên kinh doanh muốn máy chủ trở lại, và họ có lý. Hãy thống nhất một mốc giờ, chụp snapshot, và cài lại trên vùng lưu trữ **mới** trong khi vẫn giữ ổ đĩa cũ. Máy cài lại mà vẫn dùng mật khẩu cũ và còn nguyên lỗ hổng cũ thì sẽ được ghé thăm lần nữa, nên hãy vá lối vào trước.',
    },
    { type: 'heading', text: 'Hash và chuỗi lưu giữ' },
    {
      type: 'code',
      title: 'Đóng băng trước, xem sau',
      code: [
        '$ sha256sum shop-disk.img | tee shop-disk.img.sha256',
        '8d1f5c0e…b41a  shop-disk.img',
        '$ chmod 0440 shop-disk.img            # và từ giờ chỉ mount ở chế độ chỉ đọc',
        '',
        '# case-0117/custody.txt, cất ở nơi người phân tích không ghi được',
        '2026-11-03T03:52Z  T. Ha     chụp snapshot máy shop, tạo ảnh đĩa, hash 8d1f5c0e…b41a',
        '2026-11-03T04:10Z  T. Ha     chép sang evidence.shop.example, L. Vo đã đối chiếu hash',
        '2026-11-04T08:30Z  L. Vo     tạo bản sao để phân tích, khoá bản gốc',
      ].join('\n'),
    },
    {
      type: 'p',
      text: '**Hash** chứng minh rằng file vẫn đúng là file của đêm đó. Nó không chứng minh gì về khoảng thời gian trước khi được tính, nên hãy tính ngay, và cất nó ở nơi mà không ai đang làm việc với bằng chứng sửa được. Hash để cạnh file chỉ chống được sự cố, không chống được con người. Chỉ làm việc trên bản sao. Nếu có bất kỳ khả năng nào vụ việc ra toà, tới công an hay bên bảo hiểm, hãy nói chuyện với bộ phận pháp lý trước khi bắt đầu: quy định mỗi nước một khác.',
    },
    { type: 'heading', text: 'Một dòng thời gian từ nhiều log' },
    {
      type: 'p',
      text: 'Không log nào một mình kể được cả câu chuyện. VPN biết địa chỉ công khai, máy chủ biết tài khoản, cơ sở dữ liệu biết câu truy vấn. Ghép lại thì thành một chuỗi, nhưng chỉ khi thời gian của chúng so sánh được với nhau. Dòng syslog kiểu cổ điển trông như `Nov  3 02:31:07`. RFC 3164 định nghĩa đúng như vậy: giờ địa phương, **không năm, không múi giờ**. RFC 5424 và phần lớn log JSON dùng mốc giờ đầy đủ như `2026-11-03T02:31:07Z`. Với mỗi nguồn, bạn cần hai câu trả lời, và câu thứ hai hay bị quên nhất:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Nó ghi theo múi giờ nào?** Hãy xem cấu hình, đừng đoán từ dòng log. Ứng dụng thường dùng múi giờ của tiến trình hay container, không phải của máy. Ở những nơi đổi giờ mùa hè, mỗi năm có một giờ xảy ra hai lần và một giờ khác không tồn tại.',
        '**Đồng hồ của nó sai bao nhiêu?** Hãy tìm một sự kiện mà một nguồn đáng tin cũng ghi lại: một lần đăng nhập cả hai đầu cùng log, một tác vụ định kỳ, một request có id. Phần chênh lệch còn lại sau khi trừ múi giờ chính là độ sai. Hãy kiểm tra ở cả đầu lẫn cuối khoảng thời gian, vì giữa chừng đồng hồ có thể trôi hoặc được chỉnh lại.',
      ],
    },
    {
      type: 'table',
      head: ['Nguồn', 'In ra', 'Múi giờ', 'Độ sai đồng hồ', 'Đã hiệu chỉnh (UTC)'],
      rows: [
        ['Máy chủ cửa hàng', '`02:14:30`', 'UTC', '0', '**02:14:30**'],
        ['Cổng VPN', '`09:10:04`', 'UTC+7', '0', '**02:10:04**'],
        ['Cơ sở dữ liệu', '`01:59:41`', 'UTC', 'chậm 26 phút', '**02:25:41**'],
      ],
    },
    {
      type: 'p',
      text: 'Gộp đúng như in ra thì bảng này nói rằng dữ liệu rời khỏi cơ sở dữ liệu trước khi có ai đăng nhập. **Kết quả đến trước nguyên nhân thì gần như luôn là do đồng hồ**, không phải do kẻ xâm nhập thứ hai. Cũng lỗi này có thể chỉ tay vào một con người: địa chỉ lấy từ pool VPN hay DHCP đổi chủ chỉ trong vài phút, nên một địa chỉ không kèm thời điểm chính xác thì chẳng nêu được tên ai. Thử thách trong toà nhà này bắt đầu từ đó. Trong dòng thời gian, hãy giữ dòng gốc cạnh giờ đã hiệu chỉnh và ghi lại từng phép hiệu chỉnh, để người khác làm lại được phép tính của bạn.',
    },
    { type: 'heading', text: 'Mốc giờ nào làm giả được' },
    {
      type: 'table',
      head: ['Mốc giờ', 'Ai đặt được', 'Đáng tin tới đâu'],
      rows: [
        ['`mtime` và `atime` của file', 'Chủ file, bằng `touch` hoặc một lời gọi hệ thống', 'Chỉ là lời khai. Nhiều công cụ giải nén khôi phục `mtime` cũ một cách hoàn toàn vô tội'],
        ['`ctime` của file', 'Không lời gọi hệ thống nào đặt được. Kernel lấy giờ hiện tại mỗi khi nội dung hay metadata thay đổi', 'Tốt. Root vẫn có thể vặn đồng hồ hoặc ghi thẳng vào đĩa'],
        ['Các dòng trong log trên máy', 'Bất kỳ ai có root', 'Tốt cho tới lúc có kẻ lên được root'],
        ['Thời điểm tới máy chủ log', 'Chỉ ai kiểm soát được máy chủ log', 'Rất tốt: một máy khác và một đồng hồ khác'],
        ['Bản ghi của bên khác: nhà mạng, tường lửa, máy chủ mail', 'Không ai trong nhà bạn', 'Rất tốt, và thường bị xoá sau vài tuần. Hãy hỏi ngay'],
      ],
    },
    {
      type: 'p',
      text: 'File có `ctime` mới hơn `mtime` rất nhiều chưa chứng minh được gì, vì cài một gói phần mềm cũng trông y như vậy. Đó là lý do để nhìn kỹ hơn, nhất là khi `ctime` ấy nằm trong khung thời gian bị xâm nhập. Với container hay bản sao lưu đã khôi phục, hãy nhớ rằng việc chép file cho mọi file một `ctime` mới.',
    },
    { type: 'heading', text: 'Sự im lặng cũng là bằng chứng' },
    {
      type: 'p',
      text: 'Kẻ xoá log thường xoá quá tay. Một health check đăng nhập năm phút một lần, một cron job, một máy chủ thời gian cứ mười lăm phút lại trả lời: đó là nhịp tim của một cỗ máy. Nếu nhịp tim ngừng từ 02:10 tới 02:45 mà không ai khởi động lại gì, bạn chưa biết ai và chuyện gì, nhưng bạn biết **lúc nào**. Hãy nhìn vào khung giờ đó trên mọi máy mà kẻ xâm nhập không kiểm soát. So những gì máy chủ còn giữ với những gì máy chủ log đã nhận. Phần chênh lệch là danh sách những dòng mà ai đó muốn chúng biến mất. Hãy đặt cảnh báo cho việc này nữa: một nguồn bỗng im bặt cũng đáng gọi người dậy, không chỉ nguồn đang la to. Windows thậm chí còn ghi lại việc log bảo mật bị xoá, bằng event 1102.',
    },
    { type: 'heading', text: 'Quyết định từ lâu trước báo động' },
    {
      type: 'list',
      items: [
        '**Gửi log đi ngay khi ghi**, tới một máy có người quản trị khác, nơi các nguồn chỉ được thêm dòng chứ không sửa, không xoá.',
        '**Giữ đủ lâu.** Kẻ xâm nhập thường chỉ bị phát hiện sau nhiều tuần hay nhiều tháng, nên ba mươi ngày có thể không lùi tới lần đăng nhập đầu tiên. Cách dung hoà thường thấy là vài tuần tìm kiếm được nhanh, cộng với kho lưu lâu hơn trên vùng lưu trữ rẻ.',
        '**Nhưng không giữ mãi mãi.** Log có địa chỉ và tên người, nên luật bảo vệ dữ liệu cá nhân áp dụng cho nó. Hãy chốt một thời hạn có lý do, và hết hạn thì xoá thật. Việc giữ lại để phục vụ một cuộc điều tra đang diễn ra là ngoại lệ, và phải được ghi thành văn bản.',
        '**Một giờ duy nhất.** NTP ở mọi nơi, UTC trong mọi log, mốc giờ có ghi múi giờ. Hãy báo động khi một máy mất liên lạc với máy chủ thời gian.',
        '**Luyện tập.** Mỗi năm một lần, chụp snapshot một máy thử nghiệm, tính hash và dựng dòng thời gian từ ba log. Bạn sẽ phát hiện ra chẳng ai có quyền xem log tường lửa vào lúc điều đó còn vô hại.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Hãy ghi sự kiện, và ghi rõ đâu là phỏng đoán',
      text: '"Lúc 02:31:07 UTC, tài khoản `maint` xuất danh sách khách hàng từ 10.8.0.14" là một sự kiện có nguồn. "Nhà thầu đã đánh cắp dữ liệu của chúng ta" là một kết luận, và nhiều khả năng là sai, vì tài khoản đó đã được sử dụng, chưa chắc bởi chủ của nó. Báo cáo sẽ được chuyển tiếp đi nhiều nơi. Hãy nêu tên tài khoản, đừng nêu tên người, cho tới khi đã có ai nói chuyện với chính họ.',
    },
  ],
  check: [
    {
      question: 'Một máy chủ đã bị chiếm và phải cài lại sau hai tiếng. Nó đã được cắt khỏi mạng. Bạn thu thập gì trước tiên?',
      options: ['Toàn bộ ổ đĩa, vì chứa nhiều dữ liệu nhất', 'Các file cấu hình, vì cần cho bản cài mới', 'Danh sách kết nối và tiến trình đang chạy, rồi tới bộ nhớ', 'Log của tháng trước, kẻo hết hạn'],
      answer: 2,
      explanation: 'Kết nối và tiến trình chỉ tồn tại vài phút, còn bộ nhớ thì mất khi mất điện. Ổ đĩa chờ được. Nếu tầng lưu trữ chụp được snapshot thì chỉ mất chốc lát, còn ảnh đĩa tạo sau.',
    },
    {
      question: 'Sau khi đổi hết múi giờ, log cơ sở dữ liệu vẫn cho thấy lượt xuất dữ liệu xảy ra trước lần đăng nhập đầu tiên 26 phút. Lời giải thích khả dĩ nhất là gì?',
      options: ['Đồng hồ của cơ sở dữ liệu chạy chậm', 'Đã có kẻ xâm nhập thứ hai ở bên trong', 'Log đăng nhập bị làm giả', 'Cơ sở dữ liệu ghi theo giờ địa phương'],
      answer: 0,
      explanation: 'Các múi giờ chênh nhau chẵn giờ, hoặc 30 hay 45 phút ở một vài nơi. Con số lẻ thì chỉ ra đồng hồ sai. Hãy đo bằng một sự kiện mà một nguồn đáng tin cũng ghi lại, rồi hiệu chỉnh các dòng.',
    },
    {
      question: 'Với kẻ có root trên máy chủ, mốc giờ nào dưới đây khó làm giả nhất?',
      options: ['mtime của một file trên máy chủ', 'Giờ trong một dòng của /var/log/auth.log', 'atime của một file trên máy chủ', 'Thời điểm một dòng log tới máy chủ log riêng biệt'],
      answer: 3,
      explanation: 'Nó do một máy khác ghi, có đồng hồ riêng và người quản trị riêng. Mọi thứ trên chính máy chủ đều nằm trong tầm tay root, dù ctime tốn công hơn mtime thấy rõ.',
    },
    {
      question: 'Log trên máy không có dòng nào từ 02:10 tới 02:45, kể cả dòng của health check chạy năm phút một lần. Điều đó cho bạn biết gì?',
      options: ['Trong khoảng đó không có chuyện gì xảy ra', 'Phải nhìn vào lúc nào, trên những máy mà kẻ xâm nhập không kiểm soát', 'Health check bị hỏng và có thể bỏ qua', 'Kẻ xâm nhập là ai'],
      answer: 1,
      explanation: 'Nhịp tim bị mất cho thấy có dòng đã bị xoá hoặc việc ghi log đã bị dừng. Nó cho bạn một khung giờ, và máy chủ log, tường lửa cùng VPN sẽ lấp đầy khung giờ đó.',
    },
  ],
};
