import { L, type LocalizedText } from '@techverse/i18n';
import { PARTS, sizeOf, specOf } from '../model/parts';
import { has, partsOf, type PartId, type Plan } from '../model/plan';
import { flow } from './flow';
import { isManaged } from './world';

/** What an experienced colleague would say after looking at a design. */
export interface Finding {
  id: string;
  /** The part to look at, which may still be missing. */
  part: PartId;
  /** `bad`: this will hurt. `warn`: a known risk. `info`: worth a thought. */
  tone: 'bad' | 'warn' | 'info';
  text: LocalizedText;
}

/** Parts whose loss customers notice at once. */
const VITAL: readonly PartId[] = ['line', 'firewall', 'lb', 'gateway', 'app', 'db'];

/** Parts of which one broken machine stops the shop. */
export function singlePoints(plan: Plan): PartId[] {
  return partsOf(plan).filter((id) => {
    const placed = plan.parts[id];
    const spec = specOf(plan.side, id);
    if (!placed || !spec || !VITAL.includes(id) || isManaged(plan, id)) return false;
    return spec.counting === 'shards' ? !placed.standby : placed.count < 2;
  });
}

/** Everything worth saying about a design under a load of `rps`, worst first. */
export function review(plan: Plan, rps: number): Finding[] {
  const found: Finding[] = [];
  const say = (tone: Finding['tone'], id: string, part: PartId, text: LocalizedText) => void found.push({ id, part, tone, text });
  const onprem = plan.side === 'onprem';
  const { app, db, worker } = plan.parts;
  const many = app.count > 1 || app.max !== undefined;
  const now = flow(plan, { rps });

  if (many && !has(plan, 'lb')) say('bad', 'idle', 'lb', L('Several application servers, but no load balancer: only the first one gets requests.', 'Có nhiều máy ứng dụng nhưng không có load balancer: chỉ máy đầu tiên nhận request.'));
  if (many && !db) say('bad', 'two-truths', 'db', L('Each application server has a database of its own, so each knows other orders. Move the database to its own machine first.', 'Mỗi máy ứng dụng có một database riêng, nên mỗi máy biết những đơn hàng khác nhau. Trước hết hãy tách database ra máy riêng.'));
  if (many && !has(plan, 'storage')) say('warn', 'uploads', 'storage', L('An uploaded image lies on the server that received it, and the other servers cannot find it.', 'Ảnh tải lên nằm trên máy đã nhận nó, các máy khác không tìm thấy.'));
  if (has(plan, 'queue') && !worker) say('bad', 'no-worker', 'worker', L('The queue fills up, and nobody takes anything out. No mail and no invoice is ever sent.', 'Hàng đợi cứ đầy lên mà không ai lấy ra. Không email, không hoá đơn nào được gửi đi.'));
  if (worker && !has(plan, 'queue')) say('bad', 'no-queue', 'queue', L('The workers have nothing to do, because there is no queue to take work from.', 'Worker không có việc, vì không có hàng đợi để lấy việc.'));
  if (now.jobs.in > now.jobs.out && worker && has(plan, 'queue')) say('warn', 'slow-worker', 'worker', L('Jobs arrive faster than the workers finish them. The queue grows without end.', 'Việc tới nhanh hơn worker làm. Hàng đợi sẽ dài ra mãi.'));

  for (const [id, { use, unit }] of Object.entries(now.uses) as [PartId, { use: number; unit: string }][]) {
    if (id === 'worker' || use < 0.8) continue;
    const percent = Math.min(999, Math.round(use * 100));
    if (id === 'db' && unit === 'connections') say(use > 1 ? 'bad' : 'warn', 'connections', 'pooler', L(`The application may open more connections than the database accepts (${percent}% of the limit). A pooler solves this.`, `Ứng dụng có thể mở nhiều kết nối hơn mức database chấp nhận (${percent}% giới hạn). Pooler giải quyết việc này.`));
    else say(use > 1 ? 'bad' : 'warn', `hot-${id}`, id, use > 1 ? L(`Overloaded: ${percent}% of what it can do.`, `Quá tải: ${percent}% khả năng của nó.`) : L(`Close to its limit: ${percent}%. Nothing may happen now.`, `Sát giới hạn: ${percent}%. Lúc này đừng để xảy ra chuyện gì.`));
  }

  for (const id of singlePoints(plan)) {
    say('warn', `single-${id}`, id, id === 'line' ? L('There is one line. When it is cut, the shop is gone.', 'Chỉ có một đường truyền. Đứt là cửa hàng biến mất.') : L(`Everything depends on one machine here: ${PARTS[id].name.en}.`, `Mọi thứ phụ thuộc vào một máy duy nhất ở đây: ${PARTS[id].name.vi}.`));
  }
  if (!db) say('info', 'same-box', 'db', L('Application and database share one machine. That is fine for a start, and both will fail together.', 'Ứng dụng và database dùng chung một máy. Lúc mới bắt đầu thì ổn, và cả hai sẽ cùng hỏng một lúc.'));

  if (!has(plan, 'backup')) say('bad', 'no-backup', 'backup', L('There is no backup. One wrong command, and the orders are gone for good.', 'Không có sao lưu. Một lệnh sai là đơn hàng mất vĩnh viễn.'));
  else if (sizeOf(plan, 'backup').id === 'near') say('warn', 'near-backup', 'backup', L('The backup is in the same place as the original. Fire, or a stolen account, takes both.', 'Bản sao lưu nằm cùng chỗ với bản gốc. Hoả hoạn, hoặc một tài khoản bị chiếm, sẽ lấy đi cả hai.'));
  if (!has(plan, 'firewall')) say('bad', 'no-firewall', 'firewall', L('Nothing decides who may reach which machine.', 'Không có gì quyết định ai được tới máy nào.'));
  if (!has(plan, 'monitoring')) say('warn', 'blind', 'monitoring', L('Nobody is told when something breaks. Customers will call.', 'Có gì hỏng cũng không ai được báo. Khách sẽ gọi điện.'));
  if (!has(plan, 'secrets')) say('info', 'secrets', 'secrets', L('Where do the passwords live? A file on each server is hard to change and easy to lose.', 'Mật khẩu đang nằm ở đâu? Một file trên từng máy chủ thì khó đổi mà dễ lộ.'));
  if (!has(plan, 'access')) say('warn', 'open-door', 'access', L('How does the team get in? An SSH port that is open to the world is tried by strangers every minute.', 'Đội vận hành vào bằng cách nào? Cổng SSH mở ra cả thế giới thì phút nào cũng có người lạ dò thử.'));
  if (many && !has(plan, 'cicd')) say('info', 'by-hand', 'cicd', L('With several servers, a release by hand forgets one sooner or later.', 'Có nhiều máy chủ mà phát hành bằng tay thì sớm muộn cũng sót một máy.'));
  if (rps >= 2000 && !has(plan, 'waf')) say('warn', 'bots', 'waf', L('A shop of this size is found by bots. Without protection your servers work for them.', 'Cửa hàng cỡ này sẽ bị bot tìm tới. Không có lớp bảo vệ, máy chủ của bạn làm việc cho chúng.'));
  if (rps >= 1000 && !has(plan, 'cdn')) say('info', 'far-images', 'cdn', L('Seven of ten requests are files that never change. A CDN would answer them.', 'Bảy trên mười request là những file không bao giờ đổi. CDN có thể trả lời thay.'));

  if (onprem && !has(plan, 'power')) say('warn', 'dark', 'power', L('When the street goes dark, so does the shop.', 'Khu phố mất điện là cửa hàng tắt theo.'));
  if (plan.zones === 1 && rps >= 1000) say('warn', 'one-zone', 'app', onprem ? L('Everything stands in one room: one fire alarm, one air conditioner.', 'Mọi thứ nằm trong một phòng: một chuông báo cháy, một máy điều hoà.') : L('Everything stands in one zone. A second one costs little, because you spread what you have.', 'Mọi thứ nằm trong một zone. Thêm zone thứ hai không tốn mấy, vì bạn chỉ rải ra những gì đang có.'));
  if (onprem && plan.zones === 2) say('info', 'two-rooms', 'db', L('With two rooms, one of them holds the majority of the votes. If that one is lost, nothing takes over by itself. A small third room is enough for the deciding vote.', 'Có hai phòng thì một phòng giữ đa số phiếu. Mất đúng phòng đó thì không gì tự tiếp quản được. Chỉ cần một phòng thứ ba nhỏ để giữ lá phiếu quyết định.'));
  if (!onprem && app.max === undefined && rps >= 500) say('info', 'night-shift', 'app', L('The same number of servers runs day and night. An autoscaler pays for the busy hours only.', 'Ngày đêm vẫn chạy cùng một số máy. Có autoscaler thì chỉ trả tiền cho giờ đông khách.'));
  if (rps >= 20_000 && !has(plan, 'dr')) say('info', 'one-site', 'dr', onprem ? L('What happens when the whole building is lost? Decide it now, not on that day.', 'Mất cả toà nhà thì sao? Hãy quyết định từ bây giờ, đừng để tới hôm đó.') : L('What happens when the whole region fails? Decide it now, not on that day.', 'Cả region sập thì sao? Hãy quyết định từ bây giờ, đừng để tới hôm đó.'));

  const order = { bad: 0, warn: 1, info: 2 };
  return found.sort((a, b) => order[a.tone] - order[b.tone]);
}
