import type { Building } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { unit } from '../../unit';

const ID = 'image-atelier';

export const building: Building = {
  id: ID,
  site: ID,
  status: 'open',
  name: L('Image Atelier', 'Xưởng Ảnh'),
  summary: L('How models recognise pictures, paint them out of noise, and connect them with sound and text.', 'Mô hình nhận ra ảnh, vẽ ảnh từ nhiễu, và nối ảnh với âm thanh và văn bản như thế nào.'),
  topics: [
    L('Convolution, pooling and receptive fields', 'Tích chập, pooling và receptive field'),
    L('Convolutional networks and vision transformers', 'Mạng tích chập và vision transformer'),
    L('Augmentation and transfer learning', 'Augmentation và transfer learning'),
    L('Detection and segmentation: IoU and average precision', 'Phát hiện và phân đoạn: IoU và average precision'),
    L('Diffusion: noise schedules, sampling, guidance, inpainting', 'Khuếch tán: noise schedule, lấy mẫu, guidance, inpainting'),
    L('Copies of training data, provenance and consent', 'Bản sao dữ liệu huấn luyện, nguồn gốc và sự đồng ý'),
    L('Contrastive training and vision-language models', 'Huấn luyện tương phản và vision-language model'),
    L('Speech recognition, speech synthesis and word error rate', 'Nhận dạng và tổng hợp tiếng nói, word error rate'),
    L('Shortcuts: good in the test, wrong at the customer', 'Lối tắt: tốt khi kiểm tra, sai ở khách hàng'),
  ],
  load: () => import('./index').then((m) => m.content),
  units: [
    unit(ID, 'how-models-see', 'theory', 18, L('How models see', 'Mô hình nhìn như thế nào'), L('Pictures as numbers, convolution by hand, a whole network with its field of view, vision transformers, little data, and how boxes and masks are judged.', 'Ảnh dưới dạng số, tích chập tính bằng tay, cả một mạng cùng vùng nhìn của nó, vision transformer, khi có ít dữ liệu, và cách chấm khung và mặt nạ.')),
    unit(ID, 'convolution-steps', 'visualization', 9, L('A kernel and a canvas, step by step', 'Kernel và khung vẽ, từng bước một'), L('Watch a kernel slide over 36 pixels, then see a tiny picture vanish in noise and come back, with every number shown.', 'Xem một kernel trượt qua 36 pixel, rồi xem một bức ảnh tí hon tan vào nhiễu và quay trở lại, với đầy đủ từng con số.')),
    unit(ID, 'kernel-bench', 'lab', 18, L('Kernel bench', 'Bàn thử kernel'), L('Set the nine numbers of a kernel yourself, stack two layers, and find edges, spots and long lines on a picture you can draw on.', 'Tự đặt chín con số của kernel, chồng hai lớp, rồi tìm cạnh, đốm và nét dài trên một bức ảnh mà bạn vẽ được lên đó.')),
    unit(ID, 'glyph-classifier', 'lab', 20, L('Train an eye for signs', 'Huấn luyện một con mắt nhận ký hiệu'), L('Train two small networks in your browser, draw signs for them, fool them, and teach them that a sign may stand anywhere.', 'Huấn luyện hai mạng nhỏ ngay trong trình duyệt, vẽ ký hiệu cho chúng đoán, đánh lừa chúng, rồi dạy chúng rằng ký hiệu có thể nằm ở bất cứ đâu.')),
    unit(ID, 'how-models-paint', 'theory', 18, L('How models paint', 'Mô hình vẽ như thế nào'), L('Diffusion with formulas and numbers: schedules, sampling, latents, guidance and inpainting, its relatives, its failures, and why a perfect denoiser would only copy.', 'Khuếch tán với công thức và con số: schedule, lấy mẫu, latent, guidance và inpainting, họ hàng của nó, lỗi của nó, và vì sao một bộ khử nhiễu hoàn hảo sẽ chỉ biết sao chép.')),
    unit(ID, 'diffusion-studio', 'lab', 25, L('Diffusion studio', 'Xưởng khuếch tán'), L('Paint 24 pictures at once out of noise with a real sampler, steer them, repair them, and find out when they are only copies.', 'Vẽ cùng lúc 24 bức ảnh từ nhiễu bằng một bộ lấy mẫu thật, lái chúng, sửa chúng, và tìm ra khi nào chúng chỉ là bản sao.')),
    unit(ID, 'pictures-sound-and-text', 'theory', 18, L('Pictures, sound and text together', 'Ảnh, âm thanh và văn bản cùng nhau'), L('A common space for pictures and words, what a picture costs in tokens, documents, speech recognition and synthesis, and how to measure them honestly.', 'Không gian chung cho ảnh và chữ, một bức ảnh tốn bao nhiêu token, đọc tài liệu, nhận dạng và tổng hợp tiếng nói, và cách đo chúng cho trung thực.')),
    unit(ID, 'blind-in-the-rain', 'challenge', 20, L('Blind in the rain', 'Mù trong mưa'), L('A camera passed its test with 100% and has kept the gate shut since the rain began. Find out what it really sees, and repair it.', 'Một camera đạt 100% khi kiểm tra, và từ lúc trời mưa thì cứ đóng cổng mãi. Hãy tìm ra nó thực sự nhìn thấy gì, rồi sửa nó.')),
  ],
};
