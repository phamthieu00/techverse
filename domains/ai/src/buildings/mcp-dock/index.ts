import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { dockAndCall, olderServer, twoKindsOfError } from './scenarios';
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
  },
};
