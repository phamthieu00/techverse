import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psqlTable } from '../../psql';
import { say } from '../../text';
import { columns } from '../microservice-district/services';
import { CHANGES, COPY_MIN, PRODUCT_IDS, playReindex, SWAP_MIN, type Change, type Strategy } from './reindex';

/**
 * Challenge: after a reindex and an alias swap some prices are old and a
 * deleted product is back. What changed while the copy was running went to
 * the old index only.
 */

export type StaleFix = 'refresh' | 'again' | 'dual-write' | 'dual-write-create' | 'catch-up';

const STRATEGIES: Record<StaleFix, Strategy> = {
  refresh: {},
  again: { again: true },
  'dual-write': { dualWrite: true },
  'dual-write-create': { dualWrite: true, createOnly: true },
  'catch-up': { catchUp: true },
};

/** `22:08` for minutes since 22:00. */
const clock = (minutes: number): string => `${String((22 + Math.floor(minutes / 60)) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const price = (value: number | undefined): string => (value === undefined ? '-' : `${value}.000`);

const NODES: TraceNode[] = [
  { id: 'db', kind: 'database', label: same('PostgreSQL'), caption: L('the truth', 'nguồn sự thật'), position: { x: 0, y: 100 } },
  { id: 'indexer', kind: 'service', label: same('indexer'), caption: L('sends every change', 'gửi mọi thay đổi'), position: { x: 240, y: 100 } },
  { id: 'v7', kind: 'storage', label: same('products_v7'), caption: L('old mapping', 'mapping cũ'), position: { x: 520, y: 0 } },
  { id: 'v8', kind: 'storage', label: same('products_v8'), caption: L('new mapping', 'mapping mới'), position: { x: 520, y: 200 } },
];
const LINKS: TraceLink[] = [
  { id: 'db-i', a: 'db', b: 'indexer' },
  { id: 'i-7', a: 'indexer', b: 'v7', label: '_bulk' },
  { id: 'i-8', a: 'indexer', b: 'v8', label: '_bulk' },
  { id: '7-8', a: 'v7', b: 'v8', label: '_reindex' },
];

const what = (change: Change): LocalizedText => (change.price === undefined ? say('{id} deleted', '{id} bị xoá', { id: change.id }) : say('{id} now costs {p}', '{id} giờ có giá {p}', { id: change.id, p: price(change.price) }));

function simulate(fix?: StaleFix): Trace {
  const strategy = fix ? STRATEGIES[fix] : {};
  const evening = playReindex(strategy);
  const t = traceBuilder({ id: fix ? `backend-search-reindex-${fix}` : 'backend-search-reindex', title: L('A new index takes over', 'Một index mới lên thay'), nodes: NODES, links: LINKS, lanes: ['db', 'indexer', 'v7', 'v8'] });
  t.phase(L('The copy', 'Lượt sao chép'));
  t.hop('v7', 'v8', { title: same('POST _reindex'), detail: say('From {a} to {b}. It copies the state that the old index had at {a}.', 'Từ {a} tới {b}. Nó chép lại trạng thái mà index cũ có lúc {a}.', { a: clock(0), b: clock(COPY_MIN) }) });
  for (const change of CHANGES.filter((item) => item.at <= SWAP_MIN)) {
    t.hop('indexer', strategy.dualWrite ? 'v8' : 'v7', { title: say('{t}: {w}', '{t}: {w}', { t: clock(change.at), w: what(change) }), detail: strategy.dualWrite ? L('Sent to both indices.', 'Được gửi tới cả hai index.') : L('Sent through the alias, which still points at the old index.', 'Được gửi qua alias, lúc này vẫn trỏ tới index cũ.') });
  }
  if (strategy.catchUp) t.hop('indexer', 'v8', { title: say('Replay the changes since {t}', 'Phát lại các thay đổi từ {t}', { t: clock(0) }), detail: L('Read from the change table of the database, deletions included, and written with their version numbers.', 'Đọc từ bảng thay đổi của cơ sở dữ liệu, gồm cả lượt xoá, và ghi kèm số phiên bản.') });
  t.phase(L('The swap', 'Hoán đổi'));
  t.local('v8', { title: say('{t}: the alias moves', '{t}: alias chuyển sang', { t: clock(SWAP_MIN) }), detail: L('Searches and writes now go to the new index.', 'Từ giờ tìm kiếm và ghi đều tới index mới.') });
  const ok = evening.wrong.length === 0;
  const zombies = evening.wrong.filter((row) => row.inDatabase === undefined).length;
  const summary = ok ? L('Every product in the search equals the database.', 'Mọi sản phẩm trong tìm kiếm đều khớp với cơ sở dữ liệu.') : say('{n} products differ from the database. Deleted there, but still found: {z}.', '{n} sản phẩm khác với cơ sở dữ liệu. Đã xoá ở đó mà vẫn tìm thấy: {z}.', { n: evening.wrong.length, z: zombies });
  t.phase(L('The next morning', 'Sáng hôm sau'));
  t.local('v8', {
    status: ok ? 'success' : 'error',
    title: L('Compared with the database', 'So với cơ sở dữ liệu'),
    detail: summary,
    ...(ok ? {} : { state: [{ id: 'diff', nodeId: 'v8', title: L('Differences', 'Khác biệt'), columns: ['id', L('database', 'cơ sở dữ liệu'), L('search', 'tìm kiếm')], rows: evening.wrong.map((row) => [row.id, price(row.inDatabase), price(row.inSearch)]) }] }),
  });
  return t.build({ ok, code: ok ? 'in-sync' : zombies > 0 ? 'zombies' : 'stale', summary }, { wrong: evening.wrong.length, zombies });
}

// --- Diagnostics ------------------------------------------------------------------------------

const compare = (): string => psqlTable(['id', 'price_db', 'price_search'], playReindex().wrong.map((row) => [row.id, price(row.inDatabase), price(row.inSearch)]));

const changes = (): string => psqlTable(['changed_at', 'id', 'op', 'version'], CHANGES.map((change) => [clock(change.at), change.id, change.price === undefined ? 'DELETE' : change.version === 1 ? 'INSERT' : 'UPDATE', change.version]));

const task = (): string => JSON.stringify({ completed: true, response: { total: PRODUCT_IDS.length, created: PRODUCT_IDS.length, updated: 0, deleted: 0, version_conflicts: 0, failures: [] } });

const indexerLog = (): string => CHANGES.map((change) => `${clock(change.at)} bulk ${change.price === undefined ? 'delete' : 'index'} id=${change.id} alias=products index=${change.at <= SWAP_MIN ? 'products_v7' : 'products_v8'} status=${change.price === undefined ? 200 : change.version === 1 ? 201 : 200}`).join('\n');

const aliases = (): string => columns([['alias', 'index', 'filter', 'routing.index', 'routing.search', 'is_write_index'], ['products', 'products_v8', '-', '-', '-', '-']]).join('\n');

const runbook = (): string =>
  [
    '1. PUT  products_v8                      # new mapping',
    `2. POST _reindex?wait_for_completion=false   products_v7 -> products_v8     # ${clock(0)}, takes ${COPY_MIN} min`,
    '3. GET  products_v7/_count, products_v8/_count                              # about equal?',
    `4. POST _aliases   remove products_v7, add products_v8, in one request      # ${clock(SWAP_MIN)}`,
    '5. DELETE products_v7                    # after a week',
  ].join('\n');

const FEEDBACK: Record<StaleFix, LocalizedText> = {
  refresh: L(
    'A refresh makes recent **writes** visible. The missing changes were never written to this index, so there is nothing to make visible. And the automatic refresh ran a second after each write anyway.',
    'Refresh làm cho các lượt **ghi** gần đây hiện ra. Những thay đổi bị thiếu chưa từng được ghi vào index này, nên không có gì để hiện ra. Vả lại, refresh tự động vốn đã chạy một giây sau mỗi lượt ghi.',
  ),
  again: L(
    'The second copy reads from `products_v8`, which already has the wrong prices and the deleted product, and copies them faithfully. The gap is still there as well: what changed during the second run is missing too. Even with the database as its source, a second run would only open a new gap.',
    'Lần chép thứ hai đọc từ `products_v8`, vốn đã có giá sai và sản phẩm đã xoá, rồi chép lại chúng một cách trung thành. Khe hở cũng vẫn còn đó: những gì thay đổi trong lần chạy thứ hai cũng bị thiếu. Kể cả khi lấy nguồn từ cơ sở dữ liệu, chạy lần hai cũng chỉ mở ra một khe hở mới.',
  ),
  'dual-write': L(
    'New products now arrive, and so do changes of products that the copy has already passed. But the copy carries the state of 22:00. When it reaches a product **after** its change, it overwrites the new price with the old one and brings the deleted product back.',
    'Sản phẩm mới giờ đã tới nơi, và cả thay đổi của những sản phẩm mà lượt chép đã đi qua. Nhưng lượt chép mang theo trạng thái lúc 22:00. Khi tới một sản phẩm **sau** lúc nó thay đổi, lượt chép ghi đè giá mới bằng giá cũ và đưa sản phẩm đã xoá trở lại.',
  ),
  'dual-write-create': L(
    'All prices are right: the copy skips what already exists. One product is still wrong. It was deleted before the copy reached it, so at that moment nothing existed under its id, and the copy created it again. An index does not remember for long what is no longer in it.',
    'Mọi giá đều đúng: lượt chép bỏ qua những gì đã tồn tại. Vẫn còn một sản phẩm sai. Nó bị xoá trước khi lượt chép đi tới, nên lúc đó không có gì mang id ấy, và lượt chép lại tạo ra nó. Index không nhớ được lâu những gì không còn trong nó.',
  ),
  'catch-up': L(
    'The copy may now be as old as it likes, because everything that happened since it started comes after it, deletions included, in order and with versions. When the replay has caught up, the alias moves. In production, replay once more after the swap: changes of the last seconds may still have gone to the old index, and thanks to the versions a repetition does no harm.',
    'Giờ lượt chép có cũ bao nhiêu cũng được, vì mọi chuyện xảy ra từ lúc nó bắt đầu đều đến sau nó, gồm cả lượt xoá, đúng thứ tự và kèm phiên bản. Khi việc phát lại đã đuổi kịp thì alias mới chuyển. Trên production, hãy phát lại thêm một lần sau khi hoán đổi: những thay đổi ở vài giây cuối có thể vẫn đi vào index cũ, và nhờ có phiên bản, việc lặp lại không gây hại gì.',
  ),
};

export const staleAfterSwap: ChallengeDefinition = {
  brief: L(
    'Last night your team moved the product search to a new mapping: new index, `_reindex`, then the alias `products` was swapped in one request. No downtime, no errors, and the document counts were about equal. This morning customers see old prices in the search results, and one product that was deleted yesterday can be found again. The product pages, which read from PostgreSQL, are right. The next mapping change is planned for next week. Repair the procedure.',
    'Tối qua đội của bạn chuyển tìm kiếm sản phẩm sang mapping mới: index mới, `_reindex`, rồi alias `products` được hoán đổi trong một request. Không downtime, không lỗi, và số tài liệu gần bằng nhau. Sáng nay khách thấy giá cũ trong kết quả tìm kiếm, và một sản phẩm đã xoá hôm qua lại tìm thấy được. Trang sản phẩm, vốn đọc từ PostgreSQL, thì đúng. Lần đổi mapping kế tiếp dự kiến vào tuần sau. Hãy sửa quy trình.',
  ),
  objective: L('After the alias swap every product in the search equals the database, although the shop keeps changing during the copy.', 'Sau khi hoán đổi alias, mọi sản phẩm trong tìm kiếm đều khớp với cơ sở dữ liệu, dù cửa hàng vẫn thay đổi trong lúc chép.'),
  symptom: () => simulate(),
  diagnostics: [
    { id: 'compare', label: L('Compare prices in the database and in the search', 'So giá trong cơ sở dữ liệu và trong tìm kiếm'), command: './compare-search.sh --only-differences', run: compare },
    { id: 'changes', label: L('Changes in the database since 22:00', 'Các thay đổi trong cơ sở dữ liệu từ 22:00'), command: "psql shop -c \"SELECT to_char(changed_at, 'HH24:MI') AS changed_at, id, op, version FROM product_changes ORDER BY seq\"", run: changes },
    { id: 'log', label: L('Read the log of the indexer', 'Đọc log của indexer'), command: "journalctl -u indexer -o cat --since '22:00'", run: indexerLog },
    { id: 'task', label: L('Result of the reindex task', 'Kết quả của task reindex'), command: "curl -s 'http://search:9200/_tasks/oTUltX4IQMOUUVeiohTt8A:12345' | jq -c '{completed, response}'", run: task },
    { id: 'alias', label: L('Where does the alias point?', 'Alias đang trỏ vào đâu?'), command: "curl -s 'http://search:9200/_cat/aliases/products?v'", run: aliases },
    { id: 'runbook', label: L('Read the runbook of last night', 'Đọc runbook tối qua'), command: 'cat runbooks/search-mapping.md', run: runbook },
  ],
  fixes: [
    { id: 'refresh', label: L('Call `POST products_v8/_refresh` before the swap', 'Gọi `POST products_v8/_refresh` trước khi hoán đổi') },
    { id: 'again', label: L('Run the same procedure again the next night, from `products_v8` to `products_v9`', 'Đêm sau chạy lại đúng quy trình đó, từ `products_v8` sang `products_v9`') },
    { id: 'dual-write', label: L('Let the indexer write to both indices while the copy is running', 'Cho indexer ghi vào cả hai index trong lúc đang chép') },
    { id: 'dual-write-create', label: L('Write to both, and let the copy skip existing documents (`op_type: create`, `conflicts: proceed`)', 'Ghi vào cả hai, và để lượt chép bỏ qua tài liệu đã có (`op_type: create`, `conflicts: proceed`)') },
    { id: 'catch-up', label: L('After the copy, replay all changes since its start from `product_changes`, deletions included, with `version_type: external`, then swap', 'Sau khi chép, phát lại mọi thay đổi từ lúc bắt đầu lấy từ `product_changes`, gồm cả lượt xoá, với `version_type: external`, rồi mới hoán đổi') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as StaleFix[]).find((id) => id === fixId);
    const trace = simulate(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('When did the wrong products change, and what else was going on at that time?', 'Những sản phẩm bị sai đã thay đổi vào lúc nào, và lúc đó còn chuyện gì đang diễn ra?'),
    L('Follow one of them through the log of the indexer: into which index was its change written, and which index is live now?', 'Lần theo một sản phẩm trong log của indexer: thay đổi của nó được ghi vào index nào, và index nào đang phục vụ?'),
    L('The copy shows one moment, 22:00. What must come after it, in which order, and how does the new index learn that something is **gone**?', 'Bản chép cho thấy một thời điểm duy nhất, 22:00. Điều gì phải đến sau nó, theo thứ tự nào, và làm sao index mới biết được có thứ **đã biến mất**?'),
  ],
  solution: L(
    'A copy of a changing data set is always a copy of the past. The old index received the changes of the 45 minutes, the new one did not, and `_reindex` had nothing to report, because from its point of view all went well. The recipe is the same as for a database replica: snapshot, then the log since the snapshot, then switch over. It needs a source of changes that also records deletions, such as the outbox table of the Kafka Junction or change data capture, and a version per product, so that an older state never overwrites a newer one. Then add a job that compares the search with the database every night. Every search index drifts sooner or later, and equal document counts prove nothing: here one missing and one resurrected product cancelled each other out.',
    'Bản sao của một tập dữ liệu đang thay đổi luôn là bản sao của quá khứ. Index cũ nhận được các thay đổi trong 45 phút đó, index mới thì không, và `_reindex` chẳng có gì để báo, vì theo góc nhìn của nó mọi thứ đều ổn. Công thức giống hệt như với một replica của cơ sở dữ liệu: snapshot, rồi log kể từ snapshot, rồi mới chuyển. Nó cần một nguồn thay đổi có ghi cả lượt xoá, như bảng outbox ở Nút giao Kafka hay change data capture, và một số phiên bản cho mỗi sản phẩm, để trạng thái cũ không bao giờ ghi đè trạng thái mới. Sau đó hãy thêm một job so tìm kiếm với cơ sở dữ liệu mỗi đêm. Index tìm kiếm nào sớm muộn cũng lệch, và số tài liệu bằng nhau không chứng minh được gì: ở đây một sản phẩm thiếu và một sản phẩm sống lại đã bù trừ cho nhau.',
  ),
};
