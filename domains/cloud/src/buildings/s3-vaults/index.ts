import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { driftScenario, lockedScenario, loopScenario } from './copy-scenarios';
import { expiredLinksChallenge } from './expired-links-challenge';
import { lifecycleLab } from './lifecycle-lab';
import { abandonedUploadScenario, multipartScenario, versionedDeleteScenario } from './scenarios';
import { secondVaultLab } from './second-vault-lab';
import { staleCatalogueChallenge } from './stale-catalogue-challenge';

export const content: BuildingContent = {
  units: {
    'cloud.s3-vaults.s3-primer': theoryUnit({
      en: () => import('./lessons/s3-primer.en'),
      vi: () => import('./lessons/s3-primer.vi'),
    }),
    'cloud.s3-vaults.inside-the-vault': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Watch what S3 actually stores. First, two writes and a DELETE on a versioned bucket: the delete adds a marker, frees nothing, and can be undone. Then a browser uploads a video in three parts through presigned URLs, after a CORS preflight, and S3 assembles them. Finally, the same upload is abandoned halfway: no object appears, the parts are billed anyway, and only a lifecycle rule clears them.',
        'Hãy xem S3 thật sự lưu những gì. Đầu tiên, hai lần ghi và một DELETE trên bucket có versioning: lệnh xoá thêm một marker, không giải phóng gì, và có thể hoàn tác. Sau đó trình duyệt upload một video thành ba part qua URL ký trước, sau một CORS preflight, và S3 ghép chúng lại. Cuối cùng, cùng upload đó bị bỏ dở giữa chừng: không object nào xuất hiện, các part vẫn bị tính tiền, và chỉ lifecycle rule mới dọn được chúng.',
      ),
      scenarios: [
        { id: 'versioned-delete', label: L('DELETE on a versioned bucket', 'DELETE trên bucket có versioning'), description: L('Versions, a delete marker, a 404 for data that is still billed, and the undelete.', 'Các version, một delete marker, một lỗi 404 cho dữ liệu vẫn bị tính tiền, và cách khôi phục.'), build: versionedDeleteScenario },
        { id: 'browser-multipart', label: L('Browser multipart upload', 'Multipart upload từ trình duyệt'), description: L('CreateMultipartUpload, presigned parts, a CORS preflight that exposes ETag, and CompleteMultipartUpload.', 'CreateMultipartUpload, các part ký trước, một CORS preflight để lộ ETag, và CompleteMultipartUpload.'), build: multipartScenario },
        { id: 'abandoned-upload', label: L('An abandoned upload', 'Một upload bị bỏ dở'), description: L('Two parts, a closed tab, invisible storage and AbortIncompleteMultipartUpload a week later.', 'Hai part, một tab bị đóng, dung lượng vô hình và AbortIncompleteMultipartUpload một tuần sau.'), build: abandonedUploadScenario },
      ],
    },
    'cloud.s3-vaults.lifecycle-ledger': { kind: 'lab', lab: lifecycleLab },
    'cloud.s3-vaults.expired-links': { kind: 'challenge', challenge: expiredLinksChallenge },
    'cloud.s3-vaults.copies-and-locks': theoryUnit({
      en: () => import('./lessons/copies-and-locks.en'),
      vi: () => import('./lessons/copies-and-locks.vi'),
    }),
    'cloud.s3-vaults.after-the-put': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'S3 has answered 200. What happens next? Follow a replication rule that copies one object, skips the next and keeps a delete to itself. Watch an attacker with administrator rights fail against a locked version. Then see one uploaded photo start a function that starts itself.',
        'S3 đã trả lời 200. Chuyện gì xảy ra tiếp theo? Hãy theo một quy tắc replication chép object này, bỏ qua object kia và giữ lệnh xoá cho riêng mình. Xem một kẻ tấn công có quyền quản trị thất bại trước một version bị khoá. Rồi xem một tấm ảnh tải lên khởi chạy một function tự khởi chạy chính nó.',
      ),
      scenarios: [
        { id: 'replica-drift', label: L('A copy that drifts', 'Bản sao lệch dần'), description: L('A plain PUT, an encrypted PUT and a DELETE under one replication rule.', 'Một PUT thường, một PUT có mã hoá và một DELETE dưới cùng một quy tắc replication.'), build: driftScenario },
        { id: 'locked-version', label: L('A locked version', 'Một version bị khoá'), description: L('Delete by name, delete by version, and the way back.', 'Xoá theo tên, xoá theo version, và đường quay lại.'), build: lockedScenario },
        { id: 'event-loop', label: L('A function that wakes itself', 'Function tự đánh thức mình'), description: L('One photo, one bucket, about sixteen invocations.', 'Một tấm ảnh, một bucket, khoảng mười sáu lần gọi.'), build: loopScenario },
      ],
    },
    'cloud.s3-vaults.second-vault': { kind: 'lab', lab: secondVaultLab },
    'cloud.s3-vaults.stale-catalogue': { kind: 'challenge', challenge: staleCatalogueChallenge },
  },
};
