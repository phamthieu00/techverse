import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Chuyển dữ liệu mới là phần dễ' },
    {
      type: 'p',
      text: 'Pipeline sao chép dữ liệu từ những hệ thống sinh ra nó đến các bảng nơi mọi người phân tích. Ba động từ mô tả công việc này: **extract** dữ liệu khỏi nguồn, **transform** nó về một hình dạng sạch và nhất quán, rồi **load** vào nơi nó sẽ được truy vấn. Việc sao chép các dòng hiếm khi là chỗ hỏng. Thứ khiến một pipeline đáng tin là những gì xảy ra vào ngày xấu trời: một task sập giữa chừng, một lượt chạy bị retry, một nguồn đổi hình dạng mà không báo cho ai.',
    },
    {
      type: 'table',
      head: ['', 'ETL', 'ELT'],
      rows: [
        ['Transform chạy ở đâu', 'Trong pipeline, trước khi load', 'Bên trong kho dữ liệu, sau khi load'],
        ['Thứ gì đến trước', 'Chỉ dữ liệu đã làm sạch và mô hình hoá', 'Một bản sao raw của nguồn'],
        ['Hợp nhất khi', 'Dữ liệu phải được rút gọn hoặc che bớt trước khi được phép lưu', 'Kho dữ liệu mở rộng rẻ và SQL đủ sức mô hình hoá'],
        ['Sửa một transform sai', 'Extract lại từ nguồn', 'Chạy lại SQL trên bản sao raw'],
      ],
    },
    {
      type: 'stack',
      title: 'Các vùng mà một batch đi qua',
      layers: [
        { label: 'Serving', detail: 'Dashboard và báo cáo chỉ đọc từ đây', tone: 'accent' },
        { label: 'Curated', detail: 'Bảng fact và dimension, đã kiểm tra và có tài liệu', tone: 'good' },
        { label: 'Staging', detail: 'Đã khử trùng lặp và ép kiểu, đang chờ kiểm tra chất lượng', tone: 'primary' },
        { label: 'Raw', detail: 'Đúng nguyên trạng nguồn gửi sang; không bao giờ bị sửa', tone: 'muted' },
      ],
    },
    {
      type: 'terms',
      items: [
        {
          term: 'Cửa sổ batch',
          definition: 'Lát thời gian mà một lượt chạy chịu trách nhiệm, chẳng hạn một ngày. Lượt chạy được định danh bằng cửa sổ của nó chứ không phải thời điểm nó bắt đầu, nên khi retry nó vẫn xử lý đúng lát ấy.',
        },
        {
          term: 'Nạp tăng dần (incremental load)',
          definition: 'Chỉ đọc những dòng đã thay đổi trong cửa sổ, thường bằng cách lọc theo một cột như `updated_at`, thay vì lần nào cũng sao chép cả bảng.',
        },
        {
          term: 'Idempotent (luỹ đẳng)',
          definition: 'Chạy cùng một bước hai lần cho kết quả y như chạy một lần. Nhờ tính chất này mà retry và backfill mới an toàn.',
        },
        {
          term: 'Schema drift',
          definition: 'Nguồn đổi hình dạng — một cột bị đổi tên, thêm mới hay đổi kiểu — trong khi pipeline vẫn mong đợi hình dạng cũ.',
        },
        {
          term: 'Cách ly (quarantine)',
          definition: 'Nơi giữ một batch bị từ chối cùng lý do nó bị từ chối, để có thể xem xét mà không bao giờ công bố nó.',
        },
      ],
    },
    {
      type: 'code',
      title: 'Một bước load hằng ngày idempotent',
      code: `-- Chạy hai lần cho cùng một ngày vẫn để lại đúng những dòng như chạy một lần.
BEGIN;

DELETE FROM analytics.fact_orders
WHERE order_date = DATE '2026-03-14';

INSERT INTO analytics.fact_orders
SELECT * FROM staging.orders_clean
WHERE order_date = DATE '2026-03-14';

COMMIT;

-- Chỉ INSERT mà thiếu DELETE thì mỗi lần retry sẽ nhân đôi dữ liệu của ngày.`,
    },
    {
      type: 'list',
      items: [
        '**Schema**: các cột và kiểu dữ liệu nhận được đúng như hợp đồng đã cam kết.',
        '**Khối lượng**: số dòng gần với mức của một ngày bình thường; một batch rỗng hoặc lớn gấp mười lần đều đáng ngờ.',
        '**Khoá**: khoá chính là duy nhất và không bao giờ NULL.',
        '**Giá trị**: các cột bắt buộc đều có dữ liệu và con số nằm trong khoảng hợp lý.',
        '**Độ mới**: dòng mới nhất phải mới đúng như kỳ vọng.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Fail closed',
      text: 'Khi một bước kiểm tra thất bại, hãy dừng trước bước load, cách ly batch và báo cho con người. Một dashboard chậm một ngày thì ai cũng thấy nó cũ và dễ sửa bằng cách chạy lại. Một dashboard được nạp số liệu sai thì trông hoàn toàn khoẻ mạnh, và người ta ra quyết định dựa trên nó.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Kiểm tra rồi mới công bố',
      text: 'Hãy ghi batch đã transform vào một bảng staging trước, kiểm tra nó ở đó, rồi mới công bố sang bảng mà analyst truy vấn. Một bước transform có thể kết thúc không một lỗi nào mà vẫn cho ra dữ liệu vô nghĩa; chính các bước kiểm tra biến "job đã chạy xong" thành "dữ liệu đúng".',
    },
  ],
  check: [
    {
      question: 'Khác biệt cốt lõi giữa ETL và ELT là gì?',
      options: [
        'ETL chạy theo batch, còn ELT chỉ chạy theo stream',
        'ELT bỏ hẳn bước transform',
        'Transform diễn ra ở đâu: trước khi load dữ liệu, hay bên trong kho dữ liệu sau khi đã load một bản sao raw',
        'ETL dành cho tập dữ liệu nhỏ, ELT dành cho tập dữ liệu lớn',
      ],
      answer: 2,
      explanation: 'Cả hai đều extract, transform và load. ETL định hình dữ liệu ngay trong pipeline và chỉ load kết quả; ELT đưa một bản sao raw vào trước rồi transform bằng chính engine của kho dữ liệu, nhờ đó dữ liệu raw luôn sẵn để xử lý lại.',
    },
    {
      question: 'Một bước load hằng ngày sập giữa chừng và bộ lập lịch retry nó. Tính chất nào giữ cho ngày đó không bị đếm hai lần?',
      options: [
        'Idempotent: bước load thay thế hoặc merge các dòng của ngày chứ không nối thêm vào',
        'Đặt timeout dài hơn cho task load',
        'Chạy bước load vào khung giờ đêm vắng hơn',
        'Nén các file raw',
      ],
      answer: 0,
      explanation: 'Một bước idempotent có thể chạy bao nhiêu lần cũng cho cùng một kết quả. Xoá rồi chèn lại partition, hoặc merge theo khoá, khiến retry trở nên vô hại; còn nối thêm đơn thuần sẽ cộng các dòng ấy thêm lần nữa.',
    },
    {
      question: 'Trước bước load, một bước kiểm tra phát hiện `amount` bị NULL ở mọi dòng của batch hôm nay. Pipeline nên làm gì?',
      options: [
        'Vẫn load batch để dashboard luôn cập nhật',
        'Thay NULL bằng 0 rồi load',
        'Xoá file raw và chờ lượt chạy ngày mai',
        'Dừng trước bước load, cách ly batch, báo cho người phụ trách và giữ nguyên dữ liệu của hôm qua',
      ],
      answer: 3,
      explanation: 'Fail closed giữ số liệu sai ở ngoài những bảng mà mọi người tin dùng. Dashboard chậm một ngày, điều đó dễ thấy và sửa được; file raw cùng batch bị cách ly vẫn còn đó, nên có thể chạy lại ngay khi nguyên nhân được khắc phục.',
    },
  ],
};
