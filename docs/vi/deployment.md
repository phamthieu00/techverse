# Triển khai web lên Cloudflare Pages

Chỉ đưa web lên, không có API hay database: tiến độ học được lưu trong trình duyệt của người học.

## Từ máy của bạn

```sh
pnpm install
pnpm dlx wrangler@4 login    # một lần; mở trình duyệt
pnpm deploy:pages            # build chế độ static rồi tải apps/web/dist lên
```

Lần đầu, lệnh deploy sẽ hỏi tạo project Pages (`techverse`, khai báo trong `wrangler.toml`).

## Từ kho Git

Trong dashboard Cloudflare, nối kho mã với một project Pages:

| Thiết lập | Giá trị |
|---|---|
| Lệnh build | `pnpm build:static` |
| Thư mục kết quả | `apps/web/dist` |
| Biến môi trường | `NODE_VERSION=24` |

## Lưu ý

- Dùng `build:static`, không dùng `build`: lệnh này tắt đồng bộ kể cả khi `apps/web/.env.local` đặt `VITE_API_URL`.
- Không có `404.html` ở thư mục gốc nên Pages trả `index.html` cho đường dẫn lạ, nhờ đó link sâu vẫn mở được. Đừng thêm file này ở gốc.
- Riêng trong `/assets` thì có (`apps/web/public/assets/404.html`), và phải giữ lại. Tab mở từ trước lần phát hành sẽ xin những file không còn nữa. Không có trang này, nó nhận về `index.html` với mã 200 và giữ làm script suốt một năm.
- Khi thiếu một file như vậy, ứng dụng tự tải lại trang, nhiều nhất mỗi phút một lần (`apps/web/src/stale.ts`). Nếu vẫn không được, nó hiện thông báo kèm nút bấm.
- Trong khoảng một phút sau khi deploy, Pages vẫn có thể trả về file của bản trước. Nếu trúng file mà ứng dụng cần để khởi động, đoạn script trong `apps/web/index.html` sẽ lấy lại bản đúng rồi tải lại trang. Hãy chờ hết phút đó rồi mới kiểm tra bản deploy.
- Header cache nằm trong `apps/web/public/_headers`.
