import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { authenticationResults, domainOf, judge, SPF_LOOKUP_LIMIT, type DkimSignature, type Disposition, type MailVerdict, type Message, type Zone } from './mail';

/**
 * Lab: Paperboat sends mail from four places, and somebody else sends invoices
 * in its name. The learner publishes the DNS records; every message is then
 * judged by the same evaluator the visualization uses.
 */

const DOMAIN = 'paperboat.example';
const RECEIVER = 'mx.mailhost.example';
export const FORGER = '203.0.113.66';
const OWN = '192.0.2.10';
const FORWARDER = '192.0.2.200';
const NEWSLETTER = '192.0.2.70';
const TICKETS = '192.0.2.140';

export const SPF_CHOICES = {
  own: 'v=spf1 mx ~all',
  tickets: 'v=spf1 mx include:_spf.deskhand.example ~all',
  everyone: 'v=spf1 mx include:_spf.oldsuite.example include:_spf.letterpress.example include:_spf.deskhand.example ~all',
  anyone: 'v=spf1 +all',
} as const;
type SpfChoice = keyof typeof SPF_CHOICES;

interface Settings {
  spf: SpfChoice;
  dkimOwn: boolean;
  newsletter: 'provider' | 'custom';
  policy: 'none' | 'quarantine' | 'reject';
  alignment: 'relaxed' | 'strict';
}

function read(config: LabConfig): Settings {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  return {
    spf: pick(config.spf, Object.keys(SPF_CHOICES) as SpfChoice[], 'own'),
    dkimOwn: config.dkimOwn === true,
    newsletter: pick(config.newsletter, ['provider', 'custom'], 'provider'),
    policy: pick(config.policy, ['none', 'quarantine', 'reject'], 'none'),
    alignment: pick(config.alignment, ['relaxed', 'strict'], 'relaxed'),
  };
}

/** What the world can look up: Paperboat's own choices plus the records of its providers. */
export function publish(settings: Settings): Zone {
  const mode = settings.alignment === 'strict' ? '; adkim=s; aspf=s' : '';
  return {
    mx: { [DOMAIN]: [OWN] },
    txt: {
      [DOMAIN]: [SPF_CHOICES[settings.spf]],
      [`_dmarc.${DOMAIN}`]: [`v=DMARC1; p=${settings.policy}${mode}; rua=mailto:dmarc@${DOMAIN}`],
      ...(settings.dkimOwn ? { [`mail2026._domainkey.${DOMAIN}`]: ['v=DKIM1; k=rsa; p=OWN-KEY'] } : {}),
      ...(settings.newsletter === 'custom' ? { [`lp1._domainkey.news.${DOMAIN}`]: ['v=DKIM1; k=rsa; p=LETTERPRESS-CUSTOMER-KEY'] } : {}),
      // The ticket system: one address range.
      '_spf.deskhand.example': ['v=spf1 ip4:192.0.2.128/26 ~all'],
      // The newsletter provider: three nested includes, so four lookups in all.
      '_spf.letterpress.example': ['v=spf1 include:_a.letterpress.example include:_b.letterpress.example include:_c.letterpress.example ~all'],
      '_a.letterpress.example': ['v=spf1 ip4:192.0.2.64/28 ~all'],
      '_b.letterpress.example': ['v=spf1 ip4:198.18.4.0/24 ~all'],
      '_c.letterpress.example': ['v=spf1 ip4:198.18.5.0/24 ~all'],
      'mail.letterpress.example': ['v=spf1 include:_spf.letterpress.example ~all'],
      'lp0._domainkey.letterpress.example': ['v=DKIM1; k=rsa; p=LETTERPRESS-KEY'],
      // An office suite nobody has used since 2023: four nested includes, so five lookups.
      '_spf.oldsuite.example': ['v=spf1 include:_a.oldsuite.example include:_b.oldsuite.example include:_c.oldsuite.example include:_d.oldsuite.example ~all'],
      '_a.oldsuite.example': ['v=spf1 ip4:198.18.16.0/24 ~all'],
      '_b.oldsuite.example': ['v=spf1 ip4:198.18.17.0/24 ~all'],
      '_c.oldsuite.example': ['v=spf1 ip4:198.18.18.0/24 ~all'],
      '_d.oldsuite.example': ['v=spf1 ip4:198.18.19.0/24 ~all'],
      // The forger's own domain, set up correctly.
      'bulk-post.example': [`v=spf1 ip4:${FORGER} -all`],
      'x1._domainkey.bulk-post.example': ['v=DKIM1; k=rsa; p=FORGER-KEY'],
    },
  };
}

type MessageId = 'own' | 'forwarded' | 'newsletter' | 'tickets' | 'forged-envelope' | 'forged-header';

interface Case {
  id: MessageId;
  node: 'own' | 'forwarder' | 'newsletter' | 'tickets' | 'forger';
  genuine: boolean;
  label: LocalizedText;
  about: LocalizedText;
}

const CASES: Case[] = [
  { id: 'own', node: 'own', genuine: true, label: L('An order confirmation', 'Thư xác nhận đơn hàng'), about: L('Sent by the shop through its own mail server.', 'Do cửa hàng gửi qua mail server của chính mình.') },
  { id: 'forwarded', node: 'forwarder', genuine: true, label: L('The same mail, forwarded', 'Vẫn thư đó, được chuyển tiếp'), about: L('The customer uses a university address that forwards everything. The envelope is unchanged, but the message now arrives from the address of the university.', 'Khách hàng dùng địa chỉ của trường đại học, nơi chuyển tiếp mọi thư. Phong bì giữ nguyên, nhưng thư giờ đến từ địa chỉ của trường.') },
  { id: 'newsletter', node: 'newsletter', genuine: true, label: L('The monthly newsletter', 'Bản tin hằng tháng'), about: L('Letterpress sends it with its own envelope address, so that bounces come back to Letterpress.', 'Letterpress gửi nó với địa chỉ phong bì của riêng mình, để thư bị trả về quay lại Letterpress.') },
  { id: 'tickets', node: 'tickets', genuine: true, label: L('A support reply', 'Thư trả lời hỗ trợ'), about: L('Deskhand sends it with the Paperboat address in the envelope. It cannot sign with DKIM.', 'Deskhand gửi nó với địa chỉ Paperboat trên phong bì. Dịch vụ này không ký DKIM được.') },
  { id: 'forged-envelope', node: 'forger', genuine: false, label: L('A forged invoice', 'Một hoá đơn giả'), about: L('Both the envelope and the visible sender claim to be Paperboat.', 'Cả phong bì lẫn người gửi hiển thị đều tự nhận là Paperboat.') },
  { id: 'forged-header', node: 'forger', genuine: false, label: L('A better forged invoice', 'Một hoá đơn giả tinh vi hơn'), about: L('The envelope and the signature belong to a domain of the forger, and both are valid. Only the visible sender claims to be Paperboat.', 'Phong bì và chữ ký thuộc về tên miền của kẻ giả mạo, và cả hai đều hợp lệ. Chỉ người gửi hiển thị là tự nhận Paperboat.') },
];

function messageFor(id: MessageId, settings: Settings): Message {
  const ownSignature: DkimSignature | undefined = settings.dkimOwn ? { domain: DOMAIN, selector: 'mail2026', key: 'OWN-KEY' } : undefined;
  const shop = `shop@${DOMAIN}`;
  switch (id) {
    case 'own':
      return { from: shop, mailFrom: shop, ip: OWN, ...(ownSignature ? { signature: ownSignature } : {}) };
    case 'forwarded':
      return { from: shop, mailFrom: shop, ip: FORWARDER, ...(ownSignature ? { signature: ownSignature } : {}) };
    case 'newsletter':
      return {
        from: `hello@${DOMAIN}`,
        mailFrom: 'bounces@mail.letterpress.example',
        ip: NEWSLETTER,
        signature: settings.newsletter === 'custom' ? { domain: `news.${DOMAIN}`, selector: 'lp1', key: 'LETTERPRESS-CUSTOMER-KEY' } : { domain: 'letterpress.example', selector: 'lp0', key: 'LETTERPRESS-KEY' },
      };
    case 'tickets':
      return { from: `support@${DOMAIN}`, mailFrom: `support@${DOMAIN}`, ip: TICKETS };
    case 'forged-envelope':
      return { from: `billing@${DOMAIN}`, mailFrom: `billing@${DOMAIN}`, ip: FORGER };
    case 'forged-header':
      return { from: `billing@${DOMAIN}`, mailFrom: 'bounce@bulk-post.example', ip: FORGER, signature: { domain: 'bulk-post.example', selector: 'x1', key: 'FORGER-KEY' } };
  }
}

export function judgeAll(config: LabConfig): Record<MessageId, MailVerdict> {
  const settings = read(config);
  const zone = publish(settings);
  return Object.fromEntries(CASES.map((entry) => [entry.id, judge(zone, messageFor(entry.id, settings))])) as Record<MessageId, MailVerdict>;
}

const WHERE: Record<Disposition, LocalizedText> = {
  inbox: L('inbox', 'hộp thư đến'),
  spam: L('spam folder', 'thư rác'),
  rejected: L('rejected', 'bị từ chối'),
};

const aligned = (value: boolean): Label => (value ? L('aligned', 'khớp') : L('not aligned', 'không khớp'));

function explain(entry: Case, message: Message, verdict: MailVerdict): LocalizedText {
  if (verdict.spfAligned && verdict.dkimAligned) return L('SPF and DKIM both pass for the domain the reader sees.', 'SPF và DKIM đều đạt cho đúng tên miền người đọc nhìn thấy.');
  if (verdict.dkimAligned) return L('SPF does not help here, but the signature belongs to the domain the reader sees. One aligned pass is enough.', 'SPF không giúp gì ở đây, nhưng chữ ký thuộc về tên miền người đọc nhìn thấy. Chỉ cần một kết quả đạt và khớp miền.');
  if (verdict.spfAligned) {
    return entry.genuine
      ? L('The sending address is listed in the SPF record of the domain the reader sees.', 'Địa chỉ gửi có trong bản ghi SPF của tên miền người đọc nhìn thấy.')
      : L('The SPF record allows this address to send for Paperboat, so the forgery counts as genuine.', 'Bản ghi SPF cho phép địa chỉ này gửi thay Paperboat, nên thư giả được coi là thật.');
  }
  if (verdict.spf.result === 'permerror') {
    return L(
      `Evaluating the SPF record takes more than ${SPF_LOOKUP_LIMIT} DNS lookups. That is a permanent error, and an error never counts as a pass.`,
      `Đánh giá bản ghi SPF này cần hơn ${SPF_LOOKUP_LIMIT} lần tra DNS. Đó là lỗi vĩnh viễn, và lỗi thì không bao giờ được tính là đạt.`,
    );
  }
  const passed = verdict.spf.result === 'pass' || verdict.dkim === 'pass';
  if (passed) {
    const domain = verdict.dkim === 'pass' && message.signature ? message.signature.domain : domainOf(message.mailFrom);
    return L(`What passed belongs to ${domain}, and under the published alignment mode that is not the domain the reader sees.`, `Kết quả đạt thuộc về ${domain}, và theo chế độ khớp miền đã công bố thì đó không phải tên miền người đọc nhìn thấy.`);
  }
  return L('Neither SPF nor DKIM passes for this message.', 'Cả SPF lẫn DKIM đều không đạt với thư này.');
}

export const dmarcRolloutLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Get both forged invoices rejected while all four genuine messages still reach the inbox.',
    'Làm sao để cả hai hoá đơn giả bị từ chối, mà cả bốn thư thật vẫn vào hộp thư đến.',
  ),
  brief: L(
    `Customers of Paperboat have received invoices from \`billing@${DOMAIN}\` that Paperboat never sent. You manage the DNS zone. Mail in the name of ${DOMAIN} leaves from its own server, from the newsletter provider **Letterpress** and from the ticket system **Deskhand**, and some customers have it forwarded. DMARC passes when SPF **or** DKIM passes and the domain it passed for matches the visible \`From:\` domain. Each run sends the same six messages to one receiving server.`,
    `Khách hàng của Paperboat nhận được hoá đơn từ \`billing@${DOMAIN}\` mà Paperboat chưa từng gửi. Bạn quản lý DNS zone. Thư mang tên ${DOMAIN} được gửi từ server riêng, từ nhà cung cấp bản tin **Letterpress** và từ hệ thống ticket **Deskhand**, và một số khách hàng nhận thư qua chuyển tiếp. DMARC đạt khi SPF **hoặc** DKIM đạt, và tên miền được xác nhận khớp với tên miền trong \`From:\` hiển thị. Mỗi lần chạy gửi cùng sáu lá thư tới một server nhận.`,
  ),
  params: [
    {
      id: 'spf',
      kind: 'select',
      label: L('SPF record', 'Bản ghi SPF'),
      help: L('Which addresses may use the domain in the envelope. Each include costs lookups, and ten is the limit.', 'Những địa chỉ nào được dùng tên miền này trên phong bì. Mỗi include tốn vài lần tra DNS, và giới hạn là mười.'),
      options: [
        { value: 'own', label: same(SPF_CHOICES.own) },
        { value: 'tickets', label: same(SPF_CHOICES.tickets) },
        { value: 'everyone', label: L('mx plus every provider ever used (oldsuite, letterpress, deskhand)', 'mx cùng mọi nhà cung cấp từng dùng (oldsuite, letterpress, deskhand)') },
        { value: 'anyone', label: same(SPF_CHOICES.anyone) },
      ],
      default: 'own',
    },
    { id: 'dkimOwn', kind: 'toggle', label: L('Sign with DKIM on the own mail server', 'Ký DKIM trên mail server riêng'), help: L(`Signs as ${DOMAIN} and publishes the public key.`, `Ký với tên ${DOMAIN} và công bố khoá công khai.`), default: false },
    {
      id: 'newsletter',
      kind: 'select',
      label: L('Letterpress signs as', 'Letterpress ký với tên'),
      options: [
        { value: 'provider', label: L('letterpress.example (its default)', 'letterpress.example (mặc định)') },
        { value: 'custom', label: L('news.paperboat.example (custom signing domain)', 'news.paperboat.example (tên miền ký riêng)') },
      ],
      default: 'provider',
    },
    {
      id: 'policy',
      kind: 'select',
      label: L('DMARC policy', 'Chính sách DMARC'),
      options: [
        { value: 'none', label: L('p=none (only report)', 'p=none (chỉ báo cáo)') },
        { value: 'quarantine', label: L('p=quarantine (spam folder)', 'p=quarantine (vào thư rác)') },
        { value: 'reject', label: L('p=reject (refuse)', 'p=reject (từ chối)') },
      ],
      default: 'none',
    },
    {
      id: 'alignment',
      kind: 'select',
      label: L('Alignment mode', 'Chế độ khớp miền'),
      help: L('Relaxed accepts any subdomain of the same organisation. Strict wants the identical name.', 'Relaxed chấp nhận mọi tên miền con của cùng tổ chức. Strict đòi tên giống hệt.'),
      options: [
        { value: 'relaxed', label: L('relaxed (the default)', 'relaxed (mặc định)') },
        { value: 'strict', label: L('strict (adkim=s; aspf=s)', 'strict (adkim=s; aspf=s)') },
      ],
      default: 'relaxed',
    },
  ],
  simulate(config) {
    const settings = read(config);
    const zone = publish(settings);
    const t = traceBuilder({
      id: 'hacking-dmarc-rollout',
      title: L('Six messages from paperboat.example', 'Sáu lá thư mang tên paperboat.example'),
      nodes: [
        { id: 'own', kind: 'server', label: L('Own mail server', 'Mail server riêng'), caption: OWN, position: { x: 0, y: 0 } },
        { id: 'forwarder', kind: 'server', label: L('Forwarding server', 'Server chuyển tiếp'), caption: FORWARDER, position: { x: 170, y: -70 } },
        { id: 'newsletter', kind: 'service', label: same('Letterpress'), caption: NEWSLETTER, position: { x: 0, y: 125 } },
        { id: 'tickets', kind: 'service', label: same('Deskhand'), caption: TICKETS, position: { x: 0, y: 250 } },
        { id: 'forger', kind: 'user', label: L('Forger', 'Kẻ giả mạo'), caption: FORGER, position: { x: 0, y: 375 } },
        { id: 'mx', kind: 'service', label: L('Receiving server', 'Server nhận thư'), caption: RECEIVER, position: { x: 360, y: 160 } },
        { id: 'dns', kind: 'dns', label: L('Public DNS', 'DNS công khai'), caption: DOMAIN, position: { x: 360, y: -10 } },
        { id: 'inbox', kind: 'storage', label: L('Inbox', 'Hộp thư đến'), position: { x: 640, y: 90 } },
        { id: 'spam', kind: 'storage', label: L('Spam folder', 'Thư rác'), position: { x: 640, y: 240 } },
      ],
      links: [
        { id: 'own-mx', a: 'own', b: 'mx', label: 'SMTP' },
        { id: 'own-forwarder', a: 'own', b: 'forwarder', label: 'SMTP' },
        { id: 'forwarder-mx', a: 'forwarder', b: 'mx', label: 'SMTP' },
        { id: 'newsletter-mx', a: 'newsletter', b: 'mx', label: 'SMTP' },
        { id: 'tickets-mx', a: 'tickets', b: 'mx', label: 'SMTP' },
        { id: 'forger-mx', a: 'forger', b: 'mx', label: 'SMTP' },
        { id: 'mx-dns', a: 'mx', b: 'dns', label: 'TXT', logical: true },
        { id: 'mx-inbox', a: 'mx', b: 'inbox' },
        { id: 'mx-spam', a: 'mx', b: 'spam' },
      ],
    });
    t.phase(L('Published records', 'Các bản ghi đã công bố'));
    t.local('dns', {
      title: L('The zone the world sees', 'Zone mà cả thế giới nhìn thấy'),
      detail: L('Receivers look these records up for every message that claims to come from Paperboat.', 'Bên nhận tra các bản ghi này cho mọi lá thư tự nhận đến từ Paperboat.'),
      state: [
        {
          id: 'zone',
          nodeId: 'dns',
          title: same('TXT'),
          rows: Object.entries(zone.txt)
            .filter(([name]) => name.endsWith(DOMAIN))
            .map(([name, records]) => ({ label: name, value: records.join(' ') })),
        },
      ],
    });

    const facts: Record<string, string | number | boolean> = {};
    for (const entry of CASES) {
      const message = messageFor(entry.id, settings);
      const verdict = judge(zone, message);
      facts[entry.id] = verdict.disposition;
      if (entry.id === 'tickets') facts['spf-tickets'] = verdict.spf.result;
      t.phase(entry.label);
      if (entry.id === 'forwarded') t.hop('own', 'forwarder', { title: same(`From: ${message.from}`), detail: L('The university accepts the message and passes it on as it is.', 'Trường đại học nhận thư rồi chuyển đi nguyên trạng.') });
      t.hop(entry.node, 'mx', { title: same(`From: ${message.from}`), detail: entry.about });
      t.local('mx', {
        status: verdict.dmarc === 'pass' ? (entry.genuine ? 'success' : 'error') : entry.genuine ? 'error' : 'info',
        title: same(`SPF ${verdict.spf.result} · DKIM ${verdict.dkim} · DMARC ${verdict.dmarc}`),
        detail: explain(entry, message, verdict),
        state: [
          {
            id: 'verdict',
            nodeId: 'mx',
            title: L('What passed, and for whom', 'Kết quả nào đạt, và cho ai'),
            columns: [L('check', 'kiểm tra'), L('result', 'kết quả'), L('domain', 'tên miền'), L('alignment', 'khớp miền')],
            rows: [
              ['SPF', verdict.spf.result, domainOf(message.mailFrom), aligned(verdict.spfAligned)],
              ['DKIM', verdict.dkim, message.signature?.domain ?? '—', aligned(verdict.dkimAligned)],
              ['DMARC', verdict.dmarc, domainOf(message.from), `p=${settings.policy}`],
            ],
          },
          { id: 'headers', nodeId: 'mx', title: L('Header added by the receiver', 'Header do bên nhận thêm vào'), rows: authenticationResults(RECEIVER, message, verdict).map((text) => [text]) },
        ],
      });
      if (verdict.disposition === 'rejected') {
        t.hop('mx', entry.node, { status: 'dropped', title: same('550 5.7.1 rejected per DMARC policy'), detail: entry.genuine ? L('A genuine message is lost, and the sender gets an error.', 'Một lá thư thật bị mất, và bên gửi nhận lỗi.') : L('The forgery never reaches a person.', 'Thư giả không bao giờ tới tay người đọc.') });
      } else {
        t.hop('mx', verdict.disposition, {
          title: verdict.disposition === 'inbox' ? L('Delivered to the inbox', 'Đưa vào hộp thư đến') : L('Filed as spam', 'Đưa vào thư rác'),
          detail:
            verdict.dmarc === 'fail' && verdict.disposition === 'inbox'
              ? L('DMARC failed, but the policy is none: the receiver only sends a report.', 'DMARC không đạt, nhưng chính sách là none: bên nhận chỉ gửi báo cáo.')
              : verdict.disposition === 'spam'
                ? L('The policy asks for quarantine. People do look in their spam folder.', 'Chính sách yêu cầu cách ly. Nhưng người ta vẫn mở thư rác ra xem.')
                : L('DMARC passed.', 'DMARC đạt.'),
        });
      }
    }
    const lost = CASES.filter((entry) => entry.genuine && facts[entry.id] !== 'inbox').length;
    const through = CASES.filter((entry) => !entry.genuine && facts[entry.id] !== 'rejected').length;
    const ok = lost === 0 && through === 0;
    return t.build(
      {
        ok,
        code: ok ? 'enforced' : 'not-yet',
        summary: L(`Genuine mail in the inbox: ${4 - lost} of 4. Forged invoices rejected: ${2 - through} of 2.`, `Thư thật vào hộp thư đến: ${4 - lost}/4. Hoá đơn giả bị từ chối: ${2 - through}/2.`),
      },
      facts,
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const where = (id: MessageId): LocalizedText => WHERE[(facts[id] as Disposition | undefined) ?? 'rejected'];
    const genuine = (id: MessageId, label: LocalizedText): LabCheckResult => ({ id, label, passed: facts[id] === 'inbox', detail: where(id) });
    const forged = (['forged-envelope', 'forged-header'] as const).filter((id) => facts[id] !== 'rejected');
    return [
      genuine('own', L('The order confirmation reaches the inbox', 'Thư xác nhận đơn hàng vào hộp thư đến')),
      genuine('forwarded', L('The forwarded copy reaches the inbox', 'Bản được chuyển tiếp vào hộp thư đến')),
      genuine('newsletter', L('The newsletter reaches the inbox', 'Bản tin vào hộp thư đến')),
      genuine('tickets', L('The support reply reaches the inbox', 'Thư trả lời hỗ trợ vào hộp thư đến')),
      {
        id: 'forged',
        label: L('Both forged invoices are rejected', 'Cả hai hoá đơn giả đều bị từ chối'),
        passed: forged.length === 0,
        detail: L(`envelope forged: ${where('forged-envelope').en}; header forged: ${where('forged-header').en}`, `giả phong bì: ${where('forged-envelope').vi}; giả header: ${where('forged-header').vi}`),
      },
    ];
  },
};
