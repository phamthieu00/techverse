import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { expiredLinksChallenge } from './expired-links-challenge';
import { lifecycleLab } from './lifecycle-lab';
import { abandonedUploadScenario, multipartScenario, versionedDeleteScenario } from './scenarios';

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
  },
};
