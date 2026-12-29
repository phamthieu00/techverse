import { L } from '@techverse/i18n';
import { flow } from '../engine/flow';
import { has, type Plan } from '../model/plan';
import { startPlan } from '../model/stages';
import { singlePoints } from '../engine/review';
import { carries, ensure, findings, hint, part, rehearse, sqlUse, survived, twin, under } from './helpers';
import { drillFor, limitFor, type Job } from './types';

/** What the design has after the step of that name. Each `move` lays out all of it, whatever the learner did before. */
const basics = (plan: Plan) => ensure(plan, { firewall: part('s'), backup: part('far') });
const images = (plan: Plan) => ensure(basics(plan), { cdn: part('s') });
const ownMachine = (plan: Plan) => ensure(images(plan), { db: part('s') });
const servers = (plan: Plan, count: number) => ensure(ownMachine(plan), { lb: part('s'), storage: part('s'), app: part('s', count) });
const cached = (plan: Plan) => ensure(servers(plan, 3), { cache: part('s') });
const searching = (plan: Plan) => ensure(cached(plan), { search: part('s', 2) });
const queued = (plan: Plan) => ensure(searching(plan), { queue: part('s'), worker: part('s', 2) });
const leased = (plan: Plan) => ensure(queued(plan), { line: part('s') });
const doors = (plan: Plan) => ensure(leased(plan), { line: part('s', 2), firewall: part('s', 2), lb: part('s', 2) });
const standby = (plan: Plan) => ensure(doors(plan), { db: twin('s') });
const rooms = (plan: Plan) => ensure(standby(plan), { cache: twin('s'), app: part('s', 5) }, 3);
const powered = (plan: Plan) => ensure(rooms(plan), { power: part('generator') });
const guarded = (plan: Plan) => ensure(powered(plan), { waf: part('s') });
const polite = (plan: Plan) => ensure(guarded(plan), { gateway: part('s', 2) });
const operated = (plan: Plan) => ensure(polite(plan), { monitoring: part('s'), access: part('s'), secrets: part('s'), cicd: part('s'), cluster: part('s') });
const country = (plan: Plan) => ensure(operated(plan), { app: part('s', 12), worker: part('s', 3), search: part('s', 3), pooler: part('s') });

export const buildOnPremises: Job = {
  id: 'build-on-premises',
  scored: false,
  mode: 'steps',
  start: startPlan('onprem'),
  sides: ['onprem'],
  rps: 300,
  brief: L(
    'Paper Boat sells notebooks and pens from one server in a small room behind the office. Lan runs the shop, you run the machine. She has plans: more towns, television, one day the whole country. Start with this one server and add a part only when you can see why it is needed. In the end the system carries 20,000 requests per second and keeps selling when a whole room is lost.',
    'Paper Boat bán sổ và bút từ một máy chủ đặt trong căn phòng nhỏ phía sau văn phòng. Lan lo việc bán hàng, bạn lo cái máy. Cô ấy có nhiều dự định: thêm tỉnh, lên tivi, một ngày nào đó là cả nước. Hãy bắt đầu từ chính máy này, và chỉ thêm một thành phần khi bạn thấy rõ vì sao cần nó. Đến cuối, hệ thống chịu được 20.000 request mỗi giây và vẫn bán hàng khi mất cả một phòng máy.',
  ),
  debrief: L(
    'Every part came because something was full or stood alone, and each time the narrow place moved: line, processor, database, line again. What you own is cheap per request and slow to change. A leased line takes 60 days, a generator 90, so on this side you build for the load of next year. And two of everything is not enough where machines have to vote: that takes a third room.',
    'Thành phần nào cũng xuất hiện vì có thứ đã đầy hoặc đang đứng một mình, và lần nào chỗ hẹp cũng dời đi: đường truyền, bộ xử lý, database, rồi lại đường truyền. Thứ bạn sở hữu thì rẻ tính trên mỗi request nhưng chậm thay đổi. Kênh thuê riêng mất 60 ngày, máy phát mất 90 ngày, nên ở phía này bạn phải xây cho mức tải của năm sau. Và ở chỗ các máy phải bỏ phiếu thì mỗi thứ hai cái vẫn chưa đủ: cần tới phòng thứ ba.',
  ),
  objectives: [
    {
      id: 'first-limit',
      text: L('Raise the load until customers get errors, and find out what gives way first.', 'Tăng tải cho tới khi khách gặp lỗi, và xem thứ gì chịu thua trước.'),
      hint: hint(
        'Below the picture, move {load} past 1,230 requests per second, or press {findLimit}. The server is not the problem, its processor still has a quarter to spare. Every image leaves through the line of the office, and its 200 Mbps are full.',
        'Dưới sơ đồ, kéo {load} qua mức 1.230 request mỗi giây, hoặc bấm {findLimit}. Máy chủ không phải là vấn đề, bộ xử lý vẫn còn dư một phần tư. Mọi tấm ảnh đều đi ra bằng đường truyền của văn phòng, và 200 Mbps đã đầy.',
      ),
      done: ({ world }) => world.flow.errors > 0.01,
      move: (bench) => under(bench, Math.max(1500, Math.ceil((limitFor(bench.plan).rps * 1.1) / 500) * 500), bench.plan),
    },
    {
      id: 'first-day',
      text: L('Before you go on: fix the two red findings that have nothing to do with the load.', 'Trước khi đi tiếp: xử lý hai mục màu đỏ không liên quan gì tới tải.'),
      hint: hint(
        'They are in {tabReview}: no backup and no firewall. Add both from {tabParts}. Then open the backup in {tabPart} and choose the size “With a copy elsewhere”, because a copy in the same room burns together with the room.',
        'Chúng nằm trong {tabReview}: chưa có sao lưu và chưa có tường lửa. Thêm cả hai từ {tabParts}. Sau đó mở phần sao lưu trong {tabPart} và chọn cỡ “Có thêm bản ở nơi khác”, vì bản nằm cùng phòng sẽ cháy cùng căn phòng.',
      ),
      done: ({ plan }) => has(plan, 'firewall') && plan.parts.backup?.size === 'far',
      move: ({ plan }) => basics(plan),
    },
    {
      id: 'images',
      text: L('Carry 1,500 requests per second without errors.', 'Chịu được 1.500 request mỗi giây mà không lỗi.'),
      hint: hint(
        'Seven of ten requests are images, scripts and styles, and they fill the line. Add {cdn} from {tabParts}: it answers 95 of 100 of them from its own copies and works within two days. A leased line would help as well, but takes 60 days.',
        'Bảy trên mười request là ảnh, script và style, chính chúng làm đầy đường truyền. Thêm {cdn} từ {tabParts}: nó tự trả lời 95 trên 100 request loại này và chạy được sau hai ngày. Kênh thuê riêng cũng giải quyết được, nhưng mất 60 ngày.',
      ),
      done: (bench) => carries(bench, 1500),
      move: (bench) => under(bench, 1500, images(bench.plan)),
    },
    {
      id: 'own-machine',
      text: L('Raise the load to 3,000. The processor is full now. Give the database a machine of its own.', 'Tăng tải lên 3.000. Giờ thì bộ xử lý đã đầy. Hãy cho database một máy riêng.'),
      hint: hint(
        'Add {db} from {tabParts}. The errors do not stop yet, but this has to come first: application and database fight for the same 16 cores, and a second application server would bring a second database with other orders in it.',
        'Thêm {db} từ {tabParts}. Lỗi chưa hết ngay, nhưng việc này phải làm trước: ứng dụng và database đang giành nhau 16 nhân, và thêm máy ứng dụng thứ hai lúc này là thêm một database thứ hai với những đơn hàng khác.',
      ),
      done: ({ plan, world }) => has(plan, 'db') && world.rps >= 3000,
      move: (bench) => under(bench, 3000, ownMachine(bench.plan)),
    },
    {
      id: 'second-server',
      text: L('Spread the 3,000 requests over at least two application servers that share their uploaded files.', 'Chia 3.000 request cho ít nhất hai máy ứng dụng dùng chung kho file tải lên.'),
      hint: hint(
        'Set {count} of the application servers to 2 in {tabPart} and look at the picture: the second one has nothing to do. Add {lb}, which gives each of them a share. Then {storage}, because an image that customer A uploads to server 1 does not exist on server 2.',
        'Trong {tabPart}, đặt {count} của máy ứng dụng thành 2 rồi nhìn sơ đồ: máy thứ hai không có việc gì làm. Thêm {lb} để chia việc cho cả hai. Rồi thêm {storage}, vì tấm ảnh khách A tải lên máy 1 không hề có trên máy 2.',
      ),
      done: (bench) => carries(bench, 3000) && has(bench.plan, 'lb') && has(bench.plan, 'storage') && bench.plan.parts.app.count >= 2,
      move: (bench) => under(bench, 3000, servers(bench.plan, 2)),
    },
    {
      id: 'one-dies',
      text: L('Under this load, break an application server. No customer may notice.', 'Với mức tải này, làm hỏng một máy ứng dụng. Không khách nào được nhận ra.'),
      hint: hint(
        'Two servers at 73% are no reserve: when one dies, the other would need 146%. Count what is left after a loss, not what you have. Set {count} to 3, then press {breakMachine} in {tabPart} and wait a little.',
        'Hai máy chạy 73% thì không có dự phòng: một máy chết là máy kia phải gánh 146%. Hãy đếm số máy còn lại sau khi mất, đừng đếm số máy đang có. Đặt {count} thành 3, rồi bấm {breakMachine} trong {tabPart} và chờ một lát.',
      ),
      done: (bench) => bench.world.rps >= 3000 && survived(bench, { kind: 'machine', part: 'app' }, { after: 20, bad: 0 }),
      move: (bench) => rehearse(bench, servers(bench.plan, 3), 3000, { kind: 'machine', part: 'app' }),
    },
    {
      id: 'cache',
      text: L('Raise the load to 6,000 and stop working out the same pages again and again.', 'Tăng tải lên 6.000 và thôi tính đi tính lại những trang giống hệt nhau.'),
      hint: hint(
        'Three servers are at 98% now, and most of that goes into pages that have not changed since yesterday. Add {cache}. It answers nine of ten reads from memory: the servers fall to 76%, and the database has less to do as well.',
        'Ba máy chủ giờ đã tới 98%, phần lớn là để dựng những trang không đổi từ hôm qua. Thêm {cache}. Nó trả lời chín trên mười lượt đọc ngay từ bộ nhớ: máy chủ giảm còn 76%, và database cũng nhẹ việc hơn.',
      ),
      done: (bench) => carries(bench, 6000) && has(bench.plan, 'cache'),
      move: (bench) => under(bench, 6000, cached(bench.plan)),
    },
    {
      id: 'search',
      text: L('At 6,000, bring the processor of the database below 25%.', 'Ở mức 6.000, đưa bộ xử lý của database xuống dưới 25%.'),
      hint: hint(
        'The database is still at 44%, although hardly any reads reach it. The rest is search: three of a hundred requests, 30 ms each. Add {search} with a {count} of 2. A read replica or a larger database would also bring the number down, but both still search text the slow way.',
        'Database vẫn ở 44%, dù gần như không còn lượt đọc nào tới nó. Phần còn lại là tìm kiếm: ba trên một trăm request, mỗi lượt 30 ms. Thêm {search} với {count} là 2. Replica hay database lớn hơn cũng kéo con số xuống được, nhưng vẫn tìm văn bản theo cách chậm.',
      ),
      done: (bench) => carries(bench, 6000) && has(bench.plan, 'db') && sqlUse(bench.plan, bench.world.rps) <= 0.25,
      move: (bench) => under(bench, 6000, searching(bench.plan)),
    },
    {
      id: 'queue',
      text: L('An order takes almost half a second. Get 95 of 100 answers below 250 ms.', 'Đặt một đơn mất gần nửa giây. Hãy để 95 trên 100 câu trả lời nhanh hơn 250 ms.'),
      hint: hint(
        'The customer waits while the mail is sent and the invoice is drawn. Neither has to happen before the answer. Add {queue}, where such work can wait, and {worker}, which do it. Without workers the queue only grows.',
        'Khách phải chờ trong lúc email được gửi và hoá đơn được vẽ. Cả hai đều không cần xong trước khi trả lời. Thêm {queue} để những việc đó xếp hàng chờ, và {worker} để làm chúng. Không có worker thì hàng đợi chỉ dài ra.',
      ),
      done: (bench) => carries(bench, 6000) && bench.world.flow.p95 <= 250,
      move: (bench) => under(bench, 6000, queued(bench.plan)),
    },
    {
      id: 'line',
      text: L('Raise the load to 8,000. Something you have met before is full again. Carry it without errors.', 'Tăng tải lên 8.000. Một thứ bạn đã gặp lúc đầu lại đầy. Hãy chịu được mức này mà không lỗi.'),
      hint: hint(
        'The CDN took the images away, but every page and every order still leaves through the 200 Mbps of the office. Add {line}: “1 Gbps” is plenty for now. It takes 60 days, so in real life you would have ordered it long ago.',
        'CDN đã gánh phần ảnh, nhưng mọi trang và mọi đơn hàng vẫn đi ra bằng 200 Mbps của văn phòng. Thêm {line}: “1 Gbps” là dư cho lúc này. Phải chờ 60 ngày, nên ngoài đời bạn đã phải đặt từ lâu.',
      ),
      done: (bench) => carries(bench, 8000),
      move: (bench) => under(bench, 8000, leased(bench.plan)),
    },
    {
      id: 'doors',
      text: L('Line, firewall and load balancer each stand alone. Double all three, then break the active load balancer. At most five seconds may go wrong.', 'Đường truyền, tường lửa và load balancer đều đứng một mình. Nhân đôi cả ba, rồi làm hỏng load balancer đang chạy. Chỉ được lỗi nhiều nhất năm giây.'),
      hint: hint(
        'Set {count} to 2 for {line}, {firewall} and {lb}. The second of each pair waits. Then open {lb} in {tabPart} and press {breakMachine}: the other one takes over the shared address after about three seconds. Cut the line afterwards, too. That takes 40 seconds, because the routers of the whole world have to learn the new way.',
        'Đặt {count} thành 2 cho {line}, {firewall} và {lb}. Cái thứ hai trong mỗi cặp nằm chờ. Rồi mở {lb} trong {tabPart} và bấm {breakMachine}: máy kia nhận địa chỉ dùng chung sau khoảng ba giây. Sau đó thử cắt cả đường truyền. Việc này mất 40 giây, vì router trên khắp thế giới phải học lại đường đi.',
      ),
      done: (bench) => !singlePoints(bench.plan).some((id) => id === 'line' || id === 'firewall' || id === 'lb') && has(bench.plan, 'line') && (['lb', 'firewall'] as const).some((id) => survived(bench, { kind: 'machine', part: id }, { after: 15, bad: 5 })),
      move: (bench) => rehearse(bench, doors(bench.plan), 8000, { kind: 'machine', part: 'lb' }),
    },
    {
      id: 'primary',
      text: L('Break the database server under load. Orders have to work again within a minute.', 'Làm hỏng máy chủ database khi đang có tải. Đặt hàng phải chạy lại trong vòng một phút.'),
      hint: hint(
        'Alone it would be gone for hours, until somebody arrives with a spare part. Open {db} in {tabPart} and switch on {standby}. Then press {breakMachine}. Patroni waits until it is sure and appoints the copy after about 30 seconds.',
        'Nếu chỉ có một máy thì phải chờ hàng giờ, tới khi có người mang linh kiện đến. Mở {db} trong {tabPart} và bật {standby}. Rồi bấm {breakMachine}. Patroni đợi cho chắc rồi đưa bản sao lên thay sau khoảng 30 giây.',
      ),
      done: (bench) => survived(bench, { kind: 'machine', part: 'db' }, { after: 35, bad: 60 }),
      move: (bench) => rehearse(bench, standby(bench.plan), 8000, { kind: 'machine', part: 'db' }),
    },
    {
      id: 'room',
      text: L('Lose room A, with everything in it. Customers have to be served again within a minute.', 'Mất phòng máy A cùng mọi thứ trong đó. Khách phải được phục vụ trở lại trong vòng một phút.'),
      hint: hint(
        'Set {rooms} and press {loseRoom} in {tabReview}. Try it with two rooms first and read the {tabLog}: the copy of the database is alive, but nobody may appoint it, because most of the votes were in room A. With three rooms two always remain. The other servers also have to be enough: with three rooms, five application servers leave three. The cache needs {standby}, too.',
        'Đặt {rooms} rồi bấm {loseRoom} trong {tabReview}. Hãy thử với hai phòng trước và đọc {tabLog}: bản sao của database vẫn sống, nhưng không ai được phép đưa nó lên, vì đa số phiếu nằm ở phòng A. Có ba phòng thì lúc nào cũng còn hai. Số máy còn lại cũng phải đủ: với ba phòng, năm máy ứng dụng thì còn ba. Cache cũng cần {standby}.',
      ),
      done: (bench) => bench.world.rps >= 8000 && survived(bench, { kind: 'zone' }, { after: 45, bad: 60 }),
      move: (bench) => rehearse(bench, rooms(bench.plan), 8000, { kind: 'zone' }),
    },
    {
      id: 'power',
      text: L('Next week the street has no power for two hours. Be ready, so that no customer notices.', 'Tuần sau cả khu phố mất điện hai tiếng. Hãy chuẩn bị để không khách nào nhận ra.'),
      hint: hint(
        'Add {power} and compare the two sizes. Batteries last about 15 minutes, which is enough to start a generator and not enough for anything else. Choose “UPS and generator”, then try {cutPower} in {tabReview}.',
        'Thêm {power} và so sánh hai cỡ. Bộ lưu điện dùng được khoảng 15 phút, đủ để máy phát nổ máy và không đủ cho việc gì khác. Chọn “UPS và máy phát”, rồi thử {cutPower} trong {tabReview}.',
      ),
      done: ({ plan }) => drillFor(plan, { kind: 'mains' }, 6000, 7200).bad === 0,
      move: ({ plan }) => powered(plan),
    },
    {
      id: 'bots',
      text: L('A flood of 10,000 bots per second searches for nonsense. With 8,000 customers online, let bots in and keep the errors away.', 'Một làn sóng 10.000 bot mỗi giây tìm kiếm những thứ vô nghĩa. Trong lúc có 8.000 request của khách, hãy cho bot vào mà khách vẫn không gặp lỗi.'),
      hint: hint(
        'Set {bots} below the picture and watch the application servers. A bot never asks for the same page twice, so no cache helps. Add {waf}. It stands outside, in front of your line, and lets about 3 of 100 bots through.',
        'Đặt {bots} ở dưới sơ đồ rồi xem các máy ứng dụng. Bot không bao giờ hỏi cùng một trang hai lần, nên cache không giúp được. Thêm {waf}. Nó đứng bên ngoài, trước đường truyền của bạn, và chỉ để lọt khoảng 3 trên 100 bot.',
      ),
      done: ({ plan, world }) => world.bots > 0 && world.rps >= 8000 && world.flow.errors <= 0.01 && flow(plan, { rps: 8000, bots: 10_000 }).errors <= 0.01,
      move: (bench) => under(bench, 8000, guarded(bench.plan), 10_000),
    },
    {
      id: 'too-many',
      text: L('Load the system a quarter beyond its limit. Not everybody can be served, but those who are must have their page within two seconds.', 'Đẩy tải vượt giới hạn một phần tư. Không thể phục vụ hết mọi người, nhưng ai được phục vụ phải có trang trong vòng hai giây.'),
      hint: hint(
        '{findLimit} tells you where the limit is. Without protection every server works on requests of people who have already left, and everybody waits ten seconds. Add {gateway} with a {count} of 2. It answers what is too much at once with a 429, and the rest is fast. It also checks tokens, so the limit itself rises: raise the load again.',
        '{findLimit} cho biết giới hạn ở đâu. Không có lớp bảo vệ, máy nào cũng làm việc cho những người đã bỏ đi, và ai cũng phải chờ mười giây. Thêm {gateway} với {count} là 2. Nó trả ngay mã 429 cho phần dư, và phần còn lại thì nhanh. Nó còn kiểm tra token, nên bản thân giới hạn cũng tăng: hãy nâng tải thêm lần nữa.',
      ),
      done: ({ plan, world }) => limitFor(plan).rps > 0 && world.rps >= 1.25 * limitFor(plan).rps && world.flow.p95 <= 2000,
      move: (bench) => {
        const plan = polite(bench.plan);
        return under(bench, Math.ceil((limitFor(plan).rps * 1.3) / 1000) * 1000, plan);
      },
    },
    {
      id: 'team',
      text: L('So many machines, and only one of you. Add what a team needs to look after them, until the review has nothing red or yellow left for 8,000 requests per second.', 'Bao nhiêu là máy, mà bạn chỉ có một mình. Hãy thêm những gì một đội cần để trông coi chúng, tới khi phần rà soát không còn mục đỏ hay vàng nào ở mức 8.000 request mỗi giây.'),
      hint: hint(
        'Set the load back to 8,000 and read {tabReview}. {monitoring} tells you before a customer does, {access} is one guarded door for the team, {secrets} keeps the passwords. {cicd} and {cluster} release a new version on all servers and restart what has died.',
        'Đưa tải về 8.000 rồi đọc {tabReview}. {monitoring} báo cho bạn trước khi khách báo, {access} là một cánh cửa có canh gác cho cả đội, {secrets} giữ mật khẩu. {cicd} và {cluster} phát hành phiên bản mới lên mọi máy và khởi động lại thứ đã chết.',
      ),
      done: ({ plan }) => findings(plan, 8000, ['bad', 'warn']).length === 0 && has(plan, 'cluster') && has(plan, 'cicd') && has(plan, 'secrets'),
      move: (bench) => under(bench, 8000, operated(bench.plan)),
    },
    {
      id: 'country',
      text: L('The whole country: carry 20,000 requests per second, be back within two minutes after losing a room at that load, and leave nothing red or yellow in the review.', 'Cả nước: chịu được 20.000 request mỗi giây, mất một phòng máy ở mức tải đó thì trong hai phút phải phục vụ lại, và phần rà soát không còn mục đỏ hay vàng.'),
      hint: hint(
        'Set the load to 20,000 and read {tabReview}. No new kinds of parts, only more of them, with one exception: 12 servers may open more connections than the database accepts, and {pooler} shares a few among all. After room A is lost, a third of the servers is missing. Twelve application servers, three workers and three search nodes are enough. If the database gets warm, {replica} takes over the reads.',
        'Đặt tải lên 20.000 rồi đọc {tabReview}. Không có loại linh kiện nào mới, chỉ là nhiều hơn, trừ một thứ: 12 máy chủ có thể mở nhiều kết nối hơn mức database chấp nhận, và {pooler} chia vài kết nối cho tất cả dùng chung. Khi mất phòng A, một phần ba số máy biến mất. Mười hai máy ứng dụng, ba worker và ba node tìm kiếm là đủ. Nếu database bắt đầu nóng, {replica} sẽ gánh phần đọc.',
      ),
      done: (bench) => carries(bench, 20_000) && limitFor(bench.plan).rps >= 20_000 && drillFor(bench.plan, { kind: 'zone' }, 20_000, 120).recovered && findings(bench.plan, 20_000, ['bad', 'warn']).length === 0,
      move: (bench) => under(bench, 20_000, country(bench.plan)),
    },
  ],
};
