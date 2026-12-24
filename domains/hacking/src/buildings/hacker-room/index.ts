import { createElement } from 'react';
import { theoryUnit, type BuildingContent, type UnitContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { brokenChain, repairedChain } from './chain';
import { climbToRoot } from './jobs/climb-to-root';
import { firstContact } from './jobs/first-contact';
import { missingSlash } from './jobs/missing-slash';
import { nightShift } from './jobs/night-shift';
import type { Job } from './jobs/types';
import { weakPassword } from './jobs/weak-password';
import { HackerRoom } from './room/HackerRoom';

const ID = 'hacking.hacker-room';

/** Every job is the same room with another job sheet. */
const room = (job: Job): UnitContent => ({ kind: 'custom', component: (props) => createElement(HackerRoom, { ...props, job }) });

export const content: BuildingContent = {
  units: {
    [`${ID}.rules-of-engagement`]: theoryUnit({
      en: () => import('./lessons/rules-of-engagement.en'),
      vi: () => import('./lessons/rules-of-engagement.vi'),
    }),
    [`${ID}.the-whole-chain`]: {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Each job in this room is one link. Put together they are one intrusion: a port scan in the evening, root on the backup server a little later. Every line of output here comes from the same simulated machines you will work on.',
        'Mỗi nhiệm vụ trong phòng này là một mắt xích. Ghép lại, chúng là một cuộc xâm nhập: buổi tối quét cổng, ít lâu sau đã là root trên máy sao lưu. Mọi dòng đầu ra ở đây đều đến từ chính những máy mô phỏng mà bạn sẽ làm việc.',
      ),
      scenarios: [
        {
          id: 'as-found',
          label: L('As found: five open links', 'Như lúc tìm thấy: năm mắt xích hở'),
          description: L('No single mistake is dramatic. Each one hands the intruder what they need for the next.', 'Không sai lầm nào nghiêm trọng khi đứng riêng. Mỗi cái trao cho kẻ xâm nhập đúng thứ cần cho bước sau.'),
          build: brokenChain,
        },
        {
          id: 'repaired',
          label: L('Repaired: one control at each link', 'Đã vá: mỗi mắt xích một biện pháp chặn'),
          description: L('The same attempts again. Where one control has already stopped the intruder, the next is tested as if it had not.', 'Vẫn những lần thử đó. Ở chỗ một biện pháp đã chặn được, biện pháp kế tiếp vẫn được thử như thể nó chưa chặn.'),
          build: repairedChain,
        },
      ],
    },
    [`${ID}.first-contact`]: room(firstContact),
    [`${ID}.missing-slash`]: room(missingSlash),
    [`${ID}.weak-password`]: room(weakPassword),
    [`${ID}.climb-to-root`]: room(climbToRoot),
    [`${ID}.night-shift`]: room(nightShift),
  },
};
