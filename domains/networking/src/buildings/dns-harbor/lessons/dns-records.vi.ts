import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một cây tên miền' },
    {
      type: 'p',
      text: 'DNS là một cơ sở dữ liệu phân tán ánh xạ tên sang dữ liệu, thường gặp nhất là sang địa chỉ IP. Tên được đọc từ phải sang trái: `shop.techverse.example.` bắt đầu ở **root** (dấu chấm cuối cùng), đi qua tên miền cấp cao nhất (**TLD**) `example`, đến tên miền `techverse.example` và kết thúc ở máy `shop`. Không máy chủ nào biết hết mọi thứ. Mỗi cấp chỉ biết ai chịu trách nhiệm cho cấp ngay bên dưới và **uỷ quyền** (delegate) cho họ.',
    },
    {
      type: 'terms',
      items: [
        {
          term: 'Zone',
          definition: 'Phần của cây tên miền do một tổ chức quản lý và công bố, ví dụ `techverse.example` cùng toàn bộ bản ghi (record) của nó.',
        },
        {
          term: 'Máy chủ có thẩm quyền (authoritative)',
          definition: 'Giữ dữ liệu thật của một zone và trả lời từ chính dữ liệu đó. `ns1.techverse.example` (`192.0.2.53`) có thẩm quyền với `techverse.example`. Nó không bao giờ đi hỏi ai khác.',
        },
        {
          term: 'Recursive resolver',
          definition: 'Chạy việc thay cho client: bắt đầu từ root, lần theo các referral cho đến khi có câu trả lời, rồi lưu vào cache. Ở đây là `198.51.100.53`.',
        },
        {
          term: 'Stub resolver',
          definition: 'Client nhỏ nằm sẵn trong hệ điều hành của bạn. Nó gửi một câu hỏi tới recursive resolver và chờ một câu trả lời hoàn chỉnh.',
        },
      ],
    },
    { type: 'heading', text: 'Các loại record' },
    {
      type: 'table',
      head: ['Loại', 'Chứa gì', 'Ví dụ'],
      rows: [
        ['A', 'Địa chỉ IPv4 của một tên', '`shop.techverse.example. 300 IN A 198.51.100.80`'],
        ['AAAA', 'Địa chỉ IPv6 của một tên', '`shop.techverse.example. 300 IN AAAA 2001:db8::80`'],
        ['CNAME', 'Bí danh: "hãy tra tên kia thay cho tên này"', '`www.techverse.example. 300 IN CNAME shop.techverse.example.`'],
        ['MX', 'Các mail server của tên miền, kèm độ ưu tiên (số nhỏ nhất được thử trước)', '`techverse.example. 3600 IN MX 10 mail.techverse.example.`'],
        ['NS', 'Các name server có thẩm quyền với một zone', '`techverse.example. 86400 IN NS ns1.techverse.example.`'],
        ['TXT', 'Văn bản tự do: chính sách mail SPF, bằng chứng sở hữu tên miền', '`techverse.example. 3600 IN TXT "v=spf1 mx -all"`'],
        [
          'SOA',
          'Start of authority: máy chủ chính, địa chỉ liên hệ, số serial và các mốc thời gian của zone',
          '`techverse.example. 3600 IN SOA ns1.techverse.example. hostmaster.techverse.example. 2026122301 7200 3600 1209600 300`',
        ],
        ['PTR', 'Tra ngược: từ địa chỉ về lại tên', '`80.100.51.198.in-addr.arpa. 3600 IN PTR shop.techverse.example.`'],
      ],
    },
    {
      type: 'code',
      title: 'Hỏi resolver',
      code: [
        '$ dig shop.techverse.example',
        '',
        ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 40213',
        ';; flags: qr rd ra; QUERY: 1, ANSWER: 1, AUTHORITY: 0, ADDITIONAL: 1',
        '',
        ';; QUESTION SECTION:',
        ';shop.techverse.example.        IN      A',
        '',
        ';; ANSWER SECTION:',
        'shop.techverse.example. 287     IN      A       198.51.100.80',
        '',
        ';; Query time: 2 msec',
        ';; SERVER: 198.51.100.53#53(198.51.100.53) (UDP)',
      ].join('\n'),
    },
    { type: 'heading', text: 'TTL và cache' },
    {
      type: 'p',
      text: 'Mỗi record mang một **TTL** (time to live) tính bằng giây: resolver được dùng lại câu trả lời trong bao lâu trước khi phải hỏi lại. Ở kết quả phía trên, TTL là 287 chứ không phải 300: câu trả lời đến từ cache của resolver, 13 giây sau khi nó được lấy về. Cache giúp DNS nhanh, và cũng là lý do một thay đổi không hiện ra ở mọi nơi cùng lúc. Chẳng có gì "lan truyền" cả: câu trả lời cũ đơn giản là sống đến khi hết TTL. **Câu trả lời phủ định cũng được cache.** Nếu một tên không tồn tại, resolver ghi nhớ điều đó trong khoảng thời gian lấy từ record SOA của zone (300 giây trong ví dụ), nên một tên bạn tra ngay trước khi tạo sẽ còn "mất tích" thêm một lúc.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Lên kế hoạch thay đổi',
      text: 'Hãy hạ TTL từ sớm trước khi chuyển đổi (trước ít nhất một chu kỳ TTL cũ), thực hiện thay đổi, rồi nâng TTL trở lại. Với TTL 300, một sai sót sẽ biến mất khỏi mọi cache trong vòng năm phút; với 86400, nó nằm lại cả ngày.',
    },
    { type: 'heading', text: 'Uỷ quyền và chuỗi referral' },
    {
      type: 'p',
      text: 'Zone cha không sao chép record của zone con. Nó chỉ công bố các **record NS** cho biết ai có thẩm quyền: các máy chủ `.example` trả lời mọi câu hỏi về `techverse.example` bằng một **referral** (lời chỉ đường) tới `ns1.techverse.example`. Có một chỗ vướng: name server ấy lại nằm ngay trong zone mà nó phục vụ, tức là phải có zone mới tìm được zone. Vì vậy zone cha gửi kèm **glue**: record A `ns1.techverse.example → 192.0.2.53`, đi cùng với referral. Khi cache còn trống, resolver lần theo chuỗi từ trên xuống:',
    },
    {
      type: 'sequence',
      title: 'Phân giải shop.techverse.example khi cache còn trống',
      actors: ['Laptop (stub)', 'Recursive resolver', 'Root 192.0.2.1', '.example 192.0.2.10', 'ns1 192.0.2.53'],
      messages: [
        { from: 0, to: 1, label: 'shop.techverse.example A?', note: 'tới 198.51.100.53, yêu cầu đệ quy' },
        { from: 1, to: 2, label: 'shop.techverse.example A?' },
        { from: 2, to: 1, label: 'Referral: NS của .example', note: 'glue: 192.0.2.10' },
        { from: 1, to: 3, label: 'shop.techverse.example A?' },
        { from: 3, to: 1, label: 'Referral: NS ns1.techverse.example', note: 'glue: 192.0.2.53' },
        { from: 1, to: 4, label: 'shop.techverse.example A?' },
        { from: 4, to: 1, label: 'A 198.51.100.80, TTL 300', note: 'câu trả lời có thẩm quyền' },
        { from: 1, to: 0, label: 'A 198.51.100.80', note: 'được cache trong 300 giây' },
      ],
    },
    { type: 'heading', text: 'NXDOMAIN và SERVFAIL' },
    {
      type: 'p',
      text: 'Cả hai đều kết thúc bằng "trang web không mở được", nhưng chúng chỉ về hai hướng ngược nhau. `NXDOMAIN` là một câu trả lời dứt khoát từ zone. `SERVFAIL` nghĩa là resolver chưa hề nhận được câu trả lời nào dùng được.',
    },
    {
      type: 'table',
      head: ['Phản hồi', 'Ý nghĩa', 'Nguyên nhân thường gặp'],
      rows: [
        [
          '`NXDOMAIN`',
          'Một khẳng định có thẩm quyền: tên này không tồn tại, với bất kỳ loại record nào.',
          'Gõ sai tên, record chưa từng được tạo, hoặc truy vấn rơi vào nhầm zone.',
        ],
        [
          '`NOERROR` với phần answer rỗng',
          'Tên có tồn tại nhưng không có record thuộc loại được hỏi (thường gọi là NODATA).',
          'Hỏi AAAA trong khi chỉ có record A.',
        ],
        [
          '`SERVFAIL`',
          'Resolver đã thử nhưng không lấy được câu trả lời dùng được. Nó không nói gì về việc tên có tồn tại hay không.',
          'Uỷ quyền trỏ tới một máy chủ không phục vụ zone, glue sai, name server không liên lạc được, hoặc xác thực DNSSEC thất bại.',
        ],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Quy tắc của CNAME',
      text: 'Một tên đã có `CNAME` thì **không được có record nào khác**: bí danh thay thế cho cả cái tên. Vì thế CNAME không thể đặt ở **zone apex** (chính `techverse.example`), nơi bắt buộc phải có record SOA và NS. Ở đó hãy dùng record A và AAAA, hoặc tính năng ALIAS/flattening của nhà cung cấp DNS. Record MX và NS cũng phải trỏ tới tên có record địa chỉ, không bao giờ trỏ tới một CNAME.',
    },
  ],
  check: [
    {
      question: 'Bạn đổi record A của shop.techverse.example, vốn có TTL 3600. Bốn mươi phút sau vẫn có người dùng truy cập vào server cũ. Vì sao?',
      options: [
        'Thay đổi chưa lan truyền từ các root server xuống các TLD server',
        'Resolver của họ vẫn giữ câu trả lời cũ trong cache và được phép dùng lại cho đến khi hết TTL',
        'Máy chủ có thẩm quyền chỉ áp dụng thay đổi khi số serial của SOA là số chẵn',
        'Trình duyệt bỏ qua DNS với những trang đã từng truy cập',
      ],
      answer: 1,
      explanation: 'Máy chủ có thẩm quyền phục vụ record mới ngay lập tức. Những resolver đã lấy record cũ có thể tiếp tục trả lời từ cache trong tối đa 3600 giây. Root và TLD server chưa bao giờ giữ record này: chúng chỉ biết việc uỷ quyền.',
    },
    {
      question: 'Resolver trả về SERVFAIL cho shop.techverse.example, nhưng khi hỏi thẳng 192.0.2.53 thì nhận được record A đúng. Nguyên nhân có khả năng nhất là gì?',
      options: [
        'Record A đã bị xoá khỏi zone',
        'TTL của record quá thấp',
        'Laptop còn một mục cũ trong cache cục bộ',
        'Việc uỷ quyền ở zone cha (NS hoặc glue) dẫn resolver tới một máy chủ không trả lời cho zone',
      ],
      answer: 3,
      explanation: 'Dữ liệu của zone vẫn ổn, vì máy chủ có thẩm quyền trả lời đúng khi được hỏi trực tiếp. SERVFAIL nghĩa là resolver không tự đi tới đó được theo con đường từ root, tức là vấn đề nằm ở việc uỷ quyền: record NS sai hoặc glue sai ở zone cha (hoặc xác thực DNSSEC thất bại). Một record bị xoá sẽ cho NXDOMAIN hoặc câu trả lời rỗng, không phải SERVFAIL.',
    },
    {
      question: 'Vì sao chính techverse.example không thể là một CNAME trỏ tới host name của CDN?',
      options: [
        'Một tên có CNAME thì không được có record nào khác, mà zone apex bắt buộc phải có record SOA và NS',
        'Record CNAME chỉ hoạt động với những tên bắt đầu bằng www',
        'CNAME chỉ được trỏ tới một tên nằm trong cùng zone',
        'Resolver từ chối đi theo CNAME của những tên ngắn hơn ba nhãn',
      ],
      answer: 0,
      explanation: 'CNAME thay thế cho cả cái tên, nên không gì khác được tồn tại bên cạnh nó. Apex của một zone luôn mang record SOA và NS, vì vậy không thể đặt CNAME ở đó. Đó là lý do các nhà cung cấp có record ALIAS hoặc CNAME flattening, được trả lời như record A/AAAA thông thường.',
    },
    {
      question: 'Trong referral cho techverse.example, vì sao TLD server .example gửi kèm một record A cho ns1.techverse.example?',
      options: [
        'Để resolver khỏi phải cache record NS',
        'Vì TLD server có thẩm quyền với mọi địa chỉ nằm bên dưới nó',
        'Vì name server nằm ngay trong zone đang được uỷ quyền: thiếu glue này, resolver phải có zone mới tìm được máy chủ của chính zone đó',
        'Vì record NS chỉ được chứa địa chỉ IP',
      ],
      answer: 2,
      explanation: 'Record NS chứa tên chứ không chứa địa chỉ. Khi tên đó nằm trong chính zone được uỷ quyền, địa chỉ của nó chỉ có thể lấy từ zone ấy, tức là một vòng phụ thuộc luẩn quẩn. Zone cha phá vòng này bằng cách đưa luôn địa chỉ dưới dạng glue.',
    },
  ],
};
