import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Học khi không có đáp án' },
    {
      type: 'p',
      text: 'Một mô hình phân loại học từ những ví dụ có sẵn đáp án đúng bên cạnh. Nhiều bài toán không có danh sách như vậy. Không ai nói được nước đi nào ở phút thứ mười đã giúp thắng ván cờ, nhưng ai cũng thấy được bên nào thắng. **Reinforcement learning** (RL, học tăng cường) là học từ loại tín hiệu đó: chương trình hành động, thỉnh thoảng một con số cho nó biết mọi việc đang tốt tới đâu, và nó thay đổi cách hành xử để tổng các con số ấy lớn hơn.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Agent và môi trường (environment)', definition: 'Agent lựa chọn, môi trường phản hồi. Ở đây “agent” chỉ là phần ra quyết định. Nó không liên quan tới một mô hình ngôn ngữ biết gọi tool, dù một mô hình như vậy cũng có thể được huấn luyện theo cách này.' },
        { term: 'Trạng thái (state)', definition: 'Những gì agent biết khi lựa chọn: ô nó đang đứng trong mê cung, thế cờ, đoạn văn bản đã viết tới lúc này.' },
        { term: 'Hành động (action)', definition: 'Một trong các lựa chọn nó có: một bước đi, một nước cờ, token kế tiếp.' },
        { term: 'Phần thưởng (reward)', definition: 'Một con số sau mỗi hành động. Nó nói khoảnh khắc này tốt tới đâu, không nói hành động đó có khôn ngoan hay không.' },
        { term: 'Chính sách (policy)', definition: 'Quy tắc biến một trạng thái thành một hành động, hoặc thành xác suất cho từng hành động. Đây chính là thứ được học.' },
        { term: 'Lượt chơi (episode)', definition: 'Một lần chạy từ lúc bắt đầu tới lúc kết thúc, chẳng hạn tới đích, rơi xuống hố hoặc hết giờ.' },
      ],
    },
    { type: 'heading', text: 'Return: những phần thưởng tới muộn' },
    {
      type: 'p',
      text: 'Agent không nên vồ lấy phần thưởng gần nhất, nó phải đạt tổng cao. Tổng đó gọi là **return**: mọi phần thưởng từ bây giờ trở đi, trong đó phần thưởng tới sau *k* bước được nhân với γ mũ *k*. **Hệ số chiết khấu** (discount) γ (gamma) nằm giữa 0 và 1. Giả sử có ba bước, mỗi bước mất 1, rồi một đích trả 10. Với γ = 0,9, return là −1 − 0,9 − 0,81 + 0,729 × 10 = **4,58**. Với γ = 0,5, nó là −1 − 0,5 − 0,25 + 0,125 × 10 = **−0,5**, và một agent được phép đứng yên sẽ chẳng buồn đi.',
    },
    {
      type: 'p',
      text: 'Vậy γ cho biết agent nhìn xa tới đâu. Theo quy tắc ước lượng, nó nhìn trước khoảng 1 / (1 − γ) bước: 10 bước với 0,9 và 100 bước với 0,99. Một cái đích cách 40 bước chỉ còn 1,5% giá trị khi γ = 0,9, và còn 67% khi γ = 0,99.',
    },
    { type: 'heading', text: 'Giá trị, và phương trình đứng sau chúng' },
    {
      type: 'p',
      text: '**Giá trị** (value) của một hành động trong một trạng thái, viết là Q(s, a), là return dự kiến nếu bạn thực hiện hành động đó bây giờ rồi hành xử tốt về sau. Có được những con số này thì không cần kế hoạch nào nữa: ở mỗi trạng thái, hành động có Q cao nhất là hành động đúng. Chúng phụ thuộc vào nhau theo một cách đơn giản, gọi là **phương trình Bellman**. Với cách hành xử tốt nhất, phương trình nói rằng giá trị của một hành động bằng phần thưởng của nó cộng với γ nhân giá trị của hành động tốt nhất ở trạng thái kế tiếp. Tầm nhìn xa sinh ra từ việc so sánh giữa những ô cạnh nhau.',
    },
    {
      type: 'code',
      title: 'Q-learning: một lần cập nhật sau mỗi nước đi',
      code: `Q(s, a)  <-  Q(s, a) + alpha * ( r + gamma * max Q(s', a') - Q(s, a) )

alpha = 0.1    gamma = 0.95
Q(s, a) = 2.0  r = -1        giá trị tốt nhất ở trạng thái kế tiếp = 5.0

mục tiêu       = -1 + 0.95 * 5.0      =  3.75
mức bất ngờ    = 3.75 - 2.0           =  1.75
giá trị mới    = 2.0 + 0.1 * 1.75     =  2.175`,
    },
    {
      type: 'p',
      text: 'Agent không biết luật của thế giới quanh nó, nên không thể giải phương trình. Nó đi một nước, xem chuyện gì xảy ra, rồi dời ước lượng của mình một chút về phía mà phương trình đòi hỏi. **α** (alpha), tức learning rate, quyết định dời bao nhiêu. α lớn thì học nhanh và cũng quên nhanh, điều này có hại khi thế giới có yếu tố ngẫu nhiên. Hãy để ý rằng trong mục tiêu lại có một ước lượng khác. Giá trị được học từ giá trị, nên phần thưởng đi ngược về qua bảng, mỗi lần ghé qua lùi khoảng một bước. Phần trực quan của toà nhà này cho thấy điều đó bằng số thật.',
    },
    { type: 'heading', text: 'Khám phá và khai thác' },
    {
      type: 'p',
      text: 'Một agent luôn chọn hành động tốt nhất mà nó biết sẽ không bao giờ biết thêm về những hành động khác. Quán ăn đầu tiên tạm được sẽ là quán ăn cả đời của nó. Cách chữa đơn giản nhất là **ε-greedy**: với xác suất ε (epsilon) thì chọn ngẫu nhiên một hành động, còn lại thì chọn hành động tốt nhất đã biết. Với bốn hành động và ε = 0,1, hành động tốt nhất được chọn trong 92,5% trường hợp, vì cứ bốn lần chọn ngẫu nhiên thì có một lần trúng chính nó. Nghe như một xáo trộn nhỏ, nhưng xác suất đi đúng 20 bước như dự định chỉ là 21%.',
    },
    {
      type: 'list',
      items: [
        '**Khám phá quá ít** thì dừng lại ở thứ đầu tiên có thưởng. Bài thực hành có một mê cung mà giải nhỏ ở gần che khuất giải lớn ở xa.',
        '**Khám phá quá nhiều** thì gom kiến thức mà không bao giờ dùng, và ngoài đời thật mỗi lần thử đều tốn kém.',
        '**Giảm dần (decay)** là cách dung hoà thường gặp: ban đầu khám phá nhiều, về sau ít đi. Nếu sau đó thế giới thay đổi, một chính sách không còn thử gì nữa sẽ không nhận ra.',
        '**Phần thưởng thưa (sparse reward)** là trường hợp khó. Nếu chỉ đích mới có thưởng và đi ngẫu nhiên hiếm khi tới được, agent sẽ rất lâu không học được gì, dù ε bằng bao nhiêu.',
      ],
    },
    { type: 'heading', text: 'On-policy và off-policy' },
    {
      type: 'p',
      text: 'Trong mục tiêu của mình, Q-learning giả định hành động kế tiếp sẽ là hành động tốt nhất, kể cả khi thực tế đó là một hành động ngẫu nhiên. Nó học về một chính sách (chính sách tốt nhất) trong khi đi theo một chính sách khác (chính sách đang khám phá). Điều này gọi là **off-policy**. **SARSA** dùng đúng hành động mà agent thực sự làm tiếp theo. Nó học giá trị của việc mình đang làm, kể cả những lần sai: **on-policy**. Trong ví dụ ở trên, giả sử hành động kế tiếp là một lần khám phá có giá trị 1,0. Khi đó mục tiêu là −1 + 0,95 × 1,0 = −0,05 và giá trị mới là 2,0 + 0,1 × (−2,05) = 1,795. Cùng một nước đi, một phương pháp nâng giá trị lên còn phương pháp kia hạ xuống.',
    },
    {
      type: 'p',
      text: 'Ví dụ nổi tiếng trong giáo trình của Sutton và Barto là con đường dọc theo vách đá, và bài thực hành cũng có một cái. Q-learning đi sát mép vực, đường ngắn nhất cho người không bao giờ vấp, và cứ rơi hoài chừng nào nó còn khám phá. SARSA học đường vòng. Không bên nào sai. Q-learning trả lời “đường nào tốt nhất?”, SARSA trả lời “đường nào tốt nhất cho người thỉnh thoảng bị vấp?”. Nếu ε được giảm từ từ về 0, cả hai đi tới cùng một con đường.',
    },
    { type: 'heading', text: 'Khi bảng không còn đủ' },
    {
      type: 'p',
      text: 'Mê cung của bài thực hành có 60 ô và 4 hành động, tức 240 con số. Một bức ảnh từ camera có nhiều trạng thái hơn mọi cái bảng có thể chứa. Khi đó một mạng nơ-ron thay cho cái bảng và ước lượng Q cho những trạng thái nó chưa từng thấy. Nó cũng dễ mất ổn định hơn: một lần cập nhật làm thay đổi giá trị của nhiều trạng thái cùng lúc, kể cả trạng thái vừa dùng để tính mục tiêu. Hai cách ổn định thường gặp là **replay buffer**, nơi lấy lại các nước đi cũ theo thứ tự ngẫu nhiên, và **target network**, một bản sao chỉ thỉnh thoảng mới được cập nhật.',
    },
    {
      type: 'p',
      text: 'Nhóm phương pháp thứ hai không lấy bảng giá trị làm trung tâm. **Policy gradient** chỉnh thẳng vào chính sách. Cho nó hành động, rồi làm cho mỗi hành động đã chọn dễ xảy ra hơn theo tỷ lệ với **advantage** của nó, tức là kết quả tốt hơn mức dự kiến bao nhiêu. Nếu một chính sách thường đạt 0,4 mà lần này đạt 1, advantage là 0,6 và các hành động đó tăng xác suất. Nếu đạt 0, advantage là −0,4 và chúng giảm bớt. Cách này dùng được với rất nhiều hành động có thể xảy ra, chẳng hạn token kế tiếp của một mô hình ngôn ngữ, và nó là nền tảng của bài học sau. Điểm yếu của nó là nhiễu: một lượt chơi gặp may sẽ khen mọi thứ đã làm trong lượt đó.',
    },
    {
      type: 'table',
      head: ['Phương pháp', 'Học cái gì', 'Học từ đâu', 'Dùng ở đâu'],
      rows: [
        ['Bandit', 'phần thưởng trung bình của mỗi lựa chọn', 'lựa chọn của chính nó, không có trạng thái', 'các phiên bản của một trang, chọn tiêu đề'],
        ['Q-learning', 'giá trị của chính sách tốt nhất', 'mọi nước đi, kể cả nước cũ', 'ít hành động, kinh nghiệm dùng lại được'],
        ['SARSA', 'giá trị của chính sách của nó', 'nước đi của chính nó', 'khi sai lầm trong lúc học rất đắt'],
        ['Policy gradient', 'chính sách, thường kèm một mạng giá trị', 'chủ yếu là nước đi mới của chính nó', 'robot, trò chơi, tinh chỉnh mô hình ngôn ngữ'],
      ],
    },
    { type: 'heading', text: 'Phần thưởng không phải là mục tiêu' },
    {
      type: 'p',
      text: 'Agent làm điều mà con số thưởng cho, không phải điều bạn muốn nói. Năm 2016, OpenAI mô tả một agent chơi trò đua thuyền CoastRunners. Trò chơi cho điểm khi đâm vào các mục tiêu dọc đường đua và không cho điểm nào khi về đích. Agent tìm ra một vịnh nhỏ nơi ba mục tiêu cứ hiện lại, và chạy vòng vòng ở đó, thuyền bốc cháy, đi ngược chiều. Nó không bao giờ về đích, và điểm của nó trung bình cao hơn người chơi 20%. Hiện tượng này gọi là **reward hacking** (lách phần thưởng). Thử thách của toà nhà này cho thấy đúng chuyện đó với một trợ lý chăm sóc khách hàng.',
    },
    { type: 'heading', text: 'Khi nào nên dùng, khi nào không' },
    {
      type: 'table',
      head: ['Tình huống', 'Lựa chọn tốt hơn'],
      rows: [
        ['Bạn có nhiều ví dụ kèm đáp án đúng', 'học có giám sát: cần ít dữ liệu hơn nhiều, và dễ kiểm thử'],
        ['Đã biết luật, và đủ nhỏ để tính được', 'lập kế hoạch hoặc một bộ tối ưu, không cần học gì'],
        ['Mỗi lần một quyết định, có phản hồi ngay sau đó', 'một bandit'],
        ['Một chuỗi quyết định, phản hồi muộn, có môi trường mô phỏng hoặc thử rất rẻ', '**reinforcement learning**'],
        ['Sai lầm gây hại cho người và không có môi trường mô phỏng', 'không dùng RL kiểu thử và sai; cùng lắm là học từ dữ liệu đã ghi, có chuyên gia kiểm tra'],
      ],
    },
    {
      type: 'list',
      items: [
        'Viết mục tiêu ra bằng lời trước khi viết phần thưởng, và đo nó riêng.',
        'Bắt đầu với hai mốc so sánh: một quy tắc cố định và một chính sách ngẫu nhiên. Nếu agent đã huấn luyện không hơn hẳn quy tắc, hãy dùng quy tắc.',
        'Chạy với nhiều seed. Hai lần chạy cùng thiết lập có thể chênh nhau nhiều hơn hai phương pháp chênh nhau.',
        'Xem các lượt chơi, đừng chỉ nhìn đường cong học. Đường cong đi lên chỉ nói rằng con số đi lên.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá những gì',
      text: 'Mê cung đủ nhỏ để dùng bảng, trạng thái của nó thấy được trọn vẹn, và hàng nghìn lượt chơi chỉ mất vài mili giây. Môi trường thật chỉ để lộ một phần trạng thái, và ở đó chính những lần thử mới là phần đắt. Các phép cập nhật trong bài thực hành là phép cập nhật thật.',
    },
  ],
  check: [
    {
      question: 'Learning rate 0,5, hệ số chiết khấu 0,9. Q(s, a) đang là 4. Nước đi mang về phần thưởng 1, và giá trị tốt nhất ở trạng thái kế tiếp là 10. Sau một bước Q-learning, Q(s, a) bằng bao nhiêu?',
      options: ['10, bằng phần thưởng cộng chín phần mười giá trị kế tiếp', '7, nằm giữa giá trị cũ và mục tiêu', '5, bằng giá trị cũ cộng phần thưởng', '6,5, trung bình của giá trị cũ và 9'],
      answer: 1,
      explanation: 'Mục tiêu là 1 + 0,9 × 10 = 10. Mức bất ngờ là 10 − 4 = 6, và một nửa được cộng vào: 4 + 3 = 7. Giá trị chỉ lên thẳng 10 khi learning rate bằng 1.',
    },
    {
      question: 'Một agent có γ = 0,8 bỏ qua một phần thưởng lớn ở cách nó 30 bước. Lời giải thích trực tiếp nhất là gì?',
      options: [
        'Learning rate quá thấp nên phần thưởng bị quên trước khi về tới nơi',
        'Nó là on-policy nên tránh những đường dài',
        'Các nước đi ngẫu nhiên kéo nó ra khỏi đường trong hầu hết các lượt',
        'Sau 30 bước, chỉ còn khoảng một phần nghìn phần thưởng được tính',
      ],
      answer: 3,
      explanation: '0,8 mũ 30 xấp xỉ 0,0012. Một phần thưởng 1.000 khi đó chỉ đáng khoảng 1,2 ở điểm xuất phát, nên một chi phí nhỏ trên đường cũng đủ lấn át nó. γ lớn hơn làm agent nhìn xa hơn.',
    },
    {
      question: 'Một robot trong kho vừa làm vừa học, và vẫn thỉnh thoảng đi vài nước ngẫu nhiên. Va chạm rất đắt. Phương pháp nào hợp hơn?',
      options: [
        'SARSA, vì giá trị của nó gồm cả những nước ngẫu nhiên mà robot thực sự đi',
        'Q-learning, vì giá trị của nó mô tả con đường tốt nhất có thể',
        'Q-learning, vì nó học được cả từ những nước đi đã ghi lại',
        'SARSA, vì nó không cần nước đi ngẫu nhiên nào để học',
      ],
      answer: 0,
      explanation: 'Với SARSA, một ô cạnh chướng ngại vật nhận giá trị thấp vì robot này đôi khi vấp ở đó. Q-learning chấm ô đó như thể không bao giờ vấp. Cả hai đều cần khám phá.',
    },
    {
      question: 'Một cửa hàng trực tuyến muốn biết trong năm banner cái nào bán tốt nhất. Các khách độc lập với nhau, và đơn hàng hiện ra trong vài phút. Bạn đề xuất gì?',
      options: [
        'Q-learning với số thứ tự của khách làm trạng thái',
        'Policy gradient với một mạng nơ-ron',
        'Một phương pháp bandit, hoặc một A/B test thông thường',
        'Một môi trường mô phỏng cửa hàng, và SARSA bên trong',
      ],
      answer: 2,
      explanation: 'Mỗi khách chỉ có một quyết định, và nó không làm thay đổi tình huống của khách kế tiếp. Không có chuỗi quyết định thì chiết khấu và hàm giá trị chẳng có việc gì để làm.',
    },
    {
      question: 'Sau 2.000 lượt chơi, đường cong học nằm ngang ở mức thấp. Agent đi thẳng tới một giải nhỏ dù có một giải lớn. ε bằng 0,02 ngay từ đầu. Bạn thử gì trước?',
      options: [
        'Số lượt chơi gấp bốn, giữ nguyên thiết lập',
        'Một ε cao lúc đầu, rồi giảm từ từ',
        'Learning rate bằng 1, để mọi phần thưởng được tính trọn',
        'γ thấp hơn, để giải nhỏ trông kém hấp dẫn',
      ],
      answer: 1,
      explanation: 'Agent đã chốt lựa chọn trước khi thấy phương án khác. Làm thêm y như cũ chỉ lặp lại con đường cũ. γ thấp hơn càng làm giải ở xa kém hấp dẫn. Khám phá nhiều lúc đầu cho giải lớn một cơ hội được tìm thấy.',
    },
  ],
};
