import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một DAG thì dễ, hai trăm DAG phải dùng chung máy' },
    {
      type: 'p',
      text: 'Bài đầu tiên theo một DAG qua một đêm. Ngoài đời, hàng chục DAG bắt đầu cùng giờ, trên cùng các worker, nhắm vào cùng một kho dữ liệu. Khi đó câu hỏi đáng quan tâm không còn là "task này làm gì" mà là "**vì sao task này vẫn chưa chạy?**". Câu trả lời gần như luôn là một giới hạn, một độ ưu tiên, hoặc ai đó đang ngồi trong slot. Tên gọi và giá trị mặc định trong bài này là của Airflow 3.4. Bài đầu tiên dùng cú pháp Airflow 2, và chỗ nào hai bản khác nhau thì bài này sẽ nói rõ.',
    },
    { type: 'heading', text: 'Bốn loại giới hạn, và cái nhỏ nhất thắng' },
    {
      type: 'table',
      head: ['Giới hạn', 'Đếm cái gì', 'Mặc định', 'Đặt ở đâu'],
      rows: [
        ['parallelism', 'Task đang chạy trên mỗi scheduler', '32', '[core] trong airflow.cfg'],
        ['max_active_tasks', 'Task đang chạy trong một DAG run (Airflow 2: trong mọi run của DAG)', '16', 'DAG, hoặc max_active_tasks_per_dag'],
        ['max_active_runs', 'Số run đang hoạt động của một DAG', '16', 'DAG, hoặc max_active_runs_per_dag'],
        ['Slot của pool', 'Task của bất kỳ DAG nào khai báo pool đó', '128 trong default_pool', 'UI, hoặc airflow pools set'],
        ['max_active_tis_per_dag', 'Số bản của một task tính trên mọi run', 'không giới hạn', 'Task'],
        ['worker_concurrency', 'Task trên một Celery worker', '16', '[celery] trong airflow.cfg'],
      ],
    },
    {
      type: 'p',
      text: 'Một task có upstream đã xong sẽ ở trạng thái `scheduled`. Nó chỉ thành `queued`, rồi `running`, khi mọi giới hạn trong bảng còn chỗ. Vì vậy tăng một con số thường chẳng thay đổi gì: với `parallelism = 64` và chỉ một DAG run, bạn vẫn thấy 16 task đang chạy. Hai thiết lập bảo vệ chính Airflow (`parallelism`, `worker_concurrency`). Hai thiết lập ngăn một DAG chèn ép các DAG khác. Chỉ **pool** mới bảo vệ được thứ nằm ngoài Airflow, vì chỉ pool đếm được task của nhiều DAG khác nhau cùng dùng một cơ sở dữ liệu.',
    },
    {
      type: 'code',
      title: 'Một pool cho kho dữ liệu, và một task nặng chiếm hai slot',
      code: `$ airflow pools set warehouse 8 "heavy warehouse queries"
$ airflow pools list
pool         | slots | description             | include_deferred
=============+=======+=========================+=================
default_pool | 128   | Default pool            | False
warehouse    | 8     | heavy warehouse queries | False

# trong file DAG
SQLExecuteQueryOperator(
    task_id="build_sales",
    conn_id="warehouse",
    sql="sql/build_sales.sql",
    pool="warehouse",
    pool_slots=2,            # nặng bằng hai query bình thường
    priority_weight=100,     # đứng đầu hàng khi có slot trống
    weight_rule="absolute",  # dùng đúng 100, không cộng các task downstream
)`,
    },
    {
      type: 'p',
      text: '**Độ ưu tiên** sắp thứ tự các task đang chờ. Nó không bao giờ ngắt một task đang chạy. Quy tắc mặc định, `downstream`, cộng trọng số của mọi task đứng sau một task, nên một DAG dài tình cờ được ưu tiên hơn một DAG ngắn. Nếu một báo cáo phải đứng đầu, hãy cho nó một trọng số rõ ràng cao hơn hẳn, và chỉ mình nó: khi cái gì cũng quan trọng thì thứ tự lại thành ngẫu nhiên.',
    },
    { type: 'heading', text: 'Chờ đợi không nên tốn slot' },
    {
      type: 'table',
      head: ['', 'mode="poke"', 'mode="reschedule"', 'deferrable=True'],
      rows: [
        ['Trong lúc chờ', 'Ngủ ngay trong slot worker', 'Không giữ slot, trạng thái up_for_reschedule', 'Không giữ slot, trạng thái deferred'],
        ['Ai kiểm tra', 'Chính task đó', 'Task, được khởi động lại cho mỗi lần kiểm tra', 'Một trigger trong tiến trình triggerer'],
        ['Giá của 100 lần chờ', '100 slot', 'Mỗi lần kiểm tra một task ngắn, cộng việc cho scheduler', 'Một event loop; mặc định 1.000 trigger'],
        ['Dùng cho', 'Vài giây tới vài phút', 'Chờ lâu, các lần kiểm tra cách nhau vài phút', 'Chờ lâu, số lượng nhiều, cần phản ứng nhanh'],
        ['Cần có', 'Không gì cả', 'poke_interval từ một phút trở lên', 'Một triggerer đang chạy, và một operator có hỗ trợ'],
      ],
    },
    {
      type: 'sequence',
      title: 'Vòng đời của một task được defer',
      actors: ['Scheduler', 'Worker', 'Triggerer'],
      messages: [
        { from: 0, to: 1, label: 'chạy wait_for_events' },
        { from: 1, to: 0, label: 'defer: đây là trigger của tôi', note: 'trả slot' },
        { from: 0, to: 2, label: 'trigger, qua metadata database' },
        { from: 2, to: 2, label: 'chờ', note: 'cùng hàng trăm trigger khác' },
        { from: 2, to: 0, label: 'sự kiện: điều kiện đã đúng' },
        { from: 0, to: 1, label: 'chạy tiếp task', note: 'lại chiếm một slot' },
        { from: 1, to: 0, label: 'success' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Vụ kẹt mà không có gì thất bại',
      text: 'Mười sáu sensor chế độ poke trên mười sáu slot chờ những task mà bản thân cũng cần slot. Đó là một deadlock: không task nào thất bại, CPU nhàn rỗi, và nó kéo dài tới khi các sensor timeout, mặc định là sau bảy ngày. Nó xuất hiện đúng vào tuần bạn thêm vài DAG cuối cùng. Sensor deferrable tránh được chuyện này, nhưng chỉ khi có triggerer đang chạy: `airflow jobs check --job-type TriggererJob` phải tìm thấy một cái, nếu không các task đã defer sẽ ngủ mãi. Hãy cho mỗi sensor một `timeout` thực tế, và cảnh báo khi có task nằm lâu ở `scheduled`.',
    },
    { type: 'heading', text: 'Mỗi file một task, quyết định lúc chạy' },
    {
      type: 'code',
      title: 'Dynamic task mapping (Airflow 3)',
      code: `from datetime import datetime
from airflow.sdk import DAG, Asset, task

events = Asset("s3://shop-lake/events")

with DAG(dag_id="ingest_events", schedule="0 1 * * *",
         start_date=datetime(2026, 3, 1), catchup=False):

    @task
    def list_batches(size: int) -> list[list[str]]:
        files = find_new_files()                       # hàm của riêng bạn
        return [files[i:i + size] for i in range(0, len(files), size)]

    @task(max_active_tis_per_dag=16, retries=2)
    def load(batch: list[str], table: str) -> int:
        return copy_into(table, batch)                 # hàm của riêng bạn

    @task(outlets=[events])
    def publish(counts: list[int]) -> None:
        print(f"{sum(counts)} rows")

    publish(load.partial(table="events").expand(batch=list_batches(50)))`,
    },
    {
      type: 'p',
      text: '`expand()` tạo một task instance cho mỗi phần tử của danh sách mà một task trước đó trả về; `partial()` giữ những gì giống nhau cho tất cả. Mỗi instance có log riêng và retry riêng, nên một file hỏng không bắt phần việc khác phải làm lại. Hãy chọn kích thước batch cẩn thận. Mỗi instance tốn một lần khởi động tiến trình, một log và một dòng trong metadata database, nên 2.000 instance chạy ba giây thì phần lớn là chi phí phụ. Một instance cho tất cả thì mất tính song song và mất cả lần retry rẻ tiền. Cũng nhớ tới mức trần: nếu danh sách dài hơn `max_map_length` (1.024), task trả về nó sẽ thất bại. Danh sách rỗng khiến mapped task thành `skipped`, và mặc định mọi thứ phía sau cũng bị skip.',
    },
    { type: 'heading', text: 'Bắt đầu khi dữ liệu đã có' },
    {
      type: 'code',
      title: 'Một DAG không cần đồng hồ',
      code: `from datetime import datetime
from airflow.sdk import DAG, Asset

events = Asset("s3://shop-lake/events")
customers = Asset("s3://shop-lake/customers")

with DAG(dag_id="mart_sales",
         start_date=datetime(2026, 3, 1),
         schedule=[events, customers]):     # cả hai; "một trong hai" là (events | customers)
    ...`,
    },
    {
      type: 'p',
      text: 'Lịch lúc 02:00 kèm một sensor phía sau là một phỏng đoán cộng một lần sửa sai. **Asset-aware scheduling** (ở Airflow 2 gọi là dataset) nêu thẳng sự phụ thuộc: một task liệt kê một asset trong `outlets`, và khi task đó **thành công**, Airflow ghi một sự kiện rồi khởi động những DAG đã đủ điều kiện. Không slot nào phải chờ và không phải đoán giờ. Asset chỉ là một cái tên; Airflow không nhìn vào file hay bảng phía sau nó. Nếu một công cụ khác ghi dữ liệu, công cụ đó phải báo sự kiện qua API, hoặc một `AssetWatcher` phải đi tìm nó.',
    },
    {
      type: 'list',
      items: [
        '**Kiểu hỏng ở đây là sự im lặng.** Nếu bên tạo dữ liệu thất bại hoặc bị skip thì không có sự kiện và không có run tiêu thụ, nên cũng không callback lỗi nào chạy. Hãy kiểm tra độ mới của bảng cuối cùng, hoặc thêm yếu tố thời gian bằng `AssetOrTimeSchedule`.',
        '**Nhiều sự kiện có thể tới trước khi bên tiêu thụ chạy.** Với một danh sách, hoặc các điều kiện nối bằng `&`, run bao gồm mọi sự kiện kể từ lần trước. Từ Airflow 3.4, một asset đơn lẻ, hoặc các asset nối bằng `|`, khởi động mỗi sự kiện một run trừ khi bạn đặt `batch_asset_events=True` trên timetable. Hãy đọc `triggering_asset_events` thay vì mặc định đó là một ngày dữ liệu.',
        '**Thời gian và dữ liệu kết hợp được.** Một mart chỉ cần vào ngày làm việc có thể giữ lịch cron và kiểm tra độ mới ở task đầu tiên.',
      ],
    },
    { type: 'heading', text: 'Đọc một đêm chạy chậm' },
    {
      type: 'table',
      head: ['Bạn thấy gì', 'Nghĩa là gì', 'Làm gì'],
      rows: [
        ['Nhiều task scheduled, slot còn trống', 'Giới hạn theo DAG hoặc pool đã đầy', 'So số task đang chạy với max_active_tasks và với pool'],
        ['Nhiều task scheduled, mọi slot đều bận', 'Đã chạm parallelism', 'Xem ai đang giữ slot trước khi mua thêm'],
        ['Slot bận, CPU nhàn rỗi', 'Sensor chế độ poke, hoặc task đang chờ một job ở xa', 'Reschedule hoặc deferrable'],
        ['Task nằm mãi ở queued', 'Executor đã nhận nhưng không worker nào lấy', 'Kiểm tra worker và queue của chúng; sau 600 giây Airflow cho task như vậy retry hoặc thất bại'],
        ['Task nằm mãi ở deferred', 'Không có triggerer, hoặc nó bị quá tải', 'airflow jobs check --job-type TriggererJob'],
        ['Run nằm mãi ở queued', 'Đã chạm max_active_runs', 'Hoàn tất hoặc clear các run cũ trước'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Một trình tự hợp với nền tảng đang lớn',
      text: 'Trước hết, làm cho việc chờ thành miễn phí: deferrable hoặc reschedule ở mọi nơi. Rồi bảo vệ mỗi hệ thống khác bằng một pool, với kích thước theo sức chịu của hệ thống đó. Rồi cho hai ba báo cáo có cam kết giờ giấc độ ưu tiên cao hơn. Hãy rải giờ bắt đầu, vì chẳng có gì bắt mọi thứ phải chạy lúc nửa đêm. Sau cùng mới mua thêm slot worker, vì lúc này bạn biết chúng sẽ làm việc chứ không ngồi chờ.',
    },
  ],
  check: [
    {
      question: 'Một DAG run có 60 mapped task sẵn sàng. `parallelism` là 64, pool có 128 slot, các worker nhàn rỗi, và chỉ có 16 task chạy. Cái gì đang giới hạn?',
      options: ['`max_active_tasks`, mặc định 16 mỗi DAG run', '`max_active_runs`, mặc định 16', '`max_map_length`', 'Độ ưu tiên của các mapped task'],
      answer: 0,
      explanation: 'Giới hạn nhỏ nhất đang áp dụng sẽ quyết định. `max_active_runs` tình cờ cũng là 16, nhưng nó đếm số run, mà ở đây chỉ có một.',
    },
    {
      question: 'Ba đội có các DAG query cùng một cơ sở dữ liệu, vốn chịu được mười query cùng lúc. Thiết lập nào bảo đảm điều đó?',
      options: ['`max_active_tasks=10` trên mỗi DAG', '`parallelism = 10`', 'Một pool 10 slot, được khai báo trong các task query của cả ba đội', '`max_active_tis_per_dag=10` trên mỗi task query'],
      answer: 2,
      explanation: 'Chỉ pool đếm xuyên qua nhiều DAG. Các giới hạn theo DAG cộng lại thành ba mươi, còn `parallelism` sẽ làm chậm cả mọi DAG khác.',
    },
    {
      question: 'Bạn đặt `deferrable=True` cho mọi sensor. Slot đã trống, nhưng các sensor vẫn `deferred` rất lâu sau khi file đã tới. Bạn kiểm tra gì trước tiên?',
      options: ['`poke_interval` có quá dài không', 'Các sensor có đủ số lần retry không', 'Pool có tính cả task đã defer không', 'Có tiến trình triggerer nào đang chạy không'],
      answer: 3,
      explanation: 'Việc chờ đã chuyển sang triggerer. Không có tiến trình đó thì không ai đánh giá các trigger, và cũng không gì báo lỗi.',
    },
    {
      question: 'Một DAG được lên lịch theo hai asset. Ban đêm một bên tạo dữ liệu thất bại. Buổi sáng, chuyện gì xảy ra với DAG đó?',
      options: ['Run của nó thất bại, và callback lỗi chạy', 'Không run nào được tạo, và tự nó không có gì cảnh báo', 'Nó chạy với phiên bản cũ của asset bị thiếu', 'Run của nó chờ ở `up_for_reschedule`'],
      answer: 1,
      explanation: 'Asset event chỉ được ghi khi task tạo ra nó thành công. Điều kiện vẫn chưa đủ, nên không có run nào để mà thất bại. Hãy theo dõi độ mới của kết quả.',
    },
  ],
};
