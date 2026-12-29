# Phát triển

## Yêu cầu

- Node.js 24 trở lên và pnpm 12 (`corepack enable` sẽ dùng đúng phiên bản ghi trong `package.json`).
- Go 1.25 cho API. Makefile đặt `GOTOOLCHAIN=local`, nên không tải toolchain nào về.
- Docker có Compose cho PostgreSQL. Chỉ cần khi chạy API và các test tích hợp của nó.

## Chạy ứng dụng

```sh
pnpm install
pnpm dev            # http://localhost:5173
```

Ứng dụng web chỉ cần vậy. Khi không có API, tiến độ được lưu trong `localStorage` của trình duyệt.

## Chạy cùng API

```sh
cp .env.example .env                       # tuỳ chọn; giá trị mặc định dùng được
make db-up                                 # Postgres 19 ở localhost:54329
make api                                   # chạy migration, phục vụ ở :8088
echo 'VITE_API_URL=' > apps/web/.env.local # rỗng = cùng origin, qua proxy của dev server
pnpm dev
```

Dev server của Vite chuyển tiếp `/api` và WebSocket của nó tới `http://localhost:8088` (`VITE_API_PROXY` đổi đích). Huy hiệu trên thanh trên cùng cho biết trạng thái đồng bộ: chỉ trên thiết bị này, đang kết nối, đang đồng bộ, đã đồng bộ hoặc ngoại tuyến. Để chạy cả API trong container: `docker compose --profile full up -d`.

API được cấu hình qua biến môi trường: `API_ADDR`, `DATABASE_URL`, `ALLOWED_ORIGINS` (phân tách bằng dấu phẩy; áp dụng cho cả CORS lẫn kiểm tra origin của WebSocket) và `LOG_LEVEL`. Xem `.env.example`.

## Lệnh

| Lệnh | Tác dụng |
|---|---|
| `pnpm dev` | Ứng dụng web với hot reload |
| `pnpm build` | Build production của ứng dụng web vào `apps/web/dist` |
| `pnpm lint` | ESLint, gồm cả quy tắc ranh giới giữa các package |
| `pnpm typecheck` | `tsc --noEmit` trên toàn workspace |
| `pnpm test` | Vitest: project `unit` (`*.test.ts`, Node) và project `dom` (`*.test.tsx`, jsdom) |
| `pnpm check` | Lint, kiểm tra kiểu, test và build |
| `pnpm new:domain <id>` | Tạo khung cho một package domain |
| `make test` | Test web cùng `go test -race ./...` |
| `make test-integration` | Các test Go cần Postgres (chạy `make db-up` trước) |
| `make lint` / `make build` / `make check` | Như trên, cho cả web và Go |
| `go run ./apps/api/cmd/api migrate up\|down\|status` | Migration cơ sở dữ liệu |

## Kiểm thử

- **Bộ mô phỏng** (`domains/networking/src/sim/*.test.ts`): hành vi giao thức, các con số và các kiểu lỗi.
- **Mạng chạy trực tiếp** (`domains/networking/src/live/*.test.ts`, `domains/networking/src/buildings/{rack-room,network-studio}/**/*.test.ts*`): các quy tắc của văn phòng và của xưởng, mọi nhiệm vụ được giải bằng chính các bước của nó và bằng những cách sửa khác, cùng các màn hình.
- **Console thiết bị** (`domains/networking/src/buildings/console-hall/**/*.test.ts*`): mỗi hệ điều hành nhận, in ra và mặc định những gì, hai hệ điều hành không giống nhau ở đâu, mọi nhiệm vụ được giải bằng cách gõ lệnh, cùng các màn hình.
- **Lab trên terminal** (`domains/hacking/src/**/*.test.ts`, `domains/devops/src/ops/**/*.test.ts`, `domains/devops/src/buildings/ops-*/**/*.test.ts`): các lệnh, cluster, cùng mọi nhiệm vụ và sự cố, được giải bằng cách gõ lệnh.
- **Mô hình hệ thống** (`domains/devops/src/buildings/assembly-hall/**/*.test.ts`): tải, giới hạn, chi phí và hỏng hóc của cả thiết kế, cấu hình được sinh ra, cùng mọi lab và thử thách với nhiều lời giải.
- **Kiểm tra nội dung** (`domains/*/src/content.test.ts`): mỗi domain tải mọi toà nhà mở và kiểm tra chúng theo hợp đồng (xem [viết nội dung](domain-authoring.md)).
- **Nền tảng** (`packages/*/src/*.test.ts`): trace builder, reducer của trình phát, vòng đời và cấu hình lab, event bus và kiểm tra sự kiện, quy tắc gộp tiến độ, toán camera, bố cục nhãn toà nhà, client đồng bộ.
- **Ứng dụng** (`apps/web/src/*.test.ts`): tính hợp lệ của registry, nhiệm vụ chủ lực, route, tìm kiếm, và sự khớp nhau của tài liệu.
- **API** (`apps/api/**/*_test.go`): handler, giải mã, nhận sự kiện luỹ đẳng và phát realtime. Các test gắn tag `integration` chạy với Postgres thật, mỗi test một cơ sở dữ liệu dùng xong bỏ.

Test TypeScript và test Go cùng giải mã `packages/event-system/fixtures/events.json`. Nếu bạn đổi cấu trúc phong bì sự kiện, hãy cập nhật fixture và cả hai phía.

## Quy ước

- Bộ mô phỏng và các hàm `build()`/`simulate()` là thuần và tất định: không `Date`, không `Math.random`.
- Mọi chuỗi người học nhìn thấy đều là `LocalizedText`. Định danh trong code, lệnh và địa chỉ giữ nguyên ở cả hai ngôn ngữ.
- API lưu id bài học; đừng đổi tên chúng.
- Package nền tảng không bao giờ import một domain; các domain không import lẫn nhau hay import giao diện nền tảng.

## Tài liệu

`docs/en` và `docs/vi` là hai bản song song: cùng các file, cùng các tiêu đề, cùng số khối mã và số bảng. `apps/web/src/docs.test.ts` sẽ thất bại nếu chúng lệch nhau. Khi sửa một tài liệu, hãy sửa bản tương ứng trong cùng commit.
