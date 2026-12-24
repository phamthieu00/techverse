import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { browserHeadersLab } from './headers-lab';
import { invoiceBolaChallenge } from './invoice-challenge';
import { outputEncoding, sqlInjection, ssrfGuard } from './scenarios';

export const content: BuildingContent = {
  units: {
    'security.owasp-proving-ground.appsec-primer': theoryUnit({
      en: () => import('./lessons/appsec-primer.en'),
      vi: () => import('./lessons/appsec-primer.vi'),
    }),
    'security.owasp-proving-ground.untrusted-input': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three flaws with one cause: text from a user reaches something that **interprets** it. In the first run it is the SQL parser, in the second the browser\'s HTML parser, in the third an HTTP client that turns a hostname into a connection. Each run starts with the code as it is often written, shows where the input stops being data, and then replays the same input against the fix.',
        'Ba lỗ hổng, một nguyên nhân: văn bản từ người dùng chạm tới một thứ **diễn giải** nó. Ở lượt đầu là bộ phân tích SQL, ở lượt hai là bộ phân tích HTML của trình duyệt, ở lượt ba là một HTTP client biến hostname thành kết nối. Mỗi lượt bắt đầu bằng đoạn mã như người ta vẫn hay viết, chỉ ra chỗ đầu vào thôi không còn là dữ liệu, rồi phát lại đúng đầu vào đó với bản sửa.',
      ),
      scenarios: [
        {
          id: 'sql',
          label: L('SQL: built or bound', 'SQL: nối chuỗi hay bind'),
          description: L('An innocent apostrophe, an input that rewrites the query, escaping by hand, and bound parameters.', 'Một dấu nháy vô tình, một đầu vào viết lại câu truy vấn, tự escape bằng tay, và tham số được bind.'),
          build: sqlInjection,
        },
        {
          id: 'xss',
          label: L('HTML: encode for the context', 'HTML: mã hoá theo ngữ cảnh'),
          description: L('A stored review as text and as a link, the encoding each place needs, and CSP as a second layer.', 'Một bài đánh giá đã lưu, dưới dạng văn bản và dạng link, cách xử lý mà mỗi chỗ cần, và CSP làm lớp thứ hai.'),
          build: outputEncoding,
        },
        {
          id: 'ssrf',
          label: L('URLs: check what you connect to', 'URL: kiểm tra đúng nơi bạn kết nối'),
          description: L('A preview service, the metadata address, a name that changes its answer, pinning, and IMDSv2.', 'Một dịch vụ xem trước, địa chỉ metadata, một tên miền đổi câu trả lời, ghim địa chỉ, và IMDSv2.'),
          build: ssrfGuard,
        },
      ],
    },
    'security.owasp-proving-ground.browser-headers': { kind: 'lab', lab: browserHeadersLab },
    'security.owasp-proving-ground.invoice-bola': { kind: 'challenge', challenge: invoiceBolaChallenge },
  },
};
