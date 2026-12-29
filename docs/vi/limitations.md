# Giới hạn

Những gì bản phát hành này chưa làm, và các điểm còn thô mà chúng tôi đã biết.

## Phạm vi

- **Một bộ mô phỏng tổng quát, nhiều mô hình nhỏ.** Cả 79 toà nhà trên chín đảo đều đã mở, nhưng chúng không dùng chung một engine. Phần lớn đảo Mạng chạy trên một bộ mô phỏng gói tin tổng quát, còn Phòng Tủ Rack và Xưởng Dựng Mạng chạy trên các mạng trực tiếp dùng chung một phần lõi. Các toà nhà ở tám đảo còn lại dùng những mô hình nhỏ viết riêng (lịch sử Git, bộ đánh giá IAM, engine MVCC, bộ embed đồ chơi, một cluster Kubernetes). Mỗi mô hình chỉ bao quát đúng những gì bài học, lab và thử thách của nó cần, không hơn.
- **Chỉ có mô phỏng.** Lab chạy trong trình duyệt bằng driver `frontend-simulation`. Các driver `docker`, `linux`, `network`, `kubernetes` và `cloud` mới được khai báo, chưa được hiện thực, và Live Capture mới chỉ là interface.
- **Phòng Tủ Rack là một văn phòng cố định.** Người học chuyển dây mạng, phích điện và đổi thiết lập của cổng, địa chỉ, Spanning Tree, nhưng không thêm được thiết bị, không cấu hình được Wi-Fi và không sửa được luật tường lửa. Chỉ có một router, một bộ lưu điện, và thời gian được làm chậm lại để nhìn thấy khung tin. Xem [bộ mô phỏng văn phòng](networking-simulator.md#bộ-mô-phỏng-văn-phòng). Giống nhiệm vụ trong Phòng Hacker, nhiệm vụ ở đây sống trong thẻ trình duyệt. Ai muốn tự chọn thiết bị thì sang ngay bên cạnh, ở Xưởng Dựng Mạng.
- **Xưởng Dựng Mạng không phải là một trình giả lập thiết bị mạng.** Xưởng có 17 loại thiết bị chung chung, không phải sản phẩm của hãng nào, không có dòng lệnh và không có file cấu hình để dán vào. VLAN, trunk, DHCP, NAT, luật tường lửa, đường hầm VPN, route tĩnh và OSPF chạy theo từng khung tin. Tốc độ, độ trễ và tắc nghẽn thì không có, VPN không mã hoá gì, Wi-Fi biết khoảng cách nhưng không biết tường, và còn thiếu IPv6, BGP, VRRP, gộp đường truyền và port forward. Bảng thiết bị không giới hạn số lượng, còn các biểu mẫu và bản thiết kế được lưu thì dừng ở 5000 thiết bị. Trước đó khá lâu, bản thiết kế đã khởi động chậm dần, vì engine chỉ mang tối đa 4000 khung tin cùng lúc và bỏ phần còn lại. Bật một nghìn máy cùng lúc thì khoảng nửa phút sau ai cũng làm việc được, hai nghìn máy thì khoảng một phút, còn gần mức tối đa thì mất vài phút. Các bản thiết kế của xưởng tự do chỉ được giữ trong trình duyệt này; muốn mang đi nơi khác thì dùng file. Xem [xưởng dựng mạng](networking-simulator.md#xưởng-dựng-mạng).
- **Phòng Hacker không phải là một máy Linux.** Shell, các file và ba máy chủ của nó là một mô hình trong trình duyệt, và không gì được gửi ra mạng. Nó biết khoảng 70 lệnh với các tuỳ chọn thường gặp, cùng biến, pipe, chuyển hướng, `&&`, `||` `$(…)`, here-document và `for`, nhưng không có `while` hay câu điều kiện. Nó từ chối mọi mục tiêu nằm ngoài dải địa chỉ của lab. Một nhiệm vụ sống trong thẻ trình duyệt: đóng thẻ là phải làm lại từ đầu, còn kết quả hoàn thành thì được giữ.
- **Phòng lab vận hành không phải là một bản phân phối Kubernetes.** Nó bao quát các object, lệnh và tuỳ chọn mà việc vận hành hằng ngày cần tới: 38 lệnh `kubectl`, phần lớn `docker` và `docker compose`, và `helm` với một kho chart nhỏ. Chương trình trong container cũng là mô hình: PostgreSQL trả lời các câu lệnh đơn giản, Node.js chỉ chạy các chương trình của cửa hàng, và image build được từ những chỉ thị quen thuộc nhưng không build được từ mã nguồn tuỳ ý. Chưa có custom resource nào ngoài chứng chỉ, chưa có admission webhook, service mesh hay nhiều cluster. Lệnh hoặc tuỳ chọn nó không biết sẽ báo lỗi, không bao giờ nhận một câu trả lời bịa ra.
- **Không có tài khoản.** Tiến độ thuộc về một profile thiết bị ẩn danh. Không có đăng nhập, không có cách chuyển profile sang trình duyệt khác từ giao diện, và không có tính năng cho giáo viên hay lớp học.

## Bộ mô phỏng

Bộ mô phỏng dạy cơ chế thay vì hiệu năng. Nó chỉ xử lý IPv4 (Đài quan sát IPv6 có mô hình riêng), mỗi đích một đường đi, không có kiểm soát tắc nghẽn và không có mật mã thật. Xem [những gì được giản lược](networking-simulator.md#những-gì-được-giản-lược) để có danh sách đầy đủ.

## Đồng bộ

- Nếu máy chủ mất một profile, tiến độ được dựng lại từ trình duyệt, nhưng các lần thử thất bại của bài chưa từng hoàn thành thì không, và kết quả thử thách dựng lại ghi nhận số gợi ý đã dùng là 0.
- Cấu hình lab được gộp theo nguyên tắc ghi sau cùng thắng, không gộp theo từng trường.
- Tuỳ chọn do một phiên khác đẩy tới sẽ thắng tuỳ chọn cục bộ, trừ khi thay đổi của chính phiên này vẫn đang trên đường gửi lên máy chủ.

## Giao diện

- Bản đồ thế giới tải khoảng 950 kB JavaScript (khoảng 319 kB khi nén gzip), chia thành các chunk ứng dụng, danh mục, React và Motion. Danh mục (khoảng 415 kB) mô tả mọi đảo, toà nhà và bài học, và lớn dần theo nội dung. React Flow (khoảng 250 kB) và nội dung từng toà nhà chỉ tải khi mở một toà nhà. Lớn nhất là engine của phòng lab vận hành (khoảng 480 kB, cộng 100 kB cho YAML), dùng chung cho hai toà nhà của nó. Không chunk nào vượt ngưỡng cảnh báo 500 kB của Vite, nhưng lần tải đầu vẫn có thể nhỏ hơn, ví dụ bằng cách chỉ tải mô tả bài học khi mở một đảo.
- Dòng ghi công của React Flow được hiển thị trên các sơ đồ mạng, như giấy phép của nó yêu cầu với dự án không có gói trả phí.
- Trong repository chưa có bộ test end-to-end tự động trên trình duyệt. Với 298 bài đầu tiên, các script dùng một lần đã mở từng bài trong trình duyệt thật bằng hai ngôn ngữ, đi qua từng bước của các bài trực quan, chạy các lab với thiết lập mặc định, giải các thử thách và gõ lời giải mẫu của mọi nhiệm vụ trong Phòng Hacker và trên Boong Vận hành. Với 296 bài thêm vào tháng 12/2026, một script dùng một lần đã mở từng bài bằng cả hai ngôn ngữ, ở bề rộng máy tính và điện thoại, và chạy mỗi lab một lần với thiết lập mặc định; các bước trực quan và thử thách của chúng được unit test kiểm tra, không phải trên trình duyệt. Sáu bài của Xưởng Dựng Mạng được thêm sau đó. Chúng đã được mở một lần bằng cả hai ngôn ngữ ở bề rộng máy tính. Sau đó mỗi nhiệm vụ trong bốn nhiệm vụ được làm tới cuối một lần bằng một ngôn ngữ, phần lớn nhờ nút làm giúp từng bước; "Bốn mươi bàn mới" và xưởng tự do được hoàn thành ở bề rộng điện thoại, trên điện thoại giả lập. Tất cả đều trên Chrome: chưa thử trình duyệt nào khác, điện thoại thật hay trình đọc màn hình. Engine, bản thiết kế, nhiệm vụ và các màn hình có test riêng. Phần còn lại (bản đồ, bay tới đảo, bố cục di động, đồng bộ giữa hai phiên) được duyệt thủ công. Một thay đổi về sau có thể làm hỏng những thứ này mà không test nào phát hiện.
- Trên màn hình hẹp không đủ chỗ cho hai cột nhãn bên cạnh hòn đảo đang chọn, nên toà nhà hiện dưới dạng ghim biểu tượng (có tên cho trình đọc màn hình), và danh sách đầy đủ nằm ở bảng phía dưới.

## Nội dung

- Văn bản tiếng Việt được viết song song với tiếng Anh, nhưng vẫn cần một người bản ngữ rà soát.
- Đầu ra của các lệnh (`curl`, `openssl`, `dig`, `iptables`, `kubectl`, `docker`, `helm`) bám sát định dạng của công cụ thật, nhưng không khớp từng byte với mọi phiên bản.
