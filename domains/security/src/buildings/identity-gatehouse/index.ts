import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { codeFlow, craftedLink, stepUp } from './oauth-scenarios';
import { oidcClientLab } from './oidc-client-lab';
import { refundForbidden } from './refund-challenge';
import { requestAllowed, requestForbidden } from './scenarios';
import { stateMismatch } from './state-mismatch-challenge';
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
    'security.identity-gatehouse.oauth-oidc-primer': theoryUnit({
      en: () => import('./lessons/oauth-oidc-primer.en'),
      vi: () => import('./lessons/oauth-oidc-primer.vi'),
    }),
    'security.identity-gatehouse.login-code-flow': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'One login page, three situations. First a login with the authorization code flow and PKCE, where you can watch which values cross the browser and which do not. Then a crafted link against a server that matches redirect URIs by prefix: PKCE is on, and the account is lost anyway. Finally a refund, for which a valid token is not enough.',
        'Một trang đăng nhập, ba tình huống. Đầu tiên là một lần đăng nhập bằng luồng authorization code với PKCE, nơi bạn thấy giá trị nào đi qua trình duyệt và giá trị nào không. Sau đó là một link dựng sẵn nhắm vào server so khớp redirect URI theo tiền tố: PKCE đang bật mà tài khoản vẫn mất. Cuối cùng là một lần hoàn tiền, việc mà một token hợp lệ là chưa đủ.',
      ),
      scenarios: [
        { id: 'login', label: L('Code flow with PKCE', 'Luồng code với PKCE'), description: L('The code goes through the browser, the tokens never do.', 'Code đi qua trình duyệt, token thì không bao giờ.'), build: codeFlow },
        { id: 'crafted-link', label: L('A loose redirect URI rule', 'Luật redirect URI lỏng lẻo'), description: L('The attacker starts the login, so PKCE protects the attacker.', 'Kẻ tấn công bắt đầu lần đăng nhập, nên PKCE bảo vệ chính kẻ tấn công.'), build: () => craftedLink('prefix') },
        { id: 'step-up', label: L('Step-up for a refund', 'Step-up khi hoàn tiền'), description: L('The API asks for a passkey used in the last five minutes.', 'API đòi một passkey vừa được dùng trong năm phút gần nhất.'), build: stepUp },
      ],
    },
    'security.identity-gatehouse.oidc-client-hardening': { kind: 'lab', lab: oidcClientLab },
    'security.identity-gatehouse.login-state-mismatch': { kind: 'challenge', challenge: stateMismatch },
  },
};
