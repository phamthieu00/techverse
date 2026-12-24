import { L, type LocalizedText } from '@techverse/i18n';
import { WRONG, type Command, type Result } from '@techverse/practice-room';
import type { OpsLab } from '../../ops/lab';
import { dataSafe, SHOP } from '../../ops/room/checks';
import { age } from '../../ops/cluster/units';
import { choices, type Incident } from './incidents/types';

/** A page somebody has to answer for. */
export interface Page {
  incident: Incident;
  at: number;
  acked: boolean;
  /** The true cause has been named. */
  explained: boolean;
  closed: boolean;
}

const books = new WeakMap<OpsLab, Page[]>();

export function pagesOf(lab: OpsLab): Page[] {
  const known = books.get(lab) ?? [];
  books.set(lab, known);
  return known;
}

export const pageOf = (lab: OpsLab, id: string): Page | undefined => pagesOf(lab).findLast((page) => page.incident.id === id);

/** Both languages at once: `say` receives a function that picks the right half. */
export const both = (say: (t: (text: LocalizedText) => string) => string): LocalizedText => ({ en: say((text) => text.en), vi: say((text) => text.vi) });

/** Labs in which something is being broken on purpose right now. */
const breaking = new WeakSet<OpsLab>();

/** Breaks something and rings the pager. What the breaking left behind is not the learner's doing. */
export function ring(lab: OpsLab, incident: Incident): void {
  breaking.add(lab);
  incident.inject(lab);
  breaking.delete(lab);
  lab.world.facts.clear();
  pagesOf(lab).push({ incident, at: lab.world.now, acked: false, explained: false, closed: false });
}

/** Announces a page on the screen. */
export const announce = (incident: Incident): LocalizedText => both((t) => `${t(L('PAGE', 'BÁO ĐỘNG'))}: ${t(incident.page)}\n${t(L('Type pager to see it.', 'Gõ pager để xem.'))}`);

const HELP = L(
  'pager            what is open, and which alerts are firing\npager ack        tell everybody that you are on it\npager causes     what it could be\npager cause N    name the cause; have evidence first\npager resolve    close it when the shop is healthy again',
  'pager            việc đang mở, và cảnh báo nào đang kêu\npager ack        báo cho mọi người biết bạn đang xử lý\npager causes     các nguyên nhân có thể\npager cause N    chỉ ra nguyên nhân; hãy có bằng chứng trước\npager resolve    đóng lại khi shop đã khoẻ',
);

function alertsText(lab: OpsLab): string {
  const firing = lab.cluster.alerts.filter((alert) => alert.firing);
  const width = Math.max(0, ...firing.map((alert) => alert.name.length));
  return firing.map((alert) => `  ${alert.severity.padEnd(8)}  ${alert.name.padEnd(width)}  ${alert.summary} (${age(lab.world.now - alert.since)})`).join('\n');
}

function show(lab: OpsLab, page: Page): LocalizedText {
  const alerts = alertsText(lab);
  return both((t) =>
    [
      `${t(page.incident.page)}`,
      `${t(L('Open for', 'Đã mở'))} ${age(lab.world.now - page.at)}, ${t(page.acked ? L('acknowledged', 'đã nhận') : L('not acknowledged yet', 'chưa ai nhận'))}, ${t(page.explained ? L('cause known', 'đã rõ nguyên nhân') : L('cause unknown', 'chưa rõ nguyên nhân'))}.`,
      '',
      alerts === '' ? t(L('No alert is firing right now.', 'Hiện không có cảnh báo nào đang kêu.')) : `${t(L('Alerts', 'Cảnh báo'))}:\n${alerts}`,
      '',
      t(HELP),
    ].join('\n'),
  );
}

const NOTHING = L('No page is open. Enjoy the quiet.', 'Không có báo động nào đang mở. Tận hưởng sự yên tĩnh nhé.');

/** The pager of the engineer on call. */
export const pager =
  (lab: OpsLab): Command =>
  (_ctx, args): Result => {
    const page = pagesOf(lab).findLast((entry) => !entry.closed);
    const [verb = '', value = ''] = args;
    if (verb === 'help' || verb === '--help' || verb === '-h') return { note: HELP };
    if (!page) return { note: NOTHING };
    const { incident } = page;
    switch (verb) {
      case '':
        lab.world.facts.add('pager:read');
        return { note: show(lab, page) };
      case 'ack':
        page.acked = true;
        return { note: L('Acknowledged. The others know that somebody is on it.', 'Đã nhận. Mọi người biết đã có người xử lý.') };
      case 'causes':
        return { note: both((t) => `${t(L('What is the cause?', 'Nguyên nhân là gì?'))}\n${choices(incident).texts.map((text, index) => `  ${index + 1}  ${t(text)}`).join('\n')}`) };
      case 'cause': {
        const { texts, answer } = choices(incident);
        const chosen = Number(value);
        if (!Number.isInteger(chosen) || chosen < 1 || chosen > texts.length) return { note: both((t) => `${t(L('Which one? Give its number.', 'Nguyên nhân nào? Hãy ghi số của nó.'))}\n${texts.map((text, index) => `  ${index + 1}  ${t(text)}`).join('\n')}`), code: 1 };
        page.acked = true;
        if (chosen !== answer) {
          lab.world.facts.add(`${WRONG}cause`);
          return { note: L('The cluster shows something else. Before the next guess, look for evidence: get, describe, logs, events.', 'Cluster cho thấy điều khác. Trước khi đoán tiếp, hãy tìm bằng chứng: get, describe, logs, events.'), code: 1 };
        }
        page.explained = true;
        return { note: L('That fits everything the cluster shows. Now repair it.', 'Khớp với mọi thứ cluster đang cho thấy. Giờ hãy sửa nó.') };
      }
      case 'resolve': {
        if (!incident.fixed(lab)) {
          const alerts = alertsText(lab);
          return {
            note: both((t) =>
              [
                t(L('Not yet. Either the cause is still there, or the shop has not been healthy for long enough: customers need good answers for at least 20 seconds.', 'Chưa được. Hoặc nguyên nhân vẫn còn, hoặc shop chưa khoẻ đủ lâu: khách phải nhận phản hồi tốt trong ít nhất 20 giây.')),
                ...(alerts ? [alerts] : []),
              ].join('\n'),
            ),
            code: 1,
          };
        }
        if (!page.explained) return { note: L('It works again. But nobody has written down why it broke, and without that it will be back: name the cause first with pager cause N.', 'Đã chạy lại rồi. Nhưng chưa ai ghi lại vì sao nó hỏng, mà như vậy thì nó sẽ quay lại: hãy chỉ ra nguyên nhân trước bằng pager cause N.'), code: 1 };
        page.closed = true;
        lab.world.facts.add(`resolved:${incident.id}`);
        return { note: both((t) => `${t(L('Closed after', 'Đã đóng sau'))} ${age(lab.world.now - page.at)}. ${t(incident.lesson)}`) };
      }
      default:
        return { note: HELP, code: 1 };
    }
  };

/** What cannot be built again: the orders of the customers, and the copies of them. */
const keptBy = (lab: OpsLab) => ({ orders: dataSafe(lab), backups: lab.cluster.api.get('PersistentVolumeClaim', 'db-backups', SHOP) !== undefined });

/** Watches for the kind of mistake that costs a company its data, and says so at once. */
export function guard(lab: OpsLab): void {
  const before = lab.world.onAdvance;
  let last = keptBy(lab);
  lab.world.onAdvance = (now) => {
    before?.(now);
    const next = keptBy(lab);
    const lost = (last.orders && !next.orders) || (last.backups && !next.backups);
    last = next;
    if (!lost || breaking.has(lab)) return;
    lab.world.facts.add(`${WRONG}data`);
    lab.session.tell(
      next.backups
        ? L('Orders of customers are gone. In real life this is where the night gets long: restore them from the backup volume, or start over.', 'Đơn hàng của khách đã mất. Ngoài đời, từ đây đêm trực sẽ rất dài: hãy khôi phục từ ổ sao lưu, hoặc làm lại từ đầu.')
        : L('The volume with the backups is gone. Nothing in this cluster can bring it back.', 'Volume chứa các bản sao lưu đã mất. Không gì trong cluster này đưa nó trở lại được.'),
    );
  };
}
