# Tài liệu TECHVERSE

TECHVERSE là một vũ trụ học kỹ thuật có tương tác: **Khám phá. Thấu hiểu. Xây dựng.** Mỗi lĩnh vực kỹ thuật là một hòn đảo trên cùng một bản đồ thế giới được vẽ minh hoạ. Bạn bay tới một hòn đảo, bước vào một toà nhà và học chủ đề của nó qua bốn chế độ: lý thuyết, trực quan hoá từng bước, phòng lab thực hành và thử thách xử lý sự cố.

Thư mục này có bản tiếng Anh tương ứng ở [`../en`](../en/README.md). Hai cây tài liệu phải có cùng các file và cùng cấu trúc mục; một bài test kiểm tra điều này (xem [phát triển](development.md#tài-liệu)).

## Mục lục

| Tài liệu | Nội dung |
|---|---|
| [Kiến trúc](architecture.md) | Các package, hợp đồng domain, trace, khung học tập, tiến độ và đồng bộ, API |
| [Bộ mô phỏng mạng](networking-simulator.md) | Engine gói tin, văn phòng của Phòng Tủ Rack, Xưởng Dựng Mạng và các console của Phòng Console hoạt động ra sao, phần nào mô phỏng trung thực và phần nào được giản lược |
| [Viết nội dung cho một domain](domain-authoring.md) | Thêm một hòn đảo, toà nhà, bài học, lab hay thử thách |
| [Các quyết định thiết kế](decisions.md) | Mười hai bản ghi quyết định kiến trúc ngắn gọn |
| [Phát triển](development.md) | Cài đặt, lệnh, môi trường chạy cục bộ, kiểm thử, quy ước |
| [Giới hạn](limitations.md) | Những gì bản phát hành này chưa làm, và các điểm còn thô |

## Sản phẩm trong một trang

**Thế giới → đảo → khu vực → toà nhà → bài học.** Trang chủ là bản đồ thế giới. Mỗi hòn đảo thuộc về một domain và được chia thành các khu vực; mỗi khu vực có các toà nhà; mỗi toà nhà đã mở chứa các bài học. Một bài học thuộc một trong bốn loại:

| Loại | Người học làm gì |
|---|---|
| Lý thuyết | Đọc một bài có cấu trúc (văn bản, sơ đồ, bảng, ghi chú) và vượt qua phần kiểm tra kiến thức ngắn |
| Trực quan | Phát một kịch bản mô phỏng từng bước: sơ đồ mạng, sơ đồ bậc thang, dòng thời gian và phần soi gói tin |
| Thực hành | Thay đổi tham số (công tắc, bảng route hay rule, con số), chạy mô phỏng và được chấm theo kết quả mong đợi |
| Thử thách | Nhận một hệ thống đang hỏng, chạy lệnh chẩn đoán có đầu ra được tính từ chính hệ thống đó, áp dụng cách sửa và được chấm điểm |

**Chín vùng lãnh thổ.** Cả chín đảo đều đã mở, với tổng cộng 81 toà nhà và 626 bài. Đảo Mạng máy tính có mười bốn toà nhà và 114 bài. Mười toà (Cổng thành OSI, Lâu đài TCP, Tiền đồn UDP, Bến cảng DNS, Sàn giao dịch HTTP, Núi Định tuyến, Hải đăng TLS, Pháo đài Tường lửa, Quảng trường Cân bằng tải, Xưởng Mạng Linux) chạy trên một bộ mô phỏng gói tin tất định, kèm các mô hình nhỏ cho những chủ đề mà nó không bao quát, như BGP, WireGuard và DNSSEC. Toà thứ mười một là Đài quan sát IPv6. Phòng Tủ Rack và Xưởng Dựng Mạng chạy trực tiếp, còn Phòng Console có các console mô phỏng; cả ba được mô tả ở dưới. DevOps, Linux, Cloud, Bảo mật, Backend, Dữ liệu và AI mỗi đảo có tám toà nhà theo cùng một khuôn: một bộ gồm lý thuyết, trực quan, lab và thử thách. Bảy toà cũ của mỗi đảo có hai bộ, một bộ nhập môn và một bộ sâu hơn, còn toà mới nhất có một bộ, tức 60 bài mỗi đảo và 420 bài trên cả bảy đảo. Chúng chạy trên các mô hình nhỏ viết riêng cho từng toà nhà. DevOps có thêm ba toà nhà nữa, cũng được mô tả ở dưới.

**Phòng Tủ Rack** trên đảo Mạng máy tính cho thấy mạng của một công ty nhỏ trong một khung hình: trong tủ có modem quang, router kiêm tường lửa, switch lõi, patch panel, hai switch truy cập, máy chủ, ổ lưu trữ và bộ lưu điện; ngoài văn phòng có máy tính, điện thoại, máy in, camera, Wi-Fi và một chiếc laptop còn trống. Người học kéo dây từ lỗ này sang lỗ khác. Máy nào cũng hiện địa chỉ IP của mình, ai bị hỏng việc gì thì hiện ngay việc đó, và các chấm màu là những khung tin đang chạy trên dây. Bảy bài gồm hai bài lý thuyết (mỗi chiếc hộp trong tủ làm gì, và địa chỉ IP là gì), một bộ bảy thử nghiệm phải đoán trước khi xem, hai lab (sợi dây nhảy đầu tiên, và đấu dây cho một tủ trống) và hai thử thách chấm điểm (bốn lỗi trong một sáng thứ Hai, và một vòng lặp làm ngộp cả mạng).

**Xưởng Dựng Mạng**, ngay cạnh Phòng Tủ Rack, không có sẵn văn phòng nào: người học tự dựng lấy. Bảng thiết bị có 17 loại, từ đường dây của nhà mạng, qua router, tường lửa và switch đủ cỡ, tới laptop, điện thoại, camera và máy chủ, và một bản thiết kế chứa được bao nhiêu cái mỗi loại cũng được. Có biểu mẫu để thêm cả một phòng ban hay một chi nhánh trong một lần, và sáu bản thiết kế hoàn chỉnh để bắt đầu, từ một quán cà phê tới một tập đoàn hơn 300 máy. Mạng chạy ngay trong lúc đang dựng, với VLAN, DHCP, Wi-Fi nhiều tên, NAT, luật tường lửa, đường hầm VPN, route tĩnh và OSPF. Sáu bài gồm một bài lý thuyết (mạng lớn lên từ một căn phòng tới cả công ty như thế nào), một xưởng tự do nơi các bản thiết kế được giữ trong trình duyệt, hai lab (phòng ban đầu tiên, và một văn phòng thứ hai phải nối về văn phòng đầu) và hai thử thách chấm điểm (hai công ty trùng địa chỉ nhập làm một, và bốn mươi người mới đi làm cùng một ngày).

**Phòng Console** trên đảo Mạng máy tính là nơi luyện cấu hình bằng tay. Người học ngồi trước console của switch, router và tường lửa thuộc năm hãng và gõ đúng những gì sẽ gõ trên máy thật: Cisco IOS XE, Huawei VRP, Juniper Junos, MikroTik RouterOS và Fortinet FortiOS. Các console này là mô phỏng, vì hệ điều hành của các hãng không được phép phân phối lại. Dù vậy, mỗi thiết bị vẫn giữ cấu hình bằng ngôn ngữ của riêng nó, có các giá trị mặc định của máy thật và từ chối một dòng lệnh theo cách máy thật từ chối, còn mạng phía sau được tính ra từ những gì đã gõ. Bên cạnh console là sơ đồ mạng, các phép kiểm tra được thử lại sau mỗi thay đổi, và một sổ tay lệnh nói cùng một điều bằng mọi ngôn ngữ. Mười bốn bài gồm hai bài lý thuyết (một việc bằng năm ngôn ngữ, và những chỗ các hãng không giống nhau), sáu lab (lần đăng nhập đầu tiên trên cả năm hãng, một văn phòng nhỏ trên Cisco rồi vẫn văn phòng đó trên Huawei, commit và rollback trên Juniper, một chi nhánh trên một chiếc MikroTik, một FortiGate ở biên) và sáu thử thách chấm điểm lấy từ công việc hằng ngày: switch Huawei thay switch Cisco trong đêm, các hàng xóm OSPF mãi không lên Full, hai switch lõi cùng nhận mình là gateway, hai nhà mạng và một đường dự phòng không chịu vào thay, một đường hầm IPsec giữa FortiGate và MikroTik, và một VLAN mới đi qua thiết bị của ba hãng vào chiều thứ Sáu mà không được làm phiền ai.

**Boong Vận hành** trên đảo DevOps có hai toà nhà và 21 bài, cùng làm việc trên một cluster production mô phỏng: ba node control plane, bốn worker, mạng, lưu trữ, chứng chỉ, giám sát, và một cửa hàng trực tuyến đang có khách. Ở Boong Thực Hành, người học luyện Docker, `kubectl` và Helm qua chín bài lab có hướng dẫn và một thử thách chấm điểm: phát hành và rollback, cấu hình, mạng, dữ liệu, bảo trì node. Ở Phòng Trực Production, máy báo động kể lại điều khách hàng nhận thấy, còn người học tìm nguyên nhân, sửa rồi đóng báo động. Có 32 sự cố thuộc bảy nhóm, một bãi diễn tập để giải từng cái một, và sáu ca trực chấm điểm.

**Xưởng Lắp Ráp Hệ Thống** trên đảo DevOps trả lời câu hỏi một hệ thống hiện đại hoàn chỉnh được lắp ra sao và chịu tải bao nhiêu. Người học bắt đầu với một máy chủ rồi thêm linh kiện từ một danh mục 24 loại, on-prem hoặc trên cloud. Mọi thay đổi hiện ngay trên hình và trên các con số: thiết kế chịu được bao nhiêu request mỗi giây, thành phần nào chịu không nổi trước, thời gian trả lời, chi phí mỗi tháng, tiền mua ban đầu, thời gian giao hàng. Mỗi thành phần cho xem cấu hình thật của nó (`haproxy.cfg`, `patroni.yml`, Terraform…), được tính từ thiết kế hiện tại. Mười hai bài gồm ba bài lý thuyết, một bài so sánh hai bên ở năm quy mô từ một máy chủ tới cả nước, một đơn hàng được theo dõi từ đầu tới cuối, hai lab có hướng dẫn, một xưởng mở và bốn thử thách chấm điểm, trong đó thiết kế phải sống qua một ngày đông khách, có bot và có hỏng hóc.

**Đảo Hacking** có tám toà nhà và 59 bài. Bảy toà dạy mỗi toà một chặng hoặc một mục tiêu của cuộc xâm nhập, luôn đi kèm biện pháp chặn nó. Toà thứ tám là Phòng Hacker: một căn phòng 3D có terminal, nơi người học làm năm nhiệm vụ trên một mạng mô phỏng nhỏ. Mỗi nhiệm vụ bắt đầu bằng tấn công (riêng nhiệm vụ cuối là điều tra cuộc xâm nhập của kẻ khác), rồi vá chính những máy đó, và kết thúc bằng việc kiểm tra rằng lối vào đã thật sự đóng.

**Cầu nối và nhiệm vụ.** Các hòn đảo được nối bằng những cây cầu giải thích hai domain liên quan với nhau thế nào (ví dụ Mạng ↔ Bảo mật: tường lửa, TLS). Nhiệm vụ chủ lực, *Triển khai một backend API sẵn sàng cho production*, là một lộ trình sáu bước (15 bài) đi qua sáu hòn đảo; tiến độ của nó được vẽ ngay trên bản đồ.

**Song ngữ.** Mọi thứ người học đọc đều có bản tiếng Anh và tiếng Việt. Ngôn ngữ theo trình duyệt cho tới khi người học tự chọn.

**Ưu tiên ngoại tuyến.** Ứng dụng hoạt động đầy đủ khi không có API: tiến độ được lưu trong trình duyệt. Khi API được cấu hình, tiến độ được đồng bộ vào Postgres và tới các phiên khác đang mở của người học theo thời gian thực.
