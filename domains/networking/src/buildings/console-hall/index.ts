import { createElement } from 'react';
import { theoryUnit, type BuildingContent, type UnitContent } from '@techverse/domain-contracts';
import { ciscoFromTheBox, firstLogin, sameOfficeHuawei } from './jobs/basics';
import { fortigateEdge, mikrotikBranch, thinkBeforeCommit } from './jobs/platforms';
import { branchTunnel, stuckInExstart, twoProviders } from './jobs/routing';
import { borrowedSwitch, fridayChange, whoIsTheGateway } from './jobs/switching';
import type { ConsoleJob } from './jobs/types';
import { Room } from './view/Room';

const ID = 'networking.console-hall';

export const JOBS: readonly ConsoleJob[] = [firstLogin, ciscoFromTheBox, sameOfficeHuawei, thinkBeforeCommit, mikrotikBranch, fortigateEdge, borrowedSwitch, stuckInExstart, whoIsTheGateway, twoProviders, branchTunnel, fridayChange];

/** Every job is the same room with other devices in the rack. */
const room = (job: ConsoleJob): UnitContent => ({ kind: 'custom', component: (props) => createElement(Room, { ...props, job }) });

export const content: BuildingContent = {
  units: {
    [`${ID}.five-ways-to-say-it`]: theoryUnit({
      en: () => import('./lessons/five-ways-to-say-it.en'),
      vi: () => import('./lessons/five-ways-to-say-it.vi'),
    }),
    [`${ID}.where-vendors-disagree`]: theoryUnit({
      en: () => import('./lessons/where-vendors-disagree.en'),
      vi: () => import('./lessons/where-vendors-disagree.vi'),
    }),
    ...Object.fromEntries(JOBS.map((job) => [`${ID}.${job.id}`, room(job)])),
  },
};
