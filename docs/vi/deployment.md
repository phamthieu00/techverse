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
- Không có `404.html` nên Pages trả `index.html` cho đường dẫn lạ, nhờ đó link sâu vẫn mở được.
- Header cache nằm trong `apps/web/public/_headers`.
