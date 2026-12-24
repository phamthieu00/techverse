import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'API làm gì với một yêu cầu' },
    {
      type: 'p',
      text: 'Một REST API mô hình hoá dữ liệu thành các **tài nguyên** — một sản phẩm, một đơn hàng — mỗi tài nguyên có URL riêng. Phương thức HTTP cho biết cần làm gì với tài nguyên, còn handler phía sau luôn đi theo cùng một trình tự: khớp route, kiểm tra đầu vào, đọc hoặc thay đổi dữ liệu, serialise kết quả, chọn mã trạng thái. Có hai tính chất quyết định trình khách hay cache được phép làm gì với một phương thức: **an toàn** (chỉ đọc) và **idempotent** (gọi lặp lại vẫn cho cùng một trạng thái). Ở hầu hết sản phẩm, lượt đọc nhiều hơn hẳn lượt ghi, và phần chậm nhất của một lượt đọc gần như luôn là cơ sở dữ liệu.',
    },
    {
      type: 'table',
      head: ['Phương thức', 'An toàn', 'Idempotent', 'Dùng để'],
      rows: [
        ['`GET`', 'Có', 'Có', 'Đọc một tài nguyên; phản hồi có thể được cache'],
        ['`POST`', 'Không', 'Không', 'Tạo tài nguyên hoặc kích hoạt một hành động'],
        ['`PUT`', 'Không', 'Có', 'Thay thế tài nguyên bằng nội dung gửi lên'],
        ['`DELETE`', 'Không', 'Có', 'Xoá một tài nguyên'],
      ],
    },
    { type: 'heading', text: 'Cache-aside: ứng dụng tự quản lý cache' },
    {
      type: 'p',
      text: 'Một cache như Redis là kho key-value rất nhanh nằm trong bộ nhớ; nó không biết gì về cơ sở dữ liệu của bạn. Trong mẫu **cache-aside**, ứng dụng tự lo việc sổ sách: hỏi cache trước, và chỉ khi **miss** mới query cơ sở dữ liệu rồi ghi kết quả vào cache kèm thời hạn. Không có gì được cache cho đến khi có người hỏi tới, vì thế mẫu này còn được gọi là lazy loading.',
    },
    {
      type: 'sequence',
      title: 'Một lượt đọc khi cache nguội',
      actors: ['Trình khách', 'API', 'Redis', 'PostgreSQL'],
      messages: [
        { from: 0, to: 1, label: 'GET /products/42' },
        { from: 1, to: 2, label: 'GET product:42' },
        { from: 2, to: 1, label: '(nil)', note: 'miss' },
        { from: 1, to: 3, label: 'SELECT … WHERE id = 42' },
        { from: 3, to: 1, label: '1 dòng', note: 'đoạn chậm nhất' },
        { from: 1, to: 2, label: 'SETEX product:42 60 {…}' },
        { from: 1, to: 0, label: '200 OK' },
      ],
    },
    {
      type: 'code',
      title: 'Cache-aside trong một handler',
      code: `async function getProduct(id: number) {
  const key = 'product:' + id;

  const cached = await redis.get(key);            // 1. hỏi cache
  if (cached !== null) return JSON.parse(cached); //    hit: xong

  const product = await db.findProduct(id);       // 2. miss: hỏi cơ sở dữ liệu
  if (product === null) throw new NotFound();

  await redis.setex(key, 60, JSON.stringify(product)); // 3. nạp cache, kèm TTL
  return product;
}

async function updateProduct(id: number, changes: ProductChanges) {
  await db.updateProduct(id, changes);            // 1. ghi nguồn dữ liệu gốc
  await redis.del('product:' + id);               // 2. rồi huỷ cache
}`,
    },
    {
      type: 'terms',
      items: [
        {
          term: 'TTL (time to live)',
          definition: 'Thời gian một entry tồn tại trước khi Redis xoá nó. TTL giới hạn độ cũ của dữ liệu: với TTL 60 giây, bản sao trong cache chậm hơn cơ sở dữ liệu nhiều nhất khoảng 60 giây.',
        },
        {
          term: 'Huỷ cache (invalidation)',
          definition: 'Xoá hoặc thay một entry vì dữ liệu đằng sau nó đã đổi. Với cache-aside, đường ghi xoá key và lượt đọc kế tiếp dựng lại nó.',
        },
        {
          term: 'Tỉ lệ hit (hit ratio)',
          definition: 'Số lần hit chia cho tổng số lần tra. Một cache hiếm khi hit chỉ thêm một lượt đi về qua mạng cho mỗi yêu cầu mà gần như chẳng tiết kiệm được gì.',
        },
        {
          term: 'Cache stampede',
          definition: 'Nhiều yêu cầu cùng miss một key tại cùng một thời điểm — thường là khi một entry rất nóng hết hạn — và tất cả cùng lúc chạy một query đắt đỏ.',
        },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Ghi cơ sở dữ liệu trước, rồi mới xoá key',
      text: 'Cập nhật nguồn dữ liệu gốc, và chỉ sau khi commit mới xoá entry trong cache. Xoá an toàn hơn ghi đè: khi hai lượt ghi chạy đua, ghi đè có thể để lại giá trị cũ hơn trong cache, còn xoá chỉ gây thêm một lần miss. Dù vậy vẫn hãy giữ TTL — đó là tấm lưới an toàn cho mọi lần huỷ cache bị thất lạc.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Chế ngự stampede',
      text: 'Chỉ để một yêu cầu cho mỗi key dựng lại entry, các yêu cầu khác chờ hoặc nhận giá trị trước đó (khoá theo key, thường gọi là **single flight**). Cộng thêm jitter ngẫu nhiên vào TTL để những entry được ghi cùng lúc không hết hạn cùng lúc. Làm mới các key nóng nhất ngay trước khi chúng hết hạn.',
    },
  ],
  check: [
    {
      question: 'Một yêu cầu `GET /products/42` đến và Redis không có entry nào cho `product:42`. Handler theo mẫu cache-aside sẽ làm gì?',
      options: [
        'Trả về 404, vì sản phẩm không có trong cache',
        'Query cơ sở dữ liệu, lưu kết quả vào Redis kèm TTL rồi trả về',
        'Chờ đến khi một yêu cầu khác nạp cache',
        'Nhờ Redis tự tải dòng dữ liệu từ cơ sở dữ liệu',
      ],
      answer: 1,
      explanation: 'Miss không phải là lỗi. Ứng dụng đọc nguồn dữ liệu gốc, ghi bản sao vào cache kèm thời hạn rồi trả lời; bản thân Redis không bao giờ nói chuyện với cơ sở dữ liệu.',
    },
    {
      question: 'Giá của một sản phẩm vừa được cập nhật trong PostgreSQL. Đường ghi nên làm gì với entry trong cache để an toàn nhất?',
      options: [
        'Để nguyên; rồi TTL sẽ tự sửa',
        'Kéo dài TTL để người đọc không bị chậm',
        'Xoá key sau khi commit và để lượt đọc kế tiếp dựng lại',
        'Xoá key trước khi transaction bắt đầu',
      ],
      answer: 2,
      explanation: 'Xoá sau khi commit khép lại khoảng thời gian dữ liệu cũ mà không lo ghi đè sai thứ tự. Xoá trước khi commit tạo cơ hội cho một lượt đọc đồng thời nạp ngay dòng cũ trở lại, còn chỉ trông vào TTL thì giá cũ vẫn được phục vụ cho đến khi hết hạn.',
    },
    {
      question: 'Một key rất nóng hết hạn và 500 yêu cầu đồng thời cùng miss, mỗi yêu cầu đều chạy cùng một query chậm. Hiện tượng này là gì, và xử lý thế nào?',
      options: [
        'Cache stampede; chỉ để một yêu cầu cho mỗi key dựng lại entry và thêm jitter vào TTL',
        'Huỷ cache; bỏ TTL để key không bao giờ hết hạn',
        'Deadlock; khởi động lại Redis',
        'Tỉ lệ hit thấp; gỡ bỏ cache',
      ],
      answer: 0,
      explanation: 'Khi một entry nóng biến mất, mọi yêu cầu đang chờ cùng lúc đổ xuống cơ sở dữ liệu. Khoá theo key để một yêu cầu làm việc đó, và TTL có jitter ngăn nhiều entry hết hạn trong cùng một khoảnh khắc.',
    },
  ],
};
