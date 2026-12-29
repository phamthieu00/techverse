import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Bắt đầu từ một chiếc switch' },
    {
      type: 'p',
      text: 'Sáu người trong một phòng cần rất ít: một thiết bị của nhà mạng, một router có Wi-Fi, có thể thêm một chiếc **switch** nhỏ cho đủ ổ cắm. Mọi người ở chung một mạng và ai cũng tìm thấy ai. Như vậy không có gì sai. Chỉ là nó không đứng yên: có thêm người, rồi thêm phòng ban, rồi một địa điểm thứ hai ở đầu kia thành phố. Mỗi bước mang tới một vấn đề mà bước trước chưa có, và mỗi thiết bị trong một mạng lớn là lời giải cho một vấn đề như thế.',
    },
    {
      type: 'table',
      head: ['Quy mô', 'Vướng ở đâu', 'Thêm gì vào'],
      rows: [
        ['Một phòng, 6 người', 'thiếu ổ cắm mạng', 'một switch'],
        ['Ba phòng ban, 60 người', 'ai cũng với tới mọi thứ, và lời gọi broadcast nào cũng tới tất cả', 'mỗi phòng ban một VLAN'],
        ['Một toà nhà, 300 người', 'cả chục switch, và mọi thứ chen qua một router', 'một switch lõi biết định tuyến'],
        ['Nhiều địa điểm', 'ở giữa là Internet, nơi địa chỉ riêng không có nghĩa gì', 'VPN hoặc đường thuê riêng, và các router biết nói chuyện với nhau'],
      ],
    },
    { type: 'heading', text: 'Phòng ban: mỗi phòng một VLAN' },
    {
      type: 'p',
      text: '**VLAN** chia một switch thành nhiều mạng tách rời. Kế toán nhận số 20, kinh doanh số 10, khách số 50. Khi đó một vị khách hỏi quanh để tìm máy in chỉ gặp những vị khách khác, ngoài ra không gặp ai. Mạng cũng yên tĩnh hơn: máy nào cũng gọi to cho tất cả suốt cả ngày, và giờ tiếng gọi ấy chỉ làm phiền phòng của chính nó. Bản thân cái máy không hề hay biết. Nó thuộc về đâu là do cổng mà nó cắm vào quyết định.',
    },
    {
      type: 'p',
      text: 'Tách mạng thì có cái giá của nó: muốn đi từ mạng này sang mạng kia, phải có ai đó **định tuyến**. Người đó cần một địa chỉ trong từng mạng, và là gateway của các máy ở đấy. Ai định tuyến thì cũng có quyền từ chối, và luật giữa các phòng ban nằm ở chính chỗ này.',
    },
    {
      type: 'sequence',
      title: 'Từ một máy ở phòng kinh doanh tới máy chủ ở VLAN khác',
      actors: ['Máy tính, VLAN 10', 'Switch truy cập', 'Switch lõi', 'Máy chủ, VLAN 20'],
      messages: [
        { from: 0, to: 1, label: 'khung tin gửi cho gateway', note: 'dây này không có nhãn' },
        { from: 1, to: 2, label: 'vẫn khung tin đó, nhãn 10', note: 'trunk chở tất cả các VLAN' },
        { from: 2, to: 3, label: 'khung tin mới trong VLAN 20', note: 'đã định tuyến, phong bì mới' },
        { from: 3, to: 2, label: 'trả lời, gửi cho gateway' },
        { from: 2, to: 1, label: 'quay lại VLAN 10, nhãn 10' },
        { from: 1, to: 0, label: 'lại không còn nhãn' },
      ],
    },
    { type: 'heading', text: 'Truy cập, lõi, biên' },
    {
      type: 'stack',
      title: 'Hầu như mạng lớn nào cũng xếp theo thứ tự này',
      layers: [
        { label: 'Nhà mạng', detail: 'một địa chỉ công khai, hoặc vài cái', tone: 'muted' },
        { label: 'Biên: router và tường lửa', detail: 'lối ra ngoài, NAT, VPN, và ai được nói với ai', tone: 'warn' },
        { label: 'Lõi: một switch biết định tuyến', detail: 'mọi tầng gặp nhau ở đây, các VLAN tới nhau cũng ở đây', tone: 'primary' },
        { label: 'Truy cập: switch và bộ phát Wi-Fi', detail: 'ổ cắm, Wi-Fi và điện cho các thiết bị', tone: 'primary' },
        { label: 'Thiết bị', detail: 'máy tính, điện thoại, máy in, camera, máy chủ', tone: 'accent' },
      ],
    },
    {
      type: 'p',
      text: 'Switch truy cập cắm vào switch lõi, không cắm nối đuôi nhau thành một chuỗi dài. Trong một chuỗi, switch nào cũng phải chở thay cho mọi switch đứng sau nó, và một chiếc chết là cả phần sau chết theo. Có switch lõi thì thêm một tầng chỉ là thêm một switch và một sợi dây.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Ai định tuyến giữa các phòng ban?',
      text: 'Nếu là switch lõi thì dữ liệu ở lại trong toà nhà và đi rất nhanh, nhưng tường lửa không nhìn thấy nên cũng không cấm được gì. Nếu là tường lửa thì luật nào cũng có hiệu lực, đổi lại mọi thứ phải chen qua một chiếc hộp. Nhiều công ty dùng cả hai: các phòng ban bình thường gặp nhau ở switch lõi, còn khách và camera đi qua tường lửa.',
    },
    { type: 'heading', text: 'Quy hoạch địa chỉ' },
    {
      type: 'p',
      text: 'Địa chỉ cấp tới đâu hay tới đó sẽ làm khổ bạn nhiều năm. Quy hoạch tốt thì nhìn địa chỉ là biết ở địa điểm nào, phòng ban nào. Một cách hay dùng là lấy dải riêng `10.0.0.0` đến `10.255.255.255`: số thứ hai là địa điểm, số thứ ba là VLAN.',
    },
    {
      type: 'bitfield',
      title: '10.2.20.0/24: địa điểm 2, VLAN 20',
      width: 32,
      fields: [
        { label: 'Dải riêng: 10', bits: 8, tone: 'muted' },
        { label: 'Địa điểm: 2', bits: 8, tone: 'warn' },
        { label: 'VLAN: 20', bits: 8, tone: 'primary' },
        { label: 'Máy', bits: 8, tone: 'accent' },
      ],
    },
    {
      type: 'table',
      head: ['Phần của mạng', 'Địa chỉ', 'Vì sao'],
      rows: [
        ['Router', '`.1`', 'ai đoán cũng trúng'],
        ['Máy in, máy chủ', '`.2` đến `.19`', 'cố định, và nằm ngoài dải DHCP nên không bị cấp cho máy khác'],
        ['Máy tính, điện thoại', '`.20` đến `.250`', 'do DHCP cấp'],
        ['Cả một chi nhánh', '`10.2.0.0/16`', 'chỉ một route là đủ cho mọi VLAN ở đó'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Đừng bao giờ dùng một mạng ở hai nơi',
      text: 'Nếu trụ sở chính và chi nhánh cùng dùng `192.168.1.0/24` thì không VPN nào cứu được. Máy tính đi tìm `192.168.1.50` tin rằng đó là hàng xóm, nên chỉ hỏi quanh trong phòng mình và không bao giờ đưa gói tin cho router. Gần như vụ sáp nhập nào cũng gặp chuyện này, và cách giải quyết sạch sẽ là đổi địa chỉ cho một bên. Công ty nên tránh `192.168.0.x` và `192.168.1.x`: nhiều router ở nhà dùng đúng hai dải ấy.',
    },
    { type: 'heading', text: 'Một bộ phát, nhiều tên Wi-Fi' },
    {
      type: 'p',
      text: 'Một bộ phát có thể phát nhiều tên Wi-Fi, mỗi tên gắn với một VLAN: “Office” dẫn vào VLAN 10, “Guests” dẫn vào VLAN 50. Với switch thì đó là những VLAN bình thường, nên sợi dây tới bộ phát phải là trunk. Danh sách tên nên ngắn thôi. Mỗi tên tự giới thiệu khoảng mười lần một giây, và lấy mất thời gian trên sóng của tất cả mọi người. Cần bao nhiêu bộ phát thì tuỳ vào tường và số người, không chỉ tuỳ vào diện tích.',
    },
    { type: 'heading', text: 'Địa điểm thứ hai' },
    {
      type: 'table',
      head: ['', 'VPN', 'Đường thuê riêng'],
      rows: [
        ['Là gì', 'một đường hầm xuyên qua Internet', 'một đường truyền của riêng bạn do nhà mạng kéo'],
        ['Bao lâu thì có', 'một giờ, nếu hai bên đã có Internet', 'thường mất vài tuần tới vài tháng'],
        ['Chi phí', 'gần như không tốn gì', 'phí hằng tháng, thường khá cao'],
        ['Tốc độ', 'hôm nay Internet cho bao nhiêu thì được bấy nhiêu', 'ghi trong hợp đồng, và ổn định'],
        ['Ai đọc trộm được', 'không ai, vì đã mã hoá', 'nhà mạng có thể, trừ khi bạn mã hoá thêm'],
        ['Khi mất Internet', 'mất theo', 'vẫn chạy'],
      ],
    },
    {
      type: 'p',
      text: 'Cả hai đầu của VPN phải biết hai điều: đầu kia là ai, và phía sau đầu kia có những mạng nào. Nếu chỉ một bên biết thì câu hỏi đi được mà câu trả lời không bao giờ quay về.',
    },
    { type: 'heading', text: 'Router báo cho nhau biết' },
    {
      type: 'p',
      text: 'Có hai địa điểm thì gõ route bằng tay cũng được. Có mười địa điểm thì mỗi VLAN mới là một chuyến đi qua mười router, và thể nào cũng quên một cái. Vì thế router có thể tự kể cho nhau những gì mình biết. Trong một công ty, việc này thường do **OSPF** lo: vài giây một lần, mỗi router chào các hàng xóm, kể lại những mạng đang nối vào nó, rồi tính đường ngắn nhất tới từng mạng. Đường nào đứt thì lời chào ngừng, và tất cả cùng tính lại. Nếu còn một đường khác, chỉ vài giây sau dữ liệu đã đi đường đó, và không ai phải đứng dậy.',
    },
    { type: 'heading', text: 'Thứ gì cạn trước' },
    {
      type: 'table',
      head: ['Hạn mức', 'Đếm như thế này', 'Khi dùng hết'],
      rows: [
        ['Cổng', 'mỗi thiết bị cắm dây một cổng, thêm một cổng cho mỗi bộ phát Wi-Fi và mỗi đường lên switch lõi', 'bàn mới không có chỗ cắm'],
        ['Điện (PoE)', '20 điện thoại 6 W, 6 camera 8 W và 5 bộ phát 15 W là 243 W', 'switch 250 W không còn đủ cho bộ phát tiếp theo, và nó nằm im không sáng'],
        ['Địa chỉ', 'mỗi thiết bị một địa chỉ, tính cả điện thoại và khách; một dải /24 có chỗ cho 254', 'máy mới tới nhận `169.254.x.x`, còn máy của hôm qua vẫn chạy'],
      ],
    },
    {
      type: 'p',
      text: 'Không thứ nào trong ba thứ này báo trước. Mọi thứ đều chạy cho tới đúng thiết bị thừa ra đầu tiên, nên khi mua hãy chừa lại khoảng một phần tư.',
    },
    { type: 'heading', text: 'Chiếc hộp mà mọi thứ dựa vào' },
    {
      type: 'p',
      text: 'Chỉ vào bất kỳ chiếc hộp nào trong bản vẽ của bạn và hỏi: nếu đêm nay nó chết thì sáng mai ai không làm việc được? Với một switch truy cập thì là một phòng, và có sẵn một chiếc dự phòng trên kệ là đủ. Với switch lõi, tường lửa hay đường ra Internet thì là tất cả mọi người. Chỗ đó các công ty lớn mua mỗi thứ hai cái: hai đường truyền của hai nhà mạng, hai switch lõi, hai sợi dây đi hai lối khác nhau. Vòng khép kín tạo ra có chủ ý thì cần **Spanning Tree**, nếu không sợi dây thứ hai sẽ đánh sập mạng thay vì cứu nó.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'Đếm thiết bị của từng phòng ban, rồi cộng thêm một phần tư.',
        'Cho mỗi phòng ban một VLAN, một dải mạng và một dải DHCP.',
        'Viết ra ai được nói chuyện với ai. Bắt đầu từ “không ai cả”, rồi thêm những gì cần.',
        'Chọn switch theo số cổng và theo số watt.',
        'Cho mỗi địa điểm một khối địa chỉ riêng, kể cả khi hôm nay mới có một địa điểm.',
        'Tìm chiếc hộp duy nhất mà tất cả dựa vào, và quyết định xem bạn có chấp nhận được không.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Thử ngay ở phòng bên',
      text: 'Trong toà nhà này bạn có thể lắp tất cả những thứ trên từ bao nhiêu thiết bị tuỳ thích, và mọi khung tin đều được tính ra ngay trước mắt bạn. Vài thứ ở đó đơn giản hơn ngoài đời: thời gian chạy chậm lại, đường hầm VPN có bọc gói tin nhưng không mã hoá thật, và hai router không dùng chung một địa chỉ gateway được như ở công ty lớn (cách đó gọi là VRRP).',
    },
  ],
  check: [
    {
      question: 'Phòng kinh doanh ở VLAN 10, kế toán ở VLAN 20, chung một switch. Một máy ở phòng kinh doanh cần tới máy chủ của kế toán. Phải có gì?',
      options: ['Không cần gì, chúng chung một switch', 'Một sợi dây dài hơn', 'Một thiết bị có địa chỉ ở cả hai VLAN và định tuyến giữa chúng', 'Hai máy dùng cùng một địa chỉ IP'],
      answer: 2,
      explanation: 'Hai VLAN là hai mạng, dù nằm trong cùng một switch. Phải có ai đó chuyển gói tin sang: một router, một tường lửa hoặc một switch lõi biết định tuyến. Nó là gateway của cả hai VLAN, và nó cũng có quyền từ chối.',
    },
    {
      question: 'Bạn cắm một bộ phát Wi-Fi mới vào switch PoE mà nó không sáng. Cắm laptop vào đúng cổng đó thì có tín hiệu ngay. Lý do dễ xảy ra nhất là gì?',
      options: ['Switch đã dùng hết hạn mức điện', 'Dải DHCP đã đầy', 'Cổng nằm sai VLAN', 'Tên Wi-Fi đã có người dùng'],
      answer: 0,
      explanation: 'Laptop có pin riêng và chỉ cần tín hiệu. Bộ phát thì cần điện từ switch, mà tất cả các cổng chung nhau một hạn mức. Sai VLAN hay hết dải DHCP thì lộ ra muộn hơn: bộ phát vẫn khởi động, chỉ người dùng của nó gặp trục trặc.',
    },
    {
      question: 'Trụ sở chính và chi nhánh cùng dùng `192.168.1.0/24`. VPN giữa hai bên đã thông mà không ai tới được bên kia. Vì sao?',
      options: ['VPN không chạy với địa chỉ riêng', 'VPN cần một đường thuê riêng', 'Switch có quá ít cổng', 'Máy nào cũng tưởng địa chỉ của bên kia là hàng xóm, nên gói tin không bao giờ tới router'],
      answer: 3,
      explanation: 'Máy tính chỉ đưa gói tin cho gateway khi đích nằm ở một mạng khác. Ở đây trông như cùng một mạng, nên nó hỏi địa chỉ MAC ngay trong phòng mình và không ai trả lời. Một trong hai nơi phải đổi địa chỉ.',
    },
    {
      question: 'Ba địa điểm nối với nhau thành hình tam giác, các router dùng OSPF. Đường giữa A và B bị cắt. Chuyện gì xảy ra?',
      options: ['A và B mất nhau cho tới khi có người gõ route mới', 'Các router không còn nghe lời chào trên đường đó, tính lại và cho dữ liệu đi qua C', 'Nhà mạng chuyển dữ liệu sang đường khác', 'OSPF tắt cả ba đường để tránh vòng lặp'],
      answer: 1,
      explanation: 'OSPF biết cả tấm bản đồ chứ không chỉ một lối đi. Khi một hàng xóm im lặng quá lâu, đường đó bị xoá khỏi bản đồ và mọi router tìm đường ngắn nhất trong những đường còn lại. Nếu route được gõ bằng tay thì phải có người vào sửa.',
    },
  ],
};
