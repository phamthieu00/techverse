import type { Building } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { unit } from '../../unit';

const ID = 'field-station';

export const building: Building = {
  id: ID,
  site: ID,
  status: 'open',
  name: L('Machine Learning Field Station', 'Trạm Học máy'),
  summary: L(
    'What it means to learn from a table: train real models in your browser, measure them honestly, and find out why a perfect score is often a bad sign.',
    'Học từ một bảng dữ liệu nghĩa là gì: huấn luyện mô hình thật ngay trong trình duyệt, đo chúng một cách trung thực, và hiểu vì sao điểm số hoàn hảo thường là dấu hiệu xấu.',
  ),
  topics: [
    L('Supervised and unsupervised learning, regression and classification', 'Học có giám sát và không giám sát, hồi quy và phân loại'),
    L('Baselines, training, validation and test sets', 'Baseline, tập huấn luyện, validation và test'),
    L('Overfitting, bias and variance, cross-validation', 'Overfitting, bias và variance, cross-validation'),
    L('Data leakage in columns, splits and time', 'Data leakage qua cột, cách chia và thời gian'),
    L('Precision, recall, ROC-AUC, average precision and calibration', 'Precision, recall, ROC-AUC, average precision và hiệu chỉnh'),
    L('Choosing a threshold from costs', 'Chọn ngưỡng từ chi phí'),
    L('Decision trees, random forests and gradient boosting', 'Cây quyết định, random forest và gradient boosting'),
    L('Logistic regression and k-nearest neighbours', 'Logistic regression và k láng giềng gần nhất'),
    L('Feature importance and its traps', 'Độ quan trọng của feature và những cái bẫy'),
    L('k-means, scaling and silhouette', 'k-means, chuẩn hoá thang đo và silhouette'),
  ],
  load: () => import('./index').then((m) => m.content),
  units: [
    unit(ID, 'learning-from-data', 'theory', 20, L('Learning from data', 'Học từ dữ liệu'), L('Features and labels, a baseline to beat, three sets of rows, bias and variance in measured numbers, cross-validation, and how the answer leaks into the table.', 'Feature và nhãn, một baseline để vượt qua, ba tập dòng, bias và variance bằng số đo thật, cross-validation, và đáp án rò rỉ vào bảng như thế nào.')),
    unit(ID, 'growing-a-tree', 'visualization', 12, L('Growing a tree, moving a centre', 'Nuôi một cái cây, dời một cái tâm'), L('A tree picks its first question among 22 cuts, another one learns the noise by heart, and three depots walk to the middle of their addresses.', 'Một cây chọn câu hỏi đầu tiên trong 22 vị trí cắt, một cây khác học thuộc lòng cả nhiễu, và ba kho hàng dời dần về giữa các địa chỉ của mình.')),
    unit(ID, 'model-bench', 'lab', 25, L('The model bench', 'Bàn thử mô hình'), L('Train four kinds of models on 2,000 customers, find the column that knows too much and the one that knows nothing, and open the test set only once.', 'Huấn luyện bốn loại mô hình trên 2.000 khách hàng, tìm ra cột biết quá nhiều và cột chẳng biết gì, và chỉ mở tập test đúng một lần.')),
    unit(ID, 'metrics-and-thresholds', 'theory', 20, L('Scores, metrics and thresholds', 'Điểm số, thước đo và ngưỡng'), L('The confusion matrix by hand, ROC against precision and recall when positives are rare, calibration, thresholds from costs, and MAE against RMSE.', 'Tính confusion matrix bằng tay, ROC so với precision và recall khi dương tính hiếm, hiệu chỉnh, ngưỡng suy ra từ chi phí, và MAE so với RMSE.')),
    unit(ID, 'threshold-desk', 'lab', 20, L('The threshold desk', 'Bàn đặt ngưỡng'), L('Two fraud scores, 10,000 payments and a price for every mistake. Drag the threshold, then watch the best place move when costs and base rates change.', 'Hai điểm gian lận, 10.000 giao dịch và một cái giá cho mỗi sai lầm. Kéo ngưỡng, rồi xem vị trí tốt nhất dịch chuyển khi chi phí và tỷ lệ nền thay đổi.')),
    unit(ID, 'trees-and-boosting', 'theory', 22, L('Trees, forests, boosting and their rivals', 'Cây, rừng, boosting và các đối thủ'), L('A split worked out by hand, why averaging trees helps, boosting on four rows, logistic regression and k-NN, preparing columns, and what importance hides.', 'Tính tay một lần chia, vì sao lấy trung bình nhiều cây lại tốt, boosting trên bốn dòng, logistic regression và k-NN, chuẩn bị các cột, và điều mà độ quan trọng che giấu.')),
    unit(ID, 'customer-groups', 'lab', 20, L('Groups nobody labelled', 'Những nhóm chưa ai đặt tên'), L('Move the centres of k-means yourself, see why dollars drown out visits, choose the number of groups and free a run that got stuck.', 'Tự tay dời các tâm của k-means, xem vì sao đô la lấn át số lần ghé, chọn số nhóm và gỡ một lần chạy bị kẹt.')),
    unit(ID, 'too-good-to-be-true', 'challenge', 25, L('Too good to be true', 'Tốt tới mức khó tin'), L('A model predicts pump failures and was right on 99.75% of the validation rows. At the new plant it has not raised one correct alarm in 60 days.', 'Một mô hình dự đoán máy bơm hỏng, đúng 99,75% số dòng validation. Ở nhà máy mới, suốt 60 ngày nó chưa đưa ra được một cảnh báo đúng nào.')),
  ],
};
