import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { hybridLab } from './hybrid-lab';
import { fuseAndRerank, lateFilter, nearMiss } from './hybrid-scenarios';
import { missingCodeChallenge } from './missing-code';
import { groundedAnswer, outsideKnowledgeBase } from './scenarios';
import { retrievalTuningLab, scrambledRetrievalChallenge } from './tuning';

export const content: BuildingContent = {
  units: {
    'ai.rag-archive.rag-primer': theoryUnit({
      en: () => import('./lessons/rag-primer.en'),
      vi: () => import('./lessons/rag-primer.vi'),
    }),
    'ai.rag-archive.rag-pipeline': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A docs assistant answers questions from a team’s engineering documentation. Follow one question through embedding, similarity search, prompt assembly and generation, then ask something the documentation does not cover and watch the pipeline decline to guess.',
        'Một trợ lý tài liệu trả lời câu hỏi dựa trên tài liệu kỹ thuật của một nhóm. Hãy theo một câu hỏi qua các bước embed, tìm kiếm tương đồng, lắp ráp prompt và sinh câu trả lời, rồi hỏi một điều mà tài liệu không đề cập và xem pipeline từ chối đoán mò.',
      ),
      scenarios: [
        {
          id: 'grounded-answer',
          label: L('Grounded answer', 'Câu trả lời có căn cứ'),
          description: L('Three chunks clear the threshold and the model answers from them with citations.', 'Ba chunk vượt ngưỡng và mô hình trả lời dựa trên chúng, kèm trích dẫn.'),
          build: groundedAnswer,
        },
        {
          id: 'outside-knowledge-base',
          label: L('Outside the knowledge base', 'Ngoài kho tri thức'),
          description: L('Every score falls below the threshold, no context is attached, and the assistant says it does not know.', 'Mọi điểm đều dưới ngưỡng, không ngữ cảnh nào được đính kèm, và trợ lý nói rằng nó không biết.'),
          build: outsideKnowledgeBase,
        },
      ],
    },
    'ai.rag-archive.retrieval-tuning': { kind: 'lab', lab: retrievalTuningLab },
    'ai.rag-archive.scrambled-retrieval': { kind: 'challenge', challenge: scrambledRetrievalChallenge },
    'ai.rag-archive.hybrid-search-primer': theoryUnit({
      en: () => import('./lessons/hybrid-search-primer.en'),
      vi: () => import('./lessons/hybrid-search-primer.vi'),
    }),
    'ai.rag-archive.fusion-and-rerank': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A merchant pastes an error code. Watch a vector index answer with five other codes, then follow the same question through BM25, rank fusion and a reranker, with the place of the right page after every stage. Last, see why a version filter at the end of the pipeline is too late.',
        'Một chủ cửa hàng dán một mã lỗi. Xem vector index trả lời bằng năm mã khác, rồi theo cùng câu hỏi đó qua BM25, bước hợp nhất thứ hạng và một reranker, kèm thứ hạng của trang đúng sau từng giai đoạn. Cuối cùng, xem vì sao bộ lọc phiên bản đặt ở cuối pipeline là quá muộn.',
      ),
      scenarios: [
        {
          id: 'near-miss',
          label: L('An error code by meaning', 'Tìm mã lỗi theo ý nghĩa'),
          description: L('Vector search alone returns five similar pages, and similar is wrong here.', 'Chỉ tìm bằng vector thì được năm trang tương tự, mà ở đây tương tự là sai.'),
          build: nearMiss,
        },
        {
          id: 'fuse-and-rerank',
          label: L('Fuse and rerank', 'Hợp nhất và rerank'),
          description: L('BM25 finds the page, the fusion keeps it, the reranker puts it first.', 'BM25 tìm ra trang, bước hợp nhất giữ nó lại, reranker đưa nó lên đầu.'),
          build: fuseAndRerank,
        },
        {
          id: 'late-filter',
          label: L('A filter that comes too late', 'Bộ lọc đến quá muộn'),
          description: L('No filter, a filter on the results, and a filter inside the search.', 'Không lọc, lọc trên kết quả, và lọc ngay trong lượt tìm.'),
          build: lateFilter,
        },
      ],
    },
    'ai.rag-archive.hybrid-tuning': { kind: 'lab', lab: hybridLab },
    'ai.rag-archive.missing-error-code': { kind: 'challenge', challenge: missingCodeChallenge },
  },
};
