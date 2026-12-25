import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { brokenRollback } from './broken-rollback';
import { canaryLab } from './canary-lab';
import { canaryCatches, canaryTooFast, rollingUpdate } from './canary-scenarios';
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
    'devops.pipeline-foundry.progressive-delivery': theoryUnit({
      en: () => import('./lessons/progressive-delivery.en'),
      vi: () => import('./lessons/progressive-delivery.vi'),
    }),
    'devops.pipeline-foundry.who-notices-first': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'The tests are green and the version is bad. Send it out as a rolling update, then as a canary with an analysis, then as a canary that is in too much of a hurry for a slow leak. Watch who notices, when, and how many requests have failed by then.',
        'Test đều xanh nhưng phiên bản lại lỗi. Hãy đưa nó đi bằng rolling update, rồi bằng canary có phép phân tích, rồi bằng một canary quá vội so với một chỗ rò rỉ chậm. Xem ai nhận ra, lúc nào, và tới lúc đó đã có bao nhiêu request bị lỗi.',
      ),
      scenarios: [
        { id: 'rolling', label: L('Rolling update', 'Rolling update'), description: L('Readiness is the only judge, and it is satisfied.', 'Readiness là giám khảo duy nhất, và nó hài lòng.'), build: rollingUpdate },
        { id: 'canary', label: L('Canary with analysis', 'Canary có phân tích'), description: L('5% of traffic is enough to see it, and little enough to forgive it.', '5% traffic là đủ để thấy lỗi, và đủ ít để bỏ qua được.'), build: canaryCatches },
        { id: 'too-fast', label: L('Canary in a hurry', 'Canary vội vàng'), description: L('Six clean minutes, and the leak needs eight.', 'Sáu phút sạch sẽ, còn chỗ rò rỉ cần tám phút.'), build: canaryTooFast },
      ],
    },
    'devops.pipeline-foundry.canary-plan': { kind: 'lab', lab: canaryLab },
    'devops.pipeline-foundry.broken-rollback': { kind: 'challenge', challenge: brokenRollback },
  },
};
