# Kiến trúc

TECHVERSE là một pnpm workspace gồm một ứng dụng web, một API viết bằng Go, một nhóm package nền tảng dùng chung và mỗi domain một package. Không có microservice nào: API là một tiến trình duy nhất (modular monolith), và mọi thao tác của người học đều chạy trong trình duyệt.

## Cấu trúc repository

```
apps/
  web/                 Ứng dụng Vite + React: route, HUD, tìm kiếm, nhiệm vụ, cài đặt
  api/                 Modular monolith viết bằng Go: REST, WebSocket, Postgres
packages/
  i18n/                Locale, LocalizedText, L(en, vi), useT()
  domain-contracts/    Kiểu DomainManifest và Mission, registry và kiểm tra hợp lệ
  event-system/        Union sự kiện có kiểu, event bus, fixture JSON dùng chung với Go
  lab-engine/          Mô hình trace, trace builder, reducer của trình phát, lab, thử thách
  learning-engine/     Khung toà nhà với bốn chế độ bài học, kho tiến độ, client đồng bộ
  practice-room/       Shell Linux mô phỏng, nhiệm vụ có danh sách mục tiêu, và căn phòng 3D bao quanh
  ui/                  Design token, thành phần cơ bản, sơ đồ mạng, sơ đồ bậc thang, dòng thời gian, phần soi gói tin
  world-map/           Camera, bộ chi tiết isometric, cảnh đảo, cầu nối, nhãn toà nhà
domains/
  networking/          Mười toà nhà trên một bộ mô phỏng gói tin tổng quát, Đài quan sát IPv6, Phòng Tủ Rack cùng Xưởng Dựng Mạng trên các mạng chạy trực tiếp, và Phòng Console
  networking/src/live/ Phần các mạng chạy trực tiếp dùng chung: đồng hồ, DHCP, ARP, các máy có nhu cầu, nhiệm vụ
  networking/src/buildings/console-hall/  Console mô phỏng của năm hãng, trên một mô hình chung về ý nghĩa của các cấu hình
  devops linux cloud security backend data/      Mỗi đảo tám toà nhà, trên các mô hình nhỏ viết riêng
  ai/                  Mười bảy toà nhà; nhiều lab huấn luyện mô hình nhỏ ngay tại chỗ
  ai/src/bench/        Phần các lab đó dùng chung: task có mục tiêu, nút điều khiển, biểu đồ, số ngẫu nhiên có seed
  devops/src/ops/      Một cluster production mô phỏng, cho hai toà nhà của Boong Vận hành
  devops/src/buildings/assembly-hall/  Mô hình tải, chi phí và hỏng hóc của cả hệ thống, on-prem và trên cloud
  hacking/             Tám toà nhà; Phòng Hacker đặt một mạng mô phỏng vào phòng thực hành
missions/              Nhiệm vụ liên domain
infrastructure/docker/ Dockerfile cho API
scripts/new-domain.mjs Tạo khung cho một package domain
```

Các package nội bộ được dùng trực tiếp dưới dạng mã nguồn TypeScript, không có bước build riêng cho từng package. Một `tsconfig.json`, một cấu hình ESLint và một cấu hình Vitest ở gốc áp dụng cho toàn bộ workspace.

## Quy tắc phụ thuộc

Các mũi tên chỉ đi một chiều, và ESLint bắt buộc điều đó (`no-restricted-imports` trong `eslint.config.js`):

```
apps/web ──► domains/*, missions, packages/*
domains/* ──► domain-contracts, i18n, lab-engine, ui, practice-room (không domain nào khác, không world-map, không learning-engine)
packages/* ──► các package khác (không bao giờ một domain cụ thể, ứng dụng hay missions)
```

`apps/web/src/registry.ts` là file duy nhất trong nền tảng gọi tên các domain cụ thể. Thêm một vùng lãnh thổ nghĩa là thêm manifest của nó vào đó.

## Hợp đồng domain

Một domain export đúng một `DomainManifest` (`packages/domain-contracts/src/types.ts`):

- định danh: `id`, `kind`, `name`, `tagline`, `description` đã bản địa hoá, `palette`, `status` (`live` hoặc `foundation`);
- vị trí trên thế giới: `map` (toạ độ và tỉ lệ) và một `scene` dạng khai báo, được vẽ bằng bộ chi tiết isometric;
- cấu trúc: `districts → buildings → units`, kèm một `learningPath` gợi ý;
- `links` tới các domain khác, trở thành cầu nối trên bản đồ;
- trọng số `progress` theo loại bài học, dùng để tính mức thành thạo.

Một toà nhà ở trạng thái `open` hoặc `planned`. Toà nhà dự kiến hiện trên bản đồ cùng danh mục chủ đề. Toà nhà đã mở có metadata của các bài học và một hàm `load()` lười trả về nội dung, nhờ vậy bản đồ chỉ tải manifest và cảnh; nội dung là một chunk riêng, chỉ tải khi bước vào.

`createRegistry()` kiểm tra mọi thứ ngay khi khởi động (`validateRegistry`): slug, id không trùng, đủ cả hai bản dịch, `site` của mỗi toà nhà có trong cảnh, toà nhà mở có hàm tải và có bài học, id bài học có dạng `domain.building.slug`, các link và bước nhiệm vụ trỏ tới domain và bài học có thật. Manifest hỏng sẽ làm hỏng một bài test, chứ không làm khổ người học.

## Trace: một hình dạng cho mọi bài trực quan

Mọi bài trực quan, mỗi lần chạy lab và mỗi lần thử sửa trong thử thách đều tạo ra một `Trace` (`packages/lab-engine/src/trace.ts`):

- `nodes` và `links`: sơ đồ cần vẽ;
- `steps`: các bước `hop` có thứ tự (có thứ đi qua một đường nối) và các bước `local` (có điều xảy ra bên trong một nút). Mỗi bước có thời điểm và độ dài theo thời gian mô phỏng, một trạng thái (`delivered`, `dropped`, `info`, `success`, `error`), tiêu đề và lời giải thích đã bản địa hoá, có thể kèm một `packet` nhiều tầng cho phần soi gói tin và các bảng `state` (trạng thái TCP, bảng NAT, conntrack, cache…);
- `outcome`: `ok`, một câu tóm tắt đã bản địa hoá và một `code` cho máy đọc (`established`, `refused`, `timeout`…), cùng `facts` tuỳ chọn để lab kiểm tra.

Domain tạo trace bằng `traceBuilder()`. Builder giữ đồng hồ mô phỏng và ném lỗi ngay khi có sai sót lúc soạn, chẳng hạn một hop giữa hai nút không có đường nối. Giao diện chỉ đọc trace. `TraceSource` có `kind` là `simulation` hoặc `live-capture`; hiện chỉ có mô phỏng, và Live Capture có thể thêm sau mà không phải sửa trình phát.

Việc phát lại là một reducer thuần (`playerReducer`): phát, tạm dừng, bước, tua, tốc độ và nhịp đồng hồ. Thời gian mô phỏng có thể từ vài micro giây tới vài phút, nên mỗi bước được hiển thị trong một khoảng thời gian bị chặn (0,9–1,8 giây ở tốc độ 1×), còn dòng thời gian vẫn ghi đúng mốc thời gian mô phỏng.

## Khung học tập

`learning-engine` hiển thị mọi toà nhà theo cùng một cách: phần đầu có mức thành thạo, danh sách bài học nhóm theo loại, và mỗi loại một màn hình.

- **Lý thuyết** (`LessonView`): các khối bài học có kiểu (văn bản, tiêu đề, sơ đồ, bảng, ghi chú, sơ đồ trường bit) và phần kiểm tra kiến thức. Bài hoàn thành khi mọi câu trả lời đều đúng.
- **Trực quan** (`VisualizationView`): các tab kịch bản, sơ đồ mạng (React Flow) hoặc sơ đồ bậc thang, nút điều khiển phát, dòng thời gian và phần soi gói tin. Bài hoàn thành khi một kịch bản được phát tới cuối.
- **Thực hành** (`LabView`): một biểu mẫu tham số sinh từ schema của lab (công tắc, lựa chọn, số, văn bản, bảng chỉnh sửa được), nút Chạy, danh sách kết quả được kiểm tra theo kết quả thực tế, nút Đặt lại. Các pha theo `labTransition` (idle → ready → running → succeeded / failed). Cấu hình được làm sạch theo schema trước khi dùng, nên giá trị cũ còn lưu không thể làm hỏng một lần chạy.
- **Thử thách** (`ChallengeView`): bối cảnh, triệu chứng dưới dạng trace phát lại được, lệnh chẩn đoán có đầu ra tính từ kịch bản đang hỏng, gợi ý theo từng mức, các cách sửa được áp dụng rồi mô phỏng lại, và điểm số (`scoreChallenge`: 100, trừ 15 cho mỗi gợi ý và 20 cho mỗi lần sửa sai, không thấp hơn 20).

Trình phát trace và phòng thực hành có thể chiếm toàn màn hình (`useFullscreen` trong `packages/ui`). Bản thân khung nhìn phủ kín cửa sổ nhờ class `tv-full`, còn trình duyệt được yêu cầu đưa cả trang lên toàn màn hình. Nhờ vậy ô tìm kiếm và các hộp thoại khác vẫn mở được ở phía trên, và khi trình duyệt từ chối hoặc không hỗ trợ toàn màn hình cho trang web, khung nhìn vẫn lấp đầy cửa sổ.

Một bài học cũng có thể tự cung cấp component React riêng khi các màn hình dùng chung không phù hợp (xem [viết nội dung cho một domain](domain-authoring.md#bài-có-giao-diện-riêng)). Các bài làm trên terminal dùng chung một component như vậy, được mô tả ngay dưới đây.

## Phòng thực hành

Trong phòng thực hành, người học ngồi trước máy tính trong một căn phòng 3D và gõ lệnh để hoàn thành một nhiệm vụ. `practice-room` chứa mọi phần của việc đó không phụ thuộc vào chủ đề. Nó là một package riêng vì các domain không được import lẫn nhau. Phòng Hacker, Sảnh GPU trên đảo AI và [phòng lab vận hành](#phòng-lab-vận-hành) được xây trên package này.

Package có ba tầng, và tầng nào cũng chạy được mà không cần tầng phía trên:

- **Shell** (`src/shell`). `World` giữ các máy, một đồng hồ và tập `facts` ghi những gì đã xảy ra. Mỗi `Host` có file kèm chủ sở hữu và quyền, tài khoản, dịch vụ và tường lửa. `Session` đọc một dòng lệnh (dấu nháy, pipe, `&&`, chuyển hướng, here-document, vòng lặp `for`, `$(…)`), chạy nó và giữ các dòng trên màn hình.
- **Nhiệm vụ** (`src/job.ts`). `Job` tạo một phiên mới bằng `start()` và liệt kê các mục tiêu, chia theo giai đoạn. `JobRun` chuyển những gì người học nhập vào phiên, đánh dấu mục tiêu đã đạt, đếm lỗi và chuyển sang giai đoạn kế tiếp.
- **Căn phòng** (`src/room`). `PracticeRoom` là component React: căn phòng dựng bằng phép biến đổi CSS 3D, terminal, và bảng nhiệm vụ kèm gợi ý và điểm số.

Domain cung cấp phần chủ đề:

| Thành phần | Đặt ở đâu | Trong Phòng Hacker |
|---|---|---|
| Các chương trình có mặt dưới dạng file trên máy, nên có thể thiếu, không có quyền chạy, hoặc chạy bằng `sudo` | `programs` của `Session`, cùng với `FILE_COMMANDS` và `SYSTEM_COMMANDS` dùng chung | `nmap`, `curl`, `systemctl`, `ufw` |
| Nội dung của `help` và `man` | `shellBuiltins(manual)`, truyền vào `builtins` | `MANUAL` trong `range/commands/index.ts` |
| Lệnh của riêng một nhiệm vụ, được ưu tiên hơn mọi lệnh khác | `extra` của `Session` | `report`, ghi một phát hiện vào báo cáo sự cố |
| Cách các dịch vụ hoạt động | mã của chính domain | nginx, OpenSSH và Redis, mỗi dịch vụ tự đọc file cấu hình của mình |
| Các nhiệm vụ, kèm máy và mục tiêu | `job` của `PracticeRoom` | năm nhiệm vụ trên mạng Paperboat |
| Tên, lời chào, màn hình thứ hai và đèn trên tủ máy | `setup` của `PracticeRoom` (`RoomSetup`) | sơ đồ mạng và ba máy |

Hai quy tắc định hình thiết kế này:

- **Mục tiêu xét trạng thái của thế giới, không xét những gì đã gõ.** `done(session)` kiểm tra trạng thái, nên cách sửa nào có tác dụng cũng được chấp nhận. Trong giai đoạn có `holds`, dấu hoàn thành sẽ mất đi khi cách sửa không còn tác dụng. Mục tiêu kết thúc (`final`) chỉ tính những gì xảy ra sau khi phần còn lại của giai đoạn đã xong, nhờ đó chứng minh được cách sửa đứng vững.
- **Những gì đã nhập chính là trạng thái được lưu.** Mọi thao tác của người học đều đi vào phiên qua `send(event)`, và đồng hồ chỉ chạy khi có lệnh. Căn phòng giữ danh sách sự kiện trong `sessionStorage` và phát lại sau khi tải lại trang. Vì vậy lệnh, dịch vụ và nhiệm vụ không bao giờ được đọc giờ thật hay số ngẫu nhiên. Cũng nhờ vậy, một bài test có thể chơi trọn một nhiệm vụ mà không cần trình duyệt.

## Phòng lab vận hành

`domains/devops/src/ops` là thế giới phía sau hai toà nhà của Boong Vận hành. `openLab()` dựng nó lên và trả về một `OpsLab`: một bastion có shell, một Docker engine, và một cluster.

| Thư mục | Chứa gì |
|---|---|
| `cluster/` | API server cùng phần kiểm tra hợp lệ, các controller, scheduler, kubelet, mạng, registry, cảnh báo, và các chương trình chạy trong container |
| `production/` | Cluster vào một ngày bình thường: nền tảng, cửa hàng, và các manifest của nó, cũng có mặt trên bastion dưới dạng file |
| `kubectl/`, `docker/`, `helm/`, `tools/` | Các lệnh, với tuỳ chọn, bảng kết quả và thông báo lỗi như công cụ thật |
| `room/` | Phòng thực hành của lab này, các phép kiểm tra dùng chung cho các nhiệm vụ, và `solve()`, dùng trong test để gõ lời giải mẫu |

Cluster hoạt động như cluster thật: không có gì được dàn dựng sẵn. Một lệnh thay đổi một object trong API, rồi cứ mỗi giây mô phỏng, các controller, scheduler và kubelet mỗi bên tiến một bước về phía điều các object yêu cầu. Rolling update, drain hay autoscaler đều là kết quả của những bước đó. Khách hàng gửi request liên tục, theo đúng đường đi thật: load balancer, Ingress, Service, network policy, pod, database. Tỷ lệ phản hồi tốt là thước đo mà các sự cố và bảng theo dõi dùng chung.

Một `Incident` (`buildings/ops-room/incidents`) mô tả cái gì bị hỏng (`inject`), khi nào thì được coi là đã sửa (`fixed`), cùng một cách tìm ra và một cách sửa. Bài test cho toàn bộ sự cố kiểm tra rằng cái nào ban đầu cũng hỏng, không tự lành, và được sửa bằng chính lời giải của nó.

## Xưởng lắp ráp

Xưởng Lắp Ráp Hệ Thống (`domains/devops/src/buildings/assembly-hall`) làm việc với cả hệ thống, nên đơn vị của nó là một giây lưu lượng, không phải gói tin hay container. Một `Plan` là dữ liệu thuần: bên nào, bao nhiêu phòng máy hoặc zone, và mỗi thành phần cỡ nào, mấy cái. Mọi thứ khác đều được tính ra từ đó.

| Thư mục | Chứa gì |
|---|---|
| `model/` | Danh mục linh kiện kèm sức tải và giá ở cả hai bên, bản thiết kế, mô hình chi phí với các giả định được nêu tên, và năm thiết kế hoàn chỉnh cho mỗi bên |
| `engine/` | `flow` (một giây lưu lượng đi qua một thiết kế), `limitOf` (mức tải cao nhất nó gánh được), `World` (một thiết kế đang chạy, có đồng hồ), `review` (điều một đồng nghiệp dày dạn sẽ nói) |
| `config/` | File cấu hình của từng thành phần, sinh ra từ thiết kế |
| `jobs/` | Lab và thử thách: mục tiêu, ngân sách, và những bài thi mà thiết kế phải sống qua |
| `view/` | Bức hình, xưởng làm việc quanh nó, và phần so sánh hai bên |

`flow` là một hàm thuần. Bốn loại request (file, trang, tìm kiếm, đơn hàng) đi qua các thành phần đang có. Thành phần nào cũng từ chối phần vượt quá sức nó, còn thời gian trả lời đến từ một công thức hàng đợi. Vì vậy nút thắt nằm ở đâu là kết quả tính ra, không được viết sẵn ở bất cứ chỗ nào. `World` thêm mọi thứ cần thời gian: máy dự phòng tiếp quản, autoscaler cần hai phút, cache phải đầy lại, hàng đợi dài ra, bộ lưu điện cạn dần. Đồng hồ của nó chỉ chạy khi có ai gọi `advance`, nên một bài test sống qua một giờ chỉ trong vài mili giây. Một bài thi cho thiết kế đã xong chạy qua một ngày với đường tải và các sự kiện định sẵn, rồi chấm theo những gì khách hàng nhận ra.

## Các bàn thí nghiệm AI

Nhiều lab trên đảo AI huấn luyện một mô hình, chạy một phép tìm kiếm hoặc để một agent hành động trong lúc người học quan sát. Điểm chung của chúng là có một trạng thái, một bộ mục tiêu về trạng thái đó, và một thứ gì đó đang chạy. `domains/ai/src/bench` giữ phần giống nhau ở mọi nơi:

| File | Chứa gì |
|---|---|
| `task.ts` | Một `Task` với các mục tiêu và quy tắc tính tiến độ, gợi ý và điểm. Mục tiêu là câu hỏi về trạng thái (`done(state)`), không bao giờ về cú nhấp chuột |
| `useTask.ts` | Phía React: trạng thái đi cùng tiến độ, báo cáo cho ứng dụng, và một bản sao tuỳ chọn trong `sessionStorage` |
| `BenchRoom.tsx` | Khung chung: bàn thí nghiệm bên trái, tờ nhiệm vụ kèm gợi ý bên phải, toàn màn hình |
| `controls.tsx`, `charts.tsx` | Thanh trượt, lựa chọn và các con số; biểu đồ đường, thanh và tranh điểm ảnh, với màu đã kiểm tra cho người mù màu |
| `random.ts`, `useFrames.ts`, `useWidth.ts` | Số ngẫu nhiên có seed, một lần gọi cho mỗi khung hình trong lúc bàn thí nghiệm chạy, và bề rộng của một hình vẽ trên màn hình |

Một task hoặc là danh sách `steps` làm lần lượt từng bước, hoặc là một `state` trong đó mọi mục tiêu phải cùng đúng một lúc, như ở các thử thách và ở những lab có mục tiêu kéo ngược nhau. Trong một task kiểu `state`, mục tiêu nào đã đúng sẵn thì được đánh dấu ngay từ đầu. Mục tiêu có hướng dẫn có thể kèm `show`, một hàm trả về trạng thái đã hoàn thành. Nút "Làm bước này giúp tôi" dùng hàm đó, và test cũng dùng nó để chứng minh rằng mục tiêu nào cũng đạt được và không task nào xong sẵn từ đầu.

Các engine là TypeScript thuần, không có React: một mạng nơ-ron với lan truyền ngược, cây quyết định, một transformer nhỏ, tích chập, diffusion, Q-learning, v.v. Chúng được huấn luyện thật, với số ngẫu nhiên có seed, nên người học nào và test nào cũng thấy cùng một đường cong. Engine nào học tại chỗ thì chạy bên ngoài `act`, vì React có thể gọi hàm cập nhật hai lần; `act` sau đó chỉ bọc nó trong một object mới. Lượng việc trong mỗi khung hình có giới hạn, nên trang luôn mượt.

## Sự kiện

`event-system` định nghĩa một union sự kiện có kiểu cùng một event bus nhỏ. Sự kiện ở mức gói tin (`packet.sent`, `packet.received`, `packet.dropped`, `simulation.started`) chỉ ở trong trình duyệt. Sự kiện học tập (`lesson.completed`, `lab.configured`, `lab.completed`, `challenge.completed`, `scenario.failed`, `mission.started`, `mission.completed`) được lưu lại. `simulation.started` mang `source: 'simulation' | 'live-capture'`.

`packages/event-system/fixtures/events.json` được cả test TypeScript lẫn test Go giải mã, nên hai phía không thể lệch nhau.

## Tiến độ và đồng bộ

Tiến độ ưu tiên ngoại tuyến. Một store zustand lưu trong `localStorage` (`techverse:v1`) là bản làm việc. Mỗi sự kiện học tập được áp dụng vào các projection cục bộ (bài học, cấu hình lab, nhiệm vụ) và được thêm vào hàng đợi gửi (outbox). Từ 500 sự kiện chưa gửi trở lên, `trimOutbox` bỏ các lần thử thất bại cũ nhất và những cấu hình lab đã có bản mới hơn; sự kiện hoàn thành và nhiệm vụ không bao giờ bị bỏ.

Quy tắc gộp có tính giao hoán và luỹ đẳng, nên phát lại sự kiện hay dùng nhiều thiết bị đều an toàn: đã hoàn thành thì vẫn là hoàn thành, điểm cao nhất và số lần thử lớn nhất được giữ, thời điểm hoàn thành sớm nhất được giữ. Cấu hình lab theo nguyên tắc ghi sau cùng thắng.

Khi `VITE_API_URL` được đặt, client đồng bộ (`learning-engine/src/sync.ts`):

1. tạo một profile ẩn danh ở lần dùng đầu tiên và gửi các tuỳ chọn của người học;
2. đẩy outbox theo lô tối đa 100 sự kiện; nếu máy chủ từ chối một sự kiện, sự kiện đó bị bỏ và phần còn lại được gửi lại;
3. kéo snapshot từ máy chủ và gộp vào;
4. mở một WebSocket bằng một ticket dùng một lần mới; khi một phiên khác ghi nhận tiến độ, máy chủ đẩy một sự kiện và client kéo dữ liệu lại. Khi một phiên khác lưu tuỳ chọn, máy chủ đẩy các tuỳ chọn đó tới, và client áp dụng mà không gửi ngược lại.

Khi lỗi, thời gian chờ tăng dần từ 1 tới 30 giây, và client thử lại khi trình duyệt có mạng trở lại. Nếu máy chủ không còn biết profile (ví dụ cơ sở dữ liệu đã bị đặt lại), client giữ nguyên tiến độ cục bộ, tạo profile mới, rồi gửi các sự kiện còn trong outbox cùng các sự kiện dựng lại từ tiến độ cục bộ mà profile cũ đã xác nhận (`restoreEvents`, giữ nguyên mốc thời gian gốc). Những lần thử thất bại của các bài chưa từng hoàn thành không được dựng lại.

## API

`apps/api` là một file thực thi Go duy nhất (`api serve`, `api migrate up|down|status`), xây trên HTTP mux của thư viện chuẩn, `pgx`, migration `goose` nhúng sẵn, `coder/websocket` và `log/slog`.

| Package | Trách nhiệm |
|---|---|
| `platform/config`, `platform/httpx`, `platform/postgres` | Cấu hình từ biến môi trường, middleware (CORS, giới hạn kích thước body, lỗi dạng JSON), connection pool và migration |
| `profile` | Profile ẩn danh. Bearer token ngẫu nhiên chỉ được trả về một lần; máy chủ chỉ lưu giá trị băm SHA-256 của nó |
| `events` | Giải mã và kiểm tra các lô sự kiện học tập (1–100 sự kiện mỗi request) |
| `progress` | Áp dụng sự kiện vào projection trong một transaction, luỹ đẳng theo id sự kiện; snapshot, lịch sử và đặt lại |
| `realtime` | Ticket dùng một lần có hạn 30 giây, endpoint WebSocket có kiểm tra origin, phát tới mọi phiên của một profile |

Các endpoint (xem `apps/api/openapi.yaml`): `POST /api/v1/profiles`, `GET /api/v1/me`, `PUT /api/v1/me/preferences`, `GET|DELETE /api/v1/me/progress`, `POST /api/v1/me/events`, `GET /api/v1/me/history`, `POST /api/v1/realtime/tickets`, `GET /api/v1/realtime?ticket=…`, cùng `/healthz` và `/readyz`.

Các bảng: `profiles`, `user_preferences`, `unit_progress`, `lab_configurations`, `mission_progress`, `learning_events`. Nội dung nằm ở frontend; máy chủ chỉ lưu các id mờ đã được kiểm tra, ví dụ `networking.tcp-castle.three-way-handshake`.

## Bản đồ thế giới

Bản đồ là một cảnh SVG duy nhất (`world-map`). Mỗi hòn đảo được vẽ từ cảnh khai báo trong manifest: một khối đất lơ lửng cùng các chi tiết từ một bộ isometric nhỏ (khối hộp, trụ, cột ăng-ten, chảo, chồng container, cần cẩu, mái vòm, lưới, mây, cáp…), sắp xếp theo chiều sâu bằng thuật toán của hoạ sĩ (painter's algorithm). Các chi tiết có chung `site` tạo thành một toà nhà, được làm nổi bật và bước vào cùng nhau.

Camera là một tập motion value: kéo để di chuyển, cuộn chuột và chụm hai ngón để thu phóng quanh con trỏ, điều khiển bằng bàn phím, và bay tới có hiệu ứng khi chọn một hòn đảo. Tiêu điểm do URL quyết định (`/`, `/d/:domain`, `/d/:domain/b/:building`, `/d/:domain/b/:building/u/:unit`), nên nút quay lại và link trực tiếp đều hoạt động. Khi một hòn đảo được chọn, nhãn các toà nhà được xếp thành hai cột hai bên, nối bằng đường dẫn (`layoutCallouts`), nên không bao giờ chồng lên nhau.

Chuyển động nền (mây, nước, đảo nhấp nhô) chỉ dùng CSS và tạm dừng khi tab bị ẩn. Chế độ giảm chuyển động, từ hệ điều hành hoặc từ Cài đặt, tắt các vòng lặp và khiến camera di chuyển tức thì.
