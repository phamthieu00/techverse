import { L } from '@techverse/i18n';
import { flow } from '../engine/flow';
import { has, type Plan } from '../model/plan';
import { startPlan } from '../model/stages';
import { billFor, carries, ensure, findings, hint, part, rehearse, sqlUse, surgeFor, survived, twin, under } from './helpers';
import { costFor, drillFor, limitFor, type Job } from './types';

/** What the design has after the step of that name. Each `move` lays out all of it, whatever the learner did before. */
const larger = (plan: Plan) => ensure(plan, { app: part('l') });
const basics = (plan: Plan) => ensure(larger(plan), { firewall: part('s'), backup: part('far') });
const managed = (plan: Plan) => ensure(basics(plan), { db: part('m') });
const zones = (plan: Plan) => ensure(managed(plan), { lb: part('s'), app: part('l', 2) }, 2);
const delivered = (plan: Plan) => ensure(zones(plan), { storage: part('s'), cdn: part('s') });
const scaling = (plan: Plan) => ensure(delivered(plan), { app: part('l', 2, 12) });
const ready = (plan: Plan) => ensure(scaling(plan), { app: part('l', 5, 12) });
const standby = (plan: Plan) => ensure(ready(plan), { db: twin('m') });
const cached = (plan: Plan) => ensure(standby(plan), { cache: twin('m') });
const searching = (plan: Plan) => ensure(cached(plan), { search: part('m', 3) });
const queued = (plan: Plan) => ensure(searching(plan), { queue: part('s'), worker: part('m', 2, 8) });
const three = (plan: Plan) => ensure(queued(plan), {}, 3);
const guarded = (plan: Plan) => ensure(three(plan), { waf: part('s') });
const pooled = (plan: Plan) => ensure(guarded(plan), { pooler: part('s'), app: part('l', 6, 40), worker: part('m', 3, 18) });
const polite = (plan: Plan) => ensure(pooled(plan), { gateway: part('own', 3) });
const operated = (plan: Plan) => ensure(polite(plan), { monitoring: part('s'), access: part('s'), secrets: part('s'), cicd: part('s'), cluster: part('s') });
const enough = (plan: Plan) => ensure(operated(plan), { search: part('m', 5) });

/** Dollars a month for a gateway at 20,000 requests per second, and for everything that leaves the servers at 1,500. */
const gatewayBill = (plan: Plan) => billFor(plan, 20_000, ['gateway']);
const deliveryBill = (plan: Plan) => billFor(plan, 1500, ['traffic', 'cdn', 'storage']);

export const buildInTheCloud: Job = {
  id: 'build-in-the-cloud',
  scored: false,
  mode: 'steps',
  start: startPlan('cloud'),
  sides: ['cloud'],
  rps: 300,
  brief: L(
    'The same shop, Paper Boat, but Lan has decided against a server room. She has rented one small instance in Singapore, `ap-southeast-1`, and pays for it by the hour. Everything you add here is ready in minutes, and everything appears on the bill. Build up to 20,000 requests per second, and in the end lose a whole availability zone without losing the evening.',
    'Vẫn là cửa hàng Paper Boat, nhưng lần này Lan quyết định không làm phòng máy. Cô ấy thuê một instance nhỏ ở Singapore, `ap-southeast-1`, và trả tiền theo giờ. Ở đây thêm gì cũng xong trong vài phút, và thêm gì cũng hiện lên hoá đơn. Hãy xây tới mức 20.000 request mỗi giây, rồi cuối cùng mất cả một availability zone mà không mất cả buổi tối bán hàng.',
  ),
  debrief: L(
    'Nothing here had to be ordered 60 days ahead, and no technician had to come. The questions were others: how much must be running already when the load jumps, which part has a limit you did not choose, and what does each request cost. The autoscaler saves money at night and does not save you in the first two minutes. The narrow place came earlier at the database, because a class with 8 vCPU is small next to a server of your own.',
    'Ở đây không phải đặt trước thứ gì 60 ngày, cũng không cần kỹ thuật viên nào tới. Câu hỏi lại là chuyện khác: khi tải nhảy vọt thì cái gì phải đang chạy sẵn, thành phần nào có giới hạn mà bạn không hề chọn, và mỗi request tốn bao nhiêu. Autoscaler tiết kiệm tiền ban đêm nhưng không cứu bạn trong hai phút đầu. Database thành chỗ hẹp sớm hơn, vì một class 8 vCPU là nhỏ so với một máy chủ của riêng bạn.',
  ),
  objectives: [
    {
      id: 'first-limit',
      text: L('Raise the load until customers get errors, and find out what gives way first.', 'Tăng tải cho tới khi khách gặp lỗi, và xem thứ gì chịu thua trước.'),
      hint: hint(
        'Below the picture, move {load} past 390 requests per second, or press {findLimit}. No line is in the way here, the network of a cloud is wide. The 4 vCPU of the instance are full.',
        'Dưới sơ đồ, kéo {load} qua mức 390 request mỗi giây, hoặc bấm {findLimit}. Ở đây không vướng đường truyền nào, mạng của cloud rất rộng. Thứ đã đầy là 4 vCPU của instance.',
      ),
      done: ({ world }) => world.flow.errors > 0.01,
      move: (bench) => under(bench, Math.max(600, Math.ceil((limitFor(bench.plan).rps * 1.1) / 100) * 100), bench.plan),
    },
    {
      id: 'larger',
      text: L('Carry 600 requests per second without errors, the quickest way you can.', 'Chịu được 600 request mỗi giây mà không lỗi, bằng cách nhanh nhất có thể.'),
      hint: hint(
        'Open {app} in {tabPart} and choose a larger {size}. With 8 vCPU it carries about 800. In a room of your own this takes six weeks, here it takes a restart. The price doubles with every size, and it is still one machine.',
        'Mở {app} trong {tabPart} và chọn {size} lớn hơn. Với 8 vCPU, nó chịu được khoảng 800. Trong phòng máy riêng việc này mất sáu tuần, ở đây chỉ mất một lần khởi động lại. Mỗi cỡ lớn hơn thì giá gấp đôi, và nó vẫn chỉ là một máy.',
      ),
      done: (bench) => carries(bench, 600),
      move: (bench) => under(bench, 600, larger(bench.plan)),
    },
    {
      id: 'first-day',
      text: L('Fix the two red findings of the review, and keep one copy of the backups in another region.', 'Xử lý hai mục màu đỏ trong phần rà soát, và giữ một bản sao lưu ở region khác.'),
      hint: hint(
        'Add {firewall} and {backup} from {tabParts}. The firewall is not a device here: security groups are rules at every machine, free, and never too narrow. For the backup choose the size “With a copy in another region”. A stolen account or a broken region should not take the copy as well.',
        'Thêm {firewall} và {backup} từ {tabParts}. Ở đây tường lửa không phải là một thiết bị: security group là luật đặt ngay tại từng máy, miễn phí, và không bao giờ bị nghẽn. Với sao lưu, chọn cỡ “Có thêm bản ở region khác”. Một tài khoản bị chiếm hay một region gặp sự cố không được phép kéo theo cả bản sao.',
      ),
      done: ({ plan }) => has(plan, 'firewall') && plan.parts.backup?.size === 'far',
      move: ({ plan }) => basics(plan),
    },
    {
      id: 'managed',
      text: L('Raise the load to 1,500 and let somebody else run the database.', 'Tăng tải lên 1.500 và để người khác vận hành database.'),
      hint: hint(
        'Add {db} from {tabParts} and give it 8 vCPU in {tabPart}. RDS brings patches, backups and a failover you can switch on later. The errors do not stop yet. But as long as the database lives on the instance, you can neither replace the instance nor add a second one.',
        'Thêm {db} từ {tabParts} và cho nó 8 vCPU trong {tabPart}. RDS lo sẵn vá lỗi, sao lưu và failover mà bạn có thể bật sau. Lỗi chưa hết ngay. Nhưng chừng nào database còn nằm trên instance, bạn không thể thay instance, cũng không thể thêm cái thứ hai.',
      ),
      done: ({ plan, world }) => has(plan, 'db') && world.rps >= 1500,
      move: (bench) => under(bench, 1500, managed(bench.plan)),
    },
    {
      id: 'zones',
      text: L('Carry 1,500 without errors with at least two instances that stand in different zones.', 'Chịu được 1.500 mà không lỗi, với ít nhất hai instance đứng ở hai zone khác nhau.'),
      hint: hint(
        'Set {zones} to 2, and {count} of the application servers to 2. Then add {lb}. The Application Load Balancer lives in every zone, so there is no second one to buy and no pair to set up. A zone is one or more data centres with their own power, many kilometres from the next.',
        'Đặt {zones} thành 2 và {count} của máy ứng dụng thành 2. Rồi thêm {lb}. Application Load Balancer có mặt ở mọi zone, nên không phải mua cái thứ hai, cũng không phải dựng cặp. Một zone là một hoặc nhiều trung tâm dữ liệu có nguồn điện riêng, cách zone kế bên nhiều kilômét.',
      ),
      done: (bench) => carries(bench, 1500) && has(bench.plan, 'lb') && bench.plan.zones >= 2 && bench.world.working('app').length >= 2,
      move: (bench) => under(bench, 1500, zones(bench.plan)),
    },
    {
      id: 'egress',
      text: L('Look at the bill for 1,500 requests per second. Sending data out costs more than all servers together. Bring storage, traffic and CDN below $2,000 a month.', 'Xem hoá đơn ở mức 1.500 request mỗi giây. Gửi dữ liệu ra ngoài tốn hơn mọi máy chủ cộng lại. Hãy đưa kho file, dữ liệu và CDN xuống dưới 2.000 USD mỗi tháng.'),
      hint: hint(
        'Open {tabCost}. Every gigabyte that leaves the cloud costs about 9 cents, and seven of ten requests are files. Add {storage} and {cdn}. Traffic from S3 to CloudFront is free, and CloudFront is cheaper per gigabyte. That also solves another problem: with two instances, uploaded images need one place that both can see.',
        'Mở {tabCost}. Mỗi gigabyte rời khỏi cloud tốn khoảng 9 cent, mà bảy trên mười request là file. Thêm {storage} và {cdn}. Dữ liệu từ S3 sang CloudFront không mất tiền, và CloudFront rẻ hơn tính trên mỗi gigabyte. Việc này giải quyết luôn một chuyện khác: có hai instance thì ảnh tải lên phải nằm ở nơi cả hai cùng thấy.',
      ),
      done: ({ plan }) => has(plan, 'storage') && deliveryBill(plan) <= 2000,
      move: ({ plan }) => delivered(plan),
    },
    {
      id: 'autoscaler',
      text: L('At noon 3,000 requests per second, at night almost none. Carry 3,000 without paying for the noon all night.', 'Buổi trưa 3.000 request mỗi giây, ban đêm gần như không có. Hãy chịu được 3.000 mà không phải trả tiền cho buổi trưa suốt cả đêm.'),
      hint: hint(
        'Open {app} in {tabPart}, let it scale by itself, and set {autoscaler} to 12. The group keeps the processors at about 60%. {count} is now the minimum that always runs. Raise the load and watch new instances start.',
        'Mở {app} trong {tabPart}, cho nó tự co giãn, rồi đặt {autoscaler} là 12. Nhóm này giữ bộ xử lý ở khoảng 60%. {count} bây giờ là mức tối thiểu luôn chạy. Hãy tăng tải và xem các instance mới khởi động.',
      ),
      done: (bench) => carries(bench, 3000) && bench.plan.parts.app.max !== undefined,
      move: (bench) => under(bench, 3000, scaling(bench.plan)),
    },
    {
      id: 'too-slow',
      text: L('Lan sends a push message, and 1,500 becomes 4,500 within one second. Choose the minimum so that the jump causes at most ten seconds of errors.', 'Lan gửi một thông báo đẩy, và 1.500 thành 4.500 chỉ trong một giây. Hãy chọn mức tối thiểu sao cho cú nhảy này gây lỗi nhiều nhất mười giây.'),
      hint: hint(
        'Try it: set the load to 1,500, wait half a minute until the group has become small, then go to 4,500. A new instance needs two minutes, and in these two minutes only what is already running helps. Raise {count} of the application servers to 5. The minimum is what you pay for day and night, so it is a decision about money.',
        'Hãy thử: đặt tải 1.500, chờ chừng nửa phút cho nhóm máy thu nhỏ lại, rồi nhảy lên 4.500. Một instance mới cần hai phút, và trong hai phút đó chỉ những máy đang chạy sẵn mới giúp được. Tăng {count} của máy ứng dụng lên 5. Mức tối thiểu là phần bạn trả tiền cả ngày lẫn đêm, nên đây là một quyết định về tiền.',
      ),
      done: ({ plan }) => plan.parts.app.max !== undefined && surgeFor(plan, 1500, 4500) <= 10,
      move: ({ plan }) => ready(plan),
    },
    {
      id: 'multi-az',
      text: L('Break the database under load. Orders have to work again within a minute.', 'Làm hỏng database khi đang có tải. Đặt hàng phải chạy lại trong vòng một phút.'),
      hint: hint(
        'Open {db} in {tabPart} and switch on {standby}. That is Multi-AZ: a copy in the other zone that gets every write at the same moment and is not there for reading. Then press {breakMachine}. The price of the database doubles.',
        'Mở {db} trong {tabPart} và bật {standby}. Đó là Multi-AZ: một bản sao ở zone kia, nhận mọi thao tác ghi cùng lúc và không dùng để đọc. Rồi bấm {breakMachine}. Tiền database sẽ tăng gấp đôi.',
      ),
      done: (bench) => survived(bench, { kind: 'machine', part: 'db' }, { after: 35, bad: 60 }),
      move: (bench) => rehearse(bench, standby(bench.plan), 4500, { kind: 'machine', part: 'db' }),
    },
    {
      id: 'cache',
      text: L('Raise the load to 6,000. More instances do not help any more. Put a cache where the reads are.', 'Tăng tải lên 6.000. Thêm instance không còn giúp được nữa. Hãy đặt cache vào chỗ có nhiều lượt đọc.'),
      hint: hint(
        'The database is at 113%, and every new instance only asks it more questions. Add {cache} with {standby}. Nine of ten reads end there. The next larger database class would also carry this load, at almost four times the price, and only until the next time.',
        'Database đang ở 113%, và mỗi instance mới chỉ hỏi nó thêm nhiều câu hơn. Thêm {cache} có {standby}. Chín trên mười lượt đọc dừng ở đó. Class database lớn hơn kế tiếp cũng gánh được mức này, nhưng giá gần gấp bốn, và rồi lần sau lại đầy.',
      ),
      done: (bench) => carries(bench, 6000) && has(bench.plan, 'cache'),
      move: (bench) => under(bench, 6000, cached(bench.plan)),
    },
    {
      id: 'search',
      text: L('At 6,000, bring the processor of the database below 40%.', 'Ở mức 6.000, đưa bộ xử lý của database xuống dưới 40%.'),
      hint: hint(
        'It is still at 88%. Three of a hundred requests are searches, and each of them costs the database as much as twenty reads. Add {search} with a {count} of 3, one node for each zone you may have later. {replica} would take the searches away from the primary, too.',
        'Nó vẫn đang ở 88%. Ba trên một trăm request là tìm kiếm, và mỗi lượt tốn của database bằng hai mươi lượt đọc. Thêm {search} với {count} là 3, mỗi zone sau này một node. {replica} cũng gánh được phần tìm kiếm thay cho primary.',
      ),
      done: (bench) => carries(bench, 6000) && has(bench.plan, 'db') && sqlUse(bench.plan, bench.world.rps) <= 0.4,
      move: (bench) => under(bench, 6000, searching(bench.plan)),
    },
    {
      id: 'queue',
      text: L('An order takes almost half a second. Get 95 of 100 answers below 250 ms.', 'Đặt một đơn mất gần nửa giây. Hãy để 95 trên 100 câu trả lời nhanh hơn 250 ms.'),
      hint: hint(
        'Mail and invoice do not have to be finished before the customer gets an answer. Add {queue}, here SQS, and {worker}. Let the workers scale by themselves as well, up to 8. A message can arrive twice, so a worker must not send the same invoice twice.',
        'Email và hoá đơn không cần xong trước khi khách nhận câu trả lời. Thêm {queue}, ở đây là SQS, và {worker}. Cho worker tự co giãn luôn, tối đa 8. Một thông điệp có thể tới hai lần, nên worker không được gửi cùng một hoá đơn hai lần.',
      ),
      done: (bench) => carries(bench, 6000) && bench.world.flow.p95 <= 250,
      move: (bench) => under(bench, 6000, queued(bench.plan)),
    },
    {
      id: 'zone',
      text: L('Lose zone A at 6,000 requests per second, and have at most one minute of errors.', 'Mất zone A ở mức 6.000 request mỗi giây, và chỉ được lỗi nhiều nhất một phút.'),
      hint: hint(
        'Press {loseZone} in {tabReview}. With two zones half of the instances are gone, and the group needs two minutes to replace them. Set {zones} to 3: then only a third is gone, and the rest runs at 90% until help arrives. The price is on the bill as data between zones, one cent per gigabyte in each direction.',
        'Bấm {loseZone} trong {tabReview}. Có hai zone thì mất một nửa số instance, và nhóm máy cần hai phút để bù lại. Đặt {zones} thành 3: khi đó chỉ mất một phần ba, phần còn lại chạy ở mức 90% cho tới khi có máy mới. Cái giá nằm trên hoá đơn, ở dòng dữ liệu giữa các zone: mỗi gigabyte một cent cho mỗi chiều.',
      ),
      done: (bench) => bench.world.rps >= 6000 && survived(bench, { kind: 'zone' }, { after: 45, bad: 60 }),
      move: (bench) => rehearse(bench, three(bench.plan), 6000, { kind: 'zone' }),
    },
    {
      id: 'bots',
      text: L('A flood of 7,500 bots per second searches for nonsense. The autoscaler would gladly start servers for them. Let the bots in at 6,000 and keep the errors away.', 'Một làn sóng 7.500 bot mỗi giây tìm kiếm những thứ vô nghĩa. Autoscaler sẽ vui vẻ khởi động máy cho chúng. Hãy cho bot vào ở mức 6.000 mà khách vẫn không gặp lỗi.'),
      hint: hint(
        'Set {bots} below the picture and watch how many instances start. Add {waf}, attached to CloudFront, so that a bot is stopped at the edge. It lets about 3 of 100 through and is paid by the million requests.',
        'Đặt {bots} ở dưới sơ đồ và xem bao nhiêu instance khởi động. Thêm {waf}, gắn vào CloudFront, để chặn bot ngay ở rìa mạng. Nó để lọt khoảng 3 trên 100, và tính tiền theo triệu request.',
      ),
      done: ({ plan, world }) => world.bots > 0 && world.rps >= 6000 && world.flow.errors <= 0.01 && flow(plan, { rps: 6000, bots: 7500 }).errors <= 0.01,
      move: (bench) => under(bench, 6000, guarded(bench.plan), 7500),
    },
    {
      id: 'connections',
      text: L('Raise the load to 20,000 and give the autoscaler room. Then deal with what the many new instances do to the database.', 'Tăng tải lên 20.000 và cho autoscaler đủ chỗ. Rồi xử lý điều mà rất nhiều instance mới gây ra cho database.'),
      hint: hint(
        'Send the {bots} away again. Allow the application 40 instances and the workers 18, then set the load to 20,000. Now {tabReview} says that the application may open more connections than the database accepts. Its processor still has room, but it refuses: too many clients already. Add {pooler}, here RDS Proxy. It lets all instances share a few connections. Paying for a much larger database only for its connection limit would work as well.',
        'Tắt {bots} đi. Cho phép ứng dụng tới 40 instance, worker tới 18, rồi đặt tải lên 20.000. Lúc này {tabReview} báo rằng ứng dụng có thể mở nhiều kết nối hơn mức database chấp nhận. Bộ xử lý của nó vẫn còn dư, nhưng nó từ chối: too many clients already. Thêm {pooler}, ở đây là RDS Proxy, để mọi instance dùng chung vài kết nối. Trả tiền cho một database lớn hơn nhiều chỉ để có thêm kết nối thì cũng được.',
      ),
      done: (bench) => carries(bench, 20_000),
      move: (bench) => under(bench, 20_000, pooled(bench.plan)),
    },
    {
      id: 'gateway',
      text: L('One place for tokens and limits per client, for less than $1,000 a month at 20,000 requests per second.', 'Một nơi duy nhất để kiểm tra token và giới hạn từng client, với giá dưới 1.000 USD mỗi tháng ở mức 20.000 request mỗi giây.'),
      hint: hint(
        'Add {gateway}, compare the two sizes and look at {tabCost}. “API Gateway, paid per request” costs about $5,700 a month here, and it ends at 10,000 requests per second for the whole account. “Kong on m7g.xlarge” with a {count} of 3 costs $357, and you have to update it yourself. With little traffic the answer is the other way round.',
        'Thêm {gateway}, so sánh hai cỡ và xem {tabCost}. “API Gateway, trả theo request” tốn khoảng 5.700 USD mỗi tháng ở mức này, và hết mức ở 10.000 request mỗi giây cho cả tài khoản. “Kong trên m7g.xlarge” với {count} là 3 tốn 357 USD, đổi lại bạn phải tự cập nhật nó. Khi ít request thì câu trả lời ngược lại.',
      ),
      done: ({ plan }) => has(plan, 'gateway') && gatewayBill(plan) <= 1000 && flow(plan, { rps: 20_000 }).errors <= 0.001,
      move: (bench) => under(bench, 20_000, polite(bench.plan)),
    },
    {
      id: 'team',
      text: L('Leave nothing red or yellow in the review at 20,000, and let machines replace each other faster than in two minutes.', 'Ở mức 20.000, không để lại mục đỏ hay vàng nào trong phần rà soát, và để máy thay nhau nhanh hơn hai phút.'),
      hint: hint(
        'Read {tabReview}. {monitoring} and {access} are still missing, and {secrets} and {cicd} belong to them. {cluster}, here EKS, starts a container on a warm node in about a minute instead of two for a new instance.',
        'Đọc {tabReview}. Còn thiếu {monitoring} và {access}, đi cùng với chúng là {secrets} và {cicd}. {cluster}, ở đây là EKS, khởi động một container trên node có sẵn trong khoảng một phút, thay vì hai phút cho một instance mới.',
      ),
      done: ({ plan }) => findings(plan, 20_000, ['bad', 'warn']).length === 0 && has(plan, 'cluster') && has(plan, 'cicd') && has(plan, 'secrets'),
      move: (bench) => under(bench, 20_000, operated(bench.plan)),
    },
    {
      id: 'evening',
      text: L('The evening of the big sale: lose zone A at 20,000 requests per second, be back at full speed within two minutes, and pay at most $32,000 a month for all of it.', 'Buổi tối khuyến mãi lớn: mất zone A ở mức 20.000 request mỗi giây, trong hai phút phải nhanh như cũ, và cả hệ thống tốn nhiều nhất 32.000 USD mỗi tháng.'),
      hint: hint(
        'Press {loseZone} in {tabReview} and look at the answer times, not only at the errors. A third of every group is missing, and the autoscaler only refills the application and the workers. {search} has no autoscaler: three nodes at 75% leave two that are too few, so set its {count} to 5. Then open {tabCost}: the largest line is the CDN, not the servers.',
        'Bấm {loseZone} trong {tabReview} rồi xem cả thời gian trả lời, đừng chỉ nhìn số lỗi. Nhóm nào cũng mất một phần ba, mà autoscaler chỉ bù cho ứng dụng và worker. {search} không có autoscaler: ba node đang chạy 75%, còn lại hai node là quá ít, nên hãy đặt {count} của nó thành 5. Rồi mở {tabCost}: dòng lớn nhất là CDN, không phải máy chủ.',
      ),
      done: (bench) =>
        carries(bench, 20_000) &&
        survived(bench, { kind: 'zone' }, { after: 45, bad: 120 }) &&
        drillFor(bench.plan, { kind: 'zone' }, 20_000, 120).recovered &&
        costFor(bench.plan, 20_000).monthly <= 32_000 &&
        findings(bench.plan, 20_000, ['bad', 'warn']).length === 0,
      move: (bench) => rehearse(bench, enough(bench.plan), 20_000, { kind: 'zone' }),
    },
  ],
};
