import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { BlindInTheRain } from './BlindInTheRain';
import { INTRO, SCENARIOS } from './diffusion-scenarios';
import { DiffusionStudio } from './DiffusionStudio';
import { GlyphClassifier } from './GlyphClassifier';
import { KernelBench } from './KernelBench';

const ID = 'ai.image-atelier';

export const content: BuildingContent = {
  units: {
    [`${ID}.how-models-see`]: theoryUnit({
      en: () => import('./lessons/how-models-see.en'),
      vi: () => import('./lessons/how-models-see.vi'),
    }),
    [`${ID}.convolution-steps`]: { kind: 'visualization', view: 'topology', intro: INTRO, scenarios: SCENARIOS },
    [`${ID}.kernel-bench`]: { kind: 'custom', component: KernelBench },
    [`${ID}.glyph-classifier`]: { kind: 'custom', component: GlyphClassifier },
    [`${ID}.how-models-paint`]: theoryUnit({
      en: () => import('./lessons/how-models-paint.en'),
      vi: () => import('./lessons/how-models-paint.vi'),
    }),
    [`${ID}.diffusion-studio`]: { kind: 'custom', component: DiffusionStudio },
    [`${ID}.pictures-sound-and-text`]: theoryUnit({
      en: () => import('./lessons/pictures-sound-and-text.en'),
      vi: () => import('./lessons/pictures-sound-and-text.vi'),
    }),
    [`${ID}.blind-in-the-rain`]: { kind: 'custom', component: BlindInTheRain },
  },
};
