# Các quyết định thiết kế

Các bản ghi quyết định kiến trúc ngắn gọn. Mỗi bản nêu bối cảnh, quyết định và hệ quả.

## ADR 1: Công nghệ và cấu trúc repository

**Bối cảnh.** Sản phẩm cần một frontend phong phú, nhiều chuyển động, một backend nhỏ để lưu tiến độ, và chỗ cho nhiều domain do nhiều người viết.

**Quyết định.** Frontend dùng React 19, TypeScript (strict), Vite, Tailwind CSS 4, Motion, React Flow và Zustand. Backend dùng Go với HTTP mux của thư viện chuẩn, pgx và PostgreSQL. Một pnpm workspace; các package nội bộ được dùng trực tiếp dưới dạng mã nguồn TypeScript; TypeScript, ESLint và Vitest mỗi thứ có một cấu hình ở gốc. API là một modular monolith duy nhất, không phải một nhóm service.

**Hệ quả.** Không có bước build giữa các package, và một lệnh `pnpm check` bao phủ tất cả. TypeScript được giữ ở bản 5.9 vì `typescript-eslint` chưa hỗ trợ các bản lớn mới hơn. Một service thứ hai (bộ chạy lab cho lab Docker hay Kubernetes) có thể thêm sau, đằng sau interface `LabDriver` sẵn có, khi thật sự có lý do.

## ADR 2: Một thế giới SVG vẽ từ dữ liệu

**Bối cảnh.** Bản đồ thế giới là trang chủ và phải trông như một nơi chốn, không phải một lưới thẻ hay emoji. Tranh minh hoạ dạng bitmap khó giữ nhất quán qua tám hòn đảo và không phản ứng được với tiến độ hay khi rê chuột.

**Quyết định.** Một cảnh SVG duy nhất. Mỗi hòn đảo được mô tả dưới dạng dữ liệu trong manifest và ghép từ một bộ chi tiết isometric nhỏ, sắp theo chiều sâu bằng painter's algorithm. Camera di chuyển bằng motion value, không bằng state của React.

**Hệ quả.** Hòn đảo mới được viết dưới dạng dữ liệu, không cần công cụ vẽ. Toà nhà làm nổi bật, gắn nhãn và bước vào được vì chúng là phần tử thật, và cả bản đồ phóng to không bị nhoè. Hình ảnh chỉ phong phú tới mức bộ chi tiết cho phép, nên loại chi tiết mới cần viết code. Kéo và thu phóng không làm React render lại.

## ADR 3: Hợp đồng domain

**Bối cảnh.** Hiện có tám domain và sau này sẽ nhiều hơn. Mã dùng chung không được phụ thuộc vào một domain cụ thể nào, và người viết domain không cần đụng tới nền tảng.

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
