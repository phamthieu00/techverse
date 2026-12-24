import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một chiếc tủ, cả một công ty' },
    {
      type: 'p',
      text: 'Sau một cánh cửa nào đó ở hầu hết các văn phòng là một chiếc tủ chứa đầy những hộp dẹt. Đó là **tủ rack**. Mọi thứ trong tủ đều rộng 19 inch để vừa với mọi tủ rack trên thế giới, còn chiều cao được tính bằng **đơn vị U**: 1U là 44,45 mm. Tất cả dây mạng của toà nhà kết thúc ở đây, cả sợi quang từ ngoài phố cũng vậy. Hiểu chiếc tủ này là hiểu mạng của cả công ty.',
    },
    {
      type: 'stack',
      title: 'Tủ rack trong toà nhà này, từ trên xuống dưới',
      layers: [
        { label: 'Modem quang (ONT)', detail: 'đổi ánh sáng ngoài phố thành tín hiệu điện', tone: 'muted' },
        { label: 'Router kiêm tường lửa', detail: 'lối ra ngoài, và người gác cửa', tone: 'warn' },
        { label: 'Switch lõi', detail: 'ngã tư nơi mọi thứ gặp nhau', tone: 'primary' },
        { label: 'Patch panel', detail: 'đầu bên này của mọi sợi dây đi trong tường', tone: 'muted' },
        { label: 'Switch truy cập 1 và 2', detail: 'mỗi thiết bị ngoài văn phòng một cổng', tone: 'primary' },
        { label: 'Máy chủ và ổ lưu trữ', detail: 'kế toán, tổng đài, DNS, hình camera', tone: 'accent' },
        { label: 'Bộ lưu điện (UPS)', detail: 'giữ cho tất cả ở trên sống qua lúc cúp điện', tone: 'good' },
      ],
    },
    { type: 'heading', text: 'Từ bàn làm việc tới switch' },
    {
      type: 'p',
      text: 'Không máy tính nào nối thẳng vào switch. Dây đi trong tường nằm yên một chỗ hàng chục năm, nên cả hai đầu đều kết thúc ở một thứ chắc chắn: **ổ mạng trên tường** ngoài văn phòng và một lỗ trên **patch panel** trong tủ rack. Ổ số 7 và lỗ số 7 là hai đầu của cùng một sợi dây. Thứ mà người ta chuyển qua chuyển lại là những sợi **dây nhảy** ngắn và rẻ.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Dây ở bàn**: từ máy tính tới ổ trên tường.',
        '**Dây trong tường**: từ ổ tường tới patch panel. Không ai đụng tới nó.',
        '**Dây nhảy**: từ lỗ trên patch panel tới một cổng của switch. Chính sợi này quyết định ổ tường thuộc về mạng nào.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Ổ mạng “chết” thường không hề hỏng',
      text: 'Nếu cắm laptop vào ổ tường mà không thấy tín hiệu, lý do hay gặp nhất là chưa ai nối lỗ tương ứng trên patch panel vào switch. Patch panel không có linh kiện điện tử, cũng không có đèn. Nó không thể báo cho bạn biết.',
    },
    { type: 'heading', text: 'Ai quyết định điều gì' },
    {
      type: 'table',
      head: ['Thiết bị', 'Nó đọc gì', 'Nó quyết định gì'],
      rows: [
        ['Patch panel', 'không gì cả', 'không gì cả: chỉ là một dãy lỗ cắm'],
        ['Switch', 'địa chỉ MAC của bên nhận', 'khung tin đi ra cổng nào'],
        ['Router', 'địa chỉ IP của bên nhận', 'gói tin sang mạng nào, và có được phép sang không'],
        ['Modem quang', 'không gì cả', 'không gì cả: chỉ đổi ánh sáng thành điện và ngược lại'],
        ['Bộ phát Wi-Fi', 'địa chỉ MAC của bên nhận', 'khung tin đi ra sóng hay đi vào dây'],
      ],
    },
    { type: 'heading', text: 'VLAN: nhiều mạng trong một switch' },
    {
      type: 'p',
      text: 'Camera, khách và phòng kế toán không nên với tới nhau chỉ vì cắm chung một switch. Vì thế mỗi cổng được gán một **VLAN**, một con số đại diện cho một mạng riêng. **Cổng access** thuộc về đúng một VLAN; thiết bị cắm vào không hề biết chuyện đó. **Cổng trunk** chở tất cả các VLAN qua một sợi dây, mỗi khung tin đeo một cái nhãn nhỏ ghi số VLAN. Giữa các switch, tới router và tới bộ phát Wi-Fi thì cần trunk. Tới máy tính thì cần cổng access.',
    },
    {
      type: 'table',
      head: ['VLAN', 'Địa chỉ', 'Ai', 'Được mở lời với'],
      rows: [
        ['10', '`192.168.10.x`', 'máy tính văn phòng, máy in, Wi-Fi nhân viên', 'mọi nơi'],
        ['20', '`192.168.20.x`', 'máy chủ và ổ lưu trữ', 'mọi nơi'],
        ['30', '`192.168.30.x`', 'điện thoại', 'máy chủ và Internet'],
        ['40', '`192.168.40.x`', 'camera', 'chỉ máy chủ'],
        ['50', '`192.168.50.x`', 'khách', 'chỉ Internet'],
      ],
    },
    { type: 'heading', text: 'Khi cắm một sợi dây vào' },
    {
      type: 'p',
      text: 'Đầu tiên, hai đầu dây thống nhất tốc độ và **đèn tín hiệu** bật sáng. Lúc này mới chỉ có điện: chưa có địa chỉ nào cả. Sau đó máy tính gọi to cho cả VLAN để xin một địa chỉ, và router trả lời. Chỉ một hai giây là máy đã lên mạng.',
    },
    {
      type: 'sequence',
      title: 'Điều xảy ra sau khi đèn sáng',
      actors: ['Laptop', 'Switch', 'Router'],
      messages: [
        { from: 0, to: 1, label: 'có tín hiệu', note: 'đèn bật xanh' },
        { from: 0, to: 2, label: 'Có máy chủ DHCP nào không?', note: 'switch chuyển tới mọi cổng của VLAN' },
        { from: 2, to: 0, label: 'Bạn dùng 192.168.10.24 nhé' },
        { from: 0, to: 2, label: 'Tôi lấy địa chỉ đó' },
        { from: 2, to: 0, label: 'Nó là của bạn' },
      ],
    },
    { type: 'heading', text: 'Khi rút một sợi dây ra' },
    {
      type: 'p',
      text: 'Hỏng nhiều hay ít tuỳ vào phía sau sợi dây đó có bao nhiêu thứ. Trong phần thử nghiệm của toà nhà này, bạn có thể rút từng sợi dưới đây và xem tận mắt.',
    },
    {
      type: 'table',
      head: ['Rút sợi nào', 'Ai nhận ra', 'Vì sao'],
      rows: [
        ['Dây nhảy của một bàn', 'một người', 'một sợi dây là một thiết bị'],
        ['Sợi quang giữa hai switch', 'không ai, sau một thoáng khựng lại', 'các switch tạo thành một vòng, và sợi quang thứ ba vào thay'],
        ['Dây giữa router và switch lõi', 'tất cả, trừ việc in ấn', 'các máy cùng mạng vẫn tới được nhau qua switch'],
        ['Sợi quang ra ngoài phố', 'ai cần Internet', 'mọi thứ bên trong toà nhà vẫn chạy'],
        ['Dây nhảy của bộ phát Wi-Fi', 'mọi người dùng Wi-Fi', 'nó mất mạng và mất điện cùng một lúc'],
      ],
    },
    { type: 'heading', text: 'Điện đi qua dây mạng' },
    {
      type: 'p',
      text: 'Điện thoại, camera và bộ phát Wi-Fi thường không có cục nguồn. Switch cấp điện cho chúng qua dây mạng: **Power over Ethernet**, viết tắt là PoE. Trước khi cấp, switch thử xem bên kia có nhận được điện không, nên laptop cắm vào cũng không sao. Tuỳ theo chuẩn, mỗi cổng cho 15,4 W (802.3af), 30 W (802.3at) hoặc tới 90 W (802.3bt), và cả switch có một tổng công suất giới hạn. Bản thân tủ rack thì sống nhờ **UPS**, một bộ pin. Vì vậy khi cúp điện, máy tính bàn tắt hết mà điện thoại trên bàn lễ tân vẫn đổ chuông.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Những gì toà nhà này đơn giản hoá',
      text: 'Văn phòng là một mô phỏng: mọi khung tin, mọi địa chỉ được cấp và mọi bảng MAC đều được tính ra, không có kịch bản sẵn. Thời gian thì không đúng tỷ lệ. Ngoài đời một khung tin mất vài micro giây, ở đây mất một phần của giây. Spanning Tree cho ra kết quả ngay thay vì trao đổi thông điệp, và trong tủ chỉ có một router, một bộ pin, trong khi công ty lớn hơn sẽ có hai cái mỗi thứ.',
    },
  ],
  check: [
    {
      question: 'Một đồng nghiệp mới cắm laptop vào ổ tường số 8. Không có đèn nào sáng. Laptop và dây đều tốt. Bạn kiểm tra gì trước?',
      options: ['Máy chủ DHCP', 'Lỗ số 8 trên patch panel đã được nối vào switch chưa', 'Địa chỉ IP của laptop', 'Đường truyền Internet'],
      answer: 1,
      explanation: 'Không có đèn nghĩa là không có tín hiệu, nên vấn đề nằm ở dây và điện, không phải ở địa chỉ. Ổ tường chỉ là một đầu dây. Đầu kia là một lỗ trên patch panel, và nếu chưa cắm gì vào đó thì ổ tường chết.',
    },
    {
      question: 'Router hỏng. Các máy tính và máy in nằm cùng một VLAN. Cái gì vẫn chạy?',
      options: ['In ấn, vì khung tin bên trong một mạng chỉ cần switch', 'Không gì cả', 'Trang web, nhưng không in được', 'Mọi thứ, vì switch làm thay router'],
      answer: 0,
      explanation: 'Bên trong một mạng, switch giao khung tin theo địa chỉ MAC và router không tham gia. Bất cứ thứ gì ở mạng khác, dù là máy chủ ngay trong tủ hay một trang web, đều cần router.',
    },
    {
      question: 'Bộ phát Wi-Fi cần loại cổng nào khi nó phát một mạng cho nhân viên và một mạng cho khách?',
      options: ['Cổng access thuộc VLAN nhân viên', 'Cổng access thuộc VLAN khách', 'Cổng console của router', 'Cổng trunk, để khung tin của cả hai VLAN dùng chung một sợi dây'],
      answer: 3,
      explanation: 'Hai mạng đi chung một sợi dây thì phải phân biệt được, và nhãn trên cổng trunk sinh ra để làm việc đó. Cắm vào cổng access thì bộ phát vẫn sáng đèn, nhưng các khung tin có nhãn của nó sẽ bị bỏ.',
    },
    {
      question: 'Cúp điện. Điện thoại bàn vẫn dùng được, máy tính bên cạnh thì không. Vì sao?',
      options: ['Điện thoại tốn ít điện hơn', 'Điện thoại dùng sóng di động', 'Switch cấp điện cho điện thoại qua dây mạng, và switch chạy bằng pin trong tủ rack', 'Điện thoại ở một VLAN khác'],
      answer: 2,
      explanation: 'Với PoE, điện của điện thoại đến từ switch, mà switch thì sống nhờ UPS. Máy tính lấy điện từ ổ tường, và nguồn đó đã mất.',
    },
  ],
};
