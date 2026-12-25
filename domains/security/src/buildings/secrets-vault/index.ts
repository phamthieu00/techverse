import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { sealedVaultLab } from './lease-lab';
import { sealedNight, transitRotation, wrappedHandover } from './lease-scenarios';
import { leakedKeyChallenge } from './leak-challenge';
import { lostLogin } from './lost-login-challenge';
import { dualCredentialLab } from './rotation-lab';
import { dynamicCredentials, secretKms, secretPlaintext } from './scenarios';

export const content: BuildingContent = {
  units: {
    'security.secrets-vault.secrets-primer': theoryUnit({
      en: () => import('./lessons/secrets-primer.en'),
      vi: () => import('./lessons/secrets-primer.vi'),
    }),
    'security.secrets-vault.secret-paths': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Two journeys of a secret. In the first, a pod has no password to start from: it proves its identity to Vault with its service-account token and gets a Postgres user created just for it, which Vault drops when the lease ends. In the other two, an operator stores a password as a Kubernetes Secret, and you follow it into etcd, first with no encryption at rest and then with the `KMS v2` provider.',
        'Hai hành trình của một secret. Ở hành trình thứ nhất, pod không có mật khẩu nào để bắt đầu: nó chứng minh danh tính với Vault bằng token service account và nhận một user Postgres được tạo riêng cho nó, user này bị Vault xoá khi lease kết thúc. Ở hai hành trình còn lại, người vận hành lưu một mật khẩu dưới dạng Kubernetes Secret, và bạn theo nó vào etcd, trước tiên là khi không mã hoá lúc lưu trữ, sau đó là với provider `KMS v2`.',
      ),
      scenarios: [
        {
          id: 'dynamic',
          label: L('Vault: a user per lease', 'Vault: mỗi lease một user'),
          description: L('Kubernetes auth, a dynamic database credential, renewal up to max_ttl, and revocation.', 'Kubernetes auth, một thông tin xác thực database động, gia hạn tới max_ttl, và thu hồi.'),
          build: dynamicCredentials,
        },
        {
          id: 'plaintext',
          label: L('A Secret in etcd: plaintext', 'Secret trong etcd: văn bản rõ'),
          description: L('base64 in the API, the password in clear bytes in etcd and in every snapshot.', 'base64 trong API, mật khẩu ở dạng byte rõ trong etcd và trong mọi snapshot.'),
          build: secretPlaintext,
        },
        {
          id: 'kms',
          label: L('A Secret in etcd: KMS v2', 'Secret trong etcd: KMS v2'),
          description: L('Envelope encryption: a local data key, wrapped by a key-encryption key that stays in the KMS.', 'Envelope encryption: một data key tại chỗ, được bọc bởi khoá mã hoá khoá nằm yên trong KMS.'),
          build: secretKms,
        },
      ],
    },
    'security.secrets-vault.dual-credential-rotation': { kind: 'lab', lab: dualCredentialLab },
    'security.secrets-vault.leaked-key-in-image': { kind: 'challenge', challenge: leakedKeyChallenge },
    'security.secrets-vault.dynamic-secrets-primer': theoryUnit({
      en: () => import('./lessons/dynamic-secrets-primer.en'),
      vi: () => import('./lessons/dynamic-secrets-primer.vi'),
    }),
    'security.secrets-vault.vault-nights': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'What Vault does when things do not go as planned. A first secret is handed over in a wrapper, and somebody else opens it. A reboot leaves Vault sealed for four hours, and two applications find out how much time they had left. An encryption key is replaced under a table full of data without anybody ever seeing it.',
        'Vault làm gì khi mọi chuyện không theo kế hoạch. Một secret đầu tiên được giao trong lớp bọc, và kẻ khác mở nó. Một lần khởi động lại khiến Vault bị niêm phong bốn giờ, và hai ứng dụng biết được mình còn lại bao nhiêu thời gian. Một khoá mã hoá được thay dưới một bảng đầy dữ liệu mà không ai từng nhìn thấy khoá.',
      ),
      scenarios: [
        { id: 'wrapped', label: L('A wrapper opened by the wrong hands', 'Lớp bọc bị mở bởi nhầm người'), description: L('Response wrapping does not stop the thief. It tells you about him.', 'Response wrapping không chặn kẻ trộm. Nó cho bạn biết về hắn.'), build: wrappedHandover },
        { id: 'sealed', label: L('Four hours sealed', 'Bốn giờ bị niêm phong'), description: L('Who keeps working while Vault cannot answer, and who does not.', 'Ai vẫn chạy khi Vault không trả lời được, và ai thì không.'), build: sealedNight },
        { id: 'transit', label: L('Transit: rotate a key under live data', 'Transit: thay khoá dưới dữ liệu đang dùng'), description: L('Encrypt, rotate, rewrap, and close the old version.', 'Mã hoá, xoay vòng, rewrap, rồi khép phiên bản cũ.'), build: transitRotation },
      ],
    },
    'security.secrets-vault.survive-sealed-vault': { kind: 'lab', lab: sealedVaultLab },
    'security.secrets-vault.lost-login': { kind: 'challenge', challenge: lostLogin },
  },
};
