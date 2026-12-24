import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { forgottenServer } from './forgotten-challenge';
import { scanAsInstalled, scanHardened } from './scenarios';
import { shrinkSurfaceLab } from './surface-lab';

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
  },
};
