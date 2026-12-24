import { createElement } from 'react';
import { theoryUnit, type BuildingContent, type UnitContent } from '@techverse/domain-contracts';
import type { OpsJob } from '../../ops/room/job';
import { OpsRoom } from '../../ops/room/OpsRoom';
import { clusterTour, configAndSecrets, dataAndJobs, dockerContainers, dockerImages, helmReleases, networkAndAccess, nodeCare, releaseAndRollback, shipAService } from './labs';

const ID = 'devops.ops-bench';

/** Every lab is the same room and the same cluster with another job sheet. */
const room = (job: OpsJob): UnitContent => ({ kind: 'custom', component: (props) => createElement(OpsRoom, { ...props, job }) });

export const content: BuildingContent = {
  units: {
    [`${ID}.anatomy-of-production`]: theoryUnit({
      en: () => import('./lessons/anatomy-of-production.en'),
      vi: () => import('./lessons/anatomy-of-production.vi'),
    }),
    ...Object.fromEntries(
      [dockerContainers, dockerImages, clusterTour, releaseAndRollback, configAndSecrets, networkAndAccess, dataAndJobs, nodeCare, helmReleases, shipAService].map((job) => [`${ID}.${job.id}`, room(job)]),
    ),
  },
};
