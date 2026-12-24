import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { intermediateRotation } from './rotation-challenge';
import { rotationPolicyLab } from './rotation-lab';
import { acceptedCall, forbiddenCall, revokedCall } from './scenarios';

export const content: BuildingContent = {
  units: {
    'security.tls-chamber.pki-operations-primer': theoryUnit({
      en: () => import('./lessons/pki-operations-primer.en'),
      vi: () => import('./lessons/pki-operations-primer.vi'),
    }),
    'security.tls-chamber.client-cert-checks': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Inside a cluster, `orders` calls `payments-api` over mutual TLS. The handshake hands the server a client certificate; this is what the server then does with it, in order: build a chain to the root it trusts, check dates and key usage, look the serial up on the CRL, and only then decide whether this identity may call this route. Three callers, three different outcomes.',
        'Trong một cluster, `orders` gọi `payments-api` qua mutual TLS. Bắt tay trao cho server một chứng chỉ client; đây là những gì server làm với nó sau đó, theo thứ tự: dựng chuỗi tới root mà nó tin, kiểm tra thời hạn và mục đích sử dụng khoá, tra serial trong CRL, và chỉ khi đó mới quyết định danh tính này có được gọi route này hay không. Ba bên gọi, ba kết quả khác nhau.',
      ),
      scenarios: [
        {
          id: 'accepted',
          label: L('orders: 201', 'orders: 201'),
          description: L('A 24-hour certificate from the current intermediate, an allowed SPIFFE ID.', 'Một chứng chỉ 24 giờ từ chứng chỉ trung gian hiện hành, một SPIFFE ID được phép.'),
          build: acceptedCall,
        },
        {
          id: 'revoked',
          label: L('A leaked key: alert 42', 'Một khoá bị lộ: alert 42'),
          description: L('Valid in every respect except that its serial is on the CRL.', 'Hợp lệ về mọi mặt, trừ việc serial của nó nằm trong CRL.'),
          build: revokedCall,
        },
        {
          id: 'forbidden',
          label: L('reports: 403', 'reports: 403'),
          description: L('A genuine certificate from the same CA, for a service that may not charge cards.', 'Một chứng chỉ thật từ cùng CA, cho một dịch vụ không được phép trừ tiền thẻ.'),
          build: forbiddenCall,
        },
      ],
    },
    'security.tls-chamber.rotation-policy': { kind: 'lab', lab: rotationPolicyLab },
    'security.tls-chamber.intermediate-rotation': { kind: 'challenge', challenge: intermediateRotation },
  },
};
