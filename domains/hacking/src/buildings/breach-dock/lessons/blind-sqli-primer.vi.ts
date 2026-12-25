import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Trang web không hiện gì. Vậy lộ được cái gì?' },
    {
      type: 'p',
      text: 'Ở Thao trường OWASP trong Pháo đài Bảo mật, SQL injection rất ồn ào: một dấu nháy kết thúc chuỗi, và trang hiện ra những dòng không nên hiện. Nhiều nhóm từ đó kết luận rằng trang không hiển thị dữ liệu và không báo lỗi thì an toàn. Bài này giải thích vì sao không phải vậy. Nếu văn bản của khách trở thành một phần của câu truy vấn, và **bất cứ điều gì** ở câu trả lời phụ thuộc vào kết quả, thì trang đó có thể bị tra hỏi. Câu trả lời rất ngắn, chỉ có hoặc không, nhưng số câu hỏi thì không giới hạn. Đó gọi là **blind SQL injection** (SQL injection mù).',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Ở đây có gì và không có gì',
      text: 'Cửa hàng, các bảng và các trang đều là hư cấu, còn các câu hỏi được mô tả bằng lời. Trong toà nhà này không có chuỗi đầu vào làm sẵn nào. Bạn cần hiểu cơ chế để tìm và bịt một lỗ hổng như vậy trong mã của chính mình. Đem thử trên hệ thống mà bạn không được phép kiểm thử là phạm pháp.',
    },
    { type: 'heading', text: 'Từng bit một' },
    {
      type: 'p',
      text: 'Lấy một trang trạng thái đơn hàng chỉ biết nói “tìm thấy” hoặc “không tìm thấy”. Câu truy vấn của nó kết thúc bằng `WHERE id = ` rồi tới bất cứ thứ gì khách gửi lên. Nếu khách gửi mã của một đơn hàng có thật **kèm một điều kiện của riêng mình**, trang sẽ nói “tìm thấy” đúng khi điều kiện đó đúng. Điều kiện được phép nhìn vào mọi bảng mà user cơ sở dữ liệu đọc được. Vậy là trang này trả lời cả những câu như “ký tự đầu tiên của voucher 1 có đứng sau chữ O không?”',
    },
    {
      type: 'sequence',
      title: 'Trò hai mươi câu hỏi, chơi với cơ sở dữ liệu',
      actors: ['khách', 'trang web', 'cơ sở dữ liệu'],
      messages: [
        { from: 0, to: 1, label: 'đơn 1042, và: ký tự đầu sau "O"?' },
        { from: 1, to: 2, label: 'một truy vấn, gồm cả văn bản của khách' },
        { from: 2, to: 1, label: 'một dòng', note: 'điều kiện đúng' },
        { from: 1, to: 0, label: '"tìm thấy"', note: 'có: còn 47 trên 95 khả năng' },
        { from: 0, to: 1, label: 'đơn 1042, và: sau "g"?' },
        { from: 1, to: 0, label: '"không tìm thấy"', note: 'không: còn 24 khả năng' },
      ],
    },
    {
      type: 'p',
      text: 'Mỗi câu trả lời loại đi một nửa những gì còn lại. Có 95 ký tự ASCII in được, nên bảy câu trả lời luôn đủ cho một ký tự. Một mã 12 ký tự cần tối đa 84 request, và một bảng 1.000 địa chỉ e-mail, mỗi địa chỉ 25 ký tự, cần tối đa 175.000. Với con người thì thật vô lý. Với một chương trình gửi 50 request mỗi giây thì mất một giờ. **Chậm không có nghĩa là an toàn. Chậm nghĩa là có thứ để bạn nhận ra.**',
    },
    { type: 'heading', text: 'Ba kiểu trả lời' },
    {
      type: 'table',
      head: ['Kênh', 'Điều gì khác nhau', 'Thường gặp ở đâu', 'Giấu lỗi có giúp không?'],
      rows: [
        ['Nội dung', 'Một từ, thừa hay thiếu một dòng, thứ tự danh sách, độ dài trang', 'Trang trạng thái, bộ lọc, tham số sắp xếp, form đăng nhập', 'Không, vì đâu có lỗi nào'],
        ['Lỗi', 'Điều kiện này trả về 500, điều kiện kia trả về 200', 'Trang dùng một trang lỗi chung', 'Không, chính trang lỗi chung là tín hiệu'],
        ['Thời gian', 'Cơ sở dữ liệu được nhờ chờ một lúc rồi mới trả lời có', 'Trang lúc nào cũng trông như nhau: tracking pixel, form chỉ biết nói cảm ơn', 'Không, và cũng chẳng có gì để nhìn thấy'],
      ],
    },
    {
      type: 'p',
      text: 'Dòng cuối cùng là lý do vì sao “chúng tôi làm cho mọi câu trả lời trông giống nhau” không phải là bản vá. Chừng nào văn bản của khách còn được thực thi, nó còn tự tạo ra được sự khác biệt. Bản thân độ trễ cũng gây hại: mỗi truy vấn đang ngủ chiếm một kết nối cơ sở dữ liệu, và vài chục truy vấn như vậy đủ làm một cửa hàng nhỏ đứng hình.',
    },
    { type: 'heading', text: 'Vì sao escape và bộ lọc thất bại' },
    {
      type: 'list',
      items: [
        '**Escape chỉ đúng cho một vị trí.** Nhân đôi dấu nháy bảo vệ văn bản nằm giữa hai dấu nháy. Sau `WHERE id = ` là một con số, sau `ORDER BY` là một cái tên. Không có dấu nháy nào nên chẳng có gì để escape, và văn bản là SQL ngay từ ký tự đầu tiên.',
        '**Escape phải khớp với bộ phân tích cú pháp.** Bảng mã, phương ngữ SQL và các thiết lập quyết định cái gì được tính là dấu nháy. Ngay cả tác giả của cơ sở dữ liệu thỉnh thoảng cũng làm sai: tháng 2 năm 2025, PostgreSQL phải vá chính các hàm escape của mình, vì văn bản có mã hoá không hợp lệ lọt qua được chúng và trở thành SQL khi kết quả được đưa vào `psql` (CVE-2025-1094).',
        '**Web application firewall chỉ biết các cụm từ.** Nó so request với mẫu của những đòn tấn công đã biết. SQL cho phép nói cùng một điều theo nhiều cách, nên một vị khách kiên trì chỉ cần thêm vài phút. Trong khi đó bộ lọc lại chặn những khách viết “select” và “union” trong bài đánh giá. Nó có ích để báo động và làm cầu tạm trong lúc chờ triển khai bản vá.',
        '**Làm sạch đầu vào ngay từ cửa** thì không biết giá trị sẽ được dùng ở đâu. Cùng một cái tên có thể đi vào câu truy vấn, trang web và lệnh shell, mỗi nơi cần một cách xử lý khác.',
      ],
    },
    { type: 'heading', text: 'Cách có tác dụng: câu truy vấn cố định trước khi giá trị tới' },
    {
      type: 'p',
      text: 'Với **truy vấn tham số hoá** (parameterized query), chương trình gửi câu lệnh có chỗ trống, còn giá trị thì gửi riêng. Cơ sở dữ liệu phân tích câu lệnh một lần. Khi giá trị tới nơi thì cấu trúc đã định xong, và giá trị chỉ có thể là giá trị. Không cần escape gì cả, vì văn bản đó không bao giờ được đọc như SQL. Hãy để ý khác biệt nằm ở đâu: không phải ở thư viện, mà ở chỗ bạn có tự ghép chuỗi hay không. `db.query("… " + id)` trong một ORM hiện đại cũng nguy hiểm y như vậy, thường nấp sau một phương thức có chữ `raw`.',
    },
    {
      type: 'code',
      title: 'Giá trị thì bind, tên thì chọn (Node.js, pg)',
      code: [
        '// giá trị: bind nó',
        "await db.query('SELECT status FROM orders WHERE id = $1', [req.query.id]);",
        '',
        '// tên cột: chọn từ danh sách của chính bạn',
        "const SORT_COLUMNS = new Map([['name', 'name'], ['price', 'price'], ['newest', 'created_at DESC']]);",
        "const orderBy = SORT_COLUMNS.get(req.query.sort) ?? 'name';",
        'await db.query(`SELECT id, name, price FROM products ORDER BY ${orderBy}`);',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Nửa sau quan trọng, vì chỗ trống chỉ thay được cho giá trị. Tên bảng, tên cột, `ASC` và `DESC` là một phần của cấu trúc. Nếu bạn vẫn cứ bind tên cột, như `ORDER BY $1`, thì chẳng có lỗi nào: PostgreSQL sắp xếp theo một hằng số giống nhau ở mọi dòng, và danh sách trả về không theo thứ tự nào. Có người phát hiện, quay lại ghép chuỗi, và lỗ hổng lại mở. **Allow-list** là lối ra. Khách gửi một khoá, chương trình đáp lại bằng văn bản do chính nó viết, và mọi thứ lạ đều trở thành giá trị mặc định.',
    },
    {
      type: 'table',
      head: ['Vị trí trong câu truy vấn', 'Công cụ đúng', 'Sai lầm thường gặp'],
      rows: [
        ['Giá trị: `= …`, `LIKE …`, `LIMIT …`', 'Tham số được bind', 'Escape con số'],
        ['Danh sách: `IN (…)`', 'Mỗi phần tử một tham số, hoặc `= ANY($1)` với một mảng trong PostgreSQL', 'Nối danh sách bằng dấu phẩy'],
        ['Cột, bảng, chiều sắp xếp', 'Allow-list trong mã nguồn', 'Bind nó, hoặc đặt trong dấu nháy rồi hy vọng'],
        ['SQL được ghép bên trong stored procedure', '`EXECUTE … USING` cho giá trị, `format(\'%I\')` cho tên', 'Cho rằng procedure tự nó đã an toàn'],
        ['Giá trị đọc từ chính cơ sở dữ liệu của bạn', 'Vẫn là tham số được bind', 'Tin nó vì nó là “của mình”; ngày trước cũng có người gõ nó vào'],
      ],
    },
    { type: 'heading', text: 'Lớp thứ hai: một user cơ sở dữ liệu chẳng có gì để kể' },
    {
      type: 'p',
      text: 'Thế nào cũng có một trang bị bỏ sót. Ở đó người lạ hỏi được gì là do user cơ sở dữ liệu của trang được đọc những gì. Cửa hàng kết nối bằng chủ sở hữu mọi bảng thì trả lời câu hỏi về mọi bảng. Một user đọc được tất cả và không ghi được gì nghe có vẻ cẩn thận, nhưng blind injection vốn chỉ đọc. Hãy cho mỗi phần của ứng dụng một user riêng, chỉ có quyền với những bảng, hay tốt hơn là những view, mà phần đó hiển thị.',
    },
    {
      type: 'code',
      title: 'PostgreSQL: một role cho trang báo cáo',
      code: [
        'CREATE ROLE shop_report LOGIN;',
        'GRANT USAGE ON SCHEMA shop TO shop_report;',
        'GRANT SELECT ON shop.published_products TO shop_report;   -- một view',
        '',
        '-- mặc định là 0, nghĩa là: không giới hạn',
        "ALTER ROLE shop_report SET statement_timeout = '2s';",
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Timeout dùng để làm gì',
      text: '`statement_timeout` ngăn các truy vấn đang ngủ chiếm hết kết nối. Nó không chặn được câu hỏi: độ trễ nửa giây vẫn đo được dễ dàng. Nó cũng không phải ranh giới bảo mật, vì mỗi phiên tự đổi được thiết lập này cho mình. Hãy đặt theo từng role, cao hơn truy vấn chậm nhất mà role đó thật sự cần. Tài liệu PostgreSQL khuyên không nên đặt một giá trị chung cho cả máy chủ.',
    },
    { type: 'heading', text: 'Nhìn từ phía bạn thì nó ra sao' },
    {
      type: 'p',
      text: 'Các câu hỏi đều là SQL hợp lệ, nên log lỗi có thể vẫn trống trơn. Thứ không giấu được là số lượng. Hãy nhìn số request theo từng khách **và từng trang**, cùng với thống kê của cơ sở dữ liệu. Extension `pg_stat_statements` gom những câu lệnh chỉ khác nhau ở hằng số. Một ứng dụng dùng một tập câu lệnh khá nhỏ, tất cả do nhóm bạn viết. Một hình dạng mới xuất hiện giữa đêm và được gọi hàng nghìn lần là do người khác viết.',
    },
    {
      type: 'code',
      title: 'Thống kê câu lệnh sau một đêm yên tĩnh (trích)',
      code: [
        'SELECT calls, round(mean_exec_time::numeric, 1) AS mean_ms, left(query, 60) AS query',
        '  FROM pg_stat_statements ORDER BY calls DESC LIMIT 4;',
        '',
        ' calls | mean_ms | query',
        '-------+---------+--------------------------------------------------------------',
        '  9120 |     0.8 | SELECT id, name, price FROM products ORDER BY name',
        '  3360 |     1.9 | SELECT id, name, price FROM products ORDER BY (CASE WHEN …',
        '  2048 |     0.9 | SELECT id, name, price FROM products ORDER BY price',
        '   377 |     0.4 | SELECT status FROM orders WHERE id = $1',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Rất nhiều request tới một trang từ một khách,** tất cả đều trạng thái 200 và chỉ có hai kiểu trả lời. Nếu request đến từ nhiều địa chỉ thì bản thân trang đó vẫn nổi bật lên.',
        '**Một hình dạng câu lệnh mới,** có phép so sánh hay truy vấn con ở chỗ mà mã của bạn không bao giờ có.',
        '**Thời gian phản hồi chia thành hai cụm:** một số trả về ngay, số còn lại chậm hơn đúng một số giây tròn trĩnh.',
        '**Lỗi về kiểu dữ liệu và cú pháp,** một khi tham số đã được bind. Giờ chúng là những thất bại vô hại, và là chuông báo miễn phí: khách hàng không gõ SQL vào ô mã đơn hàng.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Nên tìm ở đâu trước trong mã của chính bạn',
      text: 'Hãy tìm những câu truy vấn được ghép bằng `+`, bằng template literal hay bằng `format`, và tìm chữ `raw`. Nhìn kỹ nhất vào tham số sắp xếp, bộ lọc, tìm kiếm và báo cáo: đó là những nơi dùng tham số thấy bất tiện. Sau đó để linter hoặc một quy tắc phân tích tĩnh làm hỏng build khi câu truy vấn không phải là chuỗi hằng.',
    },
  ],
  check: [
    {
      question: 'Một form luôn trả lời “Cảm ơn” và không bao giờ hiện lỗi. Phần xử lý của nó ghép đầu vào vào câu truy vấn. Như vậy có an toàn không?',
      options: [
        'Có, không thấy khác biệt thì không học được gì',
        'Có, miễn là lỗi chỉ được ghi vào log',
        'Không: khách có thể nhờ cơ sở dữ liệu chờ, và thời gian phản hồi trở thành câu trả lời',
        'Không, nhưng chỉ khi form dùng GET',
      ],
      answer: 2,
      explanation: 'Ai chạy được một điều kiện trong cơ sở dữ liệu của bạn thì tự tạo ra được sự khác biệt. Làm cho mọi câu trả lời giống nhau chỉ bỏ đi một kênh và vẫn để lại chiếc đồng hồ.',
    },
    {
      question: 'Danh sách sản phẩm lấy cột sắp xếp từ thanh địa chỉ. Cách vá nào đúng?',
      options: [
        'Tra giá trị trong một danh sách cột cố định, còn lại thì dùng mặc định',
        'Bind nó: `ORDER BY $1`',
        'Nhân đôi mọi dấu nháy trong đó trước khi chèn vào',
        'Từ chối giá trị dài hơn 20 ký tự',
      ],
      answer: 0,
      explanation: 'Tên là một phần cấu trúc của câu truy vấn. Khi bị bind, nó thành hằng số và danh sách không còn được sắp xếp. Quanh tên không có dấu nháy để escape, còn giới hạn độ dài chỉ khiến câu hỏi ngắn hơn.',
    },
    {
      question: 'Giờ ứng dụng kết nối bằng một role đọc được mọi bảng và không ghi được bảng nào. Điều này giúp được bao nhiêu trước blind injection?',
      options: [
        'Chặn được, vì injection nào cũng phải ghi gì đó',
        'Chặn được biến thể dùng độ trễ',
        'Khiến mỗi câu hỏi tốn gấp đôi số request',
        'Gần như không: đòn tấn công chỉ đọc, và mọi thứ vẫn đọc được',
      ],
      answer: 3,
      explanation: 'Đặc quyền tối thiểu nghĩa là đúng những quyền trang này cần. Một role chỉ thấy sản phẩm đã công khai thì chẳng có gì để kể về voucher hay khách hàng, dù bị hỏi thế nào.',
    },
    {
      question: 'Quan sát nào chỉ rõ nhất về một vụ blind injection?',
      options: [
        'Một request duy nhất có trạng thái 500 vào sáng thứ Hai',
        'Một câu lệnh trong pg_stat_statements mà không ai trong nhóm viết, được gọi 3.360 lần trong đêm từ một trang',
        'Số kết nối cơ sở dữ liệu tăng lên trong đợt giảm giá',
        'Một khách tải lại trang trạng thái đơn hàng năm lần',
      ],
      answer: 1,
      explanation: 'Mỗi request một bit thì cần rất nhiều request, và câu truy vấn đã bị biến đổi có hình dạng riêng trong bảng thống kê. Cả hai dấu hiệu đều xuất hiện dù từng request đều thành công.',
    },
  ],
};
