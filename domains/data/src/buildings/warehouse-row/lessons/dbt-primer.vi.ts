import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Kho dữ liệu là một chồng câu SELECT' },
    {
      type: 'p',
      text: 'Bài học đầu tiên trong toà nhà này thiết kế các bảng. Bài này nói về việc dựng chúng mỗi đêm, đúng thứ tự, kèm bằng chứng là chúng đúng. **dbt** (data build tool) lo chữ T trong ELT: dữ liệu thô đã nằm sẵn trong kho, và mỗi bảng suy ra từ đó là một **model**, tức một file `.sql` chứa một câu `SELECT`. Bạn không bao giờ viết `CREATE TABLE` hay `INSERT`. dbt bọc query của bạn trong câu lệnh phù hợp, chạy nó, và giữ cả dự án trong git, nên một thay đổi ở mart cũng được review như mọi đoạn mã khác. Mọi thứ ở đây dành cho dbt Core 1.12, bản ổn định hiện tại của dòng v1. dbt 2.0 đã ra mắt tháng 9/2026; ý tưởng vẫn vậy, một số lệnh thì khác.',
    },
    {
      type: 'stack',
      title: 'Các lớp của một dự án dbt, từ người đọc xuống tới nguồn',
      layers: [
        { label: 'marts/', detail: '`fct_orders`, `dim_customers`: các fact và dimension mà mọi người query. Là table hoặc model incremental', tone: 'primary' },
        { label: 'intermediate/', detail: '`int_order_refunds`: một bước logic mà nhiều mart dùng chung. Là view hoặc ephemeral', tone: 'accent' },
        { label: 'staging/', detail: '`stg_orders`: mỗi bảng nguồn một model. Đổi tên, ép kiểu, quy đổi múi giờ, không gì khác. Là view', tone: 'good' },
        { label: 'sources', detail: '`raw.orders`: do công cụ khác nạp vào, khai báo trong YAML, dbt không bao giờ sửa', tone: 'muted' },
      ],
    },
    {
      type: 'code',
      title: 'Một model staging, và một mart dùng tới nó',
      code: `-- models/staging/stg_orders.sql
select
    id                             as order_id,
    customer                       as customer_id,
    cast(total as numeric(12, 0))  as amount,
    created_at                     as ordered_at,
    updated_at
from {{ source('shop', 'orders') }}

-- models/marts/fct_orders.sql
select o.order_id, o.customer_id, o.ordered_at, o.updated_at,
       o.amount - r.refunded_amount as net_amount
from {{ ref('stg_orders') }} as o
join {{ ref('int_order_refunds') }} as r using (order_id)`,
    },
    {
      type: 'p',
      text: '`ref()` làm hai việc. Nó điền tên thật của bảng, là `analytics.stg_orders` ở production và `dev_linh.stg_orders` trên máy của Linh, nên không ai phát triển ngay trên bảng production. Và nó khai báo một quan hệ phụ thuộc. Từ mọi lời gọi `ref()` và `source()`, dbt dựng một đồ thị không có chu trình (DAG) rồi suy ra thứ tự chạy, cái gì chạy song song được, và một thay đổi ảnh hưởng tới đâu. Tên bảng viết tay vẫn chạy, nhưng lặng lẽ xoá cạnh đó khỏi đồ thị. Cũng chính đồ thị này là **lineage** (nguồn gốc dữ liệu) của bạn: `dbt docs generate` biến nó thành một trang web cùng với các mô tả trong file YAML, còn `dbt ls --select +mart_revenue` liệt kê mọi thứ mà một mart phụ thuộc vào.',
    },
    { type: 'heading', text: 'Materialization, và vì sao model incremental lệch dần' },
    {
      type: 'table',
      head: ['`materialized`', 'dbt tạo ra', 'Bạn trả tiền', 'Dùng cho'],
      rows: [
        ['`view` (mặc định)', 'Một view, luôn cập nhật', 'Mỗi lần đọc', 'Staging, logic nhẹ, dữ liệu nhỏ'],
        ['`table`', 'Một bảng mới ở mỗi lượt chạy', 'Toàn bộ lần dựng, ở mỗi lượt chạy', 'Các mart mà dashboard đọc'],
        ['`incremental`', 'Một bảng mà các lượt sau thêm vào hoặc sửa', 'Chỉ các dòng bạn chọn, cộng với lệnh merge', 'Fact lớn, khi dựng lại toàn bộ quá chậm hoặc quá đắt'],
        ['`ephemeral`', 'Không gì cả: SQL được chèn vào các model con', 'Tính chung vào model con', 'Một bước nhỏ dùng chung. Khi debug bạn không query được nó'],
      ],
    },
    {
      type: 'p',
      text: 'Chỉ đi xuống dưới trong bảng này khi bắt buộc. Một `table` được thay mới hoàn toàn, nên nó không thể sai lâu: hôm qua có chuyện gì thì lượt dựng đêm nay vẫn bắt đầu lại từ nguồn. Model incremental từ bỏ đúng tính chất đó. Nó là một cache của nguồn, và bạn là người viết phần làm mới cache.',
    },
    {
      type: 'code',
      title: 'models/marts/orders_incremental.sql: có khoá và có lookback',
      code: `{{ config(materialized='incremental', unique_key='order_id', on_schema_change='append_new_columns') }}

select * from {{ ref('stg_orders') }}
{% if is_incremental() %}
where updated_at > (select max(updated_at) - interval '3 days' from {{ this }})
{% endif %}`,
    },
    {
      type: 'p',
      text: '`is_incremental()` là true khi bảng đã tồn tại, model được cấu hình là incremental, và không truyền `--full-refresh`. Khi đó bộ lọc có hiệu lực, còn `{{ this }}` là bảng mà lượt chạy trước để lại. `unique_key` quyết định điều gì xảy ra với một dòng có khoá đã tồn tại: có nó thì dòng cũ bị thay (bằng `MERGE`, hoặc xoá rồi chèn, tuỳ kho dữ liệu và `incremental_strategy`), không có nó thì dòng chỉ đơn giản được thêm lần nữa. Khoá không được chứa `NULL`, vì `NULL` không bao giờ khớp và mỗi lượt chạy lại chèn thêm dòng đó một lần.',
    },
    {
      type: 'table',
      head: ['Nguồn làm điều này', 'Bộ lọc đơn giản xử lý ra sao', 'Cái gì giúp được'],
      rows: [
        ['Một dòng thay đổi và `updated_at` dời theo', 'Bắt được, nếu bạn lọc theo `updated_at` chứ không phải `created_at`', '`unique_key`, để phiên bản cũ bị thay'],
        ['Một dòng tới muộn, mang thời gian cũ', 'Không bao giờ thấy', 'Lookback dài hơn độ trễ thường gặp, hoặc lọc theo thời điểm **nạp**'],
        ['Một dòng bị xoá', 'Giữ mãi mãi', 'Xoá mềm ở nguồn, CDC (xem Nhà máy ETL), hoặc full refresh'],
        ['Một bảng **được join** thay đổi, dòng chính thì không', 'Không bao giờ thấy', 'Một điều kiện cho mỗi đầu vào có thể thay đổi'],
        ['Bạn đổi logic của model', 'Dòng mới theo logic mới, dòng cũ vẫn theo logic cũ', '`dbt run --full-refresh --select fct_orders+`'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Lượt chạy xanh, bảng sai',
      text: 'Không trường hợp nào ở trên làm lượt chạy thất bại, và `unique` cùng `not_null` đều đạt, vì mọi dòng **đang có** trong bảng trông đều ổn. Hãy coi việc lệch dần là chắc chắn xảy ra và chuẩn bị sẵn: full refresh thường xuyên ở mức bạn kham được, và một test so tổng của model với tổng của nguồn. Với bảng sự kiện lớn, hãy xem chiến lược `microbatch` (dbt 1.9 trở lên). Nó xử lý từng khoảng thời gian một, mặc định xử lý lại cả khoảng liền trước, và dựng lại được một dải ngày bằng `--event-time-start` và `--event-time-end`.',
    },
    { type: 'heading', text: 'Snapshot: lịch sử type 2 mà không phải tự viết' },
    {
      type: 'code',
      title: 'snapshots/customers.yml, chạy bằng dbt snapshot hoặc dbt build',
      code: `snapshots:
  - name: customers_history
    relation: source('crm', 'customers')
    config:
      unique_key: customer_id
      strategy: timestamp          # hoặc: check, kèm check_cols: [city, segment]
      updated_at: updated_at
      hard_deletes: invalidate     # mặc định: ignore
      dbt_valid_to_current: "to_date('9999-12-31', 'YYYY-MM-DD')"   # mặc định: NULL`,
    },
    {
      type: 'p',
      text: 'Đoạn này tạo ra dimension type 2 ở bài học đầu: mỗi phiên bản một dòng, với `dbt_valid_from`, `dbt_valid_to` và `dbt_scd_id` làm khoá của phiên bản. `dbt_valid_to` bằng `dbt_valid_from` của phiên bản kế tiếp, nên hãy join bằng `>=` và `<`, đừng bao giờ dùng `BETWEEN`. Có hai giới hạn quan trọng. Snapshot chỉ thấy nguồn vào lúc nó chạy: khách hàng chuyển nhà hai lần giữa hai lượt chạy để lại một phiên bản, không phải hai. Và nó là thứ duy nhất trong dự án **không dựng lại được**, vì các giá trị cũ không còn ở đâu khác. dbt bỏ qua `--full-refresh` với snapshot chính vì lý do đó. Hãy đặt chúng trong một schema riêng mà ít người được ghi vào.',
    },
    { type: 'heading', text: 'Bốn loại kiểm tra, và slim CI' },
    {
      type: 'table',
      head: ['Kiểm tra', 'Trả lời câu hỏi', 'Chạy khi nào'],
      rows: [
        ['**Generic data test**: `unique`, `not_null`, `accepted_values`, `relationships`', 'Các dòng trong bảng này có tuân theo luật không?', 'Sau khi model được dựng'],
        ['**Singular data test**: một query trong `tests/`', 'Một điều cụ thể có đúng không, ví dụ "90 ngày gần nhất khớp với nguồn"? Dòng nào nó trả về cũng là lỗi', 'Sau khi model được dựng'],
        ['**Unit test**: các dòng `given`, các dòng `expect`', 'Logic SQL của tôi có đúng không, với những ca biên tôi nghĩ ra?', 'Trước khi dựng model, với dữ liệu tự đặt'],
        ['**Contract**: `contract: {enforced: true}` kèm `data_type` cho mọi cột', 'Model có còn trả về những cột mà người khác dựa vào không?', 'Trước khi dựng model; lệch là dừng'],
      ],
    },
    {
      type: 'code',
      title: 'models/marts/fct_orders.yml',
      code: `models:
  - name: fct_orders
    columns:
      - name: order_id
        data_tests: [unique, not_null]
      - name: customer_id
        data_tests:
          - relationships:
              arguments: {to: ref('dim_customers'), field: customer_id}
unit_tests:
  - name: a_late_order_is_selected
    model: orders_incremental
    overrides:
      macros: {is_incremental: true}
    given:
      - input: ref('stg_orders')
        rows: [{order_id: 7, updated_at: 2026-03-08}]
      - input: this
        rows: [{order_id: 1, updated_at: 2026-03-10}]
    expect:                        # các dòng sẽ được merge, không phải bảng cuối cùng
      rows: [{order_id: 7, updated_at: 2026-03-08}]`,
    },
    {
      type: 'p',
      text: 'Hãy dùng `dbt build`, đừng dùng `dbt run` rồi mới `dbt test`. `build` test từng model ngay sau khi dựng và bỏ qua mọi thứ nằm dưới chỗ lỗi, nên các mart nằm dưới chỗ lỗi vẫn giữ dữ liệu đúng của hôm qua (còn model trượt chính test của nó thì đã bị thay rồi). Có thể nới một test bằng `severity: warn` hoặc `error_if: ">100"`, nhưng cảnh báo mà không ai đọc thì không phải là test. `build` còn thiếu một bước kiểm tra: nguồn có thật sự mới không. Hãy khai báo `freshness` với `warn_after` và `error_after` cho nguồn, rồi chạy `dbt source freshness` làm bước đầu tiên của job. Nếu không, một bộ nạp chết từ thứ Sáu sẽ cho bạn ba ngày build xanh trên đúng những dòng cũ.',
    },
    {
      type: 'code',
      title: 'Bước kiểm tra của một pull request',
      code: `# manifest.json của lượt chạy production gần nhất nằm trong prod-artifacts/
$ dbt clone --state prod-artifacts/ \\
    --select state:modified+,config.materialized:incremental,state:old
$ dbt build --select state:modified+ --defer --state prod-artifacts/`,
    },
    {
      type: 'p',
      text: '`target/manifest.json` mô tả toàn bộ dự án. `state:modified` so bản của bạn với bản của production, và dấu `+` thêm vào mọi thứ ở hạ nguồn. `--defer` lo các model cha không được chọn: nếu chúng không tồn tại trong schema của pull request thì `ref()` trỏ sang production. Nhờ vậy hai model bị sửa được test trên dữ liệu thật chỉ trong vài phút. Cái bẫy nằm ở model incremental. Trong schema trống nó chưa tồn tại, `is_incremental()` là false, và CI chỉ test lần dựng toàn bộ. Nhánh mã chạy mỗi đêm lần đầu tiên được thực thi là ở production. `dbt clone` lấp khoảng trống đó trên những kho hỗ trợ zero-copy clone như Snowflake, BigQuery và Databricks. Ở nơi khác nó chỉ tạo một view, và một unit test với `is_incremental: true` là cách bảo vệ tốt hơn.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Phần mô phỏng đã đơn giản hoá những gì',
      text: 'Thời gian trôi theo từng ngày trọn vẹn, cửa hàng có hai mươi đơn mỗi ngày, và chi phí được đếm bằng số ngày dữ liệu phải đọc. Ngoài đời, bộ lọc chỉ tiết kiệm tiền khi nguồn được partition hoặc cluster theo đúng cột bạn lọc; nếu không, kho đọc hết rồi mới bỏ đi phần lớn. Bản thân lệnh `MERGE` được coi là miễn phí, dù trên bảng lớn nó thường tốn hơn câu `SELECT`. `incremental_predicates` có thể giới hạn phần bảng đích mà nó phải quét.',
    },
  ],
  check: [
    {
      question: 'Một model incremental lọc bằng `created_at > (select max(created_at) from {{ this }})` và có `unique_key` đúng. Đơn hàng hay được hoàn tiền vài ngày sau, và việc đó làm thay đổi dòng của đơn. Chuyện gì xảy ra?',
      options: ['Các đơn hoàn tiền bị chèn thêm lần thứ hai', 'Các khoản hoàn tiền không bao giờ tới model cho tới lần full refresh kế tiếp', 'Lượt chạy thất bại vì khoá đã tồn tại', 'dbt so mọi cột và cập nhật các dòng đã đổi'],
      answer: 1,
      explanation: 'Bộ lọc quyết định lượt chạy thấy được những dòng nào. Hoàn tiền không làm đổi created_at, nên dòng đó không bao giờ được chọn, và unique_key chẳng có gì để thay. Hãy lọc theo một cột dời đi sau mỗi thay đổi.',
    },
    {
      question: 'Lượt build nào mỗi đêm cũng xanh, nhưng một fact incremental thấp hơn nguồn 2%. Bước kiểm tra nào đã có thể báo điều đó?',
      options: ['`unique` và `not_null` trên khoá', 'Một contract được bật enforced', 'Một test `relationships` tới dimension khách hàng', 'Một singular test so các tổng gần đây với nguồn'],
      answer: 3,
      explanation: 'Ba cách đầu nhìn vào các dòng và cột đang có trong bảng, và chúng đều ổn. Cái sai là phần bị thiếu, và chỉ phép so với nguồn mới cho thấy điều đó.',
    },
    {
      question: 'Một pull request sửa bộ lọc bên trong `{% if is_incremental() %}`. Slim CI dựng model trong một schema mới và đạt. Đêm đó job thất bại. Vì sao CI không nhận ra?',
      options: ['Trong schema mới bảng chưa tồn tại, nên khối đó bị bỏ khỏi câu SQL', '`--defer` thay các model đã sửa bằng bản production', '`state:modified` không thấy thay đổi bên trong khối Jinja', 'Job CI không chạy data test'],
      answer: 0,
      explanation: 'is_incremental() là false khi bảng chưa tồn tại, nên CI đã chạy lần dựng toàn bộ. Hãy clone bảng trước, hoặc viết một unit test có override is_incremental.',
    },
    {
      question: 'Đối tượng nào trong dự án dbt không sửa được bằng cách chạy lại từ đầu?',
      options: ['Một view staging', 'Một model incremental', 'Một snapshot', 'Một model ephemeral'],
      answer: 2,
      explanation: 'Những thứ còn lại đều là hàm của dữ liệu vẫn còn đó. Snapshot thì ghi lại các giá trị mà nguồn đã ghi đè từ lâu. Đó là lý do dbt không áp dụng --full-refresh cho nó.',
    },
  ],
};
