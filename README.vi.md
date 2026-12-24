# TECHVERSE

**Khám phá. Thấu hiểu. Xây dựng.** Một vũ trụ học kỹ thuật có tương tác.

[English](README.md)

Mỗi lĩnh vực kỹ thuật là một hòn đảo trên cùng một bản đồ thế giới được vẽ minh hoạ. Hãy bay tới một hòn đảo, bước vào một toà nhà và học bằng cách xem các hệ thống vận hành, rồi cố tình làm hỏng chúng. Mỗi toà nhà dạy qua lý thuyết, một bài trực quan từng bước, một phòng lab thực hành và một thử thách xử lý sự cố.

- **Đảo Mạng máy tính** có mười một toà nhà. Lộ trình bắt đầu ở **Phòng Tủ Rack**, tủ mạng của một công ty nhỏ: kéo dây cắm vào, rút dây ra, và xem ai nhận được địa chỉ IP, ai rớt mạng. Mười toà còn lại bao quát các tầng OSI, TCP, UDP, DNS, HTTP, định tuyến và NAT, TLS, tường lửa, cân bằng tải và mạng trong Linux, xây trên một bộ mô phỏng gói tin tất định. Mọi gói tin bạn thấy di chuyển đều được tính toán thật.
- **DevOps, Linux, Cloud, Bảo mật, Backend, Dữ liệu và AI** mỗi đảo có bảy toà nhà với bài lý thuyết, trực quan, lab và thử thách. Mỗi đảo có cảnh riêng và các mô hình mô phỏng nhỏ của riêng mình.
- **Boong Vận hành** trên đảo DevOps đặt bạn trước terminal của một cluster production mô phỏng: bảy máy, một cửa hàng trực tuyến và khách hàng của nó. Luyện `docker`, `kubectl` và `helm` qua chín bài lab và một thử thách, rồi vào ca trực với 32 sự cố, từ một bản phát hành bị treo tới một control plane ngừng ra quyết định.
- **Đảo Hacking** dạy mỗi đòn tấn công cùng với biện pháp chặn nó: trinh sát, phishing, lỗ hổng web, mật khẩu, leo thang đặc quyền và phát hiện xâm nhập. Trong **Phòng Hacker**, một căn phòng 3D có terminal gõ lệnh được, bạn đột nhập một công ty mô phỏng nhỏ, rồi đổi phe và vá chính những gì mình vừa lợi dụng. Không gì bạn gõ rời khỏi trình duyệt.
- **Nhiệm vụ** đi xuyên qua các hòn đảo. Nhiệm vụ chủ lực, *Triển khai một backend API sẵn sàng cho production*, đưa bạn qua sáu đảo.
- **Tiếng Anh và tiếng Việt** ở khắp nơi, kể cả tài liệu này.
- **Ưu tiên ngoại tuyến**: ứng dụng chạy được mà không cần máy chủ. Khi có API Go và PostgreSQL, tiến độ được đồng bộ giữa các thiết bị theo thời gian thực.

## Bắt đầu nhanh

```sh
pnpm install
pnpm dev            # http://localhost:5173
```

Cùng với API (cần Docker và Go 1.25):

```sh
make db-up && make api                      # Postgres ở :54329, API ở :8088
echo 'VITE_API_URL=' > apps/web/.env.local
pnpm dev
```

## Kiểm tra

```sh
pnpm check          # lint, kiểm tra kiểu, test, build production
make check          # như trên, thêm go vet, go test -race và go build
```

## Tài liệu

| | |
|---|---|
| [Tổng quan](docs/vi/README.md) | TECHVERSE là gì và được tổ chức ra sao |
| [Kiến trúc](docs/vi/architecture.md) | Các package, hợp đồng domain, trace, đồng bộ, API |
| [Bộ mô phỏng mạng](docs/vi/networking-simulator.md) | Phần nào được mô phỏng và phần nào được giản lược |
| [Viết nội dung cho một domain](docs/vi/domain-authoring.md) | Thêm đảo, toà nhà, lab và thử thách |
| [Các quyết định thiết kế](docs/vi/decisions.md) | Các bản ghi quyết định kiến trúc |
| [Phát triển](docs/vi/development.md) | Cài đặt, lệnh và kiểm thử |
| [Giới hạn](docs/vi/limitations.md) | Những gì bản phát hành này chưa làm |

## Công nghệ

Frontend dùng React 19, TypeScript, Vite, Tailwind CSS, Motion, React Flow và Zustand; backend dùng Go, PostgreSQL và WebSocket, dưới dạng một modular monolith duy nhất.
