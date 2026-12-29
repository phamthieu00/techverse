import { createElement } from 'react';
import { theoryUnit, type BuildingContent, type UnitContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { inheritedSystem, oneRoomBurns, saleDay, theTender } from './jobs/challenges';
import { buildInTheCloud, buildOnPremises, openWorkshop } from './jobs/labs';
import type { Job } from './jobs/types';
import { cacheMiss, INTRO, inTheCloud, onPremises } from './request-story';
import { Compare } from './view/Compare';
import { JobRoom } from './view/Studio';

const ID = 'devops.assembly-hall';

/** Every job is the same workshop with another job sheet. */
const room = (job: Job): UnitContent => ({ kind: 'custom', component: (props) => createElement(JobRoom, { ...props, job }) });

export const content: BuildingContent = {
  units: {
    [`${ID}.from-one-server-to-a-country`]: { kind: 'custom', component: Compare },
    [`${ID}.one-order-end-to-end`]: {
      kind: 'visualization',
      view: 'topology',
      intro: INTRO,
      scenarios: [
        { id: 'on-premises', label: L('In your own server room', 'Trong phòng máy riêng'), build: onPremises },
        { id: 'cloud', label: L('In a cloud region', 'Trong một region trên cloud'), build: inTheCloud },
        { id: 'cache-miss', label: L('When the cache does not know the page', 'Khi cache không có trang đó'), build: cacheMiss },
      ],
    },
    [`${ID}.anatomy-of-a-large-system`]: theoryUnit({
      en: () => import('./lessons/anatomy-of-a-large-system.en'),
      vi: () => import('./lessons/anatomy-of-a-large-system.vi'),
    }),
    [`${ID}.owned-or-rented`]: theoryUnit({
      en: () => import('./lessons/owned-or-rented.en'),
      vi: () => import('./lessons/owned-or-rented.vi'),
    }),
    [`${ID}.how-much-can-it-carry`]: theoryUnit({
      en: () => import('./lessons/how-much-can-it-carry.en'),
      vi: () => import('./lessons/how-much-can-it-carry.vi'),
    }),
    ...Object.fromEntries([buildOnPremises, buildInTheCloud, openWorkshop, saleDay, oneRoomBurns, inheritedSystem, theTender].map((job) => [`${ID}.${job.id}`, room(job)])),
  },
};
