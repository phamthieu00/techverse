# Bộ mô phỏng mạng

Mười trong mười hai toà nhà của đảo Mạng máy tính chạy trên một bộ mô phỏng gói tin trong `domains/networking/src/sim`. Những chủ đề nó không bao quát, như BGP hay IPv6, chạy trên các mô hình nhỏ trong toà nhà của chúng. Phòng Tủ Rack cũng có mô hình riêng: xem [bộ mô phỏng văn phòng](#bộ-mô-phỏng-văn-phòng).

Bộ mô phỏng gói tin là TypeScript thuần, không đồng hồ, không ngẫu nhiên: cùng một mạng và cùng các lời gọi luôn cho ra cùng một trace. Mọi chuyển động của gói tin, mọi bảng trong phần soi gói tin và mọi dòng đầu ra của lệnh chẩn đoán đều đến từ nó, không phải từ kịch bản viết tay.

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

- Chỉ IPv4; không IPv6, không VLAN (bộ mô phỏng văn phòng thì có) và không giao thức định tuyến động; mỗi đích một đường đi.
- Không có kiểm soát tắc nghẽn, window scaling, áp đặt MSS, phân mảnh, hay mất gói nào ngoài những gì cấu hình mạng gây ra.
- Không có ICMP redirect. Khi một router chuyển tiếp gói tin ra lại chính interface nó vừa đi vào, gói tin cứ thế đi tiếp tới hop kế.
- Không có chain `output`; tường lửa chỉ lọc `input` và `forward`.
- Thời gian chờ DNS được giản lược: resolver chờ một máy chủ 1 giây và thử lại một lần với 2 giây; `dig` dùng giá trị mặc định của nó (5 giây, 3 lần thử).
- TLS không làm mật mã thật. Khoá chỉ là tên, và một chữ ký được coi là "hợp lệ" khi id khoá của bên ký trùng với id khoá của bên phát hành. Phần trung thực là thứ tự thông điệp, phần nào được mã hoá, kích thước record, cách dựng chuỗi, kiểm tra ngày và tên, và mỗi lỗi sinh ra alert nào. "Hiện tại" trong mô phỏng là một mốc cố định.
- "Internet" chỉ là một router, không phải mô hình của các mạng trung chuyển.

## Bộ mô phỏng văn phòng

Phòng Tủ Rack (`src/buildings/rack-room`) đặt câu hỏi: cả văn phòng ra sao khi có người chuyển một sợi dây? Muốn trả lời thì phải có nhiều máy nói chuyện cùng lúc và một mạng thay đổi bất cứ khi nào, nên ở đây không có trace. `office/world.ts` là một thế giới chạy tới: `advance(ms)` đẩy đồng hồ của nó, và không gì khác làm được việc đó. Nó không dùng số ngẫu nhiên và không bao giờ đọc giờ thật, nên cùng những thao tác vào cùng những thời điểm luôn cho cùng kết quả.

| Module | Mô phỏng điều gì |
|---|---|
| `office/hardware.ts` | Các thiết bị: cổng, dây đồng và sợi quang, công suất, thời gian khởi động, địa chỉ MAC, và dây đi trong tường từ ổ mạng tới patch panel |
| `office/setup.ts` | Mọi thứ con người thay đổi được, dưới dạng dữ liệu thuần: dây, phích điện, cầu dao, VLAN của từng cổng switch, Spanning Tree trên từng switch, và thiết lập địa chỉ |
| `office/world.ts` | Điện (điện lưới, pin, Power over Ethernet có hạn mức), tín hiệu bật và tắt, switch có bảng MAC theo từng VLAN, cổng access và trunk gắn nhãn, việc gửi tràn ra mọi cổng, Spanning Tree và bão broadcast |
| `office/endpoints.ts` | Máy trạm: DHCP bốn thông điệp, địa chỉ 169.254 khi không ai trả lời, kiểm tra trùng địa chỉ, ARP, lựa chọn giữa hàng xóm và gateway, DNS. Router: mỗi VLAN một địa chỉ, các dải cấp phát, ai được nói với ai, NAT. Nhà mạng, cùng mọi trang web |

Mỗi người cần một điều gì đó, ví dụ một trang web, máy in hay một cuộc gọi. Máy của họ thử đi thử lại việc ấy bằng những khung tin thật sự đi qua mô hình này. Khi không có câu trả lời, nó nói điều chính nó biết: không có tín hiệu, không có địa chỉ, gateway im lặng, không có DNS. Nét mặt, bong bóng thoại, đèn và các chấm chạy đều thể hiện trạng thái đó; không có gì soạn sẵn theo kịch bản.

`jobs/` chứa các thử nghiệm, lab và thử thách. Một mục tiêu là một câu hỏi về trạng thái của văn phòng. Trong lab đi theo từng bước, bước nào xong là xong hẳn; còn lại thì mọi thứ phải đúng cùng một lúc.

Nó giản lược nhiều hơn bộ mô phỏng gói tin:

- Thứ tự sự việc là thật, tốc độ thì không. Một khung tin mất 170 tới 300 ms trên mỗi sợi dây thay vì vài micro giây, và pin cạn nhanh gấp 30 lần ngoài đời.
- Spanning Tree ra kết quả ngay một lần thay vì trao đổi thông điệp, và gốc luôn là switch lõi, hoặc switch truy cập đầu tiên khi switch lõi tắt.
- Một câu hỏi là một gói tin và câu trả lời của nó. Không có bắt tay TCP, không có TLS, không có gửi lại; ứng dụng chỉ đơn giản là hỏi lại.
- Trunk bỏ các khung tin không có nhãn: không có native VLAN. Mục trong bảng MAC không hết hạn theo thời gian, nhưng biến mất khi cổng mất tín hiệu hoặc khi cây thay đổi. Lease của DHCP không bao giờ hết hạn.
- Tất cả switch cộng lại chở được tối đa 150 khung tin cùng lúc, phần dư bị bỏ. Chỉ một vòng lặp mới chạm tới mức đó, và đấy là hình dạng của một cơn bão ở đây.
- Chỉ IPv4, mỗi VLAN một dải /24. Wi-Fi lúc nào cũng đã kết nối và không có mật khẩu.

## Kiểm thử

`sim/*.test.ts` bao phủ: số học địa chỉ, longest-prefix match, NAT và port forward, thứ tự và bộ đếm của tường lửa, conntrack, số thứ tự TCP và đóng kết nối, thời gian gửi lại SYN, chuỗi phân giải DNS và các lỗi, kết quả kiểm tra TLS, status code HTTP. Núi Định tuyến và Pháo đài Tường lửa có test riêng, kiểm tra rằng lab đạt với đáp án mong muốn và chỉ cách sửa đúng mới giải được thử thách.

Phòng Tủ Rack có ba file test riêng. `office/world.test.ts` kiểm tra các quy tắc: rút dây nào thì ai mất gì, VLAN, vòng lặp, điện. `jobs/jobs.test.ts` kiểm tra rằng không nhiệm vụ nào tự giải được mình, nhiệm vụ nào cũng giải được bằng chính các bước của nó, kể cả khi người học sốt ruột bấm đi bấm lại, và các cách sửa khác cũng được tính. `view/RackRoom.test.tsx` kéo dây, dùng bàn phím và đi qua các màn hình.

Mọi domain cũng chạy `auditDomainContent` (`content.test.ts`). Nó tải mọi toà nhà mở và kiểm tra:
- mọi bài học khai báo trong manifest đều có nội dung;
- các bài lý thuyết có cùng cấu trúc ở mọi ngôn ngữ;
- mọi trace kịch bản đều phát được và tất định;
- lab chạy được từ giá trị mặc định và có kết quả mong đợi;
- thử thách có triệu chứng đang thất bại, lệnh chẩn đoán và gợi ý không rỗng, và ít nhất một cách sửa giải được nó;
- mọi văn bản có đủ hai bản dịch.

`lessons.test.ts` kiểm tra thêm các bài học của đảo Mạng.
