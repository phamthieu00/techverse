import { L } from '@techverse/i18n';
import type { Shape, Feature } from '../engine/data';
import type { Activation, OptimizerKind } from '../engine/net';
import type { SurfaceId } from '../engine/landscape';

export const SHAPE_NAME: Record<Shape, ReturnType<typeof L>> = {
  halves: L('Two halves', 'Hai nửa'),
  rings: L('Rings', 'Vòng tròn'),
  corners: L('Corners', 'Bốn góc'),
  spirals: L('Spirals', 'Xoắn ốc'),
};

export const FEATURE_NAME: Record<Feature, string> = { x: 'x', y: 'y', xx: 'x²', yy: 'y²', xy: 'x·y' };
export const ACTIVATION_NAME: Record<Activation, string> = { relu: 'ReLU', tanh: 'tanh', sigmoid: 'sigmoid' };
export const OPTIMIZER_NAME: Record<OptimizerKind, string> = { sgd: 'SGD', momentum: 'Momentum', adam: 'Adam' };
export const SURFACE_NAME: Record<SurfaceId, ReturnType<typeof L>> = {
  ravine: L('Ravine', 'Khe hẹp'),
  valleys: L('Two valleys', 'Hai thung lũng'),
  saddle: L('Saddle', 'Yên ngựa'),
};

export const TEXT = {
  train: L('Train', 'Huấn luyện'),
  pause: L('Pause', 'Tạm dừng'),
  chunk: L('Train 500 steps', 'Huấn luyện 500 bước'),
  reset: L('New weights', 'Trọng số mới'),
  speed: L('Speed', 'Tốc độ'),
  data: L('Data', 'Dữ liệu'),
  points: L('Training points', 'Số điểm huấn luyện'),
  few: L('40', '40'),
  many: L('200', '200'),
  noise: L('Noise', 'Nhiễu'),
  inputs: L('Inputs', 'Đầu vào'),
  layers: L('Hidden layers', 'Lớp ẩn'),
  addLayer: L('Add a layer', 'Thêm một lớp'),
  removeLayer: L('Remove a layer', 'Bớt một lớp'),
  width: L('Neurons in layer {n}', 'Số nơ-ron ở lớp {n}'),
  activation: L('Activation', 'Hàm kích hoạt'),
  optimizer: L('Optimizer', 'Optimizer'),
  rate: L('Learning rate', 'Learning rate'),
  decay: L('Weight decay', 'Weight decay'),
  step: L('Step', 'Bước'),
  weights: L('Weights', 'Trọng số'),
  trainLoss: L('Training loss', 'Loss trên tập huấn luyện'),
  testLoss: L('Test loss', 'Loss trên tập test'),
  testRight: L('Test points right', 'Điểm test đúng'),
  loss: L('Loss', 'Loss'),
  map: L('What the network believes about every point of the plane. Class A: squares on pink, class B: circles on blue.', 'Mạng tin gì về từng điểm trên mặt phẳng. Lớp A: ô vuông trên nền hồng, lớp B: hình tròn trên nền xanh.'),
  mapTitle: L('Border', 'Đường biên'),
  picture: L('The network. Every tile shows when that neuron answers high (blue) or low (pink), over the same plane.', 'Mạng nơ-ron. Mỗi ô cho thấy khi nào nơ-ron đó trả giá trị cao (xanh) hay thấp (hồng), trên cùng mặt phẳng ấy.'),
  pictureTitle: L('What each neuron sees', 'Mỗi nơ-ron nhìn thấy gì'),
  curve: L('Training loss {train}, test loss {test} after {step} steps.', 'Sau {step} bước: loss huấn luyện {train}, loss test {test}.'),
  curveTitle: L('Loss over time', 'Loss theo thời gian'),
  classA: L('Class A', 'Lớp A'),
  classB: L('Class B', 'Lớp B'),
  hollow: L('Hollow marks are training points the network gets wrong.', 'Hình rỗng ruột là điểm huấn luyện mà mạng đoán sai.'),
  broken: L('The weights have grown beyond all numbers. This run cannot recover; lower the learning rate and start with new weights.', 'Trọng số đã vượt khỏi mọi con số. Lần chạy này không cứu được nữa; hãy giảm learning rate và bắt đầu với trọng số mới.'),

  surface: L('Landscape', 'Địa hình'),
  go: L('Let it walk', 'Cho nó đi'),
  startX: L('Start, left to right', 'Xuất phát, trái sang phải'),
  startY: L('Start, front to back', 'Xuất phát, trước ra sau'),
  land: L('Map of the loss: dark is low, bright is high. The path starts at the ring and ends at the filled dot. The cross marks the lowest point.', 'Bản đồ của loss: tối là thấp, sáng là cao. Đường đi bắt đầu ở vòng tròn và kết thúc ở chấm đặc. Dấu chéo là điểm thấp nhất.'),
  height: L('Height above the lowest point, as a power of ten', 'Độ cao so với điểm thấp nhất, theo luỹ thừa của 10'),
  steps: L('Steps taken', 'Số bước đã đi'),
  ended: L('How it ended', 'Kết thúc thế nào'),
  there: L('At the lowest point', 'Tới điểm thấp nhất'),
  resting: L('Stuck in a shallower valley', 'Kẹt ở thung lũng nông hơn'),
  lost: L('Thrown off the map', 'Văng khỏi bản đồ'),
  walking: L('Still on its way after {n} steps', 'Sau {n} bước vẫn đang đi'),
  finalLoss: L('Final loss', 'Loss cuối'),
  tap: L('Click the map or use the sliders to choose the start.', 'Bấm vào bản đồ hoặc dùng thanh trượt để chọn điểm xuất phát.'),
} as const;
