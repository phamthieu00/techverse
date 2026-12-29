import { L, same, type LocalizedText } from '@techverse/i18n';
import type { CustomerColumn } from '../engine/customers';
import type { ModelId } from './fit';

/** The data dictionary: what a column means, and where its value comes from. */
export const COLUMN_TEXT: Record<CustomerColumn, { means: LocalizedText; from: LocalizedText }> = {
  tenure_months: { means: L('Months since signing up', 'Số tháng từ khi đăng ký'), from: L('contract, on the day of the prediction', 'hợp đồng, vào ngày dự đoán') },
  logins_30d: { means: L('Logins in the 30 days before', 'Số lần đăng nhập trong 30 ngày trước đó'), from: L('access log, on the day of the prediction', 'log truy cập, vào ngày dự đoán') },
  days_since_login: { means: L('Days since the last login', 'Số ngày từ lần đăng nhập cuối'), from: L('access log, on the day of the prediction', 'log truy cập, vào ngày dự đoán') },
  tickets_90d: { means: L('Support tickets in the 90 days before', 'Số ticket hỗ trợ trong 90 ngày trước đó'), from: L('help desk, on the day of the prediction', 'hệ thống hỗ trợ, vào ngày dự đoán') },
  monthly_fee: { means: L('Price per month in dollars', 'Giá mỗi tháng, tính bằng đô la'), from: L('contract, on the day of the prediction', 'hợp đồng, vào ngày dự đoán') },
  yearly_plan: { means: L('1 if paid by the year', '1 nếu trả theo năm'), from: L('contract, on the day of the prediction', 'hợp đồng, vào ngày dự đoán') },
  account_no_end: { means: L('Last four digits of the account number', 'Bốn chữ số cuối của số tài khoản'), from: L('contract, on the day of the prediction', 'hợp đồng, vào ngày dự đoán') },
  win_back_emails: { means: L('Emails from the win-back team', 'Số email từ nhóm giữ chân khách'), from: L('mailing tool, as it stands today', 'công cụ gửi mail, theo số liệu hôm nay') },
};

export const MODEL_TEXT: Record<ModelId, { name: LocalizedText; dial: LocalizedText; note: LocalizedText }> = {
  logistic: {
    name: L('Logistic', 'Logistic'),
    dial: L('Penalty on large weights', 'Mức phạt trọng số lớn'),
    note: L('Logistic regression: one weight per column, added up. One straight border.', 'Logistic regression: mỗi cột một trọng số, rồi cộng lại. Một đường biên thẳng.'),
  },
  neighbours: {
    name: L('Neighbours', 'Láng giềng'),
    dial: L('Neighbours asked, k', 'Số láng giềng được hỏi, k'),
    note: L('k-nearest neighbours: the share of leavers among the k most similar training customers. Columns are scaled first.', 'k-nearest neighbours: tỷ lệ người rời đi trong k khách huấn luyện giống nhất. Các cột được đưa về cùng thang đo trước.'),
  },
  tree: {
    name: L('Tree', 'Cây'),
    dial: L('Largest depth of the tree', 'Độ sâu tối đa của cây'),
    note: L('One decision tree. Each question is the best one at that moment, judged by Gini impurity.', 'Một cây quyết định. Mỗi câu hỏi là câu tốt nhất tại thời điểm đó, xét theo độ lẫn Gini.'),
  },
  forest: {
    name: L('Forest', 'Rừng'),
    dial: L('Largest depth of the trees', 'Độ sâu tối đa của các cây'),
    note: L('Random forest: 60 trees, each grown on its own random draw of rows and asking about random columns. The answer is their mean.', 'Random forest: 60 cây, mỗi cây lớn lên trên một lượt rút dòng ngẫu nhiên riêng và hỏi về các cột ngẫu nhiên. Câu trả lời là trung bình của chúng.'),
  },
};

export const TEXT = {
  columns: L('Columns', 'Cột'),
  columnsAside: L('{n} of 8 chosen', 'Đã chọn {n} trên 8'),
  source: L('from: {from}', 'nguồn: {from}'),
  atLeastTwo: L('A model needs at least two columns here.', 'Ở đây mô hình cần ít nhất hai cột.'),
  rows: L('Rows', 'Dòng'),
  train: L('Training', 'Huấn luyện'),
  validation: L('Validation', 'Validation'),
  test: L('Test', 'Test'),
  sealed: L('sealed', 'niêm phong'),
  share: L('Share of the 1,600 open rows used for training', 'Phần dùng để huấn luyện trong 1.600 dòng đang mở'),
  model: L('Model', 'Mô hình'),
  rigid: L('rigid', 'cứng'),
  flexible: L('flexible', 'linh hoạt'),
  training: L('Training… {share}%', 'Đang huấn luyện… {share}%'),
  ready: L('Trained', 'Đã huấn luyện'),
  trainScore: L('Training score', 'Điểm huấn luyện'),
  trainNote: L('on the rows it learned from', 'trên chính các dòng nó đã học'),
  validationScore: L('Validation score', 'Điểm validation'),
  validationNote: L('standard error {error}', 'sai số chuẩn {error}'),
  guess: L('A coin', 'Tung đồng xu'),
  guessNote: L('the baseline for ROC-AUC', 'mức nền của ROC-AUC'),
  curve: L('Score against complexity', 'Điểm số theo độ phức tạp'),
  curveLabel: L(
    'Training score and validation score for every setting of {dial}. At the chosen setting {level}: training {train}, validation {validation}.',
    'Điểm huấn luyện và điểm validation ở mọi mức của {dial}. Ở mức đang chọn {level}: huấn luyện {train}, validation {validation}.',
  ),
  curveX: L('{dial} (more flexible to the right)', '{dial} (càng sang phải càng linh hoạt)'),
  score: same('ROC-AUC'),
  chosen: L('chosen: {level}', 'đang chọn: {level}'),
  worth: L('What each column is worth', 'Mỗi cột đáng giá bao nhiêu'),
  shuffled: L('Lost in validation when the column is shuffled (AUC)', 'Mất đi trên validation khi cột bị xáo trộn (AUC)'),
  gained: L('Used while growing, on training rows (share of the impurity removed)', 'Được dùng khi cây lớn, trên dòng huấn luyện (phần độ lẫn đã khử)'),
  gainOnlyTrees: L('This family does not split, so there is no second bar.', 'Họ mô hình này không chia nhánh nên không có thanh thứ hai.'),
  shuffling: L('Shuffling the columns one by one…', 'Đang xáo trộn từng cột một…'),
  map: L('What the model says', 'Mô hình nói gì'),
  across: L('Across', 'Trục ngang'),
  up: L('Up', 'Trục dọc'),
  mapNote: L('Bright: likely to leave. All other columns stand at their median. Circles are training customers who stayed, crosses are those who left.', 'Sáng: dễ rời đi. Mọi cột khác đứng ở trung vị. Vòng tròn là khách huấn luyện đã ở lại, dấu nhân là khách đã rời đi.'),
  mapLabel: L('Map of the predicted chance to leave over {across} and {up}. It runs from {low}% to {high}%.', 'Bản đồ xác suất rời đi được dự đoán theo {across} và {up}. Giá trị chạy từ {low}% tới {high}%.'),
  noMap: L('A map needs two columns with more than two values.', 'Bản đồ cần hai cột có nhiều hơn hai giá trị.'),
  envelope: L('The test set', 'Tập test'),
  envelopeText: L('400 customers were put aside before anything else happened. Open them once, for the model you have settled on.', '400 khách hàng đã được để riêng trước mọi việc khác. Hãy mở họ ra một lần, cho mô hình bạn đã chốt.'),
  open: L('Open the test set', 'Mở tập test'),
  opened: L('Judged by this test set', 'Đã được tập test này chấm'),
  openedRow: L('{model}, setting {level}', '{model}, mức {level}'),
  peeked: L(
    'This test set has now judged {n} models. Whoever picks the best of them has used it for choosing, and it has become a second validation set. The best one scored {test} here. On 4,000 customers nobody has looked at, the same model scores {later}.',
    'Tập test này giờ đã chấm {n} mô hình. Ai chọn cái tốt nhất trong đó là đã dùng nó để lựa chọn, và nó đã thành tập validation thứ hai. Mô hình tốt nhất đạt {test} ở đây. Trên 4.000 khách hàng chưa ai xem tới, chính mô hình ấy đạt {later}.',
  ),
  later: L('The same model on 4,000 later customers: {later}', 'Chính mô hình này trên 4.000 khách hàng về sau: {later}'),
  fresh: L('Collect a new test set', 'Thu thập tập test mới'),
  freshNote: L('One click here. In a real company it takes a new group of customers and 30 days of waiting to learn who left.', 'Ở đây chỉ một cú bấm. Trong một công ty thật, việc này cần một nhóm khách hàng mới và 30 ngày chờ để biết ai đã rời đi.'),
};
