import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Khi dữ liệu biến thành chỉ thị' },
    {
      type: 'p',
      text: 'Một ứng dụng web cả ngày chỉ nhận văn bản từ người lạ rồi chuyển tiếp: cho cơ sở dữ liệu, cho shell, cho hệ thống file, cho trình duyệt của ai đó. Mỗi nơi nhận có ngôn ngữ riêng, và rắc rối bắt đầu khi một mẩu văn bản bị đọc thành một phần của ngôn ngữ đó. Những nơi nhận gần web nhất được dạy ở Pháo đài Bảo mật, trong Thao trường OWASP: SQL injection, cross-site scripting và server-side request forgery. Bài này nói về hệ điều hành nằm bên dưới, vì chính ở đó một lỗ hổng trên một trang trở thành quyền kiểm soát cả máy chủ.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Thử trong lab, đừng thử trên website của người khác',
      text: 'Chỉ một ký tự thừa trong ô nhập cũng có thể đã là hành vi truy cập trái phép. Mọi thứ trong toà nhà này chạy trên một cửa hàng mô phỏng không thuộc về ai. Với hệ thống thật, bạn cần giấy phép bằng văn bản trước, như đã nói ở Tháp Trinh sát.',
    },
    { type: 'heading', text: 'Command injection' },
    {
      type: 'p',
      text: 'Nhiều tính năng dễ làm nhất bằng cách gọi một chương trình có sẵn: ping một máy, chuyển đổi ảnh, tạo PDF. Nếu chương trình được mở qua shell, shell sẽ đọc cả dòng trước rồi tách nó theo quy tắc của mình. `;`, `&&`, `|` và ký tự xuống dòng đều bắt đầu một lệnh mới, còn `$(…)` chạy một lệnh rồi chèn kết quả vào. Văn bản của khách, khi bị ghép vào một dòng như thế, có thể chứa bất kỳ thứ nào trong số đó.',
    },
    {
      type: 'code',
      title: 'Vẫn một tính năng, hai cách viết (Node.js)',
      code: [
        '// Có lỗ hổng: shell phân tích bất cứ thứ gì khách đã gõ',
        "exec(`ping -c 1 ${host}`, reply);",
        '',
        '// An toàn: một chương trình, một danh sách tham số, không có shell',
        "if (!net.isIP(host)) return res.status(400).send('Not an IP address');",
        "execFile('ping', ['-c', '1', '--', host], reply);",
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Đừng mở chương trình ngoài nếu một thư viện làm được việc đó.** Đổi cỡ ảnh hay đọc một bản ghi DNS không cần tới shell.',
        '**Nếu buộc phải mở, hãy truyền một danh sách tham số:** `execFile` trong Node.js, `subprocess.run([...])` không kèm `shell=True` trong Python, `ProcessBuilder` trong Java.',
        '**Đặt `--` trước các giá trị đến từ bên ngoài.** Nếu không, giá trị bắt đầu bằng dấu gạch ngang sẽ bị hiểu là tuỳ chọn. Một số chương trình có tuỳ chọn ghi file hoặc chạy lệnh.',
        '**Kiểm tra cả định dạng.** Địa chỉ IP, mã đơn hàng hay ngày tháng đều có hình dạng chính xác. Hãy chấp nhận đúng hình dạng đó, chứ không phải “mọi thứ không có dấu chấm phẩy”.',
      ],
    },
    { type: 'heading', text: 'Những đường dẫn rời khỏi thư mục của mình' },
    {
      type: 'p',
      text: 'Trong tên file, `..` nghĩa là “lên một cấp”. Nếu ứng dụng nối văn bản của khách vào sau một thư mục rồi mở kết quả, `../.env` sẽ dẫn ra khỏi thư mục và tới chỗ cất bí mật. Đó là **path traversal**. Cách vá hiển nhiên, xoá `../` khỏi tên, cứ thất bại mãi, vì cùng một nơi có thể viết theo nhiều cách, và văn bản thường bị giải mã thêm lần nữa sau khi bộ lọc đã xem. Những phần mềm hàng đầu cũng từng dính: Apache httpd 2.4.49 để lọt dấu chấm đã mã hoá (CVE-2021-41773), và bản vá trong 2.4.50 lại bỏ sót dấu chấm được mã hoá hai lần (CVE-2021-42013).',
    },
    {
      type: 'sequence',
      title: 'Một bộ lọc chạy quá sớm',
      actors: ['khách', 'bộ lọc', 'handler', 'đĩa'],
      messages: [
        { from: 0, to: 1, label: 'file=%252e%252e%252f.env' },
        { from: 1, to: 2, label: '%2e%2e%2f.env', note: 'không thấy ../ nào: cho qua' },
        { from: 2, to: 2, label: 'giải mã thêm lần nữa', note: 'giờ nó là ../.env' },
        { from: 2, to: 3, label: 'mở /srv/shop/.env' },
      ],
    },
    {
      type: 'p',
      text: 'Cách có hiệu quả là thôi phán xét cách viết mà kiểm tra điểm đến. Hãy tính cái tên ra đường dẫn tuyệt đối cuối cùng, rồi đòi hỏi đường dẫn đó phải nằm dưới thư mục cho phép, tính cả dấu phân cách. Khi danh sách file đã biết trước, hãy nhận một mã định danh rồi tra đường dẫn trong bảng.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Web server cũng có thể dính lỗ hổng này mà không cần dòng mã nào',
      text: 'Trong nginx, `location /static { alias /srv/shop/static/; }` để cho `/static../.env` leo ra ngoài, vì tiền tố `/static` cũng khớp với `/static..`. Chỉ thiếu một dấu gạch chéo là đủ: phải viết `location /static/`. Bạn sẽ tự tay tìm và vá đúng lỗi này trong nhiệm vụ thứ hai của Phòng Hacker.',
    },
    { type: 'heading', text: 'Những file upload biến thành chương trình' },
    {
      type: 'p',
      text: 'Form upload cho phép người lạ ghi vào đĩa của bạn. Nếu file rơi vào nơi web server thực thi script, khách chỉ cần mở địa chỉ của nó là chạy được. Một script nhỏ nhận lệnh từ các request web rồi chạy chúng trên máy chủ được gọi là **web shell**. Nó thường là thứ đầu tiên kẻ tấn công để lại, vì trông nó giống mọi trang khác của website.',
    },
    {
      type: 'table',
      head: ['Nếu chỉ kiểm tra', 'Nó nhìn vào đâu', 'Vì sao chưa đủ'],
      rows: [
        ['Header `Content-Type`', 'Cái nhãn do người gửi viết', 'Người gửi muốn viết gì cũng được'],
        ['Danh sách chặn phần mở rộng', '`.php` ở cuối tên', 'Còn những đuôi khác (`.phtml`, `.phar`), và phần mở rộng kép như `.php.jpg`'],
        ['Danh sách cho phép phần mở rộng', '`.jpg`, `.png` ở cuối tên', 'Không nói gì về nội dung; cần có nhưng chưa đủ'],
        ['Vài byte đầu', 'Chữ ký của định dạng', 'Gõ ba byte vào trước bất cứ thứ gì là chuyện dễ dàng'],
        ['Giải mã toàn bộ file', 'Nó có thật sự là ảnh không', 'Ảnh thật vẫn có thể mang mã trong trường comment'],
        ['Giải mã rồi lưu lại bản mới', 'Chỉ còn các điểm ảnh sống sót', 'Rất chặt về nội dung; tên file và thư mục vẫn quan trọng'],
      ],
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Chỉ cho phép vài định dạng,** rồi giải mã và mã hoá lại file trên server.',
        '**Đặt tên của riêng bạn:** một mã ngẫu nhiên và phần mở rộng do bạn chọn.',
        '**Lưu ở nơi không có gì được thực thi:** ngoài web root, hoặc trong object storage.',
        '**Trả về đúng bản chất của nó:** `Content-Type` cố định kèm `X-Content-Type-Options: nosniff`, tốt nhất là từ một tên miền riêng. SVG có thể chứa script, nên hãy chuyển đổi nó hoặc từ chối.',
        '**Giới hạn kích thước và tần suất,** để form không trở thành kho lưu trữ miễn phí cho người khác.',
      ],
    },
    { type: 'heading', text: 'Hãy giả định rằng sẽ có một lỗ hổng bị bỏ sót' },
    {
      type: 'p',
      text: 'Sớm muộn gì cũng có một trang dính lỗ hổng như vậy. Cái giá phải trả lúc đó phụ thuộc vào việc ứng dụng được phép làm gì. Tiến trình phục vụ cửa hàng không có lý do gì để ghi vào mã của chính nó, để trở thành root, hay để mở kết nối tới những máy bất kỳ trên internet.',
    },
    {
      type: 'stack',
      title: 'Những gì còn đứng giữa một lỗ hổng và cả máy chủ',
      layers: [
        { label: 'User riêng, không có đặc quyền', detail: 'Không phải root, và không dùng chung với dịch vụ khác', tone: 'primary' },
        { label: 'Hệ thống file chỉ đọc', detail: 'Chỉ thư mục upload là ghi được, nên không trang nào bị sửa', tone: 'primary' },
        { label: 'Không thể thêm đặc quyền', detail: 'Các chương trình SUID như sudo không còn giúp được tiến trình này', tone: 'accent' },
        { label: 'Lọc lưu lượng đi ra', detail: 'Chỉ cơ sở dữ liệu và nhà cung cấp thanh toán, ngoài ra không gì khác', tone: 'accent' },
        { label: 'Log được gửi ra khỏi máy', detail: 'Một web server tự mở shell là chuyện đáng báo động', tone: 'good' },
      ],
    },
    {
      type: 'code',
      title: '/etc/systemd/system/shop.service (trích)',
      code: [
        '[Service]',
        'User=shop',
        'ExecStart=/usr/bin/node /srv/shop/app/server.js',
        'NoNewPrivileges=yes',
        'ProtectSystem=strict',
        'ReadWritePaths=/srv/shop/uploads',
        'ProtectHome=yes',
        'PrivateTmp=yes',
      ].join('\n'),
    },
    {
      type: 'terms',
      items: [
        { term: 'Command injection', definition: 'Đầu vào bị shell đọc thành một lệnh bổ sung, vì nó được ghép vào một dòng lệnh.' },
        { term: 'Path traversal', definition: 'Đầu vào dẫn đường dẫn file ra khỏi thư mục mà đáng lẽ nó phải nằm trong đó.' },
        { term: 'Web shell', definition: 'Một script nằm trên web server, chạy những lệnh được gửi tới trong request web. Tìm thấy nó nghĩa là máy chủ phải được dựng lại, không phải dọn dẹp.' },
        { term: 'Polyglot', definition: 'Một file hợp lệ theo hai định dạng cùng lúc, ví dụ một file JPEG đồng thời là script PHP.' },
      ],
    },
  ],
  check: [
    {
      question: 'Vì sao `execFile(\'ping\', [\'-c\', \'1\', \'--\', host])` chặn được command injection?',
      options: [
        'Nó xoá dấu chấm phẩy khỏi các tham số',
        'Nó chạy ping bằng một user không có đặc quyền',
        'Nó chờ ping xong rồi mới nhận đầu vào mới',
        'Không có shell nào phân tích văn bản, nên cả giá trị tới ping như một tham số duy nhất',
      ],
      answer: 3,
      explanation: 'Các ký tự vẫn còn đó, nhưng không ai diễn giải chúng. Dấu phân cách chỉ có nghĩa đối với shell, mà ở đây không có shell. Dấu `--` còn giúp một giá trị bắt đầu bằng gạch ngang không bị đọc thành tuỳ chọn.',
    },
    {
      question: 'Một handler xoá `../` khỏi tên file đúng một lần. Tên nào vẫn trở thành `../.env`?',
      options: ['`....//.env`', '`../.env`', '`./.env`', '`.env/..`'],
      answer: 0,
      explanation: 'Cắt `../` ở giữa `....//` ra, hai dấu chấm còn lại sẽ dồn vào cạnh dấu gạch chéo còn lại. Xoá lặp đi lặp lại thì chặn được cách viết này, nhưng không chặn được dạng mã hoá hay dạng tuyệt đối. Kiểm tra đường dẫn cuối thì chặn được tất cả.',
    },
    {
      question: 'Với thư mục `/srv/shop/downloads`, phép kiểm tra nào trên đường dẫn cuối là đúng?',
      options: [
        'Nó có chứa `/srv/shop/downloads` ở đâu đó',
        'Nó bắt đầu bằng `/srv/shop/downloads`',
        'Nó bắt đầu bằng `/srv/shop/downloads/`',
        'Nó không chứa hai dấu chấm liền nhau',
      ],
      answer: 2,
      explanation: 'Thiếu dấu gạch chéo cuối thì `/srv/shop/downloads-internal/payroll.pdf` cũng lọt qua. Còn đường dẫn đã tính xong thì không bao giờ chứa `..`, nên tìm dấu chấm ở bước đó chẳng nói lên điều gì.',
    },
    {
      question: 'Một form ảnh đại diện giải mã từng file và chỉ nhận JPEG thật, nhưng giữ nguyên các byte gốc và tên gốc, ngay trong web root. Chuyện gì vẫn có thể xảy ra?',
      options: [
        'Không gì cả: file giải mã được thành JPEG thì không thể chứa mã',
        'Một file JPEG thật có mã PHP trong comment, upload với tên `sunset.php`, sẽ được thực thi khi có người mở',
        'Trình duyệt từ chối hiển thị ảnh',
        'Một file SVG có script được chấp nhận',
      ],
      answer: 1,
      explanation: 'File đó vừa là ảnh hợp lệ vừa là script hợp lệ, và server quyết định dựa trên tên. Tên ngẫu nhiên với phần mở rộng tự chọn, thư mục không thực thi, hay việc mã hoá lại, mỗi thứ đều cắt đứt chuỗi này. Form tốt làm cả ba.',
    },
    {
      question: 'Bạn thấy trên web server một file PHP lạ, chạy những lệnh lấy từ request web. Làm tiếp thế nào mới chắc chắn?',
      options: [
        'Xoá file rồi theo dõi log vài ngày',
        'Đổi tên file để địa chỉ của nó không còn dùng được',
        'Cô lập máy chủ, giữ lại bằng chứng, tìm ra lối vào, rồi dựng lại từ trạng thái biết chắc là sạch và xoay vòng các bí mật',
        'Khởi động lại web server để shell biến khỏi bộ nhớ',
      ],
      answer: 2,
      explanation: 'Kẻ đặt file đó đã có thể chạy mọi thứ mà web server chạy được, nên xoá một file không chứng minh được gì về phần còn lại của máy. Nếu chưa tìm ra lối vào, ngay tối hôm đó sẽ có file tiếp theo.',
    },
  ],
};
