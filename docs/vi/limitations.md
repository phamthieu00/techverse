# Giới hạn

Những gì bản phát hành này chưa làm, và các điểm còn thô mà chúng tôi đã biết.

## Phạm vi

- **Một bộ mô phỏng tổng quát, nhiều mô hình nhỏ.** Cả 66 toà nhà trên chín đảo đều đã mở, nhưng chúng không dùng chung một engine. Phần lớn đảo Mạng chạy trên một bộ mô phỏng gói tin tổng quát. Các toà nhà ở tám đảo còn lại dùng những mô hình nhỏ viết riêng (lịch sử Git, bộ đánh giá IAM, engine MVCC, bộ embed đồ chơi). Mỗi mô hình chỉ bao quát đúng những gì bài học, lab và thử thách của nó cần, không hơn.
- **Chỉ có mô phỏng.** Lab chạy trong trình duyệt bằng driver `frontend-simulation`. Các driver `docker`, `linux`, `network`, `kubernetes` và `cloud` mới được khai báo, chưa được hiện thực, và Live Capture mới chỉ là interface.
- **Phòng Hacker không phải là một máy Linux.** Shell, các file và ba máy chủ của nó là một mô hình trong trình duyệt, và không gì được gửi ra mạng. Nó biết khoảng 70 lệnh với các tuỳ chọn thường gặp, cùng biến, pipe, chuyển hướng, `&&`, `||` và `$(…)`, nhưng không có vòng lặp hay câu điều kiện. Nó từ chối mọi mục tiêu nằm ngoài dải địa chỉ của lab. Một nhiệm vụ sống trong thẻ trình duyệt: đóng thẻ là phải làm lại từ đầu, còn kết quả hoàn thành thì được giữ.
- **Không có tài khoản.** Tiến độ thuộc về một profile thiết bị ẩn danh. Không có đăng nhập, không có cách chuyển profile sang trình duyệt khác từ giao diện, và không có tính năng cho giáo viên hay lớp học.

## Bộ mô phỏng

Bộ mô phỏng dạy cơ chế thay vì hiệu năng. Nó chỉ xử lý IPv4, mỗi đích một đường đi, không có kiểm soát tắc nghẽn và không có mật mã thật. Xem [những gì được giản lược](networking-simulator.md#những-gì-được-giản-lược) để có danh sách đầy đủ.

## Đồng bộ

- Nếu máy chủ mất một profile, tiến độ được dựng lại từ trình duyệt, nhưng các lần thử thất bại của bài chưa từng hoàn thành thì không, và kết quả thử thách dựng lại ghi nhận số gợi ý đã dùng là 0.
- Cấu hình lab được gộp theo nguyên tắc ghi sau cùng thắng, không gộp theo từng trường.
- Tuỳ chọn do một phiên khác đẩy tới sẽ thắng tuỳ chọn cục bộ, trừ khi thay đổi của chính phiên này vẫn đang trên đường gửi lên máy chủ.

## Giao diện

- Bản đồ thế giới tải khoảng 760 kB JavaScript (khoảng 250 kB khi nén gzip), chia thành các chunk ứng dụng, React và Motion. React Flow (khoảng 250 kB) và nội dung từng toà nhà chỉ tải khi mở một toà nhà. Không chunk nào vượt ngưỡng cảnh báo 500 kB của Vite, nhưng lần tải đầu vẫn có thể nhỏ hơn, ví dụ bằng cách tải lười bảng tìm kiếm.
- Dòng ghi công của React Flow được hiển thị trên các sơ đồ mạng, như giấy phép của nó yêu cầu với dự án không có gói trả phí.
- Trong repository chưa có bộ test end-to-end tự động trên trình duyệt. Với bản phát hành này, các script dùng một lần đã mở các bài trong trình duyệt thật bằng hai ngôn ngữ, đi qua từng bước của các bài trực quan, chạy các lab với thiết lập mặc định, giải các thử thách và gõ lời giải mẫu của mọi nhiệm vụ trong Phòng Hacker. Phần còn lại (bản đồ, bay tới đảo, bố cục di động, đồng bộ giữa hai phiên) được duyệt thủ công. Một thay đổi về sau có thể làm hỏng những thứ này mà không test nào phát hiện.
- Trên màn hình hẹp không đủ chỗ cho hai cột nhãn bên cạnh hòn đảo đang chọn, nên toà nhà hiện dưới dạng ghim biểu tượng (có tên cho trình đọc màn hình), và danh sách đầy đủ nằm ở bảng phía dưới.

## Nội dung

- Văn bản tiếng Việt được viết song song với tiếng Anh, nhưng vẫn cần một người bản ngữ rà soát.
- Đầu ra của các lệnh (`curl`, `openssl`, `dig`, `iptables`) bám sát định dạng của công cụ thật, nhưng không khớp từng byte với mọi phiên bản.
