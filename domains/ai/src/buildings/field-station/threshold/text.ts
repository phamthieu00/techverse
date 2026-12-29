import { L } from '@techverse/i18n';
import type { ScoreId } from './payments';

export const SCORE_TEXT: Record<ScoreId, ReturnType<typeof L>> = {
  habit: L('Habit score', 'Điểm thói quen'),
  device: L('Device score', 'Điểm thiết bị'),
};

export const TEXT = {
  month: L('Month', 'Tháng'),
  score: L('Score in use', 'Bộ điểm đang dùng'),
  facts: L('{fraud} of 10,000 payments are fraud. A false alarm costs ${falseAlarm}, a missed fraud ${missed}.', '{fraud} trên 10.000 giao dịch là gian lận. Một báo động giả tốn ${falseAlarm}, một vụ bỏ sót tốn ${missed}.'),
  histogram: L('Scores of the test payments', 'Điểm của các giao dịch trong tập test'),
  histogramLabel: L(
    'Two histograms of the score, good payments above and fraud below the axis. The threshold stands at {threshold}: {recall}% of the fraud and {alarms}% of the good payments lie at or above it.',
    'Hai histogram của điểm số, giao dịch tốt ở trên và gian lận ở dưới trục. Ngưỡng đang ở {threshold}: {recall}% số gian lận và {alarms}% số giao dịch tốt nằm từ đó trở lên.',
  ),
  good: L('Good payments', 'Giao dịch tốt'),
  fraud: L('Fraud', 'Gian lận'),
  ofGroup: L('Each side adds up to 100% of its own group.', 'Mỗi phía cộng lại thành 100% của riêng nhóm đó.'),
  held: L('held', 'bị giữ'),
  passed: L('let through', 'cho qua'),
  threshold: L('Threshold: hold everything at or above', 'Ngưỡng: giữ mọi giao dịch từ mức này trở lên'),
  drag: L('Drag the line, or use the slider and the arrow keys.', 'Kéo vạch, hoặc dùng thanh trượt và phím mũi tên.'),
  matrix: L('Confusion matrix, for 10,000 payments', 'Confusion matrix, cho 10.000 giao dịch'),
  tp: L('fraud, held', 'gian lận, bị giữ'),
  fn: L('fraud, let through', 'gian lận, lọt qua'),
  fp: L('good, held', 'tốt, bị giữ'),
  tn: L('good, let through', 'tốt, cho qua'),
  cost: L('Cost of the mistakes', 'Chi phí của các sai lầm'),
  costSplit: L('${alarms} for false alarms, ${missed} for missed fraud', '${alarms} vì báo động giả, ${missed} vì bỏ sót'),
  lowest: L('Lowest you have found', 'Mức thấp nhất bạn đã tìm thấy'),
  precision: L('Precision', 'Precision'),
  precisionNote: L('of the held payments, this share is fraud', 'phần gian lận trong số bị giữ'),
  recall: L('Recall', 'Recall'),
  recallNote: L('of the fraud, this share is held', 'phần bị giữ trong số gian lận'),
  roc: L('ROC curve', 'Đường ROC'),
  rocX: L('false alarm rate', 'tỷ lệ báo động giả'),
  pr: L('Precision-recall curve', 'Đường precision-recall'),
  area: L('{name}: area {value}', '{name}: diện tích {value}'),
  curveLabel: L('{title} of both scores. The setting in use lies at {x} across and {y} up.', '{title} của cả hai bộ điểm. Thiết lập đang dùng nằm ở {x} theo trục ngang và {y} theo trục dọc.'),
  you: L('you', 'bạn'),
  trail: L('Cost of every threshold you have tried', 'Chi phí của mọi ngưỡng bạn đã thử'),
  trailLabel: L('Cost over the threshold, drawn only where you have been. Now: ${cost}.', 'Chi phí theo ngưỡng, chỉ vẽ ở những chỗ bạn đã đi qua. Hiện tại: ${cost}.'),
  trailX: L('threshold', 'ngưỡng'),
  trailY: L('cost in dollars', 'chi phí, đô la'),
  now: L('now', 'hiện tại'),
};
