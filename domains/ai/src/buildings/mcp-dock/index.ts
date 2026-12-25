import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { borrowedTokenChallenge } from './borrowed-token';
import { dockAndCall, olderServer, twoKindsOfError } from './scenarios';
import { serverLab } from './server-lab';
import { confusedDeputy, findingTheDoor, resultsForAReader } from './server-scenarios';
import { silentExportChallenge } from './silent-export';
import { trustLab } from './trust-lab';

export const content: BuildingContent = {
  units: {
    'ai.mcp-dock.mcp-primer': theoryUnit({
      en: () => import('./lessons/mcp-primer.en'),
      vi: () => import('./lessons/mcp-primer.vi'),
    }),
    'ai.mcp-dock.protocol-session': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Follow the actual JSON-RPC messages between a host’s MCP clients and their servers. Open the packet of any step to read its fields. First a host docks two servers under the current revision (2026-07-28) and the model calls a tool. Then a client meets an older server and falls back to the `initialize` handshake. Finally the same bad argument is reported in two ways, and only one of them lets the model recover.',
        'Theo dõi chính các message JSON-RPC giữa những MCP client của một host và các server của chúng. Mở gói tin ở bước bất kỳ để đọc từng trường. Đầu tiên, một host cập bến hai server theo phiên bản hiện hành (2026-07-28) và mô hình gọi một tool. Sau đó một client gặp server đời cũ và lùi về bước bắt tay `initialize`. Cuối cùng, cùng một tham số sai được báo theo hai cách, và chỉ một cách giúp mô hình tự sửa được.',
      ),
      scenarios: [
        {
          id: 'dock',
          label: L('Discover, list, call', 'Discover, list, call'),
          description: L('Two servers, one client each, and who chooses what.', 'Hai server, mỗi server một client, và ai được chọn cái gì.'),
          build: dockAndCall,
        },
        {
          id: 'older-server',
          label: L('An older server', 'Server đời cũ'),
          description: L('A probe, a fallback and the initialize handshake.', 'Thăm dò, lùi lại và bước bắt tay initialize.'),
          build: olderServer,
        },
        {
          id: 'two-errors',
          label: L('Two kinds of error', 'Hai loại lỗi'),
          description: L('A JSON-RPC error versus a result with isError: true.', 'Một lỗi JSON-RPC so với một kết quả có isError: true.'),
          build: twoKindsOfError,
        },
      ],
    },
    'ai.mcp-dock.trust-policy': { kind: 'lab', lab: trustLab },
    'ai.mcp-dock.silent-export': { kind: 'challenge', challenge: silentExportChallenge },
    'ai.mcp-dock.server-primer': theoryUnit({
      en: () => import('./lessons/server-primer.en'),
      vi: () => import('./lessons/server-primer.vi'),
    }),
    'ai.mcp-dock.remote-server': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three views of a remote MCP server. First a client that knows only an address finds the login and gets a token made for this one server. Then a proxy is talked into using its good name for an attacker. Finally one long list shows what a tool result looks like from the side of the model.',
        'Ba góc nhìn về một MCP server từ xa. Đầu tiên, một client chỉ biết địa chỉ tự tìm ra nơi đăng nhập và nhận một token dành riêng cho server này. Sau đó, một proxy bị lừa dùng uy tín của mình cho kẻ tấn công. Cuối cùng, một danh sách dài cho thấy kết quả tool trông ra sao từ phía mô hình.',
      ),
      scenarios: [
        {
          id: 'door',
          label: L('Finding the login', 'Tìm nơi đăng nhập'),
          description: L('401, metadata, a token with an audience, and a scope added later.', '401, metadata, một token có audience, và một scope được thêm sau.'),
          build: findingTheDoor,
        },
        {
          id: 'deputy',
          label: L('The confused deputy', 'Confused deputy'),
          description: L('A remembered consent opens the door for a stranger.', 'Một sự đồng ý được ghi nhớ mở cửa cho người lạ.'),
          build: confusedDeputy,
        },
        {
          id: 'results',
          label: L('Results a model can use', 'Kết quả mà mô hình dùng được'),
          description: L('A list that is cut, pages with a cursor, and two error texts.', 'Một danh sách bị cắt, các trang có con trỏ, và hai cách viết lỗi.'),
          build: resultsForAReader,
        },
      ],
    },
    'ai.mcp-dock.server-design': { kind: 'lab', lab: serverLab },
    'ai.mcp-dock.borrowed-token': { kind: 'challenge', challenge: borrowedTokenChallenge },
  },
};
