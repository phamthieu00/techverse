import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một ý, năm thứ tiếng' },
    {
      type: 'p',
      text: 'Hiếm có công ty nào chỉ dùng thiết bị của một hãng. Có người mua switch rẻ hơn, firewall thì lấy của hãng chuyên bảo mật, một chi nhánh nhập về kèm luôn mọi thứ họ đang có. Các thiết bị vẫn hiểu nhau, vì những gì chạy trên dây là **chuẩn chung**: thẻ VLAN, LACP, OSPF, BGP, IPsec. Thứ không có chuẩn là cách bạn ra lệnh cho thiết bị. Ý tưởng chỉ cần hiểu một lần, còn từ ngữ thì phải học năm thứ tiếng.',
    },
    {
      type: 'table',
      head: ['Hãng', 'Hệ điều hành', 'Thường gặp ở đâu', 'Dấu nhắc khi đang cấu hình'],
      rows: [
        ['Cisco', 'IOS XE', 'switch và router trong văn phòng mọi cỡ', '`SW1(config)#`'],
        ['Huawei', 'VRP', 'cũng những nơi đó, và nhiều nhà mạng', '`[SW1]`'],
        ['Juniper', 'Junos', 'nhà mạng, trung tâm dữ liệu, mạng khuôn viên', '`admin@SW1#`'],
        ['MikroTik', 'RouterOS', 'văn phòng nhỏ, chi nhánh, nhà mạng nhỏ', '`[admin@R1] >`'],
        ['Fortinet', 'FortiOS', 'ở biên: firewall, VPN, đường ra internet', '`FW1 #`'],
      ],
    },
    { type: 'heading', text: 'Câu hỏi đầu tiên: khi nào một dòng lệnh có hiệu lực?' },
    {
      type: 'p',
      text: 'Điều này quan trọng hơn bất kỳ câu lệnh nào. Có hệ điều hành mà bạn vừa nhấn Enter là lệnh chạy ngay, nhưng mất điện một cái là quên sạch. Có hệ điều hành thì chẳng có gì xảy ra cho tới khi bạn bảo nó làm. Ai lẫn lộn hai kiểu này sẽ hoặc làm cả toà nhà mất mạng, hoặc ngồi thắc mắc vì sao chẳng có gì thay đổi.',
    },
    {
      type: 'table',
      head: ['Hệ điều hành', 'Có hiệu lực', 'Còn lại sau khi mất điện', 'Đường quay lại'],
      rows: [
        ['Cisco IOS XE', 'ngay lập tức', 'sau `write memory`', '`no` kèm dòng lệnh đó'],
        ['Huawei VRP', 'ngay lập tức', 'sau `save`', '`undo` kèm dòng lệnh đó'],
        ['Juniper Junos', 'sau `commit`', 'sau `commit`', '`rollback 1` rồi `commit`'],
        ['MikroTik RouterOS', 'ngay lập tức', 'ngay lập tức', '`remove`, `set` hoặc `disable`'],
        ['FortiOS', 'khi gõ `next` hoặc `end`', 'khi gõ `next` hoặc `end`', '`unset` hoặc `delete`'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Trước khi đụng vào chính đường bạn đang đi vào',
      text: 'Chỉ một dòng sai trên interface đang mang phiên kết nối của bạn là bạn bị nhốt ở ngoài. Hãy chuẩn bị trước. Với `commit confirmed 5`, Junos tự rút lại thay đổi nếu bạn không xác nhận. Trên Cisco, gõ `reload in 10` trước khi bắt đầu thì thiết bị sẽ tự khởi động lại với cấu hình đã lưu, và `reload cancel` để huỷ. MikroTik có safe mode bằng Ctrl+X, tự hoàn tác mọi thứ nếu kết nối bị đứt.',
    },
    { type: 'heading', text: 'Cùng một cổng, bốn cách nói' },
    { type: 'p', text: 'Một máy tính cần vào VLAN 10. Trước hết VLAN phải tồn tại, sau đó cổng phải chở frame không có thẻ, rồi cổng cần một con số. Cả bốn hãng đều làm đúng ba việc này.' },
    { type: 'code', title: 'Cisco IOS XE', code: 'vlan 10\ninterface GigabitEthernet1/0/5\n switchport mode access\n switchport access vlan 10' },
    { type: 'code', title: 'Huawei VRP', code: 'vlan batch 10\ninterface GigabitEthernet0/0/5\n port link-type access\n port default vlan 10' },
    { type: 'code', title: 'Juniper Junos', code: 'set vlans STAFF vlan-id 10\nset interfaces ge-0/0/5 unit 0 family ethernet-switching vlan members STAFF\ncommit' },
    { type: 'code', title: 'MikroTik RouterOS', code: '/interface bridge port add bridge=bridge interface=ether5 pvid=10\n/interface bridge vlan add bridge=bridge tagged=bridge vlan-ids=10\n/interface bridge set bridge vlan-filtering=yes' },
    {
      type: 'p',
      text: 'Có hai chỗ khác nhau không chỉ ở từ ngữ. Junos đặt **tên** cho VLAN rồi gắn con số vào tên đó. Còn trên MikroTik, mọi điều bạn khai về VLAN đều chưa được tính cho tới khi bật `vlan-filtering`. Hãy bật nó sau cùng: cấu hình mới được một nửa mà bật lên là bạn tự khoá mình ở ngoài.',
    },
    { type: 'heading', text: 'Cùng một từ, khác nghĩa' },
    {
      type: 'table',
      head: ['Từ', 'Ở đây nghĩa là', 'Ở kia nghĩa là'],
      rows: [
        ['Trunk', 'Cisco: một cổng chở nhiều VLAN', 'Huawei `Eth-Trunk`: nhiều sợi cáp dùng như một'],
        ['Bó cáp', 'Cisco: port channel, EtherChannel', 'Juniper: aggregated Ethernet, `ae0`; MikroTik: bonding'],
        ['VLAN không gắn thẻ', 'Cisco: native VLAN', 'Huawei và MikroTik: PVID'],
        ['Địa chỉ gateway trong một VLAN', 'Cisco: `interface Vlan10`', 'Huawei: `Vlanif10`; Juniper: `irb.10`'],
        ['Mức tin cậy của một route', 'Cisco: administrative distance', 'Huawei và Juniper: preference'],
      ],
    },
    { type: 'heading', text: 'Để thiết bị giúp bạn' },
    {
      type: 'p',
      text: 'Không ai thuộc lòng hết những thứ này. Gõ `?` thì thiết bị liệt kê những gì có thể gõ tiếp, Tab gõ nốt từ đang dở, và viết tắt cũng được miễn là chỉ khớp với một từ: `sh ip int br` trên Cisco, `dis ip int b` trên Huawei. Khi một dòng bị từ chối, thiết bị thường dùng dấu `^` để chỉ nó hiểu được tới đâu. Hãy đọc từ chỗ đó.',
    },
    { type: 'heading', text: 'Quy trình khi gặp một thiết bị lạ' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Đọc toàn bộ cấu hình và giữ một bản sao ở ngoài thiết bị.',
        'Xem ai đang ở đầu bên kia của từng sợi cáp, và tin điều đó hơn dòng mô tả ghi trên cổng.',
        'Ghi lại những gì đang chạy tốt. Nếu không, sau này bạn không biết mình đã làm hỏng gì.',
        'Quyết định đường lui trước khi tiến.',
        'Đổi một thứ, xem kết quả, rồi mới đổi thứ tiếp theo.',
        'Lưu lại, và nhớ thiết bị nào phải nhắc thì nó mới lưu.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Phòng này thật tới đâu',
      text: 'Các console ở đây là mô phỏng, vì hệ điều hành của các hãng không được phép phân phối lại. Câu lệnh, cách từ chối và giá trị mặc định bám theo thiết bị thật, còn mạng phía sau được tính ra từ chính những gì bạn gõ. Mỗi hệ điều hành chỉ có một phần ở đây. Lệnh mà phòng này không biết vẫn có thể có trên thiết bị thật.',
    },
  ],
  check: [
    {
      question: 'Bạn sửa cấu hình một switch Cisco và một switch Huawei, mọi thứ đều chạy. Đêm đó mất điện. Sáng ra cả hai quên sạch thay đổi của bạn. Đã thiếu gì?',
      options: ['Lệnh `commit` trên cả hai', '`write memory` trên Cisco và `save` trên Huawei', 'Đúng phiên bản firmware', 'Không thiếu gì, mất điện là mất cấu hình'],
      answer: 1,
      explanation: 'Trên cả hai hệ điều hành này, lệnh có hiệu lực ngay nhưng chỉ nằm trong bộ nhớ. Cấu hình đã lưu là một bản riêng, và đó là bản thiết bị đọc khi khởi động. `commit` là của Junos.',
    },
    {
      question: 'Trên một thiết bị Juniper bạn đã gõ mười dòng `set`, mà mạng vẫn như cũ. Vì sao?',
      options: ['Mười dòng đó sai', 'Junos cần khởi động lại', 'Bạn thiếu mật khẩu để thay đổi', 'Các dòng đó mới chỉ là bản nháp cho tới khi bạn `commit`'],
      answer: 3,
      explanation: 'Junos gom các thay đổi vào một bản nháp (candidate). `show | compare` cho xem điều gì sẽ thay đổi, `commit check` kiểm tra thử, còn `commit` làm cho cả mười dòng có hiệu lực cùng một lúc.',
    },
    {
      question: 'Một đồng nghiệp quen dùng Huawei nói: “Tôi đã tạo Eth-Trunk tới con Cisco của bạn.” Bên bạn cần cấu hình gì?',
      options: ['Một bó cáp, tức port channel', 'Một cổng với `switchport mode trunk`', 'Một VLAN tên là Eth-Trunk', 'Một VPN'],
      answer: 0,
      explanation: '`Eth-Trunk` là nhiều sợi cáp dùng như một, Cisco gọi là port channel. Trên đó có chạy nhiều VLAN hay không lại là câu hỏi khác, và lúc ấy Cisco mới dùng từ trunk.',
    },
    {
      question: 'Bạn đang kết nối từ xa vào một thiết bị Juniper và muốn đổi địa chỉ của chính interface mình đang đi vào. Cách nào an toàn nhất?',
      options: ['Gõ thật nhanh', 'Đổi rồi khởi động lại thiết bị', '`commit confirmed 5`, kết nối lại, và xác nhận nếu chạy được', 'Lưu cấu hình trước đã'],
      answer: 2,
      explanation: 'Nếu thay đổi làm bạn bị nhốt ở ngoài thì không ai xác nhận, và sau năm phút thiết bị tự quay về cấu hình cũ. Lưu trước không giúp được gì, vì cấu hình đang chạy vẫn là cấu hình mới.',
    },
  ],
};
