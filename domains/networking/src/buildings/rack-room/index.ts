import { createElement } from 'react';
import { theoryUnit, type BuildingContent, type UnitContent } from '@techverse/domain-contracts';
import { mondayTickets, theLoop } from './jobs/challenges';
import { firstPatch, wireTheOffice } from './jobs/labs';
import type { Job } from './jobs/types';
import { ExperimentRoom, JobRoom } from './view/RackRoom';

const ID = 'networking.rack-room';

/** Every job is the same office with another job sheet. */
const room = (job: Job): UnitContent => ({ kind: 'custom', component: (props) => createElement(JobRoom, { ...props, job }) });

export const content: BuildingContent = {
  units: {
    [`${ID}.inside-the-rack`]: theoryUnit({
      en: () => import('./lessons/inside-the-rack.en'),
      vi: () => import('./lessons/inside-the-rack.vi'),
    }),
    [`${ID}.what-is-an-ip`]: theoryUnit({
      en: () => import('./lessons/what-is-an-ip.en'),
      vi: () => import('./lessons/what-is-an-ip.vi'),
    }),
    [`${ID}.plug-and-pull`]: { kind: 'custom', component: ExperimentRoom },
    [`${ID}.${firstPatch.id}`]: room(firstPatch),
    [`${ID}.${wireTheOffice.id}`]: room(wireTheOffice),
    [`${ID}.${mondayTickets.id}`]: room(mondayTickets),
    [`${ID}.${theLoop.id}`]: room(theLoop),
  },
};
