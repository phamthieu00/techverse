import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { coveredByVerification, DOMAIN, exposedHours, type RecordType } from './dangling';

/**
 * Lab: a policy for retiring things, and a watch for the day somebody ignores
 * the policy. One set of rules is tried against a whole year: three planned
 * retirements, three things deleted behind everyone's back, and a weekly
 * redeployment that only looks like a deletion.
 */

type Order = 'resource-first' | 'record-first';
type Source = 'spreadsheet' | 'zone' | 'zone-ct';
type Reaction = 'monthly-report' | 'ticket' | 'auto-delete';

interface Settings {
  order: Order;
  gap: number;
  source: Source;
  interval: number;
  reaction: Reaction;
  verified: boolean;
}

function read(config: LabConfig): Settings {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  return {
    order: pick(config.order, ['resource-first', 'record-first'], 'resource-first'),
    gap: Number(config.gap),
    source: pick(config.source, ['spreadsheet', 'zone', 'zone-ct'], 'spreadsheet'),
    interval: Math.max(1, Number(config.interval)),
    reaction: pick(config.reaction, ['monthly-report', 'ticket', 'auto-delete'], 'monthly-report'),
    verified: config.verified === true,
  };
}

/** Hours between a finding and the moment the record is gone. */
const REACTION_HOURS: Record<Reaction, number> = { 'monthly-report': 360, ticket: 4, 'auto-delete': 0 };

/** Paperboat stops paying for a retired resource after this long, whatever the policy says. */
export const IDLE_LIMIT = 168;
/** More tickets than one every two weeks, and people start closing them unread. */
export const ALARM_LIMIT = 26;
export const REDEPLOY = { perYear: 52, hours: 3, name: `shop.${DOMAIN}` } as const;

interface Planned {
  id: string;
  name: string;
  type: RecordType;
  ttl: number;
  target: LocalizedText;
}

const PLANNED: Planned[] = [
  { id: 'old-api', name: `old-api.${DOMAIN}`, type: 'A', ttl: 1, target: L('a rented public address', 'một địa chỉ công khai đi thuê') },
  { id: 'summer', name: `summer.${DOMAIN}`, type: 'CNAME', ttl: 4, target: L('a storage bucket that serves a website', 'một bucket lưu trữ phục vụ website') },
  { id: 'fair', name: `fair.${DOMAIN}`, type: 'NS', ttl: 48, target: L('a hosted zone at a DNS provider', 'một hosted zone ở nhà cung cấp DNS') },
];

interface Accident {
  id: string;
  name: string;
  what: LocalizedText;
  /** Hours until somebody else holds the target. */
  claimedAfter: number;
  /** The provider can ask for proof of domain ownership. */
  canVerify: boolean;
  /** Whether the record is in Paperboat's own zone, or in one it delegated to an agency. */
  inOwnZone: boolean;
}

const ACCIDENTS: Accident[] = [
  { id: 'status', name: `status.${DOMAIN}`, what: L('A site at the hosting provider is deleted from the console. Bots watch that provider for released names.', 'Một site ở nhà cung cấp hosting bị xoá từ bảng điều khiển. Có bot canh sẵn những cái tên vừa được nhả ra ở đó.'), claimedAfter: 1, canVerify: true, inOwnZone: true },
  { id: 'demo', name: `demo.${DOMAIN}`, what: L('A virtual machine is deleted, and its address goes back to the pool of the cloud provider.', 'Một máy ảo bị xoá, và địa chỉ của nó quay về kho địa chỉ của nhà cung cấp cloud.'), claimedAfter: 30, canVerify: false, inOwnZone: true },
  { id: 'tickets', name: `tickets.events.${DOMAIN}`, what: L('An agency deletes a storage bucket. The record is in the zone events, which Paperboat delegated to the agency.', 'Một agency xoá bucket lưu trữ. Bản ghi nằm trong zone events mà Paperboat đã uỷ quyền cho agency đó.'), claimedAfter: 30, canVerify: false, inOwnZone: false },
];

export interface AccidentResult {
  id: string;
  outcome: 'refused' | 'cleaned' | 'taken';
  /** Worst case, in hours. Infinity when nothing looks there. */
  removedAfter: number;
}

export interface YearResult {
  planned: { id: string; exposed: number }[];
  accidents: AccidentResult[];
  alarms: number;
  shopDeleted: boolean;
  idleHours: number;
}

export function judgeYear(config: LabConfig): YearResult {
  const settings = read(config);
  const watched = (accident: Accident) => (settings.source === 'zone-ct' ? true : settings.source === 'zone' && accident.inOwnZone);
  const watching = settings.source !== 'spreadsheet';
  return {
    planned: PLANNED.map((entry) => ({ id: entry.id, exposed: exposedHours(settings.order, settings.gap, entry.ttl) })),
    accidents: ACCIDENTS.map((accident) => {
      const removedAfter = watched(accident) ? settings.interval + REACTION_HOURS[settings.reaction] : Infinity;
      if (accident.canVerify && coveredByVerification(accident.name, settings.verified ? DOMAIN : undefined)) return { id: accident.id, outcome: 'refused', removedAfter };
      return { id: accident.id, outcome: removedAfter <= accident.claimedAfter ? 'cleaned' : 'taken', removedAfter };
    }),
    alarms: watching ? Math.round((REDEPLOY.perYear * REDEPLOY.hours) / settings.interval) : 0,
    // Over a year of weekly redeployments, at least one check lands in the gap.
    shopDeleted: watching && settings.reaction === 'auto-delete',
    idleHours: settings.order === 'record-first' ? settings.gap : 0,
  };
}

const hours = (value: number): LocalizedText => (Number.isFinite(value) ? L(`${value} h`, `${value} giờ`) : L('never', 'không bao giờ'));

export const retireInOrderLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Get through a whole year in which no name of Paperboat ends up in the hands of a stranger.', 'Đi qua trọn một năm mà không cái tên nào của Paperboat rơi vào tay người lạ.'),
  brief: L(
    'Paperboat retires three things on purpose this year, and every step of that follows your policy. Three more are deleted by people who have never read the policy, and only monitoring can catch those. On top of that, the shop is redeployed once a week, and for three hours its target does not exist while its record does. A stranger needs about 30 hours to end up with a released address or bucket name. At the hosting provider, bots need one hour. Retired resources must be gone within a week, because they cost money.',
    'Năm nay Paperboat chủ động cho ngừng ba thứ, và mọi bước đều theo chính sách của bạn. Ba thứ khác bị xoá bởi những người chưa từng đọc chính sách, và chỉ việc giám sát mới bắt được. Ngoài ra, cửa hàng được triển khai lại mỗi tuần một lần, và trong ba giờ đích của nó không tồn tại dù bản ghi vẫn còn. Một người lạ cần khoảng 30 giờ để có được một địa chỉ hay tên bucket vừa được nhả ra. Ở nhà cung cấp hosting, bot chỉ cần một giờ. Tài nguyên đã ngừng phải biến mất trong vòng một tuần, vì chúng tốn tiền.',
  ),
  params: [
    {
      id: 'order',
      kind: 'select',
      label: L('When something is retired', 'Khi ngừng dùng một thứ'),
      options: [
        { value: 'resource-first', label: L('delete the resource, then its record', 'xoá tài nguyên, rồi xoá bản ghi') },
        { value: 'record-first', label: L('delete the record, then the resource', 'xoá bản ghi, rồi xoá tài nguyên') },
      ],
      default: 'resource-first',
    },
    { id: 'gap', kind: 'number', label: L('Wait between the two steps', 'Chờ giữa hai bước'), help: L('Resolvers keep a deleted record until its TTL has run out. The three records have a TTL of 1, 4 and 48 hours.', 'Resolver còn giữ bản ghi đã xoá cho tới khi hết TTL. Ba bản ghi có TTL là 1, 4 và 48 giờ.'), min: 0, max: 336, step: 12, unit: 'h', default: 0 },
    {
      id: 'source',
      kind: 'select',
      label: L('What monitoring compares with the resources you own', 'Giám sát so những gì với các tài nguyên bạn sở hữu'),
      options: [
        { value: 'spreadsheet', label: L('the spreadsheet the teams maintain', 'bảng tính do các nhóm tự cập nhật') },
        { value: 'zone', label: L('every record in the DNS zone', 'mọi bản ghi trong DNS zone') },
        { value: 'zone-ct', label: L('the zone and the names in certificate logs', 'DNS zone và các tên trong log chứng chỉ') },
      ],
      default: 'spreadsheet',
    },
    { id: 'interval', kind: 'number', label: L('Run the comparison every', 'Chạy so sánh mỗi'), min: 1, max: 168, step: 1, unit: 'h', default: 168 },
    {
      id: 'reaction',
      kind: 'select',
      label: L('When a record has no target', 'Khi một bản ghi không còn đích'),
      options: [
        { value: 'monthly-report', label: L('list it in the monthly report', 'ghi vào báo cáo hằng tháng') },
        { value: 'ticket', label: L('page the owner, who checks and deletes within 4 hours', 'gọi người phụ trách, họ kiểm tra và xoá trong 4 giờ') },
        { value: 'auto-delete', label: L('delete the record at once, without asking', 'xoá bản ghi ngay, không hỏi ai') },
      ],
      default: 'monthly-report',
    },
    { id: 'verified', kind: 'toggle', label: L(`Verify ${DOMAIN} with the hosting provider`, `Xác minh ${DOMAIN} với nhà cung cấp hosting`), help: L('A TXT record that stays in the zone for good.', 'Một bản ghi TXT nằm lại vĩnh viễn trong zone.'), default: false },
  ],
  simulate(config) {
    const settings = read(config);
    const year = judgeYear(config);
    const t = traceBuilder({
      id: 'hacking-retire-in-order',
      title: L('One year of deletions', 'Một năm của những lần xoá'),
      nodes: [
        { id: 'team', kind: 'client', label: L('Teams and agencies', 'Các nhóm và agency'), position: { x: 0, y: 120 } },
        { id: 'dns', kind: 'dns', label: L('DNS zone', 'DNS zone'), caption: DOMAIN, position: { x: 270, y: 0 } },
        { id: 'providers', kind: 'service', label: L('Cloud providers', 'Các nhà cung cấp cloud'), position: { x: 540, y: 120 } },
        { id: 'monitor', kind: 'process', label: L('Record monitor', 'Bộ giám sát bản ghi'), caption: L('compares names with resources', 'so tên với tài nguyên'), position: { x: 270, y: 250 } },
        { id: 'stranger', kind: 'user', label: L('Stranger', 'Người lạ'), position: { x: 810, y: 120 } },
      ],
      links: [
        { id: 'team-dns', a: 'team', b: 'dns', label: L('record', 'bản ghi') },
        { id: 'team-providers', a: 'team', b: 'providers', label: L('resource', 'tài nguyên') },
        { id: 'monitor-dns', a: 'monitor', b: 'dns', label: L('compares', 'so sánh'), logical: true },
        { id: 'monitor-team', a: 'monitor', b: 'team', label: L('page', 'gọi') },
        { id: 'stranger-providers', a: 'stranger', b: 'providers', label: L('claims', 'giành lấy') },
      ],
    });

    t.phase(L('Planned retirements', 'Ngừng theo kế hoạch'));
    for (const entry of PLANNED) {
      const exposed = year.planned.find((result) => result.id === entry.id)?.exposed ?? 0;
      t.hop('team', settings.order === 'record-first' ? 'dns' : 'providers', {
        title: { en: `Retire ${entry.name}`, vi: `Ngừng ${entry.name}` },
        detail: L(`A ${entry.type} record that points at ${entry.target.en}. First step: ${settings.order === 'record-first' ? 'the record' : 'the resource'}. The other one follows ${settings.gap} hours later.`, `Một bản ghi ${entry.type} trỏ tới ${entry.target.vi}. Bước đầu: ${settings.order === 'record-first' ? 'bản ghi' : 'tài nguyên'}. Thứ còn lại theo sau ${settings.gap} giờ.`),
      });
      t.local('providers', {
        status: exposed > 0 ? 'error' : 'success',
        title: exposed > 0 ? { en: `Released while still reachable by name: ${exposed} h`, vi: `Đã nhả ra khi tên vẫn dẫn tới: ${exposed} giờ` } : L('Released with nothing pointing at it', 'Nhả ra khi không còn gì trỏ tới'),
        detail: exposed > 0 ? L('For that long, some visitors are sent to a target that anyone may pick up.', 'Trong chừng ấy thời gian, một số khách bị dẫn tới một đích mà ai cũng nhặt được.') : L('The record is deleted and every cache has forgotten it.', 'Bản ghi đã xoá và mọi cache đều đã quên nó.'),
        state: [{ id: 'exposure', nodeId: 'providers', title: L('Hours with a name on a released target', 'Số giờ tên còn trỏ tới đích đã nhả'), columns: [L('name', 'tên'), 'TTL', L('exposed', 'phơi ra')], rows: PLANNED.map((row) => [row.name, hours(row.ttl), hours(year.planned.find((result) => result.id === row.id)?.exposed ?? 0)]) }],
      });
    }

    t.phase(L('Deleted without telling anyone', 'Bị xoá mà không báo ai'));
    for (const accident of ACCIDENTS) {
      const result = year.accidents.find((entry) => entry.id === accident.id);
      if (!result) continue;
      t.hop('team', 'providers', { title: { en: `Something behind ${accident.name} is deleted`, vi: `Thứ đứng sau ${accident.name} bị xoá` }, detail: accident.what });
      if (Number.isFinite(result.removedAfter)) {
        t.hop('monitor', 'dns', { title: { en: `Record gone after at most ${result.removedAfter} h`, vi: `Bản ghi biến mất sau tối đa ${result.removedAfter} giờ` }, detail: L(`In the worst case the deletion happens right after a check, so ${settings.interval} hours pass before the next one, plus the time it takes to react.`, `Trường hợp xấu nhất là việc xoá xảy ra ngay sau một lần kiểm tra, nên phải ${settings.interval} giờ nữa mới tới lần kế tiếp, cộng thêm thời gian phản ứng.`) });
      } else {
        t.local('monitor', { status: 'error', title: L('Nobody looks there', 'Không ai nhìn vào đó'), detail: accident.inOwnZone ? L('The spreadsheet has no line for a name that somebody forgot to write down.', 'Bảng tính không có dòng nào cho cái tên mà ai đó đã quên ghi.') : L('The record is not in the zone of Paperboat but in one that was delegated. In your own zone you only see the NS record.', 'Bản ghi không nằm trong zone của Paperboat mà trong một zone đã uỷ quyền. Ở zone của mình bạn chỉ thấy bản ghi NS.') });
      }
      t.hop('stranger', 'providers', {
        status: result.outcome === 'taken' ? 'error' : 'dropped',
        title: result.outcome === 'taken' ? { en: `Claimed after ${accident.claimedAfter} h: taken over`, vi: `Giành được sau ${accident.claimedAfter} giờ: đã bị chiếm` } : result.outcome === 'refused' ? L('Claim refused: ownership not proven', 'Bị từ chối: không chứng minh được quyền sở hữu') : L('Claimed too late: no name leads there', 'Giành được quá muộn: không tên nào dẫn tới nữa'),
        detail: result.outcome === 'taken' ? L(`Whatever the stranger puts there now appears under ${accident.name}.`, `Giờ người lạ đặt gì lên đó cũng hiện ra dưới tên ${accident.name}.`) : result.outcome === 'refused' ? L('No monitor is fast enough for a bot. A provider that demands proof does not need one.', 'Không bộ giám sát nào nhanh kịp bot. Nhà cung cấp đòi bằng chứng thì chẳng cần nhanh.') : L('The stranger gets an address or a name, and no visitors with it.', 'Người lạ có được một địa chỉ hay một cái tên, nhưng không kèm khách nào.'),
      });
    }

    t.phase(L('Fifty-two redeployments of the shop', 'Năm mươi hai lần triển khai lại cửa hàng'));
    t.local('monitor', {
      status: year.shopDeleted ? 'error' : year.alarms > ALARM_LIMIT ? 'error' : 'info',
      title: year.shopDeleted ? L('The record of the shop is deleted', 'Bản ghi của cửa hàng bị xoá') : { en: `${year.alarms} false alarms in the year`, vi: `${year.alarms} báo động giả trong năm` },
      detail: year.shopDeleted ? L('A check ran while the shop had no target for a moment. The rule did what it was told, and the shop was offline.', 'Một lần kiểm tra rơi đúng lúc cửa hàng tạm thời không có đích. Quy tắc làm đúng những gì được bảo, và cửa hàng mất mạng.') : L(`Each redeployment leaves the shop without a target for ${REDEPLOY.hours} hours. A person sees at once that this one is coming back. The more often you check, the more often somebody has to look.`, `Mỗi lần triển khai lại, cửa hàng không có đích trong ${REDEPLOY.hours} giờ. Con người nhìn là biết ngay nó sẽ quay lại. Kiểm tra càng dày thì càng phải có người xem nhiều lần.`),
    });

    const facts = {
      plannedExposed: year.planned.filter((entry) => entry.exposed > 0).length,
      longestExposure: Math.max(...year.planned.map((entry) => entry.exposed)),
      ...Object.fromEntries(year.accidents.map((entry) => [entry.id, entry.outcome])),
      alarms: year.alarms,
      shopDeleted: year.shopDeleted,
      idleHours: year.idleHours,
    };
    const taken = year.accidents.filter((entry) => entry.outcome === 'taken').length;
    const ok = facts.plannedExposed === 0 && taken === 0 && !year.shopDeleted && year.alarms <= ALARM_LIMIT && year.idleHours <= IDLE_LIMIT;
    return t.build({ ok, code: ok ? 'clean-year' : 'leftovers', summary: L(`Planned retirements exposed: ${facts.plannedExposed} of 3. Names taken over after an accident: ${taken} of 3. False alarms: ${year.alarms}.`, `Lần ngừng theo kế hoạch bị phơi ra: ${facts.plannedExposed}/3. Tên bị chiếm sau tai nạn: ${taken}/3. Báo động giả: ${year.alarms}.`) }, facts);
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const accident = (id: string, label: LocalizedText): LabCheckResult => ({ id, label, passed: facts[id] === 'refused' || facts[id] === 'cleaned', detail: same(String(facts[id])) });
    return [
      { id: 'planned', label: L('Planned retirements never leave a name on a released target', 'Việc ngừng theo kế hoạch không bao giờ để tên trỏ tới đích đã nhả'), passed: facts.plannedExposed === 0, detail: L(`longest exposure: ${facts.longestExposure} h`, `phơi ra lâu nhất: ${facts.longestExposure} giờ`) },
      { id: 'cost', label: L(`Retired resources are gone within ${IDLE_LIMIT} hours`, `Tài nguyên đã ngừng biến mất trong ${IDLE_LIMIT} giờ`), passed: Number(facts.idleHours) <= IDLE_LIMIT, detail: L(`${facts.idleHours} h`, `${facts.idleHours} giờ`) },
      accident('status', L('The hosted page is not taken over, although bots need only an hour', 'Trang ở nhà cung cấp hosting không bị chiếm, dù bot chỉ cần một giờ')),
      accident('demo', L('The released address is not reached through a name of Paperboat', 'Địa chỉ đã nhả không còn được dẫn tới từ tên của Paperboat')),
      accident('tickets', L('The name in the delegated zone is not taken over', 'Cái tên trong zone đã uỷ quyền không bị chiếm')),
      { id: 'shop', label: L(`The shop keeps its record, with at most ${ALARM_LIMIT} false alarms a year`, `Cửa hàng giữ được bản ghi, với tối đa ${ALARM_LIMIT} báo động giả mỗi năm`), passed: facts.shopDeleted === false && Number(facts.alarms) <= ALARM_LIMIT, detail: L(`false alarms: ${facts.alarms}`, `báo động giả: ${facts.alarms}`) },
    ];
  },
};
