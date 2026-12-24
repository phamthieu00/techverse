import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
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
  },
};
