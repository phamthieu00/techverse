import { L } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { bytesPerVector, DIMS, GRAPH_BYTES, K, lifecycleStage, measure, ramGb, samplePanel, SCALE, type Originals, type Precision, type Storage } from './lifecycle';

/**
 * Lab: fit 20 million vectors into a small machine. Length, precision and the
 * second pass have to be chosen together: the strongest compression loses
 * neighbours that no affordable second pass brings back.
 */

const TARGET = { recall: 0.97, ramGb: 12, reads: 30 };

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

function read(config: LabConfig): Storage {
  return {
    dims: Number(oneOf(config.dims, ['128', '256', '512', '1024'], '1024')) / SCALE,
    renormalize: config.renormalize === true,
    precision: oneOf<Precision>(config.precision, ['float32', 'int8', 'binary'], 'float32'),
    oversample: typeof config.oversample === 'number' ? Math.min(20, Math.max(1, Math.round(config.oversample))) : 1,
    originals: oneOf<Originals>(config.originals, ['none', 'disk', 'ram'], 'none'),
  };
}

export const compressionLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say(
    'Serve 20 million vectors with at most {g} GB of memory and at most {n} full-vector reads per query, and still return {r}% of the true top 10.',
    'Phục vụ 20 triệu vector với tối đa {g} GB bộ nhớ và tối đa {n} lần đọc vector đầy đủ mỗi truy vấn, mà vẫn trả về {r}% của top 10 thật.',
    { g: TARGET.ramGb, n: TARGET.reads, r: TARGET.recall * 100 },
  ),
  brief: say(
    'The knowledge base of `shop.example` has grown to 20 million chunks. Its model returns 1,024 unit-length numbers per text and was trained so that the vector may be cut. The index is a graph held in memory: {b} bytes of links per vector, plus the vector in the form you choose. The search uses the dot product. If a second pass is configured, the index returns more candidates than needed and the full vectors decide the final order. Recall is measured on 1,200 synthetic documents with 256 numbers each, so a one-bit vector has only 256 bits here and does worse than a real one with 1,024. Memory is computed for the real size.',
    'Kho tri thức của `shop.example` đã lên tới 20 triệu chunk. Mô hình của nó trả về 1.024 số cho mỗi văn bản, độ dài vector bằng 1, và được huấn luyện để vector có thể cắt ngắn. Index là một đồ thị nằm trong bộ nhớ: {b} byte liên kết mỗi vector, cộng với vector ở dạng bạn chọn. Tìm kiếm dùng dot product. Nếu có lượt thứ hai, index trả về nhiều ứng viên hơn mức cần và vector đầy đủ quyết định thứ tự cuối. Recall được đo trên 1.200 tài liệu tổng hợp, mỗi tài liệu 256 số, nên vector một bit ở đây chỉ có 256 bit và kém hơn vector thật có 1.024 bit. Bộ nhớ được tính theo kích thước thật.',
    { b: GRAPH_BYTES },
  ),
  params: [
    { id: 'dims', kind: 'select', label: L('Numbers kept per vector', 'Số chiều giữ lại mỗi vector'), options: ['1024', '512', '256', '128'].map((value) => ({ value, label: L(value, value) })), default: '1024' },
    { id: 'renormalize', kind: 'toggle', label: L('Normalize again after cutting', 'Chuẩn hoá lại sau khi cắt'), default: false },
    {
      id: 'precision',
      kind: 'select',
      label: L('Stored in memory as', 'Lưu trong bộ nhớ dưới dạng'),
      options: [
        { value: 'float32', label: L('float32: 4 bytes per number', 'float32: 4 byte mỗi số') },
        { value: 'int8', label: L('int8: 1 byte per number', 'int8: 1 byte mỗi số') },
        { value: 'binary', label: L('binary: 1 bit per number', 'nhị phân: 1 bit mỗi số') },
      ],
      default: 'float32',
    },
    { id: 'oversample', kind: 'number', label: L('Candidates fetched, as a multiple of 10', 'Số ứng viên lấy ra, theo bội số của 10'), min: 1, max: 20, step: 1, unit: '×', default: 1 },
    {
      id: 'originals',
      kind: 'select',
      label: L('Full float32 vectors', 'Vector float32 đầy đủ'),
      options: [
        { value: 'none', label: L('not kept', 'không giữ') },
        { value: 'disk', label: L('kept on disk', 'giữ trên đĩa') },
        { value: 'ram', label: L('kept in memory', 'giữ trong bộ nhớ') },
      ],
      default: 'none',
    },
  ],
  simulate(config): Trace {
    const storage = read(config);
    const quality = measure(storage);
    const ram = ramGb(storage);
    const bytes = bytesPerVector(storage.precision, storage.dims * SCALE);
    const depth = K * storage.oversample;
    const reads = storage.originals === 'disk' ? quality.reads : 0;
    const ok = quality.recall >= TARGET.recall && ram <= TARGET.ramGb && reads <= TARGET.reads;
    const t = lifecycleStage('ai-compression-lab', L('Twenty million vectors on a budget', 'Hai mươi triệu vector trong một ngân sách'), ['app', 'old', 'disk']);
    t.phase(L('Store', 'Lưu trữ'));
    t.local('old', {
      status: ram <= TARGET.ramGb ? 'success' : 'error',
      title: say('{g} GB of memory', '{g} GB bộ nhớ', { g: num(ram, 1) }),
      detail: say('{v} bytes of vector and {l} bytes of links per row{o}, times 20 million.', '{v} byte vector và {l} byte liên kết mỗi dòng{o}, nhân với 20 triệu.', { v: num(bytes), l: GRAPH_BYTES, o: storage.originals === 'ram' ? L(', plus 4,096 bytes for the full vector', ', cộng 4.096 byte cho vector đầy đủ') : '' }),
    });
    if (storage.dims < DIMS && storage.precision !== 'binary') t.local('old', { status: storage.renormalize ? 'success' : 'error', title: storage.renormalize ? L('Cut vectors have length 1 again', 'Vector đã cắt lại có độ dài 1') : L('Cut vectors have different lengths', 'Vector đã cắt có độ dài khác nhau'), detail: storage.renormalize ? L('The dot product compares directions only.', 'Dot product chỉ so sánh hướng.') : L('The dot product now also rewards whichever text lost the least length.', 'Dot product giờ còn thưởng cho văn bản nào mất ít độ dài nhất.') });
    t.phase(L('First pass', 'Lượt đầu'));
    t.hop('app', 'old', { title: say('Fetch {n} candidates', 'Lấy {n} ứng viên', { n: depth }), detail: say('The first 10 of this list contain {p}% of the true top 10.', '10 kết quả đầu của danh sách này chứa {p}% top 10 thật.', { p: num(quality.firstPass * 100) }) });
    if (depth > K) {
      t.phase(L('Second pass', 'Lượt thứ hai'));
      if (storage.originals === 'none') t.local('app', { status: 'error', title: L('Nothing better to score with', 'Không có gì tốt hơn để chấm điểm'), detail: L('Only the compressed vectors exist. Scoring them again gives the same order, so the extra candidates are thrown away.', 'Chỉ có vector nén. Chấm lại bằng chúng cho đúng thứ tự cũ, nên các ứng viên lấy thêm bị bỏ đi.') });
      else if (storage.originals === 'disk') t.hop('app', 'disk', { status: reads <= TARGET.reads ? 'success' : 'error', title: say('Read {n} full vectors', 'Đọc {n} vector đầy đủ', { n: reads }), detail: L('Every candidate is one read from disk, for every query. Under load this is what limits the throughput.', 'Mỗi ứng viên là một lần đọc đĩa, ở mọi truy vấn. Khi tải cao, đây là thứ giới hạn thông lượng.') });
      else t.local('app', { title: say('Score {n} full vectors from memory', 'Chấm {n} vector đầy đủ từ bộ nhớ', { n: depth }), detail: L('Fast, and it brings back the memory that compression had saved.', 'Nhanh, nhưng lấy lại đúng phần bộ nhớ mà phép nén vừa tiết kiệm.') });
    }
    t.phase(L('Result', 'Kết quả'));
    t.hop('old', 'app', { status: quality.recall >= TARGET.recall ? 'success' : 'error', title: say('Recall@10: {r}', 'Recall@10: {r}', { r: num(quality.recall, 3) }), detail: L('Compared with an exact search over the full vectors, averaged over 40 queries.', 'So với tìm kiếm chính xác trên vector đầy đủ, trung bình trên 40 truy vấn.'), state: [samplePanel(quality)] });
    t.phase(undefined);
    return t.build(
      { ok, code: ok ? 'fits' : ram > TARGET.ramGb ? 'too-big' : quality.recall < TARGET.recall ? 'too-lossy' : 'too-many-reads', summary: say('{g} GB, recall {r}, {n} disk reads per query.', '{g} GB, recall {r}, {n} lần đọc đĩa mỗi truy vấn.', { g: num(ram, 1), r: num(quality.recall, 3), n: reads }) },
      { recall: Number(quality.recall.toFixed(4)), firstPass: Number(quality.firstPass.toFixed(4)), ramGb: Number(ram.toFixed(2)), reads },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const n = (key: string) => Number(trace.facts?.[key] ?? 0);
    return [
      { id: 'memory', label: say('At most {g} GB of memory', 'Tối đa {g} GB bộ nhớ', { g: TARGET.ramGb }), passed: n('ramGb') <= TARGET.ramGb, detail: say('computed: {g} GB', 'tính được: {g} GB', { g: num(n('ramGb'), 1) }) },
      { id: 'recall', label: say('Recall@10 of at least {r}', 'Recall@10 ít nhất {r}', { r: num(TARGET.recall, 2) }), passed: n('recall') >= TARGET.recall, detail: say('measured: {r}; before the second pass: {f}', 'đo được: {r}; trước lượt thứ hai: {f}', { r: num(n('recall'), 3), f: num(n('firstPass'), 3) }) },
      { id: 'reads', label: say('At most {n} disk reads per query', 'Tối đa {n} lần đọc đĩa mỗi truy vấn', { n: TARGET.reads }), passed: n('reads') <= TARGET.reads, detail: say('reads: {n}', 'số lần đọc: {n}', { n: n('reads') }) },
    ];
  },
};
