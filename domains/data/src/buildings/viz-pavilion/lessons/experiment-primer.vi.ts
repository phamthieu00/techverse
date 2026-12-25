import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Do thay đổi, hay do tuần đó?' },
    {
      type: 'p',
      text: 'Bạn tung ra trang thanh toán mới và số đơn tăng 6%. Nó cũng tăng như thế vào tuần nghỉ lễ, sau một email quảng cáo, hoặc chỉ do tình cờ. **Thử nghiệm** tách các nguyên nhân ra: khách được chia ngẫu nhiên giữa trang cũ (A, nhóm đối chứng) và trang mới (B), trong cùng một khoảng thời gian. Khi đó ngày lễ, email và thời tiết tác động lên hai nhóm như nhau, và khác biệt chỉ còn hai cách giải thích: trang web, hoặc may rủi khi chia nhóm. Thống kê lo phần thứ hai. Bài này nói về cách đọc và trình bày câu trả lời. Trường bắn Đánh giá trên Đảo AI dùng đúng những công cụ này để so hai phiên bản của một mô hình.',
    },
    { type: 'heading', text: 'Độ bất định trên biểu đồ' },
    {
      type: 'table',
      head: ['Thanh sai số', 'Nó mô tả điều gì', 'Khi dữ liệu gấp bốn', 'Dùng để'],
      rows: [
        ['**Độ lệch chuẩn** (SD)', 'Từng đơn hàng hay từng người khác nhau bao nhiêu', 'gần như không đổi', 'mô tả dữ liệu'],
        ['**Sai số chuẩn** (SE)', 'Trung bình của một mẫu như vậy thường cách giá trị thật bao xa: `SD / √n`', 'ngắn còn một nửa', 'tính toán, hiếm khi để vẽ'],
        ['**Khoảng tin cậy 95%**', 'Khoảng ± 1,96 × SE. Phương pháp này bắt trúng giá trị thật trong 95 trên 100 mẫu', 'ngắn còn một nửa', 'so sánh các trung bình và tỷ lệ'],
      ],
    },
    {
      type: 'p',
      text: 'Trên biểu đồ, ba loại này trông y hệt nhau mà độ dài có thể chênh tới hai mươi lần, nên một thanh sai số không chú thích là vô giá trị. Hãy ghi bên dưới "thanh: khoảng tin cậy 95%". Nếu câu hỏi là về một **hiệu số**, hãy vẽ khoảng tin cậy của hiệu số, kèm một vạch ở số 0. Hai khoảng riêng lẻ có thể chồng lên nhau dù khác biệt đã rõ, vì khó có chuyện bên này nằm ở đầu trên đúng lúc bên kia nằm ở đầu dưới.',
    },
    { type: 'heading', text: 'P-value nói lên điều gì' },
    {
      type: 'p',
      text: '**P-value** là xác suất thấy một khác biệt ít nhất lớn bằng mức quan sát được **nếu thật ra A và B như nhau**. P nhỏ nghĩa là dữ liệu không hợp lắm với giả định "không khác biệt". Chỉ vậy thôi. Năm 2016, Hiệp hội Thống kê Hoa Kỳ công bố sáu nguyên tắc, vì các cách đọc sai đã trở nên quá phổ biến:',
    },
    {
      type: 'table',
      head: ['Hay bị đọc thành', 'Vì sao sai'],
      rows: [
        ['"p = 0,03: chỉ có 3% khả năng B không tốt hơn"', 'p giả định sẵn là không có khác biệt. Nó không thể đồng thời là xác suất của chính giả định đó'],
        ['"p = 0,03: hiệu ứng lớn"', 'Đủ nhiều khách thì một khác biệt vô dụng cũng có p tí hon. Độ lớn nằm ở khoảng tin cậy'],
        ['"p = 0,30: B không có tác dụng"', 'Có thể chỉ là thử nghiệm quá nhỏ. Hãy xem khoảng tin cậy rộng tới đâu'],
        ['"0,049 là thành công còn 0,051 là thất bại"', 'Hai kết quả gần như nói cùng một điều. Vạch 0,05 chỉ là quy ước'],
      ],
    },
    { type: 'heading', text: 'Cần bao nhiêu khách?' },
    {
      type: 'p',
      text: 'Hãy quyết định trước khi thử. Đầu tiên là **hiệu ứng nhỏ nhất đáng có**: mức tăng thấp hơn bao nhiêu thì bạn chẳng buồn giữ trang mới? Sau đó là **lực kiểm định** (power), tức cơ hội tìm ra hiệu ứng đó nếu nó tồn tại, thường là 80%. Với tỷ lệ chuyển đổi `p` và hiệu ứng `d`, đều viết dạng số thập phân (4% = 0,04; 0,4 điểm phần trăm = 0,004), quy tắc nhẩm là `16 × p × (1 - p) / d²` khách **mỗi nhóm**.',
    },
    {
      type: 'code',
      title: 'Số khách mỗi nhóm với tỷ lệ nền 4%, mức ý nghĩa 5%, power 80%',
      code: `mức tăng          khách mỗi nhóm          với 4.800 khách mỗi ngày
+1,0 điểm                      6.743                   3 ngày
+0,4 điểm                     39.473                  17 ngày
+0,2 điểm                    154.302                  65 ngày
+0,1 điểm                    610.008                 255 ngày`,
    },
    {
      type: 'p',
      text: 'Hiệu ứng nhỏ một nửa cần gấp bốn lần số khách. Bảng này cho thấy vì sao trang web nhỏ nên thử những thay đổi táo bạo chứ không phải màu nút bấm. Hãy làm tròn độ dài lên **trọn tuần**, vì khách ngày thứ Ba khác khách Chủ nhật. Chia lệch như 90/10 bảo vệ khách khỏi một trang rủi ro, nhưng phải trả bằng power: nhóm nhỏ hơn quyết định bạn học được bao nhiêu. Và thử nghiệm thiếu power còn một vấn đề nữa. Khi nó tìm ra điều gì đó thì hẳn may rủi đã góp tay, nên mức tăng được báo thường quá lớn.',
    },
    { type: 'heading', text: 'Bốn cách tự lừa mình' },
    {
      type: 'list',
      items: [
        '**Xem lén (peeking).** Có người sáng nào cũng xem và dừng ngay khi p < 0,05 lần đầu. Mức sai lầm 5% chỉ dành cho một lần xem. Với 14 lần xem hằng ngày trên hai trang giống hệt nhau, 22% số thử nghiệm nêu ra người thắng. Hoặc định trước ngày cuối, hoặc dùng **kiểm định tuần tự** (sequential test) với ngưỡng khắt khe hơn để trả giá cho các lần xem. Nhiều nền tảng thử nghiệm có sẵn cách này. Xem để biết có gì *hỏng* không thì hoàn toàn được và cần thiết; dừng sớm vì thắng mới là chỗ phải hiệu chỉnh.',
        '**Nhiều metric, nhiều phân khúc.** Hai mươi phép so sánh độc lập ở mức 5% sẽ cho ít nhất một người thắng giả trong 64% trường hợp: `1 - 0.95^20`. Trong phòng họp, nó nghe như thế này: "Nhìn chung không hiệu quả, nhưng với phụ nữ dùng máy tính bảng ở Hải Phòng thì có". Hãy định trước **một** metric để quyết định, thêm vài **guardrail** không được phép xấu đi (thời gian tải, hoàn tiền, huỷ đơn), và coi mọi thứ còn lại là ý tưởng cho lần thử sau. Nếu nhiều metric cùng có quyền quyết định thì phải hiệu chỉnh: Bonferroni chia 5% cho số metric.',
        '**Đếm sai đơn vị.** Khách được chia ngẫu nhiên, nhưng báo cáo lại đếm phiên hoặc lượt xem trang. Mười lượt xem của một người không phải mười sự kiện độc lập, nên khoảng tin cậy ra quá hẹp. Hãy phân tích theo đúng đơn vị bạn đã chia.',
        '**Hiệu ứng mới lạ (novelty).** Khách quen bấm vào nút mới vì nó mới, rồi hai tuần sau thì thôi. Hoặc ban đầu họ khó chịu rồi quen dần. Hãy vẽ hiệu số theo từng tuần, hoặc theo số ngày kể từ lần ghé đầu tiên. Nếu nó teo lại qua từng tuần thì khi tung ra sẽ không được như con số trung bình hứa hẹn. Khách mới không biết trang cũ, nên so họ với khách quen cũng giúp ích.',
      ],
    },
    { type: 'heading', text: 'Kiểm tra tỷ lệ chia trước tiên' },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Sample ratio mismatch: đừng đọc kết quả',
      text: 'Bạn định chia 50/50 và nhận được 198.840 và 189.692. Trông gần như một nửa, nhưng may rủi hầu như không bao giờ tạo ra khoảng cách như vậy. Có thứ gì đó đã lấy bớt người khỏi một nhóm: một lần chuyển hướng làm rơi các điện thoại chậm, một bộ lọc bot phản ứng với trang mới, một sự kiện gửi đi quá muộn. Những người bị thiếu không phải ngẫu nhiên, nên không thể so sánh các tỷ lệ. Hãy kiểm tra số lượng bằng kiểm định chi bình phương **trước khi** nhìn vào bất kỳ metric nào. Microsoft cho biết họ dùng ngưỡng p < 0,0005 cho bước này, và khoảng 6% thử nghiệm của họ không qua được. Xoá bớt dòng cho hai nhóm bằng nhau chỉ sửa được số đếm chứ không sửa được phép so sánh.',
    },
    { type: 'heading', text: 'Có ý nghĩa thống kê, nhưng có đáng không?' },
    {
      type: 'table',
      head: ['Khoảng 95% của hiệu số (đáng có: +0,4)', 'Bạn nói được gì', 'Nên làm gì'],
      rows: [
        ['+0,42 tới +0,98', 'Tốt hơn, và đủ dùng kể cả khi dè dặt', 'Tung ra'],
        ['+0,05 tới +0,71', 'Tốt hơn, có thể chưa đủ', 'Quyết định dựa trên chi phí, hoặc thử lâu hơn'],
        ['+0,01 tới +0,07', 'Có thật và quá nhỏ', 'Giữ A, trừ khi B còn đơn giản hơn'],
        ['-0,71 tới +1,31', 'Chúng ta chưa biết', 'Thử nghiệm quá nhỏ. Đừng gọi đó là "không có tác dụng"'],
        ['-0,10 tới +0,08', 'Không có khác biệt đáng kể', 'Tuỳ chọn: lấy cái rẻ hơn'],
      ],
    },
    { type: 'heading', text: 'Trình bày kết quả' },
    {
      type: 'code',
      title: 'Một bản tóm tắt mà cuộc họp không thể đọc sai',
      code: `Thử nghiệm thanh toán, 2 tới 29 tháng 3, chia khách 50/50 (kiểm tra tỷ lệ chia: đạt)

Đơn trên mỗi khách   A 4,00%   B 4,34%
Hiệu số              +0,34 điểm   khoảng 95% từ +0,13 tới +0,55
                     -0,2      0                             +0,6
                               |      ├─────────●──────────┤  
                                                   ^ đáng có: +0,4

Guardrail            thời gian tải +20 ms, hoàn tiền không đổi
Đã định từ trước     một metric, 28 ngày, không dừng sớm
Nói bằng lời         B bán được nhiều hơn. Có đủ để bù công bảo trì
                     hay không thì vẫn còn bỏ ngỏ.`,
    },
    {
      type: 'list',
      items: [
        '**Điểm phần trăm, không chỉ phần trăm.** Từ 4,0% lên 4,4% là "+0,4 điểm phần trăm" và cũng là "+10%". Hãy nói rõ bạn dùng loại nào, và cho biết mức nền.',
        '**Đưa cả khoảng vào tiêu đề**, không chỉ con số ở giữa. "Từ 0,13 tới 0,55 điểm phần trăm" khiến người ta khó mà hứa hẹn 0,34.',
        '**Những gì đã lên kế hoạch**: metric, độ dài, và đã nhìn vào bao nhiêu thứ khác.',
        '**Cả những lần thất bại.** Nếu chỉ trình bày các lần thắng, cứ khoảng bốn mươi ý tưởng vô dụng thì một cái sẽ thành tri thức của công ty.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Phần mô phỏng giả định những gì',
      text: 'Chúng dùng xấp xỉ chuẩn cho các tỷ lệ, tốt với hàng nghìn khách và tệ với một nhúm đơn hàng. Khách "ngẫu nhiên" sinh ra từ một seed cố định, nên lần nào bạn cũng thấy cùng một diễn biến. Mức sai lầm khi xem nhiều lần được tính ra, không phải mô phỏng. Ngưỡng tuần tự ở đây là loại đơn giản nhất, bằng nhau ở mọi lần xem (Pocock). Nó giả định số lần xem được định trước, trong khi nhiều nền tảng dùng những phương pháp cho phép xem bao nhiêu lần cũng được.',
    },
  ],
  check: [
    {
      question: 'Một thử nghiệm kết thúc với p = 0,03. Câu nào đúng?',
      options: ['Xác suất B tốt hơn là 97%', 'Hiệu ứng đủ lớn để có ích', 'Nếu A và B như nhau, một khác biệt ít nhất lớn như vậy sẽ xuất hiện trong khoảng 3% số thử nghiệm', 'Lặp lại thử nghiệm thì có 97% khả năng lại có ý nghĩa thống kê'],
      answer: 2,
      explanation: 'P-value xuất phát từ giả định không có khác biệt và mô tả dữ liệu. Nó không cho xác suất của chính giả định đó, không cho độ lớn của hiệu ứng, và không dự báo lần lặp lại.',
    },
    {
      question: 'Khoảng tin cậy của hiệu số trải từ -0,7 tới +1,3 điểm phần trăm, còn +0,4 là mức đáng có. Bạn báo cáo điều gì?',
      options: ['Chúng ta chưa biết; cả mức tăng có ích lẫn mức giảm thật sự đều có thể xảy ra', 'Trang mới không có tác dụng', 'Trang mới thắng 0,3 điểm phần trăm', 'Thử nghiệm không qua được bước kiểm tra tỷ lệ chia'],
      answer: 0,
      explanation: 'Không có ý nghĩa thống kê không đồng nghĩa với "không có tác dụng". Khoảng tin cậy chứa mọi thứ từ mức giảm đau đớn tới mức tăng lớn, nên thử nghiệm quá nhỏ so với câu hỏi.',
    },
    {
      question: 'Một thử nghiệm định chia 50/50 và có 101.900 khách ở A, 98.100 ở B. Trang mới thắng với p = 0,01. Việc đầu tiên là gì?',
      options: ['Tung ra, vì kết quả có ý nghĩa thống kê', 'Bỏ ngẫu nhiên 3.800 khách khỏi A', 'Chờ thêm hai tuần để p nhỏ hơn', 'Tìm xem vì sao B thiếu khách, và tạm bỏ qua kết quả cho tới lúc đó'],
      answer: 3,
      explanation: 'Với 200.000 khách, khoảng cách 3.800 là hơn tám độ lệch chuẩn. Một kiểu khách nào đó đang bị thiếu, nên không thể so sánh hai nhóm. Thêm dữ liệu hay cắt bớt đều để nguyên nguyên nhân tại chỗ.',
    },
    {
      question: 'Một nhóm sáng nào cũng xem thử nghiệm và muốn dừng ngay khi có người thắng. Điều gì khiến cách làm này trung thực?',
      options: ['Chỉ dừng khi p < 0,05 ở hai metric', 'Một kiểm định tuần tự với ngưỡng khắt khe hơn cho mỗi lần xem', 'Chỉ nhìn hiệu số, không nhìn p-value', 'Tăng số khách mỗi ngày'],
      answer: 1,
      explanation: 'Mỗi lần xem là thêm một cơ hội cho người thắng giả. Kiểm định tuần tự chia mức 5% cho tất cả các lần xem. Nhiều khách hơn mỗi ngày không làm thay đổi mức sai lầm khi xem lặp lại.',
    },
  ],
};
