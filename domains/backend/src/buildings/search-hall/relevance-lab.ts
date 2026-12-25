import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../text';
import { answer, JUDGED, PRODUCTS, type Judged, type SearchDesign, type SkuField, type TitleField } from './shop-search';
import type { Needed } from './search';

/** Lab: choose the mapping and the query of a shop search, judged by seven real queries. The scores come from the index in `search.ts`. */

const TITLES: TitleField[] = ['exact', 'folded', 'both'];
const NEEDED: Needed[] = ['any', 'all', '75%', '2<75%'];
const SKUS: SkuField[] = ['text', 'keyword', 'keyword-lowercase'];

function read(config: LabConfig): SearchDesign {
  const number = (value: unknown, fallback: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : fallback);
  return {
    title: TITLES.find((id) => id === config.title) ?? 'exact',
    needed: NEEDED.find((id) => id === config.needed) ?? 'any',
    sku: SKUS.find((id) => id === config.sku) ?? 'text',
    b: number(config.b, 0.75, 1),
    phraseBoost: number(config.phrase, 0, 10),
  };
}

const EXPECTED: Record<Judged['id'], LocalizedText> = {
  plain: L('typed without diacritics: both jackets', 'gõ không dấu: cả hai áo khoác'),
  'both-words': L('keyboards only: no toothbrush, no desk, no piano', 'chỉ bàn phím: không bàn chải, không bàn, không đàn piano'),
  'missing-word': L('one word that no title has: the keyboards all the same', 'có một từ không tiêu đề nào chứa: vẫn phải ra bàn phím'),
  accent: L('a leather wallet first, not the ice tray (vỉ đá)', 'ví da đứng đầu, không phải vỉ đá'),
  stuffed: L('the honest title before the stuffed one', 'tiêu đề tử tế đứng trước tiêu đề nhồi từ khoá'),
  'long-title': L('the mouse with a long title before the short "Dây chuột"', 'con chuột có tiêu đề dài đứng trước "Dây chuột" ngắn'),
  sku: L('the scanner of the warehouse sends lower case: exactly one product', 'máy quét ở kho gửi chữ thường: đúng một sản phẩm'),
};

const NODES: TraceNode[] = [
  { id: 'users', kind: 'user', label: L('Customers and staff', 'Khách và nhân viên'), caption: say('{n} judged queries', '{n} truy vấn mẫu', { n: JUDGED.length }), position: { x: 0, y: 0 } },
  { id: 'search', kind: 'service', label: same('products'), caption: say('{n} products, one shard', '{n} sản phẩm, một shard', { n: PRODUCTS.length }), position: { x: 360, y: 0 } },
];
const LINKS: TraceLink[] = [{ id: 'u-s', a: 'users', b: 'search', label: '_search' }];

export const relevanceLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('All seven queries bring what the shop wants to see at the top.', 'Cả bảy truy vấn đều đưa lên đầu thứ cửa hàng muốn thấy.'),
  brief: L(
    'The search of a small shop runs with a default mapping, and customers complain about both kinds of error: things they cannot find, and things they did not ask for. The team has written down seven queries with the expected results, a **judgment list**. Choose how titles and SKUs are indexed and how the query is built. Look at the scores after each run: a change that repairs one query can break another, so always run all of them.',
    'Ô tìm kiếm của một cửa hàng nhỏ chạy với mapping mặc định, và khách than phiền về cả hai loại lỗi: thứ họ không tìm thấy, và thứ họ không hề hỏi. Đội đã ghi ra bảy truy vấn kèm kết quả mong đợi, gọi là **judgment list**. Hãy chọn cách đánh index cho tiêu đề và SKU, và cách dựng truy vấn. Nhìn điểm số sau mỗi lần chạy: một thay đổi sửa được truy vấn này có thể làm hỏng truy vấn khác, nên luôn chạy lại tất cả.',
  ),
  params: [
    {
      id: 'title',
      kind: 'select',
      label: L('Title field', 'Field tiêu đề'),
      options: [
        { value: 'exact', label: L('`standard` analyzer: diacritics matter', 'analyzer `standard`: có phân biệt dấu') },
        { value: 'folded', label: L('`lowercase` + `asciifolding`: diacritics removed', '`lowercase` + `asciifolding`: bỏ hết dấu') },
        { value: 'both', label: L('both as multi-fields, scores added (`most_fields`)', 'cả hai dưới dạng multi-field, cộng điểm (`most_fields`)') },
      ],
      default: 'exact',
    },
    {
      id: 'needed',
      kind: 'select',
      label: L('Words that must match', 'Số từ phải khớp'),
      options: [
        { value: 'any', label: L('one is enough (`or`)', 'một từ là đủ (`or`)') },
        { value: 'all', label: L('all of them (`and`)', 'tất cả (`and`)') },
        { value: '75%', label: same('`minimum_should_match: "75%"`') },
        { value: '2<75%', label: same('`minimum_should_match: "2<75%"`') },
      ],
      default: 'any',
    },
    {
      id: 'sku',
      kind: 'select',
      label: L('SKU field', 'Field SKU'),
      options: [
        { value: 'text', label: same('`text`') },
        { value: 'keyword', label: same('`keyword`') },
        { value: 'keyword-lowercase', label: L('`keyword` with the `lowercase` normalizer', '`keyword` với normalizer `lowercase`') },
      ],
      default: 'text',
    },
    { id: 'b', kind: 'number', label: L('BM25 `b`: how much length counts', '`b` của BM25: độ dài có trọng lượng bao nhiêu'), min: 0, max: 1, step: 0.25, default: 0.75 },
    { id: 'phrase', kind: 'number', label: L('Boost for the words as a phrase (`match_phrase`)', 'Boost khi các từ đứng liền nhau (`match_phrase`)'), min: 0, max: 10, step: 1, default: 0 },
  ],
  simulate(config): Trace {
    const design = read(config);
    const t = traceBuilder({ id: 'backend-search-lab', title: L('Seven judged queries', 'Bảy truy vấn mẫu'), nodes: NODES, links: LINKS, lanes: ['users', 'search'] });
    const facts: Record<string, boolean | number> = {};
    let passed = 0;
    for (const judged of JUDGED) {
      const hits = answer(design, judged);
      const good = judged.good(hits.map((hit) => hit.id));
      facts[judged.id] = good;
      if (good) passed += 1;
      t.hop('search', 'users', {
        status: good ? 'success' : 'error',
        title: same(`"${judged.query}"`),
        detail: say('Wanted: {w}. {n} hits.', 'Mong đợi: {w}. {n} kết quả.', { w: EXPECTED[judged.id], n: hits.length }),
        state: [
          {
            id: `hits-${judged.id}`,
            nodeId: 'search',
            title: L('Top hits', 'Kết quả đầu bảng'),
            columns: ['_score', judged.field === 'sku' ? 'sku' : 'title'],
            rows: hits.length === 0 ? [['-', L('no hits', 'không có kết quả')]] : hits.slice(0, 5).map((hit) => [hit.score.toFixed(2), PRODUCTS.find((product) => product.id === hit.id)?.[judged.field] ?? '']),
          },
        ],
      });
    }
    const ok = passed === JUDGED.length;
    const summary = say('{a} of {b} queries are as wanted.', '{a} trên {b} truy vấn đúng như mong đợi.', { a: passed, b: JUDGED.length });
    t.local('search', { status: ok ? 'success' : 'error', title: L('The judgment list', 'Judgment list'), detail: summary });
    return t.build({ ok, code: ok ? 'relevant' : 'complaints', summary }, { ...facts, passed });
  },
  evaluate(trace): LabCheckResult[] {
    return JUDGED.map((judged) => ({ id: judged.id, label: say('"{q}": {w}', '"{q}": {w}', { q: judged.query, w: EXPECTED[judged.id] }), passed: trace.facts?.[judged.id] === true }));
  },
};
