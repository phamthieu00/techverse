import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Chứng chỉ là gì' },
    {
      type: 'p',
      text: 'Chỉ mã hoá thôi thì chưa cho bạn biết **ai** đang ở đầu bên kia: bạn hoàn toàn có thể đang trao đổi dữ liệu được mã hoá rất kỹ với một kẻ mạo danh. **Chứng chỉ** (certificate) lấp khoảng trống đó. Nó gắn một **khoá công khai** (public key) với một hoặc nhiều **tên**, chẳng hạn `shop.techverse.example`, và sự gắn kết ấy được ký bởi một **certificate authority** (CA), bên đã xác minh rằng người xin cấp thực sự kiểm soát các tên đó. Nếu bạn tin CA, bạn có thể tin sự gắn kết này.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Subject', definition: 'Đối tượng mà chứng chỉ mô tả. Với web server, các client hiện đại không còn dùng Common Name trong đó để so khớp hostname.' },
        {
          term: 'Subject Alternative Name (SAN)',
          definition: 'Danh sách các tên DNS mà chứng chỉ có hiệu lực. Đây là nơi duy nhất client tìm hostname. Một wildcard như `*.techverse.example` chỉ phủ đúng một nhãn.',
        },
        { term: 'Issuer', definition: 'CA đã ký chứng chỉ. Nó trùng với Subject của chứng chỉ kế tiếp phía trên trong chuỗi.' },
        { term: 'Validity', definition: 'Hai mốc thời gian, `notBefore` và `notAfter`. Ngoài khoảng đó, chứng chỉ bị từ chối.' },
        { term: 'Public key', definition: 'Khoá công khai mà server phải chứng minh mình đang giữ nửa bí mật tương ứng.' },
        { term: 'Signature', definition: 'Chữ ký của issuer trên toàn bộ những thông tin trên. Chỉ cần đổi một byte là chữ ký không còn hợp lệ.' },
      ],
    },
    {
      type: 'code',
      title: 'Các trường của một chứng chỉ leaf',
      code: [
        '$ openssl x509 -in shop.pem -noout -subject -issuer -dates -ext subjectAltName',
        'subject=CN = shop.techverse.example',
        'issuer=O = Lighthouse Trust, CN = Lighthouse Issuing CA 1',
        'notBefore=Nov 10 00:00:00 2026 GMT',
        'notAfter=Feb  8 23:59:59 2027 GMT',
        'X509v3 Subject Alternative Name:',
        '    DNS:shop.techverse.example, DNS:api.techverse.example',
      ].join('\n'),
    },
    { type: 'heading', text: 'Chuỗi tin cậy' },
    {
      type: 'stack',
      title: 'Chuỗi chứng chỉ',
      layers: [
        { label: 'Leaf: shop.techverse.example', detail: 'Do server gửi. Được intermediate ký.', tone: 'primary' },
        { label: 'Intermediate: Lighthouse Issuing CA 1', detail: 'Do server gửi kèm với leaf. Được root ký.', tone: 'accent' },
        { label: 'Root: Lighthouse Root CA', detail: 'Tự ký. Không được gửi: nó đã nằm sẵn trong trust store của client.', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'Chứng chỉ **root** là chứng chỉ tự ký: không ai bảo lãnh cho nó. Nó được tin chỉ vì đã nằm sẵn trong **trust store**, tức danh sách các root CA đi kèm hệ điều hành hoặc trình duyệt của bạn. Khoá của root được cất giữ offline, nên các chứng chỉ thường ngày do một CA **intermediate** (trung gian) ký thay. Server phải gửi chứng chỉ **leaf** của mình cùng với các intermediate; còn root thì client tự lấy từ trust store.',
    },
    { type: 'heading', text: 'Client kiểm tra những gì' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Dựng được một **chuỗi** từ leaf, qua các intermediate, lên tới một root có trong trust store.',
        'Mọi **chữ ký** đều xác minh được bằng khoá công khai của chứng chỉ phía trên nó, và mỗi issuer đều thực sự được phép đóng vai trò CA.',
        '**Thời điểm** hiện tại nằm trong khoảng hiệu lực của mọi chứng chỉ trong chuỗi.',
        '**Hostname** mà client muốn kết nối tới khớp với một mục trong danh sách SAN của leaf.',
        'Không chứng chỉ nào trong chuỗi đã bị **thu hồi** (kiểm tra qua CRL hoặc OCSP, chặt chẽ đến đâu thì tuỳ client).',
      ],
    },
    { type: 'heading', text: 'Nơi việc này diễn ra: TLS 1.3 handshake' },
    {
      type: 'sequence',
      title: 'TLS 1.3 handshake với shop.techverse.example:443: một lượt đi về',
      actors: ['Client', 'Server'],
      messages: [
        { from: 0, to: 1, label: 'ClientHello', note: 'chưa mã hoá: SNI shop.techverse.example, key share' },
        { from: 1, to: 0, label: 'ServerHello', note: 'key share của server: đã tính được khoá handshake' },
        { from: 1, to: 0, label: 'EncryptedExtensions', note: 'từ đây trở đi mọi thứ đều được mã hoá' },
        { from: 1, to: 0, label: 'Certificate', note: 'leaf và intermediate' },
        { from: 1, to: 0, label: 'CertificateVerify', note: 'transcript được ký bằng khoá bí mật' },
        { from: 1, to: 0, label: 'Finished', note: 'MAC trên toàn bộ transcript' },
        { from: 0, to: 1, label: 'Finished', note: 'chỉ gửi sau khi kiểm tra chứng chỉ đạt' },
        { from: 0, to: 1, label: 'Application data', note: 'request HTTP, đã mã hoá' },
      ],
    },
    {
      type: 'p',
      text: 'Toàn bộ quá trình chỉ tốn **một lượt đi về**, và chứng chỉ đã được gửi ở dạng mã hoá. Cả năm bước kiểm tra phải đạt trước khi client gửi `Finished`; chỉ một bước thất bại là handshake bị huỷ. Hãy để ý thứ không bao giờ đi qua đường truyền: **khoá bí mật** (private key). Chứng chỉ là thông tin công khai, ai cũng sao chép được. Thứ kẻ mạo danh không thể tạo ra là `CertificateVerify`: một chữ ký trên transcript của chính lần handshake này, tạo bằng khoá bí mật ứng với khoá công khai trong chứng chỉ. Vì transcript chứa các giá trị ngẫu nhiên mới của cả hai bên, một chữ ký cũ không thể đem dùng lại.',
    },
    { type: 'heading', text: 'Những lỗi thường gặp' },
    {
      type: 'table',
      head: ['Lỗi', 'Ý nghĩa', 'Cần làm gì'],
      rows: [
        [
          'Chứng chỉ hết hạn (certificate has expired)',
          'Thời điểm hiện tại đã qua `notAfter`, hoặc đồng hồ của client bị sai.',
          'Gia hạn, và tự động hoá việc gia hạn để không thể quên. Kiểm tra đồng hồ.',
        ],
        [
          'Sai hostname (hostname mismatch)',
          'Chuỗi vẫn ổn, nhưng tên được yêu cầu không nằm trong danh sách SAN. Thường là server đưa ra chứng chỉ của một trang khác.',
          'Cấp chứng chỉ có ghi tên đó, hoặc sửa lại việc server chọn chứng chỉ nào cho SNI đó.',
        ],
        [
          'Không rõ issuer ("unable to get local issuer certificate")',
          'Client không dựng được chuỗi tới một root mà nó tin. Thường gặp nhất là server không gửi intermediate.',
          'Gửi đầy đủ chuỗi: leaf cùng các intermediate. Với CA nội bộ, cài root của nó vào trust store của các client.',
        ],
        [
          'Chứng chỉ tự ký (self-signed)',
          'Chứng chỉ được ký bằng chính khoá của nó, nên không có CA nào bảo lãnh.',
          'Dùng chứng chỉ do một CA cấp. Trong môi trường test, hãy tin đích danh chứng chỉ đó.',
        ],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: '"Trên trình duyệt của tôi vẫn chạy" không phải là bằng chứng',
      text: 'Trình duyệt cache các intermediate và thường tự tải được cái còn thiếu, nên một chuỗi không đầy đủ có thể chạy trên trình duyệt nhưng lỗi với `curl`, với một service Java hoặc với ứng dụng di động. Hãy kiểm tra bằng `openssl s_client -connect shop.techverse.example:443 -servername shop.techverse.example`, và đừng bao giờ sửa lỗi chứng chỉ bằng cách tắt việc xác minh.',
    },
  ],
  check: [
    {
      question: 'Một trang chạy tốt trên trình duyệt máy tính, nhưng curl và một client Java lại báo lỗi "unable to get local issuer certificate". Nguyên nhân có khả năng nhất là gì?',
      options: [
        'Chứng chỉ đã hết hạn',
        'Server chỉ gửi chứng chỉ leaf và bỏ sót intermediate',
        'Hostname không có trong danh sách SAN',
        'Khoá bí mật trên server bị sai',
      ],
      answer: 1,
      explanation: 'Lỗi này cho biết không dựng được chuỗi nào tới một root được tin. Trình duyệt thường che mất sai sót này vì nó đã cache intermediate hoặc tự tải về, còn các client khác chỉ dùng đúng những gì server gửi. Hết hạn hay sai tên thì trình duyệt cũng sẽ báo lỗi.',
    },
    {
      question: 'Kẻ tấn công sao chép chứng chỉ công khai của shop.techverse.example rồi đưa nó ra từ server của mình. Vì sao handshake vẫn thất bại?',
      options: [
        'Chứng chỉ được mã hoá nên không thể sao chép',
        'Chứng chỉ có chứa địa chỉ IP của server thật',
        'Root CA được liên hệ trong mỗi lần handshake để xác nhận server là ai',
        'Không có khoá bí mật, kẻ tấn công không thể tạo ra chữ ký CertificateVerify hợp lệ cho lần handshake này',
      ],
      answer: 3,
      explanation: 'Chứng chỉ là thông tin công khai. Thứ xác thực server là bằng chứng rằng nó giữ khoá bí mật tương ứng: một chữ ký trên transcript của lần handshake hiện tại, vốn chứa các giá trị ngẫu nhiên mới nên không thể lấy lại từ một phiên trước đó.',
    },
    {
      question: 'Một chứng chỉ hợp lệ, còn hạn chỉ ghi shop.techverse.example trong SAN. Người dùng mở https://api.techverse.example, vốn chạy trên cùng máy và dùng cùng chứng chỉ. Điều gì xảy ra?',
      options: [
        'Client từ chối kết nối: tên nó yêu cầu không khớp với mục SAN nào',
        'Kết nối thành công, vì chuỗi và thời hạn đều hợp lệ',
        'Kết nối thành công, vì hai tên thuộc cùng một tên miền',
        'Client tự động thử lại với shop.techverse.example',
      ],
      answer: 0,
      explanation: 'Mọi bước kiểm tra đều phải đạt, và một chuỗi hợp lệ không bù được cho một cái tên sai. Nếu không kiểm tra hostname, bất kỳ chứng chỉ hợp lệ nào của bất kỳ trang nào cũng có thể dùng để mạo danh trang khác.',
    },
    {
      question: 'Vì sao việc server gửi thêm cả chứng chỉ root cũng không làm tăng độ tin cậy?',
      options: [
        'Chứng chỉ root quá lớn so với handshake',
        'Root do server gửi sẽ được đối chiếu với DNS trước',
        'Client chỉ tin những root đã có sẵn trong trust store của chính nó; ai cũng có thể tạo một root tự ký rồi gửi đi',
        'Chứng chỉ root không chứa khoá công khai',
      ],
      answer: 2,
      explanation: 'Niềm tin phải bắt đầu từ thứ mà client đã nắm sẵn. Một root nhận được qua chính kết nối mà nó có nhiệm vụ bảo lãnh thì chẳng chứng minh được gì, nên client luôn dùng bản của riêng nó trong trust store.',
    },
  ],
};
