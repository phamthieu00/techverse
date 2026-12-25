import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { relevanceLab } from './relevance-lab';
import { notYetVisible, textToRanking, twoAnalyzers } from './search-scenarios';
import { staleAfterSwap } from './stale-after-swap';

export const content: BuildingContent = {
  units: {
    'backend.search-hall.full-text-primer': theoryUnit({
      en: () => import('./lessons/full-text-primer.en'),
      vi: () => import('./lessons/full-text-primer.vi'),
    }),
    'backend.search-hall.text-to-hits': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Four products with Vietnamese titles in one small index. The terms, posting lists and scores are really computed, with the BM25 formula of Lucene. The first run finds and ranks. In the second, the query is analyzed differently from the titles. The third saves a product and searches for it at once. Watch what the **analyzer** makes of the text.',
        'Bốn sản phẩm có tiêu đề tiếng Việt trong một index nhỏ. Các term, danh sách posting và điểm số đều được tính thật, bằng công thức BM25 của Lucene. Lần chạy đầu tìm và xếp hạng. Ở lần thứ hai, truy vấn được phân tích khác với tiêu đề. Lần thứ ba lưu một sản phẩm rồi tìm nó ngay. Hãy theo dõi **analyzer** biến văn bản thành gì.',
      ),
      scenarios: [
        {
          id: 'ranking',
          label: L('Find and rank', 'Tìm và xếp hạng'),
          description: L('Text becomes terms, terms lead to documents, and BM25 puts them in order.', 'Văn bản thành term, term dẫn tới tài liệu, và BM25 xếp thứ tự.'),
          build: textToRanking,
        },
        {
          id: 'mismatch',
          label: L('Two analyzers', 'Hai analyzer'),
          description: L('The index has no diacritics, the query has them: zero hits and no error.', 'Index không có dấu, truy vấn thì có: không kết quả nào và cũng không lỗi.'),
          build: twoAnalyzers,
        },
        {
          id: 'refresh',
          label: L('Before the refresh', 'Trước khi refresh'),
          description: L('A read by id finds the new product, a search does not, until the next refresh.', 'Đọc theo id thấy sản phẩm mới, tìm kiếm thì không, cho tới lần refresh kế tiếp.'),
          build: notYetVisible,
        },
      ],
    },
    'backend.search-hall.relevant-results': { kind: 'lab', lab: relevanceLab },
    'backend.search-hall.stale-after-swap': { kind: 'challenge', challenge: staleAfterSwap },
  },
};
