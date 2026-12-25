import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Thời gian là một câu hỏi khác với số byte' },
    {
      type: 'p',
      text: 'Bài học đầu tiên trong toà nhà này nói về hoá đơn: một query đọc bao nhiêu byte. Hai query có thể đọc cùng số byte mà một cái mất năm giây, cái kia mất hai mươi phút. Khác biệt nằm ở những gì xảy ra **sau khi** đọc: các dòng di chuyển giữa các máy ra sao, công việc được chia đều tới đâu, và query thật sự nhận được bao nhiêu slot. Bài này nói về cách tìm ra nguyên nhân nào trong số đó, vì các cách chữa chẳng liên quan gì tới nhau. Mua thêm slot cho một query đang chờ đúng một task là ném tiền qua cửa sổ.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Slot', definition: 'Một đơn vị tính toán: một ít CPU, một ít bộ nhớ, một ít mạng. Mỗi lúc nó làm một task.' },
        { term: 'Stage', definition: 'Một phần của query plan có thể chạy song song, chẳng hạn "đọc và lọc orders" hoặc "join". Stage sau chờ kết quả của stage trước.' },
        { term: 'Task (đơn vị công việc)', definition: 'Một lát dữ liệu của stage. BigQuery quyết định có bao nhiêu lát; stage có 2.000 task dùng được tối đa 2.000 slot.' },
        { term: 'Shuffle', definition: 'Bộ nhớ phân tán tốc độ cao nằm giữa các stage. Các dòng được ghi vào đó, gom theo mã băm của một khoá, để stage sau thấy các khoá bằng nhau nằm cạnh nhau.' },
        { term: 'Slot time', definition: 'Tổng thời gian của mọi slot, `total_slot_ms`. Nó đo khối lượng công việc. **Thời gian trôi qua** (elapsed) đo việc bạn phải chờ kết quả bao lâu. Slot time chia cho elapsed là số slot dùng trung bình.' },
      ],
    },
    { type: 'heading', text: 'Slot từ đâu mà có' },
    {
      type: 'table',
      head: ['', 'On-demand', 'Standard', 'Enterprise', 'Enterprise Plus'],
      rows: [
        ['Bạn trả tiền cho', 'số byte xử lý', 'giờ-slot', 'giờ-slot', 'giờ-slot'],
        ['Số slot tối đa', 'khoảng 2.000 mỗi project, 20.000 mỗi tổ chức', '1.600 mỗi reservation', 'theo quota của bạn', 'theo quota của bạn'],
        ['Baseline và cam kết (commitment)', 'không', 'không, chỉ autoscale', 'có; 1 hoặc 3 năm, có giảm giá', 'có; 1 hoặc 3 năm, có giảm giá'],
        ['Slot rảnh của reservation khác', 'không', 'không', 'có, nếu cùng edition và region', 'có, nếu cùng edition và region'],
        ['BI Engine', 'có', 'không', 'có', 'có'],
      ],
    },
    {
      type: 'p',
      text: 'Với một edition, bạn tạo các **reservation** rồi gán project vào đó; project này dùng on-demand trong khi project kia dùng edition cũng được. Một reservation có **baseline**, luôn có sẵn và luôn phải trả tiền, cùng một mức **tối đa**. Ở khoảng giữa, bộ autoscale thêm slot theo từng bậc 50, lấy slot rảnh của reservation khác trước nếu được phép, và mặc định giữ những gì đã thêm ít nhất 60 giây. Bạn trả tiền cho số slot được thêm vào, không phải số slot mà query đã dùng. Vì một query song song hoàn hảo tốn cùng số giờ-slot dù chạy trên 400 hay 1.600 slot, mức tối đa lớn hơn thường tốn bằng nhau mà xong sớm hơn. Có hai thứ phá vỡ quy luật đó: một query không bao giờ xong, và một query không dùng được số slot ấy.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Công bằng, nhưng là giữa các project',
      text: 'Bên trong một reservation, bộ lập lịch trước hết chia đều slot giữa các **project** có query đang chạy, rồi mới chia giữa các job của từng project. Một query nặng trong project A nhận được bằng cả hai mươi dashboard trong project B cộng lại. Vì vậy, hãy đặt những loại việc không được làm phiền nhau vào các project khác nhau, và những việc không bao giờ được phép chờ vào một reservation riêng.',
    },
    { type: 'heading', text: 'Hai kiểu join' },
    {
      type: 'table',
      head: ['', 'Broadcast join', 'Hash join (shuffle join)'],
      rows: [
        ['Trong chi tiết bước', '`JOIN EACH WITH ALL`', '`JOIN EACH WITH EACH`'],
        ['Cái gì di chuyển', 'Bảng nhỏ, được chép tới mọi slot', 'Cả hai bảng, mỗi dòng gửi tới lát của khoá nó mang'],
        ['Dùng khi', 'Một bên vừa trong bộ nhớ của một slot', 'Cả hai bên đều lớn'],
        ['Hỏng khi', 'Bên "nhỏ" lớn lên', 'Một khoá có quá nhiều dòng'],
      ],
    },
    {
      type: 'p',
      text: 'Bạn không phải người chọn; BigQuery chọn, và nó có thể đổi ý ngay khi query đang chạy. Nhưng bạn tác động được tới kích thước. Hãy lọc cả hai bên **trước khi** join, chỉ chọn những cột cần dùng (cột nào cũng phải đi qua shuffle), và gom nhóm trước khi join nếu đằng nào kết quả cũng là số tổng hợp. Một dimension co lại dưới ngưỡng sau khi lọc sẽ biến một hash join đắt đỏ thành broadcast rẻ tiền. Và hãy kiểm tra khoá có duy nhất ở ít nhất một bên không. Nếu nó lặp lại ở cả hai bên, phép join nhân số dòng lên, chính là hiện tượng fan-out ở Học viện SQL, và ở đây nó nhân luôn cả thời gian.',
    },
    { type: 'heading', text: 'Lệch dữ liệu: một lát ôm hết công việc' },
    {
      type: 'p',
      text: 'Hàm băm trải đều các **khoá**, không phải các dòng. Nếu một khách hàng, một quốc gia hay một giá trị giữ chỗ chiếm nửa số dòng thì một lát sẽ chiếm nửa số dòng. Một slot xử lý trọn một lát từ đầu tới cuối. BigQuery nhận ra những lát quá lớn và chia nhỏ chúng trong lúc query chạy, nhưng nó không chia được các dòng của cùng một khoá, vì tất cả phải gặp cùng một dòng đối tác. Khi đó stage chỉ xong lúc task ấy xong, và thêm slot cũng chẳng thay đổi gì. Khoá nóng thường gặp không phải khách hàng thật: chúng là `NULL`, chuỗi rỗng, `0`, `-1` hoặc `\'unknown\'`.',
    },
    {
      type: 'code',
      title: 'Tìm khoá nóng, rồi giữ nó tránh xa phép join',
      code: `SELECT APPROX_TOP_COUNT(customer_id, 10) FROM shop.page_events;

-- 1. không ai cần những dòng đó (NULL không bao giờ khớp trong inner join)
... WHERE e.customer_id IS NOT NULL

-- 2. gom nhóm trước: mỗi slot thu nhỏ khoá nóng trước khi shuffle
WITH per_customer AS (
  SELECT customer_id, COUNT(*) AS events FROM shop.page_events GROUP BY customer_id
)
SELECT c.segment, SUM(p.events) AS events
FROM per_customer AS p JOIN shop.customers AS c USING (customer_id)
GROUP BY c.segment;

-- 3. xử lý riêng khoá đó
SELECT c.segment, COUNT(*) AS events
FROM shop.page_events AS e JOIN shop.customers AS c USING (customer_id)
WHERE e.customer_id != 0 GROUP BY c.segment
UNION ALL
SELECT 'guest', COUNT(*) FROM shop.page_events WHERE customer_id = 0;`,
    },
    {
      type: 'p',
      text: 'Lệch dữ liệu cũng xuất hiện trong `GROUP BY` có `COUNT(DISTINCT)` chính xác, và trong window function, nơi một partition phải được sắp xếp ở một chỗ. `ORDER BY` trên toàn bộ kết quả mà không có `LIMIT` là trường hợp cực đoan: một slot sắp xếp tất cả. Đây là những query kết thúc bằng `Resources exceeded during query execution` thay vì chỉ chậm.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Tràn ra đĩa (spill)',
      text: 'Bộ nhớ shuffle tăng theo số slot của reservation. Khi query ghi nhiều hơn mức chứa được, phần còn lại xuống đĩa, và mọi thứ đọc nó đều chậm lại. `shuffle_output_bytes_spilled` cho biết là bao nhiêu. Trước khi mua thêm năng lực, hãy xem cái gì đang được shuffle: thường là những cột không ai cần, hoặc những dòng đáng lẽ đã bị lọc bỏ từ hai stage trước.',
    },
    { type: 'heading', text: 'Đọc bằng chứng' },
    {
      type: 'code',
      title: 'Các stage chậm nhất của một job, và job có phải chờ không',
      code: `SELECT s.name, s.parallel_inputs AS tasks,
       s.wait_ms_avg, s.compute_ms_avg, s.compute_ms_max,
       s.shuffle_output_bytes_spilled AS spilled
FROM \`region-us\`.INFORMATION_SCHEMA.JOBS, UNNEST(job_stages) AS s
WHERE job_id = 'bquxjob_5d1c'
ORDER BY s.end_ms - s.start_ms DESC LIMIT 5;

SELECT t.elapsed_ms, t.active_units, t.estimated_runnable_units
FROM \`region-us\`.INFORMATION_SCHEMA.JOBS, UNNEST(timeline) AS t
WHERE job_id = 'bquxjob_5d1c' ORDER BY t.elapsed_ms;`,
    },
    {
      type: 'table',
      head: ['Bạn thấy gì', 'Nghĩa là gì', 'Nên làm gì'],
      rows: [
        ['Ở một stage, `compute_ms_max` cao hơn hẳn `compute_ms_avg`, ít đơn vị đang chạy', 'Lệch dữ liệu', 'Lọc, gom nhóm trước, hoặc tách riêng khoá nóng'],
        ['`estimated_runnable_units` cao trong phần lớn thời gian, chờ lâu; slot time vẫn như tuần trước', 'Tranh chấp slot: việc đã sẵn sàng, slot thì chưa', 'Thêm slot, reservation khác, hoặc giờ khác trong ngày'],
        ['Khoảng cách dài giữa `creation_time` và `start_time`', 'Job bị xếp hàng trước khi bắt đầu', 'Bớt query đồng thời, thêm năng lực'],
        ['Một phép join ghi ra nhiều dòng gấp nhiều lần số dòng đọc vào', 'Khoá không duy nhất', 'Sửa điều kiện join'],
        ['Slot time tăng cùng với số byte', 'Đơn giản là có nhiều dữ liệu hơn', 'Partition, cluster, hoặc dựng tăng dần'],
      ],
    },
    {
      type: 'p',
      text: 'Tab **Execution graph** trong console cho xem đúng những điều này bằng hình, tô màu các stage theo slot time, và bổ sung *performance insight* như slot contention, insufficient shuffle quota, high-cardinality join và partition skew. Luôn so với một lượt chạy trước đó của cùng query. `query_info.query_hashes.normalized_literals` giống nhau với những query chỉ khác ở các giá trị viết trực tiếp, nên chỉ cần lọc theo nó là có lịch sử. View này giữ dữ liệu 180 ngày.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Stage nhanh nhất là stage không phải chạy',
      text: 'Với những dashboard cả ngày hỏi đi hỏi lại vài câu, hãy thôi tối ưu phép join. **Materialized view** giữ sẵn số tổng hợp luôn cập nhật để BigQuery trả lời từ đó; **BI Engine** giữ các cột hay dùng trong bộ nhớ; **bảng dựng theo lịch** là cách đơn giản nhất trong ba cách. Tất cả đều dời công việc từ lúc có người đang chờ sang lúc không ai chờ.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Các giới hạn, và phần mô phỏng đã đơn giản hoá những gì',
      text: 'Một query chạy được tối đa sáu giờ. BigQuery tự quyết định bao nhiêu query chạy cùng lúc và cho số còn lại xếp hàng, tối đa 1.000 query interactive và 20.000 query batch cho mỗi project và region. Trong phần mô phỏng, một stage chỉ bắt đầu khi đầu vào đã đủ, dòng nào cũng tốn như nhau, tốc độ là những con số tròn, và bộ autoscale tính theo phút thay vì theo giây. Giá là giá niêm yết tại Mỹ ở thời điểm viết bài.',
    },
  ],
  check: [
    {
      question: 'Một query dùng trung bình 3 slot trong reservation 400 slot, và một stage có thời gian tính toán trung bình 6 giây, tối đa 1.200 giây. Nguyên nhân khả dĩ nhất là gì?',
      options: ['Tranh chấp slot với các project khác', 'Một khoá join chiếm phần lớn số dòng', 'Bảng không được partition', 'Cache kết quả không được dùng'],
      answer: 1,
      explanation: 'Gần như mọi slot đều rảnh trong khi một task làm việc suốt hai mươi phút. Nếu là tranh chấp thì phải ngược lại: slot nào cũng bận và nhiều đơn vị công việc đang chờ.',
    },
    {
      question: 'Cùng một query mất 20 giây vào ban đêm và 80 giây lúc chín giờ sáng. `total_slot_ms` y hệt, và `estimated_runnable_units` cao trong phần lớn lượt chạy chậm. Cái gì đã thay đổi?',
      options: ['Nó nhận được ít slot hơn, nên các task phải chờ', 'Dữ liệu bị lệch trong buổi sáng', 'Nó chuyển từ broadcast join sang hash join', 'Nó đọc nhiều partition hơn'],
      answer: 0,
      explanation: 'Slot time đo khối lượng công việc, và nó không đổi, nên không phải do nhiều dữ liệu hơn. Dữ liệu lệch cũng có thể giữ nguyên slot time, nhưng khi đó ít đơn vị chờ chạy. Ở đây nhiều việc đã sẵn sàng mà phải chờ: phần năng lực được chia nhỏ đi.',
    },
    {
      question: 'Hai project dùng chung một reservation 1.000 slot. Project A chạy một query nặng, project B chạy 20 query. Query nào cũng dùng được nhiều slot hơn số nó nhận. Slot được chia thế nào?',
      options: ['Mỗi query được 1/21', 'Project B lấy hết vì có nhiều query hơn', 'Project A được 500 cho một query, 20 query của B chia nhau 500', 'Query chạy trước lấy đủ số slot nó muốn'],
      answer: 2,
      explanation: 'Fair scheduling chia giữa các project trước, rồi mới giữa các job trong một project. Đó là lý do một project riêng là một ranh giới hữu ích.',
    },
    {
      question: 'Một nửa số dòng trong bảng fact có `customer_id = NULL`, và phép inner join với khách hàng trở nên rất chậm. Bước đầu tiên tốt nhất là gì?',
      options: ['Tăng gấp đôi reservation', 'Cluster bảng fact theo `customer_id`', 'Thay `COUNT(*)` bằng một hàm xấp xỉ', 'Lọc bỏ các khoá NULL trước khi join'],
      answer: 3,
      explanation: 'NULL không bao giờ khớp trong inner join, nên những dòng đó không thể có mặt trong kết quả. Lọc chúng đi sẽ hết lệch mà không thay đổi điều gì khác.',
    },
  ],
};
