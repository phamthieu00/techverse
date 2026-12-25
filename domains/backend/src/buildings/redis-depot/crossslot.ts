import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, say } from '../../text';
import { hashed, keySlot, shardOf, shards, type Shard } from './cluster';
import { cli, terminal } from './redis';

/**
 * Challenge: the shop moves from one Redis to a cluster of three shards, and
 * every checkout fails with CROSSSLOT. The checkout script touches three keys
 * of one cart that hash to three slots. The right answer is a hash tag around
 * the cart id; one tag for everything puts 15 GB on a shard that has 8.
 *
 * Slots are computed with the real CRC16. Simplified: all carts are equally
 * large and evenly spread, and memory is the only limit of a shard.
 */

type FixId = 'more-shards' | 'full-coverage' | 'one-tag' | 'pipeline' | 'cart-tag';
type KeyStyle = 'plain' | 'one-tag' | 'cart-tag';

interface Setup {
  style: KeyStyle;
  shardCount: number;
  /** Three separate commands instead of one script. */
  split: boolean;
  fullCoverage: boolean;
}

const CARTS = ['48213', '48214', '50977', '51302', '51388'];
/** This pod is killed in the middle of its checkout. */
const KILLED = '50977';
const DATA_GB = 15;
const LIMIT_GB = 8;
const CART_SAMPLE = 3_000;
const FAMILIES = ['cart', 'hold', 'coupon'];

const BASE: Setup = { style: 'plain', shardCount: 3, split: false, fullCoverage: true };
const SETUPS: Record<FixId, Setup> = {
  'more-shards': { ...BASE, shardCount: 6 },
  'full-coverage': { ...BASE, fullCoverage: false },
  'one-tag': { ...BASE, style: 'one-tag' },
  pipeline: { ...BASE, split: true },
  'cart-tag': { ...BASE, style: 'cart-tag' },
};

function keysOf(cart: string, style: KeyStyle): string[] {
  return FAMILIES.map((family) => (style === 'one-tag' ? `${family}:{shop}:${cart}` : style === 'cart-tag' ? `${family}:{${cart}}` : `${family}:${cart}`));
}

function memory(setup: Setup): { shard: Shard; gb: number }[] {
  const cluster = shards(setup.shardCount);
  const counts = new Map(cluster.map((shard) => [shard.name, 0]));
  for (let i = 0; i < CART_SAMPLE; i += 1) {
    for (const key of keysOf(String(40_000 + i * 7), setup.style)) {
      const shard = shardOf(cluster, keySlot(key));
      counts.set(shard.name, (counts.get(shard.name) ?? 0) + 1);
    }
  }
  return cluster.map((shard) => ({ shard, gb: Math.round((DATA_GB * 10 * (counts.get(shard.name) ?? 0)) / (CART_SAMPLE * FAMILIES.length)) / 10 }));
}

type Result = 'ok' | 'crossslot' | 'oom' | 'half-done';

function checkout(cart: string, setup: Setup): { keys: string[]; slots: number[]; shard: Shard; result: Result } {
  const cluster = shards(setup.shardCount);
  const keys = keysOf(cart, setup.style);
  const slots = keys.map(keySlot);
  const shard = shardOf(cluster, slots[0] ?? 0);
  const used = memory(setup).find((entry) => entry.shard.name === shard.name)?.gb ?? 0;
  const oneSlot = new Set(slots).size === 1;
  const result: Result = !setup.split && !oneSlot ? 'crossslot' : used > LIMIT_GB ? 'oom' : setup.split && cart === KILLED ? 'half-done' : 'ok';
  return { keys, slots, shard, result };
}

const ERRORS: Record<Result, string> = {
  ok: '',
  crossslot: "CROSSSLOT Keys in request don't hash to the same slot",
  oom: "OOM command not allowed when used memory > 'maxmemory'.",
  'half-done': '',
};

const LINKS = (cluster: Shard[]): TraceLink[] => cluster.map((shard) => ({ id: `app-${shard.name}`, a: 'app', b: shard.name, label: 'RESP' }));
const NODES = (cluster: Shard[]): TraceNode[] => [
  { id: 'app', kind: 'server', label: L('Checkout service', 'Dịch vụ thanh toán'), caption: 'checkout.lua', position: { x: 0, y: 60 * (cluster.length - 1) } },
  ...cluster.map((shard, index): TraceNode => ({ id: shard.name, kind: 'cache', label: same(shard.name), caption: `slots ${shard.from}-${shard.to}`, position: { x: 420, y: index * 120 } })),
];

const DETAIL: Record<Result, LocalizedText> = {
  ok: L('All three keys were changed in one step, with nothing in between.', 'Cả ba key được thay đổi trong một bước, không gì chen vào giữa.'),
  crossslot: L('The node compares the slots of all keys before it runs anything. They differ, so the script does not start.', 'Node so slot của mọi key trước khi chạy bất cứ thứ gì. Chúng khác nhau, nên script không được bắt đầu.'),
  oom: L('The shard is full. With `noeviction`, commands that need memory are refused.', 'Shard đã đầy. Với `noeviction`, các lệnh cần thêm bộ nhớ bị từ chối.'),
  'half-done': L('The pod is killed after the first command. The cart is empty, the stock was never held, the coupon is not marked as used. Nobody will finish or undo this.', 'Pod bị kill sau lệnh đầu tiên. Giỏ hàng đã trống, tồn kho chưa hề được giữ, mã giảm giá chưa bị đánh dấu là đã dùng. Sẽ không ai làm nốt hay hoàn tác việc này.'),
};

function simulate(fix?: FixId): Trace {
  const setup = fix ? SETUPS[fix] : BASE;
  const cluster = shards(setup.shardCount);
  const usage = memory(setup);
  const t = traceBuilder({ id: fix ? `backend-redis-crossslot-${fix}` : 'backend-redis-crossslot', title: L('Five checkouts on the cluster', 'Năm lượt thanh toán trên cluster'), nodes: NODES(cluster), links: LINKS(cluster) });
  const counts = { ok: 0, failed: 0, halfDone: 0 };
  for (const cart of CARTS) {
    const run = checkout(cart, setup);
    if (run.result === 'ok') counts.ok += 1;
    else if (run.result === 'half-done') counts.halfDone += 1;
    else counts.failed += 1;
    t.phase(say('Cart {c}', 'Giỏ {c}', { c: cart }));
    t.hop('app', run.shard.name, {
      title: setup.split ? same(`DEL ${run.keys[0] ?? ''}, …`) : same(`EVALSHA 9c1f… 3 ${run.keys.join(' ')}`),
      detail: say('Slots {s}. The first one belongs to {n}.', 'Slot {s}. Slot đầu thuộc về {n}.', { s: run.slots.join(', '), n: run.shard.name }),
    });
    t.hop(run.shard.name, 'app', { status: run.result === 'ok' ? 'success' : 'error', title: run.result === 'ok' ? same('(integer) 1') : run.result === 'half-done' ? L('Interrupted', 'Bị gián đoạn') : same(`(error) ${ERRORS[run.result]}`), detail: run.result === 'ok' && setup.split ? L('Three commands, one after the other, each to the node that owns its key.', 'Ba lệnh, lần lượt từng lệnh, mỗi lệnh tới node sở hữu key đó.') : DETAIL[run.result] });
  }
  const largest = Math.max(...usage.map((entry) => entry.gb));
  const ok = counts.ok === CARTS.length && largest <= LIMIT_GB;
  const summary = say('{ok} of {n} checkouts are complete, {h} stopped halfway. The fullest shard would hold {g} of {l} GB.', '{ok} trên {n} lượt thanh toán hoàn tất, {h} lượt dừng giữa chừng. Shard đầy nhất sẽ chứa {g} trên {l} GB.', { ok: counts.ok, n: CARTS.length, h: counts.halfDone, g: decimal(largest), l: LIMIT_GB });
  t.phase(L('Result', 'Kết quả'));
  t.local('app', { status: ok ? 'success' : 'error', title: L('After five checkouts', 'Sau năm lượt thanh toán'), detail: summary, state: [terminal('memory', 'app', L('Memory per shard', 'Bộ nhớ mỗi shard'), 'used / maxmemory', usage.map((entry) => `${entry.shard.name}  ${entry.gb.toFixed(1)}G / ${LIMIT_GB.toFixed(1)}G`))] });
  return t.build({ ok, code: ok ? 'atomic-and-spread' : counts.halfDone > 0 ? 'half-done' : 'rejected', summary }, { ok: counts.ok, failed: counts.failed, halfDone: counts.halfDone, largest });
}

function appLog(): string {
  return CARTS.map((cart, index) => {
    const run = checkout(cart, BASE);
    return `10:02:${String(11 + index * 7).padStart(2, '0')} checkout cart=${cart} node=${run.shard.address} ${run.result === 'ok' ? 'done' : `failed: ${ERRORS[run.result]}`}`;
  }).join('\n');
}

const keyslots = () =>
  keysOf(CARTS[0] ?? '', 'plain')
    .flatMap((key) => [`192.0.2.21:6379> CLUSTER KEYSLOT ${key}`, ...cli(keySlot(key))])
    .join('\n');

function clusterCheck(): string {
  const usage = memory(BASE);
  return [
    ...usage.map(({ shard, gb }) => `${shard.address} (${crcId(shard.name)}...) -> ${Math.round((gb * 1_000_000) / 5)} keys | ${shard.to - shard.from + 1} slots | 1 slaves.`),
    '[OK] All nodes agree about slots configuration.',
    '>>> Check for open slots...',
    '>>> Check slots coverage...',
    '[OK] All 16384 slots covered.',
  ].join('\n');
}

const crcId = (name: string) => (keySlot(name) + 0x4a11_0000).toString(16).slice(0, 8);

function info(): string {
  return memory(BASE)
    .map(({ shard, gb }) => `${shard.address}  used_memory_human:${gb.toFixed(2)}G  maxmemory_human:${LIMIT_GB.toFixed(2)}G  maxmemory_policy:noeviction`)
    .join('\n');
}

function script(): string {
  const [cart, hold, coupon] = keysOf('$id', 'plain');
  return ['-- called with 3 keys:', `--   ${cart ?? ''}   ${hold ?? ''}   ${coupon ?? ''}`, "local items = redis.call('HGETALL', KEYS[1])", "if #items == 0 then return 0 end", "redis.call('HSET', KEYS[2], unpack(items))", "redis.call('EXPIRE', KEYS[2], 900)", "redis.call('SET', KEYS[3], 'used')", "redis.call('DEL', KEYS[1])", 'return 1'].join('\n');
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'more-shards': L(
    'Six shards, the same error. The rule is about **slots**, not about machines: the three keys lie in three of 16,384 slots, and even two keys on the same node are refused if their slots differ. More shards help with memory and load, and make coincidences rarer still.',
    'Sáu shard, vẫn lỗi cũ. Quy tắc nói về **slot**, không nói về máy: ba key nằm ở ba trong 16.384 slot, và kể cả hai key trên cùng một node cũng bị từ chối nếu khác slot. Thêm shard giúp về bộ nhớ và tải, còn sự trùng hợp thì càng hiếm hơn.',
  ),
  'full-coverage': L(
    'Nothing changes. `cluster-require-full-coverage` decides whether the cluster keeps answering while some slots have no node. Here all 16,384 slots are served, as the check shows. The option has nothing to do with commands on several keys.',
    'Không có gì thay đổi. `cluster-require-full-coverage` quyết định cluster có tiếp tục trả lời hay không khi một số slot không có node phục vụ. Ở đây cả 16.384 slot đều được phục vụ, như kết quả kiểm tra cho thấy. Tuỳ chọn này không liên quan tới lệnh trên nhiều key.',
  ),
  'one-tag': L(
    `The error is gone, because everything now has the same slot, and therefore lives on one shard. ${DATA_GB} GB do not fit into ${LIMIT_GB} GB, so that shard refuses writes while the other two are empty. A hash tag must name something small. With one tag for the whole shop you pay for a cluster and use a single node.`,
    `Hết lỗi, vì giờ mọi thứ có cùng slot, và do đó nằm trên cùng một shard. ${DATA_GB} GB không vừa trong ${LIMIT_GB} GB, nên shard đó từ chối ghi trong khi hai shard kia trống trơn. Hash tag phải gọi tên một thứ nhỏ. Với một tag cho cả cửa hàng, bạn trả tiền cho một cluster mà chỉ dùng một node.`,
  ),
  pipeline: L(
    'Single commands may go to different nodes, so the errors stop. What is lost is the reason for the script: the three changes no longer happen together. One pod was killed after the first command, and cart 50977 is now empty without any stock being held. This would show up once in a while, in production, as a customer with an empty cart.',
    'Từng lệnh riêng có thể đi tới các node khác nhau, nên hết lỗi. Thứ bị mất là chính lý do có script: ba thay đổi không còn xảy ra cùng nhau. Một pod bị kill sau lệnh đầu tiên, và giỏ 50977 giờ trống trong khi chưa giữ hàng nào. Chuyện này sẽ thỉnh thoảng hiện ra trong production, dưới dạng một khách có giỏ hàng trống không.',
  ),
  'cart-tag': L(
    'Only the text between the braces is hashed, so the three keys of a cart share a slot, and the script runs as one step again. Different carts still land in different slots, and the shards stay evenly filled. The old keys must be moved: for the length of their TTL, read the old name when the new one is missing.',
    'Chỉ phần chữ giữa hai dấu ngoặc nhọn được băm, nên ba key của một giỏ có chung slot, và script lại chạy như một bước. Các giỏ khác nhau vẫn rơi vào các slot khác nhau, và các shard vẫn đầy đều. Key cũ phải được chuyển đi: trong thời gian bằng TTL của chúng, hãy đọc tên cũ khi chưa có tên mới.',
  ),
};

export const crossSlot: ChallengeDefinition = {
  brief: L(
    `The shop’s Redis has outgrown one machine: ${DATA_GB} GB of carts, held stock and coupons. This morning it was moved to a Redis Cluster of three shards with ${LIMIT_GB} GB each. Browsing works. Every checkout fails. The checkout runs a small Lua script that empties the cart, holds the stock and marks the coupon in **one** step, because an earlier version without the script lost carts whenever a pod was restarted. In staging, with a single Redis, all tests pass.`,
    `Redis của cửa hàng đã lớn quá một máy: ${DATA_GB} GB giỏ hàng, hàng đang giữ và mã giảm giá. Sáng nay nó được chuyển sang một Redis Cluster gồm ba shard, mỗi shard ${LIMIT_GB} GB. Xem hàng thì chạy. Mọi lượt thanh toán đều lỗi. Bước thanh toán chạy một script Lua nhỏ để làm trống giỏ, giữ hàng và đánh dấu mã giảm giá trong **một** bước, vì bản trước đây không dùng script đã làm mất giỏ hàng mỗi khi pod khởi động lại. Ở staging, với một Redis đơn, mọi bài test đều qua.`,
  ),
  objective: L('All checkouts complete, each as a single step, and no shard needs more memory than it has.', 'Mọi lượt thanh toán hoàn tất, mỗi lượt là một bước duy nhất, và không shard nào cần nhiều bộ nhớ hơn mức nó có.'),
  symptom: () => simulate(),
  diagnostics: [
    { id: 'log', label: L('Read the log of the checkout service', 'Đọc log của dịch vụ thanh toán'), command: 'kubectl logs deploy/checkout --since=1m', run: appLog },
    { id: 'script', label: L('Look at the script and its keys', 'Xem script và các key của nó'), command: 'cat checkout.lua', run: script },
    { id: 'keyslot', label: L('Ask for the slots of one cart’s keys', 'Hỏi slot của các key thuộc một giỏ hàng'), command: 'redis-cli -h 192.0.2.21 -c', run: keyslots },
    { id: 'check', label: L('Check the cluster', 'Kiểm tra cluster'), command: 'redis-cli --cluster check 192.0.2.21:6379', run: clusterCheck },
    { id: 'memory', label: L('Compare memory use and limits', 'So mức dùng bộ nhớ với giới hạn'), command: "for n in 21 22 23; do redis-cli -h 192.0.2.$n INFO memory | grep -E 'used_memory_human|maxmemory'; done", run: info },
  ],
  fixes: [
    { id: 'more-shards', label: L('Add three shards and rebalance the slots', 'Thêm ba shard và cân bằng lại các slot') },
    { id: 'full-coverage', label: L('Set `cluster-require-full-coverage no` on all nodes', 'Đặt `cluster-require-full-coverage no` trên mọi node') },
    { id: 'one-tag', label: L('Put the hash tag `{shop}` into every key, for example `cart:{shop}:48213`', 'Đưa hash tag `{shop}` vào mọi key, ví dụ `cart:{shop}:48213`') },
    { id: 'pipeline', label: L('Replace the script by a pipeline of single commands, which the client sends to the right nodes', 'Thay script bằng một pipeline gồm các lệnh đơn, để client gửi tới đúng các node') },
    { id: 'cart-tag', label: L('Put the cart id in braces in all three keys, for example `cart:{48213}`', 'Đặt mã giỏ hàng trong ngoặc nhọn ở cả ba key, ví dụ `cart:{48213}`') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = simulate(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Look at the slots of the three keys of one cart, not at the health of the nodes.', 'Hãy nhìn slot của ba key thuộc một giỏ hàng, đừng nhìn sức khoẻ của các node.'),
    L('Redis Cluster runs a script or a transaction only if all its keys are in the same slot. You can decide which part of a key is hashed.', 'Redis Cluster chỉ chạy một script hay transaction khi mọi key của nó ở cùng một slot. Bạn có thể quyết định phần nào của key được đem băm.'),
    L('Which keys have to be together? Only those of one cart. And which must not all be together? Compare the total data with the memory of one shard.', 'Những key nào cần ở cùng nhau? Chỉ các key của một giỏ. Và những key nào không được dồn hết vào một chỗ? Hãy so tổng dữ liệu với bộ nhớ của một shard.'),
  ],
  solution: L(
    `Redis Cluster hashes each key into one of 16,384 slots and gives slots, not keys, to nodes. A command, a \`MULTI\` or a script may touch several keys only if they share a slot. \`${keysOf('48213', 'plain').join('`, `')}\` hash to slots ${keysOf('48213', 'plain').map(keySlot).join(', ')}. A **hash tag** limits the hash to the text in braces: \`cart:{48213}\`, \`hold:{48213}\` and \`coupon:{48213}\` are all hashed as \`${hashed('cart:{48213}')}\` and lie in slot ${keySlot('cart:{48213}')}. Choose as the tag the smallest thing that has to change atomically: one cart, one user, one order. A larger tag gives up the spreading for which you built the cluster, and splitting the script gives up the atomicity.`,
    `Redis Cluster băm mỗi key vào một trong 16.384 slot, và giao slot chứ không giao key cho các node. Một lệnh, một \`MULTI\` hay một script chỉ được đụng tới nhiều key khi chúng có chung slot. \`${keysOf('48213', 'plain').join('`, `')}\` băm vào các slot ${keysOf('48213', 'plain').map(keySlot).join(', ')}. **Hash tag** giới hạn phép băm vào phần chữ trong ngoặc nhọn: \`cart:{48213}\`, \`hold:{48213}\` và \`coupon:{48213}\` đều được băm theo \`${hashed('cart:{48213}')}\` và nằm ở slot ${keySlot('cart:{48213}')}. Hãy chọn làm tag thứ nhỏ nhất cần thay đổi một cách nguyên tử: một giỏ hàng, một người dùng, một đơn hàng. Tag lớn hơn thì từ bỏ việc trải đều, vốn là lý do dựng cluster, còn tách nhỏ script thì từ bỏ tính nguyên tử.`,
  ),
};
