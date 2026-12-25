import { L, same } from '@techverse/i18n';
import type { StatePanel, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { COST, hybridStage, PAGES, placeOf, QUESTIONS, rankingPanel, retrieve, RRF_K, TUNED, type Page, type Pipeline, type Question, type Retrieval } from './hybrid';

/**
 * Visualization: an error code that a vector index cannot tell from its
 * neighbours, the same question through fusion and a reranker, and what
 * happens when the version filter comes too late.
 */

const questionFor = (answer: string): Question => QUESTIONS.find((question) => question.answer === answer) ?? (QUESTIONS[0] as Question);
const CODE = questionFor('pay-4047@v3');
const WEBHOOK = questionFor('webhook-retry@v2');
const pageOf = (id: string) => PAGES.find((page) => page.id === id);

function promptPanel(id: string, pages: Page[], answer: string): StatePanel {
  return {
    id,
    nodeId: 'app',
    title: L('Chunks in the prompt', 'Các chunk trong prompt'),
    columns: [L('page', 'trang'), L('text', 'nội dung'), ''],
    rows: pages.map((page) => [page.id, `${page.title}. ${page.body}`, page.id === answer ? L('the answer', 'câu trả lời') : '']),
  };
}

export function nearMiss(): Trace {
  const run = retrieve(CODE, { ...TUNED, retriever: 'vector', rerankDepth: 0 });
  const everywhere = retrieve(CODE, { ...TUNED, retriever: 'vector', rerankDepth: 0, candidates: PAGES.length });
  const place = placeOf(everywhere.vector, CODE.answer) ?? 0;
  const first = run.final[0];
  const t = hybridStage('ai-hybrid-near-miss', L('An error code and a vector index', 'Một mã lỗi và một vector index'), ['app', 'vector', 'llm']);
  t.phase(L('Question', 'Câu hỏi'));
  t.local('app', { title: L('“Checkout stops with PAY-4047”', '“Checkout stops with PAY-4047”'), detail: L('A merchant copied the code from the log. There is one page about exactly this code.', 'Một chủ cửa hàng chép mã từ log. Có đúng một trang nói về mã này.') });
  t.local('app', { title: L('Embed the question', 'Embed câu hỏi'), detail: L('The vector says: something about a payment that failed with an error code. Which code it was is almost gone, because the digits carry no meaning the model could have learned.', 'Vector nói rằng: có chuyện thanh toán hỏng kèm một mã lỗi. Đó là mã nào thì gần như đã mất, vì các chữ số không mang ý nghĩa nào mà mô hình có thể học được.') });
  t.phase(L('Vector search', 'Tìm kiếm vector'));
  t.hop('app', 'vector', { title: L('Nearest neighbours', 'Láng giềng gần nhất'), detail: say('The index does its job: all of these pages are about failed payments. The right one is at place {p} of {n}.', 'Index làm đúng việc của nó: mọi trang này đều nói về thanh toán hỏng. Trang đúng nằm ở hạng {p} trên {n}.', { p: place, n: everywhere.vector.length }), state: [rankingPanel('vector-list', 'vector', L('Vector search', 'Tìm kiếm vector'), everywhere.vector, CODE.answer)] });
  t.hop('vector', 'app', { status: 'error', title: L('Five pages, none of them right', 'Năm trang, không trang nào đúng'), detail: L('The scores look healthy. Nothing in the result says that the code in the question and the codes in the pages differ.', 'Điểm số trông rất khoẻ. Không gì trong kết quả cho biết mã trong câu hỏi khác với mã trong các trang.'), state: [promptPanel('prompt', run.final, CODE.answer)] });
  t.phase(L('Answer', 'Trả lời'));
  t.hop('app', 'llm', { title: L('Prompt with five wrong pages', 'Prompt với năm trang sai'), detail: L('A careful model may notice that the code is missing. A less careful one explains the first page.', 'Một mô hình cẩn thận có thể nhận ra là thiếu mã đó. Một mô hình kém cẩn thận hơn sẽ giải thích theo trang đầu tiên.') });
  t.hop('llm', 'app', { status: 'error', title: L('A fluent answer to another error', 'Câu trả lời trôi chảy cho một lỗi khác'), detail: say('It follows {p}: “{b}”', 'Nó dựa theo {p}: “{b}”', { p: first?.title ?? '', b: first?.body ?? '' }) });
  t.phase(undefined);
  return t.build(
    { ok: false, code: 'near-miss', summary: L('Semantic search finds what is similar. For an identifier, similar means wrong.', 'Tìm kiếm ngữ nghĩa tìm thứ tương tự. Với một mã định danh, tương tự nghĩa là sai.') },
    { place, found: run.final.some((page) => page.id === CODE.answer) },
  );
}

export function fuseAndRerank(): Trace {
  const run = retrieve(CODE, TUNED);
  const keywordPlace = placeOf(run.keyword, CODE.answer) ?? 0;
  const fusedPlace = placeOf(run.fused, CODE.answer) ?? 0;
  const rerankedPlace = placeOf(run.reranked, CODE.answer) ?? 0;
  const t = hybridStage('ai-hybrid-fusion', L('Two searches, one ranking, a second reader', 'Hai lượt tìm, một bảng xếp hạng, một người đọc thứ hai'), ['app', 'vector', 'keyword', 'fusion', 'reranker', 'llm']);
  t.phase(L('Search both indexes', 'Tìm trên cả hai index'));
  t.hop('app', 'vector', { title: say('{n} candidates by meaning', '{n} ứng viên theo ý nghĩa', { n: run.vector.length }), detail: L('Failed payments, as before. The page itself is not among them.', 'Vẫn là các thanh toán hỏng. Trang cần tìm không nằm trong số đó.'), state: [rankingPanel('vector-list', 'vector', L('Vector search', 'Tìm kiếm vector'), run.vector, CODE.answer)] });
  t.hop('app', 'keyword', { title: say('BM25: the page is at place {p}', 'BM25: trang nằm ở hạng {p}', { p: keywordPlace }), detail: L('The analyzer splits the question into `checkout`, `stops`, `with`, `pay`, `4047`. The last term occurs in very few texts, so it weighs the most.', 'Analyzer tách câu hỏi thành `checkout`, `stops`, `with`, `pay`, `4047`. Từ cuối chỉ có trong rất ít văn bản nên có trọng số lớn nhất.'), state: [rankingPanel('keyword-list', 'keyword', same('BM25'), run.keyword, CODE.answer)] });
  t.phase(L('Fuse by rank', 'Hợp nhất theo thứ hạng'));
  t.hop('vector', 'fusion', { title: L('Ranking 1', 'Bảng xếp hạng 1'), detail: L('Cosine values between 0 and 1.', 'Giá trị cosine từ 0 tới 1.') });
  t.hop('keyword', 'fusion', { title: L('Ranking 2', 'Bảng xếp hạng 2'), detail: L('BM25 scores without an upper limit. The two scales cannot be added, so the fusion ignores the scores and uses the places.', 'Điểm BM25 không có giới hạn trên. Không thể cộng hai thang đo này, nên bước hợp nhất bỏ qua điểm và dùng thứ hạng.') });
  t.local('fusion', { title: say('Place {p} after fusion', 'Hạng {p} sau khi hợp nhất', { p: fusedPlace }), detail: say('Each list gives 1 / ({k} + place). Pages that are in both lists collect twice and overtake a page that is first in only one. The answer is among the candidates now, but not at the top.', 'Mỗi danh sách cho 1 / ({k} + thứ hạng). Trang nằm trong cả hai danh sách được cộng hai lần và vượt lên trang chỉ đứng đầu ở một danh sách. Câu trả lời giờ đã nằm trong số ứng viên, nhưng chưa ở trên cùng.', { k: RRF_K }), state: [rankingPanel('fused-list', 'fusion', L('After fusion', 'Sau khi hợp nhất'), run.fused, CODE.answer)] });
  t.phase(L('Read again', 'Đọc lại'));
  t.hop('fusion', 'reranker', { duration: 900, title: say('{n} pairs of question and page', '{n} cặp câu hỏi và trang', { n: run.reranked.length }), detail: say('A cross-encoder reads each pair together, so it can see that `4047` occurs in the page. That takes {ms} ms per pair here, which is why it reads the candidates and not the whole corpus.', 'Cross-encoder đọc từng cặp cùng lúc, nên nó thấy được `4047` có trong trang. Ở đây việc này mất {ms} ms mỗi cặp, vì vậy nó chỉ đọc các ứng viên chứ không đọc cả kho.', { ms: COST.pair }) });
  t.hop('reranker', 'app', { status: 'success', title: say('The page is at place {p}', 'Trang nằm ở hạng {p}', { p: rerankedPlace }), detail: say('Total for retrieval: {ms} ms, most of it in the reranker.', 'Tổng thời gian truy xuất: {ms} ms, phần lớn ở reranker.', { ms: num(run.latencyMs) }), state: [rankingPanel('reranked-list', 'reranker', L('After reranking', 'Sau khi rerank'), run.reranked, CODE.answer), promptPanel('prompt', run.final, CODE.answer)] });
  t.phase(L('Answer', 'Trả lời'));
  t.hop('app', 'llm', { status: 'success', title: L('Five chunks, the first one is right', 'Năm chunk, chunk đầu tiên là đúng'), detail: say('“{b}”', '“{b}”', { b: pageOf(CODE.answer)?.body ?? '' }) });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'reranked', summary: L('The keyword index found the page, the fusion kept it, the reranker put it first. Each stage repairs a weakness of the one before.', 'Keyword index tìm ra trang, bước hợp nhất giữ nó lại, reranker đưa nó lên đầu. Mỗi giai đoạn sửa một điểm yếu của giai đoạn trước.') },
    { keywordPlace, fusedPlace, rerankedPlace, latencyMs: run.latencyMs },
  );
}

export function lateFilter(): Trace {
  const run = (filter: Pipeline['filter']) => retrieve(WEBHOOK, { ...TUNED, filter });
  const none = run('none');
  const post = run('post');
  const pre = run('pre');
  const has = (r: Retrieval) => r.final.some((page) => page.id === WEBHOOK.answer);
  const wrong = none.final.filter((page) => page.version !== WEBHOOK.version).length;
  const t = hybridStage('ai-hybrid-filter', L('A filter that comes too late', 'Một bộ lọc đến quá muộn'), ['app', 'vector', 'keyword', 'fusion', 'reranker']);
  t.phase(L('No filter', 'Không lọc'));
  t.local('app', { title: L('A customer on version 2 asks', 'Một khách hàng dùng phiên bản 2 hỏi'), detail: L('“Our server was down, do we lose the callbacks?” The documentation has a page for version 2 and one for version 3, and they say different things.', '“Our server was down, do we lose the callbacks?” Tài liệu có một trang cho phiên bản 2 và một trang cho phiên bản 3, và chúng nói khác nhau.') });
  t.hop('reranker', 'app', { status: 'error', title: say('{w} of {n} chunks belong to version 3', '{w} trên {n} chunk thuộc phiên bản 3', { w: wrong, n: none.final.length }), detail: L('Meaning and words fit both versions. No ranking can know which one this customer runs; only metadata can.', 'Ý nghĩa và từ ngữ khớp với cả hai phiên bản. Không cách xếp hạng nào biết khách này đang dùng bản nào; chỉ metadata biết.'), state: [promptPanel('prompt-none', none.final, WEBHOOK.answer)] });
  t.phase(L('Filter the results', 'Lọc kết quả'));
  t.hop('reranker', 'app', { status: has(post) ? 'success' : 'error', title: say('{n} of 5 chunks survive', 'Còn lại {n} trên 5 chunk', { n: post.final.length }), detail: L('The wrong versions are gone. But they had already taken the places of others, first among the candidates and then in the top 5, and the page for version 2 never got in.', 'Các phiên bản sai đã biến mất. Nhưng chúng đã kịp chiếm chỗ của trang khác, trước là trong số ứng viên rồi tới top 5, và trang của phiên bản 2 chưa bao giờ lọt vào.'), state: [promptPanel('prompt-post', post.final, WEBHOOK.answer)] });
  t.phase(L('Filter the search', 'Lọc ngay khi tìm'));
  t.hop('app', 'vector', { title: L('Search version 2 only', 'Chỉ tìm trong phiên bản 2'), detail: L('The condition is part of the query, so all candidates are usable.', 'Điều kiện là một phần của truy vấn, nên mọi ứng viên đều dùng được.'), state: [rankingPanel('vector-pre', 'vector', L('Vector search, version 2', 'Tìm kiếm vector, phiên bản 2'), pre.vector, WEBHOOK.answer)] });
  t.hop('app', 'keyword', { title: L('The same filter on the keyword index', 'Cùng bộ lọc trên keyword index'), detail: L('Both retrievers need it. One unfiltered list is enough to bring the other version back in.', 'Cả hai bên truy xuất đều cần nó. Chỉ một danh sách không lọc là đủ để đưa phiên bản kia trở lại.') });
  t.hop('vector', 'fusion', { title: L('Candidates by meaning', 'Ứng viên theo ý nghĩa'), detail: say('The page for version 2 is at place {p}.', 'Trang của phiên bản 2 nằm ở hạng {p}.', { p: placeOf(pre.vector, WEBHOOK.answer) ?? 0 }) });
  t.hop('fusion', 'reranker', { title: say('Read {n} pairs', 'Đọc {n} cặp', { n: pre.reranked.length }), detail: say('After fusion it is at place {p}, so a reranker that reads fewer would still miss it.', 'Sau khi hợp nhất nó nằm ở hạng {p}, nên một reranker đọc ít hơn vẫn sẽ bỏ sót.', { p: placeOf(pre.fused, WEBHOOK.answer) ?? 0 }) });
  t.hop('reranker', 'app', { status: has(pre) ? 'success' : 'error', title: L('Five chunks, all for version 2', 'Năm chunk, tất cả cho phiên bản 2'), detail: say('“{b}”', '“{b}”', { b: pageOf(WEBHOOK.answer)?.body ?? '' }), state: [promptPanel('prompt-pre', pre.final, WEBHOOK.answer)] });
  t.phase(undefined);
  return t.build(
    { ok: has(pre), code: has(pre) ? 'filtered' : 'lost', summary: L('A filter after the search can only remove. A filter in the search also makes room.', 'Bộ lọc đặt sau khi tìm chỉ có thể loại bỏ. Bộ lọc đặt trong lúc tìm còn tạo ra chỗ trống.') },
    { wrong, noneFound: has(none), postFound: has(post), postLeft: post.final.length, preFound: has(pre) },
  );
}
