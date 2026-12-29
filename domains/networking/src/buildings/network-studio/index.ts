import { createElement } from 'react';
import { theoryUnit, type BuildingContent, type UnitContent } from '@techverse/domain-contracts';
import { fortyNewDesks, theMerger } from './jobs/challenges';
import { firstDepartment, secondOffice } from './jobs/labs';
import type { StudioJob } from './jobs/types';
import { FreeRoom, JobRoom } from './view/Rooms';

const ID = 'networking.network-studio';

/** Every job is the same studio with another design on the table. */
const room = (job: StudioJob): UnitContent => ({ kind: 'custom', component: (props) => createElement(JobRoom, { ...props, job }) });

export const content: BuildingContent = {
  units: {
    [`${ID}.from-room-to-company`]: theoryUnit({
      en: () => import('./lessons/from-room-to-company.en'),
      vi: () => import('./lessons/from-room-to-company.vi'),
    }),
    [`${ID}.free-build`]: { kind: 'custom', component: FreeRoom },
    [`${ID}.${firstDepartment.id}`]: room(firstDepartment),
    [`${ID}.${secondOffice.id}`]: room(secondOffice),
    [`${ID}.${theMerger.id}`]: room(theMerger),
    [`${ID}.${fortyNewDesks.id}`]: room(fortyNewDesks),
  },
};
