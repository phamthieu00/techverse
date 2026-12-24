# Bộ mô phỏng mạng

Đảo Mạng máy tính chạy trên một bộ mô phỏng gói tin trong `domains/networking/src/sim`. Đó là TypeScript thuần, không đồng hồ, không ngẫu nhiên: cùng một mạng và cùng các lời gọi luôn cho ra cùng một trace. Mọi chuyển động của gói tin, mọi bảng trong phần soi gói tin và mọi dòng đầu ra của lệnh chẩn đoán đều đến từ nó, không phải từ kịch bản viết tay.

## Mô hình

Một mạng (`sim/model.ts`) là dữ liệu thuần; lab chỉnh sửa dữ liệu đó, còn engine không bao giờ sửa nó:

- **Thiết bị** có interface (`192.168.10.1/24`), route tĩnh (với `via`, một interface nối trực tiếp, hoặc `blackhole`), cờ `forwarding` (router hay host), cờ `up`, chain tường lửa `input` và `forward`, source NAT kèm port forward, và các listener TCP/UDP gắn với một địa chỉ.
- **Đường nối** giữa các interface, có độ trễ một chiều. Switch là thiết bị có các cổng không mang địa chỉ.

`sim/networks.ts` chứa các mạng mẫu dùng chung cho các toà nhà. Địa chỉ khớp với bài học: laptop 192.168.10.20/24 sau một router biên (LAN 192.168.10.1, WAN 203.0.113.10, NAT), cửa hàng ở 198.51.100.80, API ở 198.51.100.81, resolver 198.51.100.53, một root server 192.0.2.1, TLD `.example` ở 192.0.2.10 và `ns1.techverse.example` ở 192.0.2.53. "Internet" là một router có đường nối điểm-điểm tới từng máy chủ.

## Một gói tin được chuyển tiếp ra sao

`createSim(network).send()` đưa gói tin đi từng hop theo đúng thứ tự một máy Linux xử lý (`sim/engine.ts`):

1. Khi tới nơi: NAT ngược và port forward (PREROUTING).
2. Nếu đích là một địa chỉ của chính thiết bị: chain `input`, rồi tới listener hoặc câu trả lời (RST cho cổng TCP đang đóng, ICMP port unreachable cho UDP).
3. Ngược lại, nếu thiết bị không chuyển tiếp, gói tin bị loại.
4. Tra route theo longest-prefix match. Route `blackhole` loại gói tin trong im lặng; không có route thì gửi ICMP net unreachable.
5. Kiểm tra TTL: gói tin sắp hết hạn sẽ kích hoạt ICMP time exceeded (đây là điều `traceroute` dựa vào).
6. Chain `forward`, rồi giảm TTL và source NAT (masquerade) khi rời interface phía ngoài của NAT.
7. ARP cho hop kế tiếp (mỗi thiết bị một bộ đệm; gói tin đầu tiên cho thấy request và reply), rồi mỗi đường nối một frame, kể cả qua switch.

Chain tường lửa là các rule có thứ tự (`allow`, `drop`, `reject`; giao thức, CIDR nguồn, cổng hoặc dải cổng đích, `established`) cùng một policy mặc định. Mỗi rule có bộ đếm gói tin và byte, được hiển thị trong đầu ra `iptables -L -n -v` của các thử thách. `reject` trả lời bằng ICMP port unreachable, giống mặc định của iptables.

Connection tracking coi một luồng là mới cho tới khi thấy gói trả lời, nên một SYN được gửi lại vẫn tính là mới, còn gói trả lời và lỗi ICMP về một luồng đã biết được tính là established.

## Các giao thức phía trên

| Module | Mô phỏng điều gì |
|---|---|
| `tcp.ts` | Bắt tay ba bước, dữ liệu với số thứ tự và số xác nhận (ISN phía client 1000, phía server 5000, như trong bài học), đóng kết nối bốn bước với TIME_WAIT, RST cho cổng đóng, và gửi lại SYN theo bộ định thời của Linux (1, 3, 7, 15, 31, 63 giây; thất bại sau khoảng 127 giây) |
| `ping.ts` | ICMP echo, mỗi giây một request, với reply hoặc lỗi |
| `dns.ts` | DNS qua UDP 53 dưới dạng datagram thật: câu trả lời authoritative theo RFC 1034 §4.3.2 (referral kèm glue, đi theo CNAME, NXDOMAIN và NODATA kèm SOA, TTL phủ định theo RFC 2308, SERVFAIL cho zone hỏng); một resolver lặp có cache theo TTL cho câu trả lời, referral, glue và câu trả lời phủ định; kích thước trên dây có nén tên |
| `tls.ts` | Luồng thông điệp TLS 1.3 trên TCP: ClientHello, lượt gửi của server (ServerHello ở dạng rõ; EncryptedExtensions, Certificate, CertificateVerify và Finished được mã hoá), việc client dựng chuỗi chứng chỉ và kiểm tra ngày và tên, rồi Finished hoặc một alert nghiêm trọng kèm mã verify tương ứng của OpenSSL |
| `http.ts` | Request và response HTTP/1.1 với số byte thật, một router nhỏ cho API của cửa hàng tự tính status code, và đầu ra `curl -v` từ một lần fetch mô phỏng |
| Chẩn đoán | Đầu ra lệnh tính từ mạng hiện tại: `ip route`, `ip route get`, `iptables -L -n -v`, `ss`, `nc` và `traceroute` (`diagnostics.ts`), `ping` (`ping.ts`), `dig` (`dns.ts`), `curl -v` (`http.ts`), `openssl s_client` và `openssl x509` (`tls.ts`) |

## Những gì được giản lược

Bộ mô phỏng dạy cơ chế, không dạy hiệu năng hay mọi ngóc ngách của các RFC:

- Chỉ IPv4; không IPv6, VLAN hay giao thức định tuyến động; mỗi đích một đường đi.
- Không có kiểm soát tắc nghẽn, window scaling, áp đặt MSS, phân mảnh, hay mất gói nào ngoài những gì cấu hình mạng gây ra.
- Không có ICMP redirect. Khi một router chuyển tiếp gói tin ra lại chính interface nó vừa đi vào, gói tin cứ thế đi tiếp tới hop kế.
- Không có chain `output`; tường lửa chỉ lọc `input` và `forward`.
- Thời gian chờ DNS được giản lược: resolver chờ một máy chủ 1 giây và thử lại một lần với 2 giây; `dig` dùng giá trị mặc định của nó (5 giây, 3 lần thử).
- TLS không làm mật mã thật. Khoá chỉ là tên, và một chữ ký được coi là "hợp lệ" khi id khoá của bên ký trùng với id khoá của bên phát hành. Phần trung thực là thứ tự thông điệp, phần nào được mã hoá, kích thước record, cách dựng chuỗi, kiểm tra ngày và tên, và mỗi lỗi sinh ra alert nào. "Hiện tại" trong mô phỏng là một mốc cố định.
- "Internet" chỉ là một router, không phải mô hình của các mạng trung chuyển.

## Kiểm thử

`sim/*.test.ts` bao phủ: số học địa chỉ, longest-prefix match, NAT và port forward, thứ tự và bộ đếm của tường lửa, conntrack, số thứ tự TCP và đóng kết nối, thời gian gửi lại SYN, chuỗi phân giải DNS và các lỗi, kết quả kiểm tra TLS, status code HTTP. Núi Định tuyến và Pháo đài Tường lửa có test riêng, kiểm tra rằng lab đạt với đáp án mong muốn và chỉ cách sửa đúng mới giải được thử thách.

Mọi domain cũng chạy `auditDomainContent` (`content.test.ts`). Nó tải mọi toà nhà mở và kiểm tra:
- mọi bài học khai báo trong manifest đều có nội dung;
- các bài lý thuyết có cùng cấu trúc ở mọi ngôn ngữ;
- mọi trace kịch bản đều phát được và tất định;
- lab chạy được từ giá trị mặc định và có kết quả mong đợi;
- thử thách có triệu chứng đang thất bại, lệnh chẩn đoán và gợi ý không rỗng, và ít nhất một cách sửa giải được nó;
- mọi văn bản có đủ hai bản dịch.

`lessons.test.ts` kiểm tra thêm các bài học của đảo Mạng.
