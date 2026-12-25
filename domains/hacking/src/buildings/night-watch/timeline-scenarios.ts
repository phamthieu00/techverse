import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace } from '@techverse/lab-engine';
import { at, clockError, clockText, corrected, DAY, gaps, HOUR, MINUTE, printed, UTC, utcText, type Clock } from './clocks';

/**
 * One night, five log lines, three sources. Merged as printed, then merged
 * after both corrections, and finally with the local log cut open.
 */

type SourceId = 'gateway' | 'shop' | 'database';

const CLOCKS: Record<SourceId, Clock> = {
  // Writes Vietnamese time without saying so.
  gateway: { zone: 7 * HOUR, ahead: 0 },
  shop: UTC,
  // An appliance that lost its time server in spring.
  database: { zone: 0, ahead: -26 * MINUTE },
};

interface Event {
  source: SourceId;
  real: number;
  text: string;
}

const NIGHT: Event[] = [
  { source: 'gateway', real: at(2, 10, 4), text: 'session start user=maint' },
  { source: 'shop', real: at(2, 14, 30), text: 'Accepted password for maint' },
  { source: 'shop', real: at(2, 19, 12), text: 'sudo: maint : COMMAND=/bin/bash' },
  { source: 'database', real: at(2, 25, 41), text: 'COPY customers TO STDOUT' },
  { source: 'gateway', real: at(2, 38, 20), text: 'session end user=maint out=48MB' },
];

/** A nightly job writes to the shop's log and to the database at the same moment. */
const ANCHOR = at(1, 0, 0);

const LABEL: Record<SourceId, LocalizedText> = { gateway: L('VPN gateway', 'Cổng VPN'), shop: L('Shop server', 'Máy chủ cửa hàng'), database: L('Database', 'Cơ sở dữ liệu') };
const shown = (event: Event): number => printed(event.real, CLOCKS[event.source]);

/** The order in which the events appear if each source is read with the given clocks. */
export const merge = (assumed: Record<SourceId, Clock>): Event[] => [...NIGHT].sort((a, b) => corrected(shown(a), assumed[a.source]) - corrected(shown(b), assumed[b.source]));
export const AS_PRINTED: Record<SourceId, Clock> = { gateway: UTC, shop: UTC, database: UTC };
export const inOrder = (events: readonly Event[]): boolean => events.every((event, index) => event === NIGHT[index]);

function builder(id: string, title: LocalizedText) {
  return traceBuilder({
    id: `hacking-one-timeline-${id}`,
    title,
    nodes: [
      { id: 'gateway', kind: 'nat', label: LABEL.gateway, caption: L('local time, no zone', 'giờ địa phương, không ghi múi giờ'), position: { x: 0, y: 0 } },
      { id: 'shop', kind: 'server', label: LABEL.shop, caption: 'UTC', position: { x: 0, y: 130 } },
      { id: 'database', kind: 'database', label: LABEL.database, caption: L('UTC, clock is wrong', 'UTC, đồng hồ sai'), position: { x: 0, y: 260 } },
      { id: 'desk', kind: 'client', label: L('Investigator', 'Người điều tra'), caption: L('one table', 'một bảng duy nhất'), position: { x: 360, y: 130 } },
      { id: 'copy', kind: 'storage', label: L('Log server', 'Máy chủ log'), caption: L('received lines', 'các dòng đã nhận'), position: { x: 360, y: 320 } },
    ],
    links: [
      { id: 'gateway-desk', a: 'gateway', b: 'desk' },
      { id: 'shop-desk', a: 'shop', b: 'desk' },
      { id: 'database-desk', a: 'database', b: 'desk' },
      { id: 'shop-copy', a: 'shop', b: 'copy', logical: true },
      { id: 'copy-desk', a: 'copy', b: 'desk' },
    ],
    lanes: ['gateway', 'shop', 'database', 'desk', 'copy'],
  });
}

const lines = (source: SourceId): Label[][] => NIGHT.filter((event) => event.source === source).map((event) => [`${clockText(shown(event))} ${event.text}`]);
const rawPanel = (source: SourceId): StatePanel => ({ id: `raw-${source}`, nodeId: source, title: L('As printed', 'Đúng như log in ra'), rows: lines(source) });

const merged = (assumed: Record<SourceId, Clock>, title: LocalizedText): StatePanel => ({
  id: 'merged',
  nodeId: 'desk',
  title,
  columns: [L('time', 'thời gian'), L('source', 'nguồn'), L('event', 'sự kiện')],
  rows: merge(assumed).map((event) => [clockText(corrected(shown(event), assumed[event.source])), LABEL[event.source], event.text]),
});

const collect = (t: ReturnType<typeof builder>): void => {
  t.phase(L('Three sources', 'Ba nguồn'));
  t.hop('gateway', 'desk', { title: L('Lines from the gateway', 'Các dòng từ cổng VPN'), detail: L('Morning hours, although it was night on the servers. The lines carry no zone, so nothing about them looks wrong.', 'Giờ buổi sáng, dù trên các máy chủ lúc đó là ban đêm. Dòng log không ghi múi giờ, nên nhìn không thấy có gì sai.'), state: [rawPanel('gateway')] });
  t.hop('shop', 'desk', { title: L('Lines from the shop', 'Các dòng từ cửa hàng'), detail: L('UTC, from a clock that is synchronised.', 'UTC, từ một đồng hồ được đồng bộ.'), state: [rawPanel('shop')] });
  t.hop('database', 'desk', { title: L('Lines from the database', 'Các dòng từ cơ sở dữ liệu'), detail: L('UTC as well, by its own account.', 'Theo lời nó thì cũng là UTC.'), state: [rawPanel('database')] });
};

export function mergedAsPrinted(): Trace {
  const t = builder('printed', L('Merged as printed', 'Gộp đúng như in ra'));
  collect(t);
  t.phase(L('One table', 'Một bảng duy nhất'));
  t.local('desk', { status: 'error', title: L('Sorted by the printed time', 'Sắp theo giờ in ra'), detail: L('Five lines, neatly in order, and the order is invented.', 'Năm dòng, thứ tự gọn gàng, và thứ tự đó là bịa.'), state: [merged(AS_PRINTED, L('Sorted as printed', 'Sắp theo giờ in ra'))] });
  t.local('desk', { status: 'error', title: L('The data leaves before anybody logs in', 'Dữ liệu ra đi trước khi có ai đăng nhập'), detail: L('That cannot be. When an effect comes before its cause, suspect a clock before you suspect a second intruder.', 'Không thể như vậy được. Khi kết quả đến trước nguyên nhân, hãy nghi đồng hồ trước khi nghi có kẻ xâm nhập thứ hai.') });
  t.local('desk', { status: 'error', title: L('And the session at the gateway seems unrelated', 'Còn phiên ở cổng VPN trông chẳng liên quan'), detail: L('It appears seven hours later. A report written now would say that the entry point is unknown.', 'Nó hiện ra muộn hơn bảy tiếng. Báo cáo viết lúc này sẽ ghi là không rõ lối vào.') });
  const ok = inOrder(merge(AS_PRINTED));
  return t.build({ ok, code: ok ? 'consistent' : 'wrong-order', summary: L('A tidy table that tells a story which never happened.', 'Một bảng gọn gàng kể một câu chuyện chưa từng xảy ra.') }, { inOrder: ok });
}

export function mergedCorrected(): Trace {
  const t = builder('corrected', L('Merged after two corrections', 'Gộp sau hai lần hiệu chỉnh'));
  collect(t);
  t.phase(L('Correct each source', 'Hiệu chỉnh từng nguồn'));
  t.hop('desk', 'gateway', { title: L('Which zone do you write in?', 'Anh ghi theo múi giờ nào?'), detail: L('The answer is in the configuration, not in the log: UTC+7. Seven hours are subtracted from every line.', 'Câu trả lời nằm trong cấu hình, không nằm trong log: UTC+7. Trừ bảy tiếng ở mọi dòng.') });
  const error = clockError(printed(ANCHOR, CLOCKS.database), CLOCKS.database.zone, ANCHOR);
  t.hop('desk', 'database', {
    title: L('How wrong is your clock?', 'Đồng hồ của anh sai bao nhiêu?'),
    detail: L('Take an event that a trusted source recorded too. The nightly job writes to both at the same moment, so the difference between the two lines is the error of the clock.', 'Hãy lấy một sự kiện mà một nguồn đáng tin cũng ghi lại. Tác vụ hằng đêm ghi vào cả hai nơi cùng một lúc, nên chênh lệch giữa hai dòng chính là độ sai của đồng hồ.'),
    state: [{ id: 'anchor', nodeId: 'database', title: L('The nightly job, seen twice', 'Tác vụ hằng đêm, nhìn từ hai nơi'), rows: [{ label: LABEL.shop, value: clockText(ANCHOR) }, { label: LABEL.database, value: clockText(printed(ANCHOR, CLOCKS.database)) }, { label: L('error', 'độ sai'), value: `${error / MINUTE} min`, changed: true }] }],
  });
  const assumed = { ...CLOCKS, database: { zone: 0, ahead: error } };
  t.phase(L('One table', 'Một bảng duy nhất'));
  t.local('desk', { status: 'success', title: L('Sorted by corrected UTC', 'Sắp theo UTC đã hiệu chỉnh'), detail: L('Session, login, root, copy, end of session. Keep the original line next to the corrected time, so that somebody else can check the arithmetic.', 'Phiên VPN, đăng nhập, root, chép dữ liệu, hết phiên. Hãy giữ dòng gốc cạnh giờ đã hiệu chỉnh, để người khác kiểm tra được phép tính.'), state: [merged(assumed, L('UTC, corrected', 'UTC, đã hiệu chỉnh'))] });
  t.local('desk', { status: 'success', title: L('Now the sources support each other', 'Giờ các nguồn chống lưng cho nhau'), detail: L('The gateway saw 48 MB leave in the session in which the database copied the customer table. Three machines tell the same story.', 'Cổng VPN thấy 48 MB đi ra đúng trong phiên mà cơ sở dữ liệu chép bảng khách hàng. Ba cỗ máy cùng kể một câu chuyện.') });
  const ok = inOrder(merge(assumed));
  return t.build({ ok, code: ok ? 'consistent' : 'wrong-order', summary: L('Cause before effect, and three sources that agree.', 'Nguyên nhân trước kết quả, và ba nguồn khớp nhau.') }, { inOrder: ok, databaseError: error });
}

// --- The log that was cut open ---------------------------------------------------

/** The shop writes a line at least every five minutes, because a health check logs in. */
const USUAL = 5 * MINUTE;
const HEARTBEATS = Array.from({ length: 13 }, (_, index) => at(2, 0) + index * USUAL);
const CUT = { from: at(2, 12), to: at(2, 41) };
export const localTimes = (): number[] => HEARTBEATS.filter((time) => time < CUT.from || time > CUT.to);

export function cutOpen(): Trace {
  const t = builder('cut', L('A log with a hole in it', 'Một file log bị thủng'));
  const holes = gaps(localTimes(), USUAL);
  const [hole] = holes;
  t.phase(L('What the machine says', 'Máy nói gì'));
  t.hop('shop', 'desk', { title: L('The local log shows no intruder', 'Log trên máy không cho thấy kẻ xâm nhập nào'), detail: L('No foreign login, no sudo. Whoever became root had the time to remove their lines.', 'Không có đăng nhập lạ, không có sudo. Kẻ đã lên được root thì có đủ thời gian xoá dòng của mình.') });
  t.hop('shop', 'desk', {
    status: 'info',
    title: L('A script claims to be old', 'Một script khai là đã cũ'),
    detail: L('Its modification time was set back by two years, which any owner of a file may do. The change time was not: the kernel sets it to the present whenever the file or its metadata changes, and there is no system call to choose it. Root could move the clock or write to the raw disk, but that leaves other traces.', 'Thời điểm sửa đổi của nó đã bị chỉnh lùi hai năm, việc mà chủ file nào cũng làm được. Thời điểm thay đổi thì không: kernel đặt nó bằng giờ hiện tại mỗi khi file hay metadata của file thay đổi, và không có lời gọi hệ thống nào để tự chọn. Root có thể vặn đồng hồ hoặc ghi thẳng vào đĩa, nhưng việc đó để lại dấu vết khác.'),
    state: [{ id: 'stat', nodeId: 'shop', title: same('stat /etc/cron.daily/logrotate2'), rows: [{ label: 'Modify (mtime)', value: utcText(DAY - 731 * 24 * HOUR) }, { label: 'Change (ctime)', value: utcText(at(2, 22, 5)), changed: true }] }],
  });
  t.phase(L('The silence speaks', 'Sự im lặng lên tiếng'));
  t.local('desk', {
    status: 'success',
    title: hole ? { en: `Nothing between ${clockText(hole.from)} and ${clockText(hole.to)}`, vi: `Không có gì từ ${clockText(hole.from)} tới ${clockText(hole.to)}` } : L('No gap', 'Không có khoảng trống'),
    detail: L('A health check logs in every five minutes, day and night. Its lines are missing as well. Nobody deletes single lines carefully enough to leave the ordinary ones in place.', 'Một health check đăng nhập mỗi năm phút, cả ngày lẫn đêm. Các dòng của nó cũng mất luôn. Hiếm ai xoá từng dòng khéo tới mức chừa lại những dòng bình thường.'),
    state: [{ id: 'gap', nodeId: 'desk', title: L('Lines of the health check', 'Các dòng của health check'), rows: HEARTBEATS.map((time) => ({ label: clockText(time), value: localTimes().includes(time) ? L('present', 'có') : L('missing', 'mất'), ...(localTimes().includes(time) ? {} : { changed: true }) })) }],
  });
  t.local('desk', { title: L('A window instead of an answer', 'Một khung giờ thay vì một câu trả lời'), detail: L('The gap does not say who it was. It says when to look, on every machine that was out of the intruder’s reach.', 'Khoảng trống không nói đó là ai. Nó nói phải nhìn vào lúc nào, trên mọi máy mà kẻ xâm nhập không với tới.') });
  t.phase(L('What left the machine in time', 'Những gì kịp rời khỏi máy'));
  t.hop('shop', 'copy', { status: 'info', title: L('Each line had been sent on as it was written', 'Từng dòng đã được gửi đi ngay khi ghi'), detail: L('That happened during the night, before the file was cut.', 'Việc đó diễn ra ngay trong đêm, trước khi file bị cắt.') });
  t.hop('copy', 'desk', { status: 'success', title: L('The missing lines', 'Những dòng bị mất'), detail: L('The copy also has a time of its own: the moment the line arrived. That one was written by a clock the intruder never touched.', 'Bản sao còn có mốc giờ riêng của nó: lúc dòng log tới nơi. Mốc này do một đồng hồ mà kẻ xâm nhập chưa từng chạm vào ghi lại.'), state: [{ id: 'copy', nodeId: 'copy', title: L('From the log server', 'Từ máy chủ log'), rows: NIGHT.filter((event) => event.source === 'shop').map((event) => [`${clockText(event.real)} ${event.text}`]) }] });
  return t.build({ ok: true, code: 'gap-explained', summary: L('Deleting the lines hid what happened and showed when.', 'Việc xoá dòng log che đi chuyện đã xảy ra, và lại chỉ ra nó xảy ra lúc nào.') }, { gaps: holes.length, minutes: hole ? (hole.to - hole.from) / MINUTE : 0 });
}
