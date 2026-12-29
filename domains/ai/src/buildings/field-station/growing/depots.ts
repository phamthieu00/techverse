import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../../text';
import { assign, inertiaOf, recentre, type Point } from '../engine/kmeans';

/** k-means on twelve delivery addresses on a map in kilometres, with three depots as the centres. */

export const ADDRESSES: readonly Point[] = [
  [1, 2], [2, 1], [2, 4], [3, 1],
  [7, 2], [8, 1], [8, 4], [9, 1],
  [4, 8], [5, 7], [6, 8], [5, 9],
];
export const FAIR_START: readonly Point[] = [[2, 1], [5, 7], [5, 9]];
export const UNLUCKY_START: readonly Point[] = [[2, 1], [3, 1], [8, 4]];

const nodes: TraceNode[] = [
  { id: 'map', kind: 'storage', label: L('Addresses', 'Địa chỉ'), caption: L('12 points, no labels', '12 điểm, không có nhãn'), position: { x: 0, y: 140 } },
  { id: 'assign', kind: 'stage', label: L('Assign', 'Phân nhóm'), caption: L('nearest centre wins', 'tâm gần nhất thắng'), position: { x: 260, y: 140 } },
  { id: 'move', kind: 'stage', label: L('Move', 'Dời tâm'), caption: L('to the middle of its points', 'về giữa các điểm của nó'), position: { x: 520, y: 40 } },
  { id: 'result', kind: 'service', label: L('Result', 'Kết quả'), caption: L('when nothing changes', 'khi không còn gì thay đổi'), position: { x: 520, y: 240 } },
];

/** Up to two decimals, and none for a round number. */
const km = (value: number) => num(value, [0, 1].find((digits) => Math.abs(value - Number(value.toFixed(digits))) < 0.005) ?? 2);
/** Vietnamese has a comma inside its numbers, so it puts a semicolon between them. */
const place = ([x, y]: Point) => say('({x}, {y})', '({x}; {y})', { x: km(x), y: km(y) });

function groupsPanel(centres: readonly Point[], groups: readonly number[], title: LocalizedText): StatePanel {
  return {
    id: 'groups',
    title,
    columns: [L('centre', 'tâm'), L('at', 'vị trí'), L('its addresses', 'các địa chỉ thuộc về nó'), L('sum of squares', 'tổng bình phương')],
    rows: centres.map((centre, i) => {
      const own = ADDRESSES.filter((_, p) => groups[p] === i);
      return [String.fromCharCode(65 + i), place(centre), { en: own.map((point) => place(point).en).join(' '), vi: own.map((point) => place(point).vi).join(' ') }, num(inertiaOf(own, own.map(() => 0), [centre]), 2)];
    }),
  };
}

/** Plays assign and move until no address changes its centre, and returns the final inertia. */
function play(t: TraceBuilder, start: readonly Point[]): number {
  let centres: readonly Point[] = start;
  let groups = assign(ADDRESSES, centres);
  t.hop('map', 'assign', {
    title: say('First assignment, inertia {n}', 'Phân nhóm lần đầu, inertia {n}', { n: num(inertiaOf(ADDRESSES, groups, centres), 1) }),
    detail: L('Every address joins the nearest centre. **Inertia** adds up the squared distances from all addresses to their centres. It is the one number k-means tries to lower.', 'Mỗi địa chỉ về với tâm gần nhất. **Inertia** cộng bình phương khoảng cách từ mọi địa chỉ tới tâm của nó. Đó là con số duy nhất mà k-means cố hạ thấp.'),
    state: [groupsPanel(centres, groups, L('Groups', 'Các nhóm'))],
  });
  for (let round = 1; ; round++) {
    centres = recentre(ADDRESSES, groups, centres);
    t.hop('assign', 'move', {
      title: say('Round {r}: centres move, inertia {n}', 'Vòng {r}: dời tâm, inertia {n}', { r: round, n: num(inertiaOf(ADDRESSES, groups, centres), 1) }),
      detail: L('Each centre goes to the mean of its addresses. For a fixed group no other place gives a smaller sum of squares.', 'Mỗi tâm chuyển về trung bình cộng của các địa chỉ thuộc nó. Với một nhóm cố định, không vị trí nào khác cho tổng bình phương nhỏ hơn.'),
      state: [groupsPanel(centres, groups, L('After the move', 'Sau khi dời tâm'))],
    });
    const next = assign(ADDRESSES, centres);
    const changed = next.filter((group, i) => group !== groups[i]).length;
    groups = next;
    const inertia = inertiaOf(ADDRESSES, groups, centres);
    t.hop('move', 'assign', {
      status: changed === 0 ? 'success' : 'delivered',
      title: changed === 0 ? L('Nobody changes sides', 'Không địa chỉ nào đổi nhóm') : say('Changing sides: {c}, inertia {n}', 'Số địa chỉ đổi nhóm: {c}, inertia {n}', { c: changed, n: num(inertia, 1) }),
      detail: changed === 0 ? L('The same groups give the same centres, so another round would repeat this one. The algorithm has **converged**.', 'Nhóm không đổi thì tâm không đổi, nên vòng nữa cũng chỉ lặp lại vòng này. Thuật toán đã **hội tụ**.') : L('A closer centre is now available there. A change of sides can only lower the sum.', 'Giờ đã có một tâm gần hơn. Đổi nhóm chỉ có thể làm tổng giảm đi.'),
      state: [groupsPanel(centres, groups, L('After the assignment', 'Sau khi phân nhóm'))],
    });
    if (changed === 0) return inertia;
  }
}

export function threeDepots(): Trace {
  const t = traceBuilder({
    id: 'ai-field-three-depots',
    title: L('Three depots look for their place', 'Ba kho hàng tìm chỗ của mình'),
    nodes,
    links: [
      { id: 'map-assign', a: 'map', b: 'assign', logical: true },
      { id: 'assign-move', a: 'assign', b: 'move', logical: true },
      { id: 'assign-result', a: 'assign', b: 'result', logical: true },
    ],
  });
  t.phase(L('A fair start', 'Khởi đầu thuận lợi'));
  t.local('map', { title: L('Twelve addresses, three depots', 'Mười hai địa chỉ, ba kho hàng'), detail: L('Positions are kilometres on a map. There is no label and no right answer to learn from: this is **unsupervised** learning. We only decide that there shall be three groups. The first centres stand on three of the addresses.', 'Vị trí tính bằng kilômét trên bản đồ. Không có nhãn và không có đáp án để học theo: đây là học **không giám sát** (unsupervised). Ta chỉ quyết định là sẽ có ba nhóm. Các tâm ban đầu nằm trên ba trong số các địa chỉ.') });
  const fair = play(t, FAIR_START);
  t.hop('assign', 'result', { status: 'success', title: say('Settled at {n}', 'Dừng ở {n}', { n: num(fair, 1) }), detail: L('Two centres began in the same corner of the map, and one of them still found its way to the group that had none.', 'Hai tâm xuất phát ở cùng một góc bản đồ, vậy mà một trong hai vẫn tìm được đường tới nhóm chưa có tâm nào.') });
  t.phase(L('An unlucky start', 'Khởi đầu không may'));
  t.local('map', { title: L('The same map, other first centres', 'Cùng bản đồ, tâm ban đầu khác'), detail: L('Two depots now start side by side in the south-west.', 'Giờ hai kho bắt đầu cạnh nhau ở phía tây nam.') });
  const unlucky = play(t, UNLUCKY_START);
  t.hop('assign', 'result', {
    status: 'error',
    title: say('Settled at {n}, five times as much', 'Dừng ở {n}, gấp năm lần', { n: num(unlucky, 1) }),
    detail: L('Two depots share four addresses, and the third serves eight from the empty land between them. No single step makes this better, so k-means stops. It only ever finds a **local** minimum. The remedy is to start several times, with first centres spread out as **k-means++** does, and to keep the run with the lowest inertia.', 'Hai kho chia nhau bốn địa chỉ, còn kho thứ ba phục vụ tám địa chỉ từ vùng đất trống ở giữa. Không bước đơn lẻ nào làm tình hình khá hơn, nên k-means dừng lại. Nó chỉ tìm được cực tiểu **cục bộ**. Cách chữa là khởi động nhiều lần, với các tâm ban đầu rải xa nhau như **k-means++** làm, rồi giữ lần chạy có inertia thấp nhất.'),
  });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'converged', summary: say('Both runs converged. One ended at {a}, the other at {b}: where k-means stops depends on where it starts.', 'Cả hai lần chạy đều hội tụ. Một lần dừng ở {a}, lần kia ở {b}: k-means dừng ở đâu phụ thuộc vào nơi nó bắt đầu.', { a: num(fair, 1), b: num(unlucky, 1) }) },
    { fair, unlucky },
  );
}
