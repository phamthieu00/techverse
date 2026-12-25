import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { join, num, say } from '../../sim';
import { ADDRESS, OLD_KEYS } from './dnssec';
import { at, publishedAt, RESOLVERS, runMove, type Census, type DsPlan, type MovePlan } from './zone-move';

/** Hours available before the contract with the old provider ends, and hours the zone may be unsigned. */
export const LIMITS = { totalHours: 144, unsignedHours: 96, followed: 0.75 } as const;

const DS_PLANS: DsPlan[] = ['keep', 'swap', 'insecure', 'multi'];
const hours = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
};

export function planOf(config: LabConfig): MovePlan {
  return {
    ttl: Math.max(300, hours(config.ttl)) / 3600,
    ttlLead: hours(config.ttlLead),
    ds: DS_PLANS.find((value) => value === config.ds) ?? 'keep',
    dsLead: hours(config.dsLead),
    overlap: hours(config.overlap),
  };
}

const NODES: TraceNode[] = [
  { id: 'you', kind: 'user', label: L('You', 'Bạn'), caption: L('registrar and both providers', 'registrar và cả hai nhà cung cấp'), position: { x: 0, y: 160 } },
  { id: 'registry', kind: 'dns', label: L('.example registry', 'Registry .example'), caption: L('NS TTL 48 h, DS TTL 24 h', 'TTL của NS 48 giờ, của DS 24 giờ'), position: { x: 280, y: 0 } },
  { id: 'old', kind: 'dns', label: L('Old provider', 'Nhà cung cấp cũ'), caption: ADDRESS.oldNs, position: { x: 280, y: 160 } },
  { id: 'new', kind: 'dns', label: L('New provider', 'Nhà cung cấp mới'), caption: ADDRESS.newNs, position: { x: 280, y: 320 } },
  { id: 'resolvers', kind: 'cache', label: L('Resolvers of the world', 'Các resolver khắp nơi'), caption: L('48 caches of different age', '48 cache với tuổi khác nhau'), position: { x: 580, y: 160 } },
];
const LINKS: TraceLink[] = [
  { id: 'you-registry', a: 'you', b: 'registry' },
  { id: 'you-old', a: 'you', b: 'old' },
  { id: 'you-new', a: 'you', b: 'new' },
  { id: 'registry-resolvers', a: 'registry', b: 'resolvers' },
  { id: 'old-resolvers', a: 'old', b: 'resolvers' },
  { id: 'new-resolvers', a: 'new', b: 'resolvers' },
];

const percent = (share: number) => `${Math.round(share * 100)}%`;
const hoursText = (value: number): LocalizedText => {
  const text = num(String(Number(value.toFixed(1))));
  return { en: `${text.en} h`, vi: `${text.vi} giờ` };
};

const DS_TEXT: Record<DsPlan, LocalizedText> = {
  keep: L('Nobody touches the DS record. The registry goes on vouching for the key of the old provider.', 'Không ai động tới bản ghi DS. Registry vẫn tiếp tục bảo đảm cho khoá của nhà cung cấp cũ.'),
  swap: L('In the same minute the DS record is replaced with the one of the new provider.', 'Cùng phút đó, bản ghi DS được thay bằng DS của nhà cung cấp mới.'),
  insecure: L('The DS record is removed. As soon as the cached copies have expired, resolvers treat the zone as unsigned.', 'Bản ghi DS được gỡ. Khi các bản trong cache hết hạn, resolver coi zone là không ký.'),
  multi: L('A second DS record is added for the new key, and each provider adds the other’s zone-signing key to its DNSKEY set.', 'Thêm một bản ghi DS thứ hai cho khoá mới, và mỗi nhà cung cấp thêm khoá ký zone của bên kia vào bộ DNSKEY của mình.'),
};

function censusPanel(entry: Census): StatePanel {
  return {
    id: 'census',
    nodeId: 'resolvers',
    title: say('Resolvers at hour {t}', 'Các resolver ở giờ thứ {t}', { t: num(String(entry.t)) }),
    rows: [
      { label: L('ask the new provider', 'hỏi nhà cung cấp mới'), value: `${entry.onNew} / ${RESOLVERS}`, changed: true },
      { label: L('SERVFAIL, chain broken', 'SERVFAIL, chuỗi tin cậy gãy'), value: String(entry.bogus), changed: entry.bogus > 0 },
      { label: L('SERVFAIL, server gone', 'SERVFAIL, máy chủ đã tắt'), value: String(entry.unreachable), changed: entry.unreachable > 0 },
      { label: L('checked and secure', 'đã kiểm tra, secure'), value: String(entry.secure) },
    ],
  };
}

export function moveTrace(plan: MovePlan): Trace {
  const run = runMove(plan);
  const { when, census } = run;
  const minutes = (hour: number) => hour * 60;
  const t = traceBuilder({ id: 'zone-move-lab', title: L('shop.example changes its DNS provider', 'shop.example đổi nhà cung cấp DNS'), nodes: NODES, links: LINKS, lanes: ['you', 'registry', 'old', 'new', 'resolvers'] });
  // One simulated hour is shown as 60 ms, so that a week can be played.
  const until = (hour: number) => Math.max(0, minutes(hour) - t.now);
  const parent = (hour: number): StatePanel => {
    const now = publishedAt(plan, when, hour);
    const isOld = (tag: number) => tag === OLD_KEYS.ksk.tag;
    const tags: LocalizedText = { en: now.ds.map((tag) => `${tag} (${isOld(tag) ? 'old key' : 'new key'})`).join(', '), vi: now.ds.map((tag) => `${tag} (${isOld(tag) ? 'khoá cũ' : 'khoá mới'})`).join(', ') };
    return { id: 'parent', nodeId: 'registry', title: L('What the registry publishes', 'Registry đang công bố'), rows: [{ label: 'NS', value: now.ns === 'old' ? 'ns1.old-dns.example' : 'ns1.new-dns.example' }, { label: 'DS', value: now.ds.length > 0 ? tags : L('none', 'không có') }] };
  };

  const prepares = plan.ds === 'insecure' || plan.ds === 'multi';
  const preparation: { hour: number; add: () => void }[] = [];
  if (plan.ttlLead > 0) {
    preparation.push({
      hour: when.lower,
      add: () =>
        t.hop('you', 'old', { title: say('Hour {h}: TTL set to {ttl} s', 'Giờ {h}: đặt TTL là {ttl} s', { h: when.lower, ttl: plan.ttl * 3600 }), detail: L('NS and DNSKEY of the zone get this TTL from now on. Copies fetched a minute ago still live for the full 24 hours they were given.', 'Từ giờ NS và DNSKEY của zone mang TTL này. Những bản vừa được lấy một phút trước vẫn sống đủ 24 giờ như đã được cấp.'), wait: until(when.lower) }),
    });
  }
  if (prepares) {
    preparation.push({ hour: when.dsChange, add: () => t.hop('you', 'registry', { title: say('Hour {h}: DS change', 'Giờ {h}: đổi DS', { h: when.dsChange }), detail: DS_TEXT[plan.ds], wait: until(when.dsChange), state: [parent(when.dsChange)] }) });
  }
  t.phase(L('Preparation', 'Chuẩn bị'));
  t.local('resolvers', { title: L('Before the move', 'Trước khi chuyển'), detail: L('Every cache holds the old delegation, the old DS and the old keys, each with a different remaining life. Four in ten resolvers validate.', 'Cache nào cũng giữ uỷ quyền cũ, DS cũ và khoá cũ, mỗi bản còn sống thêm một khoảng khác nhau. Cứ mười resolver thì bốn cái có xác thực.'), state: [censusPanel(at(census, 0)), parent(-1)] });
  for (const item of preparation.sort((a, b) => a.hour - b.hour)) item.add();

  t.phase(L('The move', 'Chuyển đổi'));
  t.hop('you', 'registry', {
    title: say('Hour {h}: NS changed at the registrar', 'Giờ {h}: đổi NS ở registrar', { h: when.move }),
    detail: join(L('The registry now delegates to the new provider, which signs the zone with its own keys.', 'Registry giờ uỷ quyền cho nhà cung cấp mới, bên này ký zone bằng khoá của chính họ.'), !prepares && DS_TEXT[plan.ds]),
    wait: until(when.move),
    state: [parent(when.move)],
  });
  const look = (hour: number) => {
    const entry = at(census, hour);
    const failing = entry.bogus + entry.unreachable;
    t.hop(entry.onNew * 2 >= RESOLVERS ? 'new' : 'old', 'resolvers', {
      title: say('Hour {h}: {n} of {all} fail', 'Giờ {h}: {n} trên {all} thất bại', { h: num(String(entry.t)), n: failing, all: RESOLVERS }),
      detail: join(
        say('{n} resolvers have noticed the new delegation.', '{n} resolver đã nhận ra uỷ quyền mới.', { n: entry.onNew }),
        entry.bogus > 0 && say('For {n} the cached or published DS does not lead to a key that signed the answer.', 'Với {n} resolver, DS (trong cache hoặc đang công bố) không dẫn tới khoá nào đã ký câu trả lời.', { n: entry.bogus }),
        entry.unreachable > 0 && say('{n} still ask the old provider, which no longer serves the zone.', '{n} resolver vẫn hỏi nhà cung cấp cũ, nơi không còn phục vụ zone.', { n: entry.unreachable }),
      ),
      status: failing > 0 ? 'error' : 'success',
      wait: until(hour),
      state: [censusPanel(entry)],
    });
  };
  const looks = [...new Set([when.move + 2, when.move + 12].filter((hour) => hour < when.off))];
  looks.forEach(look);

  t.phase(L('The end', 'Kết thúc'));
  t.hop('you', 'old', { title: say('Hour {h}: old provider off', 'Giờ {h}: tắt nhà cung cấp cũ', { h: when.off }), detail: plan.ds === 'insecure' ? L('The account is closed and the DS record of the new key is published.', 'Tài khoản bị đóng và bản ghi DS của khoá mới được công bố.') : plan.ds === 'multi' ? L('The account is closed and the old DS record is removed.', 'Tài khoản bị đóng và bản ghi DS cũ được gỡ.') : L('The account is closed.', 'Tài khoản bị đóng.'), wait: until(when.off), state: [parent(when.off)] });
  look(when.off + 1);
  const last = census[census.length - 1];
  look(last?.t ?? when.off);

  const calm = run.worst === 0;
  const quick = run.followed >= LIMITS.followed;
  const signed = run.endsSigned && run.unsignedHours <= LIMITS.unsignedHours;
  const inTime = run.totalHours <= LIMITS.totalHours;
  const ok = calm && quick && signed && inTime;
  return t.build(
    {
      ok,
      code: ok ? 'moved' : !calm ? 'outage' : !quick ? 'slow-drain' : !signed ? 'unsigned' : 'over-time',
      summary: calm
        ? say('No resolver failed. {f} had followed two hours after the change, and the old provider was off after {h}.', 'Không resolver nào thất bại. {f} đã chuyển theo hai giờ sau khi đổi, và nhà cung cấp cũ tắt sau {h}.', { f: percent(run.followed), h: hoursText(run.totalHours) })
        : join(
            say('At the worst moment {w} of the resolvers returned SERVFAIL.', 'Lúc tệ nhất {w} số resolver trả về SERVFAIL.', { w: percent(run.worst) }),
            last && last.bogus + last.unreachable > 0 ? L('The failures do not end by themselves.', 'Lỗi không tự hết.') : say('Failures lasted {h} in all.', 'Tổng thời gian có lỗi là {h}.', { h: hoursText(run.failingHours) }),
          ),
    },
    { worst: Number(run.worst.toFixed(3)), failingHours: run.failingHours, followed: Number(run.followed.toFixed(3)), unsignedHours: run.unsignedHours, totalHours: run.totalHours, endsSigned: run.endsSigned },
  );
}

const wait = (value: number, extra?: LocalizedText) => ({ value: String(value), label: extra ?? L(`${value} hours`, `${value} giờ`) });

export const zoneMoveLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Move the signed zone `shop.example` to a new DNS provider. No resolver may fail, three out of four must follow within two hours, the zone must end up signed after at most 96 unsigned hours, and the old provider must be off within 144 hours.',
    'Chuyển zone có ký `shop.example` sang nhà cung cấp DNS mới. Không resolver nào được thất bại, ba phần tư phải chuyển theo trong hai giờ, zone cuối cùng phải được ký và không được để trống chữ ký quá 96 giờ, và nhà cung cấp cũ phải tắt trong vòng 144 giờ.',
  ),
  brief: L(
    'You control the zone at both providers and, through your registrar, the NS and DS records at the registry. You do not control the registry’s TTLs: **48 hours for NS, 24 hours for DS**. The NS and DNSKEY records inside your zone have a TTL of 24 hours today. The new provider signs with its own keys. 48 resolvers with caches of different age look your names up all the time; 40% of them validate, and one in four keeps the delegation for as long as the registry says. Write down which record is cached where and for how long before you choose the waiting times.',
    'Bạn kiểm soát zone ở cả hai nhà cung cấp và, qua registrar, các bản ghi NS và DS ở registry. Bạn không kiểm soát TTL của registry: **48 giờ cho NS, 24 giờ cho DS**. Các bản ghi NS và DNSKEY trong zone của bạn hiện có TTL 24 giờ. Nhà cung cấp mới ký bằng khoá riêng của họ. 48 resolver với cache có tuổi khác nhau liên tục tra tên của bạn; 40% trong số đó có xác thực, và một phần tư giữ uỷ quyền đúng theo TTL của registry. Hãy ghi ra bản ghi nào nằm trong cache ở đâu và bao lâu, rồi mới chọn thời gian chờ.',
  ),
  params: [
    { id: 'ttl', kind: 'select', label: L('NS and DNSKEY TTL during the move', 'TTL của NS và DNSKEY trong lúc chuyển'), options: [{ value: '86400', label: L('86400 s (unchanged)', '86400 s (giữ nguyên)') }, { value: '3600', label: L('3600 s', '3600 s') }, { value: '300', label: L('300 s', '300 s') }], default: '86400' },
    { id: 'ttlLead', kind: 'select', label: L('Lower the TTL this long before the NS change', 'Hạ TTL trước khi đổi NS bao lâu'), options: [wait(0, L('At the same moment', 'Cùng lúc')), wait(24), wait(48), wait(96)], default: '0' },
    {
      id: 'ds',
      kind: 'select',
      label: L('DS record at the registry', 'Bản ghi DS ở registry'),
      options: [
        { value: 'keep', label: L('Leave it alone', 'Để nguyên') },
        { value: 'swap', label: L('Swap it together with the NS', 'Thay cùng lúc với NS') },
        { value: 'insecure', label: L('Remove it first, add the new one at the end', 'Gỡ trước, cuối cùng thêm cái mới') },
        { value: 'multi', label: L('Publish both keys at both providers', 'Công bố cả hai khoá ở cả hai nơi') },
      ],
      default: 'keep',
    },
    { id: 'dsLead', kind: 'select', label: L('First DS change this long before the NS change', 'Đổi DS lần đầu trước khi đổi NS bao lâu'), help: L('Only used by the last two DS plans.', 'Chỉ có tác dụng với hai phương án DS cuối.'), options: [wait(0, L('At the same moment', 'Cùng lúc')), wait(6), wait(24), wait(48)], default: '0' },
    { id: 'overlap', kind: 'select', label: L('Keep the old provider running after the NS change', 'Giữ nhà cung cấp cũ chạy sau khi đổi NS'), options: [wait(0, L('Switch it off at once', 'Tắt ngay')), wait(24), wait(48), wait(120)], default: '0' },
  ],
  simulate: (config) => moveTrace(planOf(config)),
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const worst = Number(facts.worst);
    const followed = Number(facts.followed);
    const unsigned = Number(facts.unsignedHours);
    const total = Number(facts.totalHours);
    return [
      { id: 'no-outage', label: L('No resolver returns SERVFAIL at any time', 'Không lúc nào có resolver trả về SERVFAIL'), passed: worst === 0, detail: worst === 0 ? L('Whatever a cache held, it led to a server that answered, and no answer contradicted the DS record.', 'Dù cache đang giữ gì, nó đều dẫn tới một máy chủ có trả lời, và không câu trả lời nào mâu thuẫn với bản ghi DS.') : say('Up to {w} failed at the same time, over {h}. Compare the kind of failure with the time each record may stay in a cache.', 'Có lúc {w} thất bại cùng lúc, kéo dài {h}. Hãy so loại lỗi với thời gian mỗi bản ghi được ở trong cache.', { w: percent(worst), h: hoursText(Number(facts.failingHours)) }) },
      { id: 'follows', label: L('75% of the resolvers follow within two hours', '75% resolver chuyển theo trong hai giờ'), passed: followed >= LIMITS.followed, detail: say('{f} asked the new provider two hours after the change. While that number is low you are not testing anything, and going back is just as slow.', '{f} hỏi nhà cung cấp mới sau hai giờ. Khi con số này còn thấp thì bạn chưa kiểm chứng được gì, và muốn quay lại cũng chậm y như vậy.', { f: percent(followed) }) },
      { id: 'signed', label: L('The zone ends up signed, with at most 96 unsigned hours', 'Zone cuối cùng được ký, không để trống chữ ký quá 96 giờ'), passed: facts.endsSigned === true && unsigned <= LIMITS.unsignedHours, detail: say('Unsigned for {u}; every validating resolver sees a complete chain at the end: {e}.', 'Không có chữ ký trong {u}; cuối cùng mọi resolver có xác thực đều thấy chuỗi đầy đủ: {e}.', { u: hoursText(unsigned), e: facts.endsSigned === true ? L('yes', 'có') : L('no', 'không') }) },
      { id: 'in-time', label: L('The old provider is off within 144 hours', 'Nhà cung cấp cũ tắt trong vòng 144 giờ'), passed: total <= LIMITS.totalHours, detail: say('The move took {h}.', 'Lần chuyển mất {h}.', { h: hoursText(total) }) },
    ];
  },
};
