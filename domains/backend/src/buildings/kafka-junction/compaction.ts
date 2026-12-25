import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder } from '@techverse/lab-engine';
import { say } from '../../text';

/**
 * A small model of a compacted partition, shared by the visualization and the
 * challenge. The rules are Kafka's: the cleaner never touches the active
 * segment, keeps the newest record per key of the part it cleans, keeps
 * offsets, and removes a tombstone `delete.retention.ms` after it first
 * cleaned it.
 *
 * Simplified: time is counted in hours, a pass runs when the scenario says so
 * (Kafka waits for `min.cleanable.dirty.ratio`), and nothing is batched.
 */

export interface LogRecord {
  offset: number;
  key: string;
  /** `null` is a tombstone. */
  value: string | null;
  at: number;
  /** Set by the first pass that sees a tombstone: it may be removed from then on. */
  horizon?: number;
}

export interface CleanerSettings {
  deleteRetention: number;
  /** `min.compaction.lag.ms`, in hours. */
  minLag?: number;
}

export function clean(log: LogRecord[], activeFrom: number, now: number, settings: CleanerSettings): LogRecord[] {
  const young = log.find((record) => now - record.at < (settings.minLag ?? 0));
  const end = Math.min(activeFrom, young?.offset ?? Number.POSITIVE_INFINITY);
  const latest = new Map(log.filter((record) => record.offset < end).map((record) => [record.key, record.offset]));
  return log.flatMap((record) => {
    if (record.offset >= end) return [record];
    if (latest.get(record.key) !== record.offset) return [];
    if (record.value !== null) return [record];
    if (record.horizon === undefined) return [{ ...record, horizon: now + settings.deleteRetention }];
    return now >= record.horizon ? [] : [record];
  });
}

/** What a consumer that keeps the newest value per key ends up with. */
export function applyTo(store: ReadonlyMap<string, string>, records: LogRecord[]): Map<string, string> {
  const next = new Map(store);
  for (const record of records) {
    if (record.value === null) next.delete(record.key);
    else next.set(record.key, record.value);
  }
  return next;
}

const DELETE_RETENTION = 24;

function logPanel(log: LogRecord[], activeFrom: number): StatePanel {
  return {
    id: 'log',
    nodeId: 'topic',
    title: L('Partition 0 on disk', 'Partition 0 trên đĩa'),
    columns: [same('offset'), same('key'), same('value'), same('segment')],
    rows: log.map((record) => [String(record.offset), record.key, record.value ?? 'null', record.offset >= activeFrom ? L('active', 'đang ghi') : L('closed', 'đã đóng')]),
  };
}

function storePanel(store: ReadonlyMap<string, string>): StatePanel {
  return {
    id: 'store',
    nodeId: 'search',
    title: L('What the search index knows', 'Những gì search index biết'),
    columns: [L('customer', 'khách hàng'), L('city', 'thành phố')],
    rows: store.size > 0 ? [...store].map(([key, value]) => [key, value]) : [[L('empty', 'trống'), '']],
  };
}

function stage(id: string, title: LocalizedText): TraceBuilder {
  return traceBuilder({
    id: `backend-kafka-compaction-${id}`,
    title,
    nodes: [
      { id: 'profile', kind: 'server', label: L('Profile service', 'Dịch vụ hồ sơ'), caption: L('producer', 'producer'), position: { x: 0, y: 0 } },
      { id: 'topic', kind: 'queue', label: same('customer-cities'), caption: 'cleanup.policy=compact', position: { x: 320, y: 0 } },
      { id: 'search', kind: 'database', label: L('Search index', 'Search index'), caption: L('consumer', 'consumer'), position: { x: 640, y: 0 } },
      { id: 'cleaner', kind: 'process', label: L('Log cleaner', 'Log cleaner'), caption: L('a thread in the broker', 'một luồng trong broker'), position: { x: 320, y: 170 } },
    ],
    links: [
      { id: 'produce', a: 'profile', b: 'topic', label: 'produce' },
      { id: 'fetch', a: 'topic', b: 'search', label: 'fetch' },
      { id: 'clean', a: 'cleaner', b: 'topic', label: { en: 'rewrites segments', vi: 'ghi lại segment' }, logical: true },
    ],
    lanes: ['profile', 'topic', 'cleaner', 'search'],
  });
}

const names = (log: LogRecord[]) => log.map((record) => record.offset).join(', ');

function cleanStep(t: TraceBuilder, before: LogRecord[], activeFrom: number, now: number, detail: LocalizedText): LogRecord[] {
  const after = clean(before, activeFrom, now, { deleteRetention: DELETE_RETENTION });
  const kept = new Set(after.map((record) => record.offset));
  const removed = before.filter((record) => !kept.has(record.offset));
  t.hop('cleaner', 'topic', {
    title: removed.length > 0 ? say('Remove offsets {o}', 'Xoá offset {o}', { o: names(removed) }) : L('Nothing to remove', 'Không có gì để xoá'),
    detail,
    state: [logPanel(after, activeFrom)],
  });
  return after;
}

const HISTORY: LogRecord[] = [
  { offset: 0, key: 'c-101', value: 'Hue', at: 0 },
  { offset: 1, key: 'c-102', value: 'Da Nang', at: 1 },
  { offset: 2, key: 'c-101', value: 'Hanoi', at: 5 },
];

export function keepLatest(): Trace {
  const t = stage('latest', L('Compaction keeps the newest value per key', 'Compaction giữ giá trị mới nhất của mỗi key'));
  const closed: LogRecord[] = [...HISTORY, { offset: 3, key: 'c-103', value: 'Can Tho', at: 8 }, { offset: 4, key: 'c-102', value: 'Hoi An', at: 9 }];
  const last: LogRecord = { offset: 5, key: 'c-103', value: 'Vinh', at: 26 };
  const full = [...closed, last];
  t.phase(L('Writing', 'Ghi'));
  t.hop('profile', 'topic', { title: L('Five changes, key = customer id', 'Năm thay đổi, key = mã khách hàng'), detail: L('Each record holds the complete new value for its key, not a difference. Compaction only makes sense for records of this kind.', 'Mỗi record chứa trọn giá trị mới của key, không phải phần chênh lệch. Compaction chỉ có nghĩa với loại record này.'), state: [logPanel(closed, 0)] });
  t.local('topic', { title: L('A new segment begins', 'Một segment mới bắt đầu'), detail: L('After `segment.ms` or `segment.bytes` the broker closes the file and starts another one. Only closed segments can be cleaned.', 'Sau `segment.ms` hoặc `segment.bytes`, broker đóng file và mở file khác. Chỉ những segment đã đóng mới được dọn.'), state: [logPanel(closed, 5)] });
  t.hop('profile', 'topic', { title: L('c-103 moves to Vinh', 'c-103 chuyển tới Vinh'), detail: L('This record lands in the active segment.', 'Record này nằm trong segment đang ghi.'), state: [logPanel(full, 5)] });
  t.phase(L('Cleaning', 'Dọn dẹp'));
  t.local('cleaner', { title: L('Read the closed part, note the last offset per key', 'Đọc phần đã đóng, ghi lại offset cuối của mỗi key'), detail: L('c-101 → 2, c-102 → 4, c-103 → 3. The cleaner does not look at the active segment, so it does not know about Vinh yet.', 'c-101 → 2, c-102 → 4, c-103 → 3. Cleaner không nhìn vào segment đang ghi, nên nó chưa biết tới Vinh.') });
  const after = cleanStep(t, full, 5, 30, L('Offsets 0 and 1 were overtaken by newer records. The others keep their offsets, so the log now has gaps, and the committed offsets of all consumers stay valid.', 'Offset 0 và 1 đã bị các record mới hơn thay thế. Những record khác giữ nguyên offset, nên log giờ có khoảng trống, và offset đã commit của mọi consumer vẫn đúng.'));
  t.phase(L('Reading from the beginning', 'Đọc từ đầu'));
  t.hop('topic', 'search', { title: say('Offsets {o}', 'Offset {o}', { o: names(after) }), detail: L('A new consumer gets four records instead of six. c-103 comes twice, because the active segment is not compacted. Compaction promises at least the newest value, not exactly one record.', 'Một consumer mới nhận bốn record thay vì sáu. c-103 tới hai lần, vì segment đang ghi chưa được compact. Compaction hứa có ít nhất giá trị mới nhất, không hứa mỗi key đúng một record.') });
  const store = applyTo(new Map(), after);
  t.local('search', { status: 'success', title: L('The state is complete', 'Trạng thái đầy đủ'), detail: L('Whoever applies the records in order and lets the last one win has the same state as a consumer that has been there from the start.', 'Ai áp dụng các record theo thứ tự và để record cuối thắng thì có cùng trạng thái với một consumer đã có mặt từ đầu.'), state: [storePanel(store)] });
  const complete = [...applyTo(new Map(), full)].every(([key, value]) => store.get(key) === value);
  return t.build({ ok: complete, code: complete ? 'state-complete' : 'state-lost', summary: L('Two old values are gone, all current ones are there, and the offsets did not change.', 'Hai giá trị cũ đã biến mất, mọi giá trị hiện tại còn đủ, và offset không đổi.') }, { records: after.length });
}

const DELETED: LogRecord[] = [...HISTORY, { offset: 3, key: 'c-102', value: null, at: 10 }];
const NEXT: LogRecord = { offset: 4, key: 'c-103', value: 'Can Tho', at: 26 };

export function tombstone(): Trace {
  const t = stage('tombstone', L('Deleting a key', 'Xoá một key'));
  const full = [...DELETED, NEXT];
  t.phase(L('Deleting', 'Xoá'));
  t.hop('profile', 'topic', { title: same('key=c-102, value=null'), detail: L('Customer c-102 closes the account. A record with a key and no value is a tombstone. The old values are still on disk.', 'Khách hàng c-102 đóng tài khoản. Record có key mà không có giá trị gọi là tombstone. Các giá trị cũ vẫn còn trên đĩa.'), state: [logPanel(DELETED, 3)] });
  t.hop('topic', 'search', { title: L('Offset 3 is delivered', 'Offset 3 được giao'), detail: L('The consumer has to treat null as a deletion. Code that parses the value without checking crashes here.', 'Consumer phải hiểu null là lệnh xoá. Code nào phân tích giá trị mà không kiểm tra sẽ sập ở đây.'), state: [storePanel(applyTo(new Map(), DELETED))] });
  t.phase(L('First pass', 'Lượt dọn thứ nhất'));
  const first = cleanStep(t, full, 4, 30, L('The old values of c-101 and c-102 go. The tombstone stays, for consumers that have not seen it yet. From now on `delete.retention.ms` runs, 24 hours by default.', 'Giá trị cũ của c-101 và c-102 bị xoá. Tombstone ở lại, dành cho những consumer chưa thấy nó. Từ lúc này `delete.retention.ms` bắt đầu chạy, mặc định 24 giờ.'));
  t.hop('topic', 'search', { title: L('Another consumer, ten hours later', 'Một consumer khác, mười giờ sau'), detail: L('It may still have c-102 from an earlier run. It gets the tombstone in time and deletes the key.', 'Nó có thể còn giữ c-102 từ lần chạy trước. Nó nhận được tombstone kịp lúc và xoá key.'), state: [storePanel(applyTo(new Map([['c-102', 'Da Nang']]), first))] });
  t.phase(L('Second pass', 'Lượt dọn thứ hai'));
  const second = cleanStep(t, first, 4, 60, L('More than 24 hours after the first pass, the tombstone itself may go. Now nothing in the topic says that c-102 ever existed.', 'Hơn 24 giờ sau lượt thứ nhất, chính tombstone cũng được phép xoá. Giờ trong topic không còn gì cho thấy c-102 từng tồn tại.'));
  const store = applyTo(new Map(), second);
  t.local('search', { status: 'success', title: L('A rebuild finds two customers', 'Dựng lại từ đầu thấy hai khách hàng'), detail: L('Whoever starts from an empty store never hears of c-102, which is correct.', 'Ai bắt đầu từ một kho trống sẽ không bao giờ nghe tới c-102, và như vậy là đúng.'), state: [storePanel(store)] });
  const gone = !store.has('c-102') && !second.some((record) => record.key === 'c-102');
  return t.build({ ok: gone, code: gone ? 'deleted' : 'still-there', summary: L('The key is gone everywhere. That took two passes and more than a day, so compaction is not an instant deletion.', 'Key đã biến mất ở mọi nơi. Việc đó cần hai lượt dọn và hơn một ngày, nên compaction không phải là xoá tức thì.') }, { records: second.length });
}

export function lateConsumer(): Trace {
  const t = stage('late', L('A consumer that was away too long', 'Một consumer vắng mặt quá lâu'));
  const full = [...DELETED, NEXT];
  const before = applyTo(new Map(), HISTORY);
  t.phase(L('Friday', 'Thứ Sáu'));
  t.hop('topic', 'search', { title: L('Offsets 0 to 2, commit 3', 'Offset 0 đến 2, commit 3'), detail: L('The search index is up to date and knows two customers.', 'Search index đang cập nhật kịp thời và biết hai khách hàng.'), state: [storePanel(before)] });
  t.local('search', { status: 'error', title: L('The consumer stops', 'Consumer dừng lại'), detail: L('Its disk is full, and nobody looks at the alert before Monday. The store on disk stays as it is.', 'Đĩa của nó đầy, và tới thứ Hai mới có người xem cảnh báo. Kho dữ liệu trên đĩa vẫn giữ nguyên.') });
  t.hop('profile', 'topic', { title: same('key=c-102, value=null'), detail: L('In the meantime customer c-102 closes the account.', 'Trong lúc đó khách hàng c-102 đóng tài khoản.'), state: [logPanel(DELETED, 3)] });
  t.phase(L('The weekend', 'Cuối tuần'));
  const first = cleanStep(t, full, 4, 30, L('First pass: the old values go, the tombstone stays for 24 hours.', 'Lượt thứ nhất: các giá trị cũ bị xoá, tombstone ở lại thêm 24 giờ.'));
  const second = cleanStep(t, first, 4, 60, L('Second pass: the time is up, the tombstone is removed. Kafka does not check whether every group has read it.', 'Lượt thứ hai: hết hạn, tombstone bị xoá. Kafka không kiểm tra xem mọi group đã đọc nó hay chưa.'));
  t.phase(L('Monday', 'Thứ Hai'));
  const missed = second.filter((record) => record.offset >= 3);
  t.hop('topic', 'search', { title: say('Fetch from offset 3: get {o}', 'Fetch từ offset 3: nhận {o}', { o: names(missed) }), detail: L('Offset 3 no longer exists, so the broker continues with the next one. That is normal in a compacted topic: no error, no warning.', 'Offset 3 không còn nữa, nên broker đi tiếp với record kế tiếp. Trong một topic được compact, đó là chuyện bình thường: không lỗi, không cảnh báo.') });
  const store = applyTo(before, missed);
  const ghost = store.has('c-102');
  t.local('search', { status: ghost ? 'error' : 'success', title: ghost ? L('c-102 is still in the index', 'c-102 vẫn còn trong index') : L('The index is correct', 'Index đúng'), detail: L('The lag is zero, every dashboard is green, and a deleted customer can still be found. `delete.retention.ms` must be longer than your longest outage, or a consumer that was away longer must start again with an empty store from offset 0.', 'Lag bằng 0, mọi dashboard đều xanh, mà một khách hàng đã xoá vẫn tìm thấy được. `delete.retention.ms` phải dài hơn lần gián đoạn lâu nhất của bạn, nếu không thì consumer vắng lâu hơn mức đó phải bắt đầu lại với kho trống từ offset 0.'), state: [storePanel(store)] });
  return t.build({ ok: !ghost, code: ghost ? 'ghost' : 'deleted', summary: L('The tombstone was removed before the consumer came back, so the deleted customer lives on in the search index.', 'Tombstone đã bị xoá trước khi consumer quay lại, nên khách hàng đã xoá vẫn sống tiếp trong search index.') }, { records: second.length });
}
