import { L } from '@techverse/i18n';
import type { Plan } from '../../model/plan';
import { file, type ConfigFile } from '../file';
import { count } from '../net';

/** The index of the catalogue. OpenSearch is told the same on both sides. */
export function index(plan: Plan): ConfigFile {
  const nodes = count(plan, 'search');
  const primaries = Math.min(12, nodes);
  const copies = nodes > 1 ? 1 : 0;
  const text = JSON.stringify(
    {
      settings: {
        index: { number_of_shards: primaries, number_of_replicas: copies, refresh_interval: '5s' },
        analysis: { analyzer: { product_text: { type: 'custom', tokenizer: 'standard', filter: ['lowercase', 'asciifolding'] } } },
      },
      mappings: {
        dynamic: 'strict',
        properties: {
          name: { type: 'text', analyzer: 'product_text', fields: { raw: { type: 'keyword' } } },
          description: { type: 'text', analyzer: 'product_text' },
          category: { type: 'keyword' },
          price: { type: 'scaled_float', scaling_factor: 100 },
          in_stock: { type: 'boolean' },
          updated_at: { type: 'date' },
        },
      },
    },
    null,
    2,
  );
  return file('search/products-v1.json', 'json', text, [
    ['number_of_shards', L(`The index is cut into ${primaries === 1 ? 'one piece' : `${primaries} pieces, so that the nodes share the work`}. This cannot be changed later without building a new index.`, `Chỉ mục được chia thành ${primaries} phần${primaries > 1 ? ' để các node cùng làm' : ''}. Sau này muốn đổi phải dựng chỉ mục mới.`)],
    [
      'number_of_replicas',
      copies > 0
        ? L('Every piece has one copy on another node. It answers searches, too, and takes over when a node fails.', 'Mỗi phần có một bản sao trên node khác. Bản sao cũng trả lời tìm kiếm, và thay thế khi node hỏng.')
        : L('No copy, because there is only one node. If it fails, there is no search until the index has been built again.', 'Không có bản sao vì chỉ có một node. Node hỏng thì không tìm kiếm được cho tới khi dựng lại chỉ mục.'),
    ],
    ['refresh_interval', L('A changed product shows up in the search after five seconds. The default of one second costs more work.', 'Sản phẩm vừa sửa sẽ hiện trong tìm kiếm sau năm giây. Mặc định là một giây, tốn sức hơn.')],
    ['"dynamic"', L('A field nobody has planned is refused instead of being guessed.', 'Trường nào chưa khai báo thì bị từ chối, không để máy tự đoán.')],
    ['"asciifolding"', L('Somebody who types "den long" also finds "đèn lồng".', 'Khách gõ "den long" vẫn tìm ra "đèn lồng".')],
  ]);
}
