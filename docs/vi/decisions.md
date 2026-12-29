# Các quyết định thiết kế

Các bản ghi quyết định kiến trúc ngắn gọn. Mỗi bản nêu bối cảnh, quyết định và hệ quả.

## ADR 1: Công nghệ và cấu trúc repository

**Bối cảnh.** Sản phẩm cần một frontend phong phú, nhiều chuyển động, một backend nhỏ để lưu tiến độ, và chỗ cho nhiều domain do nhiều người viết.

**Quyết định.** Frontend dùng React 19, TypeScript (strict), Vite, Tailwind CSS 4, Motion, React Flow và Zustand. Backend dùng Go với HTTP mux của thư viện chuẩn, pgx và PostgreSQL. Một pnpm workspace; các package nội bộ được dùng trực tiếp dưới dạng mã nguồn TypeScript; TypeScript, ESLint và Vitest mỗi thứ có một cấu hình ở gốc. API là một modular monolith duy nhất, không phải một nhóm service.

**Hệ quả.** Không có bước build giữa các package, và một lệnh `pnpm check` bao phủ tất cả. TypeScript được giữ ở bản 5.9 vì `typescript-eslint` chưa hỗ trợ các bản lớn mới hơn. Một service thứ hai (bộ chạy lab cho lab Docker hay Kubernetes) có thể thêm sau, đằng sau interface `LabDriver` sẵn có, khi thật sự có lý do.

## ADR 2: Một thế giới SVG vẽ từ dữ liệu

**Bối cảnh.** Bản đồ thế giới là trang chủ và phải trông như một nơi chốn, không phải một lưới thẻ hay emoji. Tranh minh hoạ dạng bitmap khó giữ nhất quán qua chín hòn đảo và không phản ứng được với tiến độ hay khi rê chuột.

**Quyết định.** Một cảnh SVG duy nhất. Mỗi hòn đảo được mô tả dưới dạng dữ liệu trong manifest và ghép từ một bộ chi tiết isometric nhỏ, sắp theo chiều sâu bằng painter's algorithm. Camera di chuyển bằng motion value, không bằng state của React.

**Hệ quả.** Hòn đảo mới được viết dưới dạng dữ liệu, không cần công cụ vẽ. Toà nhà làm nổi bật, gắn nhãn và bước vào được vì chúng là phần tử thật, và cả bản đồ phóng to không bị nhoè. Hình ảnh chỉ phong phú tới mức bộ chi tiết cho phép, nên loại chi tiết mới cần viết code. Kéo và thu phóng không làm React render lại.

## ADR 3: Hợp đồng domain

**Bối cảnh.** Hiện có chín domain và sau này sẽ nhiều hơn. Mã dùng chung không được phụ thuộc vào một domain cụ thể nào, và người viết domain không cần đụng tới nền tảng.

**Quyết định.** Mỗi domain export đúng một `DomainManifest`. Nội dung nằm sau các hàm tải lười, và registry kiểm tra mọi thứ khi khởi động. Quy tắc lint cấm package nền tảng import một domain, và cấm các domain import lẫn nhau hay import giao diện nền tảng. Chỉ `apps/web/src/registry.ts` gọi tên các domain.

**Hệ quả.** Thêm một hòn đảo chỉ cần một package và một dòng trong registry (`pnpm new:domain` tạo sẵn package). Bản đồ chỉ tải manifest và cảnh; nội dung tải khi bước vào. Vi phạm hợp đồng làm hỏng test thay vì tới tay người học.

## ADR 4: Mô phỏng tạo ra trace

**Bối cảnh.** Bài trực quan, lab và thử thách đều cho thấy "một thứ gì đó đi qua một hệ thống". Hoạt ảnh viết tay sẽ dần lệch khỏi sự thật, và đặc tả yêu cầu đường đi của gói tin phải được tính toán thật.

**Quyết định.** Mọi mô phỏng đều tạo ra một `Trace`: sơ đồ, các bước có thứ tự theo thời gian mô phỏng, gói tin, bảng trạng thái và kết quả. Giao diện chỉ phát trace. Bộ mô phỏng là thuần và tất định (không đồng hồ, không ngẫu nhiên). `TraceSource` tách `simulation` khỏi một `live-capture` trong tương lai.

**Hệ quả.** Thứ người học nhìn thấy chính là thứ đã được tính toán, và kiểm thử được mà không cần trình duyệt. Lab và thử thách đánh giá trace, không đánh giá cấu hình. Bắt gói tin trực tiếp sau này có thể đưa vào cùng trình phát. Thời gian mô phỏng và thời gian hiển thị tách biệt, nên thời lượng mỗi bước trên màn hình bị chặn trong một khoảng.

## ADR 5: Tiến độ ưu tiên ngoại tuyến với phép gộp giao hoán

**Bối cảnh.** Người học nên dùng được ứng dụng mà không cần tài khoản hay máy chủ, và tiến độ vẫn nên đồng bộ giữa các thiết bị khi có máy chủ.

**Quyết định.** Store trong trình duyệt là bản làm việc. Sự kiện học tập được áp dụng cục bộ và xếp vào outbox. API áp dụng cùng các sự kiện đó trong một transaction, luỹ đẳng theo id sự kiện, và đẩy thay đổi tới các phiên khác của profile qua WebSocket. Phép gộp có tính giao hoán và luỹ đẳng: đã hoàn thành thì vẫn hoàn thành, điểm cao nhất được giữ. Định danh là một profile thiết bị ẩn danh với bearer token, và máy chủ chỉ lưu giá trị băm của token.

**Hệ quả.** Chỉ với `pnpm dev` là có một ứng dụng chạy đầy đủ, và việc phát lại sự kiện hay dùng nhiều thiết bị cùng lúc đều an toàn. Không có đăng nhập, nên muốn chuyển tiến độ sang trình duyệt mới thì phải dùng cùng token của profile. Cấu hình lab theo nguyên tắc ghi sau cùng thắng.

## ADR 6: Song ngữ được bảo đảm bằng kiểu

**Bối cảnh.** Sản phẩm dành cho người học tiếng Anh và tiếng Việt, và mọi văn bản, bài học, tài liệu đều phải có ở cả hai ngôn ngữ.

**Quyết định.** Văn bản ngắn là một bản ghi `LocalizedText` (`{ en, vi }`) tạo bằng `L(en, vi)`, nên thiếu một ngôn ngữ là lỗi biên dịch. Bài học dài là mỗi ngôn ngữ một file, tải khi cần, và một bài test kiểm tra hai bản có cùng cấu trúc. Tài liệu được đặt song song trong `docs/en` và `docs/vi`, và một bài test kiểm tra hai cây khớp nhau. Font được tự host với tập ký tự tiếng Việt.

**Hệ quả.** Không bao giờ có chuyện quên dịch mà không ai hay. Hệ thống kiểu không đánh giá được chất lượng bản dịch; vẫn cần người bản ngữ rà soát tiếng Việt. Thêm ngôn ngữ thứ ba nghĩa là thêm một khoá vào `Locale` rồi sửa mọi lỗi biên dịch, và điều đó là có chủ đích.

## ADR 7: Phòng Hacker là một mạng mô phỏng trong căn phòng CSS 3D

**Bối cảnh.** Đảo Hacking cần một nơi để thực hành bằng cách gõ lệnh, và một căn phòng cho ra căn phòng. Mục tiêu thật sẽ đòi hỏi máy chủ, cách ly và quy định chống lạm dụng. Người học cũng cần sửa được một máy bằng bất cứ cách nào có tác dụng, chứ không chỉ cách mà tác giả nghĩ ra.

**Quyết định.** Terminal chạy trên một mạng mô phỏng nhỏ: các máy có file, chủ sở hữu và quyền, tài khoản, dịch vụ tự đọc file cấu hình của mình, tường lửa, log và một đồng hồ chỉ chạy khi có lệnh. Mỗi mục tiêu xét trạng thái của mạng đó, không xét đoạn chữ đã gõ, nên một quy tắc tường lửa cũng được tính như đổi địa chỉ bind. Căn phòng được ghép từ các phần tử HTML phẳng đặt bằng phép biến đổi CSS 3D, không phải một cảnh WebGL. Một nhiệm vụ được lưu dưới dạng danh sách những gì đã nhập và được phát lại sau khi tải lại trang. Shell, mô hình nhiệm vụ và căn phòng là một package, `packages/practice-room`, để các domain khác cũng dùng được; các dịch vụ và công cụ mạng vẫn ở `domains/hacking/src/range` (xem [phòng thực hành](architecture.md#phòng-thực-hành)).

**Hệ quả.** Không gì người học gõ chạm tới được hệ thống thật, và mọi nhiệm vụ đều được kiểm thử không cần trình duyệt, bằng cách gõ lời giải mẫu, các cách sửa hợp lệ khác và những lỗi thường gặp. Chữ trên các màn hình là chữ thật: sắc nét, chọn được, trình đọc màn hình đọc được, và không phải tải thêm thư viện 3D. Đổi lại, căn phòng khá vuông vức, không có ánh sáng thật, và shell chỉ bao quát những gì các nhiệm vụ cần.

## ADR 8: Cluster production được mô phỏng bằng các vòng điều khiển

**Bối cảnh.** Đảo DevOps cần một nơi để thực hành trọn vẹn việc vận hành Docker và Kubernetes: mọi lệnh thông dụng, một cluster có đủ thành phần của hệ thống production, và các sự cố kèm rollout, rollback và cấu hình. Cấp cho mỗi người học một cluster thật thì tốn máy chủ và tiền bạc. Còn câu trả lời soạn sẵn sẽ hỏng ngay khi có người gõ điều tác giả chưa nghĩ tới.

**Quyết định.** Cluster là một mô hình trong trình duyệt, hoạt động như bản gốc: API với các object được kiểm tra hợp lệ, controller, scheduler, kubelet có probe, mạng có policy và DNS, và lưu trữ, tất cả chạy theo một đồng hồ. `kubectl`, `docker` và `helm` đọc và thay đổi trạng thái đó, rồi in ra theo định dạng của công cụ thật. Một sự cố là một thay đổi trên trạng thái, thực hiện bằng chính những lệnh mà một đồng nghiệp có thể đã gõ. Sự cố đã được sửa hay chưa là do phản hồi khách hàng nhận được quyết định, không phải do lệnh đã dùng. Mã nguồn nằm ở `domains/devops/src/ops` và dựa trên `packages/practice-room` (xem [phòng lab vận hành](architecture.md#phòng-lab-vận-hành)).

**Hệ quả.** Rolling update, evict pod, autoscale và cả những sai lầm đi kèm đều sinh ra từ cùng một bộ quy tắc, nên người học có thể thử những điều không ai dự tính mà vẫn nhận được câu trả lời hợp lý. Sự cố và lab được kiểm thử bằng cách gõ lời giải của chúng. Cái giá là kích thước: đây là mô hình lớn nhất trong dự án, phải được giữ cho khớp với Kubernetes, và chỉ được tải khi mở một trong hai toà nhà của nó. YAML được đọc bằng package `yaml`, thư viện runtime duy nhất được thêm vào cho việc này.

## ADR 9: Phòng Tủ Rack chạy trực tiếp thay vì phát một trace

**Bối cảnh.** Đảo Mạng máy tính cần mạng của cả một công ty trong một khung hình, nơi người học cắm dây vào, rút dây ra bất cứ lúc nào và thấy ngay ai bị ảnh hưởng. Bộ mô phỏng gói tin trả lời một câu hỏi khác: nó nhận một mạng đã dựng xong và trả về trace về đường đi của một gói tin. Nó không có đồng hồ đang chạy, không có VLAN, không có DHCP và không có điện.

**Quyết định.** Phòng Tủ Rack có mô hình riêng, một thế giới với chiếc đồng hồ chỉ màn hình mới đẩy cho chạy. Các máy gửi khung tin cho nhau qua những sợi dây đang có ngay lúc đó, và khung hình cho thấy trạng thái của thế giới ấy. Trong lab và thử thách, người học không bao giờ phải bấm Chạy. Nhiệm vụ xét trạng thái của văn phòng, không xét các cú bấm, nên cách sửa nào có tác dụng cũng được chấp nhận. Khung hình là một SVG duy nhất: React vẽ những gì ít thay đổi, còn các chấm chạy và đèn được đặt thẳng lên phần tử của chúng ở từng khung. Lúc đầu toàn bộ mã nguồn nằm gọn trong toà nhà. Khi Xưởng Dựng Mạng cần đúng những cái máy ấy, những phần mà mạng chạy trực tiếp nào cũng cần đã chuyển sang `live/` (xem ADR 11), ở đây chỉ còn lại những gì thuộc về riêng văn phòng này (xem [bộ mô phỏng văn phòng](networking-simulator.md#bộ-mô-phỏng-văn-phòng)).

**Hệ quả.** Có những hiệu ứng không ai viết sẵn mà vẫn sinh ra từ các quy tắc: chiếc điện thoại khởi động lại cùng với switch, các switch học một đường đi mới, cơn bão làm switch lõi ngộp thở. Test tự đẩy đồng hồ, nên nửa phút trong văn phòng chỉ tốn vài mili giây. Cái giá là có thêm một mô hình mạng thứ hai bên cạnh `sim/`, chỉ dùng chung phần số học địa chỉ, và không thể tua ngược thời gian.

## ADR 10: Cả hệ thống được mô hình hoá bằng dòng chảy, không bằng từng request

**Bối cảnh.** Đảo DevOps cần một nơi để người học tự lắp một hệ thống hoàn chỉnh, on-prem hoặc trên cloud, và thấy nó chịu tải bao nhiêu. Mức tải trải từ một request mỗi giây tới nửa triệu. Các mô hình đang có theo dõi từng gói tin hoặc chạy từng container; không cái nào kéo lên nổi 100.000 request mỗi giây trong trình duyệt.

**Quyết định.** Một giây lưu lượng là đơn vị nhỏ nhất. Một hàm thuần đưa tỷ lệ của bốn loại request đi qua các thành phần của thiết kế và trả về mức sử dụng, phần thất bại và thời gian trả lời; một thế giới nhỏ có đồng hồ thêm vào failover, autoscaling, hàng đợi và bộ lưu điện. Sức tải, thời gian CPU và giá là các hằng số trong một danh mục duy nhất, đã làm tròn và có tên, còn các giả định phía sau phần so sánh chi phí thì được cho người học thấy. Người học chọn thành phần, kích cỡ và số lượng; cách nối dây suy ra từ các thành phần, vì để nối tự do thì người học sẽ học vẽ chứ không học về sức tải. File cấu hình được sinh ra từ chính thiết kế đó.

**Hệ quả.** Mức tải cao nhất của một thiết kế được tìm ra trong vài mili giây, nên thay đổi nào cũng có câu trả lời ngay, và mọi ngân sách, mọi con số được trích dẫn đều kiểm thử được với mô hình. Những thiết kế không ai dự tính vẫn nhận được câu trả lời hợp lý. Cái giá là độ chính xác: các con số cho thấy tỷ lệ và thứ tự hỏng hóc, không cho biết một cỗ máy cụ thể sẽ làm được gì, và giá cả thì cũ đi theo thời gian.

## ADR 11: Một phần lõi dùng chung, và những bản thiết kế không bao giờ bị sửa tại chỗ

**Bối cảnh.** Trong Phòng Tủ Rack, ai cũng làm việc ở cùng một văn phòng cố định. Bước tiếp theo là tự dựng mạng của mình, từ một phòng ban tới một công ty có nhiều chi nhánh, với bao nhiêu thiết bị tuỳ thích. Những cái máy trên bàn thì vẫn như trước: chúng xin địa chỉ, tìm hàng xóm và cần một điều gì đó từ mạng. Mọi thứ xung quanh thì khác hẳn. Văn phòng biết tên từng thiết bị và từng VLAN, tới tận các kiểu dữ liệu, còn xưởng thì không biết trước gì cả. Xưởng còn cần hoàn tác, lưu bản thiết kế, mẫu có sẵn và biểu mẫu thêm bốn mươi máy trong một lần, tất cả trong lúc mạng vẫn chạy. Chép lại Phòng Tủ Rack thì hai bản sẽ dần lệch nhau, còn biến chính văn phòng thành mô hình tổng quát thì sẽ làm hỏng một mô hình nhỏ đang chạy tốt.

**Quyết định.** Những gì mạng chạy trực tiếp nào cũng cần được chuyển từ Phòng Tủ Rack sang `domains/networking/src/live`: đồng hồ, gói tin, DHCP và ARP, các máy có nhu cầu, Spanning Tree, nhiệm vụ cùng tờ nhiệm vụ, và những mảnh chung của màn hình. Mỗi toà nhà giữ một thế giới riêng ở phía trên. Trong xưởng, một bản thiết kế là một `Plan`: dữ liệu thuần không bao giờ bị sửa tại chỗ. Mọi thay đổi là một hàm thuần từ bản này sang bản tiếp theo. Engine nhận bản mới và so sánh từng thiết bị theo định danh object, nên thứ gì không bị đụng tới thì chạy tiếp, còn ở phần còn lại chỉ chỗ nào thật sự khác mới bắt đầu lại. Mọi thiết bị mạng, từ switch tám cổng tới tường lửa, là một class duy nhất, chỉ khác nhau ở những gì loại của nó được phép làm (xem [xưởng dựng mạng](networking-simulator.md#xưởng-dựng-mạng)).

**Hệ quả.** Sửa một lỗi DHCP hay ARP là có hiệu lực ở cả hai toà nhà, và test của Phòng Tủ Rack canh giữ luôn phần lõi dùng chung. Hoàn tác là một danh sách các bản trước đó, lưu là JSON, nhiệm vụ là một bản thiết kế để bắt đầu, còn biểu mẫu, mẫu có sẵn và con chuột đều dùng chung một bộ hàm. Cái giá là phải kỷ luật: mỗi thao tác phải trả về đúng những object cũ cho mọi thứ nó không đụng tới, nếu không engine và màn hình phải so sánh nhiều hơn hẳn mức cần thiết, một thay đổi trong `live/` phải được kiểm tra ở hai toà nhà, và engine tính từng khung tin một, nên một bản thiết kế rất lớn bị giới hạn bởi tốc độ của trình duyệt.

## ADR 12: Console của các hãng thật, trên một mô hình không biết tới hãng nào

**Bối cảnh.** Người quản trị mạng làm việc với thiết bị của nhiều hãng, và những lỗi khó nằm ở giữa chúng: cả hai bên đều cấu hình đúng mà vẫn không chạy, vì giá trị mặc định khác nhau. Muốn luyện điều đó thì phải gõ vào các hệ điều hành thật. Nhưng bản cài của chúng không được phép phân phối lại, cần giấy phép và không chạy được trong trình duyệt. Xưởng Dựng Mạng chỉ có thiết bị chung chung không có dòng lệnh, còn đầu ra viết sẵn thì sẽ hỏng ngay ở dòng đầu tiên mà tác giả không nghĩ tới.

**Quyết định.** Console của Cisco IOS XE, Huawei VRP, Juniper Junos, MikroTik RouterOS và FortiOS được dựng lại, mỗi cái có chế độ, thông báo, giá trị mặc định và cách riêng để quyết định khi nào một thay đổi có hiệu lực. Mỗi console giữ cấu hình theo dạng của máy thật và có một hàm nói rõ cấu hình đó nghĩa là gì: một `Box` không mang tên hãng nào. Một bộ giải duy nhất tính ra mạng từ các `Box` và dây cáp, dưới dạng một hàm thuần không có đồng hồ. Khác biệt giữa các hãng là những giá trị trong `Box`, không phải các trường hợp riêng trong bộ giải. Nhiệm vụ đánh giá mạng thu được, không bao giờ đánh giá những dòng đã gõ (xem [phòng console](networking-simulator.md#phòng-console)).

**Hệ quả.** Lỗi giữa hai hãng tự sinh ra từ các quy tắc, và có thể nối bất kỳ cặp hãng nào vào cùng một sợi dây. Cách sửa nào chạy được cũng được tính, theo thứ tự nào và viết kiểu nào cũng được, miễn console chấp nhận. "Nếu đêm nay router này hỏng thì sao?" chỉ là phép tính đó với bớt đi một `Box`, nên thử thách có thể đòi hỏi điều này. Cái giá là mô hình mạng thứ ba trên đảo, năm ngôn ngữ lệnh phải giữ cho đúng với bản gốc mà chúng ta không sở hữu, và không có hiệu ứng nào của thời gian. Các dòng lệnh chỉ đầy đủ tới mức nhiệm vụ cần, và toà nhà nói rõ điều đó.

## ADR 13: Lab AI tính toán thật, trên những mô hình nhỏ

**Bối cảnh.** Đảo AI đã giải thích về mô hình, retrieval và agent, nhưng cho thấy rất ít những gì diễn ra bên trong. Lab với thanh trượt và đường cong vẽ sẵn thì làm rất nhanh. Nhưng chúng chỉ dạy ý kiến của tác giả, và ngay thiết lập lạ đầu tiên đã lộ ra rằng phía sau không có gì. Mô hình ngôn ngữ thật thì cần máy chủ, khoá API và tiền, còn câu trả lời của chúng mỗi ngày một khác.

**Quyết định.** Thứ gì vừa trong trình duyệt thì được tính thật ở đó: những mạng có vài trăm tới vài nghìn trọng số, cây quyết định, một transformer tí hon, một mô hình diffusion cho ảnh nhỏ, học tăng cường dạng bảng, một bộ phân loại được huấn luyện lại trên mỗi bộ dữ liệu đã làm sạch. Mọi yếu tố ngẫu nhiên đều có seed. Thứ gì không vừa, như bộ nhớ của một máy chủ GPU hay hoá đơn của một gateway, thì là công thức với các giả định được bày ra. Chỗ nào đáng lẽ một mô hình ngôn ngữ phải lên tiếng thì một bộ đóng thế chạy bằng quy tắc, có những điểm yếu đã biết, thay vào, và phần chữ nói rõ điều đó. Không lab nào gọi dịch vụ bên ngoài. Các bàn thí nghiệm dùng chung một thư viện nhỏ, `domains/ai/src/bench`, thay vì một framework (xem [các bàn thí nghiệm AI](architecture.md#các-bàn-thí-nghiệm-ai)).

**Hệ quả.** Overfitting, vanishing gradient, chuyện quên và gian lận phần thưởng tự hiện ra từ phép tính, nên những thiết lập không ai dự tính vẫn cho câu trả lời trung thực, và test có thể đối chiếu gradient với sai phân hữu hạn cũng như chứng minh rằng thử thách có lời giải. Cái giá là quy mô: các mô hình cho thấy cơ chế và tỷ lệ, còn không con số phần trăm nào được phép mang sang một mô hình thật. Lab phải được chỉnh cho tới khi hiệu ứng hiện rõ trong vài giây, và đổi một dòng số ngẫu nhiên có thể làm xê dịch một ngưỡng, khi đó test sẽ báo.
