import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Ảnh chụp, không phải bản diff' },
    {
      type: 'p',
      text: 'Git lưu dự án của bạn thành một chuỗi **ảnh chụp** (snapshot). Mỗi phiên bản file, mỗi danh sách thư mục và mỗi commit là một đối tượng trong `.git/objects`, được đặt tên theo hash của chính nội dung nó. Đổi một byte là ra một cái tên khác, nên có thể tin rằng một commit id chỉ mang đúng một trạng thái của mã nguồn.',
    },
    {
      type: 'stack',
      title: 'Một commit trỏ tới những gì',
      layers: [
        { label: 'commit 9f2c1e7', detail: 'tree, commit cha, author, committer, message', tone: 'primary' },
        { label: 'tree', detail: 'thư mục gốc: tên → blob và tree con', tone: 'accent' },
        { label: 'tree src/', detail: 'cart/, invoice.ts, server.ts …', tone: 'muted' },
        { label: 'blob', detail: 'các byte của một phiên bản file, không kèm tên', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Blob', definition: 'Nội dung của một file. Hai file có nội dung giống hệt nhau dùng chung một blob.' },
        { term: 'Tree', definition: 'Một thư mục: danh sách các tên, mỗi tên trỏ tới một blob hoặc một tree khác.' },
        { term: 'Commit', definition: 'Một ảnh chụp (một tree gốc) cùng metadata và id của commit **cha**. Merge commit có hai cha.' },
        { term: 'Branch (nhánh)', definition: 'Một cái tên di động trỏ vào một commit, lưu trong một file rất nhỏ như `.git/refs/heads/main`. Mỗi lần commit, nhánh tiến lên.' },
        { term: 'HEAD', definition: 'Cho biết bạn đang ở nhánh nào. `git switch main` đổi HEAD; `git commit` đẩy nhánh mà HEAD đang trỏ tới tiến lên.' },
      ],
    },
    {
      type: 'code',
      title: 'Xem bên trong một commit',
      code: [
        '$ git cat-file -p HEAD',
        'tree 3b18e512dba79e4c8300dd08aeb37f8e728b8dad',
        'parent 4c81d02f6e1b8a7c95d3e0f4a2b6c8d1e3f5a7b9',
        'author Lan <lan@example.com> 1766448000 +0700',
        'committer Lan <lan@example.com> 1766448000 +0700',
        '',
        'fix: round order totals to whole cents',
      ].join('\n'),
    },
    { type: 'heading', text: 'Nhánh chỉ là con trỏ' },
    {
      type: 'p',
      text: 'Vì mỗi commit ghi tên commit cha của nó, lịch sử là một chuỗi có thể lần ngược, còn nhánh chỉ là một cái nhãn dán lên commit mới nhất của một chuỗi. Tạo nhánh không sao chép gì cả: `git switch -c feature/vat` chỉ ghi một file 41 byte. `origin/main` là một **remote-tracking ref**: bản ghi trên máy bạn về vị trí của `main` trên máy chủ ở lần cuối hai bên liên lạc. Chỉ `git fetch` (hoặc `pull`) mới cập nhật nó.',
    },
    { type: 'heading', text: 'Gộp công việc lại với nhau' },
    {
      type: 'p',
      text: 'Khi hai nhánh công việc cần gặp nhau, trước hết Git tìm **merge base** của chúng, tức commit mới nhất mà cả hai cùng có. Bước tiếp theo tuỳ vào việc từ đó tới giờ có bên nào đã đi tiếp hay chưa.',
    },
    {
      type: 'table',
      head: ['Cách tích hợp', 'Git làm gì', 'Lịch sử thu được'],
      rows: [
        ['Fast-forward', 'Nhánh đích chưa đi tiếp kể từ merge base, nên nhãn của nó chỉ việc dời tới đầu nhánh bên kia.', 'Tuyến tính; không có commit mới.'],
        ['Merge ba chiều', 'So sánh cả hai đầu nhánh với merge base, lấy thay đổi của từng bên, và ghi một **merge commit** có hai cha. Hai cách sửa khác nhau trên cùng những dòng sẽ dừng lại thành xung đột.', 'Giữ nguyên cả hai nhánh công việc như chúng đã diễn ra, nối lại bằng một merge commit.'],
        ['Rebase', 'Áp lại từng commit của bạn lên trên nhánh kia. Mỗi commit được áp lại có cha mới, nên nhận **id mới**.', 'Tuyến tính, như thể bạn đã bắt đầu từ commit mới hơn.'],
        ['Squash merge', 'Áp toàn bộ thay đổi của một nhánh thành một commit mới duy nhất trên nhánh đích.', 'Tuyến tính; các commit riêng lẻ của nhánh không xuất hiện trên nhánh đích.'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Viết lại lịch sử mà người khác đang có',
      text: 'Rebase, `commit --amend` và `reset` tạo ra commit mới hoặc kéo nhánh lùi lại. Với công việc chỉ mình bạn có thì không sao. Nhưng một khi commit đã nằm trên nhánh dùng chung, viết lại chúng nghĩa là bản sao của mọi người khác không còn khớp với máy chủ, và một lượt push ép buộc có thể lặng lẽ cắt commit của họ ra khỏi `main`.',
    },
    { type: 'heading', text: 'Push lên một remote dùng chung' },
    {
      type: 'p',
      text: '`git push` yêu cầu máy chủ dời nhánh của nó tới commit của bạn. Mặc định máy chủ chỉ đồng ý với một lượt **fast-forward**: commit nó đang có phải là tổ tiên của commit bạn gửi lên, nhờ vậy không có gì trên máy chủ bị mất. Nếu có người push trước, lượt push của bạn bị từ chối và bạn phải fetch rồi tích hợp công việc của họ: `git pull --rebase` áp lại các commit của bạn lên trên commit của họ.',
    },
    {
      type: 'code',
      title: 'Có người đã push trước bạn',
      code: [
        '$ git push',
        'To git.example.com:shop/checkout-api.git',
        ' ! [rejected]        main -> main (fetch first)',
        "error: failed to push some refs to 'git.example.com:shop/checkout-api.git'",
        'hint: Updates were rejected because the remote contains work that you do not',
        'hint: have locally. This is usually caused by another repository pushing to',
        "hint: the same ref. If you want to integrate the remote changes, use",
        "hint: 'git pull' before pushing again.",
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Nếu thật sự phải ép push',
      text: '`git push --force` ghi đè bất cứ thứ gì máy chủ đang có. `--force-with-lease` chỉ ghi đè khi nhánh trên máy chủ vẫn ở đúng chỗ `origin/main` của bạn ghi, nên nó từ chối nếu có ai đó push sau lần fetch gần nhất của bạn. Nó không giúp được gì nếu bạn đã fetch rồi lại phớt lờ những gì vừa tải về. Với các nhánh dùng chung, hãy bật branch protection để máy chủ từ chối hẳn mọi lượt force push.',
    },
    { type: 'heading', text: 'Không gì mất ngay lập tức' },
    {
      type: 'p',
      text: 'Mỗi lần HEAD hay một nhánh dịch chuyển, Git ghi một dòng vào **reflog**: `git reflog` liệt kê những nơi HEAD từng ở, mới nhất trước, dưới dạng `HEAD@{0}`, `HEAD@{1}` và cứ thế. Một commit không còn nhánh nào trỏ tới thì **unreachable** (không còn với tới được), nhưng nó vẫn nằm trong cơ sở dữ liệu đối tượng cho tới khi garbage collection dọn đi; mặc định, mục reflog của commit unreachable được giữ 30 ngày, các mục khác 90 ngày. Muốn lấy lại một commit bị mất, hãy tìm id của nó trong reflog rồi cherry-pick, hoặc tạo một nhánh trỏ vào nó.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Phát triển theo trunk-based',
      text: 'Nhiều nhóm chỉ giữ một nhánh sống lâu là `main`, và tích hợp vào đó ít nhất mỗi ngày một lần qua những commit nhỏ hoặc những nhánh ngắn ngày, đặt sau feature flag khi thay đổi chưa sẵn sàng. Tích hợp nhỏ và thường xuyên giữ cho việc merge luôn đơn giản, và để mọi commit đều đi qua pipeline bạn đã gặp ở Xưởng đúc Pipeline.',
    },
  ],
  check: [
    {
      question: 'Tạo nhánh mới bằng `git switch -c feature/vat` sẽ sao chép những gì?',
      options: ['Mọi file trong thư mục làm việc', 'Mọi commit trên nhánh hiện tại', 'Không gì cả: nó chỉ ghi một cái tên mới trỏ vào commit hiện tại', 'Chỉ những file khác với main'],
      answer: 2,
      explanation: 'Nhánh là một ref, một file nhỏ chứa đúng một commit id. Tạo nhánh diễn ra tức thì và không sao chép nội dung nào.',
    },
    {
      question: 'Bạn chạy `git rebase origin/main` khi có hai commit trên máy. Id của chúng thay đổi thế nào?',
      options: ['Giữ nguyên', 'Thay đổi, vì mỗi commit được áp lại có một commit cha khác', 'Chỉ commit thứ hai thay đổi', 'Chúng trở thành merge commit'],
      answer: 1,
      explanation: 'Commit id là hash của nội dung commit, và id của commit cha là một phần của nội dung đó. Cha mới thì id mới. Đó là lý do rebase những commit người khác đã có sẽ gây rắc rối.',
    },
    {
      question: 'Lượt push của bạn bị từ chối với `(fetch first)`. Bước an toàn tiếp theo là gì?',
      options: ['git push --force', 'git fetch, rồi tích hợp origin/main (ví dụ git rebase origin/main), rồi mới push', 'Xoá nhánh trên máy chủ rồi push lại', 'git reset --hard origin/main, rồi push'],
      answer: 1,
      explanation: 'Máy chủ có một commit mà bạn chưa có. Hãy fetch nó về, đặt công việc của bạn lên trên, khi đó lượt push trở thành fast-forward. Ép push sẽ xoá commit kia; reset thì xoá commit của bạn.',
    },
    {
      question: 'Sau một lần reset sai, không còn nhánh nào chứa commit của bạn. Bạn vẫn tìm được id của nó ở đâu?',
      options: ['Không ở đâu cả: nó đã bị xoá', 'Trong `git reflog`', 'Trong `git status`', 'Chỉ có trên máy chủ'],
      answer: 1,
      explanation: 'Reflog ghi lại mọi vị trí HEAD từng ở. Bản thân đối tượng commit vẫn nằm trong cơ sở dữ liệu cho tới khi garbage collection chạy, nên `git cherry-pick <id>` hoặc `git branch rescue <id>` sẽ mang nó trở lại.',
    },
  ],
};
