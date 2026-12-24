import { DEFAULT_PROGRESS, type DomainManifest, type UnitKind, type UnitMeta } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import { scene } from './scene';

const DOMAIN = 'data';

function unit(building: string, slug: string, kind: UnitKind, minutes: number, title: LocalizedText, summary: LocalizedText): UnitMeta {
  return { id: `${DOMAIN}.${building}.${slug}`, kind, minutes, title, summary };
}

export const manifest: DomainManifest = {
  id: DOMAIN,
  kind: 'continent',
  status: 'live',
  name: L('Data Continent', 'Lục địa Dữ liệu'),
  tagline: L('Follow a row from the system that wrote it to the chart that someone trusts.', 'Lần theo một dòng dữ liệu từ hệ thống ghi ra nó đến biểu đồ mà ai đó đặt niềm tin.'),
  description: L(
    'Applications produce data; this continent turns it into answers. Rivers of raw records pool in the lake, factories clean and reshape them on a schedule, warehouses stack them into tables built for questions, and towers on the far coast turn those tables into pictures people decide by.',
    'Ứng dụng sinh ra dữ liệu; lục địa này biến dữ liệu thành câu trả lời. Những dòng bản ghi thô đổ về hồ, các nhà máy làm sạch và định hình lại chúng theo lịch, kho dữ liệu xếp chúng thành những bảng sinh ra để trả lời câu hỏi, và các toà tháp ở bờ xa biến những bảng ấy thành hình ảnh để con người ra quyết định.',
  ),
  palette: { primary: '#2ee6c8', accent: '#8ef0ff', glow: '#25d0b5' },
  map: { x: 2300, y: 1580 },
  scene,
  progress: DEFAULT_PROGRESS,
  learningPath: ['sql-academy', 'data-lake', 'etl-factory', 'airflow-windmill', 'warehouse-row', 'bigquery-observatory', 'viz-pavilion'],
  districts: [
    {
      id: 'source-lakes',
      name: L('Source Lakes', 'Vùng Hồ Nguồn'),
      description: L('Where data first comes to rest, and where you learn the language for asking it questions.', 'Nơi dữ liệu dừng chân lần đầu, và nơi bạn học thứ ngôn ngữ để đặt câu hỏi cho nó.'),
      buildings: [
        {
          id: 'data-lake',
          site: 'data-lake',
          status: 'open',
          name: L('Data Lake', 'Hồ Dữ liệu'),
          summary: L('Cheap, durable storage for raw data, organised so that it can be found again.', 'Nơi lưu trữ rẻ và bền cho dữ liệu thô, được tổ chức sao cho còn tìm lại được.'),
          topics: [
            L('Data engineering: the life cycle of a dataset', 'Data engineering: vòng đời của một tập dữ liệu'),
            L('Object storage and file formats: Parquet, Avro, JSON', 'Object storage và định dạng file: Parquet, Avro, JSON'),
            L('Raw, staging and curated zones', 'Các vùng raw, staging và curated'),
            L('Partitioning and schema-on-read', 'Partition và schema-on-read'),
            L('Batch and streaming ingestion', 'Nạp dữ liệu theo batch và theo streaming'),
          ],
          load: () => import('./buildings/data-lake').then((m) => m.content),
          units: [
            unit('data-lake', 'lake-primer', 'theory', 10, L('Files, partitions and tables on object storage', 'File, partition và bảng trên object storage'), L('Why Parquet beats JSON for analytics, how partitions are pruned, what small files cost, and why table formats exist.', 'Vì sao Parquet vượt JSON trong phân tích, partition được prune ra sao, file nhỏ tốn kém thế nào, và vì sao table format ra đời.')),
            unit('data-lake', 'lake-scan', 'visualization', 8, L('What a lake query really reads', 'Một query trên hồ thực sự đọc những gì'), L('Follow a query through the metastore, LIST calls and Parquet footers, then watch a compaction land as one atomic snapshot commit.', 'Theo một query đi qua metastore, các lệnh LIST và footer Parquet, rồi xem một lần compaction được công bố bằng một commit snapshot nguyên tử.')),
            unit('data-lake', 'table-layout', 'lab', 12, L('Lay out a table that queries cheaply', 'Bố trí một bảng truy vấn rẻ'), L('Choose the file format, partition columns and compaction for a clickstream table, and see the objects, LIST calls and bytes each layout costs.', 'Chọn định dạng file, cột partition và compaction cho một bảng clickstream, rồi xem mỗi bố cục tốn bao nhiêu object, lệnh LIST và byte.')),
            unit('data-lake', 'counted-twice', 'challenge', 15, L('The day that counted twice', 'Ngày bị đếm hai lần'), L('One day of purchases shows double revenue on the dashboard. Nothing was re-sent, and every other day is fine.', 'Một ngày giao dịch hiện doanh thu gấp đôi trên dashboard. Không có gì bị gửi lại, và mọi ngày khác đều ổn.')),
          ],
        },
        {
          id: 'sql-academy',
          site: 'sql-academy',
          status: 'open',
          name: L('SQL Academy', 'Học viện SQL'),
          summary: L('The one language every data system on this continent speaks.', 'Thứ ngôn ngữ mà mọi hệ thống dữ liệu trên lục địa này đều nói.'),
          topics: [
            L('SQL: SELECT, JOIN and GROUP BY', 'SQL: SELECT, JOIN và GROUP BY'),
            L('Window functions', 'Window function'),
            L('CTEs and subqueries', 'CTE và subquery'),
            L('NULL and three-valued logic', 'NULL và logic ba trị'),
            L('Reading a query plan', 'Đọc query plan'),
          ],
          load: () => import('./buildings/sql-academy').then((m) => m.content),
          units: [
            unit('sql-academy', 'sql-primer', 'theory', 10, L('How a query really runs', 'Một câu query thực sự chạy thế nào'), L('The logical order of SELECT, what JOIN and GROUP BY do to row counts, and why NULL is neither true nor false.', 'Thứ tự logic của SELECT, JOIN và GROUP BY làm gì với số dòng, và vì sao NULL không đúng cũng chẳng sai.')),
            unit('sql-academy', 'query-order', 'visualization', 8, L('A query, clause by clause', 'Một câu query, từng mệnh đề một'), L('Watch the rows flow through FROM, WHERE, GROUP BY, HAVING and SELECT, then watch a LEFT JOIN quietly lose its unmatched rows.', 'Xem các dòng đi qua FROM, WHERE, GROUP BY, HAVING và SELECT, rồi xem một LEFT JOIN lặng lẽ đánh mất những dòng không khớp.')),
            unit('sql-academy', 'left-join-lab', 'lab', 10, L('Count what is not there', 'Đếm cả những gì không có'), L('List every customer with their orders in March, including the ones with none, by choosing the join, the filter’s place and the count.', 'Liệt kê mọi khách hàng cùng số đơn tháng 3 của họ, kể cả người không có đơn nào, bằng cách chọn kiểu join, vị trí của điều kiện lọc và cách đếm.')),
            unit('sql-academy', 'fan-out', 'challenge', 15, L('The report that doubled revenue', 'Báo cáo nhân đôi doanh thu'), L('A customer report claims far more revenue than finance booked. Nothing is duplicated in the source.', 'Một báo cáo khách hàng ghi nhận doanh thu cao hơn hẳn số kế toán đã ghi sổ. Dữ liệu nguồn không hề bị trùng.')),
          ],
        },
      ],
    },
    {
      id: 'pipeline-works',
      name: L('Pipeline Works', 'Khu Công xưởng Pipeline'),
      description: L('Where data is moved and reshaped on a schedule, and where a bad batch is stopped before anyone sees it.', 'Nơi dữ liệu được vận chuyển và định hình lại theo lịch, và nơi một batch hỏng bị chặn lại trước khi có ai nhìn thấy.'),
      buildings: [
        {
          id: 'etl-factory',
          site: 'etl-factory',
          status: 'open',
          name: L('ETL Factory', 'Nhà máy ETL'),
          summary: L('How a daily batch travels from the source database to a trusted fact table.', 'Một batch hằng ngày đi từ cơ sở dữ liệu nguồn đến bảng fact đáng tin cậy như thế nào.'),
          topics: [
            L('ETL versus ELT', 'ETL và ELT'),
            L('Batch windows and incremental loads', 'Cửa sổ batch và nạp tăng dần'),
            L('Idempotent, re-runnable pipelines', 'Pipeline idempotent, chạy lại được'),
            L('Schema contracts and schema drift', 'Hợp đồng schema và schema drift'),
            L('Data quality checks and quarantine', 'Kiểm tra chất lượng dữ liệu và cách ly'),
          ],
          load: () => import('./buildings/etl-factory').then((m) => m.content),
          units: [
            unit('etl-factory', 'etl-primer', 'theory', 8, L('ETL, ELT and pipelines you can trust', 'ETL, ELT và những pipeline đáng tin'), L('Batch windows, idempotent loads, schema contracts and the checks that stop bad data.', 'Cửa sổ batch, nạp idempotent, hợp đồng schema và những bước kiểm tra chặn dữ liệu xấu.')),
            unit('etl-factory', 'etl-run', 'visualization', 7, L('A daily ETL run', 'Một lượt chạy ETL hằng ngày'), L('Follow one batch from extract to dashboard, then watch a renamed column get caught at the quality gate.', 'Theo một batch từ lúc extract đến dashboard, rồi xem một cột bị đổi tên bị chặn ở cổng kiểm tra chất lượng.')),
            unit('etl-factory', 'incremental-load', 'lab', 12, L('Incremental loads that survive a retry', 'Nạp tăng dần mà retry không làm hỏng'), L('Pick the watermark column and the write strategy, then see the duplicates, stale rows and full scans each choice really produces.', 'Chọn cột watermark và cách ghi, rồi xem mỗi lựa chọn thực sự sinh ra dòng trùng, dòng lỗi thời hay quét toàn bảng.')),
            unit('etl-factory', 'midnight-in-hanoi', 'challenge', 15, L('Midnight in Hanoi', 'Nửa đêm ở Hà Nội'), L('The dashboard and the finance ledger disagree about yesterday’s revenue, and every run succeeded. Find out why.', 'Dashboard và sổ cái kế toán lệch nhau về doanh thu hôm qua, trong khi mọi lượt chạy đều thành công. Hãy tìm ra lý do.')),
          ],
        },
        {
          id: 'airflow-windmill',
          site: 'airflow-windmill',
          status: 'open',
          name: L('Airflow Windmill', 'Cối xay gió Airflow'),
          summary: L('The orchestrator that turns on schedule and knows what depends on what.', 'Bộ điều phối quay đúng lịch và biết việc nào phụ thuộc việc nào.'),
          topics: [
            L('Airflow DAGs, tasks and operators', 'DAG, task và operator trong Airflow'),
            L('Schedules, data intervals and catchup', 'Lịch chạy, data interval và catchup'),
            L('Retries, SLAs and alerting', 'Retry, SLA và cảnh báo'),
            L('Backfills', 'Backfill'),
            L('Sensors and task dependencies', 'Sensor và phụ thuộc giữa các task'),
          ],
          load: () => import('./buildings/airflow-windmill').then((m) => m.content),
          units: [
            unit('airflow-windmill', 'airflow-primer', 'theory', 12, L('DAGs, data intervals and the scheduler', 'DAG, data interval và scheduler'), L('Why the run for 14 March starts on 15 March, what catchup and backfills create, how retries and sensors use worker slots, and what XCom is for.', 'Vì sao run cho ngày 14/3 lại bắt đầu vào ngày 15/3, catchup và backfill tạo ra những gì, retry và sensor dùng slot worker ra sao, và XCom dùng để làm gì.')),
            unit('airflow-windmill', 'scheduler-night', 'visualization', 9, L('Three nights at the windmill', 'Ba đêm ở cối xay gió'), L('Follow a run through a rescheduling sensor, a retry and an XCom, a catchup after unpausing, and a sensor that times out into an alert.', 'Theo một run đi qua một sensor reschedule, một lần retry và một XCom, một đợt catchup sau khi unpause, và một sensor bị timeout dẫn tới cảnh báo.')),
            unit('airflow-windmill', 'clear-the-backlog', 'lab', 12, L('Clear a five-day backlog', 'Giải quyết năm ngày tồn đọng'), L('Unpause a DAG into two free slots and choose catchup, max_active_runs and the sensor’s mode and timeout so that every day lands and the newest meets its SLA.', 'Unpause một DAG vào hai slot trống, chọn catchup, max_active_runs cùng chế độ và timeout của sensor sao cho mọi ngày đều được nạp và ngày mới nhất kịp SLA.')),
            unit('airflow-windmill', 'backfill-wrong-day', 'challenge', 15, L('The backfill that fixed nothing', 'Lượt backfill chẳng sửa được gì'), L('Three corrupted days were backfilled from regenerated exports. Every task succeeded, and the days are still wrong.', 'Ba ngày bị hỏng đã được backfill từ export tạo lại. Mọi task đều thành công, vậy mà các ngày đó vẫn sai.')),
          ],
        },
      ],
    },
    {
      id: 'analytics-highlands',
      name: L('Analytics Highlands', 'Cao nguyên Phân tích'),
      description: L('Where clean data is stacked for questions: modelled in warehouses, scanned at scale, and finally drawn.', 'Nơi dữ liệu sạch được xếp sẵn cho câu hỏi: mô hình hoá trong kho, quét ở quy mô lớn, và cuối cùng được vẽ thành hình.'),
      buildings: [
        {
          id: 'warehouse-row',
          site: 'warehouse-row',
          status: 'open',
          name: L('Warehouse Row', 'Dãy Kho dữ liệu'),
          summary: L('Tables designed for analysis rather than for transactions.', 'Những bảng được thiết kế cho phân tích chứ không phải cho giao dịch.'),
          topics: [
            L('Data warehouses and columnar storage', 'Data warehouse và lưu trữ dạng cột'),
            L('Dimensional modelling: facts and dimensions', 'Mô hình hoá chiều: fact và dimension'),
            L('Star and snowflake schemas', 'Star schema và snowflake schema'),
            L('Slowly changing dimensions', 'Slowly changing dimension'),
            L('OLTP versus OLAP', 'OLTP và OLAP'),
          ],
          load: () => import('./buildings/warehouse-row').then((m) => m.content),
          units: [
            unit('warehouse-row', 'warehouse-primer', 'theory', 12, L('Facts, dimensions and history', 'Fact, dimension và lịch sử'), L('Declare the grain first, star versus snowflake, surrogate keys, slowly changing dimensions, point-in-time joins, and which measures may be summed.', 'Khai báo grain trước tiên, star so với snowflake, surrogate key, slowly changing dimension, join theo thời điểm, và measure nào được phép cộng.')),
            unit('warehouse-row', 'customer-history', 'visualization', 9, L('A customer moves house', 'Một khách hàng chuyển nhà'), L('Watch a type 2 dimension keep both versions of a customer while type 1 rewrites a published report, then see why stock on hand cannot be summed over days.', 'Xem một dimension type 2 giữ cả hai phiên bản của một khách hàng trong khi type 1 viết lại một báo cáo đã công bố, rồi xem vì sao tồn kho không thể cộng theo ngày.')),
            unit('warehouse-row', 'point-in-time-lab', 'lab', 12, L('Revenue by the city at the time', 'Doanh thu theo thành phố tại thời điểm đó'), L('Choose the SCD type, the key the fact stores and the date test of the lookup, so that a customer who moved is counted once and in the right city each month.', 'Chọn kiểu SCD, khoá mà fact lưu và phép so ngày của tra cứu, sao cho một khách hàng đã chuyển nhà được đếm đúng một lần và đúng thành phố mỗi tháng.')),
            unit('warehouse-row', 'late-customers', 'challenge', 15, L('The customers who arrived late', 'Những khách hàng tới muộn'), L('A whole city’s revenue is missing from the dashboard, two days on, and every nightly job succeeded.', 'Doanh thu của cả một thành phố biến mất khỏi dashboard, hai ngày sau vẫn thế, trong khi mọi job hằng đêm đều thành công.')),
          ],
        },
        {
          id: 'bigquery-observatory',
          site: 'bigquery-observatory',
          status: 'open',
          name: L('BigQuery Observatory', 'Đài quan sát BigQuery'),
          summary: L('A serverless warehouse where the bill follows the bytes you scan.', 'Một kho dữ liệu serverless nơi hoá đơn đi theo số byte bạn quét.'),
          topics: [
            L('BigQuery: storage separated from compute', 'BigQuery: tách lưu trữ khỏi tính toán'),
            L('Partitioned and clustered tables', 'Bảng partition và bảng cluster'),
            L('Query cost and bytes scanned', 'Chi phí query và số byte quét'),
            L('Dry runs, byte limits and quotas', 'Dry run, giới hạn byte và quota'),
            L('Nested and repeated fields', 'Trường lồng nhau và trường lặp'),
            L('Results cache, materialized views and approximate counts', 'Cache kết quả, materialized view và phép đếm xấp xỉ'),
          ],
          load: () => import('./buildings/bigquery-observatory').then((m) => m.content),
          units: [
            unit('bigquery-observatory', 'bigquery-primer', 'theory', 12, L('Paying by the byte', 'Trả tiền theo từng byte'), L('Slots and pricing, why SELECT * is dear and LIMIT saves nothing, which filters prune partitions, what clustering adds, and how to avoid joins and repeated work.', 'Slot và cách tính giá, vì sao SELECT * đắt còn LIMIT chẳng tiết kiệm gì, điều kiện lọc nào prune được partition, clustering bổ sung điều gì, và cách tránh join lẫn việc tính đi tính lại.')),
            unit('bigquery-observatory', 'bytes-scanned', 'visualization', 9, L('Where the bytes go', 'Số byte đi đâu'), L('Watch ten rows cost a whole table, partitions and blocks being pruned at two different moments, and a repeated question answered from the cache or a materialized view.', 'Xem mười dòng tốn bằng cả một bảng, partition và block được prune ở hai thời điểm khác nhau, và một câu hỏi lặp lại được trả lời từ cache hoặc materialized view.')),
            unit('bigquery-observatory', 'purchases-panel', 'lab', 12, L('Fit a live screen into its budget', 'Đưa một màn hình trực tiếp vào ngân sách'), L('Choose the columns, the filter, the partitions and the clustering so that a screen refreshing every five minutes passes its byte limit and costs at most $50 a month.', 'Chọn cột, điều kiện lọc, partition và clustering sao cho một màn hình làm mới 5 phút một lần vượt qua giới hạn byte và tốn tối đa $50 mỗi tháng.')),
            unit('bigquery-observatory', 'quota-by-eleven', 'challenge', 15, L('The quota that runs out by eleven', 'Quota cạn lúc mười một giờ'), L('Every day the purchases table freezes late in the morning and recovers at two in the afternoon. Nobody has changed the job in eight months.', 'Ngày nào bảng lượt mua cũng đứng yên từ cuối buổi sáng rồi tự hồi phục lúc hai giờ chiều. Tám tháng nay không ai sửa job.')),
          ],
        },
        {
          id: 'viz-pavilion',
          site: 'viz-pavilion',
          status: 'open',
          name: L('Visualization Pavilion', 'Nhà trưng bày Trực quan hoá'),
          summary: L('The last step: a chart that answers a question without misleading anyone.', 'Bước cuối cùng: một biểu đồ trả lời đúng câu hỏi mà không đánh lừa ai.'),
          topics: [
            L('Data visualization: choosing the right chart', 'Trực quan hoá dữ liệu: chọn đúng loại biểu đồ'),
            L('Misleading charts and how to avoid them', 'Biểu đồ gây hiểu lầm và cách tránh'),
            L('Averages, distributions and Simpson’s paradox', 'Số trung bình, phân bố và nghịch lý Simpson'),
            L('Metrics, dimensions and a semantic layer', 'Metric, dimension và semantic layer'),
            L('Dashboards that answer one question', 'Dashboard trả lời một câu hỏi'),
            L('Colour, contrast and accessible charts', 'Màu sắc, độ tương phản và biểu đồ dễ tiếp cận'),
          ],
          load: () => import('./buildings/viz-pavilion').then((m) => m.content),
          units: [
            unit('viz-pavilion', 'chart-primer', 'theory', 12, L('Charts that do not mislead', 'Những biểu đồ không đánh lừa ai'), L('Pick a chart from the question, keep axes and time periods honest, look behind the average, define each metric once, and make it readable for everyone.', 'Chọn biểu đồ từ câu hỏi, giữ cho trục và các kỳ thời gian trung thực, nhìn vào phía sau số trung bình, định nghĩa mỗi metric một lần, và để ai cũng đọc được.')),
            unit('viz-pavilion', 'same-data-twice', 'visualization', 9, L('The same data, drawn twice', 'Cùng dữ liệu, vẽ hai lần'), L('Watch correct query results become false conclusions through a cropped axis, an unfinished month and an average, then see them drawn honestly.', 'Xem những kết quả query đúng trở thành kết luận sai vì một trục bị cắt, một tháng chưa xong và một số trung bình, rồi xem chúng được vẽ lại cho trung thực.')),
            unit('viz-pavilion', 'weekly-review-chart', 'lab', 12, L('One chart for the weekly review', 'Một biểu đồ cho buổi họp tuần'), L('Choose the time periods, chart, axis, headline and colours so that the meeting sees the right trend in the right branch, whoever is reading.', 'Chọn kỳ thời gian, loại biểu đồ, trục, tiêu đề và màu sắc sao cho buổi họp thấy đúng xu hướng ở đúng chi nhánh, bất kể ai đang đọc.')),
            unit('viz-pavilion', 'two-dashboards', 'challenge', 15, L('Two dashboards, two answers', 'Hai dashboard, hai câu trả lời'), L('Marketing and finance show very different numbers of active customers for July. Both read the same orders, and the board meets in an hour.', 'Marketing và tài chính đưa ra hai con số rất khác nhau về khách hàng hoạt động trong tháng 7. Cả hai đọc cùng một bảng đơn hàng, và một giờ nữa ban lãnh đạo họp.')),
          ],
        },
      ],
    },
  ],
  links: [
    {
      to: 'ai',
      title: L('Data feeds the models', 'Dữ liệu nuôi mô hình'),
      relation: L(
        'Every embedding index, retrieval corpus and evaluation set is the output of a data pipeline. A model can only be as fresh and as correct as the documents and tables it is fed.',
        'Mỗi index embedding, kho tài liệu để truy xuất hay bộ dữ liệu đánh giá đều là đầu ra của một pipeline dữ liệu. Mô hình chỉ mới và đúng được ngang với những tài liệu và bảng mà nó được nạp.',
      ),
      concepts: [
        L('Document ingestion pipelines', 'Pipeline nạp tài liệu'),
        L('Embeddings and vector indexes', 'Embedding và vector index'),
        L('Evaluation datasets', 'Bộ dữ liệu đánh giá'),
        L('Data quality', 'Chất lượng dữ liệu'),
      ],
    },
  ],
};
