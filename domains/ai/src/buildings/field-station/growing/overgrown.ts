import { L } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../../text';
import { trainingRows } from '../bench/data';
import { CUSTOMER_COLUMNS } from '../engine/customers';
import { rocAuc } from '../engine/metrics';
import { takeRows, type Table } from '../engine/table';
import { countLeaves, depthOf, growTree, treeShare, type TreeNode } from '../engine/tree';

/** The customers of the model bench, without the column that leaks: one tree read at every depth, and the same question asked with five folds. */

const FOLDS = 5;

export interface DepthScore {
  depth: number;
  leaves: number;
  /** Leaves that hold a single training row. */
  singles: number;
  trainErrors: number;
  validationErrors: number;
  trainAuc: number;
  validationAuc: number;
  validationError: number;
}

const answers = (tree: TreeNode, table: Table, depth: number) => Array.from({ length: table.rows }, (_, row) => treeShare(tree, (c) => table.columns[c][row], depth));
const wrong = (shares: readonly number[], y: ArrayLike<number>) => shares.filter((share, i) => (share >= 0.5 ? 1 : 0) !== y[i]).length;
const singles = (node: TreeNode, depth: number): number => (node.left && node.right && node.depth < depth ? singles(node.left, depth) + singles(node.right, depth) : Number(node.rows === 1));

/** A tree grown to the end contains every shallower one, because it never looks ahead. */
export function depthScores(train: Table, validation: Table): DepthScore[] {
  const tree = growTree(train, { maxDepth: Infinity });
  return Array.from({ length: depthOf(tree) + 1 }, (_, depth) => {
    const [onTrain, onValidation] = [answers(tree, train, depth), answers(tree, validation, depth)];
    const auc = rocAuc(onValidation, validation.y);
    return {
      depth,
      leaves: countLeaves(tree, depth),
      singles: singles(tree, depth),
      trainErrors: wrong(onTrain, train.y),
      validationErrors: wrong(onValidation, validation.y),
      trainAuc: rocAuc(onTrain, train.y).value,
      validationAuc: auc.value,
      validationError: auc.error,
    };
  });
}

/** Every row validates once: five trees, each trained on four fifths of the rows and scored on the rest. */
export function foldScores(table: Table, depths: readonly number[]): { depth: number; folds: number[]; mean: number }[] {
  const rows = Array.from({ length: table.rows }, (_, i) => i);
  const parts = Array.from({ length: FOLDS }, (_, fold) => {
    const validation = takeRows(table, rows.filter((i) => i % FOLDS === fold));
    return { validation, tree: growTree(takeRows(table, rows.filter((i) => i % FOLDS !== fold)), { maxDepth: Math.max(...depths) }) };
  });
  return depths.map((depth) => {
    const folds = parts.map(({ tree, validation }) => rocAuc(answers(tree, validation, depth), validation.y).value);
    return { depth, folds, mean: folds.reduce((a, b) => a + b, 0) / FOLDS };
  });
}

const nodes: TraceNode[] = [
  { id: 'train', kind: 'storage', label: L('Training rows', 'Các dòng huấn luyện'), caption: L('the tree sees these', 'cây được thấy'), position: { x: 0, y: 60 } },
  { id: 'validation', kind: 'storage', label: L('Validation rows', 'Các dòng validation'), caption: L('only for scoring', 'chỉ để chấm điểm'), position: { x: 0, y: 260 } },
  { id: 'tree', kind: 'model', label: L('Decision tree', 'Cây quyết định'), caption: L('grows level by level', 'lớn thêm từng tầng'), position: { x: 280, y: 60 } },
  { id: 'scores', kind: 'stage', label: L('Scoreboard', 'Bảng điểm'), caption: L('errors and ROC-AUC', 'số lỗi và ROC-AUC'), position: { x: 560, y: 160 } },
  { id: 'folds', kind: 'process', label: L('Five folds', 'Năm phần'), caption: L('each part validates once', 'mỗi phần validation một lần'), position: { x: 280, y: 260 } },
];

/** Errors out of all rows, for a cell of the scoreboard. */
const outOf = (errors: number, rows: number) => say('{a} / {n}', '{a} / {n}', { a: num(errors), n: num(rows) });

export function overgrownTree(): Trace {
  const t = traceBuilder({
    id: 'ai-field-overgrown-tree',
    title: L('A tree that learns the noise by heart', 'Cây học thuộc lòng cả nhiễu'),
    nodes,
    links: [
      { id: 'train-tree', a: 'train', b: 'tree', logical: true },
      { id: 'tree-scores', a: 'tree', b: 'scores', logical: true },
      { id: 'validation-scores', a: 'validation', b: 'scores', logical: true },
      { id: 'train-folds', a: 'train', b: 'folds', logical: true },
      { id: 'validation-folds', a: 'validation', b: 'folds', logical: true },
      { id: 'folds-scores', a: 'folds', b: 'scores', logical: true },
    ],
  });
  const columns = CUSTOMER_COLUMNS.filter((name) => name !== 'win_back_emails');
  const { train, validation } = trainingRows(columns, 80);
  const scores = depthScores(train, validation);
  const last = scores[scores.length - 1];
  const peak = scores.reduce((a, b) => (b.validationAuc > a.validationAuc ? b : a));
  const few = scores[3];
  const folds = foldScores(trainingRows(columns, 100).train, [2, 3, 4, 5, 6, 7, 8, 10, 12]);
  const steady = folds.reduce((a, b) => (b.mean > a.mean ? b : a));

  const board = (depths: readonly number[]): StatePanel => ({
    id: 'board',
    nodeId: 'scores',
    title: L('Scores by depth', 'Điểm theo độ sâu'),
    columns: [L('depth', 'độ sâu'), L('leaves', 'số lá'), L('errors, training', 'lỗi, huấn luyện'), L('errors, validation', 'lỗi, validation'), L('AUC, training', 'AUC, huấn luyện'), L('AUC, validation', 'AUC, validation')],
    rows: scores.filter((score) => depths.includes(score.depth)).map((score) => [String(score.depth), String(score.leaves), outOf(score.trainErrors, train.rows), outOf(score.validationErrors, validation.rows), num(score.trainAuc, 3), num(score.validationAuc, 3)]),
  });

  t.phase(L('First questions', 'Những câu hỏi đầu tiên'));
  t.hop('train', 'tree', {
    title: say('{n} customers, 7 columns', '{n} khách hàng, 7 cột', { n: num(train.rows) }),
    detail: say('Without any question the best answer is “nobody leaves”. It is wrong for {a} of {n} training rows and for {b} of {m} validation rows. Every model has to beat this **baseline**.', 'Khi chưa hỏi câu nào, câu trả lời tốt nhất là “không ai rời đi”. Nó sai ở {a} trên {n} dòng huấn luyện và {b} trên {m} dòng validation. Mọi mô hình đều phải vượt qua **baseline** (mốc so sánh) này.', { a: scores[0].trainErrors, n: num(train.rows), b: scores[0].validationErrors, m: validation.rows }),
    state: [board([0])],
  });
  t.local('tree', { duration: 20, title: say('Three levels, {n} leaves', 'Ba tầng, {n} lá', { n: few.leaves }), detail: L('Broad rules, each resting on many customers.', 'Những luật rộng, mỗi luật dựa trên nhiều khách hàng.') });
  t.hop('tree', 'scores', { title: say('ROC-AUC {a} in training, {b} in validation', 'ROC-AUC {a} trên huấn luyện, {b} trên validation', { a: num(few.trainAuc, 3), b: num(few.validationAuc, 3) }), detail: L('**ROC-AUC** is the chance that a customer who left gets a higher score than one who stayed. 0.5 is guessing. The two numbers are still close: the tree has not learned much, and what it learned mostly holds. It is **underfitting**. Counted in plain errors it does not even beat the baseline on validation yet, although the order of its scores already says something.', '**ROC-AUC** là xác suất một khách đã rời đi được điểm cao hơn một khách ở lại. 0,5 là đoán mò. Hai con số còn gần nhau: cây chưa học được nhiều, và điều nó học phần lớn vẫn đúng. Nó đang **underfitting** (học chưa đủ). Nếu chỉ đếm số lỗi thì trên validation nó còn chưa vượt được baseline, dù thứ tự điểm số của nó đã nói lên điều gì đó.'), state: [board([0, 1, 2, 3])] });

  t.phase(L('Deeper', 'Sâu hơn'));
  t.local('tree', { duration: 40, title: say('Depth {d}, {n} leaves', 'Độ sâu {d}, {n} lá', { d: peak.depth, n: peak.leaves }), detail: L('In this data a high fee with few logins is a bad sign, and so is a low fee with many logins. To see such a combination, a tree needs several questions in a row.', 'Trong dữ liệu này, phí cao mà ít đăng nhập là dấu hiệu xấu, và phí thấp mà đăng nhập nhiều cũng vậy. Để thấy được sự kết hợp như thế, cây cần vài câu hỏi nối tiếp nhau.') });
  t.hop('tree', 'scores', { status: 'success', title: say('Validation reaches {b}', 'Validation đạt {b}', { b: num(peak.validationAuc, 3) }), detail: say('Training is at {a} and pulling away.', 'Huấn luyện ở mức {a} và đang tách xa dần.', { a: num(peak.trainAuc, 3) }), state: [board([3, 4, 5, 6, 7])] });

  t.phase(L('Until nothing is left', 'Tới khi không còn gì'));
  t.local('tree', {
    duration: 80,
    status: 'error',
    title: say('Depth {d}: {n} leaves, {s} with one customer', 'Độ sâu {d}: {n} lá, {s} lá chỉ có một khách', { d: last.depth, n: last.leaves, s: last.singles }),
    detail: L('Nobody told the tree to stop, so it went on until every leaf was pure. Whether somebody leaves is partly chance, and chance has no rule. The tree wrote one down anyway.', 'Không ai bảo cây dừng, nên nó đi tiếp tới khi lá nào cũng thuần nhất. Việc một người rời đi có phần là ngẫu nhiên, mà ngẫu nhiên thì không có quy luật. Cây vẫn cứ ghi ra một luật.'),
  });
  t.hop('tree', 'scores', {
    status: 'error',
    title: say('{a} training errors, {b} validation errors', '{a} lỗi huấn luyện, {b} lỗi validation', { a: last.trainErrors, b: last.validationErrors }),
    detail: say('This is **overfitting**: perfect on the rows it has seen, and with {b} errors worse than “nobody leaves”, which makes {c}. ROC-AUC on validation fell from {p} to {l}.', 'Đây là **overfitting** (học quá khớp): hoàn hảo trên những dòng đã thấy, còn với {b} lỗi thì tệ hơn cả câu “không ai rời đi” vốn sai {c}. ROC-AUC trên validation tụt từ {p} xuống {l}.', { b: last.validationErrors, c: scores[0].validationErrors, p: num(peak.validationAuc, 3), l: num(last.validationAuc, 3) }),
    state: [board([0, 3, 7, 10, 14, last.depth])],
  });

  t.phase(L('Choose a depth', 'Chọn độ sâu'));
  t.hop('validation', 'scores', {
    title: L('One validation set is a shaky judge', 'Một tập validation là vị giám khảo thiếu chắc chắn'),
    detail: say('With {m} rows, {y} of them leavers, a score has a standard error of about {e}. Depth {p} wins, yet its neighbours jump up and down.', 'Với {m} dòng, trong đó {y} dòng rời đi, mỗi điểm số có sai số chuẩn khoảng {e}. Độ sâu {p} thắng, nhưng các mức kề bên nhảy lên nhảy xuống.', { m: validation.rows, y: scores[0].validationErrors, e: num(peak.validationError, 2), p: peak.depth }),
    state: [board([4, 5, 6, 7, 8, 9])],
  });
  t.hop('train', 'folds', { title: L('Cut all rows into five parts', 'Chia mọi dòng thành năm phần'), detail: L('In **cross-validation** each part validates once, while a fresh tree learns from the other four. Five trees are trained for each depth, and none of them is kept.', 'Trong **cross-validation** (kiểm định chéo), mỗi phần được làm validation một lần, còn một cây mới học từ bốn phần kia. Mỗi độ sâu phải huấn luyện năm cây, và không cây nào được giữ lại.') });
  t.hop('folds', 'scores', {
    status: 'success',
    duration: 100,
    title: say('Depth {d} has the best mean, {m}', 'Độ sâu {d} có trung bình cao nhất, {m}', { d: steady.depth, m: num(steady.mean, 3) }),
    detail: L('The means now rise and fall smoothly. Take this depth, train once more on all rows, and only then open the test set.', 'Giờ các giá trị trung bình tăng rồi giảm một cách đều đặn. Hãy lấy độ sâu này, huấn luyện lại một lần trên mọi dòng, rồi mới mở tập test.'),
    state: [{ id: 'folds', nodeId: 'scores', title: L('ROC-AUC of five folds', 'ROC-AUC của năm phần'), columns: [L('depth', 'độ sâu'), '1', '2', '3', '4', '5', L('mean', 'trung bình')], rows: folds.map(({ depth, folds: parts, mean }) => [String(depth), ...parts.map((auc) => num(auc, 3)), num(mean, 3)]) }],
  });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'chosen', summary: say('Training error fell to zero at depth {l}. Validation was best near depth {s}, and five folds showed it more clearly than one split.', 'Lỗi huấn luyện về 0 ở độ sâu {l}. Validation tốt nhất ở quanh độ sâu {s}, và năm phần cho thấy điều đó rõ hơn một lần chia.', { l: last.depth, s: steady.depth }) },
    { deepest: last.depth, peak: peak.depth, chosen: steady.depth, trainErrors: last.trainErrors, validationErrors: last.validationErrors, baseline: scores[0].validationErrors },
  );
}
