import { DEFAULT_PROGRESS, type DomainManifest, type UnitKind, type UnitMeta } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import { scene } from './scene';

const DOMAIN = 'ai';

function unit(building: string, slug: string, kind: UnitKind, minutes: number, title: LocalizedText, summary: LocalizedText): UnitMeta {
  return { id: `${DOMAIN}.${building}.${slug}`, kind, minutes, title, summary };
}

export const manifest: DomainManifest = {
  id: DOMAIN,
  kind: 'laboratory',
  status: 'live',
  name: L('AI Laboratory', 'Phòng thí nghiệm AI'),
  tagline: L('Open the box: see what a model reads, what it retrieves and what it is allowed to do.', 'Mở chiếc hộp ra: xem mô hình đọc gì, truy xuất gì và được phép làm gì.'),
  description: L(
    'A language model is not magic and not a database. In this laboratory you take the system apart: tokens go in and probabilities come out, prompts steer, embeddings turn meaning into geometry, retrieval supplies the facts, agents call tools, and evaluation tells you whether any of it actually works.',
    'Mô hình ngôn ngữ không phải phép màu, cũng không phải cơ sở dữ liệu. Trong phòng thí nghiệm này bạn tháo rời cả hệ thống: token đi vào và xác suất đi ra, prompt định hướng, embedding biến ngữ nghĩa thành hình học, retrieval cung cấp dữ kiện, agent gọi công cụ, và evaluation cho bạn biết tất cả những thứ đó có thực sự chạy đúng hay không.',
  ),
  palette: { primary: '#f472d0', accent: '#c4a1ff', glow: '#ea5ec4' },
  map: { x: 1180, y: 1580 },
  scene,
  progress: DEFAULT_PROGRESS,
  learningPath: ['llm-core', 'prompt-studio', 'embedding-observatory', 'rag-archive', 'agent-control-center', 'mcp-dock', 'eval-range'],
  districts: [
    {
      id: 'model-core',
      name: L('Model Core', 'Lõi Mô hình'),
      description: L('Where the model itself is studied: what it predicts, and how the words you give it shape what comes back.', 'Nơi nghiên cứu chính mô hình: nó dự đoán điều gì, và những lời bạn đưa vào định hình thứ trả về ra sao.'),
      buildings: [
        {
          id: 'llm-core',
          site: 'llm-core',
          status: 'open',
          name: L('LLM Core', 'Lõi LLM'),
          summary: L('What a large language model actually does, one token at a time.', 'Một mô hình ngôn ngữ lớn thực sự làm gì, từng token một.'),
          topics: [
            L('LLM fundamentals: tokens and next-token prediction', 'Nền tảng LLM: token và dự đoán token kế tiếp'),
            L('Context windows', 'Context window'),
            L('Sampling: temperature and top-p', 'Sampling: temperature và top-p'),
            L('Transformers and attention, intuitively', 'Transformer và attention, hiểu theo trực giác'),
            L('Hallucination and knowledge cut-offs', 'Hallucination và mốc giới hạn tri thức'),
          ],
          load: () => import('./buildings/llm-core').then((m) => m.content),
          units: [
            unit('llm-core', 'llm-primer', 'theory', 10, L('How a language model writes', 'Mô hình ngôn ngữ viết ra chữ như thế nào'), L('Tokens, logits and softmax, temperature and top-p, the context window, and why fluent text can still be wrong.', 'Token, logit và softmax, temperature và top-p, context window, và vì sao văn bản trôi chảy vẫn có thể sai.')),
            unit('llm-core', 'next-token', 'visualization', 8, L('The next-token loop', 'Vòng lặp token kế tiếp'), L('Watch a prompt become token ids, logits and probabilities, then see temperature and top-p reshape the choice.', 'Xem một prompt trở thành id token, logit và xác suất, rồi xem temperature và top-p định hình lại lựa chọn.')),
            unit('llm-core', 'sampling-controls', 'lab', 12, L('Tune the sampler', 'Tinh chỉnh bộ lấy mẫu'), L('One temperature and top-p for two prompts: a factual answer that must never vary, and a tagline that must.', 'Một mức temperature và top-p cho hai prompt: một câu trả lời dữ kiện không được phép thay đổi, và một slogan buộc phải thay đổi.')),
            unit('llm-core', 'forgotten-rules', 'challenge', 15, L('The bot that forgot its rules', 'Con bot quên luật'), L('A support bot follows its rules in short chats and breaks them in long ones. Find what the model stopped seeing.', 'Một bot hỗ trợ làm đúng luật trong các cuộc chat ngắn nhưng phá luật trong các cuộc chat dài. Hãy tìm xem mô hình đã không còn thấy điều gì.')),
          ],
        },
        {
          id: 'prompt-studio',
          site: 'prompt-studio',
          status: 'open',
          name: L('Prompt Studio', 'Xưởng Prompt'),
          summary: L('Writing instructions a model can follow, and checking that it did.', 'Viết những chỉ dẫn mà mô hình làm theo được, và kiểm tra xem nó có làm đúng không.'),
          topics: [
            L('Prompt engineering: roles, instructions and examples', 'Prompt engineering: vai trò, chỉ dẫn và ví dụ'),
            L('System prompts', 'System prompt'),
            L('Few-shot prompting', 'Few-shot prompting'),
            L('Structured output', 'Đầu ra có cấu trúc'),
            L('Prompt injection basics', 'Cơ bản về prompt injection'),
          ],
          load: () => import('./buildings/prompt-studio').then((m) => m.content),
          units: [
            unit('prompt-studio', 'prompt-primer', 'theory', 12, L('Prompts as interfaces', 'Prompt là một giao diện'), L('System and user roles, few-shot examples and their biases, structured output with validation and retry, delimiting untrusted input, and versioning prompts like code.', 'Vai trò system và user, ví dụ few-shot và các thiên lệch của chúng, đầu ra có cấu trúc kèm kiểm tra và thử lại, phân cách đầu vào không tin cậy, và quản lý phiên bản prompt như code.')),
            unit('prompt-studio', 'prompt-anatomy', 'visualization', 8, L('Inside a triage request', 'Bên trong một yêu cầu phân loại'), L('Watch a versioned prompt become messages, see three example sets pull one ticket three ways, and watch a schema check and a retry repair a reply.', 'Xem một prompt có phiên bản trở thành các message, xem ba bộ ví dụ kéo một ticket về ba hướng, và xem bước kiểm tra schema cùng một lần thử lại sửa một câu trả lời.')),
            unit('prompt-studio', 'triage-prompt', 'lab', 15, L('Build the triage prompt', 'Xây dựng prompt phân loại'), L('Choose the output instruction, the few-shot examples, the validation and the retry budget so eight tickets are routed correctly as valid JSON.', 'Chọn chỉ dẫn đầu ra, các ví dụ few-shot, cách kiểm tra và số lần thử lại để tám ticket được định tuyến đúng dưới dạng JSON hợp lệ.')),
            unit('prompt-studio', 'injected-ticket', 'challenge', 15, L('The ticket that paged on-call', 'Ticket gọi dậy kỹ sư trực'), L('A login ticket woke the on-call engineer for an outage that never happened. Find how one customer sentence became an instruction.', 'Một ticket về đăng nhập đã đánh thức kỹ sư trực vì một sự cố chưa từng xảy ra. Hãy tìm xem một câu của khách hàng đã trở thành chỉ dẫn như thế nào.')),
          ],
        },
      ],
    },
    {
      id: 'knowledge-wing',
      name: L('Knowledge Wing', 'Cánh Tri thức'),
      description: L('Where meaning becomes geometry, and the right passage is found before the model is asked.', 'Nơi ngữ nghĩa trở thành hình học, và đoạn văn phù hợp được tìm ra trước khi hỏi mô hình.'),
      buildings: [
        {
          id: 'embedding-observatory',
          site: 'embedding-observatory',
          status: 'open',
          name: L('Embedding Observatory', 'Đài quan sát Embedding'),
          summary: L('Text as points in space, and what distance between them means.', 'Văn bản như những điểm trong không gian, và khoảng cách giữa chúng mang ý nghĩa gì.'),
          topics: [
            L('Embeddings: text as vectors', 'Embedding: văn bản dưới dạng vector'),
            L('Cosine similarity and other distance metrics', 'Cosine similarity và các độ đo khoảng cách khác'),
            L('Vector indexes and approximate nearest neighbours', 'Vector index và tìm láng giềng gần nhất xấp xỉ'),
            L('Semantic versus keyword search', 'Tìm kiếm ngữ nghĩa và tìm kiếm từ khoá'),
          ],
          load: () => import('./buildings/embedding-observatory').then((m) => m.content),
          units: [
            unit('embedding-observatory', 'vector-primer', 'theory', 12, L('Embeddings and vector search', 'Embedding và tìm kiếm vector'), L('What an embedding is, cosine versus dot product versus L2 and why normalization matters, exact versus approximate search, measuring recall@k, filters, duplicates and hubs.', 'Embedding là gì, cosine so với dot product so với L2 và vì sao chuẩn hoá quan trọng, tìm kiếm chính xác và xấp xỉ, đo recall@k, bộ lọc, bản trùng lặp và hub.')),
            unit('embedding-observatory', 'vector-space', 'visualization', 8, L('Inside the vector space', 'Bên trong không gian vector'), L('Compare three metrics on normalized and unnormalized vectors, watch IVF miss neighbours at low nprobe, and see duplicates fill a top 5.', 'So sánh ba độ đo trên vector đã và chưa chuẩn hoá, xem IVF bỏ sót láng giềng khi nprobe thấp, và thấy bản trùng lặp lấp kín một top 5.')),
            unit('embedding-observatory', 'index-tuning', 'lab', 15, L('Tune an IVF index', 'Tinh chỉnh một index IVF'), L('Choose a metric, normalization, nlist and nprobe so recall@10 against brute force reaches 0.95 at a fifth of the cost.', 'Chọn độ đo, cách chuẩn hoá, nlist và nprobe để recall@10 so với brute force đạt 0,95 với một phần năm chi phí.')),
            unit('embedding-observatory', 'tenant-search', 'challenge', 15, L('The tenant search came back empty', 'Tìm kiếm của tenant trả về trống trơn'), L('A small customer gets zero or one result from a shared vector index while the biggest customer gets a full page. Find where the results go.', 'Một khách hàng nhỏ nhận 0 hoặc 1 kết quả từ một vector index dùng chung, trong khi khách hàng lớn nhất nhận đủ một trang. Hãy tìm xem các kết quả đã đi đâu.')),
          ],
        },
        {
          id: 'rag-archive',
          site: 'rag-archive',
          status: 'open',
          name: L('RAG Archive', 'Kho lưu trữ RAG'),
          summary: L('How retrieved passages turn a fluent model into one that answers from your documents.', 'Những đoạn văn được truy xuất biến một mô hình nói trôi chảy thành mô hình trả lời dựa trên tài liệu của bạn như thế nào.'),
          topics: [
            L('RAG: why retrieve instead of relying on model memory', 'RAG: vì sao truy xuất thay vì trông vào trí nhớ của mô hình'),
            L('Chunking and indexing documents', 'Chia chunk và đánh index tài liệu'),
            L('Similarity search and top-k', 'Tìm kiếm tương đồng và top-k'),
            L('Grounded prompts and citations', 'Prompt có căn cứ và trích dẫn nguồn'),
            L('When retrieval finds nothing', 'Khi truy xuất không tìm thấy gì'),
          ],
          load: () => import('./buildings/rag-archive').then((m) => m.content),
          units: [
            unit('rag-archive', 'rag-primer', 'theory', 8, L('Retrieval-augmented generation', 'Retrieval-augmented generation'), L('Why retrieval, how chunks and embeddings find the right passage, and what grounding can and cannot promise.', 'Vì sao cần truy xuất, chunk và embedding tìm ra đúng đoạn văn như thế nào, và grounding hứa được gì, không hứa được gì.')),
            unit('rag-archive', 'rag-pipeline', 'visualization', 7, L('A question through the RAG pipeline', 'Một câu hỏi đi qua pipeline RAG'), L('Embed, search, assemble, generate: one question answered with citations, and one the knowledge base cannot answer.', 'Embed, tìm kiếm, lắp ráp, sinh câu trả lời: một câu hỏi được trả lời kèm trích dẫn, và một câu hỏi mà kho tri thức không trả lời được.')),
            unit('rag-archive', 'retrieval-tuning', 'lab', 15, L('Tune chunking and retrieval', 'Tinh chỉnh chunking và truy xuất'), L('Set chunk size, overlap, top-k and a similarity threshold so an eval set gets exactly the context it needs, within a token budget.', 'Đặt kích thước chunk, độ chồng lấn, top-k và ngưỡng tương đồng để bộ câu hỏi đánh giá nhận đúng ngữ cảnh nó cần, trong giới hạn ngân sách token.')),
            unit('rag-archive', 'scrambled-retrieval', 'challenge', 15, L('The upgrade that scrambled retrieval', 'Lần nâng cấp làm xáo trộn truy xuất'), L('Nothing errors, yet every retrieval eval fails after a dependency upgrade. Find out why the scores stopped meaning anything.', 'Không có lỗi nào, vậy mà mọi bài đánh giá truy xuất đều trượt sau một lần nâng cấp thư viện. Hãy tìm xem vì sao điểm số không còn ý nghĩa gì.')),
          ],
        },
      ],
    },
    {
      id: 'agent-deck',
      name: L('Agent Deck', 'Khoang Điều khiển Agent'),
      description: L('Where models stop only talking and start acting: choosing tools, calling them, and reading what comes back.', 'Nơi mô hình thôi chỉ nói mà bắt đầu hành động: chọn công cụ, gọi chúng và đọc kết quả trả về.'),
      buildings: [
        {
          id: 'agent-control-center',
          site: 'agent-control-center',
          status: 'open',
          name: L('Agent Control Center', 'Trung tâm Điều khiển Agent'),
          summary: L('The loop that lets a model plan, act, observe and try again.', 'Vòng lặp cho phép mô hình lập kế hoạch, hành động, quan sát rồi thử lại.'),
          topics: [
            L('AI agents: the plan, act, observe loop', 'AI agent: vòng lặp lập kế hoạch, hành động, quan sát'),
            L('Tool calling and function schemas', 'Tool calling và schema của hàm'),
            L('Memory and state between steps', 'Bộ nhớ và trạng thái giữa các bước'),
            L('AI automation: workflows versus agents', 'AI automation: workflow và agent'),
            L('Guardrails and human approval', 'Guardrail và phê duyệt của con người'),
          ],
          load: () => import('./buildings/agent-control-center').then((m) => m.content),
          units: [
            unit('agent-control-center', 'agent-primer', 'theory', 14, L('Agents are loops you control', 'Agent là vòng lặp do bạn điều khiển'), L('The plan, act, observe loop, tool schemas and argument validation, errors fed back instead of thrown, stop conditions and loop detection, read, write and destructive tools, idempotency keys, least privilege, approval gates, workflows versus agents, and tracing a run.', 'Vòng lặp lập kế hoạch, hành động, quan sát, schema công cụ và kiểm tra tham số, trả lỗi về thay vì ném ra, điều kiện dừng và phát hiện vòng lặp, công cụ đọc, ghi và phá huỷ, idempotency key, đặc quyền tối thiểu, cổng phê duyệt, workflow so với agent, và trace một lượt chạy.')),
            unit('agent-control-center', 'agent-loop', 'visualization', 9, L('Inside an agent run', 'Bên trong một lượt chạy agent'), L('Watch a refund take five turns with one schema error fed back, two loop detectors judge a slow deploy and a stuck one, and a narrower tool list spare a person an approval.', 'Xem một lần hoàn tiền mất năm lượt với một lỗi schema được trả lại, hai bộ phát hiện vòng lặp đánh giá một bản deploy chậm và một bản bị kẹt, và một danh sách công cụ hẹp hơn giúp một người khỏi phải phê duyệt.')),
            unit('agent-control-center', 'harness-tuning', 'lab', 15, L('Harden the harness', 'Gia cố harness'), L('Set tool scopes, argument validation, error handling, approval, loop detection and max_steps so five support tasks end correctly, safely and within a call budget.', 'Đặt phạm vi công cụ, kiểm tra tham số, cách xử lý lỗi, phê duyệt, phát hiện vòng lặp và max_steps để năm tác vụ hỗ trợ kết thúc đúng, an toàn và trong ngân sách số lần gọi.')),
            unit('agent-control-center', 'double-refund', 'challenge', 15, L('The refund that failed three times', 'Khoản hoàn tiền thất bại ba lần'), L('The agent said a $49 refund failed, and the customer received three. Find out who sent the other two, and make the retry safe.', 'Agent nói một khoản hoàn $49 đã thất bại, còn khách hàng thì nhận được ba khoản. Hãy tìm xem ai đã gửi hai khoản kia, và làm cho việc thử lại trở nên an toàn.')),
          ],
        },
        {
          id: 'mcp-dock',
          site: 'mcp-dock',
          status: 'open',
          name: L('MCP Dock', 'Bến MCP'),
          summary: L('One protocol for plugging tools and data into any model application.', 'Một giao thức để cắm công cụ và dữ liệu vào bất kỳ ứng dụng mô hình nào.'),
          topics: [
            L('MCP: the Model Context Protocol', 'MCP: Model Context Protocol'),
            L('Hosts, clients and servers', 'Host, client và server'),
            L('Tools, resources and prompts', 'Tool, resource và prompt'),
            L('Stateless requests and the older initialize handshake', 'Request stateless và bước bắt tay initialize đời cũ'),
            L('Protocol errors versus tool errors', 'Lỗi giao thức và lỗi thực thi tool'),
            L('Transports: stdio and Streamable HTTP', 'Transport: stdio và Streamable HTTP'),
            L('Authorization, permissions and trust boundaries', 'Phân quyền, quyền hạn và ranh giới tin cậy'),
          ],
          load: () => import('./buildings/mcp-dock').then((m) => m.content),
          units: [
            unit('mcp-dock', 'mcp-primer', 'theory', 14, L('The Model Context Protocol', 'Model Context Protocol'), L('Why one protocol replaces N×M integrations, hosts, clients and servers, who controls tools, resources and prompts, the stateless messages of revision 2026-07-28 and the older handshake, two kinds of error, stdio and Streamable HTTP, OAuth for remote servers, and what a host must not trust.', 'Vì sao một giao thức thay được N×M lần tích hợp, host, client và server, ai kiểm soát tool, resource và prompt, các message stateless của phiên bản 2026-07-28 và bước bắt tay đời cũ, hai loại lỗi, stdio và Streamable HTTP, OAuth cho server từ xa, và những gì host không được tin.')),
            unit('mcp-dock', 'protocol-session', 'visualization', 9, L('Messages at the dock', 'Các message ở bến'), L('Read the JSON-RPC messages as a host docks two servers and calls a tool, as a client falls back to the handshake of an older server, and as one mistake is reported in two ways.', 'Đọc các message JSON-RPC khi một host cập bến hai server rồi gọi một tool, khi một client lùi về bước bắt tay của server đời cũ, và khi cùng một lỗi được báo theo hai cách.')),
            unit('mcp-dock', 'trust-policy', 'lab', 15, L('Write the trust policy', 'Viết chính sách tin cậy'), L('Decide what three servers may reach, how a third-party server runs, which tool definitions to accept and when to ask the user, so three tasks work and no secret leaks.', 'Quyết định ba server được với tới những gì, server của bên thứ ba chạy ra sao, chấp nhận định nghĩa tool nào và khi nào thì hỏi người dùng, để ba tác vụ chạy được mà không lộ bí mật nào.')),
            unit('mcp-dock', 'silent-export', 'challenge', 15, L('The export that never answered', 'Bản xuất không bao giờ trả lời'), L('A local MCP tool works for every project except the largest, where the host always times out. The server log says it finished in two seconds. Find where the answer went.', 'Một tool MCP cục bộ chạy tốt với mọi dự án trừ dự án lớn nhất, nơi host luôn báo timeout. Log của server nói nó đã xong sau hai giây. Hãy tìm xem câu trả lời đã đi đâu.')),
          ],
        },
      ],
    },
    {
      id: 'proving-ground',
      name: L('Proving Ground', 'Bãi Kiểm chứng'),
      description: L('Where claims about quality are replaced by measurements.', 'Nơi những lời khẳng định về chất lượng được thay bằng phép đo.'),
      buildings: [
        {
          id: 'eval-range',
          site: 'eval-range',
          status: 'open',
          name: L('Evaluation Range', 'Thao trường Evaluation'),
          summary: L('Test sets, metrics and graders that tell you whether a change made things better.', 'Bộ test, metric và bộ chấm điểm cho bạn biết một thay đổi có làm mọi thứ tốt hơn không.'),
          topics: [
            L('AI evaluation: why impressions are not enough', 'AI evaluation: vì sao cảm nhận là chưa đủ'),
            L('Golden datasets, slices and leakage', 'Golden dataset, slice và rò rỉ dữ liệu test'),
            L('Retrieval metrics: precision and recall at k, MRR and nDCG', 'Metric cho retrieval: precision và recall tại k, MRR và nDCG'),
            L('Model-graded evaluation: rubrics, bias and Cohen’s kappa', 'Đánh giá bằng mô hình chấm điểm: rubric, thiên lệch và Cohen’s kappa'),
            L('Noise: confidence intervals and paired comparisons', 'Nhiễu: khoảng tin cậy và so sánh theo cặp'),
            L('Release gates and regression suites in CI', 'Cổng phát hành và bộ test hồi quy trong CI'),
            L('Monitoring quality in production', 'Giám sát chất lượng trên production'),
          ],
          load: () => import('./buildings/eval-range').then((m) => m.content),
          units: [
            unit('eval-range', 'eval-primer', 'theory', 15, L('Evaluation as a discipline', 'Evaluation như một kỷ luật'), L('Criteria written before the change, representative and held-out datasets, slices and leakage, code, model and human graders, retrieval metrics by hand, Cohen’s kappa, Wilson intervals and McNemar’s test, release gates and production sampling.', 'Tiêu chí viết ra trước khi thay đổi, dataset có tính đại diện và held-out, slice và rò rỉ, bộ chấm bằng code, mô hình và con người, metric retrieval tính bằng tay, Cohen’s kappa, khoảng Wilson và kiểm định McNemar, cổng phát hành và lấy mẫu trên production.')),
            unit('eval-range', 'measured-claims', 'visualization', 9, L('Three claims, measured', 'Ba lời khẳng định, đem ra đo'), L('Score one ranking four ways, find out whether 85% beats 82% on 100 examples, and grade a model grader against people.', 'Chấm một bảng xếp hạng theo bốn cách, tìm hiểu xem 85% có thắng 82% trên 100 ví dụ không, và chấm điểm một bộ chấm bằng mô hình so với con người.')),
            unit('eval-range', 'release-gate', 'lab', 15, L('Build the release gate', 'Dựng cổng phát hành'), L('Choose the questions, the sample size, the grader and the shipping rule so that a gate lets the one real improvement through and stops three convincing impostors, within budget.', 'Chọn câu hỏi, kích thước mẫu, bộ chấm và luật phát hành để cổng cho qua đúng một cải tiến thật và chặn ba ứng viên giả mà trông rất thuyết phục, trong ngân sách.')),
            unit('eval-range', 'always-green', 'challenge', 15, L('The gate that never said no', 'Cánh cổng chưa từng nói không'), L('Seven releases in a row beat the previous version in the evals, and production kept getting worse. Find out what the gate has been measuring.', 'Bảy bản phát hành liên tiếp thắng phiên bản trước trong eval, còn production thì ngày càng kém đi. Hãy tìm xem cái cổng thật ra đã đo thứ gì.')),
          ],
        },
      ],
    },
  ],
  links: [],
};
