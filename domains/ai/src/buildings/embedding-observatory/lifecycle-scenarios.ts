import { L } from '@techverse/i18n';
import type { StatePanel, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { BACKFILL_DOCS, bytesPerVector, corpus, DIMS, FULL_DIMS, hitRate, lifecycleStage, measure, migrate, ramGb, SAMPLE_QUERY, samplePanel, SCALE, type Migration, type Storage } from './lifecycle';
import { dot } from './vectors';

/**
 * Visualization: moving a living corpus to another embedding model, first with
 * writes going to both indexes and then without, and what each step of
 * compression does to the true top 10.
 */

const percent = (share: number) => num(share * 100);

/** One query and its own article, compared inside each space and across them. */
export function spaceCheck() {
  const { docs, queries } = corpus();
  const query = queries[SAMPLE_QUERY];
  const similarity = (q: 'embed-a' | 'embed-b', d: 'embed-a' | 'embed-b') => dot(query?.vector[q] ?? [], docs[d][query?.target ?? 0] ?? []);
  return { aa: similarity('embed-a', 'embed-a'), bb: similarity('embed-b', 'embed-b'), ab: similarity('embed-a', 'embed-b') };
}

function spacePanel(): StatePanel {
  const s = spaceCheck();
  return {
    id: 'spaces',
    nodeId: 'app',
    title: L('One question and the article that answers it', 'Một câu hỏi và bài viết trả lời nó'),
    columns: [L('query embedded by', 'truy vấn embed bằng'), L('article embedded by', 'bài viết embed bằng'), 'cosine'],
    rows: [['embed-a', 'embed-a', s.aa.toFixed(3)], ['embed-b', 'embed-b', s.bb.toFixed(3)], ['embed-a', 'embed-b', s.ab.toFixed(3)]],
  };
}

function progressPanel(m: Migration): StatePanel {
  return {
    id: 'progress',
    nodeId: 'new',
    title: L('Backfill into the new index', 'Nạp lại vào index mới'),
    columns: [L('articles embedded', 'số bài đã embed'), L('of those, out of date again', 'trong đó đã lại lỗi thời')],
    rows: m.progress.filter((_, i) => i % 3 === 0).map((step) => [num(step.embedded), String(step.behind)]),
  };
}

function reconcilePanel(m: Migration): StatePanel {
  return {
    id: 'reconcile',
    nodeId: 'new',
    title: L('New index against the articles table', 'Index mới so với bảng bài viết'),
    columns: [L('check', 'kiểm tra'), L('articles', 'số bài')],
    rows: [
      [L('edited during the backfill', 'được sửa trong lúc nạp lại'), String(m.edits)],
      [L('created during the backfill', 'được tạo trong lúc nạp lại'), String(m.created)],
      [L('older text in the new index', 'index mới giữ bản cũ hơn'), String(m.stale.length)],
      [L('not in the new index', 'không có trong index mới'), String(m.missing.length)],
    ],
  };
}

export function safeMigration(): Trace {
  const m = migrate(true);
  const { docs, queries } = corpus();
  const rate = (space: 'embed-a' | 'embed-b') => hitRate(docs[space], queries.map((query) => ({ target: query.target, vector: query.vector[space] })));
  const before = rate('embed-a');
  const after = rate('embed-b');
  const spaces = spaceCheck();
  const t = lifecycleStage('ai-embedding-migration', L('A new model without an outage', 'Đổi mô hình mà không gián đoạn'), ['app', 'worker', 'source', 'old', 'new']);
  t.phase(L('Why two indexes', 'Vì sao cần hai index'));
  t.hop('app', 'old', { status: 'success', title: L('Queries run on the old index', 'Truy vấn chạy trên index cũ'), detail: L('Query and articles were embedded by the same model, `embed-a`. That is what gives the scores a meaning.', 'Truy vấn và bài viết được embed bằng cùng một mô hình, `embed-a`. Chính điều đó làm điểm số có ý nghĩa.') });
  t.local('app', { title: say('Across models: cosine {c}', 'Giữa hai mô hình: cosine {c}', { c: num(spaces.ab, 2) }), detail: L('Both models return the same number of dimensions, so nothing would stop you from mixing them. The score between them says nothing about meaning. **The new model needs an index of its own.**', 'Cả hai mô hình trả về cùng số chiều, nên không gì ngăn bạn trộn chúng. Điểm số giữa chúng không nói gì về ý nghĩa. **Mô hình mới cần một index riêng.**'), state: [spacePanel()] });
  t.phase(L('Write to both', 'Ghi vào cả hai'));
  t.hop('source', 'worker', { title: L('An article is edited', 'Một bài viết được sửa'), detail: L('From now on the worker embeds each change with both models. This starts before the backfill does.', 'Từ giờ worker embed mỗi thay đổi bằng cả hai mô hình. Việc này bắt đầu trước khi nạp lại.') });
  t.hop('worker', 'old', { title: L('Vector from embed-a', 'Vector từ embed-a'), detail: L('Users still search here, so it must stay complete.', 'Người dùng vẫn tìm ở đây, nên nó phải luôn đầy đủ.') });
  t.hop('worker', 'new', { title: L('Vector from embed-b', 'Vector từ embed-b'), detail: L('Each row also stores the model name and the version of the text it was made from.', 'Mỗi dòng còn lưu tên mô hình và phiên bản của văn bản đã tạo ra nó.') });
  t.phase(L('Backfill', 'Nạp lại dữ liệu cũ'));
  t.hop('worker', 'new', { duration: 1600, title: say('{n} existing articles are embedded again', 'Embed lại {n} bài viết sẵn có', { n: num(BACKFILL_DOCS) }), detail: L('In batches, at a rate the embedding service can bear, from the original text. A batch must not overwrite a newer version that was written meanwhile.', 'Theo lô, với tốc độ mà dịch vụ embedding chịu được, từ văn bản gốc. Một lô không được ghi đè phiên bản mới hơn vừa được ghi trong lúc đó.'), state: [progressPanel(m)] });
  t.local('new', { status: 'success', title: L('Reconcile: nothing stale, nothing missing', 'Đối soát: không gì lỗi thời, không gì thiếu'), detail: say('{e} edits and {c} new articles arrived while the backfill ran. All of them are in the new index.', '{e} lần sửa và {c} bài mới xuất hiện trong lúc nạp lại. Tất cả đều có trong index mới.', { e: m.edits, c: m.created }), state: [reconcilePanel(m)] });
  t.phase(L('Compare, then switch', 'So sánh rồi chuyển'));
  t.hop('app', 'new', { title: L('Shadow queries', 'Truy vấn bóng'), detail: say('The same labelled questions run on both indexes; users still see the old results. Right article in the top 10: {a}% before, {b}% with the new model. Cosine values of the two models are not comparable, so any similarity threshold must be chosen again.', 'Cùng bộ câu hỏi có nhãn chạy trên cả hai index; người dùng vẫn thấy kết quả cũ. Bài đúng nằm trong top 10: trước đây {a}%, với mô hình mới {b}%. Giá trị cosine của hai mô hình không so sánh được với nhau, nên mọi ngưỡng tương đồng phải chọn lại.', { a: percent(before), b: percent(after) }) });
  t.hop('app', 'new', { status: 'success', title: L('Switch query model and index together', 'Chuyển mô hình truy vấn và index cùng lúc'), detail: L('One setting names both. If they could change separately, there would be a moment in which every search compares two spaces.', 'Một thiết lập chỉ định cả hai. Nếu chúng thay đổi riêng rẽ, sẽ có lúc mọi truy vấn so sánh hai không gian khác nhau.') });
  t.hop('worker', 'old', { title: L('Keep writing to the old index for a while', 'Tiếp tục ghi vào index cũ thêm một thời gian'), detail: L('Rolling back is then the same switch in the other direction. Delete the old index only when you no longer need that way out.', 'Khi đó quay lui chỉ là gạt công tắc ngược lại. Chỉ xoá index cũ khi bạn không còn cần đường lui này.') });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'migrated', summary: L('Dual writes, backfill, reconcile, compare, switch: at no time did a query meet vectors of another model.', 'Ghi song song, nạp lại, đối soát, so sánh, chuyển: không lúc nào một truy vấn gặp vector của mô hình khác.') },
    { stale: m.stale.length, missing: m.missing.length, hitBefore: before, hitAfter: after },
  );
}

export function forgottenWrites(): Trace {
  const m = migrate(false);
  const t = lifecycleStage('ai-embedding-forgotten-writes', L('A migration that forgets the present', 'Cuộc di chuyển bỏ quên hiện tại'), ['app', 'worker', 'source', 'old', 'new']);
  t.phase(L('Backfill only', 'Chỉ nạp lại dữ liệu cũ'));
  t.hop('source', 'worker', { title: say('A script reads {n} articles', 'Một script đọc {n} bài viết', { n: num(BACKFILL_DOCS) }), detail: L('The plan: embed everything once, then switch. New changes keep going to the old index only.', 'Kế hoạch: embed mọi thứ một lần rồi chuyển. Các thay đổi mới vẫn chỉ đi vào index cũ.') });
  t.hop('worker', 'new', { duration: 1600, title: L('The script reports 100%', 'Script báo 100%'), detail: L('Every article it knew about has a vector. While it worked, people kept working too.', 'Mọi bài mà nó biết đều đã có vector. Trong lúc nó chạy, mọi người vẫn tiếp tục làm việc.'), state: [progressPanel(m)] });
  t.hop('source', 'worker', { wait: 400, title: L('Edits and new articles meanwhile', 'Các bài được sửa và tạo mới trong lúc đó'), detail: say('{e} edits, {c} new articles.', '{e} lần sửa, {c} bài mới.', { e: m.edits, c: m.created }) });
  t.hop('worker', 'old', { title: L('Written to the old index only', 'Chỉ được ghi vào index cũ'), detail: L('Correct for the users of today, and invisible to the index of tomorrow.', 'Đúng cho người dùng hôm nay, và vô hình với index của ngày mai.') });
  t.phase(L('Switch', 'Chuyển'));
  t.hop('app', 'new', { title: L('Queries move to the new index', 'Truy vấn chuyển sang index mới'), detail: L('A spot check with well-known questions looks fine, because those articles have not changed in months.', 'Kiểm tra nhanh bằng những câu hỏi quen thuộc thấy ổn, vì các bài đó đã nhiều tháng không đổi.') });
  t.local('new', { status: 'error', title: say('{s} outdated and {m} missing articles', '{s} bài lỗi thời và {m} bài bị thiếu', { s: m.stale.length, m: m.missing.length }), detail: L('Nothing fails. Search simply does not know the latest changes, and those are what people look for most.', 'Không có gì báo lỗi. Tìm kiếm chỉ đơn giản là không biết những thay đổi mới nhất, mà đó lại là thứ người ta tìm nhiều nhất.'), state: [reconcilePanel(m)] });
  t.hop('new', 'app', { status: 'error', title: L('An answer from last week’s text', 'Câu trả lời từ văn bản của tuần trước'), detail: L('Switching back does help here, because the old index was kept. The repair is to turn on dual writes first and then embed again every article changed since the backfill began.', 'Ở đây chuyển ngược lại có tác dụng, vì index cũ vẫn được giữ. Cách sửa là bật ghi song song trước, rồi embed lại mọi bài đã thay đổi kể từ khi bắt đầu nạp lại.') });
  t.phase(undefined);
  return t.build(
    { ok: false, code: 'lost-writes', summary: say('The switch lost {n} changes that the old index had.', 'Lần chuyển làm mất {n} thay đổi mà index cũ vẫn có.', { n: m.stale.length + m.missing.length }) },
    { stale: m.stale.length, missing: m.missing.length },
  );
}

export function compressAndRescore(): Trace {
  const base: Storage = { dims: DIMS, renormalize: true, precision: 'float32', oversample: 1, originals: 'disk' };
  const run = (name: string, change: Partial<Storage>) => {
    const storage = { ...base, ...change };
    return { name, storage, quality: measure(storage), ram: ramGb(storage) };
  };
  const full = run('float32 × 1024', {});
  const cut = run('float32 × 256', { dims: 64 });
  const raw = run('float32 × 256, not renormalized', { dims: 64, renormalize: false });
  const int8 = run('int8 × 256', { dims: 64, precision: 'int8' });
  const binary = run('binary × 1024', { precision: 'binary' });
  const rescored = run('int8 × 256, rescored', { dims: 64, precision: 'int8', oversample: 3 });
  type Run = typeof full;
  const panel = (runs: Run[]): StatePanel => ({
    id: 'sizes',
    nodeId: 'old',
    title: L('20 million vectors', '20 triệu vector'),
    columns: [L('stored as', 'lưu dưới dạng'), L('bytes per vector', 'byte mỗi vector'), L('RAM with graph', 'RAM kể cả đồ thị'), 'recall@10'],
    rows: runs.map((r) => [r.name, String(bytesPerVector(r.storage.precision, r.storage.dims * SCALE)), `${r.ram.toFixed(1)} GB`, r.quality.recall.toFixed(3)]),
  });
  const recall = (r: Run) => num(r.quality.recall, 2);
  const t = lifecycleStage('ai-embedding-compression', L('Smaller vectors, then a second look', 'Vector nhỏ hơn, rồi nhìn lại lần hai'), ['app', 'old', 'disk']);
  t.phase(L('Full size', 'Kích thước đầy đủ'));
  t.hop('app', 'old', { title: say('{d} float32 numbers per vector', '{d} số float32 mỗi vector', { d: num(FULL_DIMS) }), detail: say('4 bytes each, plus the links of the graph index: {g} GB of memory for 20 million vectors. The recall is 1 by definition, because this is what the others are compared with.', 'Mỗi số 4 byte, cộng các liên kết của index dạng đồ thị: {g} GB bộ nhớ cho 20 triệu vector. Recall bằng 1 theo định nghĩa, vì các cách khác được so với nó.', { g: num(full.ram, 1) }), state: [panel([full])] });
  t.phase(L('Fewer dimensions', 'Ít chiều hơn'));
  t.local('old', { status: 'error', title: say('Keep the first 256: recall {r}', 'Giữ 256 số đầu: recall {r}', { r: recall(raw) }), detail: L('The cut vectors are no longer unit vectors. With the dot product, texts that keep more length get a bonus they did not earn.', 'Vector bị cắt không còn là vector đơn vị. Với dot product, văn bản nào giữ được nhiều độ dài hơn thì được cộng điểm một cách vô lý.'), state: [panel([full, raw])] });
  t.local('old', { title: say('Normalize again: recall {r}', 'Chuẩn hoá lại: recall {r}', { r: recall(cut) }), detail: L('Better. What is still missing sat in the numbers that were cut. This only works at all because the model was trained to put the most important information first.', 'Tốt hơn. Phần còn thiếu nằm ở những số đã bị cắt. Cách này chỉ dùng được vì mô hình được huấn luyện để đặt thông tin quan trọng nhất lên trước.'), state: [panel([full, raw, cut])] });
  t.phase(L('Fewer bits', 'Ít bit hơn'));
  t.local('old', { title: say('int8: recall {r}, a quarter of the bytes', 'int8: recall {r}, một phần tư số byte', { r: recall(int8) }), detail: L('Each number is rounded to one of 256 steps between the smallest and the largest value seen in its dimension. That rounding costs almost nothing here.', 'Mỗi số được làm tròn về một trong 256 bậc giữa giá trị nhỏ nhất và lớn nhất từng thấy ở chiều đó. Ở đây việc làm tròn này gần như không mất gì.'), state: [panel([full, cut, int8])] });
  t.local('old', { status: 'error', title: say('One bit per number: recall {r}', 'Một bit mỗi số: recall {r}', { r: recall(binary) }), detail: L('Only the sign is left, and the distance is the number of differing bits. It is tiny and fast, and it orders close neighbours badly. As a first pass it can be good enough, as a final answer it is not.', 'Chỉ còn lại dấu, và khoảng cách là số bit khác nhau. Nó rất nhỏ và nhanh, nhưng xếp thứ tự các láng giềng gần rất kém. Làm lượt đầu thì có thể đủ tốt, làm kết quả cuối thì không.'), state: [panel([full, cut, int8, binary]), samplePanel(binary.quality)] });
  t.phase(L('Second pass', 'Lượt thứ hai'));
  t.hop('app', 'old', { title: L('Ask the small index for 30 instead of 10', 'Hỏi index nhỏ lấy 30 thay vì 10'), detail: L('The true neighbours that are missing are rarely far away. Most sit just below the cut of the compressed ranking.', 'Các láng giềng thật bị thiếu hiếm khi ở xa. Phần lớn nằm ngay dưới vạch cắt của bảng xếp hạng nén.') });
  t.hop('app', 'disk', { title: L('Read 30 full vectors and score them', 'Đọc 30 vector đầy đủ và chấm điểm'), detail: L('The originals stay on disk. Thirty small reads per query are cheap; keeping all of them in memory is not.', 'Bản gốc nằm trên đĩa. Ba mươi lần đọc nhỏ mỗi truy vấn thì rẻ; giữ tất cả trong bộ nhớ thì không.') });
  t.hop('disk', 'app', { status: 'success', title: say('Recall {r} with {g} GB in memory', 'Recall {r} với {g} GB trong bộ nhớ', { r: num(rescored.quality.recall, 2), g: num(rescored.ram, 1) }), detail: L('The compressed vectors choose the candidates, the full vectors choose the order.', 'Vector nén chọn ứng viên, vector đầy đủ quyết định thứ tự.'), state: [panel([full, int8, rescored]), samplePanel(rescored.quality)] });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'rescored', summary: say('From {a} GB to {b} GB of memory at recall {r}, because a second pass repairs what compression blurs.', 'Từ {a} GB xuống {b} GB bộ nhớ với recall {r}, vì lượt thứ hai sửa lại những gì phép nén làm nhoè.', { a: num(full.ram, 1), b: num(rescored.ram, 1), r: num(rescored.quality.recall, 2) }) },
    { cut: cut.quality.recall, raw: raw.quality.recall, int8: int8.quality.recall, binary: binary.quality.recall, rescored: rescored.quality.recall },
  );
}
