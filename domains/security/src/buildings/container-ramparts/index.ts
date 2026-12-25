import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { hardeningLab } from './hardening-lab';
import { paperPolicyChallenge } from './paper-policy-challenge';
import { releaseLab } from './release-lab';
import { podAdmission, signedImage, stolenToken } from './scenarios';
import { strangerPod } from './stranger-pod-challenge';
import { libraryDay, poisonedAction, releaseWithPapers } from './supply-chain-scenarios';

export const content: BuildingContent = {
  units: {
    'security.container-ramparts.blast-radius-primer': theoryUnit({
      en: () => import('./lessons/blast-radius-primer.en'),
      vi: () => import('./lessons/blast-radius-primer.vi'),
    }),
    'security.container-ramparts.three-gates': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three questions about one container, the public storefront of a shop. Is its pod allowed to **exist** as it is written? What can its service-account token **do** once somebody has stolen it? And is the image really the one you **built**? Each run starts with the usual setting and tightens it step by step, and each refusal is computed from the rule on the screen.',
        'Ba câu hỏi về một container, storefront công khai của một cửa hàng. Pod của nó có được phép **tồn tại** đúng như đã viết không? Token service account của nó **làm được gì** một khi đã bị đánh cắp? Và image có thật là thứ bạn đã **build** không? Mỗi lượt bắt đầu bằng thiết lập thường gặp rồi siết lại từng bước, và mỗi lần từ chối đều được tính ra từ chính quy tắc trên màn hình.',
      ),
      scenarios: [
        {
          id: 'admission',
          label: L('The pod: admission and kubelet', 'Pod: admission và kubelet'),
          description: L('Warn before enforce, a Deployment without pods, a root image, a user without a number, and a read-only disk.', 'Warn trước enforce, một Deployment không có pod, một image chạy root, một user không có số, và một ổ đĩa chỉ đọc.'),
          build: podAdmission,
        },
        {
          id: 'token',
          label: L('The token: RBAC', 'Token: RBAC'),
          description: L('The same stolen token with a wildcard Role, a read-only Role, a scoped Role, and no token at all.', 'Cùng một token bị đánh cắp với Role dùng wildcard, Role chỉ đọc, Role có phạm vi hẹp, và khi không có token nào.'),
          build: stolenToken,
        },
        {
          id: 'signature',
          label: L('The image: tag, digest, signer', 'Image: tag, digest, bên ký'),
          description: L('Keyless signing, a moved tag, a valid signature from the wrong workflow, and what a signature does not say.', 'Ký keyless, một tag bị dời, một chữ ký hợp lệ từ sai workflow, và điều mà chữ ký không nói.'),
          build: signedImage,
        },
      ],
    },
    'security.container-ramparts.harden-namespace': { kind: 'lab', lab: hardeningLab },
    'security.container-ramparts.paper-policy': { kind: 'challenge', challenge: paperPolicyChallenge },
    'security.container-ramparts.supply-chain-primer': theoryUnit({
      en: () => import('./lessons/supply-chain-primer.en'),
      vi: () => import('./lessons/supply-chain-primer.vi'),
    }),
    'security.container-ramparts.papers-of-an-image': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three days in the life of a release. A build in which every name means exactly one content, and which collects its papers on the way. The same build on the day a foreign action is **taken over**, with papers that are all correct. And the afternoon on which somebody asks which images contain a certain library.',
        'Ba ngày trong đời một bản phát hành. Một lần build mà mỗi cái tên chỉ mang đúng một nội dung, và gom đủ giấy tờ trên đường đi. Vẫn lần build đó vào ngày một action của người khác **bị chiếm**, với giấy tờ đều đúng cả. Và buổi chiều có người hỏi image nào chứa một thư viện nọ.',
      ),
      scenarios: [
        { id: 'papers', label: L('A release and its papers', 'Bản phát hành và giấy tờ'), description: L('Pinned inputs, a digest, a signature, provenance, an SBOM, and the check at admission.', 'Đầu vào được ghim, digest, chữ ký, provenance, SBOM, và bước kiểm tra lúc admission.'), build: releaseWithPapers },
        { id: 'poisoned', label: L('Correctly signed, and poisoned', 'Ký đúng, và bị đầu độc'), description: L('The tag of an action moves, and every check after the build says yes.', 'Tag của một action bị dời, và mọi bước kiểm tra sau khi build đều gật đầu.'), build: poisonedAction },
        { id: 'library', label: L('Where does this library run?', 'Thư viện này đang chạy ở đâu?'), description: L('Lockfiles find one image, the SBOMs of the running digests find three.', 'Lockfile tìm ra một image, SBOM của các digest đang chạy tìm ra ba.'), build: libraryDay },
      ],
    },
    'security.container-ramparts.release-quarter': { kind: 'lab', lab: releaseLab },
    'security.container-ramparts.stranger-pod': { kind: 'challenge', challenge: strangerPod },
  },
};
