import { DEFAULT_PROGRESS, type DomainManifest, type UnitKind, type UnitMeta } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import { scene } from './scene';

const DOMAIN = 'backend';

function unit(building: string, slug: string, kind: UnitKind, minutes: number, title: LocalizedText, summary: LocalizedText): UnitMeta {
  return { id: `${DOMAIN}.${building}.${slug}`, kind, minutes, title, summary };
}

export const manifest: DomainManifest = {
  id: DOMAIN,
  kind: 'city',
  status: 'live',
  name: L('Backend City', 'Thành phố Backend'),
  tagline: L('Where a request becomes a response, and the data outlives the server that wrote it.', 'Nơi một yêu cầu trở thành phản hồi, và dữ liệu sống lâu hơn cả máy chủ đã ghi ra nó.'),
  description: L(
    'Behind every screen there is a city of services. Here you follow a request through the API exchange, watch it read from database towers and cache depots, see events cross the message junction, and learn how the whole city keeps working when one block goes dark.',
    'Sau mỗi màn hình là cả một thành phố dịch vụ. Ở đây bạn đi theo một yêu cầu qua sàn giao dịch API, xem nó đọc dữ liệu từ các toà tháp cơ sở dữ liệu và kho cache, nhìn sự kiện băng qua nút giao thông điệp, và hiểu vì sao cả thành phố vẫn chạy khi một khu phố mất điện.',
  ),
  palette: { primary: '#a78bfa', accent: '#f0abfc', glow: '#9b7dff' },
  map: { x: 3130, y: 1010 },
  scene,
  progress: DEFAULT_PROGRESS,
  learningPath: ['api-exchange', 'postgres-tower', 'redis-depot', 'kafka-junction', 'microservice-district', 'system-design-atelier', 'performance-lab'],
  districts: [
    {
      id: 'gateway-quarter',
      name: L('Gateway Quarter', 'Khu Cửa ngõ'),
      description: L('Where the outside world meets the city: every request enters through an API and leaves with a response.', 'Nơi thế giới bên ngoài gặp thành phố: mọi yêu cầu đi vào qua một API và rời đi cùng một phản hồi.'),
      buildings: [
        {
          id: 'api-exchange',
          site: 'api-exchange',
          status: 'open',
          name: L('API Exchange', 'Sàn giao dịch API'),
          summary: L('How an API answers a request, and how a cache keeps the database out of the hot path.', 'Một API trả lời yêu cầu như thế nào, và cache giúp cơ sở dữ liệu khỏi phải gánh mọi lượt đọc ra sao.'),
          topics: [
            L('REST API: resources, methods and status codes', 'REST API: tài nguyên, phương thức và mã trạng thái'),
            L('gRPC and Protocol Buffers', 'gRPC và Protocol Buffers'),
            L('The cache-aside pattern', 'Mẫu cache-aside'),
            L('TTL and cache invalidation', 'TTL và huỷ cache'),
            L('Cache stampede', 'Cache stampede'),
          ],
          load: () => import('./buildings/api-exchange').then((m) => m.content),
          units: [
            unit('api-exchange', 'caching-primer', 'theory', 8, L('Requests and the cache-aside pattern', 'Yêu cầu và mẫu cache-aside'), L('How a REST handler serves a read, and how TTL, invalidation and stampede protection keep a cache honest.', 'Một handler REST phục vụ lượt đọc ra sao, và TTL, huỷ cache cùng chống stampede giữ cho cache đáng tin như thế nào.')),
            unit('api-exchange', 'cache-aside', 'visualization', 7, L('Cache-aside in motion', 'Cache-aside khi vận hành'), L('One product request against a cold cache, a warm cache, and a cache invalidated by a write.', 'Một yêu cầu sản phẩm trước cache nguội, cache ấm, và cache vừa bị huỷ sau một lượt ghi.')),
            unit('api-exchange', 'ttl-tuning', 'lab', 15, L('Tune TTL and invalidation', 'Chỉnh TTL và cách huỷ cache'), L('Pick a TTL and a write-path strategy, then measure hit ratio and staleness over ten minutes of traffic and two racing writers.', 'Chọn TTL và chiến lược cho đường ghi, rồi đo tỉ lệ hit và độ cũ của dữ liệu qua mười phút lưu lượng cùng hai lượt ghi chạy đua.')),
            unit('api-exchange', 'noon-stampede', 'challenge', 20, L('The noon stampede', 'Cơn stampede lúc giữa trưa'), L('A hot key expires during a flash sale and the home API starts failing. Find out why and stop it happening again.', 'Một key nóng hết hạn giữa đợt flash sale và API trang chủ bắt đầu lỗi. Tìm ra nguyên nhân và ngăn nó tái diễn.')),
          ],
        },
      ],
    },
    {
      id: 'storage-heights',
      name: L('Storage Heights', 'Khu Tháp Lưu trữ'),
      description: L('Where state lives: a tower that never forgets what was committed, and a depot that answers from memory.', 'Nơi trạng thái cư ngụ: một toà tháp không bao giờ quên những gì đã commit, và một nhà kho trả lời thẳng từ bộ nhớ.'),
      buildings: [
        {
          id: 'postgres-tower',
          site: 'postgres-tower',
          status: 'open',
          name: L('Postgres Tower', 'Tháp Postgres'),
          summary: L('Tables, indexes and transactions: the source of truth for the whole city.', 'Bảng, index và transaction: nguồn dữ liệu gốc của cả thành phố.'),
          topics: [
            L('PostgreSQL tables, indexes and query plans', 'Bảng, index và query plan trong PostgreSQL'),
            L('Transactions and ACID', 'Transaction và ACID'),
            L('Isolation levels and MVCC', 'Mức cô lập và MVCC'),
            L('Locks and deadlocks', 'Lock và deadlock'),
            L('Replication and connection pooling', 'Replication và connection pool'),
          ],
          load: () => import('./buildings/postgres-tower').then((m) => m.content),
          units: [
            unit('postgres-tower', 'transactions-primer', 'theory', 10, L('Transactions, MVCC and isolation', 'Transaction, MVCC và mức cô lập'), L('What ACID promises, how snapshots and row versions work, what each isolation level prevents, and where deadlocks come from.', 'ACID hứa hẹn điều gì, snapshot và phiên bản dòng hoạt động ra sao, mỗi mức cô lập ngăn được gì, và deadlock từ đâu mà ra.')),
            unit('postgres-tower', 'lost-update', 'visualization', 7, L('Two checkouts, one row', 'Hai lượt thanh toán, một dòng dữ liệu'), L('The same race replayed three ways: a lost update, an atomic UPDATE, and Repeatable Read with a retry.', 'Cùng một cuộc đua phát lại theo ba cách: lost update, câu UPDATE nguyên tử, và Repeatable Read kèm retry.')),
            unit('postgres-tower', 'last-units', 'lab', 15, L('Sell the last three units', 'Bán ba chiếc hàng cuối cùng'), L('Choose the handler’s SQL, the isolation level and a retry policy so five racing buyers never oversell.', 'Chọn câu SQL cho handler, mức cô lập và chính sách retry để năm người mua đang chạy đua không bao giờ làm bán lố.')),
            unit('postgres-tower', 'payout-deadlock', 'challenge', 20, L('Deadlock in the payout batch', 'Deadlock trong lô chi trả'), L('A parallelised batch starts failing every night with “deadlock detected”. Read the evidence and remove the cause.', 'Một lô chạy song song bắt đầu thất bại mỗi đêm với “deadlock detected”. Đọc bằng chứng và gỡ bỏ nguyên nhân.')),
          ],
        },
        {
          id: 'redis-depot',
          site: 'redis-depot',
          status: 'open',
          name: L('Redis Depot', 'Kho Redis'),
          summary: L('An in-memory store for everything that must be fast and may be rebuilt.', 'Kho lưu trong bộ nhớ cho mọi thứ cần nhanh và có thể dựng lại được.'),
          topics: [
            L('Redis data structures', 'Các cấu trúc dữ liệu của Redis'),
            L('Expiry and eviction policies', 'Hết hạn và chính sách eviction'),
            L('Persistence: RDB and AOF', 'Lưu bền: RDB và AOF'),
            L('Distributed locks and rate limiting', 'Khoá phân tán và giới hạn tần suất'),
            L('Pub/Sub and streams', 'Pub/Sub và stream'),
          ],
          load: () => import('./buildings/redis-depot').then((m) => m.content),
          units: [
            unit('redis-depot', 'redis-primer', 'theory', 12, L('Redis structures, one thread, eviction and persistence', 'Cấu trúc Redis, một luồng, eviction và lưu bền'), L('Which data structure fits which job, why one slow command stalls every client, how maxmemory policies choose victims, what RDB and AOF protect, and how MULTI and Lua make several steps atomic.', 'Cấu trúc dữ liệu nào hợp với việc nào, vì sao một lệnh chậm làm mọi client đứng hình, các chính sách maxmemory chọn nạn nhân ra sao, RDB và AOF bảo vệ được gì, và MULTI cùng Lua biến nhiều bước thành một thao tác nguyên tử thế nào.')),
            unit('redis-depot', 'one-thread', 'visualization', 7, L('One thread, many clients', 'Một luồng, nhiều client'), L('Three API instances share the main thread with a reporting job: ordinary commands, a KEYS over 12 million keys, then the same walk with SCAN.', 'Ba instance API dùng chung luồng chính với một job báo cáo: các lệnh thông thường, một lệnh KEYS trên 12 triệu key, rồi cùng lượt duyệt ấy bằng SCAN.')),
            unit('redis-depot', 'login-limiter', 'lab', 15, L('Rate-limit the login endpoint', 'Giới hạn tần suất cho endpoint đăng nhập'), L('Choose a counting algorithm and how the commands reach Redis so a credential-stuffing burst and a badly timed crash cannot break a 5-per-minute limit.', 'Chọn thuật toán đếm và cách các lệnh tới Redis để một loạt credential stuffing và một lần sập máy sai thời điểm không phá được giới hạn 5 lần mỗi phút.')),
            unit('redis-depot', 'vanishing-sessions', 'challenge', 20, L('The vanishing sessions', 'Những session biến mất'), L('During a sale, readers are logged out mid-article although sessions have a 30-minute TTL. Find what deletes them and stop it.', 'Giữa đợt sale, người đọc bị đăng xuất khi đang đọc dở dù session có TTL 30 phút. Tìm ra thứ đang xoá chúng và chặn nó lại.')),
          ],
        },
      ],
    },
    {
      id: 'service-grid',
      name: L('Service Grid', 'Lưới Dịch vụ'),
      description: L('Where one application becomes many: services that own their data and talk through calls and events.', 'Nơi một ứng dụng tách thành nhiều: các dịch vụ tự làm chủ dữ liệu của mình và trò chuyện qua lời gọi và sự kiện.'),
      buildings: [
        {
          id: 'kafka-junction',
          site: 'kafka-junction',
          status: 'open',
          name: L('Kafka Junction', 'Nút giao Kafka'),
          summary: L('A durable log where services publish what happened and others catch up at their own pace.', 'Một log bền vững nơi dịch vụ công bố điều đã xảy ra và các dịch vụ khác đọc theo nhịp của riêng mình.'),
          topics: [
            L('Kafka topics, partitions and offsets', 'Topic, partition và offset trong Kafka'),
            L('Producers, consumers and consumer groups', 'Producer, consumer và consumer group'),
            L('Delivery guarantees and idempotent consumers', 'Cam kết giao nhận và consumer idempotent'),
            L('Event-driven architecture', 'Kiến trúc hướng sự kiện'),
            L('The outbox pattern', 'Mẫu outbox'),
          ],
          load: () => import('./buildings/kafka-junction').then((m) => m.content),
          units: [
            unit('kafka-junction', 'kafka-primer', 'theory', 14, L('Partitions, consumer groups and delivery guarantees', 'Partition, consumer group và cam kết giao nhận'), L('How keys pick partitions and ordering, how groups share partitions and rebalance, what committing before or after processing costs, how idempotent consumers and the outbox close the gaps, and what acks, ISR, lag and dead-letter topics mean in production.', 'Key chọn partition và thứ tự ra sao, group chia partition và rebalance thế nào, commit trước hay sau khi xử lý phải trả giá gì, consumer idempotent và outbox lấp các khe hở ra sao, và acks, ISR, lag cùng dead-letter topic có ý nghĩa gì trong production.')),
            unit('kafka-junction', 'commit-order', 'visualization', 7, L('When to commit the offset', 'Khi nào commit offset'), L('A consumer crashes mid-batch three times: committing first loses an event, committing after duplicates two, and an idempotent write makes the redelivery harmless.', 'Một consumer sập giữa batch ba lần: commit trước làm mất một sự kiện, commit sau làm trùng hai sự kiện, còn lượt ghi idempotent khiến lần giao lại trở nên vô hại.')),
            unit('kafka-junction', 'durable-orders', 'lab', 15, L('Publish orders through a broker failure', 'Publish đơn hàng qua sự cố broker'), L('Choose acks, min.insync.replicas and idempotence so a rolling restart plus a leader power loss neither loses, duplicates nor blocks an order.', 'Chọn acks, min.insync.replicas và idempotence để một lần rolling restart cộng một lần leader mất điện không làm mất, không làm trùng và không chặn đơn hàng nào.')),
            unit('kafka-junction', 'poison-storm', 'challenge', 20, L('The poison-pill rebalance storm', 'Cơn bão rebalance vì poison pill'), L('The ledger consumer group falls further behind every minute and its pods keep restarting. Find what is holding it and get the partitions moving without losing a payment.', 'Consumer group ghi sổ cái tụt lại mỗi phút một xa và các pod của nó liên tục khởi động lại. Tìm thứ đang giữ chân nó và cho các partition chạy lại mà không mất khoản thanh toán nào.')),
          ],
        },
        {
          id: 'microservice-district',
          site: 'microservice-district',
          status: 'open',
          name: L('Microservice District', 'Khu phố Microservice'),
          summary: L('Small services with clear borders, and the price of every network call between them.', 'Những dịch vụ nhỏ có ranh giới rõ ràng, và cái giá của mỗi lời gọi mạng giữa chúng.'),
          topics: [
            L('Microservices and service boundaries', 'Microservice và ranh giới dịch vụ'),
            L('Synchronous calls versus asynchronous messaging', 'Gọi đồng bộ và nhắn tin bất đồng bộ'),
            L('API gateways and service discovery', 'API gateway và service discovery'),
            L('Sagas and transactions across services', 'Saga và transaction trải qua nhiều dịch vụ'),
            L('Timeouts, retries and circuit breakers', 'Timeout, retry và circuit breaker'),
          ],
          load: () => import('./buildings/microservice-district').then((m) => m.content),
          units: [
            unit('microservice-district', 'resilience-primer', 'theory', 14, L('Timeouts, retries, breakers and bulkheads', 'Timeout, retry, breaker và bulkhead'), L('When a modular monolith beats a split, why slow is worse than down, how a deadline budget flows down the call chain, why retries multiply across layers and what a retry budget caps, how idempotency keys make retried POSTs safe, what closed, open and half-open mean, and how bulkheads, fallbacks and traceparent keep one bad dependency contained and visible.', 'Khi nào modular monolith tốt hơn việc tách, vì sao chậm còn tệ hơn sập, ngân sách deadline chảy xuống chuỗi lời gọi ra sao, vì sao retry nhân lên qua các tầng và retry budget chặn được gì, idempotency key giúp retry POST an toàn thế nào, closed, open và half-open nghĩa là gì, và bulkhead, fallback cùng traceparent giữ một dependency hỏng trong vòng kiểm soát và dễ nhìn thấy ra sao.')),
            unit('microservice-district', 'deadline-budget', 'visualization', 8, L('One request, one deadline', 'Một request, một deadline'), L('A product page against a slow optional dependency three ways: with no deadline, with a deadline budget and fallback, and behind a circuit breaker that opens, probes and closes.', 'Một trang sản phẩm gặp một dependency không bắt buộc bị chậm, theo ba cách: không có deadline, có ngân sách deadline và fallback, và đi sau một circuit breaker mở ra, thăm dò rồi đóng lại.')),
            unit('microservice-district', 'retry-storm', 'lab', 15, L('Survive a failover without a retry storm', 'Vượt qua failover mà không gây bão retry'), L('Choose where retries happen, how many attempts, a retry budget and deadline propagation so a database failover is absorbed instead of turning into a metastable outage.', 'Chọn nơi retry, số lần thử, retry budget và việc truyền deadline để một lần failover cơ sở dữ liệu được hấp thụ thay vì biến thành sự cố siêu ổn định.')),
            unit('microservice-district', 'loyalty-brownout', 'challenge', 20, L('The loyalty brownout', 'Sự cố chậm dây chuyền vì loyalty'), L('Checkout fails and customers are charged twice, although payments is healthy and nothing returns errors. Find the slow dependency holding every thread and contain it.', 'Checkout thất bại và khách hàng bị trừ tiền hai lần, dù payments vẫn khoẻ và không có gì trả lỗi. Tìm dependency chậm đang giữ mọi thread và khoanh vùng nó.')),
          ],
        },
      ],
    },
    {
      id: 'architects-row',
      name: L('Architects’ Row', 'Dãy phố Kiến trúc sư'),
      description: L('Where the city is planned and measured: trade-offs on the drawing board, numbers on the test bench.', 'Nơi thành phố được quy hoạch và đo đạc: những đánh đổi trên bản vẽ, những con số trên bàn thử.'),
      buildings: [
        {
          id: 'system-design-atelier',
          site: 'system-design-atelier',
          status: 'open',
          name: L('System Design Atelier', 'Xưởng Thiết kế Hệ thống'),
          summary: L('From requirements to an architecture that survives growth and failure.', 'Từ yêu cầu đến một kiến trúc trụ vững trước tăng trưởng và sự cố.'),
          topics: [
            L('System design: from requirements to architecture', 'Thiết kế hệ thống: từ yêu cầu đến kiến trúc'),
            L('Capacity estimation', 'Ước lượng tải và dung lượng'),
            L('Replication, replication lag and quorums', 'Replication, độ trễ replication và quorum'),
            L('Distributed systems: CAP and consistency models', 'Hệ phân tán: CAP và các mô hình nhất quán'),
            L('Partitioning, hot partitions and resharding', 'Phân mảnh, hot partition và reshard'),
            L('Consensus, leader election and split brain', 'Đồng thuận, bầu leader và split brain'),
          ],
          load: () => import('./buildings/system-design-atelier').then((m) => m.content),
          units: [
            unit('system-design-atelier', 'distributed-data-primer', 'theory', 15, L('Estimates, replicas, quorums and consensus', 'Ước lượng, bản sao, quorum và đồng thuận'), L('How requirements become QPS, storage and bandwidth, what a COMMIT waits for, why lag breaks read-your-writes, what R + W > N does and does not promise, what CAP and PACELC really say, how partition keys create hot shards, and how majorities, terms and fencing tokens prevent split brain.', 'Yêu cầu biến thành QPS, dung lượng và băng thông ra sao, COMMIT chờ điều gì, vì sao độ trễ replication phá vỡ read-your-writes, R + W > N hứa và không hứa điều gì, CAP và PACELC thật sự nói gì, partition key tạo ra shard nóng thế nào, và đa số, term cùng fencing token ngăn split brain ra sao.')),
            unit('system-design-atelier', 'three-copies', 'visualization', 8, L('One write, three copies', 'Một lượt ghi, ba bản sao'), L('A changed delivery slot read from lagging followers, the same reads with a remembered log position, and a consensus group whose leader is cut off by a network partition.', 'Một khung giờ giao vừa đổi được đọc từ các follower chậm trễ, cũng những lượt đọc ấy khi có nhớ vị trí log, và một nhóm đồng thuận có leader bị phân vùng mạng cắt rời.')),
            unit('system-design-atelier', 'size-the-store', 'lab', 18, L('Size an order-status store', 'Tính cỡ một kho trạng thái đơn hàng'), L('Turn 12 million orders a day into a partition key, a shard count and N, W and R, so that reads are never stale, a lost zone goes unnoticed, no shard overheats and the node budget holds.', 'Đổi 12 triệu đơn mỗi ngày thành partition key, số shard cùng N, W và R, sao cho không lượt đọc nào bị cũ, mất một zone mà không ai hay, không shard nào quá nóng và số node nằm trong ngân sách.')),
            unit('system-design-atelier', 'two-primaries', 'challenge', 20, L('Two primaries', 'Hai primary'), L('After a six-minute network partition two different orders share one number and the flash-sale item is oversold. Find out who was in charge, and design a failover that cannot do it again.', 'Sau sáu phút phân vùng mạng, hai đơn khác nhau mang chung một số và món hàng flash sale bị bán lố. Tìm xem ai đã nắm quyền, và thiết kế một cơ chế failover không thể tái diễn chuyện đó.')),
          ],
        },
        {
          id: 'performance-lab',
          site: 'performance-lab',
          status: 'open',
          name: L('Performance Lab', 'Phòng lab Hiệu năng'),
          summary: L('Measure first, then make the slow path fast.', 'Đo trước đã, rồi mới làm nhanh đoạn đường chậm.'),
          topics: [
            L('Performance optimization: measure before you tune', 'Tối ưu hiệu năng: đo trước khi chỉnh'),
            L('Latency percentiles and throughput', 'Phân vị độ trễ và thông lượng'),
            L('Profiling and slow-query analysis', 'Profiling và phân tích query chậm'),
            L('Connection pools and backpressure', 'Connection pool và backpressure'),
            L('Load testing and coordinated omission', 'Kiểm thử tải và coordinated omission'),
          ],
          load: () => import('./buildings/performance-lab').then((m) => m.content),
          units: [
            unit('performance-lab', 'performance-primer', 'theory', 16, L('Percentiles, profiles, plans and pools', 'Phân vị, profile, query plan và pool'), L('Why averages mislead, how utilisation turns into waiting, what Little’s law checks, how to read a flame graph and EXPLAIN ANALYZE, why a smaller connection pool can be faster, how to refuse work early, and why some load tests hide the worst moments.', 'Vì sao giá trị trung bình đánh lừa ta, mức sử dụng biến thành thời gian chờ ra sao, định luật Little kiểm tra được gì, cách đọc flame graph và EXPLAIN ANALYZE, vì sao connection pool nhỏ hơn có thể nhanh hơn, cách từ chối việc từ sớm, và vì sao có những bài test tải che mất khoảnh khắc tệ nhất.')),
            unit('performance-lab', 'load-tests', 'visualization', 8, L('One service, three load tests', 'Một service, ba bài test tải'), L('The same small service from half busy to overloaded, then a three-second freeze measured twice: by a client that waits for its answers and by one that keeps its schedule.', 'Cùng một service nhỏ, từ bận một nửa tới quá tải, rồi một lần đứng hình ba giây được đo hai lần: bởi client chờ câu trả lời và bởi client giữ đúng lịch gửi.')),
            unit('performance-lab', 'pool-size', 'lab', 15, L('Size a connection pool', 'Chọn cỡ cho connection pool'), L('Choose how many connections four pods keep, how many requests may wait for one and for how long, so that a campaign with three times the usual traffic neither buries the database nor leaves a queue behind.', 'Chọn số kết nối mà bốn pod giữ, số request được phép chờ và chờ bao lâu, sao cho một chiến dịch với lưu lượng gấp ba bình thường không vùi lấp cơ sở dữ liệu, cũng không để lại một hàng đợi.')),
            unit('performance-lab', 'slow-for-some', 'challenge', 20, L('Slow for some', 'Chậm với một số người'), L('The median says 12 ms and the pods are idle, yet some shop owners wait for seconds to see their orders. Find out who is slow, where the time goes, and which of five plausible fixes removes the cause.', 'Trung vị là 12 ms và các pod ngồi chơi, vậy mà một số chủ shop phải chờ mấy giây mới thấy đơn hàng của mình. Tìm xem ai bị chậm, thời gian đi đâu, và cách nào trong năm cách sửa nghe đều hợp lý loại bỏ được nguyên nhân.')),
          ],
        },
      ],
    },
  ],
  links: [
    {
      to: 'data',
      title: L('From transactions to analytics', 'Từ giao dịch đến phân tích'),
      relation: L(
        'The rows a backend commits are the raw material of every pipeline. How services model their tables, publish events and change their schemas decides whether the warehouse downstream can trust what it reads.',
        'Những dòng dữ liệu backend commit chính là nguyên liệu thô của mọi pipeline. Cách các dịch vụ thiết kế bảng, phát sự kiện và thay đổi schema quyết định kho dữ liệu phía sau có tin được thứ nó đọc hay không.',
      ),
      concepts: [
        L('OLTP and OLAP', 'OLTP và OLAP'),
        L('Change data capture', 'Change data capture (CDC)'),
        L('Event streams', 'Luồng sự kiện'),
        L('Schema contracts', 'Hợp đồng schema'),
      ],
    },
  ],
};
