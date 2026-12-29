import type { Building } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { unit } from '../../unit';

const ID = 'reward-maze';

export const building: Building = {
  id: ID,
  site: ID,
  status: 'open',
  name: L('Reward Maze', 'Mê cung Phần thưởng'),
  summary: L('Learning from a number instead of an answer: agents in a maze, machines with unknown odds, and language models that are taught taste and patience.', 'Học từ một con số thay vì từ đáp án: agent trong mê cung, những cỗ máy không rõ tỷ lệ thắng, và các mô hình ngôn ngữ được dạy về gu và sự kiên nhẫn.'),
  topics: [
    L('Reinforcement learning: state, action, reward, return', 'Reinforcement learning: trạng thái, hành động, phần thưởng, return'),
    L('Q-learning and SARSA, the Bellman equation', 'Q-learning và SARSA, phương trình Bellman'),
    L('Exploration against exploitation', 'Khám phá và khai thác'),
    L('Bandits: epsilon-greedy, UCB, Thompson sampling', 'Bandit: epsilon-greedy, UCB, Thompson sampling'),
    L('Reward models, RLHF and DPO', 'Reward model, RLHF và DPO'),
    L('Verifiable rewards and group advantages (GRPO)', 'Phần thưởng kiểm chứng được và advantage theo nhóm (GRPO)'),
    L('Reward hacking and over-optimisation', 'Reward hacking và tối ưu quá đà'),
    L('Reasoning models and chain of thought', 'Reasoning model và chain of thought'),
    L('Test-time compute: votes, verifiers, routing', 'Test-time compute: bỏ phiếu, verifier, định tuyến'),
  ],
  load: () => import('./index').then((m) => m.content),
  units: [
    unit(ID, 'learning-from-reward', 'theory', 18, L('Learning from reward', 'Học từ phần thưởng'), L('Return and discount, values and the Bellman equation, one Q-learning update by hand, exploration, on-policy against off-policy, and where all this is the wrong tool.', 'Return và chiết khấu, giá trị và phương trình Bellman, một lần cập nhật Q-learning tính bằng tay, khám phá, on-policy và off-policy, và khi nào tất cả những thứ này là công cụ sai.')),
    unit(ID, 'one-episode', 'visualization', 9, L('What a reward changes', 'Phần thưởng làm thay đổi điều gì'), L('Follow a reward as it travels back through a table of values, see one slip through the eyes of two methods, and turn eight sampled answers into new probabilities.', 'Theo một phần thưởng đi ngược về qua bảng giá trị, nhìn một cú trượt qua mắt hai phương pháp, và biến tám câu trả lời lấy mẫu thành những xác suất mới.')),
    unit(ID, 'grid-world', 'lab', 25, L('An agent in the maze', 'Agent trong mê cung'), L('Train an agent live on a maze that you can repaint: a safe way or a short one, a small prize that hides a large one, and a floor that slips.', 'Huấn luyện trực tiếp một agent trên mê cung mà bạn vẽ lại được: đường an toàn hay đường ngắn, một giải nhỏ che khuất giải lớn, và một mặt sàn trơn.')),
    unit(ID, 'slot-machines', 'lab', 22, L('Four versions, one crowd', 'Bốn phiên bản, một dòng khách'), L('Send visitors to four versions of a page, first by hand, then with an even split, epsilon-greedy, UCB and Thompson sampling side by side, until the best version changes.', 'Đưa khách tới bốn phiên bản của một trang, trước hết bằng tay, rồi với chia đều, epsilon-greedy, UCB và Thompson sampling chạy song song, cho tới khi phiên bản tốt nhất thay đổi.')),
    unit(ID, 'teaching-taste', 'theory', 19, L('Teaching taste', 'Dạy gu cho mô hình'), L('From comparisons to a reward model, RLHF with its leash, DPO without the loop, rewards that a program can check, and what happens when a score becomes the goal.', 'Từ những phép so sánh tới reward model, RLHF với sợi dây buộc của nó, DPO không cần vòng lặp, phần thưởng mà chương trình kiểm tra được, và chuyện gì xảy ra khi điểm số trở thành mục tiêu.')),
    unit(ID, 'the-clever-cheat', 'challenge', 24, L('The clever cheat', 'Kẻ gian lận khéo léo'), L('The reward of a support assistant has never been higher, and more customers come back unhappy. Read its answers, find out what it was really taught, and train it again.', 'Phần thưởng của một trợ lý hỗ trợ chưa bao giờ cao hơn, mà ngày càng nhiều khách quay lại phàn nàn. Hãy đọc các câu trả lời, tìm xem nó thật sự đã được dạy điều gì, và huấn luyện lại.')),
    unit(ID, 'models-that-think', 'theory', 18, L('Models that think', 'Những mô hình biết suy nghĩ'), L('Chain of thought as scratch paper, votes and verifiers worked out with numbers, what a thinking budget costs, when it does not help, and why displayed thoughts prove little.', 'Chain of thought như giấy nháp, bỏ phiếu và verifier tính bằng số cụ thể, ngân sách suy nghĩ tốn bao nhiêu, khi nào nó không giúp được, và vì sao suy luận hiển thị ra chứng minh được rất ít.')),
    unit(ID, 'votes-and-budgets', 'lab', 20, L('Votes and budgets', 'Lá phiếu và ngân sách'), L('Spend computing while the model answers: samples, a checker, a thinking budget and a router, for a thousand mixed tasks with a cost limit and a deadline.', 'Chi tính toán trong lúc mô hình trả lời: số mẫu, bộ kiểm tra, ngân sách suy nghĩ và bộ định tuyến, cho một nghìn tác vụ hỗn hợp với giới hạn chi phí và thời hạn.')),
  ],
};
