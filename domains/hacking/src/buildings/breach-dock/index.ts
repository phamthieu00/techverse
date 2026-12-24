import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { filterBypass } from './bypass-challenge';
import { argumentListCheck, injectedCheck, normalCheck } from './scenarios';
import { uploadGauntletLab } from './upload-lab';

export const content: BuildingContent = {
  units: {
    'hacking.breach-dock.server-side-primer': theoryUnit({
      en: () => import('./lessons/server-side-primer.en'),
      vi: () => import('./lessons/server-side-primer.vi'),
    }),
    'hacking.breach-dock.injected-command': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Paperboat\'s status page has a small tool: type an address, and the server pings it. Follow the text from the form field to the programs it starts. The first two scenarios run the same code with different input, the last two run the same input with different code.',
        'Trang trạng thái của Paperboat có một công cụ nhỏ: gõ một địa chỉ, máy chủ sẽ ping nó. Hãy theo đoạn văn bản từ ô nhập tới những chương trình mà nó khởi động. Hai kịch bản đầu chạy cùng một đoạn mã với đầu vào khác nhau, hai kịch bản cuối chạy cùng một đầu vào với mã khác nhau.',
      ),
      scenarios: [
        {
          id: 'normal',
          label: L('An ordinary address', 'Một địa chỉ bình thường'),
          description: L('One field, one command, one answer. Nothing hints at the problem.', 'Một ô nhập, một lệnh, một câu trả lời. Không có gì gợi ý là có vấn đề.'),
          build: normalCheck,
        },
        {
          id: 'injected',
          label: L('A semicolon and a second command', 'Một dấu chấm phẩy và lệnh thứ hai'),
          description: L('The shell splits the line in two and runs both halves. The settings file ends up on the page.', 'Shell cắt dòng lệnh làm hai và chạy cả hai nửa. File cấu hình hiện ra trên trang web.'),
          build: injectedCheck,
        },
        {
          id: 'argument-list',
          label: L('The same input, no shell', 'Vẫn đầu vào đó, không có shell'),
          description: L('The program gets a list of arguments. The whole text is one strange host name.', 'Chương trình nhận một danh sách tham số. Cả đoạn văn bản chỉ là một tên máy kỳ lạ.'),
          build: argumentListCheck,
        },
      ],
    },
    'hacking.breach-dock.upload-gauntlet': { kind: 'lab', lab: uploadGauntletLab },
    'hacking.breach-dock.filter-bypass': { kind: 'challenge', challenge: filterBypass },
  },
};
