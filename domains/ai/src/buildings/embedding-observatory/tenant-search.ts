import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { buildIvf, exactSearch, fixed, makeCorpus, makeQueries, recallAt, searchIvf, type Hit, type IvfIndex } from './vectors';

/**
 * Challenge: a multi-tenant helpdesk search. One IVF index holds every
 * tenant's article chunks; the application searches top-10 and then drops
 * hits from other tenants. The biggest tenant writes a lot about SSO, so a
 * small tenant asking about SSO gets zero or one result back. Every number in
 * the trace and the diagnostics is computed by running the searches.
 */

export const K = 10;
export const COST_BUDGET = 1000;
export const TARGET_RECALL = 0.95;
export const EXACT_BELOW = 1000;
const SSO = 3;

export const HELPDESK = makeCorpus({
  seed: 23,
  size: 2400,
  dims: 16,
  topics: 40,
  spread: 0.22,
  unnormalized: false,
  tenants: [
    { id: 'globex', weight: (topic) => (topic === SSO ? 6 : 1) },
    { id: 'initech', weight: () => 0.4 },
    { id: 'acme', weight: (topic) => (topic === SSO ? 0.5 : 0.03) },
  ],
});

const VECTORS = HELPDESK.items.map((item) => item.vector);
export const TENANTS = ['globex', 'initech', 'acme'] as const;
type Tenant = (typeof TENANTS)[number];
const tenantOf = (id: number) => HELPDESK.items[id]?.tenant ?? '?';
const rowsOf = (tenant: string) => HELPDESK.items.filter((item) => item.tenant === tenant).length;

const QUERY_TEXT = [
  'reset SSO for a user',
  'SAML assertion rejected',
  'Okta login loop after SSO',
  'add a verified SSO domain',
  'enforce SSO for admins',
  'SSO signing certificate expired',
  'map SAML groups to roles',
  'disable password login when SSO is on',
  'export invoices as CSV',
  'why are webhooks retried',
];
const QUERY_TOPICS = [SSO, SSO, SSO, SSO, SSO, SSO, SSO, SSO, 17, 25];
export const QUERIES = makeQueries(HELPDESK, QUERY_TEXT.length, 5, QUERY_TOPICS).map((query, index) => ({ ...query, text: QUERY_TEXT[index] ?? '' }));

const indexes = new Map<number, IvfIndex>();
function helpdeskIndex(nlist: number): IvfIndex {
  const cached = indexes.get(nlist);
  if (cached) return cached;
  const index = buildIvf(VECTORS, nlist, 'cosine');
  indexes.set(nlist, index);
  return index;
}

export type Pipeline = 'post-filter' | 'oversample' | 'probe-all' | 'more-lists' | 'filter-in-scan' | 'pre-filter';

interface PipelineSpec {
  nlist: number;
  nprobe: number;
  fetch: number;
  filter: 'after' | 'in-scan' | 'planned';
}

const SPECS: Record<Pipeline, PipelineSpec> = {
  'post-filter': { nlist: 64, nprobe: 8, fetch: 10, filter: 'after' },
  oversample: { nlist: 64, nprobe: 8, fetch: 100, filter: 'after' },
  'probe-all': { nlist: 64, nprobe: 64, fetch: 10, filter: 'after' },
  'more-lists': { nlist: 256, nprobe: 8, fetch: 10, filter: 'after' },
  'filter-in-scan': { nlist: 64, nprobe: 8, fetch: 10, filter: 'in-scan' },
  'pre-filter': { nlist: 64, nprobe: 8, fetch: 10, filter: 'planned' },
};

export interface SearchRun {
  hits: Hit[];
  /** What the index returned before the application filtered it. */
  candidates: Hit[];
  cost: number;
  plan: 'ivf+post-filter' | 'ivf+filter' | 'exact over tenant rows';
}

export function search(pipeline: Pipeline, tenant: string, query: number[]): SearchRun {
  const spec = SPECS[pipeline];
  const accept = (id: number) => tenantOf(id) === tenant;
  if (spec.filter === 'planned' && rowsOf(tenant) < EXACT_BELOW) {
    const exact = exactSearch(VECTORS, query, 'cosine', K, accept);
    return { hits: exact.hits, candidates: exact.hits, cost: exact.cost, plan: 'exact over tenant rows' };
  }
  const index = helpdeskIndex(spec.nlist);
  if (spec.filter !== 'after') {
    const result = searchIvf(index, query, spec.nprobe, K, accept);
    return { hits: result.hits, candidates: result.hits, cost: result.cost, plan: 'ivf+filter' };
  }
  const result = searchIvf(index, query, spec.nprobe, spec.fetch);
  return { hits: result.hits.filter((hit) => accept(hit.id)).slice(0, K), candidates: result.hits, cost: result.cost, plan: 'ivf+post-filter' };
}

export interface TenantEval {
  tenant: string;
  rows: number;
  perQuery: { text: string; returned: number; recall: number; cost: number }[];
  returned: number;
  recall: number;
  cost: number;
}

export function evalTenant(pipeline: Pipeline, tenant: string): TenantEval {
  const perQuery = QUERIES.map((query) => {
    const truth = exactSearch(VECTORS, query.vector, 'cosine', K, (id) => tenantOf(id) === tenant).hits;
    const run = search(pipeline, tenant, query.vector);
    return { text: query.text, returned: run.hits.length, recall: recallAt(run.hits, truth), cost: run.cost };
  });
  const mean = (pick: (row: (typeof perQuery)[number]) => number) => perQuery.reduce((sum, row) => sum + pick(row), 0) / perQuery.length;
  return { tenant, rows: rowsOf(tenant), perQuery, returned: mean((row) => row.returned), recall: mean((row) => row.recall), cost: Math.round(mean((row) => row.cost)) };
}

const NODES: TraceNode[] = [
  { id: 'agent', kind: 'user', label: L('Acme support agent', 'Nhân viên hỗ trợ của Acme'), caption: 'tenant acme', position: { x: 0, y: 120 } },
  { id: 'api', kind: 'service', label: same('helpdesk-api'), caption: L('search → filter', 'tìm → lọc'), position: { x: 260, y: 120 } },
  { id: 'index', kind: 'database', label: L('Vector index', 'Vector index'), caption: L('IVF-Flat · cosine · 2,400 chunks', 'IVF-Flat · cosine · 2.400 chunk'), position: { x: 520, y: 120 } },
];

const LINKS: TraceLink[] = [
  { id: 'agent-api', a: 'agent', b: 'api', label: 'HTTPS', logical: true },
  { id: 'api-index', a: 'api', b: 'index', label: L('search', 'tìm kiếm'), logical: true },
];

function candidatesPanel(run: SearchRun): StatePanel {
  const kept = new Set(run.hits.map((hit) => hit.id));
  return {
    id: 'candidates',
    nodeId: 'api',
    title: L(`What the index returned (${run.candidates.length} candidates)`, `Những gì index trả về (${run.candidates.length} ứng viên)`),
    columns: ['#', 'chunk', 'tenant', 'cosine', ''],
    rows: run.candidates.slice(0, 12).map((hit, index) => [String(index + 1), `c${hit.id}`, tenantOf(hit.id), fixed(hit.score, 3), kept.has(hit.id) ? L('kept', 'giữ') : L('dropped', 'bỏ')]),
  };
}

function evalPanel(result: TenantEval): StatePanel {
  return {
    id: 'eval',
    nodeId: 'api',
    title: L(`acme, ${QUERIES.length} saved queries vs exact filtered search`, `acme, ${QUERIES.length} truy vấn đã lưu so với tìm kiếm chính xác có lọc`),
    columns: [L('query', 'truy vấn'), L('results', 'kết quả'), 'recall@10', L('distances', 'phép tính khoảng cách')],
    rows: result.perQuery.map((row) => [row.text, String(row.returned), fixed(row.recall, 1), String(row.cost)]),
  };
}

const PLAN_TEXT: Record<SearchRun['plan'], LocalizedText> = {
  'ivf+post-filter': L('The index searches every tenant and returns its best candidates; helpdesk-api then drops the ones that belong to other tenants.', 'Index tìm trên mọi tenant và trả về các ứng viên tốt nhất; sau đó helpdesk-api bỏ đi những ứng viên thuộc tenant khác.'),
  'ivf+filter': L('The index applies the tenant filter while it scans the probed lists, so only acme chunks compete for the top 10.', 'Index áp bộ lọc tenant ngay khi quét các list được dò, nên chỉ chunk của acme cạnh tranh cho top 10.'),
  'exact over tenant rows': L(`acme has ${rowsOf('acme')} rows, below the ${EXACT_BELOW}-row threshold, so the planner skips the IVF index and scores exactly those rows.`, `acme có ${rowsOf('acme')} dòng, dưới ngưỡng ${EXACT_BELOW} dòng, nên bộ lập kế hoạch bỏ qua index IVF và chấm điểm chính xác đúng những dòng đó.`),
};

export function helpdeskTrace(pipeline: Pipeline, id: string): Trace {
  const spec = SPECS[pipeline];
  const first = QUERIES[0];
  const run = search(pipeline, 'acme', first?.vector ?? []);
  const result = evalTenant(pipeline, 'acme');
  const t = traceBuilder({ id, title: L('Helpdesk search, tenant acme', 'Tìm kiếm helpdesk, tenant acme'), nodes: NODES, links: LINKS, lanes: ['agent', 'api', 'index'] });

  t.phase(L('One search', 'Một lần tìm kiếm'));
  t.hop('agent', 'api', { duration: 30, title: L('Search', 'Tìm kiếm'), detail: L(`GET /search?q=${encodeURIComponent(first?.text ?? '')}&tenant=acme`, `GET /search?q=${encodeURIComponent(first?.text ?? '')}&tenant=acme`) });
  t.hop('api', 'index', {
    duration: 10,
    title: run.plan === 'exact over tenant rows' ? L('Exact search over acme rows', 'Tìm kiếm chính xác trên các dòng của acme') : L(`k = ${spec.fetch}, nprobe = ${spec.nprobe}`, `k = ${spec.fetch}, nprobe = ${spec.nprobe}`),
    detail: PLAN_TEXT[run.plan],
  });
  t.hop('index', 'api', {
    duration: 8,
    title: L(`${run.candidates.length} candidates, ${run.cost} distances`, `${run.candidates.length} ứng viên, ${run.cost} phép tính khoảng cách`),
    detail: L('Ranked by cosine similarity to the query embedding.', 'Được xếp hạng theo cosine similarity với embedding của truy vấn.'),
    state: [candidatesPanel(run)],
  });
  t.hop('api', 'agent', {
    duration: 30,
    status: run.hits.length === K ? 'success' : 'error',
    title: L(`${run.hits.length} result(s)`, `${run.hits.length} kết quả`),
    detail: run.hits.length === K ? L('A full page of acme articles.', 'Một trang đầy đủ các bài viết của acme.') : L(`The agent asked for ${K} articles and got ${run.hits.length}, although acme has ${rowsOf('acme')} chunks in the index.`, `Nhân viên yêu cầu ${K} bài viết và nhận được ${run.hits.length}, dù acme có ${rowsOf('acme')} chunk trong index.`),
  });

  t.phase(L('Saved queries', 'Các truy vấn đã lưu'));
  const ok = result.perQuery.every((row) => row.returned === K) && result.recall >= TARGET_RECALL && result.cost <= COST_BUDGET;
  t.local('api', {
    duration: 5,
    status: ok ? 'success' : 'error',
    title: L('Compare with exact filtered search', 'So với tìm kiếm chính xác có lọc'),
    detail: L(
      `Mean over ${QUERIES.length} queries: ${fixed(result.returned, 1)} results, recall@${K} ${fixed(result.recall, 2)}, ${result.cost} distance computations per query (budget ${COST_BUDGET}).`,
      `Trung bình trên ${QUERIES.length} truy vấn: ${fixed(result.returned, 1)} kết quả, recall@${K} ${fixed(result.recall, 2)}, ${result.cost} phép tính khoảng cách mỗi truy vấn (ngân sách ${COST_BUDGET}).`,
    ),
    state: [evalPanel(result)],
  });

  const short = result.perQuery.filter((row) => row.returned < K).length;
  return t.build(
    {
      ok,
      code: ok ? 'full-results' : short > 0 ? 'short-results' : result.recall < TARGET_RECALL ? 'low-recall' : 'over-budget',
      summary: ok
        ? L(`Every acme query gets ${K} results, recall@${K} ${fixed(result.recall, 2)}, ${result.cost} distances per query.`, `Mọi truy vấn của acme đều nhận ${K} kết quả, recall@${K} ${fixed(result.recall, 2)}, ${result.cost} phép tính khoảng cách mỗi truy vấn.`)
        : L(
            `${short} of ${QUERIES.length} acme queries return fewer than ${K} results; recall@${K} ${fixed(result.recall, 2)}, ${result.cost} distances per query.`,
            `${short}/${QUERIES.length} truy vấn của acme trả về ít hơn ${K} kết quả; recall@${K} ${fixed(result.recall, 2)}, ${result.cost} phép tính khoảng cách mỗi truy vấn.`,
          ),
    },
    { returned: Number(fixed(result.returned, 1)), recall: Number(fixed(result.recall, 2)), cost: result.cost, short, plan: run.plan },
  );
}

// --- Diagnostics ----------------------------------------------------------------------

function explain(): string {
  const query = QUERIES[0];
  const run = search('post-filter', 'acme', query?.vector ?? []);
  const kept = new Set(run.hits.map((hit) => hit.id));
  return [
    `query: "${query?.text ?? ''}"  tenant=acme  k=${K}  nprobe=8`,
    'rank  chunk   tenant    cosine  after filter',
    ...run.candidates.map((hit, index) => `${String(index + 1).padStart(4)}  ${`c${hit.id}`.padEnd(6)}  ${tenantOf(hit.id).padEnd(8)}  ${fixed(hit.score, 3)}  ${kept.has(hit.id) ? 'kept' : 'dropped'}`),
    `returned to client: ${run.hits.length} of ${K}   distance computations: ${run.cost}`,
  ].join('\n');
}

function stats(): string {
  const total = HELPDESK.items.length;
  return [
    'tenant    chunks   share   sso-topic chunks',
    ...TENANTS.map((tenant) => {
      const rows = rowsOf(tenant);
      const sso = HELPDESK.items.filter((item) => item.tenant === tenant && item.topic === SSO).length;
      return `${tenant.padEnd(8)}  ${String(rows).padStart(6)}  ${`${fixed((rows / total) * 100, 1)}%`.padStart(6)}  ${String(sso).padStart(16)}`;
    }),
    `total     ${String(total).padStart(6)}`,
  ].join('\n');
}

function evaluation(): string {
  return [
    `pipeline: ivf_flat nprobe=8 k=${K}, then filter tenant in helpdesk-api`,
    'tenant    mean results  recall@10  distances/query',
    ...TENANTS.map((tenant: Tenant) => {
      const result = evalTenant('post-filter', tenant);
      return `${tenant.padEnd(8)}  ${fixed(result.returned, 1).padStart(12)}  ${fixed(result.recall, 2).padStart(9)}  ${String(result.cost).padStart(15)}`;
    }),
    'ground truth: exact cosine search over the tenant\'s own chunks',
  ].join('\n');
}

function exactQuery(): string {
  const query = QUERIES[0];
  const exact = exactSearch(VECTORS, query?.vector ?? [], 'cosine', K, (id) => tenantOf(id) === 'acme');
  return [
    `query: "${query?.text ?? ''}"  tenant=acme  --exact`,
    `rows matching tenant=acme: ${exact.cost}   distance computations: ${exact.cost}`,
    ...exact.hits.map((hit, index) => `${String(index + 1).padStart(4)}  c${hit.id}  ${fixed(hit.score, 3)}`),
  ].join('\n');
}

function config(): string {
  const index = helpdeskIndex(64);
  return [
    'index.type: ivf_flat',
    'index.metric: cosine        # vectors are unit length',
    `index.nlist: ${index.nlist}`,
    'search.nprobe: 8',
    `search.k: ${K}`,
    'search.filter: none         # tenant filter applied by the caller',
    '',
    '# helpdesk-api/search.py',
    'hits = index.search(embed(q), k=10, nprobe=8)',
    'return [h for h in hits if h.tenant_id == tenant][:10]',
  ].join('\n');
}

// --- Fixes ---------------------------------------------------------------------------

const FIX_PIPELINE: Record<string, Pipeline> = {
  'probe-all': 'probe-all',
  oversample: 'oversample',
  'more-lists': 'more-lists',
  'filter-in-scan': 'filter-in-scan',
  'pre-filter': 'pre-filter',
};

function feedback(fixId: string): LocalizedText {
  const result = evalTenant(FIX_PIPELINE[fixId] ?? 'post-filter', 'acme');
  const short = result.perQuery.filter((row) => row.returned < K).length;
  const numbers = L(
    `Mean ${fixed(result.returned, 1)} results, recall@${K} ${fixed(result.recall, 2)}, ${result.cost} distances per query.`,
    `Trung bình ${fixed(result.returned, 1)} kết quả, recall@${K} ${fixed(result.recall, 2)}, ${result.cost} phép tính khoảng cách mỗi truy vấn.`,
  );
  const text: Record<string, LocalizedText> = {
    'probe-all': L(
      'Scanning all 64 lists makes the search exact, so the 10 candidates are now the true global top 10, and they are still almost all globex SSO articles. The filter runs after the top 10 is chosen, so exactness over the wrong set does not help, and every query now costs a full scan.',
      'Quét cả 64 list làm cho phép tìm kiếm trở thành chính xác, nên 10 ứng viên giờ đúng là top 10 toàn cục, và chúng vẫn gần như toàn là bài SSO của globex. Bộ lọc chạy sau khi top 10 đã được chọn, nên chính xác trên một tập sai cũng không giúp gì, mà mỗi truy vấn còn tốn một lần quét toàn bộ.',
    ),
    oversample: L(
      `Fetching 100 gives acme more chances, but oversampling only works when you can predict how much the filter removes. acme is ${fixed((rowsOf('acme') / HELPDESK.items.length) * 100, 1)}% of the index, so even on average you would need about ${Math.round(K / (rowsOf('acme') / HELPDESK.items.length))} candidates to keep 10, and far more where globex dominates a topic, as it does SSO. For the invoice and webhook queries acme's nearest chunks are nowhere near the global top 100. ${short} of ${QUERIES.length} queries still come back short.`,
      `Lấy 100 cho acme thêm cơ hội, nhưng oversampling chỉ hiệu quả khi bạn đoán trước được bộ lọc sẽ loại bỏ bao nhiêu. acme chỉ chiếm ${fixed((rowsOf('acme') / HELPDESK.items.length) * 100, 1)}% index, nên ngay cả tính trung bình bạn cũng cần khoảng ${Math.round(K / (rowsOf('acme') / HELPDESK.items.length))} ứng viên để giữ lại được 10, và còn nhiều hơn thế ở những chủ đề mà globex áp đảo, như SSO. Với truy vấn về hoá đơn và webhook, các chunk gần nhất của acme còn chẳng nằm gần top 100 toàn cục. Vẫn còn ${short}/${QUERIES.length} truy vấn trả về thiếu.`,
    ),
    'more-lists': L(
      'With 256 smaller lists, nprobe 8 scans fewer vectors, so the global top 10 is slightly less exact, and it is still filled with globex. The number of lists changes what the approximation misses, not whose chunks win.',
      'Với 256 list nhỏ hơn, nprobe 8 quét ít vector hơn, nên top 10 toàn cục kém chính xác hơn một chút, và vẫn đầy chunk của globex. Số list thay đổi những gì phép xấp xỉ bỏ sót, không thay đổi chunk của ai thắng.',
    ),
    'filter-in-scan': L(
      `Filtering inside the scan fixes the SSO queries: only acme chunks compete. But it still only looks inside the 8 probed lists. acme has almost no invoice or webhook articles, its nearest chunks for those queries live in lists that were never opened, and ${short} queries return fewer than ${K}.`,
      `Lọc ngay trong lúc quét sửa được các truy vấn SSO: chỉ chunk của acme cạnh tranh với nhau. Nhưng nó vẫn chỉ nhìn bên trong 8 list được dò. acme gần như không có bài về hoá đơn hay webhook, các chunk gần nhất của nó cho những truy vấn đó nằm trong những list không bao giờ được mở, và ${short} truy vấn trả về ít hơn ${K}.`,
    ),
    'pre-filter': L(
      `The tenant filter is applied first. acme matches ${rowsOf('acme')} rows, so scoring all of them exactly is cheaper than probing the index and always finds the true top 10. Large tenants (over ${EXACT_BELOW} rows) still use the IVF index with the filter applied during the scan.`,
      `Bộ lọc tenant được áp trước. acme khớp ${rowsOf('acme')} dòng, nên chấm điểm chính xác toàn bộ chúng còn rẻ hơn dò index, và luôn tìm ra đúng top 10. Các tenant lớn (trên ${EXACT_BELOW} dòng) vẫn dùng index IVF, với bộ lọc được áp trong lúc quét.`,
    ),
  };
  const base = text[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.');
  return L(`${base.en} ${numbers.en}`, `${base.vi} ${numbers.vi}`);
}

export const tenantSearchChallenge: ChallengeDefinition = {
  brief: L(
    'Helpdesk search is one shared IVF index over every customer’s knowledge-base chunks. Globex, the largest tenant, has hundreds of SSO articles. Acme’s support agents say search “is broken for us”: they search `reset SSO for a user` and get one article back, sometimes none, even though Acme wrote that article. Globex agents running the same query get a full page. There are no errors in the logs.',
    'Tìm kiếm helpdesk là một index IVF dùng chung chứa chunk tri thức của mọi khách hàng. Globex, tenant lớn nhất, có hàng trăm bài viết về SSO. Nhân viên hỗ trợ của Acme kêu tìm kiếm “hỏng với chúng tôi”: họ tìm `reset SSO for a user` và chỉ nhận lại một bài, có khi không bài nào, dù chính Acme đã viết bài đó. Nhân viên Globex chạy đúng truy vấn này thì nhận đủ một trang. Log không có lỗi nào.',
  ),
  objective: L(
    `Every saved acme query returns ${K} results with mean recall@${K} ≥ ${TARGET_RECALL} against exact filtered search, at no more than ${COST_BUDGET} distance computations per query.`,
    `Mọi truy vấn đã lưu của acme đều trả về ${K} kết quả với recall@${K} trung bình ≥ ${TARGET_RECALL} so với tìm kiếm chính xác có lọc, tốn không quá ${COST_BUDGET} phép tính khoảng cách mỗi truy vấn.`,
  ),
  symptom: () => helpdeskTrace('post-filter', 'ai-tenant-search'),
  diagnostics: [
    { id: 'explain', label: L('Explain one acme search', 'Giải thích một lần tìm kiếm của acme'), command: 'helpdeskctl search --tenant acme --explain "reset SSO for a user"', run: explain },
    { id: 'stats', label: L('Count chunks per tenant', 'Đếm chunk theo từng tenant'), command: 'helpdeskctl index stats --group-by tenant', run: stats },
    { id: 'eval', label: L('Measure recall per tenant', 'Đo recall theo từng tenant'), command: 'helpdeskctl eval --queries saved --k 10 --against exact', run: evaluation },
    { id: 'exact', label: L('Run the same search exactly', 'Chạy lại đúng lần tìm kiếm đó theo cách chính xác'), command: 'helpdeskctl search --tenant acme --exact "reset SSO for a user"', run: exactQuery },
    { id: 'config', label: L('Show the index and search settings', 'Xem cấu hình index và tìm kiếm'), command: 'helpdeskctl config show', run: config },
  ],
  fixes: [
    { id: 'probe-all', label: L('Set `nprobe` to 64 so the search is exact', 'Đặt `nprobe` thành 64 để tìm kiếm trở thành chính xác') },
    { id: 'oversample', label: L('Fetch `k=100` from the index, then filter and keep 10', 'Lấy `k=100` từ index, rồi lọc và giữ 10') },
    { id: 'more-lists', label: L('Rebuild the index with `nlist=256`', 'Dựng lại index với `nlist=256`') },
    { id: 'filter-in-scan', label: L('Pass `tenant_id` to the index so it filters while scanning the probed lists', 'Truyền `tenant_id` vào index để nó lọc ngay khi quét các list được dò') },
    { id: 'pre-filter', label: L(`Filter first: exact search over the tenant's rows when it has under ${EXACT_BELOW}, filtered IVF otherwise`, `Lọc trước: tìm chính xác trên các dòng của tenant khi tenant có dưới ${EXACT_BELOW} dòng, ngược lại dùng IVF có lọc`) },
  ],
  attempt(fixId) {
    const trace = helpdeskTrace(FIX_PIPELINE[fixId] ?? 'post-filter', `ai-tenant-search-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: feedback(fixId) };
  },
  hints: [
    L('Look at what the index returned before helpdesk-api touched it. Whose chunks are they?', 'Hãy xem index đã trả về gì trước khi helpdesk-api đụng vào. Đó là chunk của ai?'),
    L('A filter applied after top-k can only remove results, never add them. How many acme chunks would you expect in a global top 10?', 'Một bộ lọc áp sau top-k chỉ có thể bỏ bớt kết quả, không bao giờ thêm vào. Bạn kỳ vọng có bao nhiêu chunk của acme trong một top 10 toàn cục?'),
    L('Test the invoice and webhook queries too. A fix that only works when acme’s chunks happen to be near the query is not a fix.', 'Hãy thử cả truy vấn về hoá đơn và webhook. Một cách sửa chỉ chạy khi chunk của acme tình cờ nằm gần truy vấn thì chưa phải là cách sửa.'),
  ],
  solution: L(
    `The application asked the index for the global top 10 and filtered afterwards. Acme is about ${fixed((rowsOf('acme') / HELPDESK.items.length) * 100, 0)}% of the index and Globex owns most of the SSO chunks, so the global top 10 almost never contains an Acme chunk, and a post-filter can only remove. Making the search exact or rebuilding with more lists changes nothing about whose chunks win. Oversampling and filtering inside the IVF scan both help on SSO queries but fail when Acme’s nearest chunks sit outside the candidates or the probed lists. The fix is to treat the filter as part of the query plan: for a selective filter, scan the matching rows exactly (${rowsOf('acme')} distance computations here); for a broad one, filter during the index scan. Real engines do this: Qdrant switches to a full scan below \`full_scan_threshold\`, Weaviate uses \`flatSearchCutoff\`, and pgvector 0.8 added iterative index scans (\`hnsw.iterative_scan\`) for exactly this post-filtering problem. Per-tenant partitions or indexes are the other common answer.`,
    `Ứng dụng xin index top 10 toàn cục rồi mới lọc. Acme chỉ chiếm khoảng ${fixed((rowsOf('acme') / HELPDESK.items.length) * 100, 0)}% index còn Globex sở hữu phần lớn chunk về SSO, nên top 10 toàn cục gần như không bao giờ có chunk của Acme, mà một post-filter chỉ có thể bỏ bớt. Làm cho tìm kiếm chính xác hay dựng lại với nhiều list hơn không thay đổi việc chunk của ai thắng. Oversampling và lọc bên trong lúc quét IVF đều giúp được truy vấn SSO nhưng thất bại khi các chunk gần nhất của Acme nằm ngoài tập ứng viên hoặc ngoài các list được dò. Cách sửa là coi bộ lọc là một phần của kế hoạch truy vấn: với bộ lọc có tính chọn lọc cao, quét chính xác các dòng khớp (ở đây là ${rowsOf('acme')} phép tính khoảng cách); với bộ lọc rộng, lọc ngay trong lúc quét index. Các engine thật đều làm vậy: Qdrant chuyển sang quét toàn bộ khi dưới \`full_scan_threshold\`, Weaviate dùng \`flatSearchCutoff\`, còn pgvector 0.8 bổ sung iterative index scan (\`hnsw.iterative_scan\`) chính vì vấn đề post-filter này. Phân vùng hoặc index riêng cho từng tenant là lời giải phổ biến còn lại.`,
  ),
};
