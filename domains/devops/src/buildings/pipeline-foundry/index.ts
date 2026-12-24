import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { pipelineLab } from './pipeline-lab';
import { pipelineSuccess, pipelineTestFailure } from './scenarios';
import { stuckRollout } from './stuck-rollout';

export const content: BuildingContent = {
  units: {
    'devops.pipeline-foundry.cicd-primer': theoryUnit({
      en: () => import('./lessons/cicd-primer.en'),
      vi: () => import('./lessons/cicd-primer.vi'),
    }),
    'devops.pipeline-foundry.pipeline-run': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'One service, checkout-api, and one pipeline with four stages: build, test, package, deploy. Push a good commit and follow it into production, then push one with a bug and see how far it gets.',
        'Một service, checkout-api, và một pipeline bốn stage: build, test, package, deploy. Hãy push một commit tốt và theo nó lên production, rồi push một commit có bug và xem nó đi được tới đâu.',
      ),
      scenarios: [
        {
          id: 'commit-to-production',
          label: L('Commit to production', 'Từ commit đến production'),
          description: L(
            'Every stage passes: the image is published and rolled out pod by pod behind a health check.',
            'Mọi stage đều qua: image được xuất bản rồi rollout từng pod một, sau lớp health check.',
          ),
          build: pipelineSuccess,
        },
        {
          id: 'failing-test',
          label: L('A failing unit test', 'Một unit test thất bại'),
          description: L(
            'The test stage fails, the pipeline stops, nothing is published and production keeps the previous version.',
            'Stage test thất bại, pipeline dừng, không có gì được xuất bản và production giữ nguyên phiên bản cũ.',
          ),
          build: pipelineTestFailure,
        },
      ],
    },
    'devops.pipeline-foundry.pipeline-config': { kind: 'lab', lab: pipelineLab },
    'devops.pipeline-foundry.stuck-rollout': { kind: 'challenge', challenge: stuckRollout },
  },
};
