import type { Building } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { unit } from '../../unit';

const ID = 'agent-workshop';

export const building: Building = {
  id: ID,
  site: ID,
  status: 'open',
  name: L('Agent Workshop', 'Xưởng Agent'),
  summary: L(
    'Where agents are put to work: the shape a job should have, what belongs on an agent’s desk, how to work with coding agents, and how to notice when a green build is lying.',
    'Nơi agent bắt tay vào việc: một công việc nên có hình dạng nào, trên bàn của agent nên có gì, làm việc với coding agent ra sao, và cách nhận ra một build xanh đang nói dối.',
  ),
  topics: [
    L('Workflow patterns: chaining, routing, voting, judges', 'Các pattern workflow: chaining, routing, bỏ phiếu, giám khảo'),
    L('Reliability, cost and time of several steps', 'Độ tin cậy, chi phí và thời gian của nhiều bước'),
    L('Orchestrator and workers', 'Orchestrator và worker'),
    L('Context engineering and skills', 'Context engineering và skill'),
    L('Long-term memory and memory poisoning', 'Bộ nhớ dài hạn và đầu độc bộ nhớ'),
    L('Coding agents: tasks, plans, worktrees, review', 'Coding agent: đề bài, kế hoạch, worktree, review'),
    L('Permissions, sandboxes and hooks', 'Quyền hạn, sandbox và hook'),
    L('Agents at the screen and on the phone', 'Agent trước màn hình và qua giọng nói'),
    L('Agent-to-agent protocols', 'Giao thức giữa agent với agent'),
    L('Judging agents: outcome, trajectory, pass^k', 'Đánh giá agent: kết quả, trajectory, pass^k'),
  ],
  load: () => import('./index').then((m) => m.content),
  units: [
    unit(ID, 'workflow-patterns', 'theory', 18, L('Workflows and agents', 'Workflow và agent'), L('One call as the baseline, five workflow patterns and the autonomous agent, each with its shape, its price and the numbers behind it, and how to choose between them.', 'Một lời gọi làm mốc, năm pattern workflow và agent tự chủ, mỗi thứ có hình dạng, cái giá và những con số phía sau, cùng cách chọn giữa chúng.')),
    unit(ID, 'patterns-in-motion', 'visualization', 10, L('One job, five designs', 'Một việc, năm thiết kế'), L('Twelve merged changes become release notes: with one call, a chain, a lead with workers, a judge, and a mix of two, with the bill and the faults of each.', 'Mười hai thay đổi trở thành release notes: bằng một lời gọi, một chain, một điều phối cùng các worker, một giám khảo, và một cách kết hợp, kèm hoá đơn và lỗi của từng cách.')),
    unit(ID, 'pattern-builder', 'lab', 25, L('Build a workflow', 'Dựng một workflow'), L('Wire models, checks, votes, judges and people on a canvas, send 300 support requests through, and get quality, cost and waiting time right together.', 'Nối mô hình, bước kiểm tra, bỏ phiếu, giám khảo và con người trên một bảng vẽ, cho 300 yêu cầu hỗ trợ chạy qua, và làm cho chất lượng, chi phí lẫn thời gian chờ cùng đạt.')),
    unit(ID, 'context-engineering', 'theory', 18, L('What an agent knows', 'Agent biết những gì'), L('The context as a budget: what goes in up front and what is fetched, skills that open in layers, long-term memory and its poisoning, order, and four ways a context fails.', 'Context như một ngân sách: thứ gì nạp trước và thứ gì lấy khi cần, skill mở dần từng lớp, bộ nhớ dài hạn và chuyện bị đầu độc, thứ tự, và bốn kiểu hỏng của context.')),
    unit(ID, 'context-desk', 'lab', 22, L('Clear the desk', 'Dọn bàn làm việc'), L('A coding agent fails four tickets on a crowded desk. Decide what it sees up front, what it only knows by name and what goes, and read each turn of its work.', 'Một coding agent hỏng cả bốn ticket trên một bàn làm việc chật chội. Hãy quyết định nó thấy gì từ đầu, chỉ biết tên của gì và bỏ đi thứ gì, rồi đọc từng lượt làm việc của nó.')),
    unit(ID, 'working-with-coding-agents', 'theory', 20, L('Working with coding agents', 'Làm việc với coding agent'), L('Tasks that can be verified, instruction files, plans, tests as a signal, permissions, sandboxes and hooks, parallel worktrees, review, invented packages, secrets and licences.', 'Đề bài kiểm chứng được, file hướng dẫn, kế hoạch, test như một tín hiệu, quyền hạn, sandbox và hook, worktree song song, review, gói bịa ra, bí mật và giấy phép.')),
    unit(ID, 'the-green-build', 'challenge', 24, L('The green build', 'Build xanh'), L('An agent reported success, the build is green, and customers still complain. Reproduce the fault, read what the agent did, and change how it works on three tickets.', 'Agent báo thành công, build xanh, mà khách hàng vẫn phàn nàn. Hãy tái hiện lỗi, đọc xem agent đã làm gì, và thay đổi cách nó làm việc trên ba ticket.')),
    unit(ID, 'computers-and-voice', 'theory', 19, L('Agents at the screen and on the phone', 'Agent trước màn hình và qua giọng nói'), L('Screenshots against the accessibility tree, a voice budget in milliseconds, interruptions, scheduled runs, people in the loop, agents that talk to agents, and pass@k against pass^k.', 'Ảnh chụp màn hình và cây accessibility, ngân sách mili giây cho giọng nói, chuyện bị ngắt lời, lượt chạy theo lịch, con người trong vòng lặp, agent nói chuyện với agent, và pass@k so với pass^k.')),
  ],
};
