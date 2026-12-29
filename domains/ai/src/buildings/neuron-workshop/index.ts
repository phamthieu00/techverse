import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { INTRO, SCENARIOS } from './scenarios';
import { Clinic } from './view/Clinic';
import { Descent } from './view/Descent';
import { Playground } from './view/Playground';

const ID = 'ai.neuron-workshop';

export const content: BuildingContent = {
  units: {
    [`${ID}.one-neuron`]: theoryUnit({
      en: () => import('./lessons/one-neuron.en'),
      vi: () => import('./lessons/one-neuron.vi'),
    }),
    [`${ID}.forward-and-back`]: { kind: 'visualization', view: 'topology', intro: INTRO, scenarios: SCENARIOS },
    [`${ID}.playground`]: { kind: 'custom', component: Playground },
    [`${ID}.training-well`]: theoryUnit({
      en: () => import('./lessons/training-well.en'),
      vi: () => import('./lessons/training-well.vi'),
    }),
    [`${ID}.descent`]: { kind: 'custom', component: Descent },
    [`${ID}.clinic`]: { kind: 'custom', component: Clinic },
  },
};
