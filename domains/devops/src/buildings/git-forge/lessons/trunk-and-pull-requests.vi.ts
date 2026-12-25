import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Một nhánh mà ai cũng tin được' },
    {
      type: 'p',
      text: 'Bài đầu nói về việc Git làm gì. Bài này nói về việc một đội dùng Git ra sao. Mục tiêu là một `main` có thể phát hành bất cứ lúc nào. Mọi thứ ở đây (pull request nhỏ, check bắt buộc, merge queue, revert trước rồi mới sửa) đều để bảo vệ đúng tính chất đó, vì ngày main hỏng thì không ai phát hành được gì, kể cả bản sửa cho chính thứ vừa hỏng. Trong **trunk-based development**, ai cũng tích hợp vào main ít nhất mỗi ngày một lần, trực tiếp hoặc qua một nhánh chỉ sống vài giờ. Cách ngược lại là nhánh sống lâu: một nhánh `develop`, hay một nhánh tính năng phình ra suốt ba tuần. Cách này có vẻ an toàn hơn vì main yên tĩnh, nhưng thật ra chỉ dồn rủi ro về cuối. Hai nhánh xa nhau dần kể từ lúc tách ra, và những xung đột đáng lẽ bạn gặp từng cái một sẽ ập tới cùng lúc, khi không còn ai nhớ lý do của từng thay đổi.',
    },
    { type: 'heading', text: 'Pull request, check bắt buộc và lỗ hổng của nó' },
    {
      type: 'p',
      text: 'Pull request là một câu hỏi: thay đổi này có được trở thành một phần của main không? Câu trả lời chỉ có giá trị khi một người có thể nắm trọn thay đổi đó trong đầu. Diff 100 dòng nhận được góp ý về logic. Diff 1.500 dòng nhận được một câu "ổn rồi đấy". Vì vậy kích thước là thứ hiệu quả nhất mà bạn điều chỉnh được. Thay đổi nào lớn thì chia ra: phần refactor dọn đường trước, phần hành vi sau, phần nào cũng merge được và hoàn tác được một mình.',
    },
    {
      type: 'list',
      items: [
        '**Tác giả** viết trong phần mô tả: thay đổi cái gì, vì sao, đã test thế nào, và người review nên nhìn vào đâu. Một ảnh chụp màn hình hay một test từng đỏ nay đã xanh có ích hơn mọi tính từ.',
        '**Người review** tìm những gì máy không thấy: có đúng vấn đề cần giải không, khi lỗi thì chuyện gì xảy ra, migration có an toàn khi bản cũ vẫn đang chạy không, một năm nữa có ai hiểu nổi không.',
        '**Máy** lo mọi thứ nó lo được: định dạng, kiểu, test, secret bị lộ. Người nào ngồi góp ý về thụt lề là đang làm thay việc của linter.',
        '**`CODEOWNERS`** tự động mời đúng người, ví dụ đội bảo mật cho `/auth/`. Giữ file này ngắn, nếu không chính nó sẽ thành một hàng chờ.',
        '**Trả lời nhanh.** Pull request để lâu sẽ lỗi thời, sinh xung đột, và khiến tác giả chồng thay đổi tiếp theo lên trên.',
      ],
    },
    {
      type: 'p',
      text: 'Bảo vệ nhánh (branch protection) khiến máy chủ thi hành các quy tắc: không push thẳng, không force push, cần ít nhất một lượt duyệt, và một danh sách **check bắt buộc** phải xanh. Trên GitHub, workflow `pull_request` không test nhánh của bạn như nó đang có. Nó test một bản merge tạm của nhánh vào main. Như vậy là tốt, nhưng đó là main **tại thời điểm ấy**. Khi main đi tiếp, check không tự chạy lại, và dấu xanh vẫn nằm nguyên đó.',
    },
    {
      type: 'sequence',
      title: 'Hai pull request xanh làm main đỏ như thế nào',
      actors: ['Lan, PR 41', 'main', 'Minh, PR 42'],
      messages: [
        { from: 0, to: 1, label: 'check: main + 41', note: 'xanh: vatLine được đổi thành taxFor ở mọi nơi' },
        { from: 2, to: 1, label: 'check: main + 42', note: 'xanh: một file mới gọi vatLine' },
        { from: 0, to: 1, label: 'merge 41' },
        { from: 2, to: 1, label: 'merge 42', note: 'không xung đột về chữ, dấu xanh cũ vẫn được tính' },
        { from: 1, to: 2, label: 'main đỏ', note: 'vatLine không còn tồn tại' },
      ],
    },
    {
      type: 'p',
      text: 'Đây là **xung đột ngữ nghĩa** (semantic conflict). Git báo xung đột khi hai bên sửa cùng những dòng. Nó không thể biết rằng một bên vừa đổi tên hàm mà bên kia vừa bắt đầu gọi, rằng một bên siết kiểm tra dữ liệu khiến dữ liệu test của bên kia không còn hợp lệ, hay rằng cả hai cùng thêm một migration mang số 0042. Chỉ có build và test tổ hợp của cả hai mới cho biết. Có hai cách bảo đảm việc đó diễn ra trước khi main dịch chuyển:',
    },
    {
      type: 'table',
      head: ['Quy tắc', 'Cái được test', 'Cái giá'],
      rows: [
        ['Check từng qua một lần', 'Thay đổi của bạn trên một main cũ', 'Không tốn gì, cho tới khi main đỏ'],
        ['Nhánh phải cập nhật với main', 'Thay đổi của bạn trên main hiện tại', 'Mỗi lượt merge đẩy mọi pull request còn lại về bước "cập nhật rồi chờ". Vài lượt merge mỗi ngày thì ổn, nhiều hơn thì thành cuộc đua'],
        ['Merge queue', 'main, cộng mọi thứ xếp trước bạn, cộng thay đổi của bạn', 'Thời gian runner cho lượt chạy thứ hai, và các group phải dựng lại khi có thứ phía trước hỏng'],
      ],
    },
    {
      type: 'code',
      title: 'GitHub Actions: hàng đợi có sự kiện riêng',
      code: [
        'on:',
        '  pull_request:',
        '  merge_group:        # thiếu dòng này thì check bắt buộc không bao giờ báo kết quả, hàng đợi không merge được',
        '',
        'jobs:',
        '  quick:              # kiểm tra kiểu và unit test: mỗi lần push lên pull request',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '      - run: npm ci && npm run typecheck && npm test',
        '',
        '  integration:        # chậm: chỉ chạy cho thứ sắp lên main',
        "    if: github.event_name == 'merge_group'",
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '      - run: npm ci && npm run test:integration',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Hàng đợi test nhiều group cùng lúc và đặt cược rằng những cái phía trước sẽ qua. Nếu số 2 hỏng, nó bị đưa ra ngoài, còn 3, 4 và 5 phải dựng lại vì chúng đã được test chung với nó. Vậy nên tăng số group chạy song song thì chờ ngắn hơn, nhưng mỗi lần có lỗi lại phí nhiều lượt chạy hơn. Test chập chờn (flaky) gây hại gấp đôi ở đây: nó loại oan một thay đổi và bắt mọi người phía sau làm lại. GitLab gọi cùng cơ chế này là merge train.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Khi main đỏ, revert trước đã',
      text: 'Ai thấy thì mở ngay một lượt revert, còn tác giả bình tĩnh sửa thay đổi trên một nhánh. Kiểu "sửa luôn năm phút là xong" thường kéo dài bốn mươi phút, trong khi ai pull main cũng thừa hưởng lỗi. Cả đội nên thống nhất điều này từ trước, để revert không bao giờ bị xem là xúc phạm.',
    },
    { type: 'heading', text: 'Merge, squash hay rebase: chọn vì người đọc lịch sử' },
    {
      type: 'table',
      head: ['Nút', 'main nhận được', 'Bisect và revert về sau'],
      rows: [
        ['Merge commit', 'Mọi commit của nhánh và một commit có hai cha', '`git bisect start --first-parent` bước qua từng pull request trọn vẹn; revert bằng `git revert -m 1`'],
        ['Squash', 'Một commit mới chứa toàn bộ thay đổi', 'Mỗi pull request một commit: dễ test, dễ revert. Các bước nhỏ trong nhánh không còn trên main'],
        ['Rebase', 'Bản sao của từng commit, thẳng hàng, với id mới', 'Rất chính xác nếu commit nào cũng build được. Commit làm dở khiến bisect dừng ở đoạn mã chưa từng biên dịch nổi'],
      ],
    },
    { type: 'heading', text: 'Tìm commit đã làm hỏng' },
    {
      type: 'p',
      text: '`git bisect` là tìm kiếm nhị phân trên lịch sử. Bạn chỉ ra một commit hỏng và một commit tốt, Git checkout commit ở giữa, bạn cho biết nó tốt hay hỏng, và mỗi câu trả lời loại đi một nửa: mười bước là đủ cho khoảng một nghìn commit. Có một script trả exit code 0 khi tốt và 1 khi hỏng thì nó tự chạy. Exit code **125** nghĩa là "không test được, bỏ qua", đúng thứ bạn cần khi một commit không build được. Hãy để script bên ngoài cây mã nguồn, ví dụ trong `/tmp`: bisect checkout các commit cũ, và một script được Git theo dõi sẽ đổi theo chúng.',
    },
    {
      type: 'code',
      title: 'Từ "ở v2.6.0 vẫn chạy" tới đúng một commit',
      code: [
        '$ cat /tmp/check.sh',
        '#!/bin/sh',
        'npm ci --silent && npm run build --silent || exit 125   # không đánh giá được commit này',
        'node dist/quote.js 100 | grep -q "119.00"                # 0 = tốt, 1 = hỏng',
        '',
        '$ git bisect start --first-parent HEAD v2.6.0',
        'Bisecting: 5 revisions left to test after this (roughly 3 steps)',
        '$ git bisect run /tmp/check.sh',
        '...',
        'c41d9e2 is the first bad commit',
        '    refactor: round VAT per line instead of per order (#418)',
        '$ git bisect reset',
      ].join('\n'),
    },
    { type: 'heading', text: 'Nhánh release, và revert một lượt merge' },
    {
      type: 'p',
      text: 'Nếu mỗi ngày bạn deploy từ main nhiều lần thì không cần nhánh release nào: gắn tag cho commit, và bản sửa tiếp theo chính là commit tiếp theo. Bạn cần nhánh release khi một phiên bản cũ còn phải sống, vì khách hàng tự cài đặt hoặc phải chờ kho ứng dụng duyệt. Khi đó hãy tách `release/2.6` từ main đúng lúc phát hành và giữ nó gần như đứng yên. Sửa lỗi **trên main trước**, rồi chép sang bằng `git cherry-pick -x <commit>`; `-x` thêm dòng "(cherry picked from commit …)" vào message. Làm ngược lại trông nhanh hơn, và đó chính là cách một lỗi đã sửa ở 2.6.3 quay lại ở 2.7.0: có người quên mang bản sửa về main.',
    },
    {
      type: 'p',
      text: 'Merge commit có hai cha, nên `git revert <merge>` dừng lại với thông báo "is a merge but no -m option was given". `-m 1` có nghĩa: quay về cha số 1, tức main như trước đó. Lượt revert hoàn tác **nội dung**. Nó không hoàn tác lượt merge: các commit của nhánh vẫn là tổ tiên của main. Nếu sau đó bạn sửa nhánh rồi merge lại, Git chỉ lấy những commit main chưa có, tức là đúng mỗi bản sửa. Thay đổi ban đầu không quay lại. Nếu bản sửa không đụng tới những dòng đã bị revert thì thậm chí không có xung đột nào để cảnh báo bạn.',
    },
    {
      type: 'code',
      title: 'Đưa một nhánh đã bị revert trở lại',
      code: [
        '# bản sửa là các commit mới nằm trên nhánh: revert chính lượt revert',
        '$ git revert <sha của commit revert>',
        '[main 7be20c4] Reapply "Merge branch \'feature/vat\'"',
        '',
        '# hoặc cho nhánh một loạt commit hoàn toàn mới, rồi merge như một nhánh mới',
        '$ git rebase --no-ff <commit nơi nhánh được tách ra>',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Những gì toà nhà này đơn giản hoá',
      text: 'Git mô phỏng so sánh file theo từng dòng, "trình biên dịch" chỉ biết các import trỏ tới cái tên không còn tồn tại, và hàng đợi trong bài lab chạy theo từng vòng với thời gian test cố định. Các con số trong lab (mỗi ngày bao nhiêu dòng, sửa mất bao lâu) là của bài tập, không phải thống kê của ngành.',
    },
  ],
  check: [
    {
      question: 'Hai pull request đều xanh, merge không xung đột, vậy mà main không biên dịch được. Cách giải thích nào hợp lý nhất?',
      options: ['Runner dùng cache cũ', 'Git merge các file sai thứ tự', 'Mỗi cái được test với một main chưa có cái kia, và ghép lại thì chúng không chạy được', 'Một trong hai tác giả đã force push'],
      answer: 2,
      explanation: 'Đây là xung đột ngữ nghĩa. Git chỉ so sánh từng dòng, còn kết quả check nói về main tại lúc nó chạy. Quy tắc cập nhật nhánh hoặc merge queue sẽ test tổ hợp trước khi main dịch chuyển.',
    },
    {
      question: 'Bạn bật merge queue trên GitHub. Các pull request vào hàng đợi rồi nằm yên đó, vì check bắt buộc không bao giờ báo kết quả. Thiếu gì?',
      options: ['Sự kiện `merge_group` trong workflow tạo ra check đó', 'Lượt duyệt thứ hai', 'Số group chạy song song cao hơn', 'Tuỳ chọn squash'],
      answer: 0,
      explanation: 'Hàng đợi test các nhánh tạm và thông báo chúng bằng `merge_group`. Workflow chỉ nghe `pull_request` sẽ không khởi động cho các nhánh ấy, nên check cứ ở trạng thái chờ.',
    },
    {
      question: 'Trong lúc `git bisect run`, một commit ở giữa không build được vì lý do không liên quan. Script nên làm gì?',
      options: ['Thoát với 1, vì build thất bại', 'Thoát với 0, vì không thấy lỗi đang tìm', 'Thoát với 255 để dừng lại', 'Thoát với 125 để bỏ qua commit này'],
      answer: 3,
      explanation: '125 được dành riêng cho "không test được". Trả lời tốt hay hỏng cho một commit bạn không đánh giá được sẽ đưa việc tìm kiếm sang nhầm nửa.',
    },
    {
      question: 'Một nhánh đã merge bị revert bằng `git revert -m 1`. Một tuần sau, cũng nhánh đó, có thêm một commit, được merge lại. Cái gì lên tới main?',
      options: ['Toàn bộ tính năng kèm bản sửa', 'Chỉ commit mới', 'Không gì cả: Git trả lời "Already up to date"', 'Xung đột ở mọi file của tính năng'],
      answer: 1,
      explanation: 'Các commit cũ đã là tổ tiên của main, nên chỉ commit mới được merge. Hãy revert chính lượt revert để lấy lại nội dung ban đầu, hoặc dựng lại nhánh với commit id mới.',
    },
  ],
};
