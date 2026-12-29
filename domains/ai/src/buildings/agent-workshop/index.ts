import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { PatternBuilder } from './builder/view/PatternBuilder';
import { ContextDesk } from './desk/view/ContextDesk';
import { GreenBuild } from './green/view/GreenBuild';
import { chained, leadAndWorkers, oneCall, together, writerAndJudge } from './motion/scenarios';

export const content: BuildingContent = {
  units: {
    'ai.agent-workshop.workflow-patterns': theoryUnit({
      en: () => import('./lessons/workflow-patterns.en'),
      vi: () => import('./lessons/workflow-patterns.vi'),
    }),
    'ai.agent-workshop.patterns-in-motion': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Five designs do the same job: twelve merged changes become notes that customers can read. In all of them the same simple rules hold. A call with more than eight changes in front of it overlooks the small ones, and a note keeps the wording of the developer until a reviewer names it. Watch where each design loses something, where it catches it, and what the bill says. The last step of each scenario compares all five.',
        'Năm thiết kế làm cùng một việc: biến mười hai thay đổi đã merge thành ghi chú mà khách hàng đọc được. Cả năm đều theo cùng vài quy tắc đơn giản. Một lời gọi có hơn tám thay đổi trước mặt sẽ bỏ sót những thay đổi nhỏ, và một ghi chú giữ nguyên lời của lập trình viên cho tới khi có người xét duyệt chỉ ra. Hãy xem mỗi thiết kế để rơi mất gì ở đâu, bắt lại ở đâu, và hoá đơn nói gì. Bước cuối của mỗi kịch bản so sánh cả năm.',
      ),
      scenarios: [
        { id: 'single', label: L('One call', 'Một lời gọi'), description: L('Everything into one request: the baseline.', 'Tất cả vào một yêu cầu: mốc để so sánh.'), build: oneCall },
        { id: 'chain', label: L('Chain with a check', 'Chain có bước kiểm tra'), description: L('A small model extracts, code compares, a large model writes.', 'Mô hình nhỏ trích xuất, code so sánh, mô hình lớn viết.'), build: chained },
        { id: 'orchestrator', label: L('Lead and workers', 'Điều phối và worker'), description: L('One model splits the job, three work at the same time.', 'Một mô hình chia việc, ba mô hình làm cùng lúc.'), build: leadAndWorkers },
        { id: 'evaluator', label: L('Writer and judge', 'Người viết và giám khảo'), description: L('A judge sends the draft back until it finds nothing more.', 'Giám khảo trả lại bản nháp cho tới khi không còn gì để chê.'), build: writerAndJudge },
        { id: 'combined', label: L('Chain, then judge', 'Chain, rồi giám khảo'), description: L('The judge joins where the text is already short.', 'Giám khảo chỉ tham gia khi văn bản đã ngắn.'), build: together },
      ],
    },
    'ai.agent-workshop.pattern-builder': { kind: 'custom', component: PatternBuilder },
    'ai.agent-workshop.context-engineering': theoryUnit({
      en: () => import('./lessons/context-engineering.en'),
      vi: () => import('./lessons/context-engineering.vi'),
    }),
    'ai.agent-workshop.context-desk': { kind: 'custom', component: ContextDesk },
    'ai.agent-workshop.working-with-coding-agents': theoryUnit({
      en: () => import('./lessons/working-with-coding-agents.en'),
      vi: () => import('./lessons/working-with-coding-agents.vi'),
    }),
    'ai.agent-workshop.the-green-build': { kind: 'custom', component: GreenBuild },
    'ai.agent-workshop.computers-and-voice': theoryUnit({
      en: () => import('./lessons/computers-and-voice.en'),
      vi: () => import('./lessons/computers-and-voice.vi'),
    }),
  },
};
