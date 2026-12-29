import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Điểm số chưa phải là quyết định' },
    {
      type: 'p',
      text: 'Một bộ phân loại trả về **điểm** (score), chẳng hạn 0,31 cho câu “màn hình này bị lỗi”. Vẫn phải có người chọn **ngưỡng** (threshold), tức mức điểm mà từ đó trở lên được tính là có. Đây là hai câu hỏi riêng và cần hai phép đo riêng: điểm số xếp thứ tự các trường hợp tốt tới đâu, và ngưỡng nào có lợi nhất cho công việc. Nhiều dự án gây thất vọng thật ra có một mô hình tốt đứng sau một ngưỡng 0,5 mà chẳng ai từng chọn.',
    },
    { type: 'heading', text: 'Confusion matrix' },
    {
      type: 'p',
      text: 'Một nhà máy kiểm tra 10.000 màn hình điện thoại, trong đó 100 cái bị lỗi. Với ngưỡng 0,2, mô hình cảnh báo 150 màn hình, và 80 cái trong đó lỗi thật. Mỗi trường hợp rơi vào một trong bốn ô, bảng bốn ô này gọi là **confusion matrix** (ma trận nhầm lẫn), và mọi thước đo đều là tỷ số giữa các ô.',
    },
    {
      type: 'code',
      title: 'Bốn con số và những gì suy ra từ chúng',
      code: `                     lỗi thật            không lỗi
bị cảnh báo            TP =    80          FP =     70        150
không cảnh báo         FN =    20          TN =  9.830      9.850
                             100               9.900      10.000

precision            TP / (TP + FP)     80 / 150      0,533
recall (TPR)         TP / (TP + FN)     80 / 100      0,800
false positive rate  FP / (FP + TN)     70 / 9.900    0,0071
accuracy             (TP + TN) / tất cả 9.910/10.000  0,991
F1                   2TP/(2TP+FP+FN)    160 / 250     0,640

"màn hình nào cũng tốt"               accuracy        0,990`,
    },
    {
      type: 'terms',
      items: [
        { term: 'Precision (độ chuẩn xác)', definition: 'Trong mọi thứ bị cảnh báo, tỷ lệ đáng bị cảnh báo. Precision thấp làm phí thời gian của người đi kiểm tra lại.' },
        { term: 'Recall (độ bao phủ)', definition: 'Trong mọi thứ đáng lẽ phải cảnh báo, tỷ lệ đã được cảnh báo. Recall thấp để thiệt hại lọt qua.' },
        { term: 'F1', definition: 'Trung bình điều hoà của precision và recall. Nó coi hai thứ quan trọng ngang nhau, và đó là một giả định về chi phí của bạn hiếm khi đúng.' },
        { term: 'Accuracy', definition: 'Tỷ lệ trả lời đúng. Với lớp hiếm nó gần như vô dụng: ở đây mô hình chỉ hơn việc không làm gì 0,001, dù nó tìm ra 80 trên 100 lỗi.' },
      ],
    },
    { type: 'heading', text: 'Chấm thứ tự: ROC-AUC và average precision' },
    {
      type: 'p',
      text: 'Khi kéo ngưỡng từ cao xuống thấp, mỗi vị trí cho một confusion matrix. **Đường ROC** vẽ recall theo false positive rate, **đường precision-recall** vẽ precision theo recall. Diện tích dưới đường ROC, tức **ROC-AUC**, có ý nghĩa rất dễ hiểu: xác suất một trường hợp dương tính rút ngẫu nhiên được điểm cao hơn một trường hợp âm tính rút ngẫu nhiên. Đoán mò cho 0,5. Diện tích dưới đường kia thường được tính bằng **average precision** (AP): trung bình của precision tại mỗi trường hợp dương tính khi đi từ đầu danh sách xuống. Đoán mò cho đúng bằng tỷ lệ dương tính.',
    },
    {
      type: 'code',
      title: 'Mười trường hợp theo điểm giảm dần, hai trong số đó dương tính',
      code: `hạng        1    2    3    4    5    6    7    8    9    10
nhãn        -    +    -    +    -    -    -    -    -    -

ROC-AUC     dấu + đầu tiên thắng 7 trên 8 âm tính, dấu + thứ hai thắng 6
            (7 + 6) / (2 × 8) = 13 / 16                   0,813

AP          tại hạng 2 có 1 trên 2 dương tính; tại hạng 4 có 2 trên 4
            (1/2 + 2/4) / 2                               0,500
            đoán mò cho 2/10                              0,200`,
    },
    {
      type: 'p',
      text: 'Cùng một danh sách trông tốt ở con số này và tầm thường ở con số kia, và cả hai đều đúng. ROC-AUC so dương tính với âm tính theo từng cặp, nên không phụ thuộc vào việc dương tính hiếm tới đâu. Precision thì có, vì một tỷ lệ nhỏ của một nhóm khổng lồ vẫn là rất nhiều người. Dưới đây là cùng một điểm trên đường ROC, recall 0,80 với false positive rate 0,05, ở bốn tỷ lệ dương tính khác nhau.',
    },
    {
      type: 'table',
      head: ['Tỷ lệ dương tính', 'Tìm ra trên 100.000 trường hợp', 'Báo động giả', 'Precision'],
      rows: [
        ['50%', '40.000', '2.500', '0,94'],
        ['10%', '8.000', '4.500', '0,64'],
        ['1%', '800', '4.950', '0,14'],
        ['0,1%', '80', '4.995', '0,02'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Nên báo cáo con số nào',
      text: 'Khi dương tính hiếm và có một nhóm người phải xử lý từng cảnh báo, average precision hoặc precision tại mức recall bạn cần sẽ gần với trải nghiệm thật hơn. Luôn ghi tỷ lệ dương tính bên cạnh, vì AP 0,30 là xuất sắc khi tỷ lệ là 1% nhưng kém khi tỷ lệ là 25%. ROC-AUC là lựa chọn tốt hơn khi so cùng một mô hình giữa các nhóm hay các tháng có tỷ lệ khác nhau.',
    },
    { type: 'heading', text: 'Hiệu chỉnh: 0,2 có nghĩa là một trên năm không?' },
    {
      type: 'p',
      text: 'Điểm số được gọi là **đã hiệu chỉnh** (calibrated) khi có thể tin đúng con số ghi ra: trong mọi trường hợp nhận khoảng 0,2, có khoảng 20% thật sự dương tính. ROC-AUC không nhìn thấy điều này vì nó chỉ xét thứ tự. Nếu lấy căn bậc hai của mọi điểm, thứ hạng và AUC không đổi, nhưng 0,04 biến thành 0,2. Để kiểm tra, hãy chia các trường hợp validation thành từng khoảng theo điểm, rồi so điểm trung bình của mỗi khoảng với tỷ lệ dương tính trong đó.',
    },
    {
      type: 'table',
      head: ['Khoảng điểm', 'Số trường hợp', 'Điểm trung bình', 'Thật sự dương tính', 'Nhận xét'],
      rows: [
        ['0,0 tới 0,1', '6.000', '0,03', '180 (3%)', 'khớp'],
        ['0,1 tới 0,3', '2.500', '0,19', '300 (12%)', 'quá cao'],
        ['0,3 tới 0,6', '1.000', '0,44', '290 (29%)', 'quá cao'],
        ['0,6 tới 1,0', '500', '0,78', '275 (55%)', 'quá cao'],
      ],
    },
    {
      type: 'list',
      items: [
        'Nguyên nhân thường gặp: mô hình overfitting nặng, trọng số cho lớp (class weight), và huấn luyện trên một mẫu mà lớp hiếm đã được tăng tỷ lệ.',
        'Cách chữa quen thuộc là một mô hình nhỏ thứ hai ánh xạ điểm thành xác suất, khớp trên những dòng mà mô hình thứ nhất không dùng để huấn luyện: một hàm sigmoid (**Platt scaling**) khi có ít dữ liệu, một hàm bậc thang đi lên (**isotonic regression**) khi có nhiều.',
        'Nếu chỉ có tỷ lệ dương tính thay đổi, có thể sửa trực tiếp trên odds (tỷ số giữa xác suất có và xác suất không). Một mô hình huấn luyện trên mẫu nửa này nửa kia nói 0,80, tức odds 4 ăn 1. Với tỷ lệ thật 3%, odds co lại theo hệ số (0,03/0,97) / (0,5/0,5): 4 × 0,0309 = 0,124, tức xác suất 0,11.',
      ],
    },
    { type: 'heading', text: 'Ngưỡng suy ra từ chi phí' },
    {
      type: 'p',
      text: 'Giả sử một báo động giả tốn `C_FP` và một trường hợp bỏ sót tốn `C_FN`. Cảnh báo một trường hợp có xác suất `p` chịu rủi ro `(1 − p) × C_FP`; cho qua thì chịu rủi ro `p × C_FN`. Cảnh báo rẻ hơn ngay khi `p` vượt `C_FP / (C_FP + C_FN)`. Trong nhà máy, xem lại một màn hình bị cảnh báo tốn $5, còn một điện thoại lỗi tới tay khách tốn hơn $95 so với khi được phát hiện. Ngưỡng là 5 / (5 + 95) = 0,05, rất xa 0,5. Công thức này cần điểm đã hiệu chỉnh. Nếu chưa, hoặc để kiểm tra lại, hãy cộng chi phí trên dữ liệu validation ở mọi ngưỡng.',
    },
    {
      type: 'table',
      head: ['Ngưỡng', 'Tìm ra', 'Báo động giả', 'Bỏ sót', 'Precision', 'Chi phí'],
      rows: [
        ['không cảnh báo gì', '0', '0', '100', 'không có', '$9.500'],
        ['0,50', '55', '10', '45', '0,85', '$4.325'],
        ['0,20', '80', '70', '20', '0,53', '$2.250'],
        ['0,05', '92', '168', '8', '0,35', '**$1.600**'],
        ['0,01', '97', '393', '3', '0,20', '$2.250'],
        ['cảnh báo tất cả', '100', '9.900', '0', '0,01', '$49.500'],
      ],
    },
    {
      type: 'p',
      text: 'Ngưỡng rẻ nhất ở đây có precision 0,35 và sẽ trông rất tệ trong một báo cáo về precision hay F1. Nó vẫn đúng, vì xem lại lần nữa rất rẻ. Khi một trong hai chi phí thay đổi, hoặc tỷ lệ dương tính dịch chuyển, ngưỡng tốt nhất cũng dịch theo trong khi mô hình vẫn thế. Khi không nêu được chi phí, hãy thống nhất một ràng buộc: precision cao nhất với recall ít nhất 0,9, hoặc 200 trường hợp đáng ngờ nhất mỗi ngày vì đó là sức của nhóm xử lý.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Ngưỡng cũng là thứ được học',
      text: 'Hãy chọn nó trên dữ liệu validation, không bao giờ trên tập test, và lưu nó cùng với phiên bản của mô hình. Mô hình huấn luyện lại sẽ phân bố điểm khác đi, và ngưỡng cũ đặt trên mô hình mới là một trong những cách làm hỏng hệ thống âm thầm nhất.',
    },
    { type: 'heading', text: 'Sai số của một con số: MAE và RMSE' },
    {
      type: 'p',
      text: 'Với hồi quy thì không có ngưỡng; câu hỏi là cộng các lần lệch lại như thế nào. Hai mô hình giao hàng dự đoán số phút cho cùng năm kiện hàng.',
    },
    {
      type: 'code',
      title: 'Cùng mức lệch trung bình, tính nết khác nhau',
      code: `mô hình A lệch      4   -4    4   -4    4     MAE 4,0    RMSE 4,0
mô hình B lệch      2   -1    3   -2   12     MAE 4,0    RMSE 5,7

MAE  = trung bình của |độ lệch|        (2 + 1 + 3 + 2 + 12) / 5 = 4,0
RMSE = căn của trung bình bình phương  √((4 + 1 + 9 + 4 + 144) / 5)
                                       = √32,4 = 5,7`,
    },
    {
      type: 'table',
      head: ['', 'MAE', 'RMSE'],
      rows: [
        ['Đơn vị', 'của nhãn: phút', 'của nhãn: phút'],
        ['Một lần lệch 12', 'tính như bốn lần lệch 3', 'nặng bằng mười sáu lần lệch 3'],
        ['Câu trả lời hằng số tốt nhất', 'trung vị của các nhãn', 'trung bình của các nhãn'],
        ['Hợp khi', 'lệch 12 tệ gấp đôi lệch 6, và các giá trị ngoại lai thường là lỗi ghi chép', 'những lần lệch lớn gây hại nặng hơn hẳn'],
      ],
    },
    {
      type: 'p',
      text: 'Như mọi khi, hãy so cả hai với một baseline: MAE của việc luôn dự đoán trung vị. Sai số phần trăm (**MAPE**) được ưa chuộng trong báo cáo nhưng dễ đánh lừa, vì nó tăng vọt khi giá trị thật gần bằng không và ưu ái những mô hình dự đoán thấp hơn thực tế.',
    },
    { type: 'heading', text: 'Đọc báo cáo với con mắt phê phán' },
    {
      type: 'list',
      items: [
        'Hỏi tỷ lệ dương tính và baseline trước khi nhìn vào bất kỳ điểm số nào.',
        'Hỏi con số đó chắc chắn tới đâu. Recall 0,80 đo trên 100 trường hợp dương tính có sai số chuẩn 0,04, bất kể phần còn lại của bảng lớn cỡ nào.',
        'Hỏi điểm theo từng phân khúc. Con số trung bình có thể che đi một khu vực hay một nhóm khách mà mô hình hoàn toàn không dùng được.',
        'Hỏi ai đã chọn ngưỡng, trên dữ liệu nào, và khi đó nghĩ tới những chi phí nào.',
        'Sau khi đưa vào dùng, hãy theo dõi tỷ lệ bị cảnh báo mỗi ngày. Nhãn thật tới muộn, nhưng tỷ lệ này nhảy vọt thì thấy ngay.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Các toà nhà liên quan',
      text: 'Thao trường Evaluation bàn về precision cho kết quả tìm kiếm có xếp hạng, mức đồng thuận giữa các giám khảo và phép kiểm định sự khác biệt giữa hai hệ thống. Tường Hộ vệ áp dụng phép tính về trường hợp hiếm cho các bộ lọc tấn công, và hỏi xem một ngưỡng duy nhất tác động thế nào tới những nhóm người khác nhau.',
    },
  ],
  check: [
    {
      question: 'Một bộ lọc gian lận hiếm gặp tìm ra 60 trên 100 vụ gian lận và đưa ra 240 báo động giả trong 100.000 giao dịch. Precision và recall là bao nhiêu?',
      options: [
        'Precision 0,60, recall 0,20',
        'Precision 0,998, recall 0,60',
        'Precision 0,20, recall 0,60',
        'Precision 0,25, recall 0,40',
      ],
      answer: 2,
      explanation: 'Nó cảnh báo 60 + 240 = 300 giao dịch, 60 trong đó là gian lận: 60/300 = 0,20. Trong 100 vụ gian lận nó tìm ra 60, nên recall là 0,60. Con số 0,998 là tỷ lệ giao dịch được phán đoán đúng trên toàn bộ.',
    },
    {
      question: 'Ai đó bình phương mọi điểm của một mô hình trả về số từ 0 tới 1. Chuyện gì xảy ra?',
      options: [
        'ROC-AUC và average precision giữ nguyên, độ hiệu chỉnh thay đổi',
        'ROC-AUC giảm vì các điểm trở nên nhỏ hơn',
        'Độ hiệu chỉnh giữ nguyên vì thứ tự được bảo toàn',
        'Không có gì thay đổi, dù đang dùng ngưỡng nào',
      ],
      answer: 0,
      explanation: 'Phép bình phương giữ nguyên thứ tự của các số từ 0 tới 1, và cả hai diện tích chỉ phụ thuộc vào thứ tự. Bản thân các giá trị giờ thấp hơn, nên không còn mang nghĩa cùng một xác suất, và một ngưỡng cố định sẽ cảnh báo ít trường hợp hơn.',
    },
    {
      question: 'Một báo động giả tốn $20 và một trường hợp bỏ sót tốn $180. Điểm số đã được hiệu chỉnh. Nên cảnh báo từ mức điểm nào?',
      options: [
        'Từ 0,50, điểm giữa trung lập',
        'Từ 0,11, tức 20 / 180',
        'Từ 0,90, tức 180 / 200',
        'Từ 0,10, tức 20 / 200',
      ],
      answer: 3,
      explanation: 'C_FP / (C_FP + C_FN) = 20 / 200 = 0,10. Tại p = 0,10, hai lựa chọn chịu rủi ro ngang nhau: 0,9 × 20 = 18 và 0,1 × 180 = 18. Tỷ số 20/180 là điểm hoà vốn của odds, không phải của xác suất.',
    },
    {
      question: 'Một mô hình được đem sang một nước mà dương tính hiếm hơn mười lần. Ở đó nó xếp thứ tự vẫn tốt như cũ. Bạn sẽ thấy những con số nào?',
      options: [
        'ROC-AUC giảm mạnh, precision gần như giữ nguyên',
        'ROC-AUC gần như giữ nguyên, precision tại ngưỡng cũ giảm',
        'Cả hai giữ nguyên, vì mô hình không hề thay đổi',
        'Cả hai tăng, vì có ít trường hợp phải tìm hơn',
      ],
      answer: 1,
      explanation: 'Recall và false positive rate mô tả riêng từng lớp nên vẫn ở chỗ cũ. Nhưng báo động giả giờ đến từ một nhóm tương đối đông hơn, nên chiếm phần lớn hơn trong những gì bị cảnh báo. Các điểm cũ ở đó cũng quá cao và cần hiệu chỉnh lại.',
    },
    {
      question: 'Hai mô hình dự đoán thời gian sửa chữa. A có MAE 9 và RMSE 10, B có MAE 8 và RMSE 21. Điều này nói gì về B?',
      options: [
        'B tốt hơn về mọi mặt, vì mức lệch trung bình của nó nhỏ hơn',
        'B hẳn có lỗi tính toán, vì RMSE không thể vượt quá hai lần MAE',
        'B sát hơn ở đa số trường hợp và lệch xa ở một ít, nên lựa chọn phụ thuộc vào cái giá của một lần lệch lớn',
        'B dự đoán trung bình còn A dự đoán trung vị của các nhãn',
      ],
      answer: 2,
      explanation: 'RMSE không bao giờ nhỏ hơn MAE, và khoảng cách giữa chúng tăng lên khi có vài lần lệch lớn hơn hẳn phần còn lại. Hãy xem những lần lệch lớn nhất của B trước khi quyết định. Chúng có thể là lỗi ghi chép, hoặc đúng là những ca sửa chữa quan trọng.',
    },
  ],
};
