import { createElement } from 'react';
import { theoryUnit, type BuildingContent, type UnitContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import type { OpsJob } from '../../ops/room/job';
import { OpsRoom } from '../../ops/room/OpsRoom';
import { heldBack, noNet } from './bad-release';
import { blackFriday, checkoutDown, fridayRelease, lostNode, onCallNight, silentCluster } from './jobs/challenges';
import { drillRange } from './jobs/drill-range';
import { firstPage } from './jobs/first-page';

const ID = 'devops.ops-room';

/** Every job is the same room and the same cluster with another job sheet. */
const room = (job: OpsJob): UnitContent => ({ kind: 'custom', component: (props) => createElement(OpsRoom, { ...props, job }) });

export const content: BuildingContent = {
  units: {
    [`${ID}.first-five-minutes`]: theoryUnit({
      en: () => import('./lessons/first-five-minutes.en'),
      vi: () => import('./lessons/first-five-minutes.vi'),
    }),
    [`${ID}.bad-release`]: {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A release that crashes at the start, twice. The first time the shop is configured the way it should be, the second time one setting is different. Every line and every number here comes from the same simulated cluster you will work on.',
        'Một bản phát hành crash ngay lúc khởi động, hai lần. Lần đầu, cửa hàng được cấu hình đúng như cần có; lần sau, chỉ một thiết lập khác đi. Mọi dòng chữ và con số ở đây đều đến từ chính cluster mô phỏng mà bạn sẽ làm việc.',
      ),
      scenarios: [
        {
          id: 'held-back',
          label: L('Rolling update, then undo', 'Rolling update, rồi undo'),
          description: L('The new pod never becomes ready, so the old ones stay. Customers notice nothing.', 'Pod mới không bao giờ sẵn sàng, nên các pod cũ ở lại. Khách không nhận ra gì.'),
          build: heldBack,
        },
        {
          id: 'no-net',
          label: L('Recreate: an outage', 'Recreate: ngừng dịch vụ'),
          description: L('The old pods are stopped before the new ones have proven anything.', 'Các pod cũ bị dừng trước khi pod mới chứng minh được điều gì.'),
          build: noNet,
        },
      ],
    },
    ...Object.fromEntries([firstPage, drillRange, fridayRelease, checkoutDown, lostNode, silentCluster, blackFriday, onCallNight].map((job) => [`${ID}.${job.id}`, room(job)])),
  },
};
