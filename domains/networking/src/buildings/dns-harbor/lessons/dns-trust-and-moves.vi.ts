import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Hai câu hỏi khác nhau: có đúng không, và ai đang đọc cùng?' },
    {
      type: 'p',
      text: 'Bài học đầu tiên của công trình này đã theo một truy vấn từ root tới `ns1`. Mọi thông điệp trên đường đi đều là văn bản thường trên UDP. Ai chuyển tiếp gói tin cũng đọc được câu hỏi, và sửa được cả câu trả lời. Có hai nhóm công nghệ xử lý chuyện này và chúng hay bị nhầm với nhau. **DNSSEC** ký lên dữ liệu, để resolver biết câu trả lời có đúng là thứ chủ zone đã công bố hay không. Nó không che giấu gì cả. **DoT và DoH** mã hoá kết nối giữa client và resolver, để không ai trên đoạn đó đọc hay sửa được. Chúng không nói gì về việc bản thân resolver có nói thật hay không.',
    },
    { type: 'heading', text: 'DNSSEC: chữ ký, khoá và một dấu vân tay ở zone cha' },
    {
      type: 'terms',
      items: [
        { term: 'RRSIG', definition: 'Chữ ký trên một RRset, tức là trên toàn bộ bản ghi có cùng tên và cùng loại. Nó ghi rõ khoá nào đã ký (**key tag**), cùng ngày bắt đầu và ngày hết hạn. Zone nào không được ký lại kịp thời sẽ tự hỏng.' },
        { term: 'DNSKEY', definition: 'Khoá công khai của zone, công bố ngay trong zone. Cờ 256 là **ZSK** (khoá ký zone), 257 là **KSK** (khoá ký khoá).' },
        { term: 'ZSK và KSK', definition: 'ZSK ký các bản ghi thông thường. KSK chỉ ký bộ DNSKEY. Nhờ tách đôi như vậy, đổi ZSK không cần hỏi ai; chỉ khi đổi KSK mới phải động tới zone cha. Một khoá cũng có thể làm cả hai việc (CSK).' },
        { term: 'DS', definition: 'Delegation signer: mã băm của KSK, công bố ở zone **cha** và do zone cha ký. Nó tới được registry thông qua nhà đăng ký tên miền (registrar) của bạn.' },
        { term: 'NSEC, NSEC3', definition: 'Các bản ghi có chữ ký, chứng minh một tên hay một loại bản ghi **không** tồn tại.' },
      ],
    },
    {
      type: 'stack',
      title: 'Chuỗi tin cậy của www.shop.example, từ trên xuống',
      layers: [
        { label: 'Trust anchor: KSK của root', detail: 'đi kèm phần mềm resolver; từ 11/10/2026 là khoá có tag 38696', tone: 'primary' },
        { label: 'Zone root', detail: 'bộ DNSKEY do KSK của root ký; bản ghi DS cho example do ZSK của root ký', tone: 'muted' },
        { label: 'example', detail: 'bộ DNSKEY khớp với DS đó; bản ghi DS cho shop.example do ZSK của example ký', tone: 'muted' },
        { label: 'shop.example', detail: 'bộ DNSKEY khớp với DS đó; ZSK ký các bản ghi', tone: 'accent' },
        { label: 'www.shop.example A 198.51.100.80', detail: 'RRSIG do ZSK của shop.example tạo', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'Resolver có xác thực luôn đi tới một trong ba kết luận. **Secure**: mọi mắt xích đã được kiểm tra. **Insecure**: zone cha chứng minh bằng chữ ký rằng không có bản ghi DS, vậy zone chỉ đơn giản là không ký và câu trả lời đi qua như trước nay. **Bogus**: có bản ghi DS nhưng thứ gì đó bên dưới không khớp. Câu trả lời bogus bị vứt bỏ và client nhận `SERVFAIL`. Khác biệt giữa hai trường hợp sau nằm ở bản ghi DS. Vì thế một bản ghi DS bị bỏ quên còn tệ hơn không có DNSSEC, và cũng vì thế kẻ tấn công có gỡ hết chữ ký đi cũng chẳng ích gì.',
    },
    {
      type: 'code',
      title: 'Cùng một tên qua resolver có xác thực, rồi một tên bị hỏng khi tắt kiểm tra',
      code: [
        '$ dig @203.0.113.9 www.shop.example +dnssec',
        ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 5150',
        ';; flags: qr rd ra ad; QUERY: 1, ANSWER: 2, AUTHORITY: 0, ADDITIONAL: 1',
        '                   ^^ authenticated data: resolver này đã kiểm tra chuỗi',
        'www.shop.example.  300  IN  A      198.51.100.80',
        'www.shop.example.  300  IN  RRSIG  A 13 3 300 20270104000000 20261221000000 34505 shop.example. 9dqe1u…',
        '#                                    |  |  |  hết hạn        hiệu lực từ    key tag',
        '#                         thuật toán ┘  |  └ TTL gốc',
        '#                               số nhãn ┘',
        '',
        '$ dig @203.0.113.9 broken.example            # status: SERVFAIL',
        '$ dig @203.0.113.9 broken.example +cd        # tắt kiểm tra: status: NOERROR, có địa chỉ',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: '+cd tách được hai loại SERVFAIL',
      text: 'Nếu truy vấn thất bại mà cùng truy vấn đó thêm `+cd` lại thành công, thì dữ liệu lấy được và vấn đề nằm ở bước xác thực. Nếu cả hai đều thất bại, hãy xem uỷ quyền và các máy chủ trước. Nhiều resolver còn gửi kèm **Extended DNS Error** (RFC 8914), ví dụ mã 7 khi chữ ký hết hạn, 9 khi không DNSKEY nào khớp bản ghi DS, hoặc 22 khi không liên lạc được máy chủ có thẩm quyền nào.',
    },
    {
      type: 'p',
      text: '**Chứng minh một tên không tồn tại.** Nếu câu "không có tên này" không được ký, kẻ tấn công có thể làm biến mất bất kỳ tên nào. Máy chủ không thể ký sẵn câu đó cho mọi cái tên người ta nghĩ ra, nên nó ký các **khoảng trống**. Mọi tên được sắp thứ tự, và bản ghi **NSEC** ở `api` nói "tên kế tiếp là `mail`"; thế là chứng minh được `blog` không có. Tác dụng phụ là cứ lần theo chuỗi sẽ liệt kê được cả zone. **NSEC3** thì sắp xếp và công bố mã băm của tên. Cách đó chặn được người đọc lướt qua, nhưng mã băm vẫn đoán được offline bằng từ điển. Vì vậy RFC 9276 khuyên dùng NSEC nếu không cần NSEC3, còn nếu cần thì: 0 vòng lặp thêm và salt rỗng, vì tăng hai thứ này chỉ làm tốn sức resolver chứ gần như không cản được kẻ tấn công. Trong cả hai trường hợp, đừng coi tên máy là bí mật.',
    },
    { type: 'heading', text: 'Những gì chữ ký không bảo vệ' },
    {
      type: 'list',
      items: [
        '**Sự riêng tư.** Câu hỏi và câu trả lời vẫn đọc được với mọi người trên đường đi.',
        '**Chặng cuối.** Laptop thường tin vào bit `ad` của resolver, mà bit đó không có chữ ký. Hãy mã hoá chặng này, hoặc chạy một resolver có xác thực ngay trên máy.',
        '**Dữ liệu sai nhưng được ký đàng hoàng.** Ai vào được tài khoản của bạn ở nhà cung cấp hay registrar thì công bố và ký gì cũng được. Hãy khoá tên miền và bắt buộc MFA mạnh ở đó.',
        '**Mọi thứ sau khi có địa chỉ.** DNSSEC không mã hoá kết nối tới máy chủ và không ngăn được route bị chiếm đoạt. Ở đoạn đó, TLS lo việc kiểm tra.',
        '**Người dùng những resolver không xác thực.** Họ nhận bất cứ thứ gì tới nơi, có ký hay không.',
      ],
    },
    { type: 'heading', text: 'DoT và DoH: che được gì, và che với ai' },
    {
      type: 'table',
      head: ['Cách truyền', 'Trên đường truyền', 'Mạng nội bộ thấy', 'Resolver thấy'],
      rows: [
        ['DNS thường', 'UDP và TCP cổng 53', 'Mọi tên bạn tra; sửa được câu trả lời', 'Địa chỉ của bạn và mọi tên'],
        ['DNS over TLS (RFC 7858)', 'TCP cổng 853', 'Rằng bạn dùng DNS mã hoá, và với ai. Một cổng riêng, dễ bị chặn', 'Địa chỉ của bạn và mọi tên'],
        ['DNS over HTTPS (RFC 8484)', 'HTTPS trên cổng 443', 'Một kết nối HTTPS tới resolver, khó phân biệt với lưu lượng web khác', 'Địa chỉ của bạn và mọi tên'],
        ['Oblivious DoH (RFC 9230)', 'HTTPS qua một proxy', 'Một kết nối HTTPS tới proxy', 'Các tên nhưng không thấy địa chỉ của bạn; proxy thì ngược lại'],
      ],
    },
    {
      type: 'p',
      text: 'Như vậy mã hoá chỉ dời chỗ sự hiểu biết: quán cà phê hay nhà mạng không còn danh sách tên nữa, còn đơn vị vận hành resolver thì vẫn có. Mạng cũng vẫn thấy các địa chỉ IP bạn kết nối tới và, nếu không dùng Encrypted Client Hello, cả tên máy chủ trong lúc bắt tay TLS. Trong công ty còn một hệ quả nữa. Trình duyệt dùng resolver DoH riêng sẽ đi vòng qua DNS nội bộ, nên tên nội bộ không chạy và bộ lọc mất tác dụng. Hãy quyết định bằng chính sách: cung cấp resolver mã hoá của chính bạn và cấu hình thiết bị dùng nó. Giữa resolver và các máy chủ có thẩm quyền, phần lớn lưu lượng vẫn là văn bản thường; ở đó, thứ bảo vệ câu trả lời là DNSSEC.',
    },
    { type: 'heading', text: 'Chuyển zone sang nhà cung cấp khác' },
    {
      type: 'p',
      text: 'Trong DNS không có gì "lan truyền"; chỉ có cache hết hạn. Một lần chuyển là an toàn khi tại mọi thời điểm, **mọi tổ hợp bản ghi cũ và mới mà một cache có thể đang giữ đều dẫn tới câu trả lời dùng được**. Có ba chiếc đồng hồ chạy cùng lúc. Chỉ chiếc đầu tiên là của bạn: TTL của các bản ghi NS và DNSKEY trong chính zone của bạn. Uỷ quyền và bản ghi DS sống bao lâu là do registry quyết định. Với `.com`, đó là 172800 s (hai ngày) và 86400 s (một ngày). Nhiều resolver theo bản ghi NS trong zone của bạn, số khác theo bản của registry, nên nhà cung cấp cũ phải tiếp tục chạy theo thời gian dài hơn trong hai cái. Nhớ đổi cả các bản ghi NS bên trong zone, ở cả hai nhà cung cấp.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Chép zone rồi so sánh: hỏi cả hai nhà cung cấp từng bản ghi và xem chỗ khác nhau.',
        'Hạ TTL của các bản ghi NS, DNSKEY và địa chỉ, rồi chờ hết một TTL **cũ**. Trước lúc đó cache vẫn giữ những bản sống dài.',
        'Gỡ bản ghi DS ở registrar và chờ hết TTL của nó. Giờ zone là không ký với tất cả mọi người, và vẫn chạy với tất cả mọi người.',
        'Đổi name server ở registrar. Để nhà cung cấp cũ chạy tiếp với cùng dữ liệu ít nhất bằng TTL của uỷ quyền.',
        'Khi không cache nào còn dẫn tới nhà cung cấp cũ, thêm bản ghi DS của KSK mới. Sau đó đóng tài khoản cũ và nâng TTL trở lại.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Chuyển mà không có lúc nào mất chữ ký',
      text: 'Nếu hai nhà cung cấp hợp tác, zone có thể luôn được ký: công bố bản ghi DS của cả hai KSK, và để mỗi bên thêm ZSK của bên kia vào bộ DNSKEY của mình. Khi đó resolver có thể ghép khoá đã cache từ bên này với câu trả lời do bên kia ký. Đây là mô hình **multi-signer** (RFC 8901), có tổ chức dùng lâu dài để có hai nhà cung cấp. Hãy chờ ít nhất một TTL của DS và một TTL của DNSKEY trước khi đổi name server.',
    },
    { type: 'heading', text: 'Ba cách khác để nhận nhầm câu "không"' },
    {
      type: 'p',
      text: '**Cache phủ định.** Câu "không tồn tại" cũng được cache, và thời gian do bản ghi SOA quyết định: số nhỏ hơn giữa TTL của chính nó và trường cuối cùng, vẫn được gọi là `minimum` (RFC 2308). Với `… 2026122201 7200 3600 1209600 86400`, một tên bị tra một phút trước khi bạn tạo ra nó có thể còn "không có" tới một ngày trong cache đó; nhiều resolver tự giới hạn mức này ở một tới ba giờ. NXDOMAIN được nhớ cho cả cái tên, còn câu trả lời rỗng chỉ được nhớ cho loại bản ghi đã hỏi. Hãy để trường này trong khoảng vài phút tới một giờ, và tạo bản ghi trước khi thông báo cho mọi người. Lỗi như SERVFAIL cũng được cache: ít nhất một giây, tối đa năm phút (RFC 9520).',
    },
    {
      type: 'p',
      text: '**Lame delegation** (uỷ quyền què). Zone cha nêu tên một máy chủ không phục vụ zone: nó trả `REFUSED`, hoặc trả lời không có thẩm quyền, hoặc im lặng. Khi chỉ một trong bốn máy chủ bị như vậy, nhiều lần tra chỉ chậm đi vì resolver thử máy kế tiếp, nên lỗi có thể nằm đó nhiều năm không ai biết. Nếu cái tên đó thuộc một nhà cung cấp hosting và đang bỏ trống, người khác có thể tạo zone của bạn ở đó. Hãy lấy danh sách của zone cha bằng `dig @<máy chủ của zone cha> shop.example NS +norec`, rồi hỏi từng máy chủ trong đó: `dig @<máy chủ> shop.example SOA +norec` phải trả về bản ghi kèm cờ `aa`. `dig +nssearch shop.example` là cách kiểm tra nhanh ban đầu, nhưng nó dùng các bản ghi NS mà resolver của bạn trả về, có thể khác với danh sách của zone cha.',
    },
    {
      type: 'p',
      text: '**Split horizon.** Cùng một tên có câu trả lời khác nhau ở trong và ở ngoài: `api.shop.example` là `10.0.3.20` trong văn phòng và `198.51.100.80` ở nơi khác, nhờ view của BIND hoặc một private zone trên cloud. Cách làm này hợp lệ, và gây ra ba bất ngờ kinh điển. Bản ghi chỉ thêm vào một phiên bản thì chỉ tồn tại với một nửa số người. Laptop mang câu trả lời nội bộ trong cache về nhà. Và một zone công khai có bản ghi DS đòi hỏi phiên bản nội bộ cũng phải được ký bằng khoá khớp, hoặc resolver nội bộ phải được dặn không xác thực zone đó. Dùng một tên riêng như `corp.shop.example` cho các máy nội bộ sẽ tránh được phần lớn rắc rối.',
    },
  ],
  check: [
    {
      question: 'Sau khi đổi nhà cung cấp, một tên miền chạy tốt qua resolver này và trả SERVFAIL qua resolver khác. Với `+cd`, resolver thứ hai cũng trả về địa chỉ đúng. Bạn xem chỗ nào trước?',
      options: [
        'TTL của bản ghi A, vì resolver thứ hai giữ địa chỉ cũ',
        'Bản ghi DS ở registry và bộ DNSKEY ở nhà cung cấp mới, vì bước xác thực thất bại trong khi dữ liệu vẫn lấy được',
        'Firewall trước các name server mới, vì resolver thứ hai bị chặn',
        'Số serial của bản ghi SOA, vì máy chủ phụ chưa chép zone',
      ],
      answer: 1,
      explanation: '`+cd` bảo resolver đừng xác thực. Nếu chỉ thế mà khác kết quả thì name server có trả lời và dữ liệu có tới nơi. Thứ hỏng là chuỗi tin cậy, và sau một lần chuyển, chỗ gãy thường gặp là giữa bản ghi DS ở zone cha và bộ khoá nhà cung cấp mới đang dùng.',
    },
    {
      question: 'Trình duyệt của bạn dùng DNS over HTTPS với một resolver công cộng. Ai vẫn lập được danh sách mọi tên bạn tra?',
      options: ['Không ai, vì truy vấn đã được mã hoá', 'Mạng Wi-Fi bạn đang dùng', 'Mọi router giữa bạn và resolver', 'Đơn vị vận hành resolver'],
      answer: 3,
      explanation: 'Lớp mã hoá kết thúc ở resolver, nơi phải đọc được tên thì mới trả lời được. Mạng nội bộ và các router chỉ thấy một kết nối HTTPS tới resolver, dù vẫn thấy những địa chỉ mà bạn kết nối tới sau đó.',
    },
    {
      question: 'Bản ghi NS trong zone của bạn có TTL 86400. Bạn hạ xuống 300 rồi mười phút sau đổi name server. Chuyện gì xảy ra?',
      options: [
        'Resolver nào vừa lấy bản ghi trước đó sẽ giữ bản cũ tới một ngày, vì TTL mới chỉ áp dụng cho những bản lấy sau khi đổi',
        'Mọi resolver chuyển theo trong 300 giây, vì TTL có hiệu lực ngay khi được công bố',
        'Registry từ chối thay đổi cho tới khi TTL cũ hết hạn',
        'Resolver trả về SERVFAIL, vì hai TTL mâu thuẫn nhau',
      ],
      answer: 0,
      explanation: 'TTL đi kèm từng bản sao. Resolver nào lấy bản ghi một phút trước khi bạn hạ TTL thì đang giữ một bản còn gần 86400 giây. Vì thế phải hạ TTL rồi chờ hết một TTL cũ, sau đó mới thay đổi.',
    },
    {
      question: 'Bạn gỡ bản ghi DS khỏi registry và ngay trong phút đó chuyển name server sang một nhà cung cấp không ký. Resolver có xác thực sẽ làm gì?',
      options: [
        'Coi zone là không ký ngay lập tức, vì bản ghi DS đã mất',
        'Tiếp tục dùng chữ ký của nhà cung cấp cũ',
        'Những resolver còn giữ bản ghi DS trong cache trông đợi chữ ký, không thấy, và trả về SERVFAIL cho tới khi bản đó hết hạn',
        'Hỏi root một bản ghi DS thay thế',
      ],
      answer: 2,
      explanation: 'Bản ghi DS trong cache vẫn hứa rằng zone có ký, và một câu trả lời không chữ ký dưới lời hứa đó là bogus. Thứ tự đúng là: gỡ DS, chờ hết trọn TTL của nó, rồi mới đổi những gì nằm bên dưới.',
    },
  ],
};
