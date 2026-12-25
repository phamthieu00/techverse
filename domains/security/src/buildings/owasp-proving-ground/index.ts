import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { fiveSpellings, redirectDetour, strideWalk } from './fetcher-scenarios';
import { browserHeadersLab } from './headers-lab';
import { photoImporterLab } from './import-lab';
import { invoiceBolaChallenge } from './invoice-challenge';
import { outputEncoding, sqlInjection, ssrfGuard } from './scenarios';
import { webhookInside } from './webhook-challenge';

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
    'security.owasp-proving-ground.ssrf-threat-model-primer': theoryUnit({
      en: () => import('./lessons/ssrf-threat-model-primer.en'),
      vi: () => import('./lessons/ssrf-threat-model-primer.vi'),
    }),
    'security.owasp-proving-ground.fetch-detours': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A shop fetches URLs that its users type. The first run checks the address properly and still ends inside, because the answer is a redirect. The second writes one address in five ways and asks a list of forbidden strings about each. The third goes back to the day before the feature was built and finds both problems with a drawing and six letters.',
        'Một shop đi tải các URL do người dùng gõ. Lượt đầu kiểm tra địa chỉ rất đàng hoàng mà vẫn kết thúc ở bên trong, vì câu trả lời là một redirect. Lượt hai viết một địa chỉ theo năm cách rồi hỏi danh sách chuỗi bị cấm về từng cách. Lượt ba quay về ngày trước khi tính năng được xây, và tìm ra cả hai vấn đề bằng một bản vẽ và sáu chữ cái.',
      ),
      scenarios: [
        { id: 'redirect', label: L('Checked, then redirected', 'Kiểm tra xong, rồi bị redirect'), description: L('Two requests and one check, then the check moves to the socket.', 'Hai request và một lần kiểm tra, rồi bước kiểm tra được chuyển vào socket.'), build: redirectDetour },
        { id: 'spellings', label: L('One address, five spellings', 'Một địa chỉ, năm cách viết'), description: L('Why a list of strings loses against a number.', 'Vì sao danh sách chuỗi thua một con số.'), build: fiveSpellings },
        { id: 'stride', label: L('STRIDE on a small diagram', 'STRIDE trên một sơ đồ nhỏ'), description: L('Draw, mark boundaries, ask, decide.', 'Vẽ, đánh dấu ranh giới, hỏi, quyết định.'), build: strideWalk },
      ],
    },
    'security.owasp-proving-ground.photo-importer': { kind: 'lab', lab: photoImporterLab },
    'security.owasp-proving-ground.webhook-inside': { kind: 'challenge', challenge: webhookInside },
  },
};
