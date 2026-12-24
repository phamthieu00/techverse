import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Bộ điều phối quyết định khi nào, không quyết định làm thế nào' },
    {
      type: 'p',
      text: 'Apache Airflow chạy các workflow được mô tả dưới dạng **DAG**: đồ thị có hướng không chu trình gồm các **task**, viết bằng Python. Một task là một instance của **operator** (`PythonOperator`, `SQLExecuteQueryOperator`, `S3KeySensor`, …), và `>>` khai báo rằng một task chỉ được bắt đầu khi task kia đã thành công. Mỗi lần DAG chạy, scheduler tạo một **DAG run**, và mỗi task trong đó trở thành một **task instance** có trạng thái, try number và log riêng. Airflow quyết định *khi nào* từng phần việc chạy, trên worker nào, được retry bao nhiêu lần và ai được báo khi nó hỏng. Phần việc nặng thì thuộc về kho dữ liệu, Spark hay một container: task nên khởi động công việc rồi chờ nó, chứ không ôm hàng gigabyte trong bộ nhớ của worker.',
    },
    {
      type: 'code',
      title: 'dags/orders_daily.py (cú pháp Airflow 2)',
      code: `from datetime import datetime, timedelta

from airflow import DAG
from airflow.providers.amazon.aws.sensors.s3 import S3KeySensor
from airflow.providers.common.sql.operators.sql import SQLExecuteQueryOperator

with DAG(
    dag_id="orders_daily",
    start_date=datetime(2026, 1, 1),
    schedule="@daily",            # mỗi ngày một run, chạy sau khi ngày đó kết thúc
    catchup=False,                # không tạo run cho mọi ngày bị lỡ khi unpause
    max_active_runs=1,
    default_args={"retries": 2, "retry_delay": timedelta(minutes=5)},
) as dag:
    wait = S3KeySensor(
        task_id="wait_for_export",
        bucket_key="s3://exports/orders/dt={{ ds }}/_SUCCESS",
        mode="reschedule",        # trả slot worker giữa các lần poke
        poke_interval=300,
        timeout=6 * 60 * 60,      # bỏ cuộc sau 6 giờ; mặc định là 7 ngày
    )
    load = SQLExecuteQueryOperator(
        task_id="load_orders",
        conn_id="warehouse",
        sql="sql/load_orders.sql",   # dùng '{{ ds }}', không bao giờ dùng đồng hồ thật
    )
    wait >> load`,
    },
    {
      type: 'stack',
      title: 'Các bộ phận',
      layers: [
        { label: 'File DAG', detail: 'các module Python mà scheduler parse đi parse lại; giữ code ở top-level thật nhẹ', tone: 'muted' },
        { label: 'Scheduler', detail: 'tạo DAG run, kiểm tra phụ thuộc và giao task instance đã sẵn sàng cho executor', tone: 'primary' },
        { label: 'Executor và worker', detail: 'chạy các task instance, bị giới hạn bởi pool, `parallelism` và `max_active_tasks`', tone: 'accent' },
        { label: 'Metadata database', detail: 'mọi DAG run, task instance, lần thử, XCom và SLA miss đều là một dòng ở đây', tone: 'good' },
        { label: 'Web UI', detail: 'màn hình grid, log, và các nút để clear, mark và trigger', tone: 'muted' },
      ],
    },
    { type: 'heading', text: 'Một run được đặt tên theo interval mà nó xử lý' },
    {
      type: 'p',
      text: 'Mỗi run theo lịch sở hữu một **data interval**, `[data_interval_start, data_interval_end)`, và chỉ bắt đầu khi interval đó đã kết thúc, vì chỉ khi ấy dữ liệu mới đầy đủ. **Logical date** của nó (`{{ ds }}`, trước Airflow 2.2 gọi là `execution_date`) là *điểm đầu* của interval. Vì vậy run `@daily` cho ngày 14/3 bắt đầu ngay sau nửa đêm ngày 15/3. Ai cũng vấp chuyện này ít nhất một lần: run đầu tiên của một DAG có `start_date` là 1/3 diễn ra vào ngày 2/3, và một task muốn lấy "hôm qua" không được trừ một ngày từ `ds`; `ds` vốn đã là ngày đó.',
    },
    {
      type: 'table',
      head: ['schedule', 'logical date (ds)', 'data interval', 'bắt đầu sau'],
      rows: [
        ['@daily', '2026-03-14', '[03-14 00:00, 03-15 00:00)', '2026-03-15 00:00'],
        ['@hourly', '2026-03-14 (13:00)', '[03-14 13:00, 03-14 14:00)', '2026-03-14 14:00'],
        ['0 2 * * *', '2026-03-14 (02:00)', '[03-14 02:00, 03-15 02:00)', '2026-03-15 02:00'],
        ['@weekly', '2026-03-08', '[03-08 00:00, 03-15 00:00)', '2026-03-15 00:00'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Đừng bao giờ hỏi đồng hồ xem nên xử lý ngày nào',
      text: 'Một task tính cửa sổ của mình bằng `datetime.now()` vẫn chạy đúng mỗi đêm, vì run theo lịch thực thi ngay sau interval của nó. Nó hỏng ngay lần đầu tiên run thực thi vào một ngày khác: một lần retry sau nửa đêm, một lần clear, một lần backfill. Hãy lấy cửa sổ từ run bằng `{{ ds }}`, `{{ data_interval_start }}` và `{{ data_interval_end }}`, và làm cho task **idempotent**, tức là thay thế đúng lát dữ liệu của nó để chạy hai lần cũng cho kết quả như chạy một lần.',
    },
    {
      type: 'terms',
      items: [
        { term: 'catchup', definition: 'Khi một DAG được unpause, hoặc có `start_date` nằm trong quá khứ, `catchup=True` tạo một run cho mỗi interval đã khép lại trong khoảng đó; `catchup=False` chỉ tạo run gần nhất. Airflow 2 mặc định True, Airflow 3 mặc định False, nên hãy đặt nó tường minh.' },
        { term: 'Backfill', definition: 'Chủ động chạy một DAG cho một dải interval trong quá khứ: `airflow dags backfill -s 2026-03-10 -e 2026-03-12 orders_daily` ở Airflow 2, `airflow backfill create` ở Airflow 3. Nó bỏ qua `catchup`. Muốn chạy lại những interval đã có run thì cần `--reset-dagruns`, hoặc `airflow tasks clear`.' },
        { term: 'max_active_runs', definition: 'Số run của một DAG được hoạt động cùng lúc (mặc định 16, lấy từ `max_active_runs_per_dag`). Run được khởi động theo thứ tự cũ nhất trước, nên một giới hạn thấp trong lúc catchup sẽ làm ngày mới nhất bị trễ nhiều nhất.' },
        { term: 'Pool', definition: 'Một số lượng slot có tên mà task instance phải chiếm được thì mới chạy. `default_pool` có 128 slot nếu không đổi; một pool riêng nhỏ giới hạn mức một DAG có thể dồn tải lên một cơ sở dữ liệu.' },
        { term: 'priority_weight', definition: 'Task nào đang xếp hàng được nhận slot trống trước. Với `weight_rule="downstream"` mặc định, một task nặng 1 cộng số task phía sau nó, nên task đầu tiên của mọi run luôn được ưu tiên hơn task cuối.' },
      ],
    },
    { type: 'heading', text: 'Retry, sensor và slot của worker' },
    {
      type: 'list',
      items: [
        '**Retry**: `retries` (mặc định 0) và `retry_delay` (mặc định 300 giây) biến một lỗi thoáng qua thành `up_for_retry` thay vì `failed`. `retry_exponential_backoff=True` nhân đôi thời gian chờ sau mỗi lần thử. Retry chỉ an toàn khi task idempotent.',
        '**Sensor** chờ một điều kiện: một file (`S3KeySensor`), task của một DAG khác (`ExternalTaskSensor`), kết quả một câu SQL (`SqlSensor`). Chúng kiểm tra mỗi `poke_interval` giây (mặc định 60) cho tới khi hết `timeout` (mặc định 604800, tức bảy ngày).',
        '**`mode="poke"`**, chế độ mặc định, ngủ ngay trong worker giữa các lần kiểm tra và giữ slot suốt thời gian đó. **`mode="reschedule"`** kết thúc lượt thử sau mỗi lần kiểm tra, đặt task instance thành `up_for_reschedule` và trả slot. Hãy dùng reschedule mỗi khi phải chờ lâu hơn vài phút; deferrable operator còn đi xa hơn, giao hẳn việc chờ cho triggerer.',
        '**Timeout của sensor là dứt khoát**: `AirflowSensorTimeout` làm task thất bại mà không dùng tới retry. Ở chế độ reschedule, timeout vẫn tính từ lần poke đầu tiên, xuyên qua mọi lần reschedule.',
        '**Trigger rule**: mặc định (`all_success`) một task chỉ chạy khi mọi task phía trước đều thành công; nếu không, nó thành `upstream_failed` và không bao giờ bắt đầu.',
      ],
    },
    {
      type: 'sequence',
      title: 'Một sensor ở chế độ reschedule',
      actors: ['Scheduler', 'Worker', 'S3'],
      messages: [
        { from: 0, to: 1, label: 'queue wait_for_export', note: 'chiếm một slot' },
        { from: 1, to: 2, label: 'HEAD dt=2026-03-14/_SUCCESS' },
        { from: 2, to: 1, label: '404 Not Found' },
        { from: 1, to: 0, label: 'up_for_reschedule', note: 'slot được trả' },
        { from: 0, to: 1, label: 'queue lại sau poke_interval' },
        { from: 1, to: 2, label: 'HEAD dt=2026-03-14/_SUCCESS' },
        { from: 2, to: 1, label: '200 OK' },
        { from: 1, to: 0, label: 'success', note: 'task phía sau được bắt đầu' },
      ],
    },
    { type: 'heading', text: 'XCom chở tham chiếu, storage chở dữ liệu' },
    {
      type: 'p',
      text: 'Các task chạy trong những tiến trình riêng, thường trên những máy riêng, nên chúng không thể dùng chung biến. **XCom** ("cross-communication") cho phép một task push một giá trị nhỏ và task khác pull nó về: giá trị mà một `PythonOperator` hay hàm `@task` trả về được push dưới key `return_value`, và một template có thể đọc nó bằng `{{ ti.xcom_pull(task_ids="transform_orders") }}`. XCom là các dòng trong metadata database, được serialise thành JSON, nên chỉ nên chứa id, đường dẫn, số dòng và ngày tháng. Bản thân dữ liệu hãy ghi vào object storage hoặc một bảng staging rồi chuyển vị trí của nó. Một custom XCom backend có thể lưu giá trị lên S3 một cách trong suốt, nhưng điều đó không biến một DataFrame thành một thông điệp tốt.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Cảnh báo khi hỏng, và cả khi trễ',
      text: 'Hãy đặt `on_failure_callback` (hoặc `email_on_failure`) để một task thất bại đến được tay người phụ trách, kèm tên task, logical date và đường dẫn tới log. Thất bại không phải vấn đề duy nhất: một run có thể kẹt ở trạng thái chờ mà không trượt bước kiểm tra nào. Airflow 2 có `sla=timedelta(hours=4)` trên task, tính từ cuối data interval, để ghi một `sla_miss` và gửi email cho owner. Airflow 3 đã bỏ SLA, và bản 3.1 thêm deadline alert để thay thế; một bước kiểm tra độ tươi trên bảng đích thì dùng được với mọi phiên bản.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Những gì toà nhà này đơn giản hoá',
      text: 'Code và các dòng log theo Airflow 2.x; phần `{file.py:line}` của một dòng log khác nhau giữa các phiên bản, và các bảng của CLI được rút gọn. Scheduler trong bài lab chạy theo từng nhịp mười phút và coi một lần poke ở chế độ reschedule, vốn thực ra giữ slot một hai giây, là không tốn chút thời gian nào.',
    },
  ],
  check: [
    {
      question: 'Một DAG có `schedule="@daily"`. Run có `ds` là 2026-03-14 bắt đầu khi nào?',
      options: [
        'Lúc 00:00 ngày 14/3',
        'Ngay sau 00:00 ngày 15/3, khi interval mà nó sở hữu đã kết thúc',
        'Đúng lúc file DAG được parse vào ngày 14/3',
        'Lúc 23:59 ngày 14/3, để kịp xong trước nửa đêm',
      ],
      answer: 1,
      explanation: 'Run sở hữu interval [14/3, 15/3) và chỉ được bắt đầu khi interval đó đã khép lại. Logical date đặt tên cho điểm đầu của interval, không phải thời điểm run thực thi.',
    },
    {
      question: 'Một task nạp `datetime.now() - timedelta(days=1)`. Nó đã chạy đúng mọi đêm suốt nhiều tháng. Khi nào nó sai?',
      options: [
        'Không bao giờ: run hằng ngày luôn thực thi vào sáng hôm sau interval của nó',
        'Chỉ khi múi giờ của máy chủ bị đổi',
        'Chỉ khi `catchup=True`',
        'Bất cứ khi nào run thực thi vào một ngày khác: retry sau nửa đêm, clear, hay backfill, tất cả đều nạp nhầm ngày',
      ],
      answer: 3,
      explanation: 'Đồng hồ thật chỉ bằng logical date cộng một ngày đối với run theo lịch chạy đúng giờ. Lấy cửa sổ từ `{{ ds }}` hoặc từ data interval khiến mọi lần chạy lại đều xử lý đúng ngày mà nó mang tên.',
    },
    {
      question: 'Ba mươi `S3KeySensor` đang chờ file về trễ trong một pool 32 slot, và mọi task khác nằm im ở `queued`. Thay đổi nào giải phóng pool mà vẫn giữ các sensor?',
      options: [
        '`mode="reschedule"`, để mỗi sensor trả slot giữa các lần poke',
        'Giảm `poke_interval`, để file được phát hiện sớm hơn',
        'Đặt `retries=5` cho các sensor',
        'Tăng `priority_weight` cho các task khác',
      ],
      answer: 0,
      explanation: 'Ở chế độ poke, sensor đang chờ giữ slot trong lúc ngủ. Chế độ reschedule, hoặc một deferrable sensor, trả slot giữa các lần kiểm tra. Độ ưu tiên chỉ quyết định ai nhận slot trống kế tiếp, mà lúc này chẳng còn slot nào trống.',
    },
    {
      question: 'Một task tạo ra một DataFrame 2 GB mà task sau cần dùng. Nên chuyển nó như thế nào?',
      options: [
        'Trả nó về, để nó được push lên XCom dưới key `return_value`',
        'Lưu nó vào một Airflow Variable',
        'Ghi nó vào object storage hoặc một bảng staging và chỉ chuyển đường dẫn hay tên bảng qua XCom',
        'Giữ nó trong một biến global ở cấp module của file DAG',
      ],
      answer: 2,
      explanation: 'Giá trị XCom là các dòng trong metadata database. Dữ liệu thuộc về nơi lưu trữ được xây cho nó; XCom chở tham chiếu. Biến global không tồn tại xuyên qua các tiến trình task, vốn thường chạy trên những worker khác nhau.',
    },
  ],
};
