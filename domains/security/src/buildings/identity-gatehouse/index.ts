import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { refundForbidden } from './refund-challenge';
import { requestAllowed, requestForbidden } from './scenarios';
import { tokenVerifierLab } from './token-lab';

export const content: BuildingContent = {
  units: {
    'security.identity-gatehouse.authn-authz-primer': theoryUnit({
      en: () => import('./lessons/authn-authz-primer.en'),
      vi: () => import('./lessons/authn-authz-primer.vi'),
    }),
    'security.identity-gatehouse.request-gate': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'An API gateway in front of an orders service, with an authentication step that verifies JWTs and a policy engine that decides by role. Follow one HTTPS request through TLS, authentication and authorization, then send the same valid token to an action its role does not grant.',
        'Một API gateway đứng trước service đơn hàng, cùng một bước xác thực kiểm tra JWT và một policy engine quyết định theo vai trò. Hãy theo một yêu cầu HTTPS đi qua TLS, xác thực và phân quyền, sau đó dùng chính token hợp lệ ấy cho một hành động mà vai trò của nó không được cấp.',
      ),
      scenarios: [
        {
          id: 'allowed',
          label: L('Role grants the action: 200 OK', 'Vai trò cho phép hành động: 200 OK'),
          description: L(
            'The token is verified, the role support grants orders:read, and the service returns order 1042.',
            'Token được xác minh, vai trò support có quyền orders:read, và service trả về đơn hàng 1042.',
          ),
          build: requestAllowed,
        },
        {
          id: 'forbidden',
          label: L('Valid token, missing permission: 403', 'Token hợp lệ nhưng thiếu quyền: 403'),
          description: L(
            'The same caller asks for a refund. Authentication passes, the policy denies orders:refund, and the gateway answers 403 without calling the service.',
            'Vẫn người gọi ấy yêu cầu hoàn tiền. Xác thực vẫn qua, chính sách từ chối orders:refund, và gateway trả về 403 mà không gọi tới service.',
          ),
          build: requestForbidden,
        },
      ],
    },
    'security.identity-gatehouse.token-verifier': { kind: 'lab', lab: tokenVerifierLab },
    'security.identity-gatehouse.refund-forbidden': { kind: 'challenge', challenge: refundForbidden },
  },
};
