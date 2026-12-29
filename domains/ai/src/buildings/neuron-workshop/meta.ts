import type { Building } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { unit } from '../../unit';

const ID = 'neuron-workshop';

export const building: Building = {
  id: ID,
  site: ID,
  status: 'open',
  name: L('Neuron Workshop', 'Xưởng Nơ-ron'),
  summary: L('Build a neural network from single numbers, train it before your eyes, and find out why some refuse to learn.', 'Dựng một mạng nơ-ron từ từng con số, huấn luyện nó ngay trước mắt, và tìm ra vì sao có mạng không chịu học.'),
  topics: [
    L('Neurons, weights and activation functions', 'Nơ-ron, trọng số và hàm kích hoạt'),
    L('Cross-entropy loss and gradients by hand', 'Cross-entropy loss và tính gradient bằng tay'),
    L('Backpropagation and the chain rule', 'Lan truyền ngược và quy tắc chuỗi'),
    L('SGD, momentum, Adam and learning rate schedules', 'SGD, momentum, Adam và lịch learning rate'),
    L('Starting weights, normalisation and vanishing gradients', 'Trọng số khởi đầu, chuẩn hoá và vanishing gradient'),
    L('Overfitting, weight decay, dropout and early stopping', 'Overfitting, weight decay, dropout và dừng sớm'),
    L('Reading loss curves and finding why a network does not learn', 'Đọc đường loss và tìm ra vì sao một mạng không học'),
  ],
  load: () => import('./index').then((m) => m.content),
  units: [
    unit(ID, 'one-neuron', 'theory', 15, L('From one neuron to a network', 'Từ một nơ-ron tới một mạng'), L('Weighted sums, activations, the loss and its slope, all worked out by hand, and why backpropagation is cheap.', 'Tổng có trọng số, hàm kích hoạt, loss và độ dốc của nó, tất cả tính bằng tay, và vì sao lan truyền ngược lại rẻ.')),
    unit(ID, 'forward-and-back', 'visualization', 9, L('Forward, back and one step down', 'Đi xuôi, đi ngược và một bước xuống dốc'), L('Follow every number of one training step, a gradient that fades through six layers, and three learning rates in one valley.', 'Theo từng con số trong một bước huấn luyện, một gradient tắt dần qua sáu lớp, và ba learning rate trong cùng một thung lũng.')),
    unit(ID, 'playground', 'lab', 25, L('Train a network live', 'Huấn luyện mạng ngay tại chỗ'), L('Bend a border around rings and spirals, see what each neuron contributes, make a network memorise noise and then cure it.', 'Uốn đường biên quanh vòng tròn và xoắn ốc, xem từng nơ-ron góp gì, khiến một mạng học thuộc nhiễu rồi chữa cho nó.')),
    unit(ID, 'training-well', 'theory', 16, L('The craft of training', 'Tay nghề huấn luyện'), L('Batches and epochs, optimizers and schedules, starting weights, normalisation, overfitting, and what a loss curve is telling you.', 'Batch và epoch, optimizer và lịch learning rate, trọng số khởi đầu, chuẩn hoá, overfitting, và điều mà đường loss đang nói với bạn.')),
    unit(ID, 'descent', 'lab', 15, L('Three landscapes', 'Ba địa hình'), L('Send SGD, momentum and Adam down a ravine, off a saddle and over a hump, and find the rate at which each one breaks.', 'Thả SGD, momentum và Adam xuống khe hẹp, rời yên ngựa và vượt gò đất, rồi tìm mức learning rate khiến từng optimizer gãy.')),
    unit(ID, 'clinic', 'challenge', 20, L('The clinic for networks that do not learn', 'Phòng khám cho những mạng không chịu học'), L('Four networks, one easy task, no progress. Examine curves, gradients, neurons and data, and prescribe one treatment each.', 'Bốn mạng, một bài toán dễ, không tiến bộ. Hãy khám đường loss, gradient, nơ-ron và dữ liệu, rồi kê cho mỗi ca một cách chữa.')),
  ],
};
