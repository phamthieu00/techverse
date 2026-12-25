import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { endOfCampaign } from './dangling-scenarios';
import { forgottenServer } from './forgotten-challenge';
import { retireInOrderLab } from './retire-lab';
import { scanAsInstalled, scanHardened } from './scenarios';
import { shrinkSurfaceLab } from './surface-lab';
import { cameBack } from './takeover-challenge';

export const content: BuildingContent = {
  units: {
    'hacking.scout-tower.recon-primer': theoryUnit({
      en: () => import('./lessons/recon-primer.en'),
      vi: () => import('./lessons/recon-primer.vi'),
    }),
    'hacking.scout-tower.port-scan': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'An authorised tester scans the public address of the Paperboat shop. Watch what one SYN brings back from a port that is open, from one that is closed and from one the firewall drops, and then what the open services say about themselves. The second scenario repeats the scan after the owner has cleaned up.',
        'Một người kiểm thử được phép quét địa chỉ công khai của cửa hàng Paperboat. Hãy xem một gói SYN mang về điều gì từ một cổng đang mở, một cổng đóng và một cổng bị tường lửa bỏ gói, rồi xem các dịch vụ đang mở tự khai những gì về mình. Kịch bản thứ hai lặp lại lần quét sau khi chủ máy đã dọn dẹp.',
      ),
      scenarios: [
        {
          id: 'as-installed',
          label: L('As installed: four open doors', 'Vừa cài xong: bốn cánh cửa mở'),
          description: L('SSH, the shop and an unprotected Redis answer strangers. One port is closed because the application is bound to loopback, one is filtered by the only firewall rule.', 'SSH, cửa hàng và một Redis không được bảo vệ đều trả lời người lạ. Một cổng closed vì ứng dụng gắn vào loopback, một cổng filtered nhờ quy tắc tường lửa duy nhất.'),
          build: scanAsInstalled,
        },
        {
          id: 'hardened',
          label: L('Hardened: only the shop answers', 'Đã gia cố: chỉ cửa hàng trả lời'),
          description: L('The firewall drops by default, Redis and Postgres listen on loopback, SSH on the lab address. The scan is still possible, and it now leaves a trace.', 'Tường lửa mặc định bỏ gói, Redis và Postgres lắng nghe trên loopback, SSH trên địa chỉ lab. Vẫn quét được, nhưng giờ lần quét để lại dấu vết.'),
          build: scanHardened,
        },
      ],
    },
    'hacking.scout-tower.shrink-surface': { kind: 'lab', lab: shrinkSurfaceLab },
    'hacking.scout-tower.forgotten-server': { kind: 'challenge', challenge: forgottenServer },
    'hacking.scout-tower.dangling-dns-primer': theoryUnit({
      en: () => import('./lessons/dangling-dns-primer.en'),
      vi: () => import('./lessons/dangling-dns-primer.vi'),
    }),
    'hacking.scout-tower.name-left-behind': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A campaign is over, and its page at a hosting provider has to go. Watch who answers for the name afterwards, who can get a certificate for it, and what the browser of a customer sends there. Only the order of two steps and one TXT record differ between the scenarios.',
        'Một chiến dịch đã kết thúc, và trang của nó ở nhà cung cấp hosting phải bị gỡ. Hãy xem sau đó ai trả lời thay cho cái tên, ai xin được chứng chỉ cho nó, và trình duyệt của khách gửi gì tới đó. Giữa các kịch bản chỉ khác thứ tự của hai bước và một bản ghi TXT.',
      ),
      scenarios: [
        {
          id: 'orderly',
          label: L('The record goes first', 'Xoá bản ghi trước'),
          description: L('Record, wait, resource. A stranger still gets the site name, and it is worth nothing.', 'Bản ghi, chờ, rồi tài nguyên. Người lạ vẫn lấy được tên site, nhưng nó chẳng đáng gì.'),
          build: () => endOfCampaign('orderly'),
        },
        {
          id: 'dangling',
          label: L('The record is forgotten', 'Bản ghi bị bỏ quên'),
          description: L('The site is deleted, the CNAME stays. Page, certificate and session cookie end up with somebody else.', 'Site bị xoá, CNAME còn lại. Trang, chứng chỉ và session cookie rơi vào tay người khác.'),
          build: () => endOfCampaign('dangling'),
        },
        {
          id: 'verified',
          label: L('Forgotten, but verified', 'Bị quên, nhưng đã xác minh'),
          description: L('The same mistake at a provider that asks for proof of ownership.', 'Vẫn sai sót đó, ở một nhà cung cấp đòi bằng chứng sở hữu.'),
          build: () => endOfCampaign('verified'),
        },
      ],
    },
    'hacking.scout-tower.retire-in-order': { kind: 'lab', lab: retireInOrderLab },
    'hacking.scout-tower.name-that-came-back': { kind: 'challenge', challenge: cameBack },
  },
};
